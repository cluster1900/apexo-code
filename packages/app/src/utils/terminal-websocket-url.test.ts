import { createApexoClient } from "@apexo/sdk/v2/client"
import { expect, test } from "bun:test"
import { createServer } from "node:http"
import { nativeFetch } from "./fixtures/native-fetch"
import { terminalConnectTicket, terminalWebSocketURL } from "./terminal-websocket-url"

for (const protocol of ["v1", "v2"] as const) {
  test(`embedded terminal negotiates a scoped ${protocol} WebSocket ticket`, async () => {
    const directory = "/project with spaces"
    const prefix = protocol === "v1" ? "/pty" : "/api/pty"
    const scope = protocol === "v1" ? "directory" : "location[directory]"
    const server = createServer((req, res) => {
      const url = new URL(req.url!, "http://localhost")
      if (req.method !== "POST" || req.headers["x-apexo-ticket"] !== "1" || url.searchParams.get(scope) !== directory) {
        return res.writeHead(400).end()
      }
      if (url.pathname === `${prefix}/pty_denied/connect-token`) return res.writeHead(403).end()
      if (url.pathname !== `${prefix}/pty_live/connect-token`) return res.writeHead(404).end()
      const data = { ticket: "fixture-ticket" }
      return res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify(protocol === "v1" ? data : { data }))
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    try {
      const address = server.address()
      if (!address || typeof address === "string") throw new Error("Missing test port")
      const url = `http://127.0.0.1:${address.port}`
      const client = createApexoClient({ baseUrl: url, fetch: nativeFetch })
      const input = { client, protocol, directory, t: String }
      const ticket = await terminalConnectTicket({ ...input, ptyID: "pty_live" })
      const socket = terminalWebSocketURL({ protocol, url, directory, id: "pty_live", cursor: 0, ticket })
      expect(socket.pathname).toBe(`${prefix}/pty_live/connect`)
      expect(socket.searchParams.get(scope)).toBe(directory)
      expect(socket.searchParams.get("ticket")).toBe("fixture-ticket")
      await expect(terminalConnectTicket({ ...input, ptyID: "pty_denied" })).rejects.toThrow(
        "terminal.connectTicket.csrfError",
      )
      const missing = terminalConnectTicket({ ...input, ptyID: "pty_missing" })
      if (protocol === "v1") expect(await missing).toBeUndefined()
      if (protocol === "v2") await expect(missing).rejects.toThrow("terminal.connectTicket.statusError")
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
}
