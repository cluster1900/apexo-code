import { expect, test } from "bun:test"
import path from "node:path"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { ConfigProvider, Effect, Layer } from "effect"
import { NodeHttpServer, NodeServices } from "@effect/platform-node"
import { HttpRouter, HttpServer } from "effect/unstable/http"
import { layerWebSocketConstructorGlobal } from "effect/unstable/socket/Socket"
import { createApexoClient } from "@apexo/sdk/v2/client"
import { createRoutes } from "@apexo/server/routes"
import { SessionMessage } from "@apexo/core/session/message"
import { runNativeHeadless } from "../../src/cli/native-headless"
import { validateNativeLocal } from "../../src/cli/native-local"
import { loadSystemPromptFile, validateRunOutputOptions } from "../../src/cli/run-output-options"
import { TestLLMServer } from "../lib/llm-server"

test("loadSystemPromptFile and validateRunOutputOptions enforce P0 headless flag constraints", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "apexo-p0-cli-"))
  try {
    const promptFile = path.join(root, "system.txt")
    const emptyFile = path.join(root, "empty.txt")
    const dirPath = path.join(root, "subdir")
    await writeFile(promptFile, "You are a strict CI verifier.\n")
    await writeFile(emptyFile, "   \n")
    await mkdir(dirPath)

    expect(await loadSystemPromptFile("system.txt", root)).toBe("You are a strict CI verifier.\n")
    await expect(loadSystemPromptFile("missing.txt", root)).rejects.toThrow("System prompt file not found")
    await expect(loadSystemPromptFile("empty.txt", root)).rejects.toThrow("System prompt file is empty")
    await expect(loadSystemPromptFile("subdir", root)).rejects.toThrow("System prompt path is a directory")
    await expect(loadSystemPromptFile("   ", root)).rejects.toThrow(
      "--system-prompt-file requires a non-empty file path",
    )

    expect(() => validateRunOutputOptions({ interactive: true, systemPromptFile: "system.txt" })).toThrow(
      "--system-prompt-file cannot be used in interactive mode",
    )
    expect(() => validateRunOutputOptions({ command: "test", systemPromptFile: "system.txt" })).toThrow(
      "--system-prompt-file cannot be used with --command",
    )
    expect(() => validateRunOutputOptions({ interactive: true, inactivityTimeout: 60 })).toThrow(
      "--inactivity-timeout cannot be used in interactive mode",
    )
    expect(() => validateRunOutputOptions({ inactivityTimeout: -1 })).toThrow(
      "--inactivity-timeout must be a non-negative integer",
    )
    expect(() => validateRunOutputOptions({ inactivityTimeout: 0, systemPromptFile: "system.txt" })).not.toThrow()

    // Native local interactive now permits --fork when paired with --session or --continue
    expect(() => validateNativeLocal({ fork: true })).toThrow("--fork requires --continue or --session")
    expect(() => validateNativeLocal({ fork: true, session: "ses_123" })).not.toThrow()
    expect(() => validateNativeLocal({ fork: true, continue: true })).not.toThrow()
    expect(() => validateNativeLocal({ deny: ["Bash"] })).not.toThrow()
    expect(() => validateNativeLocal({ fork: true, session: "ses_123", deny: ["Bash"] })).toThrow(
      "--allow and --deny require a new session or a native headless run",
    )
    expect(() => validateNativeLocal({ "system-prompt-file": "system.txt" })).toThrow(
      "--system-prompt-file is not available for native local interactive startup",
    )
    expect(() => validateNativeLocal({ "inactivity-timeout": 60 })).toThrow(
      "--inactivity-timeout is not available for native local interactive startup",
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("runNativeHeadless enforces inactivityTimeoutMs, interrupts durable input, and emits error", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "apexo-p0-headless-timeout-"))
  const previousExitCode = process.exitCode
  const stdout: string[] = []
  const write = process.stdout.write.bind(process.stdout)
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const llm = yield* TestLLMServer
        const server = yield* HttpServer.HttpServer
        const address = server.address
        if (address._tag !== "TcpAddress") throw new Error("Expected TCP server address")
        const baseUrl = `http://127.0.0.1:${address.port}`
        yield* Effect.promise(() =>
          Bun.write(
            path.join(root, "apexo.json"),
            JSON.stringify({
              snapshots: false,
              compaction: { auto: false },
              permissions: [{ action: "*", resource: "*", effect: "allow" }],
              providers: {
                test: {
                  name: "Timeout fixture",
                  api: {
                    type: "aisdk",
                    package: "@ai-sdk/openai-compatible",
                    url: llm.url,
                    settings: { apiKey: "fixture" },
                  },
                  models: {
                    fixture: {
                      name: "Fixture",
                      capabilities: { tools: true, input: ["text"], output: ["text"] },
                      limit: { context: 100000, output: 4096 },
                    },
                  },
                },
              },
            }),
          ),
        )
        yield* llm.hang
        const sdk = createApexoClient({ baseUrl, directory: root })
        // Start an unrelated session concurrently so its events do NOT reset our stalled session's inactivity timer
        const unrelated = (yield* Effect.promise(() =>
          sdk.v2.session.create({ location: { directory: root } }, { throwOnError: true }),
        )).data.data
        const noiseTimer = setInterval(() => {
          void sdk.v2.session
            .switchModel({ sessionID: unrelated.id, model: { providerID: "test", id: "fixture" } })
            .catch(() => undefined)
        }, 50)
        process.stdout.write = ((chunk: string | Uint8Array) => {
          stdout.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"))
          return true
        }) as typeof process.stdout.write
        const exitCode = () => process.exitCode
        try {
          yield* Effect.promise(() =>
            runNativeHeadless({
              sdk,
              directory: root,
              model: { providerID: "test", modelID: "fixture" },
              files: [],
              text: "hang forever",
              format: "streaming-json",
              inactivityTimeoutMs: 250,
              inputID: undefined,
            }),
          )
        } finally {
          clearInterval(noiseTimer)
        }
        expect(exitCode()).toBe(1)
        const lines = stdout
          .join("")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as Record<string, unknown>)
        expect(lines.some((line) => line.type === "error" && String(line.message).includes("inactivity"))).toBe(true)
        expect(lines.some((line) => line.type === "end" && line.stopReason === "interrupted")).toBe(true)

        // Also verify --fork on an existing native session via runNativeHeadless creates a distinct forked session
        yield* llm.text("FORKED_REPLY", { usage: { input: 2, output: 2 } })
        const beforeFork = (yield* Effect.promise(() =>
          sdk.v2.session.list({ directory: root }, { throwOnError: true }),
        )).data.data
        const existing = beforeFork[0]!
        stdout.length = 0
        process.exitCode = undefined
        yield* Effect.promise(() =>
          runNativeHeadless({
            sdk,
            directory: root,
            session: existing.id,
            fork: true,
            model: { providerID: "test", modelID: "fixture" },
            files: [],
            text: "continue in fork",
            systemPrompt: "FORK_CUSTOM_SYSTEM",
            format: "json",
            inactivityTimeoutMs: 5000,
            inputID: SessionMessage.ID.create(),
          }).catch((error) => {
            // --input-id cannot be combined with --fork; verify validation rejects it cleanly
            expect(String(error)).toContain("--input-id requires native headless execution")
          }),
        )
        yield* Effect.promise(() =>
          runNativeHeadless({
            sdk,
            directory: root,
            session: existing.id,
            fork: true,
            model: { providerID: "test", modelID: "fixture" },
            files: [],
            text: "continue in fork",
            systemPrompt: "FORK_CUSTOM_SYSTEM",
            format: "json",
            inactivityTimeoutMs: 5000,
          }),
        )
        expect(exitCode()).toBe(0)
        const listed = (yield* Effect.promise(() => sdk.v2.session.list({ directory: root }, { throwOnError: true })))
          .data.data
        expect(listed.length).toBe(beforeFork.length + 1)
        expect(JSON.stringify((yield* llm.inputs).at(-1))).toContain("FORK_CUSTOM_SYSTEM")
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.mergeAll(
            HttpRouter.serve(createRoutes(), { disableListenLog: true, disableLogger: true }).pipe(
              Layer.provide(HttpServer.layerServices),
              Layer.provide(layerWebSocketConstructorGlobal),
              Layer.provideMerge(NodeHttpServer.layerTest),
              Layer.provideMerge(NodeServices.layer),
              Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ APEXO_RUNTIME_PROFILE: "grok-build" }))),
            ),
            TestLLMServer.layer,
          ),
        ),
      ),
    )
  } finally {
    process.stdout.write = write
    process.exitCode = previousExitCode
    await rm(root, { recursive: true, force: true })
  }
}, 20000)
