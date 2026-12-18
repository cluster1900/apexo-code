import type { ApexoClient } from "@apexo/sdk/v2/client"

export function serverProtocol(client: ApexoClient) {
  const cache = { current: undefined as Promise<"v2"> | undefined }
  return (signal: AbortSignal) =>
    (cache.current ??= (async () => {
      await client.v2.health.get({ signal, throwOnError: true })
      return "v2" as const
    })().catch((error: unknown) => {
      // A cancelled panel must not poison the next caller's protocol probe.
      cache.current = undefined
      throw error
    }))
}
