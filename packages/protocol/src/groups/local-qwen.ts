import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/unstable/httpapi"
import { ServiceUnavailableError } from "../errors"

export const LocalQwenGroup = HttpApiGroup.make("server.localQwen")
  .add(
    HttpApiEndpoint.get("localQwen.status", "/api/local-qwen", {
      success: Schema.Struct({
        report: Schema.String,
        status: Schema.Unknown,
      }),
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "v2.localQwen.status",
        summary: "Inspect local Qwen runtime status",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("localQwen.run", "/api/local-qwen", {
      payload: Schema.Struct({
        action: Schema.String.pipe(Schema.optional),
      }),
      success: Schema.Struct({
        ok: Schema.Boolean,
        report: Schema.String,
        status: Schema.Unknown,
      }),
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "v2.localQwen.run",
        summary: "Run local Qwen command",
      }),
    ),
  )
  .annotateMerge(OpenApi.annotations({ title: "localQwen", description: "Local Qwen sidecar management routes." }))
