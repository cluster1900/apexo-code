import { Location } from "@apexo/schema/location"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/unstable/httpapi"

export const LocationQuery = Schema.Struct({
  location: Schema.optional(
    Schema.Struct({
      directory: Schema.optional(Schema.String),
      workspace: Schema.optional(Schema.String),
    }),
  ),
}).annotate({ identifier: "LocationQuery" })

export const locationQueryOpenApi = OpenApi.annotations({
  transform: (operation) => {
    const parameters = operation.parameters
    if (!Array.isArray(parameters)) return operation
    return {
      ...operation,
      parameters: parameters.map((parameter) =>
        parameter?.name === "location" && parameter?.in === "query"
          ? { ...parameter, style: "deepObject", explode: true }
          : parameter,
      ),
    }
  },
})

export const LocationGroup = HttpApiGroup.make("server.location")
  .add(
    HttpApiEndpoint.get("location.get", "/api/location", {
      query: LocationQuery,
      success: Location.Details,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.location.get",
          summary: "Get location",
          description: "Resolve the requested location or the server default location.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("location.path", "/api/path", {
      query: LocationQuery,
      success: Location.Path,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.location.path",
          summary: "Get location paths",
          description: "Retrieve global and location-specific filesystem paths.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("location.dispose", "/api/location/dispose", {
      query: LocationQuery,
      success: Schema.Boolean,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.location.dispose",
          summary: "Dispose location runtime",
          description: "Invalidate cached location-scoped services so they reload on next access.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("location.disposeAll", "/api/global/dispose", {
      success: Schema.Boolean,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "v2.location.disposeAll",
        summary: "Dispose all location runtimes",
        description: "Invalidate all cached location-scoped services across the server.",
      }),
    ),
  )
