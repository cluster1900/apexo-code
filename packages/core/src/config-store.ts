export * as ConfigStore from "./config-store"

import path from "path"
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser"
import { Context, Effect, Layer, Option, RcMap, Schema } from "effect"
import { Config } from "./config"
import { ClaudeImport } from "./config/claude-import"
import { makeGlobalNode } from "./effect/app-node"
import { Flag } from "./flag/flag"
import { FSUtil } from "./fs-util"
import { Global } from "./global"
import { LEGACY_CONFIG_NAME } from "./legacy-compat"
import { Location } from "./location"
import { LocationServiceMap } from "./location-service-map"
import { AbsolutePath } from "./schema"
import { ConfigV1 } from "./v1/config/config"
import { ConfigMigrateV1 } from "./v1/config/migrate"

export class Failure extends Schema.TaggedErrorClass<Failure>()("ConfigStore.Failure", {
  message: Schema.String,
  invalid: Schema.optional(Schema.Boolean),
}) {}

export type ConfigRecord = Record<string, unknown>

export interface Interface {
  readonly getGlobal: () => Effect.Effect<ConfigRecord, Failure>
  readonly updateGlobal: (patch: ConfigRecord) => Effect.Effect<ConfigRecord, Failure>
  readonly get: (location: Location.Ref) => Effect.Effect<ConfigRecord, Failure>
  readonly update: (location: Location.Ref, patch: ConfigRecord) => Effect.Effect<ConfigRecord, Failure>
  readonly writeMcp: (
    directory: AbsolutePath,
    input: { readonly name: string; readonly config: ConfigRecord },
  ) => Effect.Effect<void, Failure>
  readonly claudeImportPreview: (directory: AbsolutePath) => Effect.Effect<ClaudeImport.Preview, Failure>
  readonly claudeImportApply: (
    directory: AbsolutePath,
    sections: readonly ClaudeImport.SectionID[],
  ) => Effect.Effect<ClaudeImport.ApplyResult, Failure>
}

export class Service extends Context.Service<Service, Interface>()("@apexo/v2/ConfigStore") {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function deepMerge(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target }
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue
    const existing = out[key]
    out[key] = isRecord(existing) && isRecord(value) ? deepMerge(existing, value) : value
  }
  return out
}

function redactSecret<T>(value: T): T {
  if (typeof value !== "string" || !value.length) return value
  if (/^\{(env|file):[^}]+\}$/.test(value)) return value
  return "***" as T
}

function redactProvidersMap(value: unknown) {
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (!isRecord(item) || !isRecord(item.options) || !("apiKey" in item.options)) return [key, item]
      return [key, { ...item, options: { ...item.options, apiKey: redactSecret(item.options.apiKey) } }]
    }),
  )
}

function redactMcpMap(value: unknown) {
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (!isRecord(item) || !isRecord(item.oauth) || !("clientSecret" in item.oauth)) return [key, item]
      return [key, { ...item, oauth: { ...item.oauth, clientSecret: redactSecret(item.oauth.clientSecret) } }]
    }),
  )
}

export function redactConfigSecrets(config: ConfigRecord): ConfigRecord {
  const out: ConfigRecord = { ...config }
  if ("provider" in out) out.provider = redactProvidersMap(out.provider)
  if ("providers" in out) out.providers = redactProvidersMap(out.providers)
  if ("mcp" in out) out.mcp = redactMcpMap(out.mcp)
  return out
}

function patchJsonc(raw: string, patch: Record<string, unknown>, keyPath: string[] = []): string {
  let content = raw
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    const nextPath = [...keyPath, key]
    if (isRecord(value) && Object.keys(value).length > 0) {
      content = patchJsonc(content, value, nextPath)
      continue
    }
    const edits = modify(content, nextPath, value, {
      formattingOptions: { tabSize: 2, insertSpaces: true, eol: "\n" },
    })
    content = applyEdits(content, edits)
  }
  return content
}

const CONFIG_NAMES = ["apexo.jsonc", "apexo.json", `${LEGACY_CONFIG_NAME}.jsonc`, `${LEGACY_CONFIG_NAME}.json`]
const decodeOptions = { errors: "all", onExcessProperty: "ignore", propertyOrder: "original" } as const
const decodeInfo = Schema.decodeUnknownOption(Config.Info, decodeOptions)
const decodeV1Info = Schema.decodeUnknownOption(ConfigV1.Info, decodeOptions)

function isValidConfigDocument(candidate: ConfigRecord) {
  const decoded = ConfigMigrateV1.isV1(candidate)
    ? decodeV1Info(candidate).pipe(Option.map(ConfigMigrateV1.migrate), Option.flatMap(decodeInfo))
    : decodeInfo(candidate)
  return Option.isSome(decoded)
}

function parseRecordText(raw: string): ConfigRecord | undefined {
  const errors: ParseError[] = []
  const parsed = parse(raw, errors, { allowTrailingComma: true })
  if (errors.length > 0 || !isRecord(parsed)) return undefined
  return parsed
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const global = yield* Global.Service
    const locations = yield* LocationServiceMap.Service

    const readConfigFile = Effect.fnUntraced(function* (file: string) {
      const exists = yield* fs.existsSafe(file)
      if (!exists) return undefined
      const raw = yield* fs
        .readFileString(file)
        .pipe(Effect.mapError((error) => new Failure({ message: `Failed to read config ${file}: ${String(error)}` })))
      const errors: ParseError[] = []
      const parsed = parse(raw, errors, { allowTrailingComma: true })
      if (errors.length > 0 || !isRecord(parsed)) return { file, raw, data: {} as ConfigRecord }
      return { file, raw, data: parsed }
    })

    const resolveExistingFile = Effect.fnUntraced(function* (dir: string) {
      for (const name of CONFIG_NAMES) {
        const candidate = path.join(dir, name)
        if (yield* fs.existsSafe(candidate)) return candidate
      }
      return undefined
    })

    const readDirConfig = Effect.fnUntraced(function* (dir: string) {
      let merged: ConfigRecord = {}
      // Merge legacy before apexo, json before jsonc, matching Config.Service priority.
      for (const name of [...CONFIG_NAMES].reverse()) {
        const loaded = yield* readConfigFile(path.join(dir, name))
        if (loaded) merged = deepMerge(merged, loaded.data)
      }
      return merged
    })

    const writePatch = Effect.fnUntraced(function* (dir: string, patch: ConfigRecord) {
      const existing = yield* resolveExistingFile(dir)
      const target = existing ?? path.join(dir, "apexo.json")
      const loaded = existing ? yield* readConfigFile(existing) : undefined
      const candidate = deepMerge(loaded?.data ?? {}, patch)
      // Validate before writing without expanding `{env:...}` placeholders so
      // malformed patches never touch disk or echo resolved secrets.
      if (!isValidConfigDocument(candidate)) {
        return yield* Effect.fail(new Failure({ message: "Invalid configuration", invalid: true }))
      }
      const next = target.endsWith(".jsonc") && loaded
        ? patchJsonc(loaded.raw, patch)
        : JSON.stringify(candidate, null, 2) + "\n"
      yield* fs
        .writeFileString(target, next)
        .pipe(Effect.mapError((error) => new Failure({ message: `Failed to write config ${target}: ${String(error)}` })))
      const reloaded = yield* readDirConfig(dir)
      return reloaded
    })

    const invalidateAllLocations = Effect.fnUntraced(function* () {
      const refs = Array.from(yield* RcMap.keys(locations.rcMap))
      yield* Effect.forEach(refs, (ref) => locations.invalidate(ref), { discard: true })
    })

    const getGlobal = Effect.fn("ConfigStore.getGlobal")(function* () {
      return redactConfigSecrets(yield* readDirConfig(global.config))
    })

    const updateGlobal = Effect.fn("ConfigStore.updateGlobal")(function* (patch: ConfigRecord) {
      const merged = yield* writePatch(global.config, patch)
      yield* invalidateAllLocations()
      return redactConfigSecrets(merged)
    })

    const get = Effect.fn("ConfigStore.get")(function* (location: Location.Ref) {
      const globalConfig = yield* readDirConfig(global.config)
      const projectConfig = Flag.APEXO_DISABLE_PROJECT_CONFIG ? {} : yield* readDirConfig(location.directory)
      const dotApexoConfig = Flag.APEXO_DISABLE_PROJECT_CONFIG
        ? {}
        : yield* readDirConfig(path.join(location.directory, ".apexo"))
      const explicitConfig = Flag.APEXO_CONFIG ? ((yield* readConfigFile(Flag.APEXO_CONFIG))?.data ?? {}) : {}
      const inlineConfig = Flag.APEXO_CONFIG_CONTENT ? (parseRecordText(Flag.APEXO_CONFIG_CONTENT) ?? {}) : {}
      return redactConfigSecrets(
        deepMerge(
          deepMerge(deepMerge(deepMerge(globalConfig, projectConfig), dotApexoConfig), explicitConfig),
          inlineConfig,
        ),
      )
    })

    const update = Effect.fn("ConfigStore.update")(function* (location: Location.Ref, patch: ConfigRecord) {
      yield* writePatch(location.directory, patch)
      yield* locations.invalidate(location)
      return yield* get(location)
    })

    const writeMcp = Effect.fn("ConfigStore.writeMcp")(function* (
      directory: AbsolutePath,
      input: { readonly name: string; readonly config: ConfigRecord },
    ) {
      yield* writePatch(directory, { mcp: { [input.name]: input.config } })
    })

    const claudeImportPreview = Effect.fn("ConfigStore.claudeImportPreview")(function* (directory: AbsolutePath) {
      const plan = yield* Effect.tryPromise({
        try: () => ClaudeImport.load(global.home, directory),
        catch: (error) => new Failure({ message: `Failed to inspect Claude config: ${String(error)}` }),
      })
      return ClaudeImport.preview(plan)
    })

    const claudeImportApply = Effect.fn("ConfigStore.claudeImportApply")(function* (
      directory: AbsolutePath,
      chosen: readonly ClaudeImport.SectionID[],
    ) {
      const plan = yield* Effect.tryPromise({
        try: () => ClaudeImport.load(global.home, directory),
        catch: (error) => new Failure({ message: `Failed to load Claude config: ${String(error)}` }),
      })
      const patch = ClaudeImport.configPatch(plan, chosen)
      if (Object.keys(patch).length > 0) {
        yield* updateGlobal(patch)
      }
      const hooksFile = chosen.includes("hooks")
        ? yield* Effect.tryPromise({
            try: () => ClaudeImport.writeHooks(global.home, plan),
            catch: (error) => new Failure({ message: `Failed to write imported hooks: ${String(error)}` }),
          })
        : undefined
      return {
        applied: ClaudeImport.sections(plan).filter((section) => chosen.includes(section.id) && section.count > 0),
        skipped: plan.skipped,
        ...(hooksFile === undefined ? {} : { hooksFile }),
      }
    })

    return Service.of({
      getGlobal,
      updateGlobal,
      get,
      update,
      writeMcp,
      claudeImportPreview,
      claudeImportApply,
    })
  }),
)

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [FSUtil.node, Global.node, LocationServiceMap.node],
})
