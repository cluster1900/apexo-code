import { verifiedMigratedWorktreePaths } from "@apexo/core/app-directory"
import { Global } from "@apexo/core/global"
import { Location } from "@apexo/core/location"
import { LocationServiceMap } from "@apexo/core/location-service-map"
import { AbsolutePath } from "@apexo/core/schema"
import { Effect, RcMap } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { Api } from "../api"

export const LocationHandler = HttpApiBuilder.group(Api, "server.location", (handlers) =>
  Effect.gen(function* () {
    const global = yield* Global.Service
    const locations = yield* LocationServiceMap.Service
    return handlers
      .handle(
        "location.get",
        Effect.fn(function* () {
          const location = yield* Location.Service
          const aliases = verifiedMigratedWorktreePaths(global.data, location.directory)
          return new Location.Details({
            directory: location.directory,
            workspaceID: location.workspaceID,
            project: location.project,
            ...(aliases.length > 1 ? { aliases: aliases.map((alias) => AbsolutePath.make(alias)) } : {}),
          })
        }),
      )
      .handle(
        "location.path",
        Effect.fn(function* () {
          const location = yield* Location.Service
          return {
            home: global.home,
            state: global.state,
            config: global.config,
            worktree: location.project.directory,
            directory: location.directory,
          }
        }),
      )
      .handle(
        "location.dispose",
        Effect.fn(function* () {
          const location = yield* Location.Service
          yield* locations.invalidate({
            directory: location.directory,
            workspaceID: location.workspaceID,
          })
          return true
        }),
      )
      .handle(
        "location.disposeAll",
        Effect.fn(function* () {
          const refs = Array.from(yield* RcMap.keys(locations.rcMap))
          yield* Effect.forEach(refs, (ref) => locations.invalidate(ref), { discard: true })
          return true
        }),
      )
  }),
)
