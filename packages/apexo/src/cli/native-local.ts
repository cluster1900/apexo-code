import path from "node:path"
import { realpath, stat } from "node:fs/promises"
import { createApexoClient } from "@apexo/sdk/v2/client"
import { truthy } from "@apexo/core/flag/flag"
import { runNativeInteractive } from "./native-interactive"
import { readPipedStdin, resolveInteractiveStdin } from "./cmd/run/runtime.stdin"
import { validateSessionPermissionOptions } from "./run-output-options"

export interface NativeLocalOptions {
  "input-id"?: string
  session?: string
  continue?: boolean
  fork?: boolean
  agent?: string
  model?: string
  variant?: string
  auto?: boolean
  yolo?: boolean
  "dangerously-skip-permissions"?: boolean
  command?: string
  demo?: boolean
  profile?: string
  title?: string
  file?: string[]
  port?: number
  format?: string
  mini?: boolean
  interactive?: boolean
  dir?: string
  message?: string[]
  "--"?: string[]
  thinking?: boolean
  replay?: boolean
  "replay-limit"?: number
  "output-schema"?: string
  "output-last-message"?: string
  "system-prompt-file"?: string
  "inactivity-timeout"?: number
  o?: string
  ephemeral?: boolean
  "max-turns"?: number
  "max-tokens"?: number
  "max-budget-usd"?: number
  "fallback-model"?: string
  tools?: string[]
  "disallowed-tools"?: string[]
  allow?: string[]
  deny?: string[]
  "prompt-file"?: string
  image?: string[]
  sandbox?: string
}

export function validateNativeLocal(input: NativeLocalOptions) {
  if (input.fork && !input.session && !input.continue) throw new Error("--fork requires --continue or --session")
  validateSessionPermissionOptions(input, Boolean(input.allow?.length || input.deny?.length))
  const unsupported = [
    ["--command", input.command !== undefined],
    ["--demo", input.demo],
    ["--profile", input.profile !== undefined],
    ["--title", input.title !== undefined],
    ["--file", input.file !== undefined],
    ["--image", input.image !== undefined],
    ["--port", input.port !== undefined],
    ["--auto", input.auto || input.yolo || input["dangerously-skip-permissions"]],
    ["--format", input.format !== undefined && input.format !== "default"],
    ["--output-schema", input["output-schema"] !== undefined],
    ["--output-last-message", (input["output-last-message"] ?? input.o) !== undefined],
    ["--system-prompt-file", input["system-prompt-file"] !== undefined],
    ["--inactivity-timeout", input["inactivity-timeout"] !== undefined],
    ["--ephemeral", input.ephemeral],
    ["--max-turns", input["max-turns"] !== undefined],
    ["--max-tokens", input["max-tokens"] !== undefined],
    ["--max-budget-usd", input["max-budget-usd"] !== undefined],
    ["--fallback-model", input["fallback-model"] !== undefined],
    ["--tools", input.tools !== undefined],
    ["--disallowed-tools", input["disallowed-tools"] !== undefined],
  ].find((entry) => entry[1])?.[0]
  if (unsupported) throw new Error(`${unsupported} is not available for native local interactive startup`)
  if (input["replay-limit"] !== undefined && (!Number.isInteger(input["replay-limit"]) || input["replay-limit"] <= 0))
    throw new Error("--replay-limit must be a positive integer")
}

export async function nativeLocalDirectory(directory?: string) {
  const base = directory ? (process.env.PWD ?? process.cwd()) : process.cwd()
  const resolved = await realpath(path.resolve(base, directory ?? "."))
  if (!(await stat(resolved)).isDirectory()) throw new Error("Native local startup requires a directory")
  return resolved
}

export async function runNativeLocalMini(input: NativeLocalOptions) {
  if (!input.mini && !input.interactive) {
    const { runNativeHeadless, validateNativeInputID } = await import("./native-headless")
    const {
      loadOutputSchema,
      loadPromptFile,
      loadSystemPromptFile,
      parseRunGuardrails,
      resolveInactivityTimeoutMs,
      validateRunOutputOptions,
    } = await import("./run-output-options")
    const rawLastMessage = input["output-last-message"] ?? input.o
    validateNativeInputID({
      inputID: input["input-id"],
      session: input.session,
      continue: input.continue,
      fork: input.fork,
    })
    validateRunOutputOptions({
      interactive: false,
      command: input.command,
      ephemeral: input.ephemeral,
      session: input.session,
      continue: input.continue,
      fork: input.fork,
      inputID: input["input-id"],
      outputSchema: input["output-schema"],
      outputLastMessage: rawLastMessage,
      systemPromptFile: input["system-prompt-file"],
      promptFile: input["prompt-file"],
      inactivityTimeout: input["inactivity-timeout"],
      model: input.model,
      maxTurns: input["max-turns"],
      maxTokens: input["max-tokens"],
      maxBudgetUsd: input["max-budget-usd"],
      fallbackModel: input["fallback-model"],
      tools: input.tools,
      disallowedTools: input["disallowed-tools"],
      allow: input.allow,
      deny: input.deny,
    })
    const guardrails = parseRunGuardrails({
      interactive: false,
      command: input.command,
      model: input.model,
      maxTurns: input["max-turns"],
      maxTokens: input["max-tokens"],
      maxBudgetUsd: input["max-budget-usd"],
      fallbackModel: input["fallback-model"],
      tools: input.tools,
      disallowedTools: input["disallowed-tools"],
      allow: input.allow,
      deny: input.deny,
    })
    if (input.fork && !input.session && !input.continue) throw new Error("--fork requires --continue or --session")
    const unsupported = [
      ["--command", input.command !== undefined],
      ["--demo", input.demo],
      ["--title", input.title !== undefined],
      ["--port", input.port !== undefined],
      ["--replay-limit", input["replay-limit"] !== undefined],
    ].find((item) => item[1])?.[0]
    if (unsupported) throw new Error(`${unsupported} is not supported by native local headless execution`)
    const format = input.format ?? "default"
    if (format !== "default" && format !== "json" && format !== "streaming-json")
      throw new Error("Unsupported native output format")
    const parts = input.model?.split("/")
    if (parts && (!parts[0] || !parts.slice(1).join("/"))) throw new Error("Model must use provider/model syntax")
    const callerRoot = path.resolve(process.env.PWD ?? process.cwd())
    const outputSchema = input["output-schema"] ? await loadOutputSchema(input["output-schema"], callerRoot) : undefined
    const systemPrompt = input["system-prompt-file"]
      ? await loadSystemPromptFile(input["system-prompt-file"], callerRoot)
      : undefined
    const promptFileText = input["prompt-file"] ? await loadPromptFile(input["prompt-file"], callerRoot) : undefined
    const inactivityTimeoutMs = resolveInactivityTimeoutMs(input["inactivity-timeout"])
    const outputLastMessage = rawLastMessage ? path.resolve(callerRoot, rawLastMessage) : undefined
    const directory = await nativeLocalDirectory(input.dir)
    const positional = [...(input.message ?? []), ...(input["--"] ?? [])].join(" ")
    const hasExplicitPrompt =
      positional.trim().length > 0 ||
      Boolean(promptFileText?.trim()) ||
      Boolean(input.file?.length) ||
      Boolean(input.image?.length)
    const text = [promptFileText, positional, await readPipedStdin(hasExplicitPrompt)].filter(Boolean).join("\n")
    const filenames = input.file ?? []
    const images = input.image ?? []
    const files =
      filenames.length || images.length
        ? await (async () => {
            const { readRunAttachment, readRunImageAttachment } = await import("./file-attachment")
            const attachedFiles = await Promise.all(
              filenames.map((filename) => readRunAttachment(path.resolve(directory, filename))),
            )
            const attachedImages = await Promise.all(
              images.map((filename) => readRunImageAttachment(path.resolve(callerRoot, filename))),
            )
            return [...attachedFiles, ...attachedImages]
          })()
        : []
    if (!text.trim() && !files.length) throw new Error("A new prompt or file is required for native headless execution")
    if (input.profile) process.env.APEXO_RUNTIME_PROFILE = input.profile
    if (input.ephemeral && process.env.GROK_MEMORY === undefined) process.env.GROK_MEMORY = "0"
    process.chdir(directory)
    const { createNativeLocalHost } = await import("./native-local-host")
    const host = createNativeLocalHost(undefined, true)
    try {
      return await runNativeHeadless({
        sdk: createApexoClient({ baseUrl: "http://apexo.local", fetch: host.fetch, directory }),
        directory,
        explicitDirectory: input.dir ? directory : undefined,
        session: input.session,
        continue: input.continue,
        fork: input.fork,
        inputID: input["input-id"],
        agent: input.agent,
        model: parts ? { providerID: parts[0], modelID: parts.slice(1).join("/") } : undefined,
        variant: input.variant,
        files,
        dispose: host.close,
        text,
        format,
        thinking: input.thinking,
        auto: input.auto || input.yolo || input["dangerously-skip-permissions"],
        outputSchema,
        outputLastMessage,
        systemPrompt,
        inactivityTimeoutMs,
        ephemeral: input.ephemeral,
        guardrails,
        sandbox: input.sandbox,
      })
    } finally {
      await host.close()
    }
  }
  validateNativeLocal(input)
  const { PermissionCliRules } = await import("@apexo/core/permission/cli-rules")
  const permissions = PermissionCliRules.parsePermissionRules({
    allow: input.allow,
    deny: input.deny,
  })
  if (!process.stdout.isTTY) throw new Error("--mini requires a TTY stdout")
  resolveInteractiveStdin().cleanup?.()
  const callerRoot = path.resolve(process.env.PWD ?? process.cwd())
  const promptFileText = input["prompt-file"]
    ? await (await import("./run-output-options")).loadPromptFile(input["prompt-file"], callerRoot)
    : undefined
  const directory = await nativeLocalDirectory(input.dir)
  const message = [...(input.message ?? []), ...(input["--"] ?? [])].join(" ")
  const piped = await readPipedStdin(true)
  const initialInput = [promptFileText, message, piped].filter(Boolean).join("\n") || undefined
  const parts = input.model?.split("/")
  if (parts && (parts.length < 2 || !parts[0] || !parts.slice(1).join("/")))
    throw new Error("Model must use provider/model syntax")
  process.chdir(directory)
  const { createNativeLocalHost } = await import("./native-local-host")
  const host = createNativeLocalHost()
  const lifetime = new AbortController()
  const terminate = () => {
    process.exitCode = 143
    lifetime.abort()
  }
  process.once("SIGTERM", terminate)
  try {
    const backgroundSubagents =
      process.env.APEXO_RUNTIME_PROFILE === "grok-build" ||
      (process.env.APEXO_EXPERIMENTAL_BACKGROUND_SUBAGENTS === undefined
        ? truthy("APEXO_EXPERIMENTAL")
        : truthy("APEXO_EXPERIMENTAL_BACKGROUND_SUBAGENTS"))
    return await runNativeInteractive({
      sdk: createApexoClient({ baseUrl: "http://apexo.local", fetch: host.fetch, directory }),
      directory,
      signal: lifetime.signal,
      session: input.session,
      continue: input.continue,
      fork: input.fork,
      agent: input.agent,
      model: parts ? { providerID: parts[0], modelID: parts.slice(1).join("/") } : undefined,
      variant: input.variant,
      files: [],
      initialInput,
      thinking: input.thinking ?? false,
      backgroundSubagents,
      replay: input.replay,
      replayLimit: input["replay-limit"],
      sandbox: input.sandbox,
      permissions: permissions.length > 0 ? permissions : undefined,
    }).catch((error) => {
      if (!lifetime.signal.aborted) throw error
    })
  } finally {
    process.off("SIGTERM", terminate)
    await host.close()
  }
}
