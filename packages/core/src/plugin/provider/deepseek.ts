import { Effect, Stream } from "effect"
import { EventV2 } from "../../event"
import { Flag } from "../../flag/flag"
import { Integration } from "../../integration"
import { ModelV2 } from "../../model"
import { ProviderV2 } from "../../provider"
import {
  DEEPSEEK_BASE_URL,
  DEEPSEEK_PROVIDER_ID,
  deepSeekChatVariantBody,
  deepSeekEffortLevels,
  fetchDeepSeekModels,
  type DeepSeekModelInfo,
} from "../../provider/deepseek"
import { define } from "../internal"

const CACHE_TTL_MS = 5 * 60_000
const discoveredCache = new Map<string, { expiresAt: number; models: DeepSeekModelInfo[] }>()

export const DeepSeekPlugin = define({
  id: "deepseek",
  effect: Effect.fn(function* (ctx) {
    const events = yield* EventV2.Service
    const integrations = yield* Integration.Service
    const integrationID = Integration.ID.make(DEEPSEEK_PROVIDER_ID)
    const providerID = ProviderV2.ID.make(DEEPSEEK_PROVIDER_ID)

    yield* integrations.transform((draft) =>
      Effect.sync(() => {
        if (draft.get(integrationID)) return
        draft.update(integrationID, (integration) => {
          integration.name = "DeepSeek"
        })
        draft.method.update({ integrationID, method: { type: "key" } })
        draft.method.update({ integrationID, method: { type: "env", names: ["DEEPSEEK_API_KEY"] } })
      }),
    )

    yield* ctx.catalog.transform(
      Effect.fn(function* (catalog) {
        const existingProvider = catalog.provider.get(providerID)?.provider
        const baseURL = existingProvider?.api.url ?? DEEPSEEK_BASE_URL
        catalog.provider.update(providerID, (provider) => {
          if (!provider.name || provider.name === DEEPSEEK_PROVIDER_ID) provider.name = "DeepSeek"
          provider.integrationID = integrationID
          if (provider.api.type !== "aisdk" || !provider.api.url) {
            provider.api = {
              type: "aisdk",
              package: "@ai-sdk/openai-compatible",
              url: baseURL,
            }
          }
        })

        if (Flag.APEXO_DISABLE_MODELS_FETCH) return
        const connection = yield* integrations.connection.active(integrationID)
        if (!connection) return
        const credential = yield* integrations.connection.resolve(connection).pipe(Effect.orElseSucceed(() => undefined))
        const key = credential?.type === "key" ? credential.key.trim() : ""
        if (!key) return

        const cacheKey = `${baseURL}|${key}`
        const cached = discoveredCache.get(cacheKey)
        const models =
          cached && cached.expiresAt > Date.now()
            ? cached.models
            : yield* Effect.tryPromise(() => fetchDeepSeekModels(key, { baseURL })).pipe(
                Effect.tap((items) =>
                  Effect.sync(() => {
                    if (items.length > 0) {
                      discoveredCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, models: items })
                    }
                  }),
                ),
                Effect.catch(() => Effect.succeed([] as DeepSeekModelInfo[])),
              )

        for (const item of models) {
          catalog.model.update(providerID, item.id, (model) => {
            model.name = item.name
            model.status = "active"
            model.enabled = true
            model.api = {
              id: item.id,
              type: "aisdk",
              package: "@ai-sdk/openai-compatible",
              url: baseURL,
            }
            model.capabilities = {
              tools: true,
              input: item.inputModalities?.length ? [...item.inputModalities] : model.capabilities.input.length ? model.capabilities.input : ["text"],
              output: item.outputModalities?.length ? [...item.outputModalities] : model.capabilities.output.length ? model.capabilities.output : ["text"],
            }
            model.compatibility = { reasoningContentFallback: true }
            if (item.contextWindow !== undefined) model.limit.context = item.contextWindow
            if (item.maxOutputTokens !== undefined) model.limit.output = item.maxOutputTokens
            if (item.effortLevels !== undefined) {
              model.variants = deepSeekEffortLevels(item.effortLevels).map((effort) => ({
                id: ModelV2.VariantID.make(effort),
                headers: {},
                body: deepSeekChatVariantBody(effort),
              }))
            }
          })
        }
      }),
    )

    yield* events.subscribe(Integration.Event.ConnectionUpdated).pipe(
      Stream.filter((event) => event.data.integrationID === integrationID),
      Stream.runForEach(() => ctx.catalog.reload()),
      Effect.forkScoped,
    )
  }),
})
