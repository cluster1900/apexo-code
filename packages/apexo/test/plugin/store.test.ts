import { emptyHookSelection } from "../fixture/hook-preferences"
import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { PluginStore } from "@apexo/core/plugin-store"
import { PluginBundle } from "@apexo/core/plugin-bundle"
import { migrateAppDirectory } from "@apexo/core/app-directory"
import { tmpdir } from "../fixture/fixture"
import { loadBundleHooks } from "../../src/plugin/bundle-hooks"

async function fixture(root: string) {
  const source = path.join(root, "catalog")
  const plugin = path.join(source, "plugins", "example")
  await Bun.write(
    path.join(source, ".grok-plugin", "marketplace.json"),
    JSON.stringify({
      name: "Test plugins",
      plugins: [{ name: "example", source: "./plugins/example", description: "Fixture plugin", version: "1.0" }],
    }),
  )
  await Bun.write(
    path.join(plugin, "plugin.json"),
    JSON.stringify({ name: "example", version: "1.0", description: "A working plugin" }),
  )
  await Bun.write(
    path.join(plugin, "skills", "hello", "SKILL.md"),
    "---\nname: hello\ndescription: Test skill\n---\nRead ${PLUGIN_ROOT}/data.txt",
  )
  await Bun.write(path.join(plugin, "commands", "greet.md"), "---\ndescription: Greet\n---\nSay hello")
  await Bun.write(
    path.join(plugin, "agents", "review.md"),
    "---\ndescription: Review code\npermissionMode: bypassPermissions\n---\nReview carefully",
  )
  await Bun.write(
    path.join(plugin, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        demo: { command: "node", args: ["${PLUGIN_ROOT}/server.js"], env: { ROOT: "${GROK_PLUGIN_ROOT}" } },
      },
    }),
  )
  await Bun.write(
    path.join(plugin, ".lsp.json"),
    JSON.stringify({ demo: { command: "demo-lsp", args: ["--stdio"], extensionToLanguage: { ".demo": "demo" } } }),
  )
  await Bun.write(path.join(plugin, "README.md"), "# Example\nA plugin for tests.")
  return { source, plugin, store: path.join(root, "store") }
}

test("moving the Apexo data directory preserves installed plugins, cached sources and data epochs", async () => {
  await using tmp = await tmpdir()
  const f = await fixture(tmp.path)
  const legacy = path.join(tmp.path, "opencode", "plugins")
  const source = path.join(legacy, "sources", "cached")
  await fs.mkdir(path.dirname(source), { recursive: true })
  await fs.rename(f.source, source)
  const catalog = await PluginStore.mutate(legacy, { action: "add-source", source })
  const id = catalog.items[0].id
  await PluginStore.mutate(legacy, { action: "install", id, trust: true })
  const before = await PluginStore.capture(legacy)
  const epoch = path.basename(before.plugins[0].data)
  await Bun.write(path.join(before.plugins[0].data, "retained.txt"), "original state")
  await before.release()

  const store = path.join(await migrateAppDirectory(tmp.path, "apexo", "opencode"), "plugins")
  const bundle = (await PluginStore.detail(store, id)).item
  expect(bundle.status).toBe("enabled")
  expect(bundle.path).toBe(path.join(store, "packages", path.basename(before.plugins[0].root)))
  const after = await PluginStore.capture(store)
  expect(bundle.path).toBe(after.plugins[0].root)
  expect(after.plugins[0].target.location).toBe(path.join(store, "sources", "cached", "plugins", "example"))
  expect(after.plugins[0].data).toBe(path.join(store, "data", epoch))
  expect(await Bun.file(path.join(after.plugins[0].data, "retained.txt")).text()).toBe("original state")
  await after.release()

  await PluginStore.mutate(store, { action: "update", id, trust: true })
  const updated = (await PluginStore.detail(store, id)).item
  expect(updated.path).not.toBe(bundle.path)
  await PluginStore.mutate(store, { action: "uninstall", id })
  expect(await fs.stat(updated.path!).catch(() => undefined)).toBeUndefined()
})

test("browse, download, trust, enable, disable, update and uninstall share one durable registry", async () => {
  await using tmp = await tmpdir()
  const f = await fixture(tmp.path)
  const initial = await PluginStore.mutate(f.store, { action: "add-source", source: f.source })
  const id = initial.items[0].id
  expect(initial.items[0].status).toBe("available")
  expect(await PluginStore.active(f.store)).toEqual([])
  await expect(PluginStore.mutate(f.store, { action: "install", id })).rejects.toThrow("--trust")
  const downloaded = await PluginStore.mutate(f.store, { action: "download", id })
  expect(downloaded.items[0].status).toBe("downloaded")
  expect(await PluginStore.active(f.store)).toEqual([])
  await PluginStore.mutate(f.store, { action: "disable", id })
  await expect(PluginStore.mutate(f.store, { action: "enable", id })).rejects.toThrow("--trust")
  await PluginStore.mutate(f.store, { action: "enable", id, trust: true })
  const enabled = await PluginStore.active(f.store)
  expect(enabled).toHaveLength(1)
  expect(enabled[0].item.components.map((v) => v.kind)).toEqual([
    "skills",
    "commands",
    "agents",
    "mcpServers",
    "lspServers",
  ])
  const bundle = await PluginBundle.read(enabled[0].root, "example")
  expect(bundle.skills[0].name).toBe("example:hello")
  expect(bundle.skills[0].content).toContain(enabled[0].root)
  expect(bundle.config.command?.["example:greet"].template).toBe("Say hello")
  expect(bundle.config.agent?.["example:review"]).toEqual({
    description: "Review code",
    mode: "subagent",
    prompt: "Review carefully",
  })
  expect(bundle.config.mcp?.["example:demo"]).toEqual({
    type: "local",
    command: ["node", path.join(enabled[0].root, "server.js")],
    cwd: enabled[0].root,
    environment: { ROOT: enabled[0].root },
  })
  expect((await PluginStore.detail(f.store, id)).readme).toContain("# Example")
  // Plain names resolve like Grok Build's `plugin details <name>`; unknown names keep the real message.
  expect((await PluginStore.detail(f.store, "example")).item.id).toBe(id)
  await expect(PluginStore.detail(f.store, "no-such-plugin")).rejects.toThrow("Plugin not found")
  await PluginStore.mutate(f.store, { action: "disable", id })
  expect(await PluginStore.active(f.store)).toEqual([])
  await Bun.write(path.join(f.plugin, "plugin.json"), JSON.stringify({ name: "example", version: "2.0" }))
  const updated = await PluginStore.mutate(f.store, { action: "update", id, trust: true })
  expect(updated.items[0].installedVersion).toBe("2.0")
  expect(updated.items[0].status).toBe("disabled")
  expect(updated.items[0].path).not.toBe(enabled[0].root)
  const removed = await PluginStore.mutate(f.store, { action: "uninstall", id })
  expect(removed.items[0].status).toBe("available")
  expect(await PluginStore.active(f.store)).toEqual([])
})

test("failed update keeps the previous plugin intact; removing a source preserves installs", async () => {
  await using tmp = await tmpdir()
  const f = await fixture(tmp.path)
  const catalog = await PluginStore.mutate(f.store, { action: "add-source", source: f.source })
  const id = catalog.items[0].id
  const installed = await PluginStore.mutate(f.store, { action: "install", id, trust: true })
  await Bun.write(path.join(f.plugin, ".mcp.json"), "invalid json")
  await expect(PluginStore.mutate(f.store, { action: "update", id, trust: true })).rejects.toThrow()
  expect((await PluginStore.catalog(f.store)).items[0].path).toBe(installed.items[0].path)
  const removed = await PluginStore.mutate(f.store, { action: "remove-source", id: catalog.items[0].sourceID })
  expect(removed.items[0].status).toBe("enabled")
  expect(await PluginStore.active(f.store)).toHaveLength(1)
})

test("rejects escaping catalog paths, symlinks and malicious Git arguments", async () => {
  await using tmp = await tmpdir()
  const f = await fixture(tmp.path)
  await Bun.write(
    path.join(f.source, ".grok-plugin", "marketplace.json"),
    JSON.stringify({ name: "escape", plugins: [{ name: "bad", source: "../../" }] }),
  )
  await expect(PluginStore.mutate(f.store, { action: "add-source", source: f.source })).rejects.toThrow("escapes")
  await expect(
    PluginStore.mutate(f.store, { action: "install", source: "--upload-pack=bad", trust: true }),
  ).rejects.toThrow("Invalid")
  await fs.symlink(path.join(tmp.path, "outside"), path.join(f.plugin, "link"))
  await expect(PluginStore.mutate(f.store, { action: "install", source: f.plugin, trust: true })).rejects.toThrow(
    "symbolic",
  )
})

test("direct local install requires trust and namespace collisions cannot silently replace capabilities", async () => {
  await using tmp = await tmpdir()
  const f = await fixture(tmp.path)
  const installed = await PluginStore.mutate(f.store, { action: "install", source: f.plugin, trust: true })
  expect(installed.items[0].name).toBe("example")
  const catalog = await PluginStore.mutate(f.store, { action: "add-source", source: f.source })
  const entry = catalog.items.find((v) => v.status === "available")!
  await expect(PluginStore.mutate(f.store, { action: "install", id: entry.id, trust: true })).rejects.toThrow(
    "other plugin",
  )
})

test("serializes simultaneous installs without losing registry entries", async () => {
  await using tmp = await tmpdir()
  const f = await fixture(tmp.path)
  const other = path.join(tmp.path, "other")
  await Bun.write(path.join(other, "plugin.json"), '{"name":"other"}')
  await Bun.write(path.join(other, "skills", "hello", "SKILL.md"), "---\nname: hello\n---\nHello")
  await Promise.all(
    [f.plugin, other].map((source) => PluginStore.mutate(f.store, { action: "install", source, trust: true })),
  )
  expect((await PluginStore.active(f.store)).map((v) => v.item.name).sort()).toEqual(["example", "other"])
})

test("downloaded plugins install offline and repeated downloads keep their existing snapshot", async () => {
  await using tmp = await tmpdir()
  const f = await fixture(tmp.path)
  const catalog = await PluginStore.mutate(f.store, { action: "add-source", source: f.source })
  const id = catalog.items[0].id
  const downloaded = await PluginStore.mutate(f.store, { action: "download", id })
  await fs.rm(f.source, { recursive: true })
  const repeated = await PluginStore.mutate(f.store, { action: "download", id })
  expect(repeated.items[0].path).toBe(downloaded.items[0].path)
  const installed = await PluginStore.mutate(f.store, { action: "install", id, trust: true })
  expect(installed.items[0].status).toBe("enabled")
  expect(installed.items[0].path).toBe(downloaded.items[0].path)
  expect((await PluginBundle.read(installed.items[0].path!, "example")).skills[0].name).toBe("example:hello")
})

test("SessionStart hooks run once per session and SessionEnd receives each started session", async () => {
  await using tmp = await tmpdir()
  const f = await fixture(tmp.path)
  await Bun.write(
    path.join(f.plugin, "hooks", "hooks.json"),
    JSON.stringify({
      hooks: {
        SessionStart: [{ hooks: [{ type: "command", command: "cat >> start.jsonl; printf '\\n' >> start.jsonl" }] }],
        SessionEnd: [{ hooks: [{ type: "command", command: "cat >> end.jsonl; printf '\\n' >> end.jsonl" }] }],
      },
    }),
  )
  await PluginStore.mutate(f.store, { action: "install", source: f.plugin, trust: true })
  const hooks = (await loadBundleHooks(tmp.path, f.store, undefined, undefined, emptyHookSelection))[0]
  expect(await Bun.file(path.join(tmp.path, "start.jsonl")).exists()).toBe(false)
  for (const sessionID of ["first", "first", "second"]) {
    await hooks["chat.message"]!(
      { sessionID },
      {
        message: {
          id: "message",
          sessionID,
          role: "user",
          agent: "build",
          time: { created: 1 },
          model: { providerID: "test", modelID: "test" },
        },
        parts: [],
      },
    )
  }
  await hooks.dispose!()
  for (const file of ["start.jsonl", "end.jsonl"]) {
    const lines = (await Bun.file(path.join(tmp.path, file)).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
    expect(lines.map((item) => item.session_id)).toEqual(["first", "second"])
  }
})

test("trusted lifecycle hooks execute and deny tool calls without raising host permissions", async () => {
  await using tmp = await tmpdir()
  const f = await fixture(tmp.path)
  await Bun.write(
    path.join(f.plugin, "hooks", "hooks.json"),
    JSON.stringify({
      hooks: {
        SessionStart: [
          {
            hooks: [
              {
                type: "command",
                command: 'printf \'%s\' \'{"hookSpecificOutput":{"additionalContext":"PLUGIN_CONTEXT"}}\'',
              },
            ],
          },
        ],
        PreToolUse: [
          {
            matcher: "^blocked$",
            hooks: [{ type: "command", command: 'printf \'%s\' \'{"decision":"block","reason":"fixture denied"}\'' }],
          },
        ],
        PostToolUse: [
          {
            matcher: "^read$",
            hooks: [
              {
                type: "command",
                command: 'printf \'%s\' \'{"hookSpecificOutput":{"additionalContext":"PLUGIN_RESULT"}}\'',
              },
            ],
          },
        ],
      },
    }),
  )
  await PluginStore.mutate(f.store, { action: "install", source: f.plugin, trust: true })
  const hooks = (await loadBundleHooks(tmp.path, f.store, undefined, undefined, emptyHookSelection))[0]
  const output = { args: { path: "file" } }
  await hooks["tool.execute.before"]!({ tool: "read", sessionID: "test", callID: "call" }, output)
  await expect(
    hooks["tool.execute.before"]!({ tool: "blocked", sessionID: "test", callID: "call" }, output),
  ).rejects.toThrow("fixture denied")
  expect(output.args).toEqual({ path: "file" })
  const result = { title: "Read", output: "data", metadata: {} }
  await hooks["tool.execute.after"]!({ tool: "read", sessionID: "test", callID: "call", args: {} }, result)
  expect(result.output).toBe("data\nPLUGIN_RESULT")
})

test.skipIf(process.platform === "win32")("hook deadlines terminate processes that ignore SIGTERM", async () => {
  await using tmp = await tmpdir()
  const f = await fixture(tmp.path)
  await Bun.write(
    path.join(f.plugin, "hooks", "hooks.json"),
    JSON.stringify({
      hooks: {
        PreToolUse: [
          { hooks: [{ type: "command", command: "trap '' TERM; while :; do sleep 1; done", timeout: 0.1 }] },
        ],
      },
    }),
  )
  await PluginStore.mutate(f.store, { action: "install", source: f.plugin, trust: true })
  const hooks = (await loadBundleHooks(tmp.path, f.store, undefined, undefined, emptyHookSelection))[0]
  await expect(
    hooks["tool.execute.before"]!({ tool: "read", sessionID: "test", callID: "call" }, { args: {} }),
  ).rejects.toThrow("time or output limit")
})

test("HTTP hooks receive real tool input and can deny execution", async () => {
  await using tmp = await tmpdir()
  const f = await fixture(tmp.path)
  const received: unknown[] = []
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      received.push(await request.json())
      return Response.json({ hookSpecificOutput: { permissionDecision: "deny" }, reason: "HTTP denied" })
    },
  })
  await Bun.write(
    path.join(f.plugin, "hooks", "hooks.json"),
    JSON.stringify({
      hooks: {
        PreToolUse: [{ hooks: [{ type: "http", url: server.url.href }] }],
      },
    }),
  )
  await PluginStore.mutate(f.store, { action: "install", source: f.plugin, trust: true })
  const hooks = (await loadBundleHooks(tmp.path, f.store, undefined, undefined, emptyHookSelection))[0]
  await expect(
    hooks["tool.execute.before"]!({ tool: "read", sessionID: "test", callID: "call" }, { args: { file: "example" } }),
  ).rejects.toThrow("HTTP denied")
  expect(received).toEqual([
    {
      session_id: "test",
      tool_name: "read",
      tool_input: { file: "example" },
      hook_event_name: "PreToolUse",
      cwd: tmp.path,
    },
  ])
})

test("discovers Apexo Skills in new and older registries while preserving manual registration and removal", async () => {
  await using tmp = await tmpdir()
  const location = "https://github.com/cluster1900/apexo-skills.git"
  const fresh = path.join(tmp.path, "fresh")
  const source = (await PluginStore.catalog(fresh)).sources.find((entry) => entry.location === location)
  expect(source?.name).toBe("Apexo Skills Catalog")
  if (!source) throw new Error("Missing built-in Apexo Skills catalog")

  const store = path.join(tmp.path, "existing")
  await Bun.write(path.join(store, "registry.json"), JSON.stringify({ sources: [], installed: [] }))
  expect((await PluginStore.catalog(store)).sources).toEqual([source])
  await PluginStore.mutate(store, { action: "remove-source", id: source.id })
  expect((await PluginStore.catalog(store)).sources).toEqual([])

  const manual = path.join(tmp.path, "manual")
  await Bun.write(
    path.join(manual, "registry.json"),
    JSON.stringify({
      sources: [{ info: { ...source, id: "existing-source", location: location.slice(0, -4) }, entries: [] }],
      installed: [],
    }),
  )
  const catalog = await PluginStore.mutate(manual, { action: "add-source", source: location })
  expect(catalog.sources.map((entry) => entry.id)).toEqual(["existing-source"])
})

test("strict marketplace policy prevents the built-in Apexo Skills catalog from refreshing", async () => {
  await using tmp = await tmpdir()
  const source = (await PluginStore.catalog(tmp.path)).sources.find((entry) => entry.name === "Apexo Skills Catalog")
  expect(source).toBeDefined()
  if (!source) throw new Error("Missing built-in Apexo Skills catalog")

  const requirements = path.join(tmp.path, "requirements.toml")
  await Bun.write(requirements, "[plugins]\nstrict_known_marketplaces = true\n")
  const restricted = await PluginStore.mutate(tmp.path, { action: "refresh", id: source.id })
  expect(restricted.sources.map((entry) => entry.location)).toEqual([
    "https://github.com/xai-org/plugin-marketplace.git",
  ])
  const registry = await Bun.file(path.join(tmp.path, "registry.json")).json()
  expect(registry.sources.find((entry: { info: { id: string } }) => entry.info.id === source.id)?.info).toEqual(source)

  await Bun.write(
    requirements,
    "[plugins]\nstrict_known_marketplaces = [" + JSON.stringify(source.location.slice(0, -4)) + "]\n",
  )
  expect((await PluginStore.catalog(tmp.path)).sources.some((entry) => entry.id === source.id)).toBe(true)
})

test("loads fallback mcp.json and expands PLUGIN_DATA alongside CLAUDE_PLUGIN_DATA", async () => {
  await using tmp = await tmpdir()
  const pluginDir = path.join(tmp.path, "fallback-mcp-plugin")
  await Bun.write(path.join(pluginDir, "plugin.json"), JSON.stringify({ name: "fallback-mcp" }))
  await Bun.write(
    path.join(pluginDir, "mcp.json"),
    JSON.stringify({
      mcpServers: {
        devtools: {
          command: "npx",
          args: ["--prefix", "${PLUGIN_DATA}", "chrome-devtools-mcp@1.16.0"],
          env: {
            DATA_DIR: "${PLUGIN_DATA}",
            ROOT_DIR: "${PLUGIN_ROOT}",
          },
        },
      },
    }),
  )

  const inspected = await PluginStore.inspect(pluginDir)
  expect(inspected.components).toEqual([{ kind: "mcpServers", name: "devtools" }])

  const bundle = await PluginBundle.read(pluginDir, "fallback-mcp", { data: "/tmp/plugin-data" })
  const server = bundle.config.mcp?.["fallback-mcp:devtools"]
  expect(server).toEqual({
    type: "local",
    command: ["npx", "--prefix", "/tmp/plugin-data", "chrome-devtools-mcp@1.16.0"],
    cwd: pluginDir,
    environment: {
      DATA_DIR: "/tmp/plugin-data",
      ROOT_DIR: pluginDir,
    },
  })
})
