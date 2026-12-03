import { Catalog } from "@apexo/core/catalog"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { Api } from "../api"
import { response } from "../location"

export const ModelHandler = HttpApiBuilder.group(Api, "server.model", (handlers) =>
  Effect.gen(function* () {
    return handlers.handle(
      "model.list",
      Effect.fn(function* () {
        const catalog = yield* Catalog.Service
        const imported = new Set(
          (yield* catalog.provider.all()).filter((provider) => provider.imported).map((provider) => provider.id),
        )
        return yield* response(
          catalog.model
            .available()
            .pipe(
              Effect.map((models) =>
                models.map((model) =>
                  imported.has(model.providerID) ? { ...model, request: { ...model.request, headers: {} } } : model,
                ),
              ),
            ),
        )
      }),
    )
  }),
)
