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
