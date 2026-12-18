// Boot-time resolution for direct interactive mode.
//
// These functions run concurrently at startup to gather everything the runtime
// needs before the first frame: TUI keymap config, diff display style,
// model variant list with context limits, and session history for the prompt
// history ring.
import { Context, Effect, Layer } from "effect"
import { resolve } from "@apexo/tui/config"
import { makeRuntime } from "@apexo/core/effect/runtime"
import { TuiConfig } from "@/config/tui"
import { reusePendingTask } from "./runtime.shared"
import { createSession, sessionHistory } from "./session.shared"
import type { RunDiffStyle, RunInput, RunPrompt, RunProvider, RunTuiConfig } from "./types"
import { pickVariant } from "./variant.shared"

export type ModelInfo = {
  providers: RunProvider[]
  variants: string[]
  limits: Record<string, number>
}

export type SessionInfo = {
  first: boolean
  history: RunPrompt[]
  variant: string | undefined
}

type Config = Awaited<ReturnType<typeof TuiConfig.get>>
type BootService = {
  readonly resolveRunTuiConfig: () => Effect.Effect<RunTuiConfig>
  readonly resolveDiffStyle: () => Effect.Effect<RunDiffStyle>
}

const configTask: { current?: Promise<Config> } = {}

class Service extends Context.Service<Service, BootService>()("@apexo/RunBoot") {}

function loadConfig() {
  return reusePendingTask(configTask, () => TuiConfig.get())
}

function defaultRunTuiConfig(): RunTuiConfig {
  return {
    ...resolve({}, { terminalSuspend: process.platform !== "win32" }),
    diff_style: "auto",
  }
}

function runTuiConfig(config: Config | undefined): RunTuiConfig {
  if (!config) {
    return defaultRunTuiConfig()
  }

  return {
    keybinds: config.keybinds,
    leader_timeout: config.leader_timeout,
    diff_style: config.diff_style ?? "auto",
  }
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const config = Effect.fn("RunBoot.config")(() => Effect.promise(() => loadConfig().catch(() => undefined)))

    const resolveRunTuiConfig = Effect.fn("RunBoot.resolveRunTuiConfig")(function* () {
      return runTuiConfig(yield* config())
    })

    const resolveDiffStyle = Effect.fn("RunBoot.resolveDiffStyle")(function* () {
      return runTuiConfig(yield* config()).diff_style ?? "auto"
    })

    return Service.of({
      resolveRunTuiConfig,
      resolveDiffStyle,
    })
  }),
)

const runtime = makeRuntime(Service, layer)

// Reads TUI config once for direct mode keymap setup and display preferences.
export async function resolveRunTuiConfig(): Promise<RunTuiConfig> {
  return runtime.runPromise((svc) => svc.resolveRunTuiConfig()).catch(() => defaultRunTuiConfig())
}

export async function resolveDiffStyle(): Promise<RunDiffStyle> {
  return runtime.runPromise((svc) => svc.resolveDiffStyle()).catch(() => "auto")
}

export async function resolveNativeModelInfo(
  native: NonNullable<RunInput["native"]>,
  model: RunInput["model"],
): Promise<ModelInfo> {
  const catalog = await native.catalog()
  return {
    providers: catalog.providers
      .filter((provider) => provider.disabled !== true)
      .map((provider) => ({
        id: provider.id,
        name: provider.name,
        models: Object.fromEntries(
          catalog.models
            .filter((item) => item.enabled && item.providerID === provider.id)
            .map((item) => [
              item.id,
              {
                id: item.id,
                name: item.name,
                status: item.status,
                limit: item.limit,
                variants: Object.fromEntries(item.variants.map((variant) => [variant.id, variant.body])),
              },
            ]),
        ),
      })),
    variants:
      catalog.models
        .find((item) => item.id === model?.modelID && item.providerID === model.providerID)
        ?.variants.map((item) => item.id) ?? [],
    limits: Object.fromEntries(catalog.models.map((item) => [`${item.providerID}/${item.id}`, item.limit.context])),
  }
}

export async function resolveNativeSessionInfo(
  native: NonNullable<RunInput["native"]>,
  sessionID: string,
  model: RunInput["model"],
): Promise<SessionInfo> {
  const session = createSession((await native.history(sessionID)).snapshot())
  return { first: session.first, history: sessionHistory(session), variant: pickVariant(model, session) }
}
