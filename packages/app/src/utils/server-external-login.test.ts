import { describe, expect, test } from "bun:test"
import { createApiForServer, createSdkForServer } from "./server"
import { createCompatibleApi } from "./server-compat"

describe("native login", () => {
  for (const connected of [false, true]) {
    test(`v2 routes external login (${connected}) without submitting a credential`, async () => {
      const requests: { url: URL; body: unknown; auth: string | null; directory: string | null }[] = []
      const server = { url: "http://localhost:4096", username: "apexo", password: "fixture" }
      const fetch = (async (request: Request) => {
        const url = new URL(request.url)
        requests.push({
          url,
          body: request.body ? await request.json() : undefined,
          auth: request.headers.get("authorization"),
          directory: request.headers.get("x-apexo-directory"),
        })
        return Response.json({ location: {}, data: connected })
      }) as typeof globalThis.fetch
      const api = createCompatibleApi({
        protocol: Promise.resolve("v2"),
        directory: "/tmp/project with spaces",
        current: createApiForServer({ server, fetch }),
        legacy: (directory) => createSdkForServer({ server, directory, fetch, throwOnError: true }),
      })
      expect(
        await api.integration.connect.external({
          integrationID: "antigravity",
          methodID: "agy",
        }),
      ).toEqual({ data: connected })
      expect(requests[0].url.pathname).toBe("/api/integration/antigravity/connect/external")
      expect(requests[0].body).toEqual({ methodID: "agy" })
      expect(requests[0].auth).toBe(`Basic ${btoa("apexo:fixture")}`)
      expect(requests[0].url.searchParams.get("location[directory]")).toBe("/tmp/project with spaces")
    })
  }
})
