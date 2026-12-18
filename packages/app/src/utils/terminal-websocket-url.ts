import type { ApexoClient } from "@apexo/sdk/v2/client"
import type { useLanguage } from "@/context/language"
import type { ServerProtocol } from "@/utils/server-protocol"

export async function terminalConnectTicket(input: {
  client: ApexoClient
  protocol?: ServerProtocol
  ptyID: string
  directory: string
  t: ReturnType<typeof useLanguage>["t"]
}) {
  const options = { throwOnError: false, headers: { "x-apexo-ticket": "1" } } as const
  const result = await input.client.v2.pty
    .connectToken({ ptyID: input.ptyID, location: { directory: input.directory } }, options)
    .then(({ response, data }) => ({ status: response.status, ticket: data?.data?.ticket }))

  if (result.status === 200 && result.ticket) return result.ticket
  if (result.status === 403) throw new Error(input.t("terminal.connectTicket.csrfError"))
  throw new Error(input.t("terminal.connectTicket.statusError", { status: result.status }))
}

export function terminalWebSocketURL(input: {
  protocol?: ServerProtocol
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
  const next = new URL(`${input.url}/api/pty/${input.id}/connect`)
  next.searchParams.set("location[directory]", input.directory)
  next.searchParams.set("cursor", String(input.cursor))
  next.protocol = next.protocol === "https:" ? "wss:" : "ws:"
  if (input.ticket) next.searchParams.set("ticket", input.ticket)
  return next
}
