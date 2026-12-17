// CLI entry point for `apexo run` and `apexo --mini`.
//
// Handles three modes on the V2 native protocol:
//   1. Non-interactive (default): sends a single prompt, streams events to
//      stdout, and exits when the session settles.
//   2. Interactive local (`apexo --mini`): boots the split-footer direct mode
//      against an in-process V2 server.
//   3. Interactive or headless attach (`--attach <url>`): connects to a running
//      apexo V2 server.
import type { Argv } from "yargs"
import path from "path"
import { createApexoClient } from "@apexo/sdk/v2/client"
import { truthy } from "@apexo/core/flag/flag"
import { ServerAuth } from "@/server/auth"
import { cmd, type WithDoubleDash } from "./cmd"
import {
  DEFAULT_HEADLESS_INACTIVITY_TIMEOUT_SECONDS,
  loadOutputSchema,
  loadPromptFile,
  loadSystemPromptFile,
  parseRunGuardrails,
  resolveInactivityTimeoutMs,
  validateRunOutputOptions,
} from "../run-output-options"
import { readPipedStdin, resolveInteractiveStdin } from "./run/runtime.stdin"

function parseModelFlag(value: string | undefined) {
  if (!value) return undefined
  const parts = value.split("/")
  if (!parts[0] || !parts.slice(1).join("/")) {
    throw new Error("Model must use provider/model syntax")
  }
  return {
    providerID: parts[0],
    modelID: parts.slice(1).join("/"),
  }
}

function backgroundSubagentsEnabled() {
  if (process.env.APEXO_RUNTIME_PROFILE === "grok-build") return true
  return process.env.APEXO_EXPERIMENTAL_BACKGROUND_SUBAGENTS === undefined
    ? truthy("APEXO_EXPERIMENTAL")
    : truthy("APEXO_EXPERIMENTAL_BACKGROUND_SUBAGENTS")
}

export const RunCommand = cmd({
  command: "run [message..]",
  describe: "run apexo with a message",
  builder: (yargs: Argv) =>
    yargs
      .positional("message", {
        describe: "message to send",
        type: "string",
        array: true,
        default: [],
      })
      .option("command", {
        describe: "the command to run, use message for args",
        type: "string",
      })
      .option("continue", {
        alias: ["c"],
        describe: "continue the last session",
        type: "boolean",
      })
      .option("session-protocol", {
        choices: ["auto", "native"] as const,
        default: "auto" as const,
        describe: "Session API transport",
      })
      .option("session", {
        alias: ["s"],
        describe: "session id or title to continue",
        type: "string",
      })
      .option("input-id", {
        describe: "exact native headless input retry (requires --session)",
        type: "string",
      })
      .option("fork", {
        describe: "fork the session before continuing (requires --continue or --session)",
        type: "boolean",
      })
      .option("model", {
        type: "string",
        alias: ["m"],
        describe: "model to use in the format of provider/model",
      })
      .option("agent", {
        type: "string",
        describe: "agent to use",
      })
      .option("sandbox", {
        type: "string",
        describe: "command sandbox profile for new sessions",
      })
      .option("format", {
        type: "string",
        choices: ["default", "json", "streaming-json"] as const,
        default: "default" as const,
        describe: "format: default (formatted), json (completed events), or streaming-json (streaming event JSONL)",
      })
      .option("output-schema", {
        type: "string",
        describe: "path to a JSON Schema file constraining the final assistant output",
      })
      .option("output-last-message", {
        alias: ["o"],
        type: "string",
        describe: "write the final assistant message to a file",
      })
      .option("system-prompt-file", {
        type: "string",
        describe: "override the agent system prompt with the contents of a file (headless only)",
      })
      .option("prompt-file", {
        type: "string",
        describe: "read the prompt text from a file",
      })
      .option("tools", {
        type: "string",
        array: true,
        nargs: 1,
        describe: "comma-separated allowlist of built-in tools (headless only)",
      })
      .option("disallowed-tools", {
        type: "string",
        array: true,
        nargs: 1,
        describe: "comma-separated denylist of built-in tools or Agent(...) entries (headless only)",
      })
      .option("allow", {
        type: "string",
        array: true,
        nargs: 1,
        describe: "permission allow rule, e.g. Bash(git *) or Edit(src/**) (repeatable)",
      })
      .option("deny", {
        type: "string",
        array: true,
        nargs: 1,
        describe: "permission deny rule, e.g. Bash(rm *) or Read(.env*) (repeatable)",
      })
      .option("image", {
        type: "string",
        array: true,
        nargs: 1,
        describe: "image file(s) to attach to message",
      })
      .option("inactivity-timeout", {
        type: "number",
        describe: `seconds of inactivity before aborting a headless run (default: ${DEFAULT_HEADLESS_INACTIVITY_TIMEOUT_SECONDS}, 0 disables)`,
      })
      .option("ephemeral", {
        type: "boolean",
        default: false,
        describe: "run in a temporary session and delete it on exit without persisting session history",
      })
      .option("attempts", {
        type: "number",
        describe: "run N parallel attempts in isolated git worktrees and compare results",
      })
      .option("max-turns", {
        type: "number",
        describe: "maximum number of agent turns before stopping with exit code 1",
      })
      .option("max-tokens", {
        type: "number",
        describe: "maximum total tokens allowed for the run before stopping with exit code 1",
      })
      .option("max-budget-usd", {
        type: "number",
        describe: "maximum estimated USD spend allowed for the run before stopping with exit code 1",
      })
      .option("fallback-model", {
        type: "string",
        describe:
          "fallback model (provider/model) when the primary model is overloaded or rate-limited before emitting output",
      })
      .option("profile", {
        type: "string",
        choices: ["apexo", "grok-build"] as const,
        describe: "runtime profile for the local server",
        hidden: true,
      })
      .option("file", {
        alias: ["f"],
        type: "string",
        array: true,
        describe: "file(s) to attach to message",
      })
      .option("title", {
        type: "string",
        describe: "title for the session (uses truncated prompt if no value provided)",
      })
      .option("attach", {
        type: "string",
        describe: "attach to a running apexo server (e.g., http://localhost:4096)",
      })
      .option("password", {
        alias: ["p"],
        type: "string",
        describe: "basic auth password (defaults to APEXO_SERVER_PASSWORD)",
      })
      .option("username", {
        alias: ["u"],
        type: "string",
        describe: "basic auth username (defaults to APEXO_SERVER_USERNAME or 'apexo')",
      })
      .option("dir", {
        type: "string",
        describe: "directory to run in, path on remote server if attaching",
      })
      .option("port", {
        type: "number",
        describe: "port for the local server (defaults to random port if no value provided)",
      })
      .option("variant", {
        type: "string",
        describe: "model variant (provider-specific reasoning effort, e.g., high, max, minimal)",
      })
      .option("thinking", {
        type: "boolean",
        describe: "show thinking blocks",
      })
      .option("wait-for-background", {
        type: "boolean",
        default: true,
        describe:
          "wait for background work the prompt started and print the follow-up turns it triggers (use --no-wait-for-background to exit after the first turn)",
      })
      .option("background-wait-timeout", {
        type: "number",
        default: 600,
        describe: "seconds to wait for background work after the latest turn ends before stopping it and exiting 1",
      })
      .option("mini", {
        type: "boolean",
        hidden: true,
        default: false,
      })
      .option("replay", {
        type: "boolean",
        default: true,
        hidden: true,
        describe: "replay interactive session history on resume and after resize (use --no-replay to disable)",
      })
      .option("replay-limit", {
        type: "number",
        hidden: true,
        describe: "cap visible interactive replay to the newest N messages",
      })
      .option("interactive", {
        alias: ["i"],
        type: "boolean",
        describe: "run in direct interactive split-footer mode",
        default: false,
      })
      .option("auto", {
        type: "boolean",
        describe: "auto-approve permissions that are not explicitly denied (dangerous!)",
        default: false,
      })
      .option("yolo", {
        type: "boolean",
        hidden: true,
        default: false,
      })
      .option("dangerously-skip-permissions", {
        type: "boolean",
        hidden: true,
        default: false,
      })
      .option("demo", {
        type: "boolean",
        default: false,
        hidden: true,
        describe: "enable direct interactive demo slash commands; pass one as the message to run it immediately",
      }),
  async handler(rawArgs) {
    const args = rawArgs as unknown as WithDoubleDash<typeof rawArgs>
    if (args.attempts !== undefined) {
      const { runParallelAttempts } = await import("../run-attempts")
      return runParallelAttempts(args)
    }
    if (args.mini && args._?.[0] !== "mini") {
      throw new Error("--mini must be used without the run subcommand")
    }
    if (!args.attach) {
      const { runNativeLocalMini } = await import("../native-local")
      return runNativeLocalMini(args)
    }

    const interactive = Boolean(args.mini || args.interactive)
    const headers = ServerAuth.headers({ password: args.password, username: args.username })
    const sdk = createApexoClient({
      baseUrl: args.attach,
      directory: args.dir,
      headers,
    })
    const callerRoot = path.resolve(process.env.PWD ?? process.cwd())
    const model = parseModelFlag(args.model)
    const promptFileText = args["prompt-file"] ? await loadPromptFile(args["prompt-file"], callerRoot) : undefined
    const positional = [...(args.message ?? []), ...(args["--"] ?? [])].join(" ")
    const filenames = args.file ?? []
    const images = args.image ?? []
    const files =
      filenames.length || images.length
        ? await (async () => {
            const { readRunAttachment, readRunImageAttachment } = await import("../file-attachment")
            const attachedFiles = await Promise.all(
              filenames.map((filename) => readRunAttachment(path.resolve(callerRoot, filename))),
            )
            const attachedImages = await Promise.all(
              images.map((filename) => readRunImageAttachment(path.resolve(callerRoot, filename))),
            )
            return [...attachedFiles, ...attachedImages]
          })()
        : []

    if (interactive) {
      if (!process.stdout.isTTY) throw new Error("--mini requires a TTY stdout")
      resolveInteractiveStdin().cleanup?.()
      const { PermissionCliRules } = await import("@apexo/core/permission/cli-rules")
      const permissions = PermissionCliRules.parsePermissionRules({ allow: args.allow, deny: args.deny })
      const piped = await readPipedStdin(true)
      const initialInput = [promptFileText, positional, piped].filter(Boolean).join("\n") || undefined
      const { validateSession } = await import("../tui/validate-session")
      const session = args.session
        ? await validateSession({
            url: args.attach,
            sessionID: args.session,
            sessionProtocol: args["session-protocol"],
            directory: args.dir,
            headers,
          })
        : undefined
      const { runNativeInteractive } = await import("../native-interactive")
      await runNativeInteractive({
        sdk,
        directory: args.dir,
        session,
        continue: args.continue,
        fork: args.fork,
        agent: args.agent,
        model,
        variant: args.variant,
        files,
        initialInput,
        thinking: args.thinking ?? false,
        backgroundSubagents: backgroundSubagentsEnabled(),
        replay: args.replay === false ? false : args.replay,
        replayLimit: args["replay-limit"],
        sandbox: args.sandbox,
        permissions: permissions.length > 0 ? permissions : undefined,
      })
      return
    }

    const rawLastMessage =
      typeof args["output-last-message"] === "string"
        ? args["output-last-message"]
        : typeof args.o === "string"
          ? args.o
          : undefined
    validateRunOutputOptions({
      interactive: false,
      command: args.command,
      ephemeral: args.ephemeral,
      session: args.session,
      continue: args.continue,
      fork: args.fork,
      inputID: args["input-id"],
      outputSchema: args["output-schema"],
      outputLastMessage: rawLastMessage,
      systemPromptFile: args["system-prompt-file"],
      promptFile: args["prompt-file"],
      inactivityTimeout: args["inactivity-timeout"],
      model: args.model,
      maxTurns: args["max-turns"],
      maxTokens: args["max-tokens"],
      maxBudgetUsd: args["max-budget-usd"],
      fallbackModel: args["fallback-model"],
      tools: args.tools,
      disallowedTools: args["disallowed-tools"],
      allow: args.allow,
      deny: args.deny,
    })
    const guardrails = parseRunGuardrails({
      interactive: false,
      command: args.command,
      model: args.model,
      maxTurns: args["max-turns"],
      maxTokens: args["max-tokens"],
      maxBudgetUsd: args["max-budget-usd"],
      fallbackModel: args["fallback-model"],
      tools: args.tools,
      disallowedTools: args["disallowed-tools"],
      allow: args.allow,
      deny: args.deny,
    })
    const outputSchema = args["output-schema"] ? await loadOutputSchema(args["output-schema"], callerRoot) : undefined
    const systemPrompt = args["system-prompt-file"]
      ? await loadSystemPromptFile(args["system-prompt-file"], callerRoot)
      : undefined
    const inactivityTimeoutMs = resolveInactivityTimeoutMs(args["inactivity-timeout"])
    const outputLastMessage = rawLastMessage ? path.resolve(callerRoot, rawLastMessage) : undefined
    const hasExplicitPrompt =
      positional.trim().length > 0 || Boolean(promptFileText?.trim()) || files.length > 0
    const text = [promptFileText, positional, await readPipedStdin(hasExplicitPrompt)].filter(Boolean).join("\n")
    const { validateSession } = await import("../tui/validate-session")
    const session = args.session
      ? await validateSession({
          url: args.attach,
          sessionID: args.session,
          sessionProtocol: args["session-protocol"],
          directory: args.dir,
          headers,
        })
      : undefined
    const { runNativeHeadless } = await import("../native-headless")
    await runNativeHeadless({
      sdk,
      directory: args.dir,
      explicitDirectory: args.dir,
      session,
      continue: args.continue,
      fork: args.fork,
      inputID: args["input-id"],
      agent: args.agent,
      model,
      variant: args.variant,
      files,
      text,
      format: args.format,
      thinking: args.thinking,
      auto: args.auto || args.yolo || args["dangerously-skip-permissions"],
      outputSchema,
      outputLastMessage,
      systemPrompt,
      inactivityTimeoutMs,
      ephemeral: args.ephemeral,
      guardrails,
      sandbox: args.sandbox,
    })
  },
})

type RunHandlerArgs = Parameters<NonNullable<typeof RunCommand.handler>>[0]

function defaultRunArgs(subcommand: string): RunHandlerArgs {
  return {
    $0: "apexo",
    _: [subcommand],
    "--": [],
    message: [],
    command: undefined,
    continue: undefined,
    session: undefined,
    "input-id": undefined,
    inputId: undefined,
    fork: undefined,
    model: undefined,
    agent: undefined,
    sandbox: undefined,
    format: "default",
    "output-schema": undefined,
    outputSchema: undefined,
    "output-last-message": undefined,
    outputLastMessage: undefined,
    "system-prompt-file": undefined,
    systemPromptFile: undefined,
    "prompt-file": undefined,
    promptFile: undefined,
    tools: undefined,
    "disallowed-tools": undefined,
    disallowedTools: undefined,
    allow: undefined,
    deny: undefined,
    image: undefined,
    "inactivity-timeout": undefined,
    inactivityTimeout: undefined,
    o: undefined,
    ephemeral: false,
    attempts: undefined,
    "max-turns": undefined,
    maxTurns: undefined,
    "max-tokens": undefined,
    maxTokens: undefined,
    "max-budget-usd": undefined,
    maxBudgetUsd: undefined,
    "fallback-model": undefined,
    fallbackModel: undefined,
    profile: undefined,
    file: undefined,
    title: undefined,
    attach: undefined,
    "session-protocol": "auto",
    sessionProtocol: "auto",
    password: undefined,
    username: undefined,
    dir: undefined,
    port: undefined,
    variant: undefined,
    thinking: undefined,
    "wait-for-background": true,
    waitForBackground: true,
    "background-wait-timeout": 600,
    backgroundWaitTimeout: 600,
    mini: false,
    interactive: false,
    replay: true,
    "replay-limit": undefined,
    replayLimit: undefined,
    auto: false,
    yolo: false,
    "dangerously-skip-permissions": false,
    dangerouslySkipPermissions: false,
    demo: false,
  }
}

export async function runHeadless(overrides: Partial<RunHandlerArgs> & { message: string[] }) {
  if (!RunCommand.handler) throw new Error("Run command handler is unavailable")
  await RunCommand.handler({ ...defaultRunArgs("review"), ...overrides })
}

type MiniCommandInput = {
  sessionProtocol?: "auto" | "native"
  directory?: string
  attach?: string
  password?: string
  username?: string
  continue?: boolean
  session?: string
  fork?: boolean
  model?: string
  agent?: string
  prompt?: string
  allow?: string[]
  deny?: string[]
  replay?: boolean
  replayLimit?: number
  demo?: boolean
}

export async function runMini(input: MiniCommandInput) {
  if (!RunCommand.handler) throw new Error("Mini command handler is unavailable")
  await RunCommand.handler({
    ...defaultRunArgs("mini"),
    message: input.prompt ? [input.prompt] : [],
    continue: input.continue,
    session: input.session,
    fork: input.fork,
    model: input.model,
    agent: input.agent,
    allow: input.allow,
    deny: input.deny,
    attach: input.attach,
    "session-protocol": input.sessionProtocol ?? "auto",
    sessionProtocol: input.sessionProtocol ?? "auto",
    password: input.password,
    username: input.username,
    dir: input.directory,
    mini: true,
    replay: input.replay ?? true,
    "replay-limit": input.replayLimit,
    replayLimit: input.replayLimit,
    demo: input.demo ?? false,
  })
}
