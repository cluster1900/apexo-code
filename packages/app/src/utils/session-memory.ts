import type { ApexoClient } from "@apexo/sdk/v2/client"

export class MemoryActionError extends Error {
  constructor(readonly code: "restricted" | "forbidden" | "changed" | "missing" | "unavailable" | "failed") {
    super("Memory management request failed")
  }
}

function checked<T>(result: { data?: T; error?: unknown; response: Response }, status = false) {
  if (result.error || !result.response.ok) {
    const code = result.response.status
    throw new MemoryActionError(
      code === 403
        ? "forbidden"
        : code === 409
          ? status
            ? "restricted"
            : "changed"
          : code === 404
            ? "missing"
            : code === 503
              ? "unavailable"
              : "failed",
    )
  }
  return { ...result, data: result.data! }
}

export function memoryActions(client: ApexoClient, sessionID: string, _protocol?: Promise<"v2">) {
  return {
    status: async (signal: AbortSignal) =>
      checked(await client.v2.memory.status({ sessionID }, { signal, throwOnError: false }), true),
    toggle: async (enabled: boolean, signal: AbortSignal) =>
      checked(
        await client.v2.memory.toggle({ sessionID, memoryModeUpdate: { enabled } }, { signal, throwOnError: false }),
      ),
    list: async (query: string, signal: AbortSignal) =>
      checked(await client.v2.memory.list({ sessionID, query }, { signal, throwOnError: false })),
    get: async (path: string, signal: AbortSignal) =>
      checked(await client.v2.memory.preview({ sessionID, path }, { signal, throwOnError: false })),
    forget: async (memoryNoteForget: { path: string; hash: string }, signal: AbortSignal) =>
      checked(await client.v2.memory.forget({ sessionID, memoryNoteForget }, { signal, throwOnError: false })),
  }
}
