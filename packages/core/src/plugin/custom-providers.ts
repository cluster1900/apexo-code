import { Effect } from "effect"
import { Config } from "../config"
import { ModelV2 } from "../model"
import { CustomProviders } from "../provider/custom"
import { deepSeekChatVariantBody, isDeepSeekEndpoint } from "../provider/deepseek"
import { openAIResponsesOverride, usesXaiResponses } from "../provider/openai-responses-models"
import { define } from "./internal"

export const ImportedProviderPlugin = define({
  id: "imported-providers",
  effect: Effect.fn(function* (ctx) {
    const store = yield* CustomProviders.Service
    const config = yield* Config.Service
    yield* ctx.integration.transform(
      Effect.fn(function* (integrations) {
        for (const { id, definition } of yield* store.list()) {
          if (definition.disconnected === true) continue
          if (!definition.useStoredKey && !definition.env) continue
          const integrationID = CustomProviders.integrationID(id)
          integrations.update(integrationID, (integration) => {
            integration.name = definition.name
          })
          if (definition.useStoredKey) integrations.method.update({ integrationID, method: { type: "key" } })
          if (definition.env)
            integrations.method.update({ integrationID, method: { type: "env", names: [definition.env] } })
        }
      }),
    )
    yield* ctx.catalog.transform(
      Effect.fn(function* (catalog) {
        const legacyIDs = new Set(
          CustomProviders.legacyConfigCustomProviders(yield* config.entries()).map((item) => item.id),
        )
        for (const { id, definition } of yield* store.list()) {
          if (definition.disconnected === true) {
            if (legacyIDs.has(id)) catalog.provider.remove(id)
            continue
          }
          const existingRecord = catalog.provider.get(id)
          const priorModels = existingRecord && legacyIDs.has(id) ? new Map(existingRecord.models) : undefined
          if (existingRecord) {
            if (!legacyIDs.has(id)) continue
            catalog.provider.remove(id)
          }
          const packageName = definition.api === "responses" ? "@ai-sdk/openai" : "@ai-sdk/openai-compatible"
          const autoResponses = definition.api === "auto"
          catalog.provider.update(id, (provider) => {
            provider.imported = true
            provider.name = definition.name
            provider.integrationID = CustomProviders.integrationID(id)
            provider.api = {
              type: "aisdk",
              url: definition.baseURL,
              package: packageName,
              settings: { autoResponses },
            }
            Object.assign(provider.request.headers, definition.headers)
          })
          for (const item of definition.models) {
            catalog.model.update(id, item.id, (model) => {
              const prior = priorModels?.get(ModelV2.ID.make(item.id))
              if (prior) {
                if (prior.family !== undefined) model.family = prior.family
                if (prior.api.id !== item.id) model.api = { ...prior.api }
                model.capabilities = {
                  tools: prior.capabilities.tools,
                  input: prior.capabilities.input.length > 0 ? [...prior.capabilities.input] : ["text"],
                  output: prior.capabilities.output.length > 0 ? [...prior.capabilities.output] : ["text"],
                }
                if (prior.compatibility) model.compatibility = { ...prior.compatibility }
                model.limit = { ...prior.limit }
                model.cost = prior.cost.map((cost) => ({
                  ...(cost.tier ? { tier: { ...cost.tier } } : {}),
                  input: cost.input,
                  output: cost.output,
                  cache: { ...cost.cache },
                }))
                model.time = { ...prior.time }
                model.request = {
                  headers: { ...prior.request.headers },
                  body: { ...prior.request.body },
                  ...(prior.request.variant !== undefined ? { variant: prior.request.variant } : {}),
                }
              } else {
                model.capabilities = { tools: true, input: ["text"], output: ["text"] }
              }
              model.name = item.name
              if (item.reasoningContentFallback !== undefined)
                model.compatibility = { ...model.compatibility, reasoningContentFallback: item.reasoningContentFallback }
              if (!item.reasoningEfforts?.length) return
              const responses =
                packageName === "@ai-sdk/openai" ||
                usesXaiResponses(id, packageName, { autoResponses }) ||
                openAIResponsesOverride(item.id, definition.baseURL, packageName, autoResponses) === "@ai-sdk/openai"
              const deepseekChat = !responses && isDeepSeekEndpoint(definition.baseURL)
              model.variants = item.reasoningEfforts.map((effort) => ({
                id: ModelV2.VariantID.make(effort),
                headers: {},
                body: responses
                  ? { reasoning: { effort } }
                  : deepseekChat
                    ? deepSeekChatVariantBody(effort)
                    : { reasoning_effort: effort },
              }))
            })
          }
        }
      }),
    )
  }),
})
