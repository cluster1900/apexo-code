import { Location } from "@apexo/schema/location"
import { Vcs } from "@apexo/schema/vcs"
import { NonNegativeInt } from "@apexo/schema/schema"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/unstable/httpapi"
import { InvalidRequestError } from "../errors"
import { LocationQuery, locationQueryOpenApi } from "./location"

const DiffQuery = Schema.Struct({
  ...LocationQuery.fields,
  mode: Vcs.Mode,
  context: Schema.NumberFromString.pipe(Schema.decodeTo(NonNegativeInt), Schema.optional),
})

export const VcsGroup = HttpApiGroup.make("server.vcs")
  .add(
    HttpApiEndpoint.get("vcs.get", "/api/vcs", {
      query: LocationQuery,
      success: Location.response(Vcs.Info),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.vcs.get",
          summary: "Get VCS info",
          description: "Retrieve current and default git branch information for a location.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("vcs.status", "/api/vcs/status", {
      query: LocationQuery,
      success: Location.response(Schema.Array(Vcs.FileStatus)),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.vcs.status",
          summary: "Get VCS status",
          description: "Retrieve modified, added, and deleted file status for a location.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("vcs.diff", "/api/vcs/diff", {
      query: DiffQuery,
      success: Location.response(Schema.Array(Vcs.FileDiff)),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.vcs.diff",
          summary: "Get VCS diff",
          description: "Retrieve structured per-file diffs for working tree or branch changes.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("vcs.diffRaw", "/api/vcs/diff/raw", {
      query: LocationQuery,
      success: Location.response(Schema.String),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.vcs.diffRaw",
          summary: "Get raw VCS diff",
          description: "Retrieve raw unified diff text for working tree changes.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("vcs.apply", "/api/vcs/apply", {
      query: LocationQuery,
      payload: Vcs.ApplyInput,
      success: Location.response(Vcs.ApplyResult),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.vcs.apply",
          summary: "Apply VCS patch",
          description: "Apply a unified git patch to the location working tree.",
        }),
      ),
  )
  .annotateMerge(OpenApi.annotations({ title: "vcs", description: "Location-scoped version control routes." }))
