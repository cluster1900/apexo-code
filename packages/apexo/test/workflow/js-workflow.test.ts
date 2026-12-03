import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { ConfigProvider, Effect, FileSystem, Layer } from "effect"
import { NodeFileSystem } from "@effect/platform-node"
import { AppNodeBuilder } from "@apexo/core/effect/app-node-builder"
import { LayerNode } from "@apexo/core/effect/layer-node"
import { CrossSpawnSpawner } from "@apexo/core/cross-spawn-spawner"
import { AppProcess } from "@apexo/core/process"
import { Database } from "@apexo/core/database/database"
import { Global } from "@apexo/core/global"
import { ModelsDev } from "@apexo/core/models-dev"
import { SessionV2 } from "@apexo/core/session"
import { SessionExecution } from "@apexo/core/session/execution"
import { WorkflowStore } from "@apexo/core/workflow/store"
import { WorkflowEngine } from "@apexo/core/workflow/engine"
import { WorkflowScript } from "@apexo/core/workflow/script"
import { WorkflowJsRunner } from "@apexo/core/workflow/js-runner"
import { WorkflowControl } from "@apexo/core/workflow/control"
import { SessionID } from "@apexo/schema/session-id"
import { AbsolutePath } from "@apexo/schema/schema"
import { SessionTable } from "@apexo/core/session/sql"
import { ProjectTable } from "@apexo/core/project/sql"
import { ProjectV2 } from "@apexo/core/project"
import { tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(
  Layer.mergeAll(Database.layerFromPath(":memory:"), LayerNode.compile(AppProcess.node), NodeFileSystem.layer),
)

const itFull = testEffect(AppNodeBuilder.build(CrossSpawnSpawner.node))

const fixture = Effect.fnUntraced(function* () {
  const database = yield* Database.Service
  const process = yield* AppProcess.Service
  const filesystem = yield* FileSystem.FileSystem
  const sessionID = SessionID.create()
  const projectID = ProjectV2.ID.make("js-workflow-tests")
  yield* database.db
    .insert(ProjectTable)
    .values({ id: projectID, worktree: AbsolutePath.make("/tmp"), sandboxes: [] })
    .onConflictDoNothing()
    .run()
  yield* database.db
    .insert(SessionTable)
    .values({
      id: sessionID,
      project_id: projectID,
      slug: "js-workflow",
      directory: "/tmp",
      title: "JS Workflow",
      version: "1",
    })
    .run()
  const store = WorkflowStore.make(database.db)
  return { store, process, fs: filesystem, sessionID, engine: WorkflowEngine.make(store) }
})

it.live("JS workflow validates syntax cleanly without the Rust Rhai binary", () =>
  Effect.gen(function* () {
    const ok = yield* WorkflowJsRunner.validate(
      'const res = await spawnAgent("hello", { capabilityMode: "read-only" }); return res.output;',
    )
    expect(ok).toEqual({ valid: true, diagnostics: [] })

    const bad = yield* WorkflowJsRunner.validate("const broken = (;")
    expect(bad.valid).toBe(false)
    expect(bad.diagnostics.length).toBeGreaterThan(0)
  }),
)

it.live("JS workflow runs async/await, parallel panels, Promise.all, camelCase options, and deterministic return", () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const script = WorkflowScript.make(f.store, f.process, f.fs, () => Effect.die("Unexpected host call"))
    const run = yield* f.store.create(f.sessionID, {
      args: { topic: "security" },
      source: {
        type: "script",
        name: "js-audit",
        language: "javascript",
        script: `
          await phase("plan");
          const first = await spawnAgent("plan " + args.topic, { capabilityMode: "read-only" });
          const panel = await spawnParallel([
            "check-a",
            { prompt: "check-b", capabilityMode: "read-only" },
          ]);
          const pair = await Promise.all([agent("seq-1"), agent("seq-2")]);
          const b = await budget();
          await phase("finalize");
          return {
            first: first.output,
            panel: panel.map((item) => item.output),
            pair: pair.map((item) => item.output),
            spent: b.spent,
            encoded: jsonDecode(jsonEncode({ ok: true })).ok,
          };
        `,
      },
    })
    const seen: Array<{ prompt: string; readOnly: boolean | undefined }> = []
    const driver: WorkflowEngine.Driver = (task) =>
      Effect.sync(() => {
        seen.push({ prompt: task.prompt, readOnly: task.stage.readOnly })
        return { sessionID: SessionID.create(), output: `out:${task.prompt}`, tokens: 5 }
      })
    const info = yield* f.engine.run(f.sessionID, run.info.id, driver, script)
    expect(info.status).toBe("completed")
    expect(info.phase).toBe("finalize")
    expect(info.agentsSpent).toBe(5)
    expect(info.result).toEqual({
      first: "out:plan security",
      panel: ["out:check-a", "out:check-b"],
      pair: ["out:seq-1", "out:seq-2"],
      spent: 5,
      encoded: true,
    })
    expect(seen.map((item) => item.readOnly)).toEqual([true, false, true, false, false])
  }),
)

it.live("JS workflow supports durable awaitUser checkpoint replay and terminal pause aliases", () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const script = WorkflowScript.make(f.store, f.process, f.fs, () => Effect.die("Unexpected host call"))
    const calls: string[] = []
    const driver: WorkflowEngine.Driver = (task) =>
      Effect.sync(() => {
        calls.push(task.key)
        return { sessionID: SessionID.create(), output: "resumed-ok", tokens: 2 }
      })
    const run = yield* f.store.create(f.sessionID, {
      source: {
        type: "script",
        name: "js-checkpoint",
        language: "javascript",
        script: `
          await awaitUser("blocked", "Approve step");
          const res = await agent("post-checkpoint");
          complete({ final: res.output });
        `,
      },
    })
    const paused = yield* f.engine.run(f.sessionID, run.info.id, driver, script)
    expect(paused).toMatchObject({ status: "paused", pauseKind: "verification", message: "Approve step" })
    expect(calls).toEqual([])
    yield* f.store.resume(f.sessionID, run.info.id)
    const done = yield* f.engine.run(f.sessionID, run.info.id, driver, script)
    expect(done).toMatchObject({ status: "completed", result: { final: "resumed-ok" }, agentsSpent: 1 })
    expect(calls).toHaveLength(1)

    const pauseRun = yield* f.store.create(f.sessionID, {
      source: {
        type: "script",
        name: "js-pause",
        language: "javascript",
        script: 'pause("backoff", "Wait a moment"); complete("unreachable");',
      },
    })
    expect(yield* f.engine.run(f.sessionID, pauseRun.info.id, driver, script)).toMatchObject({
      status: "paused",
      pauseKind: "back_off",
      message: "Wait a moment",
    })
  }),
)

it.live("JS workflow sandbox blocks host globals, dynamic code generation, prototype escapes, and dynamic import", () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const script = WorkflowScript.make(f.store, f.process, f.fs, () => Effect.die("Unexpected host call"))
    const driver: WorkflowEngine.Driver = () => Effect.die("No child")
    const run = yield* f.store.create(f.sessionID, {
      args: { nested: { ok: 1 } },
      source: {
        type: "script",
        name: "js-sandbox",
        language: "javascript",
        script: `
          const checks = {
            noProcess: typeof process === "undefined",
            noBun: typeof Bun === "undefined",
            noRequire: typeof require === "undefined",
            noFetch: typeof fetch === "undefined",
            noBridge: typeof __call__ === "undefined" && typeof __term__ === "undefined" && typeof __finish__ === "undefined",
          };
          const blocked = {};
          for (const [name, fn] of [
            ["eval", () => eval("1+1")],
            ["Function", () => Function("return 1")()],
            ["fnCtor", () => (() => {}).constructor("return process")()],
            ["agentCtor", () => agent.constructor.constructor("return process")()],
            ["argsCtor", () => args.constructor.constructor("return process")()],
          ]) {
            try {
              fn();
              blocked[name] = false;
            } catch {
              blocked[name] = true;
            }
          }
          try {
            await import("node:fs");
            blocked.dynamicImport = false;
          } catch {
            blocked.dynamicImport = true;
          }
          return { checks, blocked };
        `,
      },
    })
    const info = yield* f.engine.run(f.sessionID, run.info.id, driver, script)
    expect(info.status).toBe("completed")
    expect(info.result).toEqual({
      checks: {
        noProcess: true,
        noBun: true,
        noRequire: true,
        noFetch: true,
        noBridge: true,
      },
      blocked: {
        eval: true,
        Function: true,
        fnCtor: true,
        agentCtor: true,
        argsCtor: true,
        dynamicImport: true,
      },
    })
  }),
)

it.live("JS workflow settles large results and fails promises with no remaining host work", () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const script = WorkflowScript.make(f.store, f.process, f.fs, () => Effect.die("Unexpected host call"))
    const driver: WorkflowEngine.Driver = () => Effect.die("No child")
    const large = yield* f.store.create(f.sessionID, {
      source: {
        type: "script",
        name: "js-large-result",
        language: "javascript",
        script: 'return "x".repeat(300_000);',
      },
    })
    expect(yield* f.engine.run(f.sessionID, large.info.id, driver, script)).toMatchObject({
      status: "completed",
      result: "x".repeat(300_000),
    })

    const stalled = yield* f.store.create(f.sessionID, {
      source: {
        type: "script",
        name: "js-stalled-promise",
        language: "javascript",
        script: 'await phase("started"); await new Promise(() => {});',
      },
    })
    const failed = yield* f.engine.run(f.sessionID, stalled.info.id, driver, script)
    expect(failed).toMatchObject({ status: "failed", phase: "started" })
    expect(failed.message).toContain("JavaScript workflow is waiting without a pending host call")
  }),
)

itFull.live("WorkflowSources discovers .js in .apexo and .grok, reports language, and diagnoses .js/.rhai conflicts", () =>
  Effect.gen(function* () {
    const home = yield* tmpdirScoped()
    const directory = yield* tmpdirScoped()
    const apexoWorkflows = path.join(directory, ".apexo", "workflows")
    const grokWorkflows = path.join(directory, ".grok", "workflows")
    yield* Effect.promise(async () => {
      await fs.mkdir(apexoWorkflows, { recursive: true })
      await fs.mkdir(grokWorkflows, { recursive: true })
      await fs.writeFile(path.join(apexoWorkflows, "audit.js"), 'return { ok: true };\n')
      await fs.writeFile(path.join(apexoWorkflows, "legacy.rhai"), 'complete("ok");\n')
      await fs.writeFile(path.join(apexoWorkflows, "clash.js"), 'return "js";\n')
      await fs.writeFile(path.join(apexoWorkflows, "clash.rhai"), 'complete("rhai");\n')
      await fs.writeFile(path.join(grokWorkflows, "grok-only.js"), 'const x = 1; return x;\n')
      await fs.writeFile(path.join(grokWorkflows, "audit.js"), 'return { shadowed: true };\n')
    })

    return yield* Effect.gen(function* () {
      const sessions = yield* SessionV2.Service
      const workflows = yield* WorkflowControl.Service
      const session = yield* sessions.create({ location: { directory: AbsolutePath.make(directory) } })

      const listed = yield* workflows.sources(session.id)
      expect(listed.find((entry) => entry.name === "deep-research")).toMatchObject({
        scope: "builtin",
        language: "builtin",
      })
      expect(listed.find((entry) => entry.name === "audit")).toEqual({
        name: "audit",
        scope: "project",
        language: "javascript",
      })
      expect(listed.find((entry) => entry.name === "legacy")).toEqual({
        name: "legacy",
        scope: "project",
        language: "rhai",
      })
      expect(listed.find((entry) => entry.name === "grok-only")).toEqual({
        name: "grok-only",
        scope: "project",
        language: "javascript",
      })
      const clash = listed.find((entry) => entry.name === "clash")
      expect(clash?.description).toContain("Conflict: both clash.js and clash.rhai exist")

      const validAudit = yield* workflows.validate(session.id, { type: "saved", name: "audit" })
      expect(validAudit).toEqual({ name: "audit", valid: true, diagnostics: [] })

      const validGrok = yield* workflows.validate(session.id, { type: "saved", name: "grok-only" })
      expect(validGrok).toEqual({ name: "grok-only", valid: true, diagnostics: [] })

      const clashValidation = yield* workflows.validate(session.id, { type: "saved", name: "clash" })
      expect(clashValidation.valid).toBe(false)
      expect(clashValidation.diagnostics[0]).toContain("Ambiguous saved workflow")
    }).pipe(
      Effect.provide(
        AppNodeBuilder.build(
          LayerNode.group([SessionV2.node, WorkflowControl.node]),
          [
            [SessionExecution.node, SessionExecution.noopLayer],
            [Global.node, Global.layerWith({ home })],
            [
              ModelsDev.node,
              Layer.succeed(ModelsDev.Service, { get: () => Effect.succeed({}), refresh: () => Effect.void }),
            ],
          ],
        ).pipe(
          Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ APEXO_RUNTIME_PROFILE: "grok-build" }))),
        ),
      ),
    )
  }),
)
