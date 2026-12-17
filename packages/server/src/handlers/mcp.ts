import { Config } from "@apexo/core/config"
import { ConfigStore } from "@apexo/core/config-store"
import { Location } from "@apexo/core/location"
import { MCP } from "@apexo/core/mcp"
import { PluginBundleRuntime } from "@apexo/core/plugin-bundle-runtime"
import { ConflictError, InvalidRequestError, ServiceUnavailableError } from "@apexo/protocol/errors"
import { McpServerNotFoundError } from "@apexo/protocol/groups/mcp"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { Api } from "../api"
import { response } from "../location"

export const McpHandler = HttpApiBuilder.group(Api, "server.mcp", (handlers) =>
  Effect.gen(function* () {
    const configStore = yield* ConfigStore.Service
    return handlers
      .handle("mcp.status", () =>
        Effect.gen(function* () {
          const mcp = yield* MCP.Service
          return yield* mcp.status
        }),
      )
      .handle("mcp.add", ({ payload }) =>
        Effect.gen(function* () {
          const location = yield* Location.Service
          const config = yield* Config.Service
          const runtime = yield* PluginBundleRuntime.Service
          const mcp = yield* MCP.Service
          yield* configStore
            .writeMcp(location.directory, { name: payload.name, config: payload.config })
            .pipe(
              Effect.mapError((error) =>
                error.invalid
                  ? new InvalidRequestError({ message: error.message, kind: "config" })
                  : new ServiceUnavailableError({ message: error.message, service: "mcp" }),
              ),
            )
          if (config.reload) yield* config.reload()
          yield* runtime
            .reload()
            .pipe(
              Effect.mapError((error) =>
                error.code === "invalid" || error.code === "unsupported"
                  ? new InvalidRequestError({ message: error.message, kind: error.code })
                  : new ServiceUnavailableError({ message: error.message, service: "mcp" }),
              ),
            )
          return yield* mcp.status
        }),
      )
      .handle("mcp.resources", () =>
        response(
          Effect.gen(function* () {
            const mcp = yield* MCP.Service
            const catalog = yield* mcp
              .resources()
              .pipe(Effect.mapError((error) => new ServiceUnavailableError({ message: error.message, service: "mcp" })))
            return {
              resources: catalog.resources.map((item) => ({
                server: item.server,
                name: item.name,
                uri: item.uri,
                ...(item.description === undefined ? {} : { description: item.description }),
                ...(item.mimeType === undefined ? {} : { mimeType: item.mimeType }),
              })),
              errors: catalog.errors,
            }
          }),
        ),
      )
      .handle("mcp.connect", ({ params }) => manage("connect", params.server))
      .handle("mcp.disconnect", ({ params }) => manage("disconnect", params.server))
      .handle("mcp.retry", ({ params }) => manage("retry", params.server))
      .handle("mcp.resetPreference", ({ params }) => manage("resetPreference", params.server))
      .handle("mcp.authStart", ({ params }) =>
        Effect.gen(function* () {
          const mcp = yield* MCP.Service
          return yield* mcp.authStart(params.server).pipe(Effect.mapError(mapError))
        }),
      )
      .handle("mcp.authCancel", ({ params }) =>
        Effect.gen(function* () {
          const mcp = yield* MCP.Service
          yield* mcp.authCancel(params.server, params.flowID).pipe(Effect.mapError(mapError))
          return true
        }),
      )
  }),
)

function manage(action: "connect" | "disconnect" | "retry" | "resetPreference", server: string) {
  return Effect.gen(function* () {
    const mcp = yield* MCP.Service
    yield* mcp[action](server).pipe(Effect.mapError(mapError))
    return true
  })
}

function mapError(error: MCP.Failure) {
  if (error.code === "not_found")
    return new McpServerNotFoundError({
      server: error.server ?? "",
      message: error.message,
    })
  if (error.code === "busy")
    return new ConflictError({
      message: error.message,
      resource: error.server ?? "",
    })
  if (["invalid", "unsupported", "auth"].includes(error.code))
    return new InvalidRequestError({
      message: error.message,
      kind: error.code,
    })
  return new ServiceUnavailableError({
    message: error.message,
    service: "mcp",
  })
}
