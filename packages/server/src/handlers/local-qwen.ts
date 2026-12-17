import { ServiceUnavailableError } from "@apexo/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { Api } from "../api"

function toJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toJsonValue)
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [key, toJsonValue(entry)]),
    )
  }
  return value
}

export const LocalQwenHandler = HttpApiBuilder.group(Api, "server.localQwen", (handlers) =>
  handlers
    .handle("localQwen.status", () =>
      Effect.tryPromise({
        try: async () => {
          const { inspectLocalQwenStatus } = await import("@apexo/core/local-qwen")
          const status = toJsonValue(await inspectLocalQwenStatus({ ensureSidecar: false }))
          return { report: "", status }
        },
        catch: (error) =>
          new ServiceUnavailableError({
            message: error instanceof Error ? error.message : String(error),
            service: "local-qwen",
          }),
      }),
    )
    .handle("localQwen.run", ({ payload }) =>
      Effect.tryPromise({
        try: async () => {
          const { inspectLocalQwenStatus, runLocalQwenCommand } = await import("@apexo/core/local-qwen")
          const action = payload.action?.trim() || "status"
          const report = await runLocalQwenCommand(action)
          const status = toJsonValue(await inspectLocalQwenStatus({ ensureSidecar: false }))
          return { ok: true, report, status }
        },
        catch: (error) =>
          new ServiceUnavailableError({
            message: error instanceof Error ? error.message : String(error),
            service: "local-qwen",
          }),
      }),
    ),
)
