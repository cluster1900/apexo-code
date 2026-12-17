import { writeHeapSnapshot } from "node:v8"
import { ModeSwitch } from "@apexo/core/mode-switch"
import { truthy } from "@apexo/core/flag/flag"
import { Rpc } from "@/util/rpc"
import { createTuiWorker } from "./tui-worker"
import type { rpc } from "./tui/worker-native"
import { nativeLocalDirectory } from "./native-local"
import { withTimeout } from "@/util/timeout"
import { win32InstallCtrlCGuard } from "@apexo/tui/terminal-win32"

function backgroundSubagentsEnabled() {
  if (process.env.APEXO_RUNTIME_PROFILE === "grok-build") return true
  return process.env.APEXO_EXPERIMENTAL_BACKGROUND_SUBAGENTS === undefined
    ? truthy("APEXO_EXPERIMENTAL")
    : truthy("APEXO_EXPERIMENTAL_BACKGROUND_SUBAGENTS")
}

export async function runNativeLocalFullscreen(input: {
  directory: string
  worker: URL | string
  prompt?: string
  session?: string
  continue?: boolean
  fork?: boolean
  agent?: string
  model?: string
  sandbox?: string
  allow?: string[]
  deny?: string[]
  auto?: boolean
  noReplay?: boolean
  replayLimit?: number
  hostname?: string
  port?: number
}) {
  if (input.fork && !input.session && !input.continue) throw new Error("--fork requires --continue or --session")
  const { PermissionCliRules } = await import("@apexo/core/permission/cli-rules")
  const permissions = PermissionCliRules.parsePermissionRules({
    allow: input.allow,
    deny: input.deny,
  })
  if (!process.stdout.isTTY) throw new Error("Native fullscreen requires a TTY stdout")
  const directory = await nativeLocalDirectory(input.directory)
  process.chdir(directory)
  const unguard = win32InstallCtrlCGuard()
  const worker = createTuiWorker(input.worker, "native")
  const client = Rpc.client<typeof rpc>(worker)
  const settlement: { close?: Promise<void> } = {}
  const close = () =>
    (settlement.close ??= (async () => {
      try {
        await withTimeout(client.call("shutdown", undefined), 10_000)
      } finally {
        worker.terminate()
        unguard?.()
      }
    })())
  const lifetime = new AbortController()
  const terminate = () => {
    process.exitCode = 143
    lifetime.abort()
  }
  process.once("SIGTERM", terminate)
  try {
    const startInput =
      input.hostname !== undefined || input.port !== undefined
        ? { hostname: input.hostname, port: input.port }
        : undefined
    const transport = await withTimeout(client.call("start", startInput), 20_000)
    if (!transport.ok) throw new Error(transport.message)
    const { validateSession } = await import("./tui/validate-session")
    const validatedSessionID = await validateSession({
      url: transport.url,
      headers: transport.headers,
      sessionID: input.session,
      directory,
      sessionProtocol: "native",
    })
    const sandboxProfile = input.sandbox?.trim()
    const needsSandboxCheck = Boolean(sandboxProfile && sandboxProfile !== "off")
    const needsInitialSession = permissions.length > 0 && !validatedSessionID && !input.continue && !input.fork
    const sdk =
      input.fork || needsSandboxCheck || needsInitialSession
        ? await (async () => {
            const { createApexoClient } = await import("@apexo/sdk/v2/client")
            return createApexoClient({ baseUrl: transport.url, directory, headers: transport.headers })
          })()
        : undefined
    const initialSessionID =
      input.fork && sdk
        ? await (async () => {
            const { nativeSessionTransport } = await import("@apexo/tui/transport/native-session")
            const scoped = nativeSessionTransport(sdk, directory, lifetime.signal)
            const sourceID =
              validatedSessionID ??
              (input.continue ? (await scoped.list()).data.find((item) => !item.parentID)?.id : undefined)
            if (!sourceID) throw new Error("No native Session is available to continue")
            return (await scoped.fork({ sessionID: sourceID })).id
          })()
        : needsInitialSession && sdk
          ? await (async () => {
              const { nativeSessionTransport } = await import("@apexo/tui/transport/native-session")
              const scoped = nativeSessionTransport(sdk, directory, lifetime.signal)
              const modelParts = input.model?.split("/")
              const model =
                modelParts && modelParts[0] && modelParts.slice(1).join("/")
                  ? { providerID: modelParts[0], id: modelParts.slice(1).join("/") }
                  : undefined
              return (
                await scoped.create({
                  agent: input.agent,
                  model,
                  ...(needsSandboxCheck && sandboxProfile ? { commandSandbox: sandboxProfile } : {}),
                  permissions: [...permissions],
                })
              ).id
            })()
          : validatedSessionID
    if (needsSandboxCheck && sandboxProfile && sdk) {
      const catalog = (await sdk.v2.sandbox.catalog(undefined, { throwOnError: true })).data
      const names = catalog.profiles.map((item) => item.name)
      const available = names.includes("off") ? names : ["off", ...names]
      if (!available.includes(sandboxProfile)) {
        throw new Error(
          `Unknown command sandbox profile "${sandboxProfile}". Available profiles: ${available.join(", ")}`,
        )
      }
    }
    const { TuiConfig } = await import("@/config/tui")
    const { createLegacyTuiPluginHost } = await import("@/plugin/tui/runtime")
    const { Effect } = await import("effect")
    const { run } = await import("./tui/layer")
    const config = await TuiConfig.get()

    // Grok Build `/minimal` <-> `/fullscreen`: loop over renderers against the same backend worker.
    ModeSwitch.setAvailable(true)
    let session = initialSessionID
    let launch = {
      prompt: input.prompt,
      continue: input.fork ? false : input.continue,
    }
    let agent = input.agent
    let model = input.model
    try {
      while (true) {
        await Effect.runPromise(
          run({
            url: transport.url,
            headers: transport.headers,
            local: true,
            async onSnapshot() {
              return [writeHeapSnapshot("tui.heapsnapshot")]
            },
            directory,
            config,
            pluginHost: createLegacyTuiPluginHost(),
            args: {
              sessionProtocol: "native",
              sessionID: session,
              continue: launch.continue,
              agent,
              model,
              prompt: launch.prompt,
              sandbox: input.sandbox,
              auto: input.auto,
            },
          }),
          { signal: lifetime.signal },
        ).catch((error) => {
          if (!lifetime.signal.aborted) throw error
        })
        const toMinimal = ModeSwitch.take()
        if (toMinimal?.mode !== "minimal") break
        ModeSwitch.seedDraft(toMinimal.draft)
        const { createApexoClient } = await import("@apexo/sdk/v2/client")
        const { runNativeInteractive } = await import("./native-interactive")
        const modelParts = toMinimal.model?.split("/")
        const parsedModel =
          modelParts && modelParts[0] && modelParts.slice(1).join("/")
            ? { providerID: modelParts[0], modelID: modelParts.slice(1).join("/") }
            : undefined
        await runNativeInteractive({
          sdk: createApexoClient({ baseUrl: transport.url, directory, headers: transport.headers }),
          signal: lifetime.signal,
          directory,
          session: toMinimal.sessionID,
          agent: toMinimal.agent,
          model: parsedModel,
          files: [],
          thinking: false,
          backgroundSubagents: backgroundSubagentsEnabled(),
          replay: input.noReplay ? false : undefined,
          replayLimit: input.replayLimit,
          sandbox: input.sandbox,
        })
        const back = ModeSwitch.take()
        if (back?.mode !== "fullscreen") break
        session = back.sessionID ?? toMinimal.sessionID
        agent = toMinimal.agent ?? agent
        model = toMinimal.model ?? model
        launch = { prompt: undefined, continue: false }
      }
    } finally {
      ModeSwitch.setAvailable(false)
    }
  } finally {
    process.off("SIGTERM", terminate)
    await close()
  }
}
