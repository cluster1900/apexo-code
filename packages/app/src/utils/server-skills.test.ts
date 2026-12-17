import { describe, expect, test } from "bun:test"
import { createApiForServer, createSdkForServer } from "./server"
import { createCompatibleApi } from "./server-compat"

describe("skill reload", () => {
  test("v2 reload uses the selected directory and server credentials", async () => {
    const requests: Request[] = []
    const server = { url: "http://localhost:4096", username: "apexo", password: "test-password" }
    const fetch = (async (request: Request) => {
      requests.push(request)
      return new Response(null, { status: 204 })
    }) as typeof globalThis.fetch
    const api = createCompatibleApi({
      protocol: Promise.resolve("v2"),
      directory: "/tmp/project with spaces",
      current: createApiForServer({ server, fetch }),
      legacy: (directory) => createSdkForServer({ server, fetch, directory, throwOnError: true }),
    })

    await api.skill.reload()

    expect(requests).toHaveLength(1)
    const url = new URL(requests[0].url)
    expect(url.pathname).toBe("/api/skill/reload")
    expect(url.searchParams.get("location[directory]")).toBe("/tmp/project with spaces")
    expect(requests[0].method).toBe("POST")
    expect(requests[0].body).toBeNull()
    expect(requests[0].headers.get("authorization")).toBe(`Basic ${btoa("apexo:test-password")}`)
  })
})
