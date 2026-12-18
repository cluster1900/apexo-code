import { Location } from "@apexo/core/location"
import { LocationServiceMap } from "@apexo/core/location-service-map"
import { ProjectV2 } from "@apexo/core/project"
import { ProjectCatalog } from "@apexo/core/project/catalog"
import { InvalidRequestError, ProjectNotFoundError, ServiceUnavailableError } from "@apexo/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { Api } from "../api"

export const ProjectHandler = HttpApiBuilder.group(Api, "server.project", (handlers) =>
  Effect.gen(function* () {
    const projects = yield* ProjectCatalog.Service
    const projectV2 = yield* ProjectV2.Service
    const locations = yield* LocationServiceMap.Service
    return handlers
      .handle("project.list", () =>
        projects.list.pipe(
          Effect.mapError((error) => new ServiceUnavailableError({ message: error.message, service: "project" })),
        ),
      )
      .handle(
        "project.current",
        Effect.fn(function* () {
          const location = yield* Location.Service
          return location.project
        }),
      )
      .handle(
        "project.initGit",
        Effect.fn(function* () {
          const location = yield* Location.Service
          const next = yield* projects.initGit({ directory: location.directory }).pipe(
            Effect.mapError((error) =>
              error._tag === "ProjectCatalog.InitGitError"
                ? new InvalidRequestError({ message: error.message, kind: "git" })
                : new ServiceUnavailableError({ message: error.message, service: "project" }),
            ),
          )
          if (next.id !== location.project.id || next.worktree !== location.project.directory) {
            yield* locations.invalidate({
              directory: location.directory,
              workspaceID: location.workspaceID,
            })
          }
          return next
        }),
      )
      .handle(
        "project.directories",
        Effect.fn(function* (ctx) {
          return yield* projectV2.directories({ projectID: ctx.params.projectID })
        }),
      )
      .handle(
        "project.update",
        Effect.fn(function* (ctx) {
          return yield* projects
            .update({
              projectID: ctx.params.projectID,
              ...ctx.payload,
            })
            .pipe(
              Effect.mapError((error) =>
                error._tag === "ProjectCatalog.NotFoundError"
                  ? new ProjectNotFoundError({
                      projectID: error.projectID,
                      message: `Project not found: ${error.projectID}`,
                    })
                  : new ServiceUnavailableError({ message: error.message, service: "project" }),
              ),
            )
        }),
      )
  }),
)
