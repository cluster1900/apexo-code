import { Global } from "@apexo/core/global"
import { AppProcess } from "@apexo/core/process"
import { StatusLineService } from "@apexo/core/status-line"
import { ServiceUnavailableError } from "@apexo/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { Api } from "../api"

export const StatusLineHandler = HttpApiBuilder.group(Api, "server.statusLine", (handlers) =>
  Effect.gen(function* () {
    const global = yield* Global.Service
    const processes = yield* AppProcess.Service
    const unavailable = (message: string) =>
      new ServiceUnavailableError({ message, service: "statusLine" })

    return handlers
      .handle("statusLine.getConfig", () =>
        Effect.tryPromise({
          try: () => StatusLineService.loadUserConfig(global.config),
          catch: () => unavailable("Failed to load user status line configuration"),
        }),
      )
      .handle("statusLine.updateConfig", (ctx) =>
        Effect.tryPromise({
          try: () => StatusLineService.saveUserConfig(global.config, ctx.payload),
          catch: () => unavailable("Failed to save user status line configuration"),
        }),
      )
      .handle("statusLine.render", (ctx) =>
        Effect.tryPromise({
          try: () => StatusLineService.render(global.config, ctx.payload, processes),
          catch: () => unavailable("Failed to render status line"),
        }),
      )
  }),
)
