import { ProviderAuth } from "@/provider/auth"
import { Config } from "@/config/config"
import { ModelsDev } from "@apexo/core/models-dev"
import { Provider } from "@/provider/provider"
import { Auth } from "@/auth"
import { disposeAllInstancesAndEmitGlobalDisposed } from "@/server/global-lifecycle"
import { DEEPSEEK_BASE_URL } from "@apexo/core/provider/deepseek"
import { LocationServiceMap } from "@apexo/core/location-service-map"

import { mapValues } from "remeda"
import { Effect, RcMap, Schema } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/unstable/http"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { InstanceHttpApi } from "../api"
import { ProviderAuthApiError } from "../groups/provider"
import { ProviderV2 } from "@apexo/core/provider"
import { redactProviderSecrets } from "./config"

function mapProviderAuthError<A, R>(self: Effect.Effect<A, ProviderAuth.Error, R>) {
  return self.pipe(
    Effect.mapError((error) => {
      if (error instanceof ProviderAuth.OauthMissing) {
        return new ProviderAuthApiError({ name: error._tag, data: { providerID: error.providerID } })
      }
      if (error instanceof ProviderAuth.OauthCodeMissing) {
        return new ProviderAuthApiError({ name: error._tag, data: { providerID: error.providerID } })
      }
      if (error instanceof ProviderAuth.OauthCallbackFailed) {
        return new ProviderAuthApiError({ name: error._tag, data: {} })
      }
      if (error instanceof ProviderAuth.ValidationFailed) {
        return new ProviderAuthApiError({ name: error._tag, data: { field: error.field, message: error.message } })
      }
      return new ProviderAuthApiError({ name: "BadRequest", data: {} })
    }),
  )
}

export const providerHandlers = HttpApiBuilder.group(InstanceHttpApi, "provider", (handlers) =>
  Effect.gen(function* () {
    const cfg = yield* Config.Service
    const provider = yield* Provider.Service
    const svc = yield* ProviderAuth.Service
    const authStore = yield* Auth.Service
    const locations = yield* LocationServiceMap.Service

    const list = Effect.fn("ProviderHttpApi.list")(function* () {
      const config = yield* cfg.get()
      const all = yield* ModelsDev.Service.use((s) => s.get())
      const disabled = new Set(config.disabled_providers ?? [])
      const enabled = config.enabled_providers ? new Set(config.enabled_providers) : undefined
      const filtered: Record<string, (typeof all)[string]> = {}
      for (const [key, value] of Object.entries(all)) {
        if ((enabled ? enabled.has(key) : true) && !disabled.has(key)) filtered[key] = value
      }
      const connected = yield* provider.list()
      const credentials = yield* authStore.all().pipe(Effect.orDie)
      const providers = Object.assign(
        mapValues(filtered, (item) => Provider.fromModelsDevProvider(item)),
        connected,
      )
      if (!providers.deepseek && !disabled.has("deepseek") && (!enabled || enabled.has("deepseek"))) {
        providers.deepseek = {
          id: ProviderV2.ID.deepseek,
          name: "DeepSeek",
          env: ["DEEPSEEK_API_KEY"],
          options: { baseURL: DEEPSEEK_BASE_URL },
          models: {},
          source: "custom",
        }
      }
      if (
        !providers.antigravity &&
        !disabled.has("antigravity") &&
        (!enabled || enabled.has("antigravity")) &&
        (yield* svc.methods()).antigravity
      ) {
        providers.antigravity = {
          id: ProviderV2.ID.make("antigravity"),
          name: "Antigravity",
          env: [],
          options: {},
          models: {},
          source: "custom",
        }
      }
      return {
        all: Object.values(providers).map(redactProviderSecrets),
        default: Provider.defaultModelIDs(providers),
        connected: Object.keys(providers).filter(
          (id) => id in connected || (Boolean(credentials[id]) && Object.keys(providers[id]?.models ?? {}).length > 0),
        ),
      }
    })

    const auth = Effect.fn("ProviderHttpApi.auth")(function* () {
      return yield* svc.methods()
    })

    const authorize = Effect.fn("ProviderHttpApi.authorize")(function* (ctx: {
      params: { providerID: ProviderV2.ID }
      payload: ProviderAuth.AuthorizeInput
    }) {
      return yield* mapProviderAuthError(
        svc.authorize({
          providerID: ctx.params.providerID,
          method: ctx.payload.method,
          inputs: ctx.payload.inputs,
        }),
      )
    })

    const authorizeRaw = Effect.fn("ProviderHttpApi.authorizeRaw")(function* (ctx: {
      params: { providerID: ProviderV2.ID }
      request: HttpServerRequest.HttpServerRequest
    }) {
      const body = yield* Effect.orDie(ctx.request.text)
      const payload = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(ProviderAuth.AuthorizeInput))(body).pipe(
        Effect.mapError(() => new ProviderAuthApiError({ name: "BadRequest", data: {} })),
      )
      // Match legacy route behavior: when authorize() resolves without a
      // result (e.g. no further redirect), serialize as JSON `null` instead
      // of an empty body so clients can `.json()` parse the response.
      const result = yield* authorize({ params: ctx.params, payload })
      return HttpServerResponse.jsonUnsafe(result ?? null)
    })

    const callback = Effect.fn("ProviderHttpApi.callback")(function* (ctx: {
      params: { providerID: ProviderV2.ID }
      payload: ProviderAuth.CallbackInput
    }) {
      yield* mapProviderAuthError(
        svc.callback({
          providerID: ctx.params.providerID,
          method: ctx.payload.method,
          code: ctx.payload.code,
        }),
      )
      return true
    })

    const remove = Effect.fn("ProviderHttpApi.remove")(function* (ctx: { params: { providerID: ProviderV2.ID } }) {
      yield* authStore.remove(ctx.params.providerID).pipe(Effect.ignore)
      const result = yield* cfg.removeGlobalProvider(ctx.params.providerID)
      if (result.changed) {
        yield* disposeAllInstancesAndEmitGlobalDisposed()
        const refs = yield* RcMap.keys(locations.rcMap)
        yield* Effect.forEach(refs, (ref) => RcMap.invalidate(locations.rcMap, ref), { discard: true })
      }
      return true
    })

    return handlers
      .handle("list", list)
      .handle("auth", auth)
      .handle("external", (ctx) =>
        mapProviderAuthError(svc.external({ providerID: ctx.params.providerID, method: ctx.payload.method })),
      )
      .handleRaw("authorize", authorizeRaw)
      .handle("callback", callback)
      .handle("remove", remove)
  }),
)
