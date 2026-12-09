import { expect, test } from "bun:test"
import type { Message, Part } from "@apexo/sdk/v2/client"
import { applyOptimisticAdd, mergeOptimisticPage } from "./sync"

const message = (created: number): Message => ({
  id: "msg_same",
  sessionID: "ses_test",
  role: "user",
  time: { created },
  agent: "build",
  model: { providerID: "test", modelID: "test" },
})
const part: Part = { id: "prt_same", sessionID: "ses_test", messageID: "msg_same", type: "text", text: "hello" }

test("server confirmation replaces optimistic identity even when admission changes its timestamp", () => {
  const confirmed = message(200)
  const result = mergeOptimisticPage(
    { session: [confirmed], part: [{ id: confirmed.id, part: [part] }], complete: true },
    [{ message: message(100), parts: [part] }],
  )
  expect(result.session).toEqual([confirmed])
  expect(result.confirmed).toEqual([confirmed.id])
})

test("an event arriving before optimistic insertion is kept exactly once", () => {
  const confirmed = message(200)
  const store = { message: { ses_test: [confirmed] }, part: { msg_same: [part] } }
  applyOptimisticAdd(store, { sessionID: "ses_test", message: message(100), parts: [part] })
  expect(store.message.ses_test).toEqual([confirmed])
  expect(store.part.msg_same).toEqual([part])
})

test("message events reconcile changed timestamps and preserve chronological order", async () => {
  const { createStore } = await import("solid-js/store")
  const { applyDirectoryEvent } = await import("./global-sync/event-reducer")
  type State = Parameters<typeof applyDirectoryEvent>[0]["store"]
  const between = { ...message(150), id: "msg_between" }
  const [store, setStore] = createStore<State>({
    status: "complete",
    agent: [],
    command: [],
    reference: [],
    project: "",
    projectMeta: undefined,
    icon: undefined,
    provider_ready: true,
    provider: { all: new Map(), connected: [], default: {} },
    config: {},
    path: { state: "", config: "", worktree: "/project", directory: "/project", home: "" },
    session: [],
    sessionTotal: 0,
    session_status: {},
    session_working: () => false,
    session_diff: {},
    todo: {},
    permission: {},
    question: {},
    mcp_ready: true,
    mcp: {},
    mcp_resource: {},
    lsp_ready: true,
    lsp: [],
    vcs: undefined,
    limit: 5,
    message: { ses_test: [message(100), between] },
    session_message: {},
    part: {},
    part_text_accum_delta: {},
  })
  const event = { type: "message.updated", properties: { info: message(200) } }
  const input = { store, setStore, event, directory: "/project", push: () => {}, loadLsp: () => {} }
  applyDirectoryEvent(input)
  applyDirectoryEvent(input)
  expect(store.message.ses_test).toEqual([between, message(200)])
})

test("active server session reconciles optimistic timestamp changes without duplicate identities", async () => {
  const { createApexoClient } = await import("@apexo/sdk/v2/client")
  const { createServerSession } = await import("./server-session")
  const session = createServerSession(createApexoClient({ baseUrl: "http://unused.invalid" }))
  session.optimistic.add({ sessionID: "ses_test", message: message(100), parts: [part] })
  session.apply({ type: "message.updated", properties: { info: message(200) } })
  session.apply({ type: "message.updated", properties: { info: message(200) } })
  expect(session.data.message.ses_test).toEqual([message(200)])
  expect(session.data.part.msg_same).toEqual([part])
})

test("normalizeProviderList keeps active models regardless of name and hides deprecated models", async () => {
  const { normalizeProviderList } = await import("./global-sync/utils")
  const model = (id: string, status = "active") => ({ id, name: id, status })
  const normalized = normalizeProviderList({
    connected: ["upstream"],
    default: {},
    all: [
      {
        id: "upstream",
        name: "upstream",
        source: "api",
        env: [],
        options: {},
        models: {
          "gpt-5.6-terra": model("gpt-5.6-terra"),
          "daybreak-pro": model("daybreak-pro"),
          "gpt-daybreak-red-latest": model("gpt-daybreak-red-latest", "deprecated"),
          "gpt-5": model("gpt-5"),
        },
      },
    ],
  } as never)
  expect(Object.keys(normalized.all.get("upstream")?.models ?? {})).toEqual([
    "gpt-5.6-terra",
    "daybreak-pro",
    "gpt-5",
  ])
})

test("normalizeProviderList includes unconnected official integrations without marking them connected", async () => {
  const { normalizeProviderList } = await import("./global-sync/utils")
  const normalized = normalizeProviderList(
    [
      {
        id: "openai",
        name: "OpenAI",
        api: { type: "aisdk", package: "@ai-sdk/openai" },
        request: { headers: {}, body: {} },
      },
    ] as never,
    [
      {
        id: "gpt-5",
        providerID: "openai",
        name: "GPT-5",
        status: "active",
        api: { id: "gpt-5", type: "aisdk", package: "@ai-sdk/openai" },
        capabilities: { tools: true, input: ["text"], output: ["text"] },
        cost: [],
        limit: { context: 128000, output: 16384 },
        time: { released: 0 },
        request: { headers: {}, body: {} },
        variants: [],
      },
    ] as never,
    undefined,
    [
      { id: "openai", name: "OpenAI" },
      { id: "deepseek", name: "DeepSeek" },
      { id: "custom:my-gateway", name: "My Gateway" },
    ],
  )

  expect(normalized.connected).toEqual(["openai"])
  expect(normalized.all.get("openai")?.models["gpt-5"]).toBeDefined()
  expect(normalized.all.get("deepseek")).toEqual({
    id: "deepseek",
    name: "DeepSeek",
    source: "custom",
    env: [],
    options: {},
    models: {},
  })
  expect(normalized.all.has("custom:my-gateway")).toBe(false)
})
