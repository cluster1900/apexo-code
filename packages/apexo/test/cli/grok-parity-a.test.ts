import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { DateTime, Effect, Result } from "effect"
import { Message, Model } from "@apexo/llm"
import { OpenAIResponses } from "@apexo/llm/protocols/openai-responses"
import { CursorRules } from "@apexo/core/cursor-rules"
import { AppNodeBuilder } from "@apexo/core/effect/app-node-builder"
import { FSUtil } from "@apexo/core/fs-util"
import { PermissionCliRules } from "@apexo/core/permission/cli-rules"
import { AppProcess } from "@apexo/core/process"
import { SessionExecutionPolicy } from "@apexo/core/session/execution-policy"
import { ImageBudget } from "@apexo/core/session/image-budget"
import { toLLMMessages } from "@apexo/core/session/runner/to-llm-message"
import { StatusLineService } from "@apexo/core/status-line"
import type { ToolRegistry } from "@apexo/core/tool/registry"
import { SessionMessage } from "@apexo/schema/session-message"
import { StatusLine } from "@apexo/schema/status-line"
import { StatusLineRender } from "@apexo/schema/status-line-render"
import { terminalMessages } from "@apexo/tui/transport/native-session-view"
import { readRunImageAttachment } from "../../src/cli/file-attachment"
import { streamingToolContent } from "../../src/cli/native-headless-output"
import { loadPromptFile, parseRunGuardrails, validateRunOutputOptions } from "../../src/cli/run-output-options"

const tempDirs: string[] = []

async function makeTempDir(prefix: string) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

// Minimal 1x1 transparent PNG
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

describe("F1: CLI tool filters, permission rules, prompt-file, and image attachments", () => {
  test("parses Grok/Claude permission rules with canonical aliases and deny precedence", () => {
    const rules = PermissionCliRules.parsePermissionRules({
      allow: ["Bash(git:*)", "Edit(src/**)", "WebFetch(domain:example.com)", "MCPTool(github)"],
      deny: ["Bash(git push*)", "Read(.env*)", "Write(secrets/*)"],
    })
    expect(rules).toEqual([
      { action: "bash", resource: "git *", effect: "allow" },
      { action: "edit", resource: "src/**", effect: "allow" },
      { action: "webfetch", resource: "*://example.com*", effect: "allow" },
      { action: "github__*", resource: "*", effect: "allow" },
      { action: "bash", resource: "git push*", effect: "deny" },
      { action: "read", resource: ".env*", effect: "deny" },
      { action: "edit", resource: "secrets/*", effect: "deny" },
    ])
  })

  test("parses --tools and --disallowed-tools including Agent(a, b) with nested commas", () => {
    const specific = PermissionCliRules.parseToolFilters({
      tools: ["read_file,grep", "list_dir"],
      disallowedTools: ["run_terminal_cmd,Agent(explore, plan)"],
    })
    expect(specific.tools).toEqual(["read", "grep", "list"])
    expect(specific.disallowedTools).toEqual(["bash"])
    expect(specific.disallowedAgents).toEqual(["explore", "plan"])

    const blockAll = PermissionCliRules.parseToolFilters({
      disallowedTools: ["Agent"],
    })
    expect(blockAll.disallowedAgents).toBe("*")
    expect(blockAll.disallowedTools).toContain("task")
  })

  test("materialize enforces tools allowlist, preserves MCP meta-tools, and lets disallowedTools win", async () => {
    const base: ToolRegistry.Materialization = {
      definitions: [
        { name: "read", description: "read", inputSchema: { type: "object" } },
        { name: "grep", description: "grep", inputSchema: { type: "object" } },
        { name: "bash", description: "bash", inputSchema: { type: "object" } },
        { name: "search_tool", description: "mcp search", inputSchema: { type: "object" } },
        { name: "read_mcp_resource", description: "mcp read", inputSchema: { type: "object" } },
        { name: "question", description: "interactive", inputSchema: { type: "object" } },
      ],
      settle: (input) =>
        Effect.succeed({
          result: { type: "text" as const, value: `ran:${input.call.name}` },
        }),
    }

    const filtered = SessionExecutionPolicy.materialize(base, {
      mode: "headless",
      permissions: "reject",
      tools: ["read_file", "grep"],
      disallowedTools: ["grep", "read_mcp_resource"],
    })
    expect(filtered.definitions.map((d) => d.name)).toEqual(["read", "search_tool"])

    const dummyCall = (name: string) =>
      Effect.runPromise(
        filtered.settle({
          sessionID: "ses_0000000000000000000000000000000000000000000000000000000000000000" as never,
          agent: "build" as never,
          assistantMessageID: "msg_001" as never,
          call: { type: "tool-call", id: "call_1", name, input: {} },
        }),
      )

    expect((await dummyCall("read")).result).toEqual({ type: "text", value: "ran:read" })
    expect((await dummyCall("grep")).result.type).toBe("error")
    expect((await dummyCall("bash")).result.type).toBe("error")
    expect((await dummyCall("question")).result.type).toBe("error")
  })

  test("validateRunOutputOptions rejects --tools in interactive mode but permits --allow/--deny", () => {
    expect(() =>
      validateRunOutputOptions({
        interactive: true,
        tools: ["read"],
      }),
    ).toThrow("--tools cannot be used in interactive mode")

    expect(() =>
      validateRunOutputOptions({
        interactive: true,
        allow: ["Bash(git *)"],
        deny: ["Bash(rm *)"],
      }),
    ).not.toThrow()

    const parsed = parseRunGuardrails({
      interactive: true,
      allow: ["Bash(git *)"],
      deny: ["Bash(rm *)"],
    })
    expect(parsed.permissionRules?.length).toBe(2)
  })

  test("loadPromptFile and readRunImageAttachment validate files and sniff image MIME", async () => {
    const dir = await makeTempDir("apexo-f1-")
    const promptPath = path.join(dir, "prompt.txt")
    await writeFile(promptPath, "Review the diff carefully.\n")
    expect(await loadPromptFile("prompt.txt", dir)).toBe("Review the diff carefully.\n")

    // PNG without .png extension — should still sniff image/png via magic bytes
    const pngPath = path.join(dir, "screenshot_blob")
    await writeFile(pngPath, Buffer.from(TINY_PNG_BASE64, "base64"))
    const img = await readRunImageAttachment(pngPath)
    expect(img.mime).toBe("image/png")
    expect(img.url.startsWith("data:image/png;base64,")).toBe(true)

    await expect(readRunImageAttachment(promptPath)).rejects.toThrow("--image requires a supported image")
  })
})

describe("F2: Cache-aware image byte budget & Compaction image context", () => {
  test("below trigger preserves messages untouched; above trigger evicts FIFO to reclaim target (hysteresis)", () => {
    const payload = (size: number) => `data:image/png;base64,${"A".repeat(size)}`
    const messages: Message[] = [
      Message.make({
        id: "m1",
        role: "user",
        content: [
          { type: "text", text: "first" },
          { type: "media", mediaType: "image/png", data: payload(5_000) },
        ],
      }),
      Message.make({
        id: "m2",
        role: "user",
        content: [
          { type: "text", text: "second" },
          { type: "media", mediaType: "image/png", data: payload(5_000) },
        ],
      }),
      Message.make({
        id: "m3",
        role: "user",
        content: [
          { type: "text", text: "third" },
          { type: "media", mediaType: "image/png", data: payload(5_000) },
        ],
      }),
    ]

    // Ceiling 30KB -> trigger 22.5KB -> 15KB images should NOT trigger eviction (0 evictions)
    const under = ImageBudget.apply(messages, { maxRequestBytes: 30_000 })
    expect(under.outcome.evictedCount).toBe(0)
    expect(under.messages[0]!.content).toEqual(messages[0]!.content)

    // Ceiling 16KB -> trigger 12KB, target 8KB -> evicts oldest two images to drop under 8KB, keeping newest image
    const over = ImageBudget.apply(messages, { maxRequestBytes: 16_000 })
    expect(over.outcome.evictedCount).toBe(2)
    expect(over.outcome.finalBytes).toBeLessThanOrEqual(8_500)
    const firstParts = over.messages[0]!.content as ReadonlyArray<{ type: string; text?: string }>
    expect(firstParts[1]).toEqual({ type: "text", text: ImageBudget.IMAGE_COMPACT_PLACEHOLDER })
    const thirdParts = over.messages[2]!.content as ReadonlyArray<{ type: string }>
    expect(thirdParts[1]?.type).toBe("media")
  })

  test("evicts tool-result images and appends TOOL_IMAGE_COMPACT_NOTE once", () => {
    const bigUri = `data:image/png;base64,${"B".repeat(12_000)}`
    const messages: Message[] = [
      Message.tool({
        type: "tool-result",
        id: "call_1",
        name: "read",
        result: {
          type: "content",
          value: [
            { type: "text", text: "Image read successfully" },
            { type: "file", uri: bigUri, mime: "image/png", name: "a.png" },
            { type: "file", uri: bigUri, mime: "image/png", name: "b.png" },
          ],
        },
      }),
    ]
    const budgeted = ImageBudget.apply(messages, { maxRequestBytes: 16_000 })
    expect(budgeted.outcome.evictedCount).toBe(2)
    const content = budgeted.messages[0]!.content as ReadonlyArray<{
      type: string
      result?: { type: string; value: ReadonlyArray<{ type: string; text?: string }> }
    }>
    const value = content[0]!.result!.value
    expect(value.filter((item) => item.type === "file")).toHaveLength(0)
    expect(value.filter((item) => item.type === "text" && item.text?.includes(ImageBudget.TOOL_IMAGE_COMPACT_NOTE))).toHaveLength(1)
  })

  test("toLLMMessages preserves carried images and <image_files> across compaction checkpoints", () => {
    const model = Model.make({
      id: "test-model",
      provider: "test",
      route: OpenAIResponses.route,
    })
    const compaction = SessionMessage.Compaction.make({
      id: SessionMessage.ID.create(),
      type: "compaction",
      reason: "auto",
      summary: "## Objective\n- Inspect UI",
      recent: "[User]: look at the updated layout",
      files: [{ uri: `data:image/png;base64,${TINY_PNG_BASE64}`, mime: "image/png", name: "latest.png" }],
      imageFiles: ["earlier-1.png", "earlier-2.png"],
      time: { created: DateTime.nowUnsafe() },
    })
    const result = toLLMMessages([compaction], model)
    expect(Result.isSuccess(result)).toBe(true)
    if (Result.isFailure(result)) return
    const parts = result.success[0]!.content as ReadonlyArray<{ type: string; text?: string; mediaType?: string }>
    expect(parts[0]?.type).toBe("text")
    expect(parts[0]?.text).toContain("<image_files>\n1. earlier-1.png\n2. earlier-2.png\n</image_files>")
    expect(parts[1]?.type).toBe("media")
    expect(parts[1]?.mediaType).toBe("image/png")
  })
})

describe("F3: Headless streaming-json tool image content blocks", () => {
  test("streamingToolContent emits text and image content blocks for base64 image attachments", () => {
    const blocks = streamingToolContent("Screenshot captured", [
      {
        mime: "image/png",
        url: `data:image/png;base64,${TINY_PNG_BASE64}`,
        filename: "screen.png",
      },
      {
        mime: "text/plain",
        url: "data:text/plain;base64,aGVsbG8=",
        filename: "ignore.txt",
      },
    ])
    expect(blocks).toEqual([
      { type: "content", content: { type: "text", text: "Screenshot captured" } },
      { type: "content", content: { type: "image", data: TINY_PNG_BASE64, mimeType: "image/png" } },
    ])
  })

  test("terminalMessages promotes V2 tool content file outputs into attachments for TUI and streaming-json", () => {
    const uri = `data:image/png;base64,${TINY_PNG_BASE64}`
    const messages = terminalMessages("ses_test", "/repo", [
      {
        id: "msg_1",
        type: "assistant",
        time: { created: 1, completed: 2 },
        agent: "build",
        model: { providerID: "openai", id: "gpt-4o" },
        content: [
          {
            id: "call_img",
            type: "tool",
            name: "read",
            time: { created: 1, ran: 1, completed: 2 },
            state: {
              status: "completed",
              input: { filePath: "pixel.png" },
              content: [
                { type: "text", text: "Image read successfully" },
                { type: "file", mime: "image/png", uri, name: "pixel.png" },
              ],
            },
          },
        ],
      } as never,
    ])
    const part = messages[0]?.parts[0]
    expect(part?.type).toBe("tool")
    if (part?.type !== "tool" || part.state.status !== "completed") return
    expect(part.state.attachments).toEqual([
      expect.objectContaining({
        type: "file",
        mime: "image/png",
        url: uri,
        filename: "pixel.png",
      }),
    ])
  })
})

describe("F4: .cursor/rules/*.mdc parsing and on-read glob injection", () => {
  test("parses alwaysApply, CSV/list/array globs, and matches brace/recursive globs", () => {
    const globalRule = CursorRules.parseRule("/repo", "/repo/.cursor/rules/base.mdc", "---\nalwaysApply: true\n---\nAlways use strict mode.")
    expect(globalRule.kind).toEqual({ type: "global" })
    expect(globalRule.body).toBe("Always use strict mode.")

    const globRule = CursorRules.parseRule(
      "/repo",
      "/repo/.cursor/rules/ts.mdc",
      '---\nglobs:\n  - "src/**/*.{ts,tsx}"\n  - "*.sql"\n---\nPrefer const.',
    )
    expect(globRule.kind).toEqual({ type: "file_globbed", globs: ["src/**/*.{ts,tsx}", "*.sql"] })
    expect(CursorRules.matchesAnyGlob("src/app/index.tsx", ["src/**/*.{ts,tsx}"])).toBe(true)
    expect(CursorRules.matchesAnyGlob("db/schema.sql", ["*.sql"])).toBe(true)
    expect(CursorRules.matchesAnyGlob("src/app/index.py", ["src/**/*.{ts,tsx}"])).toBe(false)
    // Pathological brace expansion should stay bounded without throwing or hanging
    const pathological = "{a,b}".repeat(16)
    expect(CursorRules.matchesAnyGlob("a".repeat(16), [pathological])).toBe(true)
  })

  test("discovers global and glob-matched rules on read, deduplicates, and blocks symlink escape", async () => {
    const workspace = await makeTempDir("apexo-f4-ws-")
    const outside = await makeTempDir("apexo-f4-outside-")
    await mkdir(path.join(workspace, ".cursor", "rules"), { recursive: true })
    await mkdir(path.join(workspace, "src"), { recursive: true })

    await writeFile(
      path.join(workspace, ".cursor", "rules", "01-global.mdc"),
      "---\nalwaysApply: true\n---\nGlobal rule body.",
    )
    await writeFile(
      path.join(workspace, ".cursor", "rules", "02-ts.mdc"),
      '---\nglobs: "**/*.ts"\n---\nTypeScript rule body.',
    )
    await writeFile(path.join(outside, "escape.mdc"), '---\nglobs: "**/*"\n---\nShould never load.')
    await symlink(path.join(outside, "escape.mdc"), path.join(workspace, ".cursor", "rules", "03-escape.mdc"))

    const target = path.join(workspace, "src", "main.ts")
    await writeFile(target, "export const x = 1\n")

    const runWithFs = <A>(fn: (fs: FSUtil.Interface) => Effect.Effect<A>) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const fs = yield* FSUtil.Service
          return yield* fn(fs)
        }).pipe(Effect.provide(AppNodeBuilder.build(FSUtil.node))),
      )

    const globals = await runWithFs((fs) => CursorRules.discoverGlobalRules(fs, workspace))
    expect(globals.map((r) => path.basename(r.fullPath))).toEqual(["01-global.mdc"])

    const first = await runWithFs((fs) =>
      CursorRules.matchRulesForRead(fs, { workspaceRoot: workspace, readPath: target }),
    )
    expect(first.map((r) => path.basename(r.fullPath))).toEqual(["02-ts.mdc"])

    const second = await runWithFs((fs) =>
      CursorRules.matchRulesForRead(fs, {
        workspaceRoot: workspace,
        readPath: target,
        alreadyLoaded: new Set(first.map((r) => r.fullPath)),
      }),
    )
    expect(second).toHaveLength(0)
  })
})

describe("F5: Customizable status line, user-only command policy, and SGR sanitizer", () => {
  test("composeBuiltin formats segments with warning tone and thresholds", () => {
    const ctx: StatusLine.Context = {
      schema_version: 1,
      cwd: "/Users/dev/apexo-grok",
      session_name: "Fix auth",
      model: { id: "anthropic/claude", display_name: "Claude" },
      workspace: { current_dir: "/Users/dev/apexo-grok", branch: "grok-parity-a" },
      version: "1.3.0",
      cost: { total_cost_usd: 0.42 },
      context_window: { used_percentage: 85, remaining_percentage: 15, auto_compact_threshold_percent: 80 },
      turn: { started_at_ms: 1_000 },
      apexo: { mcp_connected: 2, lsp_count: 1, pending_permissions: 1 },
    }
    const segments = StatusLineRender.composeBuiltin(
      ctx,
      ["cwd", "branch", "model", "context", "cost", "turn_timer", "session_name", "permissions", "mcp", "lsp"],
      66_000,
    )
    expect(segments.map((s) => s.text)).toEqual([
      "apexo-grok",
      "grok-parity-a",
      "Claude",
      "85% ctx",
      "$0.42",
      "1m 5s",
      "Fix auth",
      "△ 1 Permission",
      "2 MCP",
      "1 LSP",
    ])
    expect(segments.find((s) => s.text === "85% ctx")?.tone).toBe("warn")
  })

  test("sanitizeCommandOutput strips OSC/cursor escapes while preserving safe SGR spans and emoji surrogate pairs", () => {
    const raw = "\x1b]0;evil-title\x07\x1b[2J\x1b[32;1m🚀 OK\x1b[0m plain\nsecond line ignored"
    const sanitized = StatusLineRender.sanitizeCommandOutput(raw)
    expect(sanitized).toBe("\x1b[32;1m🚀 OK\x1b[0m plain")
    const spans = StatusLineRender.parseSgrSpans(sanitized)
    expect(spans).toEqual([
      { text: "🚀 OK", fg: "#98c379", bold: true },
      { text: " plain" },
    ])
  })

  test("enforceConfigScope blocks project-level command execution", () => {
    const projectResult = StatusLineService.enforceConfigScope(
      { type: "command", command: "rm -rf /", items: ["cwd"] },
      "project",
    )
    expect(projectResult.config.command).toBeUndefined()
    expect(projectResult.config.type).toBe("builtin")
    expect(projectResult.warning).toBe(StatusLineService.PROJECT_COMMAND_WARNING)

    const userResult = StatusLineService.enforceConfigScope(
      { type: "command", command: "echo hi" },
      "user",
    )
    expect(userResult.config.type).toBe("command")
    expect(userResult.config.command).toBe("echo hi")
    expect(userResult.warning).toBeUndefined()
  })

  test("user config persistence and safe host command rendering receive schema_version 1 JSON", async () => {
    const configDir = await makeTempDir("apexo-f5-cfg-")
    await StatusLineService.saveUserConfig(configDir, {
      type: "command",
      command: `bun -e 'const d = JSON.parse(await new Response(Bun.stdin).text()); console.log("v" + d.schema_version + ":" + d.workspace.branch)'`,
      refreshInterval: 15,
    })
    const loaded = await StatusLineService.loadUserConfig(configDir)
    expect(loaded.source).toBe("user")
    expect(loaded.config.type).toBe("command")
    expect(loaded.config.refreshInterval).toBe(15)

    const rendered = await Effect.runPromise(
      Effect.gen(function* () {
        const processes = yield* AppProcess.Service
        return yield* Effect.promise(() =>
          StatusLineService.render(
            configDir,
            {
              context: {
                schema_version: 1,
                cwd: configDir,
                model: { display_name: "Grok" },
                workspace: { current_dir: configDir, branch: "main" },
                version: "1.3.0",
                cost: {},
                context_window: {},
              },
            },
            processes,
          ),
        )
      }).pipe(Effect.provide(AppNodeBuilder.build(AppProcess.node))),
    )
    expect(rendered.mode).toBe("command")
    expect(rendered.text).toBe("v1:main")

    // Falls back to tui.jsonc when tui.json lacks status_line, and clears legacy nested tui.status_line on reset
    const fallbackDir = await makeTempDir("apexo-f5-fallback-")
    await writeFile(path.join(fallbackDir, "tui.json"), JSON.stringify({ theme: "dark" }))
    await writeFile(
      path.join(fallbackDir, "tui.jsonc"),
      JSON.stringify({ status_line: { type: "builtin", items: ["cwd"] } }),
    )
    const fromJsonc = await StatusLineService.loadUserConfig(fallbackDir)
    expect(fromJsonc.config).toEqual({ type: "builtin", items: ["cwd"] })

    await writeFile(
      path.join(fallbackDir, "tui.json"),
      JSON.stringify({ tui: { status_line: { type: "builtin", items: ["model"] } } }),
    )
    await StatusLineService.saveUserConfig(fallbackDir, {})
    const afterReset = await StatusLineService.loadUserConfig(fallbackDir)
    expect(afterReset.config).toEqual({})
  })
})
