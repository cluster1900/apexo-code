import { expect, test } from "bun:test"
import { createServer } from "node:http"
import {
  customProviderConfigPatch,
  customProviderProbeFailure,
  validateCustomProvider,
} from "./dialog-custom-provider-form"

function provider(baseURL: string, model = "test-model") {
  const result = validateCustomProvider({
    form: {
      providerID: "custom",
      name: "Custom",
      baseURL,
      api: "auto",
      apiKey: "local-fixture-credential",
      models: [{ row: "model", id: model, name: model, err: {} }],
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
