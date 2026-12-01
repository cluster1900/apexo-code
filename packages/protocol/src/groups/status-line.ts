import { StatusLine } from "@apexo/schema/status-line"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/unstable/httpapi"
import { InvalidRequestError, ServiceUnavailableError } from "../errors"

export const StatusLineGroup = HttpApiGroup.make("server.statusLine")
  .add(
    HttpApiEndpoint.get("statusLine.getConfig", "/api/status-line/config", {
      success: StatusLine.ConfigResponse,
      error: [ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "v2.statusLine.getConfig",
        summary: "Get user status line configuration",
        description: "Return the user-scoped status line configuration from global tui.json.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("statusLine.updateConfig", "/api/status-line/config", {
      payload: StatusLine.Config,
      success: StatusLine.ConfigResponse,
      error: [InvalidRequestError, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "v2.statusLine.updateConfig",
        summary: "Update user status line configuration",
        description: "Persist user-scoped status line configuration to global tui.json.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("statusLine.render", "/api/status-line/render", {
      payload: StatusLine.RenderRequest,
      success: StatusLine.Rendered,
      error: [InvalidRequestError, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "v2.statusLine.render",
        summary: "Render status line",
        description:
          "Render the active user-configured status line (builtin segments or user-level command script) for the provided session context.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "statusLine",
      description: "User-scoped customizable status line configuration and host rendering.",
    }),
  )
