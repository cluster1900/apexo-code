import { expect, test } from "bun:test"
import { createApexoClient } from "@apexo/sdk/v2"
import { sessionTransport } from "@apexo/tui/transport/session"
import { taskActions } from "@apexo/tui/util/session-tasks"
import { goalActions } from "@apexo/tui/component/session-goal"

test("Session panels use native V2 routes", async () => {
  const requests: string[] = []
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      requests.push(path)
      if (path.endsWith("/goal")) return Response.json(null)
      if (path.endsWith("/task") || path.endsWith("/process") || path.endsWith("/schedule")) return Response.json([])
      return new Response("Unexpected fixture route", { status: 404 })
    },
  })
  try {
    const client = createApexoClient({ baseUrl: server.url.href })
    const transport = sessionTransport(client, undefined, "native")
    const selected = async (signal: AbortSignal) => (await transport(signal)).kind
    const tasks = taskActions(client, () => "parent", selected)
    const goals = goalActions(
      client,
      async () => "parent",
      () => undefined,
      selected,
    )
    const signal = new AbortController().signal
    expect(await tasks.list(signal)).toEqual({ native: true, items: [], issues: [] })
    expect(await goals.get(signal)).toBeNull()
    expect(requests.toSorted()).toEqual(
      [
        "/api/session/parent/task",
        "/api/session/parent/process",
        "/api/session/parent/schedule",
        "/api/session/parent/goal",
      ].toSorted(),
    )
  } finally {
    await server.stop(true)
  }
})
