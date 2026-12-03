import { Effect } from "effect"
import { CustomProviders } from "../provider/custom"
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
          catalog.provider.update(id, (provider) => {
            provider.imported = true
            provider.name = definition.name
            provider.integrationID = CustomProviders.integrationID(id)
            provider.api = {
              type: "aisdk",
              url: definition.baseURL,
              package: definition.api === "responses" ? "@ai-sdk/openai" : "@ai-sdk/openai-compatible",
              settings: { autoResponses: definition.api === "auto" },
            }
            Object.assign(provider.request.headers, definition.headers)
          })
          for (const item of definition.models) {
            catalog.model.update(id, item.id, (model) => {
              model.name = item.name
            })
          }
        }
      }),
    )
  }),
})
