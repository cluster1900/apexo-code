import { ConfigStore } from "@apexo/core/config-store"
import { Location } from "@apexo/core/location"
import { InvalidRequestError, ServiceUnavailableError } from "@apexo/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { Api } from "../api"
import { response } from "../location"

const mapError = (error: ConfigStore.Failure) =>
  new ServiceUnavailableError({ message: error.message, service: "config" })

const mapUpdateError = (error: ConfigStore.Failure) =>
  error.invalid
    ? new InvalidRequestError({ message: error.message, kind: "config" })
    : new ServiceUnavailableError({ message: error.message, service: "config" })

export const ConfigHandler = HttpApiBuilder.group(Api, "server.config", (handlers) =>
  Effect.gen(function* () {
    const store = yield* ConfigStore.Service
    return handlers
      .handle("config.getGlobal", () => store.getGlobal().pipe(Effect.mapError(mapError)))
      .handle("config.updateGlobal", ({ payload }) =>
        store.updateGlobal(payload.config).pipe(Effect.mapError(mapUpdateError)),
      )
      .handle("config.get", () =>
        response(
          Effect.gen(function* () {
            const location = yield* Location.Service
            return yield* store
              .get({ directory: location.directory, workspaceID: location.workspaceID })
              .pipe(Effect.mapError(mapError))
          }),
        ),
      )
      .handle("config.update", ({ payload }) =>
        response(
          Effect.gen(function* () {
            const location = yield* Location.Service
            return yield* store
              .update({ directory: location.directory, workspaceID: location.workspaceID }, payload.config)
              .pipe(Effect.mapError(mapUpdateError))
          }),
        ),
      )
      .handle("config.claudeImportPreview", () =>
        Effect.gen(function* () {
          const location = yield* Location.Service
          return yield* store.claudeImportPreview(location.directory).pipe(Effect.mapError(mapError))
        }),
      )
      .handle("config.claudeImportApply", ({ payload }) =>
        Effect.gen(function* () {
          const location = yield* Location.Service
          return yield* store
            .claudeImportApply(location.directory, payload.sections)
            .pipe(Effect.mapError(mapError))
        }),
      )
  }),
)
