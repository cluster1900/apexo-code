export * as CustomProviders from "./custom"

import { eq } from "drizzle-orm"
import { Context, Effect, Layer } from "effect"
import fs from "node:fs/promises"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import { applyEdits, modify, parse } from "jsonc-parser"
import { Integration } from "@apexo/schema/integration"
import { ReasoningEffort } from "@apexo/schema/llm"
import { Provider } from "@apexo/schema/provider"
import type { Config } from "../config"
import { Credential } from "../credential"
import { CredentialTable } from "../credential/sql"
import { Database } from "../database/database"
import { makeGlobalNode } from "../effect/app-node"
import { LEGACY_CONFIG_NAME } from "../legacy-compat"
import { CustomProviderTable } from "./custom.sql"
import { openAIResponsesOverride } from "./openai-responses-models"

// An imported endpoint must never inherit a built-in or project provider's credential.
export const integrationID = (id: Provider.ID) => Integration.ID.make(`custom:${id}`)

export type SaveResult = "saved" | "conflict" | "credential-required"

export type LegacyCustomProvider = {
  readonly id: Provider.ID
  readonly definition: Provider.CustomDefinition
  readonly disconnected: boolean
  readonly useStoredKey: boolean
}

const VALID_ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const VALID_EFFORTS = new Set<string>(ReasoningEffort.literals)
const GLOBAL_CONFIG_FILES = ["apexo.jsonc", "apexo.json", `${LEGACY_CONFIG_NAME}.jsonc`, `${LEGACY_CONFIG_NAME}.json`, "config.json"]
const PROBE_TIMEOUT_MS = 6_000

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export function legacyConfigCustomProviders(entries: ReadonlyArray<Config.Entry>): LegacyCustomProvider[] {
  const merged = new Map<
    string,
    {
      name?: string
      disabled?: boolean
      env?: readonly string[]
      api?: { type: string; package?: string; url?: string; settings?: Readonly<Record<string, unknown>> }
      headers: Record<string, string>
      body: Record<string, unknown>
      models: Map<
        string,
        {
          name?: string
          efforts: ReasoningEffort[]
          reasoningContentFallback?: boolean
        }
      >
    }
  >()

  for (const entry of entries) {
    if (entry.type !== "document") continue
    for (const [id, item] of Object.entries(entry.info.providers ?? {})) {
      let current = merged.get(id)
      if (!current) {
        current = { headers: {}, body: {}, models: new Map() }
        merged.set(id, current)
      }
      if (item.name !== undefined) current.name = item.name
      if (item.disabled !== undefined) current.disabled = item.disabled
      if (item.env !== undefined) current.env = item.env
      if (item.api !== undefined) current.api = item.api
      if (item.request?.headers) Object.assign(current.headers, item.request.headers)
      if (item.request?.body) Object.assign(current.body, item.request.body)
      for (const [modelID, model] of Object.entries(item.models ?? {})) {
        const efforts = (model.variants ?? [])
          .map((variant) => String(variant.id))
          .filter((variant): variant is ReasoningEffort => VALID_EFFORTS.has(variant))
        const prev = current.models.get(modelID)
        current.models.set(modelID, {
          name: model.name ?? prev?.name ?? modelID,
          efforts: efforts.length > 0 ? [...new Set(efforts)] : (prev?.efforts ?? []),
          reasoningContentFallback: model.compatibility?.reasoningContentFallback ?? prev?.reasoningContentFallback,
        })
      }
    }
  }

  const results: LegacyCustomProvider[] = []
  for (const [id, item] of merged.entries()) {
    if (item.api?.type !== "aisdk") continue
    const pkg = item.api.package
    if (pkg !== "@ai-sdk/openai-compatible" && !(pkg === "@ai-sdk/openai" && id !== "openai")) continue
    if (!item.api.url) continue
    if (item.models.size === 0) continue

    const models = [...item.models.entries()].map(([modelID, model]) => ({
      id: modelID,
      name: model.name ?? modelID,
      ...(model.efforts.length > 0 ? { reasoningEfforts: model.efforts } : {}),
      ...(model.reasoningContentFallback !== undefined
        ? { reasoningContentFallback: model.reasoningContentFallback }
        : {}),
    }))
    if (models.length === 0) continue

    const api: Provider.CustomDefinition["api"] =
      pkg === "@ai-sdk/openai" ? "responses" : item.api.settings?.autoResponses === false ? "chat" : "auto"
    const env = item.env?.find((name) => VALID_ENV_NAME.test(name))
    const headers = Object.keys(item.headers).length > 0 ? { ...item.headers } : undefined
    const hasInlineKey = typeof item.body.apiKey === "string" && item.body.apiKey.trim().length > 0
    results.push({
      id: Provider.ID.make(id),
      definition: {
        name: item.name ?? id,
        baseURL: item.api.url,
        api,
        models: [models[0]!, ...models.slice(1)],
        ...(headers ? { headers } : {}),
        ...(env ? { env } : {}),
      },
      disconnected: item.disabled === true,
      useStoredKey: hasInlineKey,
    })
  }
  return results
}

export async function probeCustomProvider(input: {
  baseURL: string
  api: Provider.CustomDefinition["api"]
  models: Provider.CustomDefinition["models"]
  headers?: Readonly<Record<string, string>>
  apiKey?: string
  fetch?: FetchLike
  timeoutMs?: number
}): Promise<number | undefined> {
  const key = input.apiKey?.trim()
  if (!key || !URL.canParse(input.baseURL)) return
  const hostname = new URL(input.baseURL).hostname.toLowerCase()
  if (hostname === "invalid" || hostname.endsWith(".invalid")) return

  const base = input.baseURL.replace(/\/+$/, "")
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    ...(input.headers ?? {}),
  }
  const runFetch = input.fetch ?? fetch
  const timeoutMs = input.timeoutMs ?? PROBE_TIMEOUT_MS

  const catalog = await runFetch(`${base}/models`, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => undefined)
  if (catalog) void catalog.body?.cancel().catch(() => undefined)
  if (!catalog || catalog.ok) return
  if (catalog.status !== 404) return catalog.status

  const model = input.models[0].id
  const npm = input.api === "responses" ? "@ai-sdk/openai" : "@ai-sdk/openai-compatible"
  const autoResponses = input.api !== "chat"
  const sdk = openAIResponsesOverride(model, base, npm, autoResponses) ?? npm
  const responses = sdk === "@ai-sdk/openai"
  const response = await runFetch(`${base}${responses ? "/responses" : "/chat/completions"}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(
      responses
        ? { model, input: "ping", max_output_tokens: 16, store: false }
        : { model, messages: [{ role: "user", content: "ping" }], max_tokens: 1 },
    ),
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => undefined)
  if (response) void response.body?.cancel().catch(() => undefined)
  if (response && !response.ok) return response.status
}

export async function removeLegacyGlobalProvider(globalConfigDir: string, providerID: string): Promise<boolean> {
  let removedAny = false
  for (const name of GLOBAL_CONFIG_FILES) {
    const file = path.join(globalConfigDir, name)
    const before = await fs.readFile(file, "utf8").catch(() => undefined)
    if (before === undefined) continue
    const parsed: unknown = parse(before, [], { allowTrailingComma: true })
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) continue
    const existing = parsed as Record<string, unknown>
    const providerMap =
      typeof existing.provider === "object" && existing.provider !== null && !Array.isArray(existing.provider)
        ? (existing.provider as Record<string, unknown>)
        : undefined
    const hasProvider = Boolean(providerMap && providerID in providerMap)
    const disabledChanged =
      Array.isArray(existing.disabled_providers) && existing.disabled_providers.includes(providerID)
    const enabledChanged =
      Array.isArray(existing.enabled_providers) && existing.enabled_providers.includes(providerID)
    if (!hasProvider && !disabledChanged && !enabledChanged) continue

    const disabled = disabledChanged
      ? (existing.disabled_providers as unknown[]).filter(
          (id): id is string => typeof id === "string" && id !== providerID,
        )
      : undefined
    const enabled = enabledChanged
      ? (existing.enabled_providers as unknown[]).filter(
          (id): id is string => typeof id === "string" && id !== providerID,
        )
      : undefined

    let updated: string
    if (file.endsWith(".jsonc")) {
      const formattingOptions = { insertSpaces: true, tabSize: 2 }
      updated = before
      if (hasProvider) {
        updated = applyEdits(updated, modify(updated, ["provider", providerID], undefined, { formattingOptions }))
      }
      if (disabled !== undefined) {
        updated = applyEdits(updated, modify(updated, ["disabled_providers"], disabled, { formattingOptions }))
      }
      if (enabled !== undefined) {
        updated = applyEdits(updated, modify(updated, ["enabled_providers"], enabled, { formattingOptions }))
      }
    } else {
      const copy: Record<string, unknown> = { ...existing }
      if (hasProvider && providerMap) {
        const rest = Object.fromEntries(Object.entries(providerMap).filter(([id]) => id !== providerID))
        if (Object.keys(rest).length > 0) copy.provider = rest
        else delete copy.provider
      }
      if (disabled !== undefined) copy.disabled_providers = disabled
      if (enabled !== undefined) copy.enabled_providers = enabled
      updated = JSON.stringify(copy, null, 2)
    }

    if (updated !== before) {
      await fs.writeFile(file, updated, "utf8")
      removedAny = true
    }
  }
  return removedAny
}

const make = Effect.gen(function* () {
  const database = yield* Database.Service
  const credentials = yield* Credential.Service

  return {
    list: () => database.db.select().from(CustomProviderTable).all().pipe(Effect.orDie),
    save: (
      id: Provider.ID,
      definition: Provider.CustomDefinition,
      key: string | undefined,
      reserved: boolean,
      options?: { replace?: boolean; fallbackHeaders?: Readonly<Record<string, string>> },
    ) =>
      database.db.transaction(
        (tx) =>
          Effect.gen(function* () {
            const existing = yield* tx.select().from(CustomProviderTable).where(eq(CustomProviderTable.id, id)).get()
            const allowReplace = options?.replace === true || existing?.definition.disconnected === true
            if (
              existing?.definition.disconnected === true &&
              existing.definition.useStoredKey === true &&
              key === undefined &&
              !definition.env
            ) {
              return "credential-required" as SaveResult
            }
            const keepStoredKey =
              key === undefined &&
              !definition.env &&
              existing !== undefined &&
              existing.definition.useStoredKey &&
              existing.definition.disconnected !== true
            const useStoredKey = key !== undefined || keepStoredKey
            // Only inherit legacy config headers on first migration (before a SQLite row exists);
            // once migrated, an absent `existing.definition.headers` means the user explicitly cleared them.
            const baseHeaders = existing ? existing.definition.headers : options?.fallbackHeaders
            const resolvedHeaders = resolveStoredHeaders(definition.headers, baseHeaders, allowReplace)
            const { headers: _ignoredHeaders, ...restDefinition } = definition
            const saved = {
              ...restDefinition,
              ...(resolvedHeaders && Object.keys(resolvedHeaders).length > 0 ? { headers: resolvedHeaders } : {}),
              useStoredKey,
              ...(existing?.definition.disconnected ? { disconnected: false } : {}),
            }
            if (existing) {
              if (!allowReplace && !isDeepStrictEqual(normalizeStored(existing.definition), normalizeStored(saved)))
                return "conflict" as SaveResult
              if (allowReplace) {
                yield* tx
                  .update(CustomProviderTable)
                  .set({ definition: saved })
                  .where(eq(CustomProviderTable.id, id))
                  .run()
              }
            } else {
              if (reserved) return "conflict" as SaveResult
              yield* tx.insert(CustomProviderTable).values({ id, definition: saved }).run()
            }
            const integration = integrationID(id)
            if (key !== undefined) {
              const current = (yield* credentials.list(integration))[0]?.value
              if (current?.type !== "key" || current.key !== key) {
                yield* credentials.create({ integrationID: integration, value: { type: "key", key } })
              }
            } else if (!useStoredKey) {
              yield* tx.delete(CredentialTable).where(eq(CredentialTable.integration_id, integration)).run()
            }
            return "saved" as SaveResult
          }),
        { behavior: "immediate" },
      ),
    saveDisconnected: (id: Provider.ID, definition: Provider.CustomDefinition, useStoredKey: boolean) =>
      database.db.transaction(
        (tx) =>
          Effect.gen(function* () {
            const existing = yield* tx.select().from(CustomProviderTable).where(eq(CustomProviderTable.id, id)).get()
            const saved = {
              ...definition,
              useStoredKey,
              disconnected: true,
            }
            if (existing) {
              yield* tx
                .update(CustomProviderTable)
                .set({ definition: saved })
                .where(eq(CustomProviderTable.id, id))
                .run()
            } else {
              yield* tx.insert(CustomProviderTable).values({ id, definition: saved }).run()
            }
            yield* tx
              .delete(CredentialTable)
              .where(eq(CredentialTable.integration_id, integrationID(id)))
              .run()
            return true
          }),
        { behavior: "immediate" },
      ),
    disconnect: (id: Provider.ID) =>
      database.db.transaction(
        (tx) =>
          Effect.gen(function* () {
            const existing = yield* tx.select().from(CustomProviderTable).where(eq(CustomProviderTable.id, id)).get()
            if (!existing) return false
            yield* tx
              .update(CustomProviderTable)
              .set({
                definition: {
                  ...existing.definition,
                  disconnected: true,
                },
              })
              .where(eq(CustomProviderTable.id, id))
              .run()
            yield* tx
              .delete(CredentialTable)
              .where(eq(CredentialTable.integration_id, integrationID(id)))
              .run()
            return true
          }),
        { behavior: "immediate" },
      ),
    remove: (id: Provider.ID) =>
      database.db.transaction(
        (tx) =>
          Effect.gen(function* () {
            const removed = yield* tx
              .delete(CustomProviderTable)
              .where(eq(CustomProviderTable.id, id))
              .returning({ id: CustomProviderTable.id })
              .get()
            if (!removed) return false
            yield* tx
              .delete(CredentialTable)
              .where(eq(CredentialTable.integration_id, integrationID(id)))
              .run()
            return true
          }),
        { behavior: "immediate" },
      ),
  }
})

export class Service extends Context.Service<Service, Effect.Success<typeof make>>()("@apexo/CustomProviders") {}

export const layer = Layer.effect(Service, make)
export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Credential.node] })

function resolveStoredHeaders(
  incoming: Readonly<Record<string, string>> | undefined,
  existing: Readonly<Record<string, string>> | undefined,
  allowReplace: boolean,
) {
  // Omitted headers during edit/reconnect preserve existing secret values; an explicit `{}` clears them.
  if (incoming === undefined) return allowReplace ? existing : undefined
  return incoming
}

function normalizeStored(definition: Provider.CustomDefinition & { useStoredKey: boolean; disconnected?: boolean }) {
  const { disconnected: _disconnected, ...rest } = definition
  return rest
}
