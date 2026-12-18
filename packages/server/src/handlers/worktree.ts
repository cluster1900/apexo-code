import { WorktreeV2 } from "@apexo/core/worktree"
import { InvalidRequestError } from "@apexo/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { Api } from "../api"

const mapError = (error: WorktreeV2.Failure) => new InvalidRequestError({ message: error.message, kind: error.code })

export const WorktreeHandler = HttpApiBuilder.group(Api, "server.worktree", (handlers) =>
  handlers
    .handle("worktree.create", ({ payload }) =>
      Effect.gen(function* () {
        const worktrees = yield* WorktreeV2.Service
        return yield* worktrees.create(payload).pipe(Effect.mapError(mapError))
      }),
    )
    .handle("worktree.remove", ({ payload }) =>
      Effect.gen(function* () {
        const worktrees = yield* WorktreeV2.Service
        return yield* worktrees.remove(payload).pipe(Effect.mapError(mapError))
      }),
    )
    .handle("worktree.reset", ({ payload }) =>
      Effect.gen(function* () {
        const worktrees = yield* WorktreeV2.Service
        return yield* worktrees.reset(payload).pipe(Effect.mapError(mapError))
      }),
    ),
)
