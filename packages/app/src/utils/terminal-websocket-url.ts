import type { ApexoClient } from "@apexo/sdk/v2/client"
import type { useLanguage } from "@/context/language"
import { authTokenFromCredentials } from "@/utils/server"
import type { ServerProtocol } from "@/utils/server-protocol"

export async function terminalConnectTicket(input: {
  client: ApexoClient
  protocol: ServerProtocol
  ptyID: string
  directory: string
  t: ReturnType<typeof useLanguage>["t"]
}) {
  const options = { throwOnError: false, headers: { "x-apexo-ticket": "1" } } as const
  const result =
    input.protocol === "v1"
      ? await input.client.pty
          .connectToken({ ptyID: input.ptyID, directory: input.directory }, options)
          .then(({ response, data }) => ({ status: response.status, ticket: data?.ticket }))
          .catch((err: unknown) => {
            if (err instanceof Error && err.message.includes("Request is not supported")) return
            throw err
          })
      : await input.client.v2.pty
          .connectToken({ ptyID: input.ptyID, location: { directory: input.directory } }, options)
          .then(({ response, data }) => ({ status: response.status, ticket: data?.data?.ticket }))

  if (!result) return
  if (result.status === 200 && result.ticket) return result.ticket
  if (input.protocol === "v1" && (result.status === 404 || result.status === 405)) return
  if (result.status === 403) throw new Error(input.t("terminal.connectTicket.csrfError"))
  throw new Error(input.t("terminal.connectTicket.statusError", { status: result.status }))
}

export function terminalWebSocketURL(input: {
  protocol?: "v1" | "v2"
  url: string
  id: string
  directory: string
  cursor: number
  ticket?: string
  sameOrigin?: boolean
  username?: string
  password?: string
  authToken?: boolean
}) {
  const isV1 = input.protocol === "v1"
  const next = new URL(`${input.url}${isV1 ? `/pty/${input.id}/connect` : `/api/pty/${input.id}/connect`}`)
  if (isV1) {
    next.searchParams.set("directory", input.directory)
  } else {
    next.searchParams.set("location[directory]", input.directory)
  }
  next.searchParams.set("cursor", String(input.cursor))
  next.protocol = next.protocol === "https:" ? "wss:" : "ws:"
  if (input.ticket) {
    next.searchParams.set("ticket", input.ticket)
    return next
  }
  if (isV1 && input.password && (!input.sameOrigin || input.authToken)) {
    next.searchParams.set(
      "auth_token",
      authTokenFromCredentials({ username: input.username, password: input.password }),
    )
  }
  return next
}
