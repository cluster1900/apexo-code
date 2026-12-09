import { describe, expect, test } from "bun:test"
import { CustomProviders } from "@apexo/core/provider/custom"

describe("CustomProviders.probeCustomProvider", () => {
  test("merges saved headers with bearer apiKey and rejects invalid credentials", async () => {
    const seenHeaders: Array<{ url: string; auth: string | null; custom: string | null }> = []
    const mockFetch = async (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      const auth = headers.get("Authorization")
      const custom = headers.get("X-Review-Gateway")
      seenHeaders.push({ url, auth, custom })
      if (custom !== "secret-gateway" || auth !== "Bearer good-key") {
        return new Response("forbidden", { status: 403 })
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200 })
    }

    const base = {
      baseURL: "https://gateway.example.test/v1",
      api: "chat" as const,
      models: [{ id: "m1", name: "M1" }] as const,
      headers: { "X-Review-Gateway": "secret-gateway" },
      fetch: mockFetch,
    }

    expect(await CustomProviders.probeCustomProvider({ ...base, apiKey: "wrong-key" })).toBe(403)
    expect(await CustomProviders.probeCustomProvider({ ...base, apiKey: "good-key" })).toBeUndefined()
    expect(seenHeaders).toEqual([
      { url: "https://gateway.example.test/v1/models", auth: "Bearer wrong-key", custom: "secret-gateway" },
      { url: "https://gateway.example.test/v1/models", auth: "Bearer good-key", custom: "secret-gateway" },
    ])
  })

  test("falls back to chat/completions on 404 from /models and skips .invalid hosts", async () => {
    let called = 0
    expect(
      await CustomProviders.probeCustomProvider({
        baseURL: "https://provider.example.invalid/v1",
        api: "chat",
        models: [{ id: "m1", name: "M1" }],
        apiKey: "any-key",
        fetch: async () => {
          called++
          return new Response("forbidden", { status: 403 })
        },
      }),
    ).toBeUndefined()
    expect(called).toBe(0)

    const paths: string[] = []
    const status = await CustomProviders.probeCustomProvider({
      baseURL: "https://gateway.example.test/v1",
      api: "chat",
      models: [{ id: "m1", name: "M1" }],
      headers: { "X-Review-Gateway": "secret-gateway" },
      apiKey: "bad-key",
      fetch: async (url, init) => {
        paths.push(new URL(url).pathname)
        if (url.endsWith("/models")) return new Response("not found", { status: 404 })
        const headers = new Headers(init?.headers)
        if (headers.get("X-Review-Gateway") === "secret-gateway" && headers.get("Authorization") === "Bearer bad-key") {
          return new Response("unauthorized", { status: 401 })
        }
        return new Response("{}", { status: 200 })
      },
    })
    expect(status).toBe(401)
    expect(paths).toEqual(["/v1/models", "/v1/chat/completions"])
  })

  test("allows unreachable gateways when fetch throws a network error", async () => {
    expect(
      await CustomProviders.probeCustomProvider({
        baseURL: "https://unreachable.example.test/v1",
        api: "auto",
        models: [{ id: "m1", name: "M1" }],
        apiKey: "key",
        fetch: async () => {
          throw new TypeError("fetch failed")
        },
      }),
    ).toBeUndefined()
  })
})
