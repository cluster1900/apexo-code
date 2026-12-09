import { expect, test } from "bun:test"
import { ConfigMigrateV1 } from "@apexo/core/v1/config/migrate"
import { createServer } from "node:http"
import {
  configToCustomProviderInitial,
  customProviderConfigPatch,
  customProviderProbeFailure,
  type FormState,
  initialToFormState,
  savedCustomToInitial,
  validateCustomProvider,
} from "./dialog-custom-provider-form"

const form: FormState = {
  providerID: "deepseek",
  name: "DeepSeek",
  baseURL: "https://api.deepseek.com",
  apiKey: "",
  models: [
    {
      row: "flash",
      id: "deepseek-flash",
      name: "DeepSeek Flash",
      efforts: ["low", "high", "max"],
      err: {},
    },
    {
      row: "pro",
      id: "deepseek-v4-pro",
      name: "DeepSeek V4 Pro",
      efforts: ["high", "max"],
      err: {},
    },
    {
      row: "chat",
      id: "deepseek-chat",
      name: "DeepSeek Chat",
      efforts: [],
      err: {},
    },
  ],
  headers: [],
  err: {},
}

test("custom provider saves multiple models with independent reasoning effort variants", () => {
  const output = validateCustomProvider({
    form,
    disabledProviders: [],
    existingProviderIDs: new Set(),
    t: (key) => key,
  })

  const defaults = { tool_call: true, modalities: { input: ["text" as const], output: ["text" as const] } }
  expect(output.result?.config.models).toEqual({
    "deepseek-flash": {
      name: "DeepSeek Flash",
      ...defaults,
      reasoning: true,
      variants: {
        low: { reasoningEffort: "low" },
        high: { reasoningEffort: "high" },
        max: { reasoningEffort: "max" },
        none: { disabled: true },
        minimal: { disabled: true },
        medium: { disabled: true },
        xhigh: { disabled: true },
      },
    },
    "deepseek-v4-pro": {
      name: "DeepSeek V4 Pro",
      ...defaults,
      reasoning: true,
      variants: {
        high: { reasoningEffort: "high" },
        max: { reasoningEffort: "max" },
        none: { disabled: true },
        minimal: { disabled: true },
        low: { disabled: true },
        medium: { disabled: true },
        xhigh: { disabled: true },
      },
    },
    "deepseek-chat": { name: "DeepSeek Chat", ...defaults },
  })

  const result = output.result
  if (!result) throw new Error("Expected valid custom provider config")
  expect(result.models).toEqual([
    { id: "deepseek-flash", name: "DeepSeek Flash", reasoningEfforts: ["low", "high", "max"] },
    { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", reasoningEfforts: ["high", "max"] },
    { id: "deepseek-chat", name: "DeepSeek Chat" },
  ])
  const migrated = ConfigMigrateV1.migrate({ provider: { [result.providerID]: result.config } })
  expect(migrated.providers?.deepseek.models?.["deepseek-flash"].variants).toEqual([
    { id: "low", body: { reasoning_effort: "low" } },
    { id: "high", body: { reasoning_effort: "high" } },
    { id: "max", body: { reasoning_effort: "max" } },
  ])
  expect(migrated.providers?.deepseek.models?.["deepseek-v4-pro"].variants).toEqual([
    { id: "high", body: { reasoning_effort: "high" } },
    { id: "max", body: { reasoning_effort: "max" } },
  ])
  expect(migrated.providers?.deepseek.models?.["deepseek-chat"].variants).toBeUndefined()
  // Unchecked efforts are disabled, so V2 only sees the selected variants.
  expect(migrated.providers?.deepseek.models?.["deepseek-flash"].capabilities).toEqual({
    tools: true,
    input: ["text"],
    output: ["text"],
  })
  expect(migrated.providers?.deepseek.models?.["deepseek-chat"].capabilities?.tools).toBe(true)
})

test("custom provider only marks models as reasoning when a non-none effort is selected", () => {
  const deepseekOutput = validateCustomProvider({
    form: {
      ...form,
      models: [{ row: "none", id: "no-think", name: "No Think", efforts: ["none"], err: {} }],
    },
    disabledProviders: [],
    existingProviderIDs: new Set(),
    t: (key) => key,
  })

  const deepseekModel = deepseekOutput.result?.config.models["no-think"]
  expect(deepseekModel?.reasoning).toBeUndefined()
  expect(deepseekModel?.variants?.none).toEqual({ thinking: { type: "disabled" } })
  expect(deepseekModel?.variants?.high).toEqual({ disabled: true })

  const genericOutput = validateCustomProvider({
    form: {
      ...form,
      providerID: "gateway",
      baseURL: "https://gateway.example.invalid/v1",
      models: [{ row: "none", id: "no-think", name: "No Think", efforts: ["none"], err: {} }],
    },
    disabledProviders: [],
    existingProviderIDs: new Set(),
    t: (key) => key,
  })

  const genericModel = genericOutput.result?.config.models["no-think"]
  expect(genericModel?.reasoning).toBeUndefined()
  expect(genericModel?.variants?.none).toEqual({ reasoningEffort: "none" })
  expect(genericModel?.variants?.high).toEqual({ disabled: true })
})

test("custom provider edit helpers round-trip V1 config and V2 saved definitions", () => {
  const created = validateCustomProvider({
    form: {
      ...form,
      providerID: "my-gateway",
      baseURL: "https://gateway.example.invalid/v1",
      api: "chat",
      apiKey: "{env:MY_GATEWAY_KEY}",
      headers: [{ row: "h1", key: "X-Org", value: "acme", err: {} }],
    },
    disabledProviders: [],
    existingProviderIDs: new Set(),
    t: (key) => key,
  })
  if (!created.result) throw new Error("Expected valid custom provider config")

  const v1Initial = configToCustomProviderInitial("my-gateway", created.result.config, true)
  expect(v1Initial).toEqual({
    providerID: "my-gateway",
    name: "DeepSeek",
    baseURL: "https://gateway.example.invalid/v1",
    api: "chat",
    env: "MY_GATEWAY_KEY",
    headers: { "X-Org": "acme" },
    models: [
      { id: "deepseek-flash", name: "DeepSeek Flash", efforts: ["low", "high", "max"] },
      { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", efforts: ["high", "max"] },
      { id: "deepseek-chat", name: "DeepSeek Chat", efforts: [] },
    ],
    disconnected: true,
    storage: "config",
  })

  const v2Initial = savedCustomToInitial({
    id: "my-gateway",
    definition: {
      name: "My Gateway",
      baseURL: "https://gateway.example.invalid/v1",
      api: "auto",
      models: [{ id: "m1", name: "Model 1", reasoningEfforts: ["none", "max"] }],
    },
    disconnected: true,
    useStoredKey: true,
    headerNames: ["X-Review-Gateway"],
  })
  expect(v2Initial.storage).toBe("v2")
  expect(v2Initial.headerNames).toEqual(["X-Review-Gateway"])
  expect(v2Initial.useStoredKey).toBe(true)

  const editForm = initialToFormState(v2Initial)
  expect(editForm.providerID).toBe("my-gateway")
  expect(editForm.models[0]?.efforts).toEqual(["none", "max"])

  const blocked = validateCustomProvider({
    form: editForm,
    disabledProviders: [],
    existingProviderIDs: new Set(["my-gateway"]),
    t: (key) => key,
  })
  expect(blocked.err.providerID).toBe("provider.custom.error.providerID.exists")

  const missingKeyOnReconnect = validateCustomProvider({
    form: editForm,
    disabledProviders: [],
    existingProviderIDs: new Set(["my-gateway"]),
    editing: true,
    requireApiKey: true,
    t: (key) => key,
  })
  expect(missingKeyOnReconnect.err.apiKey).toBe("provider.custom.error.required")
  expect(missingKeyOnReconnect.result).toBeUndefined()

  const allowedWithEnv = validateCustomProvider({
    form: { ...editForm, apiKey: "{env:MY_GATEWAY_KEY}" },
    disabledProviders: [],
    existingProviderIDs: new Set(["my-gateway"]),
    editing: true,
    requireApiKey: true,
    t: (key) => key,
  })
  expect(allowedWithEnv.err.apiKey).toBeUndefined()
  expect(allowedWithEnv.result?.config.env).toEqual(["MY_GATEWAY_KEY"])

  const allowed = validateCustomProvider({
    form: editForm,
    disabledProviders: [],
    existingProviderIDs: new Set(["my-gateway"]),
    editing: true,
    t: (key) => key,
  })
  expect(allowed.err.providerID).toBeUndefined()
  expect(allowed.result?.providerID).toBe("my-gateway")
})

function provider(baseURL: string, model = "test-model") {
  const result = validateCustomProvider({
    form: {
      providerID: "custom",
      name: "Custom",
      baseURL,
      api: "auto",
      apiKey: "local-fixture-credential",
      models: [{ row: "model", id: model, name: model, efforts: [], err: {} }],
      headers: [],
      err: {},
    },
    existingProviderIDs: new Set(),
    disabledProviders: [],
    t: (key) => key,
  })
  if (!result.result) throw new Error("Invalid provider fixture")
  return result.result
}

test("connecting a provider updates only configured filters that exclude it", () => {
  const custom = provider("https://example.invalid/v1")
  const patch = { provider: { custom: custom.config } }
  expect(customProviderConfigPatch(custom, {})).toEqual(patch)
  expect(customProviderConfigPatch(custom, { enabled_providers: [] })).toEqual({
    ...patch,
    enabled_providers: ["custom"],
  })
  expect(customProviderConfigPatch(custom, { enabled_providers: ["custom"], disabled_providers: ["other"] })).toEqual(
    patch,
  )
  expect(
    customProviderConfigPatch(custom, { enabled_providers: ["kept"], disabled_providers: ["custom", "other"] }),
  ).toEqual({
    ...patch,
    enabled_providers: ["kept", "custom"],
    disabled_providers: ["other"],
  })
})

test("custom provider probes preserve HTTP failures and allow an unreachable renderer to save", async () => {
  const paths: string[] = []
  const server = createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*")
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type")
    if (req.method === "OPTIONS") return res.writeHead(204).end()
    const path = req.url!
    paths.push(path)
    if (path.includes("/unreachable/") || path === "/fallback-offline/chat/completions") return req.socket.destroy()
    if (path === "/denied/models") return res.writeHead(401).end()
    if (path === "/forbidden/responses") return res.writeHead(403).end()
    if (path === "/available/models") return res.writeHead(200).end("{}")
    if (path.endsWith("/models")) return res.writeHead(404).end()
    res.writeHead(200).end("{}")
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  try {
    const address = server.address()
    if (!address || typeof address === "string") throw new Error("Missing test port")
    const base = `http://127.0.0.1:${address.port}`
    expect(await customProviderProbeFailure(provider(base + "/available"))).toBeUndefined()
    expect(await customProviderProbeFailure(provider(base + "/denied"))).toBe(401)
    expect(await customProviderProbeFailure(provider(base + "/unreachable"))).toBeUndefined()
    expect(await customProviderProbeFailure(provider(base + "/fallback-offline"))).toBeUndefined()
    expect(await customProviderProbeFailure(provider(base + "/forbidden", "gpt-5.6-terra"))).toBe(403)
    expect(paths).toContain("/fallback-offline/chat/completions")
    expect(paths).toContain("/forbidden/responses")
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
