import type { ApexoClient } from "@apexo/sdk/v2"

export function sessionTransport(
  client: ApexoClient,
  directory?: string,
  _selection: "auto" | "native" = "native",
  owner?: AbortSignal,
  _sessionID?: string,
) {
  const cache: { current?: Promise<SessionTransport> } = {}
  return (_signal?: AbortSignal): Promise<SessionTransport> =>
    (cache.current ??= (async () => {
      const { nativeSessionTransport } = await import("./native-session")
      return nativeSessionTransport(client, directory, owner)
    })().catch((error: unknown) => {
      cache.current = undefined
      throw error
    }))
}

export type SessionTransport = import("./native-session").NativeSessionTransport
