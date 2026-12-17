import { Project } from "@apexo/schema/project"
import { Context, Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, OpenApi } from "effect/unstable/httpapi"
import { InvalidRequestError, ProjectNotFoundError, ServiceUnavailableError } from "../errors"
import { LocationQuery, locationQueryOpenApi } from "./location"

export const makeProjectGroup = <LocationId extends HttpApiMiddleware.AnyId, LocationService>(
  locationMiddleware: Context.Key<LocationId, LocationService>,
) =>
  HttpApiGroup.make("server.project")
    .add(
      HttpApiEndpoint.get("project.list", "/api/project", {
        success: Schema.Array(Project.Info),
        error: ServiceUnavailableError,
      }).annotateMerge(OpenApi.annotations({ identifier: "v2.project.list", summary: "List persisted projects" })),
      HttpApiEndpoint.get("project.current", "/api/project/current", {
        query: LocationQuery,
        success: Project.Current,
      })
        .middleware(locationMiddleware)
        .annotateMerge(locationQueryOpenApi)
        .annotateMerge(
          OpenApi.annotations({ identifier: "v2.project.current", summary: "Resolve the current project" }),
        ),
      HttpApiEndpoint.post("project.initGit", "/api/project/git/init", {
        query: LocationQuery,
        success: Project.Info,
        error: [InvalidRequestError, ServiceUnavailableError],
      })
        .middleware(locationMiddleware)
        .annotateMerge(locationQueryOpenApi)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "v2.project.initGit",
            summary: "Initialize git repository",
            description: "Initialize a git repository for the current location and return the resolved project.",
          }),
        ),
      HttpApiEndpoint.get("project.directories", "/api/project/:projectID/directories", {
        params: { projectID: Project.ID },
        success: Schema.Array(Project.Directory),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "v2.project.directories",
          summary: "List project directories",
          description: "List known worktree and copy directories registered for a project.",
        }),
      ),
      HttpApiEndpoint.patch("project.update", "/api/project/:projectID", {
        params: { projectID: Project.ID },
        payload: Project.UpdateInput,
        success: Project.Info,
        error: [ProjectNotFoundError, ServiceUnavailableError],
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "v2.project.update",
          summary: "Update project metadata",
          description: "Update project display properties such as name, icon, and startup commands.",
        }),
      ),
    )
    .annotateMerge(OpenApi.annotations({ title: "project", description: "Native project catalog and identity." }))
