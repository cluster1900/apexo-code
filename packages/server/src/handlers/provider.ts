import { Catalog } from "@apexo/core/catalog"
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
    return handlers
      .handle(
        "provider.importCustom",
        Effect.fn(function* (ctx) {
          const { definition, apiKey } = ctx.payload
          const error = invalidDefinition(definition, apiKey)
          if (error) return yield* new InvalidRequestError({ message: error })
          const catalog = yield* Catalog.Service
          const existing = yield* catalog.provider.get(ctx.params.providerID)
          const saved = yield* store
            .save(ctx.params.providerID, definition, apiKey, Boolean(existing && !existing.imported))
            .pipe(Effect.mapError(() => new ServiceUnavailableError({ message: "Failed to save the custom provider" })))
          if (!saved) return yield* new ConflictError({ message: "This provider ID is already in use" })
          yield* refresh
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "provider.removeCustom",
        Effect.fn(function* (ctx) {
          if (!(yield* store.remove(ctx.params.providerID).pipe(Effect.orDie))) {
            return yield* new ProviderNotFoundError({
              providerID: ctx.params.providerID,
              message: "Imported provider not found",
            })
          }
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
