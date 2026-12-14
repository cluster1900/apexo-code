import { createServer } from "node:http"
import { expect, test } from "bun:test"
import { createApexoClient } from "@apexo/sdk/v2/client"
import { createServerSession } from "@/context/server-session"
import { createApiForServer, createSdkForServer } from "./server"
import { createCompatibleApi, isNativeSession, isNativeSessionEvent, restoreNativeSession } from "./server-compat"
import { adaptLegacySyncEvent } from "./server-event"

test("native prompt adapts the current wire contract and preserves admission controls", async () => {
  const requests: { path: string; authorization: string | null; body: unknown }[] = []
  const server = createServer(async (request, response) => {
    response.setHeader("access-control-allow-origin", "*")
    response.setHeader("access-control-allow-headers", "authorization, content-type")
    response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS")
    if (request.method === "OPTIONS") {
      response.writeHead(204).end()
      return
    }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined
    requests.push({ path: request.url!, authorization: request.headers.authorization ?? null, body })
    response.setHeader("content-type", "application/json")
    if (request.url!.includes("missing")) {
      response.writeHead(404).end(JSON.stringify({ message: "Session not found" }))
      return
    }
    if (request.method === "GET") {
      response.end(JSON.stringify({ data: { agent: "build", model: { id: "ordinary", providerID: "previous" } } }))
      return
    }
    if (request.url?.endsWith("/model") || request.url?.endsWith("/agent")) {
      response.writeHead(body.model?.id === "refused" ? 409 : 204).end()
      return
    }
    response.end(
      JSON.stringify({
        data: {
          admittedSeq: 42,
          id: "msg_input",
          sessionID: "ses_input",
          timeCreated: 123,
          delivery: "queue",
          prompt: { text: "hello" },
        },
      }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("HTTP fixture address unavailable")
  const connection = { url: `http://127.0.0.1:${address.port}`, username: "fixture", password: "secret" }
  const api = createCompatibleApi({
    protocol: Promise.resolve("v2"),
    current: createApiForServer({ server: connection }),
    legacy: (directory) => createSdkForServer({ server: connection, directory, throwOnError: true }),
  })
  const files = [
    { uri: "file:///workspace/example.txt", name: "example.txt", mention: { start: 0, end: 7, text: "example" } },
  ]
  const agents = [{ name: "reviewer", mention: { start: 8, end: 17, text: "@reviewer" } }]
  try {
    const result = await api.session.prompt({
      sessionID: "ses_input",
      id: "msg_input",
      text: "hello",
      files,
      agents,
      delivery: "queue",
      resume: false,
    })
    expect(requests[0]).toEqual({
      path: "/api/session/ses_input/prompt",
      authorization: `Basic ${btoa("fixture:secret")}`,
      body: {
        id: "msg_input",
        prompt: {
          text: "hello",
          files: [{ uri: files[0].uri, name: files[0].name, source: files[0].mention }],
          agents: [{ name: agents[0].name, source: agents[0].mention }],
        },
        delivery: "queue",
        resume: false,
      },
    })
    expect(result.admittedSeq).toBe(42)
    expect(result.id).toBe("msg_input")
    expect(result.delivery).toBe("queue")
    await expect(api.session.prompt({ sessionID: "missing", text: "hello" })).rejects.toBeDefined()
    expect(requests).toHaveLength(2)

    const prompt = { sessionID: "ses_input", text: "switch and send", agent: "plan" }
    await api.session.prompt({ ...prompt, model: { modelID: "selected", providerID: "custom" }, variant: "high" })
    expect(requests.slice(2).map(({ path, body }) => [path, body])).toEqual([
      ["/api/session/ses_input", undefined],
      ["/api/session/ses_input/agent", { agent: "plan" }],
      ["/api/session/ses_input/model", { model: { id: "selected", providerID: "custom", variant: "high" } }],
      ["/api/session/ses_input/prompt", { prompt: { text: prompt.text } }],
    ])
    await api.session.prompt({ ...prompt, agent: "build", model: { modelID: "ordinary", providerID: "previous" } })
    expect(requests.slice(6).map((r) => r.path)).toEqual(["/api/session/ses_input", "/api/session/ses_input/prompt"])
    await expect(
      api.session.prompt({ ...prompt, agent: "build", model: { modelID: "refused", providerID: "custom" } }),
    ).rejects.toBeDefined()
    expect(requests.slice(8).map((r) => r.path)).toEqual(["/api/session/ses_input", "/api/session/ses_input/model"])
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  }
})

test("native loop command and raw slash input share ordinary prompt admission", async () => {
  const requests: { method: string; path: string; body?: unknown }[] = []
  const server = createServer(async (request, response) => {
    response.setHeader("access-control-allow-origin", "*")
    response.setHeader("access-control-allow-headers", "authorization, content-type")
    response.setHeader("access-control-allow-methods", "POST, GET, OPTIONS")
    if (request.method === "OPTIONS") {
      response.writeHead(204).end()
      return
    }
    const url = new URL(request.url!, "http://localhost")
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    requests.push({
      method: request.method!,
      path: url.pathname,
      body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined,
    })
    response.setHeader("content-type", "application/json")
    if (url.pathname === "/api/command") {
      response.end(JSON.stringify({ data: [{ name: "loop", template: "LOOP:\n$ARGUMENTS" }] }))
      return
    }
    response.end(
      JSON.stringify({
        data: {
          admittedSeq: 1,
          id: "msg_loop",
          sessionID: "ses_loop",
          timeCreated: 1,
          delivery: "steer",
          prompt: { text: "admitted" },
        },
      }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Missing fixture listener")
  const connection = { url: `http://127.0.0.1:${address.port}` }
  const api = createCompatibleApi({
    protocol: Promise.resolve("v2"),
    current: createApiForServer({ server: connection }),
    legacy: (directory) => createSdkForServer({ server: connection, directory, throwOnError: true }),
    directory: "/work",
  })
  try {
    await api.session.command({
      sessionID: "ses_loop",
      id: "msg_loop",
      command: "loop",
      arguments: "5m $& $ARGUMENTS\nline two",
    })
    expect(requests).toEqual([
      { method: "GET", path: "/api/command", body: undefined },
      {
        method: "POST",
        path: "/api/session/ses_loop/prompt",
        body: { id: "msg_loop", prompt: { text: "LOOP:\n5m $& $ARGUMENTS\nline two" } },
      },
    ])
    await api.session.prompt({ sessionID: "ses_loop", text: "/loop\n1h inspect", delivery: "queue", resume: false })
    expect(requests[3]).toEqual({
      method: "POST",
      path: "/api/session/ses_loop/prompt",
      body: { prompt: { text: "LOOP:\n1h inspect" }, delivery: "queue", resume: false },
    })
    expect(requests).toHaveLength(4)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test("v1 compatible api routes sandboxed and forked native sessions to v2 prompt instead of legacy prompt_async", async () => {
  const requests: { method: string; path: string; body?: unknown }[] = []
  const server = createServer(async (request, response) => {
    response.setHeader("access-control-allow-origin", "*")
    response.setHeader("access-control-allow-headers", "authorization, content-type, x-apexo-directory")
    response.setHeader("access-control-allow-methods", "POST, GET, OPTIONS")
    if (request.method === "OPTIONS") {
      response.writeHead(204).end()
      return
    }
    const url = new URL(request.url!, "http://localhost")
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    requests.push({
      method: request.method!,
      path: url.pathname,
      body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined,
    })
    response.setHeader("content-type", "application/json")
    if (url.pathname === "/api/session" && request.method === "POST") {
      response.end(
        JSON.stringify({
          data: {
            id: "ses_sandbox",
            projectID: "prj_1",
            title: "Sandbox session",
            location: { directory: "/work" },
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            time: { created: 1, updated: 1 },
          },
        }),
      )
      return
    }
    if (url.pathname.endsWith("/fork") && request.method === "POST") {
      response.end(
        JSON.stringify({
          data: {
            id: "ses_forked",
            projectID: "prj_1",
            title: "Forked session",
            location: { directory: "/work" },
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            time: { created: 2, updated: 2 },
          },
        }),
      )
      return
    }
    if (url.pathname.endsWith("/reply") && request.method === "POST") {
      response.writeHead(204).end()
      return
    }
    response.end(
      JSON.stringify({
        data: {
          admittedSeq: 1,
          id: "msg_1",
          sessionID: "ses_sandbox",
          timeCreated: 10,
          delivery: "steer",
          prompt: { text: "first message" },
        },
      }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Missing fixture listener")
  const connection = { url: `http://127.0.0.1:${address.port}` }
  const api = createCompatibleApi({
    protocol: Promise.resolve("v1"),
    current: createApiForServer({ server: connection }),
    legacy: (directory) => createSdkForServer({ server: connection, directory, throwOnError: true }),
    directory: "/work",
  })
  try {
    const created = await api.session.create({
      location: { directory: "/work" },
      commandSandbox: "npm-only",
    })
    expect(created.id).toBe("ses_sandbox")
    expect(isNativeSession(created.id)).toBe(true)
    expect(await restoreNativeSession(createApexoClient({ baseUrl: connection.url }), created.id)).toBe(true)
    await api.session.prompt({ sessionID: created.id, id: "msg_1", text: "first message" })
    const forked = await api.session.fork({ sessionID: created.id })
    expect(forked.id).toBe("ses_forked")
    await api.session.prompt({ sessionID: forked.id, id: "msg_2", text: "after fork" })
    await api.permission.reply({
      sessionID: created.id,
      requestID: "per_1",
      reply: "once",
    })
    expect(requests.map((r) => r.path)).toEqual([
      "/api/session",
      "/api/session/ses_sandbox/prompt",
      "/api/session/ses_sandbox/fork",
      "/api/session/ses_forked/prompt",
      "/api/session/ses_sandbox/permission/per_1/reply",
    ])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test("adaptLegacySyncEvent bridges ephemeral permission.v2 and question.v2 events for Desktop UI", () => {
  const asked = adaptLegacySyncEvent({
    id: "evt_perm_1",
    type: "permission.v2.asked",
    properties: {
      id: "per_1",
      sessionID: "ses_sandbox",
      action: "edit",
      resources: ["src/index.ts"],
      save: ["src/**"],
      metadata: { filepath: "src/index.ts" },
      source: { type: "tool", messageID: "msg_asst_1", callID: "call_1" },
    },
  })
  expect(asked).toMatchObject({
    id: "evt_perm_1",
    type: "permission.asked",
    properties: {
      id: "per_1",
      sessionID: "ses_sandbox",
      permission: "edit",
      patterns: ["src/index.ts"],
      always: ["src/**"],
      metadata: { filepath: "src/index.ts" },
      tool: { messageID: "msg_asst_1", callID: "call_1" },
    },
  })

  const replied = adaptLegacySyncEvent({
    id: "evt_perm_2",
    type: "permission.v2.replied",
    properties: {
      sessionID: "ses_sandbox",
      requestID: "per_1",
      reply: "once",
    },
  })
  expect(replied).toMatchObject({
    id: "evt_perm_2",
    type: "permission.replied",
    properties: {
      sessionID: "ses_sandbox",
      requestID: "per_1",
      reply: "once",
    },
  })
})

test("v2 session reducer projects session.next.* turn and history copy events without losing assistant content", async () => {
  const { createV2SessionReducer } = await import("@/context/server-session-v2-reducer")
  const { normalizeSessionMessages } = await import("@/utils/session-message")
  const reducer = createV2SessionReducer()
  type EventInput = Parameters<typeof reducer.reduce>[1]
  const asEvent = (value: unknown) => value as EventInput

  let messages: Parameters<typeof reducer.reduce>[0] = []
  const apply = (raw: unknown) => {
    const next = reducer.reduce(messages, asEvent(raw))
    expect(next).toBeDefined()
    messages = next!.messages
    return next!
  }

  apply({
    id: "evt_1",
    type: "session.next.prompted",
    created: 100,
    data: {
      sessionID: "ses_next",
      timestamp: 100,
      messageID: "msg_user_1",
      prompt: { text: "ping" },
    },
  })
  apply({
    id: "evt_2",
    type: "session.next.step.started",
    created: 110,
    data: {
      sessionID: "ses_next",
      timestamp: 110,
      assistantMessageID: "msg_asst_1",
      agent: "build",
      model: { id: "grok-4", providerID: "xai" },
    },
  })
  apply({
    id: "evt_3",
    type: "session.next.text.started",
    created: 120,
    data: {
      sessionID: "ses_next",
      timestamp: 120,
      assistantMessageID: "msg_asst_1",
      textID: "txt_1",
    },
  })
  apply({
    id: "evt_4",
    type: "session.next.text.delta",
    created: 130,
    data: {
      sessionID: "ses_next",
      timestamp: 130,
      assistantMessageID: "msg_asst_1",
      textID: "txt_1",
      delta: "pong",
    },
  })
  apply({
    id: "evt_5",
    type: "session.next.text.ended",
    created: 140,
    data: {
      sessionID: "ses_next",
      timestamp: 140,
      assistantMessageID: "msg_asst_1",
      textID: "txt_1",
      text: "pong!",
    },
  })
  const finalStep = apply({
    id: "evt_6",
    type: "session.next.step.ended",
    created: 150,
    data: {
      sessionID: "ses_next",
      timestamp: 150,
      assistantMessageID: "msg_asst_1",
      finish: "stop",
      cost: 0,
      tokens: { input: 5, output: 2, reasoning: 0, cache: { read: 0, write: 0 } },
    },
  })

  const normalized = normalizeSessionMessages("ses_next", finalStep.messages)
  expect(normalized.messages.map((m) => ({ id: m.id, role: m.role }))).toEqual([
    { id: "msg_user_1", role: "user" },
    { id: "msg_asst_1", role: "assistant" },
  ])
  expect(normalized.parts.get("msg_asst_1")).toEqual([
    {
      id: "msg_asst_1:text:0",
      sessionID: "ses_next",
      messageID: "msg_asst_1",
      type: "text",
      text: "pong!",
      synthetic: undefined,
    },
  ])
})

test("isNativeSessionEvent ignores shared session.next metadata/revert/move events", () => {
  for (const shared of [
    "session.next.moved",
    "session.next.revert.staged",
    "session.next.revert.cleared",
    "session.next.revert.committed",
    "session.next.agent.switched",
    "session.next.model.switched",
  ]) {
    expect(isNativeSessionEvent(shared)).toBe(false)
  }

  for (const native of [
    "session.next.prompted",
    "session.next.prompt.admitted",
    "session.next.step.started",
    "session.next.history.copy.started",
    "permission.v2.asked",
    "question.v2.asked",
  ]) {
    expect(isNativeSessionEvent(native)).toBe(true)
  }
})

test("v1 session revert commit and shared session.next events do not hijack legacy prompt, permission, or abort routing", async () => {
  const requests: { method: string; path: string }[] = []
  const server = createServer(async (request, response) => {
    response.setHeader("access-control-allow-origin", "*")
    response.setHeader("access-control-allow-headers", "authorization, content-type, x-apexo-directory")
    response.setHeader("access-control-allow-methods", "GET, POST, DELETE, OPTIONS")
    if (request.method === "OPTIONS") {
      response.writeHead(204).end()
      return
    }
    const url = new URL(request.url!, "http://localhost")
    for await (const _ of request) {
      // Drain incoming body before replying (AGENTS.md Bun 1.3.14 server.close guard).
    }
    requests.push({ method: request.method!, path: url.pathname })
    response.setHeader("content-type", "application/json")
    if (url.pathname === "/session/ses_v1_revert" && request.method === "GET") {
      response.end(JSON.stringify({ id: "ses_v1_revert", revert: { messageID: "msg_1" } }))
      return
    }
    if (url.pathname === "/session/ses_v1_revert/message" && request.method === "GET") {
      response.end(JSON.stringify([{ info: { id: "msg_1" }, parts: [] }]))
      return
    }
    if (url.pathname === "/session/ses_v1_revert/prompt_async") {
      response.writeHead(204).end()
      return
    }
    if (url.pathname.endsWith("/history")) {
      const sessionID = url.pathname.split("/")[3]
      const prompted = url.searchParams.get("after") === "7"
      response.end(
        JSON.stringify({
          data: [
            {
              id: prompted ? "evt_prompt" : "evt_revert",
              type: prompted ? "session.next.prompted" : "session.next.revert.committed",
              durable: { aggregateID: sessionID, seq: prompted ? 8 : 7, version: 1 },
              data: {
                sessionID,
                timestamp: 100,
                messageID: "msg_1",
                ...(prompted ? { prompt: { text: "hello" } } : {}),
              },
            },
          ],
          hasMore: sessionID === "ses_native_revert" && !prompted,
        }),
      )
      return
    }
    if (url.pathname === "/api/session/ses_native_revert/revert/stage" && request.method === "POST") {
      response.end(JSON.stringify({ data: { messageID: "msg_9" } }))
      return
    }
    if (url.pathname.startsWith("/api/session/")) {
      response.writeHead(204).end()
      return
    }
    response.end(JSON.stringify(true))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Missing fixture listener")
  const connection = { url: `http://127.0.0.1:${address.port}` }
  const api = createCompatibleApi({
    protocol: Promise.resolve("v1"),
    current: createApiForServer({ server: connection }),
    legacy: (directory) => createSdkForServer({ server: connection, directory, throwOnError: true }),
    directory: "/work",
  })
  const client = createApexoClient({ baseUrl: connection.url })
  const sessionStore = createServerSession(client)
  try {
    await api.session.revert.commit({ sessionID: "ses_v1_revert" })
    expect(requests.map((item) => `${item.method} ${item.path}`)).toEqual([
      "GET /session/ses_v1_revert",
      "GET /session/ses_v1_revert/message",
      "DELETE /session/ses_v1_revert/message/msg_1",
      "POST /api/session/ses_v1_revert/revert/commit",
    ])

    sessionStore.applyV2({
      id: "evt_revert_commit",
      type: "session.next.revert.committed",
      created: 100,
      data: { sessionID: "ses_v1_revert", messageID: "msg_1", timestamp: 100 },
    } as never)
    sessionStore.applyV2({
      id: "evt_moved",
      type: "session.next.moved",
      created: 101,
      data: { sessionID: "ses_v1_revert", location: { directory: "/work" }, timestamp: 101 },
    } as never)

    expect(isNativeSession("ses_v1_revert")).toBe(false)
    expect(await restoreNativeSession(client, "ses_v1_revert")).toBe(false)
    expect(isNativeSession("ses_v1_revert")).toBe(false)

    requests.length = 0
    await api.session.prompt({ sessionID: "ses_v1_revert", id: "msg_2", text: "follow up" })
    await api.permission.reply({ sessionID: "ses_v1_revert", requestID: "per_v1", reply: "once" })
    await api.session.interrupt({ sessionID: "ses_v1_revert" })

    const mutations = requests.filter((item) => item.method !== "GET").map((item) => `${item.method} ${item.path}`)
    expect(mutations.slice(0, 2)).toEqual([
      "POST /session/ses_v1_revert/prompt_async",
      "POST /session/ses_v1_revert/permissions/per_v1",
    ])
    expect(mutations.slice(2).sort()).toEqual([
      "POST /api/session/ses_v1_revert/interrupt",
      "POST /session/ses_v1_revert/abort",
    ])

    // A shared first event must not hide native execution on the next page.
    expect(await restoreNativeSession(client, "ses_native_revert")).toBe(true)
    requests.length = 0
    await api.session.revert.stage({ sessionID: "ses_native_revert", messageID: "msg_9" })
    await api.session.revert.clear({ sessionID: "ses_native_revert" })
    await api.session.revert.commit({ sessionID: "ses_native_revert" })
    expect(requests.map((item) => `${item.method} ${item.path}`)).toEqual([
      "POST /api/session/ses_native_revert/revert/stage",
      "POST /api/session/ses_native_revert/revert/clear",
      "POST /api/session/ses_native_revert/revert/commit",
    ])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test("prefetch needs more than switch metadata to route a compatibility session to V2", async () => {
  const requests: string[] = []
  const server = createServer(async (request, response) => {
    response.setHeader("access-control-allow-origin", "*")
    response.setHeader("access-control-allow-headers", "authorization, content-type")
    response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS")
    if (request.method === "OPTIONS") {
      response.writeHead(204).end()
      return
    }
    const url = new URL(request.url!, "http://localhost")
    requests.push(url.pathname)
    response.setHeader("content-type", "application/json")
    if (request.method === "POST") {
      request.resume()
      response.writeHead(204).end()
      return
    }
    if (url.pathname.startsWith("/session/")) {
      response.writeHead(url.pathname.includes("ses_legacy_error") ? 404 : 200).end("[]")
      return
    }
    if (url.searchParams.get("cursor") === "older") {
      response.end(
        JSON.stringify({ data: [{ id: "msg_user", type: "user", text: "hello", time: { created: 1 } }], cursor: {} }),
      )
      return
    }
    response.end(
      JSON.stringify({
        data: [
          { id: "msg_agent", type: "agent-switched", agent: "plan", time: { created: 3 } },
          { id: "msg_model", type: "model-switched", model: { providerID: "test", id: "model" }, time: { created: 2 } },
        ],
        cursor: url.pathname.includes("ses_native_older") ? { next: "older" } : {},
      }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Missing fixture listener")
  const connection = { url: `http://127.0.0.1:${address.port}` }
  const protocol = Promise.resolve("v1" as const)
  const legacy = (directory?: string) => createSdkForServer({ server: connection, directory, throwOnError: true })
  const api = createCompatibleApi({ protocol, current: createApiForServer({ server: connection }), legacy })
  const store = createServerSession(legacy(), api.session, api.message, { protocol })
  try {
    for (const sessionID of ["ses_legacy_empty", "ses_legacy_error"]) {
      await store.prefetch(sessionID, 20)
      expect(requests).toContain(`/api/session/${sessionID}/message`)
      expect(isNativeSession(sessionID)).toBe(false)
      await api.session.interrupt({ sessionID })
      expect(requests).toContain(`/session/${sessionID}/abort`)
    }
    await store.prefetch("ses_native_older", 20)
    expect(isNativeSession("ses_native_older")).toBe(true)
    expect(store.data.message.ses_native_older.map((message) => message.id)).toEqual(["msg_user"])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
