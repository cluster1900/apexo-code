import type { Argv } from "yargs"
import { Effect, Schema } from "effect"
import type { ConfigStore } from "@apexo/core/config-store"
import type { Credential } from "@apexo/core/credential"
import type { Database } from "@apexo/core/database/database"
import type { EventV2 } from "@apexo/core/event"
import type { FSUtil } from "@apexo/core/fs-util"
import type { Git } from "@apexo/core/git"
import type { Global } from "@apexo/core/global"
import type { LocationServices } from "@apexo/core/location-services"
import type { LocationServiceMap } from "@apexo/core/location-service-map"
import type { ModelsDev } from "@apexo/core/models-dev"
import type { AppProcess } from "@apexo/core/process"
import type { ProjectV2 } from "@apexo/core/project"
import type { ProjectCatalog } from "@apexo/core/project/catalog"
import type { CustomProviders } from "@apexo/core/provider/custom"
import type { Ripgrep } from "@apexo/core/ripgrep"
import type { SessionV2 } from "@apexo/core/session"
import type { SessionExecution } from "@apexo/core/session/execution"
import type { SessionLifecycle } from "@apexo/core/session/lifecycle"
import { cmd, type WithDoubleDash } from "./cmd/cmd"

export type CliGlobalServices =
  | Global.Service
  | AppProcess.Service
  | Database.Service
  | FSUtil.Service
  | Git.Service
  | Ripgrep.Service
  | ConfigStore.Service
  | ProjectV2.Service
  | ProjectCatalog.Service
  | EventV2.Service
  | ModelsDev.Service
  | Credential.Service
  | CustomProviders.Service
  | SessionV2.Service
  | SessionLifecycle.Service
  | SessionExecution.Service
  | LocationServiceMap.Service

export type CliServices = CliGlobalServices | LocationServices

/**
 * User-visible command failure. Throw via `fail("...")` from an effectCmd handler
 * to surface a printed message + non-zero exit. Recognised by the global error
 * formatter in `src/cli/error.ts` (FormatError), so the existing top-level
 * catch + cleanup in `src/index.ts` runs normally.
 */
export class CliError extends Schema.TaggedErrorClass<CliError>()("CliError", {
  message: Schema.String,
  exitCode: Schema.optional(Schema.Number),
}) {}

export const fail = (message: string, exitCode = 1) => Effect.fail(new CliError({ message, exitCode }))

async function buildCliGlobalLayer() {
  const [
    { AppNodeBuilder },
    { LayerNode },
    { httpClient },
    { Global },
    { AppProcess },
    { Database },
    { FSUtil },
    { Git },
    { Ripgrep },
    { ConfigStore },
    { ProjectV2 },
    { ProjectCatalog },
    { EventV2 },
    { ModelsDev },
    { Credential },
    { CustomProviders },
    { SessionV2 },
    { SessionLifecycle },
    { SessionExecution },
    { SessionExecutionLocal },
    { LocationServiceMap },
    { Observability },
    { Layer },
  ] = await Promise.all([
    import("@apexo/core/effect/app-node-builder"),
    import("@apexo/core/effect/layer-node"),
    import("@apexo/core/effect/app-node-platform"),
    import("@apexo/core/global"),
    import("@apexo/core/process"),
    import("@apexo/core/database/database"),
    import("@apexo/core/fs-util"),
    import("@apexo/core/git"),
    import("@apexo/core/ripgrep"),
    import("@apexo/core/config-store"),
    import("@apexo/core/project"),
    import("@apexo/core/project/catalog"),
    import("@apexo/core/event"),
    import("@apexo/core/models-dev"),
    import("@apexo/core/credential"),
    import("@apexo/core/provider/custom"),
    import("@apexo/core/session"),
    import("@apexo/core/session/lifecycle"),
    import("@apexo/core/session/execution"),
    import("@apexo/core/session/execution/local"),
    import("@apexo/core/location-service-map"),
    import("@apexo/core/observability"),
    import("effect"),
  ])

  const services = LayerNode.group([
    Global.node,
    AppProcess.node,
    Database.node,
    FSUtil.node,
    Git.node,
    Ripgrep.node,
    ConfigStore.node,
    ProjectV2.node,
    ProjectCatalog.node,
    EventV2.node,
    httpClient,
    ModelsDev.node,
    Credential.node,
    CustomProviders.node,
    SessionV2.node,
    SessionLifecycle.node,
    SessionExecution.node,
    LocationServiceMap.node,
  ])

  // Keep Observability last so CLI commands and eagerly forked service fibers
  // route Effect logs through the configured logger instead of polluting stdout.
  return AppNodeBuilder.build(services, [[SessionExecution.node, SessionExecutionLocal.node]]).pipe(
    Layer.provideMerge(Observability.layer),
  )
}

interface EffectCmdOpts<Args, A> {
  command: string | readonly string[]
  aliases?: string | readonly string[]
  describe: string | false
  builder?: (yargs: Argv) => Argv<Args>
  /** Apply invocation-specific environment before the shared runtime is constructed. */
  prepare?: (args: WithDoubleDash<Args>) => void
  /**
   * Whether the command needs Location-scoped V2 services. Defaults to true.
   *
   * `true` (default): provides `LocationServiceMap.Service.get({ directory })`
   * so `Location.Service` and all `LocationServices` (Config, Catalog, AgentV2,
   * MCP, LSP, SkillV2, Snapshot, FileSystem, etc.) are available and automatically
   * disposed when the command exits.
   *
   * `false`: runs directly with global V2 services only.
   */
  instance?: boolean | ((args: Args) => boolean)
  /** Defaults to process.cwd(). Override for commands that take a directory positional. */
  directory?: (args: Args) => string
  handler: (args: WithDoubleDash<Args>) => Effect.Effect<A, CliError, CliServices>
}

export const effectCmd = <Args, A>(opts: EffectCmdOpts<Args, A>) =>
  cmd<{}, Args>({
    command: opts.command,
    aliases: opts.aliases,
    describe: opts.describe,
    builder: opts.builder as never,
    async handler(rawArgs) {
      // yargs typing wraps Args in ArgumentsCamelCase<WithDoubleDash<...>>; cast at the boundary.
      const args = rawArgs as unknown as WithDoubleDash<Args>
      opts.prepare?.(args)
      const globalLayer = await buildCliGlobalLayer()
      const useLocation = typeof opts.instance === "function" ? opts.instance(args) : opts.instance !== false
      if (!useLocation) {
        const program = opts.handler(args) as Effect.Effect<A, CliError, CliGlobalServices>
        await Effect.runPromise(program.pipe(Effect.provide(globalLayer)))
        return
      }
      const { Location } = await import("@apexo/core/location")
      const { LocationServiceMap } = await import("@apexo/core/location-service-map")
      const { AbsolutePath } = await import("@apexo/core/schema")
      const directory = opts.directory?.(args) ?? process.cwd()
      const locationLayer = LocationServiceMap.Service.get(
        Location.Ref.make({ directory: AbsolutePath.make(directory) }),
      )
      await Effect.runPromise(
        opts.handler(args).pipe(Effect.provide(locationLayer), Effect.provide(globalLayer)),
      )
    },
  })
