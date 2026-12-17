import { Vcs } from "@apexo/core/vcs"
import { InvalidRequestError } from "@apexo/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { Api } from "../api"
import { response } from "../location"

export const VcsHandler = HttpApiBuilder.group(Api, "server.vcs", (handlers) =>
  handlers
    .handle("vcs.get", () =>
      response(
        Effect.gen(function* () {
          const vcs = yield* Vcs.Service
          return yield* vcs.info()
        }),
      ),
    )
    .handle("vcs.status", () =>
      response(
        Effect.gen(function* () {
          const vcs = yield* Vcs.Service
          return yield* vcs.status()
        }),
      ),
    )
    .handle("vcs.diff", ({ query }) =>
      response(
        Effect.gen(function* () {
          const vcs = yield* Vcs.Service
          return yield* vcs.diff(query.mode, query.context === undefined ? undefined : { context: query.context })
        }),
      ),
    )
    .handle("vcs.diffRaw", () =>
      response(
        Effect.gen(function* () {
          const vcs = yield* Vcs.Service
          return yield* vcs.diffRaw()
        }),
      ),
    )
    .handle("vcs.apply", ({ payload }) =>
      response(
        Effect.gen(function* () {
          const vcs = yield* Vcs.Service
          return yield* vcs
            .apply(payload)
            .pipe(Effect.mapError((error) => new InvalidRequestError({ message: error.message, kind: error.reason })))
        }),
      ),
    ),
)
