import { afterEach, describe, expect, test } from "bun:test"
import { Global } from "@apexo/core/global"
import path from "path"
import { Config } from "../../src/config/config"
import { AppRuntime } from "../../src/effect/app-runtime"
import { Server } from "../../src/server/server"
import { Effect, Fiber } from "effect"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"
import { it } from "../lib/effect"
import { waitGlobalBusEvent } from "./global-bus"

function app() {
  return Server.Default().app
}

function waitDisposed(directory: string) {
  return waitGlobalBusEvent({
    message: "timed out waiting for instance disposal",
    predicate: (event) => event.payload.type === "server.instance.disposed" && event.directory === directory,
  })
}

const tmpdirEffect = (options: Parameters<typeof tmpdir>[0]) =>
  Effect.acquireRelease(
    Effect.promise(() => tmpdir(options)),
    (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
  )

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

describe("config HttpApi", () => {
  test("native imports persist credentials and refresh already-open project catalogs", async () => {
    await using first = await tmpdir()
    await using second = await tmpdir()
    const scope = (directory: string) => "?" + new URLSearchParams({ "location[directory]": directory })
    const id = "import-test"
    const route = "/api/provider/" + id + "/custom"
    const definition = {
      name: "Imported",
      baseURL: "https://provider.example.invalid/v1",
      api: "auto",
      headers: { "X-Fixture": "private-header-value" },
      models: [
        { id: "gpt-5.6-terra", name: "Terra", reasoningEfforts: ["high"] },
        { id: "ordinary", name: "Ordinary", reasoningEfforts: ["none", "max"] },
        { id: "unconfigured", name: "Unconfigured" },
      ],
    }
    const save = (input = definition, apiKey: string | null = "imported-test-key") =>
      app().request(route + scope(first.path), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ definition: input, ...(apiKey && { apiKey }) }),
      })
    expect((await app().request("/api/model" + scope(second.path))).status).toBe(200)
    expect((await save({ ...definition, models: [...definition.models, definition.models[0]!] })).status).toBe(400)
    expect(
      (await save({ ...definition, models: [{ ...definition.models[0]!, reasoningEfforts: ["unknown"] }] })).status,
    ).toBe(400)
    expect(
      (await save({ ...definition, models: [{ ...definition.models[0]!, reasoningEfforts: ["high", "high"] }] }))
        .status,
    ).toBe(400)
    expect((await Promise.all([save(), save()])).map((r) => r.status)).toEqual([204, 204])
    expect((await save({ ...definition, baseURL: "https://other.example.invalid/v1" })).status).toBe(409)
    for (const project of [first, second]) {
      const provider = await app().request("/api/provider/" + id + scope(project.path))
      expect(await provider.json()).toMatchObject({
        data: { name: "Imported", imported: true, api: { url: definition.baseURL }, request: { headers: {} } },
      })
      const catalog = await app().request("/api/model" + scope(project.path))
      const text = await catalog.text()
      expect(text).not.toContain("private-header-value")
      expect(text).not.toContain("imported-test-key")
      expect(JSON.parse(text).data).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: "gpt-5.6-terra",
            providerID: id,
            api: expect.objectContaining({ package: "@ai-sdk/openai" }),
            variants: [{ id: "high", headers: {}, body: { reasoning: { effort: "high" } } }],
          }),
          expect.objectContaining({
            id: "ordinary",
            providerID: id,
            api: expect.objectContaining({ package: "@ai-sdk/openai-compatible" }),
            capabilities: { tools: true, input: ["text"], output: ["text"] },
            variants: [
              { id: "none", headers: {}, body: { reasoning_effort: "none" } },
              { id: "max", headers: {}, body: { reasoning_effort: "max" } },
            ],
          }),
          expect.objectContaining({ id: "unconfigured", providerID: id, variants: [] }),
        ]),
      )
    }
    expect((await app().request(route + scope(first.path), { method: "DELETE" })).status).toBe(204)
    expect((await app().request("/api/provider/" + id + scope(second.path))).status).toBe(404)
    expect((await save(definition, null)).status).toBe(204)
    const integrations = await (await app().request("/api/integration" + scope(first.path))).json()
    expect(integrations.data).not.toContainEqual(expect.objectContaining({ id: "custom:" + id }))
    const headerOnly = await (await app().request("/api/model" + scope(first.path))).json()
    expect(headerOnly.data).toContainEqual(expect.objectContaining({ providerID: id, id: "ordinary" }))
    expect((await app().request(route + scope(first.path), { method: "DELETE" })).status).toBe(204)
  })

  test("custom provider disconnect preserves definition for edit/reconnect and delete removes it permanently", async () => {
    await using project = await tmpdir()
    const scope = "?" + new URLSearchParams({ "location[directory]": project.path })
    const id = "disconnect-test"
    const route = "/api/provider/" + id + "/custom"
    const definition = {
      name: "Gateway",
      baseURL: "https://provider.example.invalid/v1",
      api: "auto",
      headers: { "X-Secret": "keep-private" },
      models: [{ id: "m1", name: "Model 1", reasoningEfforts: ["high", "max"] }],
    }

    const save = (body: Record<string, unknown>) =>
      app().request(route + scope, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })

    expect((await save({ definition, apiKey: "secret-key-1" })).status).toBe(204)

    // Official DeepSeek integration is exposed in V2 integration list.
    const integrationsBefore = await (await app().request("/api/integration" + scope)).json()
    expect(integrationsBefore.data).toContainEqual(
      expect.objectContaining({ id: "deepseek", name: "DeepSeek", connections: [] }),
    )

    // Custom provider list exposes saved definitions and header names without leaking secret header values.
    const listedBefore = await (await app().request("/api/provider/custom" + scope)).text()
    expect(listedBefore).not.toContain("keep-private")
    expect(listedBefore).not.toContain("secret-key-1")
    expect(JSON.parse(listedBefore).data).toContainEqual(
      expect.objectContaining({
        id,
        disconnected: false,
        useStoredKey: true,
        headerNames: ["X-Secret"],
        definition: expect.objectContaining({
          name: "Gateway",
          baseURL: "https://provider.example.invalid/v1",
          models: [{ id: "m1", name: "Model 1", reasoningEfforts: ["high", "max"] }],
        }),
      }),
    )

    // Disconnect (bodyless POST) removes models from active catalog while preserving definition, auth requirement, and headers.
    expect((await app().request(route + "/disconnect" + scope, { method: "POST" })).status).toBe(204)
    expect((await app().request("/api/provider/" + id + scope)).status).toBe(404)
    const modelsWhileDisconnected = await (await app().request("/api/model" + scope)).json()
    expect(modelsWhileDisconnected.data).not.toContainEqual(expect.objectContaining({ providerID: id }))

    const listedDisconnected = await (await app().request("/api/provider/custom" + scope)).json()
    expect(listedDisconnected.data).toContainEqual(
      expect.objectContaining({
        id,
        disconnected: true,
        useStoredKey: true,
        headerNames: ["X-Secret"],
        definition: expect.objectContaining({
          name: "Gateway",
          baseURL: "https://provider.example.invalid/v1",
        }),
      }),
    )

    // Reconnecting a key-authenticated gateway without an API key or env var must be rejected.
    const updatedDefinition = {
      name: "Gateway Updated",
      baseURL: "https://provider.example.invalid/v1",
      api: "chat",
      models: [{ id: "m2", name: "Model 2", reasoningEfforts: ["none", "max"] }],
    }
    expect((await save({ definition: updatedDefinition, replace: true })).status).toBe(400)
    expect((await app().request("/api/provider/" + id + scope)).status).toBe(404)

    // Edit & reconnect with a new API key and omitted headers preserves existing secret headers.
    expect((await save({ definition: updatedDefinition, apiKey: "secret-key-2", replace: true })).status).toBe(204)
    expect((await app().request("/api/provider/" + id + scope)).status).toBe(200)
    const listedAfterReconnect = await (await app().request("/api/provider/custom" + scope)).json()
    expect(listedAfterReconnect.data).toContainEqual(
      expect.objectContaining({
        id,
        disconnected: false,
        useStoredKey: true,
        headerNames: ["X-Secret"],
      }),
    )
    const modelsAfterReconnect = await (await app().request("/api/model" + scope)).json()
    expect(modelsAfterReconnect.data).toContainEqual(
      expect.objectContaining({
        providerID: id,
        id: "m2",
        variants: [
          { id: "none", headers: {}, body: { reasoning_effort: "none" } },
          { id: "max", headers: {}, body: { reasoning_effort: "max" } },
        ],
      }),
    )

    // DeepSeek custom endpoint (keeping stored key without re-probing) maps `"none"` to thinking disabled.
    const deepseekDefinition = {
      name: "DeepSeek Custom",
      baseURL: "https://api.deepseek.com",
      api: "chat",
      models: [{ id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", reasoningEfforts: ["none", "max"] }],
    }
    expect((await save({ definition: deepseekDefinition, replace: true })).status).toBe(204)
    const deepseekModels = await (await app().request("/api/model" + scope)).json()
    expect(deepseekModels.data).toContainEqual(
      expect.objectContaining({
        providerID: id,
        id: "deepseek-v4-pro",
        variants: [
          { id: "none", headers: {}, body: { thinking: { type: "disabled" } } },
          { id: "max", headers: {}, body: { reasoning_effort: "max" } },
        ],
      }),
    )

    // Explicitly passing `headers: {}` clears saved custom headers.
    expect(
      (await save({ definition: { ...updatedDefinition, headers: {} }, replace: true })).status,
    ).toBe(204)
    const listedAfterClearHeaders = await (await app().request("/api/provider/custom" + scope)).json()
    const clearedEntry = listedAfterClearHeaders.data.find((entry: { id: string }) => entry.id === id)
    expect(clearedEntry.headerNames).toBeUndefined()

    // Permanent delete removes definition from saved list as well.
    expect((await app().request(route + scope, { method: "DELETE" })).status).toBe(204)
    const listedAfterDelete = await (await app().request("/api/provider/custom" + scope)).json()
    expect(listedAfterDelete.data).not.toContainEqual(expect.objectContaining({ id }))

    // Keyless custom providers remain reconnectable without an API key while preserving custom headers.
    const keylessRoute = "/api/provider/keyless-gateway/custom"
    const keylessDef = {
      name: "Keyless Gateway",
      baseURL: "https://provider.example.invalid/v1",
      api: "chat",
      headers: { "X-Review-Gateway": "secret-gw-token" },
      models: [{ id: "m1", name: "Model 1" }],
    }
    expect(
      (
        await app().request(keylessRoute + scope, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ definition: keylessDef }),
        })
      ).status,
    ).toBe(204)
    expect((await app().request(keylessRoute + "/disconnect" + scope, { method: "POST" })).status).toBe(204)
    expect(
      (
        await app().request(keylessRoute + scope, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            definition: { name: "Keyless Gateway", baseURL: keylessDef.baseURL, api: "chat", models: keylessDef.models },
            replace: true,
          }),
        })
      ).status,
    ).toBe(204)
    const keylessListed = await (await app().request("/api/provider/custom" + scope)).json()
    expect(keylessListed.data).toContainEqual(
      expect.objectContaining({
        id: "keyless-gateway",
        disconnected: false,
        useStoredKey: false,
        headerNames: ["X-Review-Gateway"],
      }),
    )
    expect((await app().request(keylessRoute + scope, { method: "DELETE" })).status).toBe(204)
  })

  test("V2 catalog honors disabled_providers for legacy config-based custom providers", async () => {
    await using project = await tmpdir()
    const file = Bun.file(path.join(Global.Path.config, "apexo.jsonc"))
    const previous = (await file.exists()) ? await file.text() : undefined
    const scope = "?" + new URLSearchParams({ "location[directory]": project.path })
    const providerID = "legacy-disable-test"
    try {
      await Bun.write(
        file,
        JSON.stringify({
          provider: {
            [providerID]: {
              npm: "@ai-sdk/openai-compatible",
              name: "Legacy Gateway",
              options: { baseURL: "https://example.invalid/v1", apiKey: "fixture" },
              models: { "legacy-model": { name: "Legacy Model" } },
            },
          },
        }),
      )
      await AppRuntime.runPromise(Config.use.invalidate())

      const beforeProviders = await (await app().request("/api/provider" + scope)).json()
      expect(beforeProviders.data).toContainEqual(expect.objectContaining({ id: providerID }))
      const beforeModels = await (await app().request("/api/model" + scope)).json()
      expect(beforeModels.data).toContainEqual(expect.objectContaining({ providerID, id: "legacy-model" }))

      const disable = await app().request("/global/config", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ disabled_providers: [providerID] }),
      })
      expect(disable.status).toBe(200)

      const disabledProviders = await (await app().request("/api/provider" + scope)).json()
      expect(disabledProviders.data).not.toContainEqual(expect.objectContaining({ id: providerID }))
      const disabledModels = await (await app().request("/api/model" + scope)).json()
      expect(disabledModels.data).not.toContainEqual(expect.objectContaining({ providerID }))

      const reenable = await app().request("/global/config", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ disabled_providers: [] }),
      })
      expect(reenable.status).toBe(200)

      const restoredProviders = await (await app().request("/api/provider" + scope)).json()
      expect(restoredProviders.data).toContainEqual(expect.objectContaining({ id: providerID }))
    } finally {
      if (previous === undefined) await file.delete()
      else await Bun.write(file, previous)
      await AppRuntime.runPromise(Config.use.invalidate())
    }
  })

  test("native V2 endpoints list, reconnect, disconnect, and delete legacy apexo.json custom providers without V1 config routes", async () => {
    await using project = await tmpdir()
    const file = Bun.file(path.join(Global.Path.config, "apexo.json"))
    const previous = (await file.exists()) ? await file.text() : undefined
    const scope = "?" + new URLSearchParams({ "location[directory]": project.path })
    const providerID = "legacy-native-v2"
    const route = "/api/provider/" + providerID + "/custom"
    try {
      await Bun.write(
        file,
        JSON.stringify({
          provider: {
            [providerID]: {
              npm: "@ai-sdk/openai-compatible",
              name: "Legacy Native V2",
              options: {
                baseURL: "https://provider.example.invalid/v1",
                headers: { "X-Legacy-Secret": "super-secret-header" },
              },
              models: {
                "legacy-chat": {
                  name: "Legacy Chat",
                  tool_call: true,
                  limit: { context: 125_000, output: 12_000 },
                  modalities: { input: ["text", "image"], output: ["text"] },
                  variants: {
                    high: { reasoningEffort: "high" },
                    max: { reasoningEffort: "max" },
                  },
                },
                "legacy-no-tools": {
                  name: "Legacy No Tools",
                  tool_call: false,
                  limit: { context: 64_000, output: 4_000 },
                },
              },
            },
          },
          disabled_providers: [providerID],
        }),
      )
      await AppRuntime.runPromise(Config.use.invalidate())

      // Disabled legacy provider is hidden from active V2 catalog/models but visible in /api/provider/custom without leaking secrets.
      const activeBefore = await (await app().request("/api/provider" + scope)).json()
      expect(activeBefore.data).not.toContainEqual(expect.objectContaining({ id: providerID }))
      const listedBeforeText = await (await app().request("/api/provider/custom" + scope)).text()
      expect(listedBeforeText).not.toContain("super-secret-header")
      expect(JSON.parse(listedBeforeText).data).toContainEqual(
        expect.objectContaining({
          id: providerID,
          disconnected: true,
          headerNames: ["X-Legacy-Secret"],
          definition: expect.objectContaining({
            name: "Legacy Native V2",
            baseURL: "https://provider.example.invalid/v1",
            models: [
              { id: "legacy-chat", name: "Legacy Chat", reasoningEfforts: ["high", "max"] },
              { id: "legacy-no-tools", name: "Legacy No Tools" },
            ],
          }),
        }),
      )

      // Reconnecting purely through V2 PUT /api/provider/:id/custom re-enables it and preserves legacy headers.
      const reconnect = await app().request(route + scope, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          definition: {
            name: "Legacy Native V2",
            baseURL: "https://provider.example.invalid/v1",
            api: "chat",
            models: [
              { id: "legacy-chat", name: "Legacy Chat", reasoningEfforts: ["high", "max"] },
              { id: "legacy-no-tools", name: "Legacy No Tools" },
            ],
          },
          apiKey: "new-reconnected-key",
          replace: true,
        }),
      })
      expect(reconnect.status).toBe(204)

      const activeAfterReconnect = await (await app().request("/api/provider" + scope)).json()
      expect(activeAfterReconnect.data).toContainEqual(expect.objectContaining({ id: providerID, imported: true }))
      const modelsAfterReconnect = await (await app().request("/api/model" + scope)).json()
      expect(modelsAfterReconnect.data).toContainEqual(
        expect.objectContaining({
          providerID,
          id: "legacy-chat",
          limit: expect.objectContaining({ context: 125_000, output: 12_000 }),
          capabilities: expect.objectContaining({ tools: true, input: ["text", "image"], output: ["text"] }),
        }),
      )
      expect(modelsAfterReconnect.data).toContainEqual(
        expect.objectContaining({
          providerID,
          id: "legacy-no-tools",
          limit: expect.objectContaining({ context: 64_000, output: 4_000 }),
          capabilities: expect.objectContaining({ tools: false, input: ["text"], output: ["text"] }),
        }),
      )
      const listedAfterReconnect = await (await app().request("/api/provider/custom" + scope)).json()
      expect(listedAfterReconnect.data).toContainEqual(
        expect.objectContaining({
          id: providerID,
          disconnected: false,
          useStoredKey: true,
          headerNames: ["X-Legacy-Secret"],
        }),
      )

      // Explicitly clearing legacy headers stays cleared on subsequent saves that omit `headers`.
      expect(
        (
          await app().request(route + scope, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              definition: {
                name: "Legacy Native V2",
                baseURL: "https://provider.example.invalid/v1",
                api: "chat",
                headers: {},
                models: [{ id: "legacy-chat", name: "Legacy Chat", reasoningEfforts: ["high", "max"] }],
              },
              replace: true,
            }),
          })
        ).status,
      ).toBe(204)
      expect(
        (
          await app().request(route + scope, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              definition: {
                name: "Legacy Native V2 Renamed",
                baseURL: "https://provider.example.invalid/v1",
                api: "chat",
                models: [{ id: "legacy-chat", name: "Legacy Chat", reasoningEfforts: ["high", "max"] }],
              },
              replace: true,
            }),
          })
        ).status,
      ).toBe(204)
      const listedAfterResave = await (await app().request("/api/provider/custom" + scope)).json()
      const resavedEntry = listedAfterResave.data.find((entry: { id: string }) => entry.id === providerID)
      expect(resavedEntry.headerNames).toBeUndefined()

      // Disconnecting purely through V2 POST /api/provider/:id/custom/disconnect hides it again without V1 routes.
      expect((await app().request(route + "/disconnect" + scope, { method: "POST" })).status).toBe(204)
      const activeAfterDisconnect = await (await app().request("/api/provider" + scope)).json()
      expect(activeAfterDisconnect.data).not.toContainEqual(expect.objectContaining({ id: providerID }))

      // Deleting purely through V2 DELETE /api/provider/:id/custom removes both SQLite row and global apexo.json entry.
      expect((await app().request(route + scope, { method: "DELETE" })).status).toBe(204)
      const listedAfterDelete = await (await app().request("/api/provider/custom" + scope)).json()
      expect(listedAfterDelete.data).not.toContainEqual(expect.objectContaining({ id: providerID }))
      const diskAfterDelete = JSON.parse(await Bun.file(path.join(Global.Path.config, "apexo.json")).text())
      expect(diskAfterDelete.provider?.[providerID]).toBeUndefined()
      expect(diskAfterDelete.disabled_providers ?? []).not.toContain(providerID)
    } finally {
      if (previous === undefined) await Bun.file(path.join(Global.Path.config, "apexo.json")).delete().catch(() => undefined)
      else await Bun.write(path.join(Global.Path.config, "apexo.json"), previous)
      await AppRuntime.runPromise(Config.use.invalidate())
    }
  })

  test("V1 DELETE /provider/:providerID removes custom provider from global config", async () => {
    await using project = await tmpdir()
    const file = Bun.file(path.join(Global.Path.config, "apexo.jsonc"))
    const previous = (await file.exists()) ? await file.text() : undefined
    const providerID = "v1-remove-test"
    try {
      await Bun.write(
        file,
        JSON.stringify({
          provider: {
            [providerID]: {
              npm: "@ai-sdk/openai-compatible",
              name: "V1 Remove Test",
              options: { baseURL: "https://example.invalid/v1" },
              models: { m1: { name: "M1" } },
            },
          },
          disabled_providers: [providerID],
        }),
      )
      await AppRuntime.runPromise(Config.use.invalidate())

      const removed = await app().request("/provider/" + providerID, {
        method: "DELETE",
        headers: { "x-apexo-directory": project.path },
      })
      expect(removed.status).toBe(200)
      expect(await removed.text()).toBe("true")

      const raw = await Bun.file(path.join(Global.Path.config, "apexo.jsonc")).text()
      expect(raw).toContain("disabled_providers")
      const remaining = JSON.parse(raw)
      expect(remaining.provider?.[providerID]).toBeUndefined()
      expect(remaining.disabled_providers ?? []).not.toContain(providerID)
    } finally {
      if (previous === undefined) await file.delete()
      else await Bun.write(file, previous)
      await AppRuntime.runPromise(Config.use.invalidate())
    }
  })

  test("a global provider update reaches an already-open native-only project", async () => {
    await using project = await tmpdir()
    const file = Bun.file(path.join(Global.Path.config, "apexo.jsonc"))
    const previous = (await file.exists()) ? await file.text() : undefined
    const url = "/api/model?" + new URLSearchParams({ "location[directory]": project.path })
    const model = { providerID: "catalog-test", id: "test-model" }
    try {
      if (previous === undefined) await Bun.write(file, "{}")
      const before = await app().request(url)
      expect(before.status).toBe(200)
      expect((await before.json()).data).not.toContainEqual(expect.objectContaining(model))
      const update = await app().request("/global/config", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          provider: {
            [model.providerID]: {
              npm: "@ai-sdk/openai-compatible",
              options: { baseURL: "https://example.invalid/v1", apiKey: "fixture" },
              models: { [model.id]: { name: "Test" } },
            },
          },
        }),
      })
      expect(update.status).toBe(200)
      const after = await app().request(url)
      expect(after.status).toBe(200)
      expect((await after.json()).data).toContainEqual(expect.objectContaining(model))
    } finally {
      if (previous === undefined) await file.delete()
      else await Bun.write(file, previous)
      await AppRuntime.runPromise(Config.use.invalidate())
    }
  })

  it.live(
    "serves config update through the default server app",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({ config: { formatter: false, lsp: false } })
      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))

      const response = yield* Effect.promise(() =>
        Promise.resolve(
          app().request("/config", {
            method: "PATCH",
            headers: {
              "content-type": "application/json",
              "x-apexo-directory": tmp.path,
            },
            body: JSON.stringify({
              username: "patched-user",
              formatter: false,
              lsp: false,
              memory: { session: { save_on_end: false } },
            }),
          }),
        ),
      )

      expect(response.status).toBe(200)
      expect(yield* Effect.promise(() => response.json())).toMatchObject({
        username: "patched-user",
        formatter: false,
        lsp: false,
      })
      yield* Fiber.join(disposed)
      expect(yield* Effect.promise(() => Bun.file(path.join(tmp.path, "apexo.json")).json())).toMatchObject({
        username: "patched-user",
        formatter: false,
        lsp: false,
      })
      const reloaded = yield* Effect.promise(() =>
        Promise.resolve(app().request("/config", { headers: { "x-apexo-directory": tmp.path } })),
      )
      expect(reloaded.status).toBe(200)
      expect(yield* Effect.promise(() => reloaded.json())).toMatchObject({
        username: "patched-user",
        memory: { session: { save_on_end: false } },
      })
    }),
  )

  it.live(
    "updates the highest priority JSONC config without losing comments or other settings",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({ config: { username: "lower-priority", formatter: false, lsp: false } })
      const file = Bun.file(path.join(tmp.path, "apexo.jsonc"))
      yield* Effect.promise(() =>
        Bun.write(
          file,
          '{\n  // Keep this project note\n  "username": "original",\n  "memory": { "enabled": true, "session": { "save_on_end": true } }\n}\n',
        ),
      )
      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))
      const response = yield* Effect.promise(() =>
        Promise.resolve(
          app().request("/config", {
            method: "PATCH",
            headers: { "content-type": "application/json", "x-apexo-directory": tmp.path },
            body: JSON.stringify({ username: "updated", memory: { session: { save_on_end: false } } }),
          }),
        ),
      )
      expect(response.status).toBe(200)
      yield* Effect.promise(() => response.json())
      yield* Fiber.join(disposed)
      expect(yield* Effect.promise(() => file.text())).toContain("// Keep this project note")
      const reloaded = yield* Effect.promise(() =>
        Promise.resolve(app().request("/config", { headers: { "x-apexo-directory": tmp.path } })),
      )
      expect(yield* Effect.promise(() => reloaded.json())).toMatchObject({
        username: "updated",
        memory: { enabled: true, session: { save_on_end: false } },
        formatter: false,
      })
    }),
  )

  it.live(
    "serves config with active provider model status",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({
        config: {
          formatter: false,
          lsp: false,
          provider: {
            omniroute: {
              models: {
                "gpt-4o": {
                  status: "active",
                },
              },
            },
          },
        },
      })

      const response = yield* Effect.promise(() =>
        Promise.resolve(
          app().request("/config", {
            headers: {
              "x-apexo-directory": tmp.path,
            },
          }),
        ),
      )

      expect(response.status).toBe(200)
      expect(yield* Effect.promise(() => response.json())).toMatchObject({
        provider: {
          omniroute: {
            models: {
              "gpt-4o": {
                status: "active",
              },
            },
          },
        },
      })
    }),
  )
})
