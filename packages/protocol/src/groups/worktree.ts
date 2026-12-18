import { Worktree } from "@apexo/schema/worktree"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/unstable/httpapi"
import { InvalidRequestError } from "../errors"
import { LocationQuery, locationQueryOpenApi } from "./location"

export const WorktreeGroup = HttpApiGroup.make("server.worktree")
  .add(
    HttpApiEndpoint.post("worktree.create", "/api/worktree", {
      query: LocationQuery,
      payload: Worktree.CreateInput,
      success: Worktree.Info,
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.worktree.create",
          summary: "Create git worktree",
          description: "Create a new git worktree for the current project.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.delete("worktree.remove", "/api/worktree", {
      query: LocationQuery,
      payload: Worktree.RemoveInput,
      success: Schema.Boolean,
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.worktree.remove",
          summary: "Remove git worktree",
          description: "Remove a git worktree and unregister it from the project.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("worktree.reset", "/api/worktree/reset", {
      query: LocationQuery,
      payload: Worktree.ResetInput,
      success: Schema.Boolean,
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.worktree.reset",
          summary: "Reset git worktree",
          description: "Hard-reset a git worktree back to the default branch.",
        }),
      ),
  )
  .annotateMerge(OpenApi.annotations({ title: "worktree", description: "Git worktree management routes." }))
