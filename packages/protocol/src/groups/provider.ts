import { Provider } from "@apexo/schema/provider"
import { Location } from "@apexo/schema/location"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/unstable/httpapi"
import { ConflictError, InvalidRequestError, ProviderNotFoundError, ServiceUnavailableError } from "../errors"
import { LocationQuery, locationQueryOpenApi } from "./location"

export const ProviderGroup = HttpApiGroup.make("server.provider")
  .add(
    HttpApiEndpoint.put("provider.importCustom", "/api/provider/:providerID/custom", {
      params: { providerID: Provider.ID.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]*$/)) },
      query: LocationQuery,
      payload: Schema.Struct({
        definition: Provider.CustomDefinition,
        apiKey: Schema.optional(Schema.NonEmptyString),
        replace: Schema.optional(Schema.Boolean),
      }),
      success: HttpApiSchema.NoContent,
      error: [InvalidRequestError, ConflictError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.provider.importCustom",
          summary: "Import a custom provider",
          description:
            "Save a server-wide OpenAI-compatible provider and its models. A supplied API key is stored as a credential.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("provider.disconnectCustom", "/api/provider/:providerID/custom/disconnect", {
      params: { providerID: Provider.ID },
      query: LocationQuery,
      success: HttpApiSchema.NoContent,
      error: ProviderNotFoundError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.provider.disconnectCustom",
          summary: "Disconnect an imported provider without removing its definition",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("provider.listCustom", "/api/provider/custom", {
      query: LocationQuery,
      success: Location.response(Schema.Array(Provider.SavedCustom)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.provider.listCustom",
          summary: "List saved custom providers",
          description: "Retrieve saved custom providers, including disconnected definitions, with request headers omitted.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.delete("provider.removeCustom", "/api/provider/:providerID/custom", {
      params: { providerID: Provider.ID },
      query: LocationQuery,
      success: HttpApiSchema.NoContent,
      error: ProviderNotFoundError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({ identifier: "v2.provider.removeCustom", summary: "Remove an imported provider" }),
      ),
  )
  .add(
    HttpApiEndpoint.get("provider.list", "/api/provider", {
      query: LocationQuery,
      success: Location.response(Schema.Array(Provider.Info)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.provider.list",
          summary: "List providers",
          description: "Retrieve active AI providers so clients can show provider availability and configuration.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("provider.get", "/api/provider/:providerID", {
      params: { providerID: Provider.ID },
      query: LocationQuery,
      success: Location.response(Provider.Info),
      error: [ProviderNotFoundError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "v2.provider.get",
          summary: "Get provider",
          description: "Retrieve a single AI provider so clients can inspect its availability and endpoint settings.",
        }),
      ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "providers",
      description: "Experimental provider routes.",
    }),
  )
