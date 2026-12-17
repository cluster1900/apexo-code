import { ClaudeImport } from "@apexo/schema/claude-import"
import { Location } from "@apexo/schema/location"
import { Context, Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, OpenApi } from "effect/unstable/httpapi"
import { InvalidRequestError, ServiceUnavailableError } from "../errors"
import { LocationQuery, locationQueryOpenApi } from "./location"

const ConfigRecord = Schema.Record(Schema.String, Schema.Unknown)

export const makeConfigGroup = <LocationId extends HttpApiMiddleware.AnyId, LocationService>(
  locationMiddleware: Context.Key<LocationId, LocationService>,
) =>
  HttpApiGroup.make("server.config")
    .add(
      HttpApiEndpoint.get("config.getGlobal", "/api/global/config", {
        success: ConfigRecord,
        error: ServiceUnavailableError,
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "v2.config.getGlobal",
          summary: "Get global configuration",
          description: "Read the redacted global Apexo configuration document.",
        }),
      ),
      HttpApiEndpoint.patch("config.updateGlobal", "/api/global/config", {
        payload: Schema.Struct({ config: ConfigRecord }),
        success: ConfigRecord,
        error: [InvalidRequestError, ServiceUnavailableError],
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "v2.config.updateGlobal",
          summary: "Update global configuration",
          description: "Merge a configuration patch into the global Apexo configuration file.",
        }),
      ),
      HttpApiEndpoint.get("config.get", "/api/config", {
        query: LocationQuery,
        success: Location.response(ConfigRecord),
        error: ServiceUnavailableError,
      })
        .middleware(locationMiddleware)
        .annotateMerge(locationQueryOpenApi)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "v2.config.get",
            summary: "Get location configuration",
            description: "Read the merged redacted Apexo configuration for a location.",
          }),
        ),
      HttpApiEndpoint.patch("config.update", "/api/config", {
        query: LocationQuery,
        payload: Schema.Struct({ config: ConfigRecord }),
        success: Location.response(ConfigRecord),
        error: [InvalidRequestError, ServiceUnavailableError],
      })
        .middleware(locationMiddleware)
        .annotateMerge(locationQueryOpenApi)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "v2.config.update",
            summary: "Update location configuration",
            description: "Merge a configuration patch into the location Apexo configuration file.",
          }),
        ),
      HttpApiEndpoint.get("config.claudeImportPreview", "/api/config/import-claude", {
        query: LocationQuery,
        success: ClaudeImport.Preview,
        error: ServiceUnavailableError,
      })
        .middleware(locationMiddleware)
        .annotateMerge(locationQueryOpenApi)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "v2.config.claudeImportPreview",
            summary: "Preview Claude settings import",
            description: "Inspect discoverable Claude settings available to import into Apexo.",
          }),
        ),
      HttpApiEndpoint.post("config.claudeImportApply", "/api/config/import-claude", {
        query: LocationQuery,
        payload: ClaudeImport.ApplyInput,
        success: ClaudeImport.ApplyResult,
        error: ServiceUnavailableError,
      })
        .middleware(locationMiddleware)
        .annotateMerge(locationQueryOpenApi)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "v2.config.claudeImportApply",
            summary: "Apply Claude settings import",
            description: "Import selected Claude settings sections into the global Apexo configuration.",
          }),
        ),
    )
    .annotateMerge(OpenApi.annotations({ title: "config", description: "Global and location configuration routes." }))
