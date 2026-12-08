import { Effect } from "effect"
import { ModelV2 } from "../model"
import { CustomProviders } from "../provider/custom"
import { openAIResponsesOverride, usesXaiResponses } from "../provider/openai-responses-models"
import { define } from "./internal"

export const ImportedProviderPlugin = define({
  id: "imported-providers",
  effect: Effect.fn(function* (ctx) {
    const store = yield* CustomProviders.Service
    yield* ctx.integration.transform(
      Effect.fn(function* (integrations) {
        for (const { id, definition } of yield* store.list()) {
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
        for (const { id, definition } of yield* store.list()) {
          if (catalog.provider.get(id)) continue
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
              model.name = item.name
              model.capabilities = { tools: true, input: ["text"], output: ["text"] }
              if (item.reasoningContentFallback !== undefined)
                model.compatibility = { reasoningContentFallback: item.reasoningContentFallback }
              if (!item.reasoningEfforts?.length) return
              const responses =
                packageName === "@ai-sdk/openai" ||
                usesXaiResponses(id, packageName, { autoResponses }) ||
                openAIResponsesOverride(item.id, definition.baseURL, packageName, autoResponses) === "@ai-sdk/openai"
              model.variants = item.reasoningEfforts.map((effort) => ({
                id: ModelV2.VariantID.make(effort),
                headers: {},
                body: responses ? { reasoning: { effort } } : { reasoning_effort: effort },
              }))
            })
          }
        }
      }),
    )
  }),
})
