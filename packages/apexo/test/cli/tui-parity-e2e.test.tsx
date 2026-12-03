/** @jsxImportSource @opentui/solid */
import fs from "node:fs/promises"
import path from "node:path"
import { createServer } from "node:http"
import { expect } from "bun:test"
import { createSignal } from "solid-js"
import { testRender, useRenderer } from "@opentui/solid"
import { createDefaultOpenTuiKeymap } from "@opentui/keymap/opentui"
import { ApexoKeymapProvider } from "@apexo/tui/keymap"
import { TuiStatusLine } from "@apexo/tui/component/status-line"
import { WorkflowBrowser, workflowActions } from "@apexo/tui/component/workflow-browser"
import { StatusLine } from "@apexo/schema/status-line"
import { createApexoClient } from "@apexo/sdk/v2/client"
import { createRoutes } from "@apexo/server/routes"
import { ConfigProvider, Effect, Layer } from "effect"
import { NodeHttpServer, NodeServices } from "@effect/platform-node"
import { HttpRouter, HttpServer } from "effect/unstable/http"
import { layerWebSocketConstructorGlobal } from "effect/unstable/socket/Socket"
import { AppNodeBuilder } from "@apexo/core/effect/app-node-builder"
import { LayerNode } from "@apexo/core/effect/layer-node"
import { CrossSpawnSpawner } from "@apexo/core/cross-spawn-spawner"
import { Global } from "@apexo/core/global"
import { ModelsDev } from "@apexo/core/models-dev"
import { SessionExecution } from "@apexo/core/session/execution"
import { tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(AppNodeBuilder.build(CrossSpawnSpawner.node))

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForFrame(
  app: { renderOnce(): Promise<void>; captureCharFrame(): string },
  predicate: (frame: string) => boolean,
  timeoutMs = 5_000,
) {
  const deadline = Date.now() + timeoutMs
  let frame = ""
  while (Date.now() < deadline) {
    await app.renderOnce()
    frame = app.captureCharFrame()
    if (predicate(frame)) return frame
    await sleep(50)
  }
  return frame
}

it.live(
  "TUI E2E: TuiStatusLine (builtin + command + error fallback) and WorkflowBrowser (.js/.rhai/conflict) against live native server",
  () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      const project = yield* tmpdirScoped()
      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(home, ".config", "apexo"), { recursive: true })
        await fs.mkdir(path.join(project, ".apexo", "workflows"), { recursive: true })
        await fs.writeFile(path.join(project, ".apexo", "workflows", "audit.js"), 'return { ok: true };\n')
        await fs.writeFile(path.join(project, ".apexo", "workflows", "legacy.rhai"), 'complete("ok");\n')
        await fs.writeFile(path.join(project, ".apexo", "workflows", "clash.js"), 'return 1;\n')
        await fs.writeFile(path.join(project, ".apexo", "workflows", "clash.rhai"), 'complete(1);\n')
      })

      const serverLayer = HttpRouter.serve(createRoutes(), { disableListenLog: true, disableLogger: true }).pipe(
        Layer.provide(HttpServer.layerServices),
        Layer.provide(layerWebSocketConstructorGlobal),
        Layer.provideMerge(NodeHttpServer.layer(createServer, { host: "127.0.0.1", port: 0 })),
        Layer.provideMerge(NodeServices.layer),
        Layer.provide(
          AppNodeBuilder.build(LayerNode.group([]), [
            [SessionExecution.node, SessionExecution.noopLayer],
            [Global.node, Global.layerWith({ home })],
            [
              ModelsDev.node,
              Layer.succeed(ModelsDev.Service, { get: () => Effect.succeed({}), refresh: () => Effect.void }),
            ],
          ]).pipe(
            Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ APEXO_RUNTIME_PROFILE: "grok-build" }))),
          ),
        ),
      )

      return yield* Effect.gen(function* () {
        const server = yield* HttpServer.HttpServer
        if (server.address._tag !== "TcpAddress") throw new Error("Expected TCP server address")
        const baseUrl = `http://127.0.0.1:${server.address.port}`
        const client = createApexoClient({ baseUrl, directory: project })

        yield* Effect.promise(async () => {
          const [cfg, setCfg] = createSignal<StatusLine.Config>({
            type: "builtin",
            items: ["cwd", "branch", "model", "context", "cost"],
          })
          const ctxValue: StatusLine.Context = {
            schema_version: StatusLine.SCHEMA_VERSION,
            cwd: project,
            model: { id: "xai/grok-4", display_name: "Grok 4" },
            workspace: { current_dir: project, branch: "p0-upstream-parity" },
            version: "1.0.0",
            cost: { total_cost_usd: 0.42 },
            context_window: { used_percentage: 85, remaining_percentage: 15 },
          }
          const statusApp = await testRender(
            () => (
              <TuiStatusLine
                config={cfg}
                context={() => ctxValue}
                theme={() => ({ text: "white", muted: "gray", warning: "yellow", error: "red", success: "green" })}
                renderCommand={async (context, signal) =>
                  (await client.v2.statusLine.render({ statusLineRenderRequest: { context } }, { signal })).data
                }
              />
            ),
            { width: 120, height: 6 },
          )
          try {
            await statusApp.renderOnce()
            const builtinFrame = statusApp.captureCharFrame()
            expect(builtinFrame).toContain("p0-upstream-parity")
            expect(builtinFrame).toContain("Grok 4")
            expect(builtinFrame).toContain("85% ctx")
            expect(builtinFrame).toContain("$0.42")

            const saved = await client.v2.statusLine.updateConfig(
              {
                statusLineConfig: {
                  type: "command",
                  command: "printf '\\033[32m🚀 LIVE_TUI_CMD\\033[0m\\033]0;evil-osc\\007'",
                  refreshInterval: 0,
                },
              },
              { throwOnError: true },
            )
            expect(saved.data.source).toBe("user")
            setCfg(saved.data.config)
            const cmdFrame = await waitForFrame(statusApp, (frame) => frame.includes("🚀 LIVE_TUI_CMD"))
            expect(cmdFrame).toContain("🚀 LIVE_TUI_CMD")
            expect(cmdFrame).not.toContain("evil-osc")

            const failed = await client.v2.statusLine.updateConfig(
              { statusLineConfig: { type: "command", command: "exit 7", refreshInterval: 0 } },
              { throwOnError: true },
            )
            setCfg(failed.data.config)
            const errFrame = await waitForFrame(statusApp, (frame) => frame.includes("exited with code 7"))
            expect(errFrame).not.toContain("LIVE_TUI_CMD")
            expect(errFrame).toContain("exited with code 7")
          } finally {
            statusApp.renderer.destroy()
          }

          const created = await client.v2.session.create(
            { location: { directory: project } },
            { throwOnError: true },
          )
          const actions = workflowActions(client, async () => created.data.data.id, () => undefined)
          function BrowserHarness() {
            const keymap = createDefaultOpenTuiKeymap(useRenderer())
            return (
              <ApexoKeymapProvider keymap={keymap}>
                <WorkflowBrowser
                  command="/workflow validate audit"
                  actions={actions}
                  onClose={() => {}}
                  height={20}
                  theme={() => ({ text: "white", muted: "gray", error: "red", highlight: "cyan" })}
                />
              </ApexoKeymapProvider>
            )
          }
          const wfApp = await testRender(() => <BrowserHarness />, { width: 120, height: 26 })
          try {
            const wfFrame = await waitForFrame(
              wfApp,
              (frame) =>
                frame.includes("Source: saved:audit [js] · Tab selects source") && frame.includes("Source is valid."),
            )
            expect(wfFrame).toContain("Source: saved:audit [js] · Tab selects source")
            expect(wfFrame).toContain("Source is valid.")
          } finally {
            wfApp.renderer.destroy()
          }
        })
      }).pipe(Effect.provide(serverLayer))
    }),
)
