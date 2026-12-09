import { Catalog } from "@apexo/core/catalog"
import { Config } from "@apexo/core/config"
import { Global } from "@apexo/core/global"
import { Integration } from "@apexo/core/integration"
import { LocationServiceMap } from "@apexo/core/location-services"
import { CustomProviders } from "@apexo/core/provider/custom"
import type { ProviderV2 } from "@apexo/core/provider"
import { Effect, RcMap } from "effect"
import { HttpApiBuilder, HttpApiSchema } from "effect/unstable/httpapi"
import { Api } from "../api"
import {
  ConflictError,
  InvalidRequestError,
  ProviderNotFoundError,
  ServiceUnavailableError,
} from "@apexo/protocol/errors"
import { response } from "../location"

export const ProviderHandler = HttpApiBuilder.group(Api, "server.provider", (handlers) =>
  Effect.gen(function* () {
    const store = yield* CustomProviders.Service
    const global = yield* Global.Service
    const locations = yield* LocationServiceMap.Service
    const refresh = Effect.gen(function* () {
      const refs = yield* RcMap.keys(locations.rcMap)
      yield* Effect.forEach(
        refs,
        (ref) =>
          Effect.gen(function* () {
            const integrations = yield* Integration.Service
            const catalog = yield* Catalog.Service
            yield* integrations.reload()
            yield* catalog.reload()
          }).pipe(Effect.provide(locations.get(ref))),
        { discard: true },
      )
    })
    const invalidateLocations = Effect.gen(function* () {
      const refs = Array.from(yield* RcMap.keys(locations.rcMap))
      yield* Effect.forEach(refs, (ref) => RcMap.invalidate(locations.rcMap, ref), { discard: true })
    })
    return handlers
      .handle(
        "provider.importCustom",
        Effect.fn(function* (ctx) {
          const { definition, apiKey, replace } = ctx.payload
          const error = invalidDefinition(definition, apiKey)
          if (error) return yield* new InvalidRequestError({ message: error })
          const catalog = yield* Catalog.Service
          const config = yield* Config.Service
          const legacy = CustomProviders.legacyConfigCustomProviders(yield* config.entries()).find(
            (item) => item.id === ctx.params.providerID,
          )
          const existingRow = (yield* store.list()).find((row) => row.id === ctx.params.providerID)
          const existing = yield* catalog.provider.get(ctx.params.providerID)
          const allowReplace = replace === true || existingRow?.definition.disconnected === true || Boolean(legacy)
          const baseHeaders = existingRow ? existingRow.definition.headers : legacy?.definition.headers
          const effectiveHeaders =
            definition.headers !== undefined
              ? definition.headers
              : allowReplace
                ? baseHeaders
                : undefined
          if (apiKey) {
            const probeStatus = yield* Effect.promise(() =>
              CustomProviders.probeCustomProvider({
                baseURL: definition.baseURL,
                api: definition.api,
                models: definition.models,
                headers: effectiveHeaders,
                apiKey,
              }),
            )
            if (probeStatus !== undefined) {
              return yield* new InvalidRequestError({
                message: `API key verification failed (HTTP ${probeStatus})`,
              })
            }
          }
          const saved = yield* store
            .save(ctx.params.providerID, definition, apiKey, Boolean(existing && !existing.imported && !legacy), {
              replace: replace || Boolean(legacy),
              fallbackHeaders: legacy?.definition.headers,
            })
            .pipe(Effect.mapError(() => new ServiceUnavailableError({ message: "Failed to save the custom provider" })))
          if (saved === "credential-required") {
            return yield* new InvalidRequestError({ message: "API key is required to reconnect this provider" })
          }
          if (saved === "conflict") return yield* new ConflictError({ message: "This provider ID is already in use" })
          yield* refresh
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "provider.disconnectCustom",
        Effect.fn(function* (ctx) {
          const disconnected = yield* store.disconnect(ctx.params.providerID).pipe(Effect.orDie)
          if (!disconnected) {
            const config = yield* Config.Service
            const legacy = CustomProviders.legacyConfigCustomProviders(yield* config.entries()).find(
              (item) => item.id === ctx.params.providerID,
            )
            if (!legacy) {
              return yield* new ProviderNotFoundError({
                providerID: ctx.params.providerID,
                message: "Imported provider not found",
              })
            }
            yield* store.saveDisconnected(legacy.id, legacy.definition, legacy.useStoredKey).pipe(Effect.orDie)
          }
          yield* refresh
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "provider.listCustom",
        Effect.fn(function* () {
          const config = yield* Config.Service
          return yield* response(
            Effect.gen(function* () {
              const rows = yield* store.list()
              const legacy = CustomProviders.legacyConfigCustomProviders(yield* config.entries())
              const seen = new Set(rows.map((row) => row.id))
              const saved = rows.map((row) => formatSavedCustom(row.id, row.definition, Boolean(row.definition.disconnected), Boolean(row.definition.useStoredKey)))
              const inherited = legacy
                .filter((item) => !seen.has(item.id))
                .map((item) => formatSavedCustom(item.id, item.definition, item.disconnected, item.useStoredKey))
              return [...saved, ...inherited]
            }),
          )
        }),
      )
      .handle(
        "provider.removeCustom",
        Effect.fn(function* (ctx) {
          const removedSQLite = yield* store.remove(ctx.params.providerID).pipe(Effect.orDie)
          const removedGlobal = yield* Effect.promise(() =>
            CustomProviders.removeLegacyGlobalProvider(global.config, ctx.params.providerID),
          )
          if (!removedSQLite && !removedGlobal) {
            return yield* new ProviderNotFoundError({
              providerID: ctx.params.providerID,
              message: "Imported provider not found",
            })
          }
          if (removedGlobal) yield* invalidateLocations
          yield* refresh
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "provider.list",
        Effect.fn(function* () {
          const catalog = yield* Catalog.Service
          return yield* response(
            catalog.provider.available().pipe(Effect.map((providers) => providers.map(publicProvider))),
          )
        }),
      )
      .handle(
        "provider.get",
        Effect.fn(function* (ctx) {
          const catalog = yield* Catalog.Service
          const provider = yield* catalog.provider.get(ctx.params.providerID)
          if (!provider)
            return yield* new ProviderNotFoundError({
              providerID: ctx.params.providerID,
              message: `Provider not found: ${ctx.params.providerID}`,
            })
          return yield* response(Effect.succeed(publicProvider(provider)))
        }),
      )
  }),
)

function formatSavedCustom(
  id: ProviderV2.ID,
  definition: ProviderV2.CustomDefinition,
  disconnected: boolean,
  useStoredKey: boolean,
) {
  const headerNames = Object.keys(definition.headers ?? {})
  return {
    id,
    definition: {
      name: definition.name,
      baseURL: definition.baseURL,
      api: definition.api,
      models: definition.models,
      ...(definition.env ? { env: definition.env } : {}),
    },
    disconnected,
    useStoredKey,
    ...(headerNames.length > 0 ? { headerNames } : {}),
  }
}

function publicProvider(provider: ProviderV2.Info) {
  return provider.imported ? { ...provider, request: { ...provider.request, headers: {} } } : provider
}

function invalidDefinition(definition: ProviderV2.CustomDefinition, apiKey?: string) {
  if (!URL.canParse(definition.baseURL)) return "Invalid provider URL"
  const url = new URL(definition.baseURL)
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    return "Expected an HTTP or HTTPS provider base URL without embedded credentials, query or fragment"
  if (apiKey && definition.env) return "Choose an API key or an environment variable"
  if (new Set(definition.models.map((model) => model.id)).size !== definition.models.length) return "Duplicate model ID"
  if (definition.models.some((model) => model.id === "__proto__")) return "Invalid model ID"
  if (
    Object.entries(definition.headers ?? {}).some(
      ([key, value]) => !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) || /[\r\n\0]/.test(value),
    )
  )
    return "Invalid request header"
}
