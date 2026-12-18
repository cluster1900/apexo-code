import { $ } from "bun"
import { expect, test } from "bun:test"
import { mkdir, symlink } from "node:fs/promises"
import { parse } from "jsonc-parser"
import { Server } from "../../src/server/server"
import { tmpdir } from "../fixture/fixture"

function request(directory: string, method: string, route: string, body?: unknown) {
  return Server.Default().app.fetch(
    new Request("http://localhost/api/" + route, {
      method,
      headers: { "x-apexo-directory": encodeURIComponent(directory), "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  )
}

test("worktree reset and removal require a registered linked root and respect Git removal failures", async () => {
  await using main = await tmpdir({ git: true })
  await using other = await tmpdir({ git: true })
  const root = main.path
  const linked = other.path + "/linked space"
  await mkdir(root + "/nested")
  await symlink(root, other.path + "/alias", "dir")
  await Bun.write(root + "/tracked", "base")
  await $`git add tracked`.cwd(root).quiet()
  await $`git commit -m tracked`.cwd(root).quiet()
  await $`git worktree add --detach ${linked}`.cwd(root).quiet()
  await Bun.write(root + "/tracked", "local edit")
  await Bun.write(root + "/nested/keep", "untracked")
  for (const directory of [root, root + "/nested", other.path, other.path + "/alias"]) {
    expect((await request(root, "POST", "worktree/reset", { directory })).status).toBe(400)
    expect((await request(root, "DELETE", "worktree", { directory })).status).toBe(400)
  }
  expect(await Bun.file(root + "/tracked").text()).toBe("local edit")
  expect(await Bun.file(root + "/nested/keep").text()).toBe("untracked")
  expect(await Bun.file(other.path + "/.git/HEAD").exists()).toBe(true)
  await Bun.write(linked + "/tracked", "edit")
  await Bun.write(linked + "/remove", "untracked")
  expect((await request(root, "POST", "worktree/reset", { directory: linked })).status).toBe(200)
  expect(await Bun.file(linked + "/tracked").text()).toBe("base")
  expect(await Bun.file(linked + "/remove").exists()).toBe(false)
  await $`git worktree lock ${linked}`.cwd(root).quiet()
  expect((await request(root, "DELETE", "worktree", { directory: linked })).status).toBe(400)
  expect(await Bun.file(linked + "/tracked").exists()).toBe(true)
  await $`git worktree unlock ${linked}`.cwd(root).quiet()
  expect((await request(root, "DELETE", "worktree", { directory: linked })).status).toBe(200)
  expect(await Bun.file(linked + "/tracked").exists()).toBe(false)
}, 30_000)

test("an archive must own its messages and only one concurrent import can claim the session", async () => {
  await using tmp = await tmpdir({ git: true })
  const id = "ses_" + crypto.randomUUID().replaceAll("-", "")
  const archive = {
    location: { directory: tmp.path },
    info: { id, title: "original" },
    messages: [{ info: { role: "user", id: "msg_hello", sessionID: id }, parts: [{ type: "text", text: "hello" }] }],
  }
  const send = (body: unknown) => request(tmp.path, "POST", "session/import", body)
  const invalid = {
    info: { role: "user", id: "msg_wrong" },
    parts: [{ type: "text", messageID: "msg_foreign", text: "wrong" }],
  }
  expect((await send({ ...archive, messages: [...archive.messages, invalid] })).status).toBe(400)
  expect((await request(tmp.path, "GET", "session/" + id)).status).toBe(404)
  const results = await Promise.all([send(archive), send(archive)])
  expect(results.map((response) => response.status).sort()).toEqual([200, 409])
  expect((await send({ ...archive, title: "overwrite" })).status).toBe(409)
  expect(await (await request(tmp.path, "GET", "session/" + id)).json()).toMatchObject({ data: { title: "original" } })
  const messages = await request(tmp.path, "GET", "session/" + id + "/message?order=asc")
  expect(await messages.json()).toMatchObject({ data: [{ text: "hello" }] })
}, 30_000)

test("native config masks credentials on read and update and preserves secrets on round trip", async () => {
  await using tmp = await tmpdir({ git: true })
  const api = { type: "aisdk", package: "@ai-sdk/openai-compatible", settings: { apiKey: "private-key" } }
  const config = {
    providers: { demo: { api, models: { demo: { api } }, request: { headers: { "x-auth": "private-header" } } } },
    mcp: {
      servers: {
        demo: {
          type: "remote",
          url: "https://example.invalid",
          disabled: true,
          oauth: { client_secret: "private-oauth" },
        },
        local: {
          type: "local",
          command: ["echo"],
          disabled: true,
          environment: { TEST: "private-env", OTHER: "{env:NAME}" },
        },
      },
    },
  }
  const saved = await request(tmp.path, "PATCH", "config", { config })
  expect(saved.status).toBe(200)
  expect(await saved.text()).not.toContain("private-")
  const read = await request(tmp.path, "GET", "config")
  expect(read.status).toBe(200)
  const body = (await read.json()) as { data: typeof config }
  expect(JSON.stringify(body)).not.toContain("private-")
  expect(body.data.providers.demo.api.settings.apiKey).toBe("***")
  expect(body.data.mcp.servers.local.environment.OTHER).toBe("{env:NAME}")
  expect((await request(tmp.path, "PATCH", "config", { config: body.data })).status).toBe(200)
  expect(await Bun.file(tmp.path + "/apexo.json").json()).toMatchObject(config)
}, 30_000)

test("malformed config files survive a failed edit byte for byte", async () => {
  for (const [file, raw] of [
    ["apexo.json", '{"username": "kept",'],
    ["apexo.jsonc", "// keep\n[1]"],
  ]) {
    await using tmp = await tmpdir({ git: true })
    const path = tmp.path + "/" + file
    await Bun.write(path, raw)
    const response = await request(tmp.path, "PATCH", "config", { config: { username: "changed" } })
    expect(response.status).toBe(400)
    expect(await Bun.file(path).text()).toBe(raw)
  }
}, 30_000)

test("MCP add, rename and removal preserve both config dialects and JSONC comments", async () => {
  for (const native of [true, false]) {
    await using tmp = await tmpdir({ git: true })
    const path = tmp.path + "/apexo.jsonc"
    const kept = { type: "local", command: ["echo"], ...(native ? { disabled: true } : { enabled: false }) }
    const mcp = native ? { codemode: false, servers: { kept } } : { kept }
    await Bun.write(path, "// keep\n" + JSON.stringify({ mcp }))
    const config = {
      type: "remote",
      url: "https://example.invalid",
      enabled: false,
      timeout: 1234,
      oauth: { clientSecret: "private-mcp" },
    }
    const result = await request(tmp.path, "POST", "mcp", { name: "added", config })
    expect(result.status).toBe(200)
    const read = async () => {
      const text = await Bun.file(path).text()
      expect(text).toContain("// keep")
      const mcp = parse(text).mcp
      return native ? mcp.servers : mcp
    }
    expect((await read()).added).toMatchObject(
      native ? { disabled: true, timeout: { request: 1234 }, oauth: { client_secret: "private-mcp" } } : config,
    )
    const edit = (mcp: Record<string, unknown>) => request(tmp.path, "PATCH", "config", { config: { mcp } })
    expect((await edit({ added: null, renamed: config })).status).toBe(200)
    expect(Object.keys(await read()).sort()).toEqual(["kept", "renamed"])
    expect((await edit({ renamed: null })).status).toBe(200)
    expect(await read()).toEqual({ kept })
  }
}, 30_000)

test("adding a disabled native MCP server to an empty project preserves its startup policy", async () => {
  await using tmp = await tmpdir({ git: true })
  const config = { type: "local", command: ["echo"], disabled: true, defer_tools: true }
  const result = await request(tmp.path, "POST", "mcp", { name: "local", config })
  expect(result.status).toBe(200)
  expect(await Bun.file(tmp.path + "/apexo.json").json()).toEqual({ mcp: { servers: { local: config } } })
  expect(await result.json()).toMatchObject({ local: { status: "disabled" } })
}, 30_000)
