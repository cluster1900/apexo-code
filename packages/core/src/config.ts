export * as Config from "./config"

import { makeLocationNode } from "./effect/app-node"
import path from "path"
import { type ParseError, parse } from "jsonc-parser"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { Permission } from "@apexo/schema/permission"
import { Flag } from "./flag/flag"
import { FSUtil } from "./fs-util"
import { Global } from "./global"
import { LEGACY_CONFIG_DIR, LEGACY_CONFIG_NAME } from "./legacy-compat"
import { Location } from "./location"
import { Policy } from "./policy"
import { AbsolutePath } from "./schema"
import { ConfigAgent } from "./config/agent"
import { ConfigAttachments } from "./config/attachments"
import { ConfigCompaction } from "./config/compaction"
import { ConfigCommand } from "./config/command"
import { ConfigExperimental } from "./config/experimental"
import { ConfigTask } from "./config/task"
import { ConfigGoal } from "./config/goal"
import { ConfigFormatter } from "./config/formatter"
import { ConfigLSP } from "./config/lsp"
import { ConfigMCP } from "./config/mcp"
import { ConfigMedia } from "./config/media"
import { ConfigMemory } from "./config/memory"
import { ConfigPlugin } from "./config/plugin"
import { ConfigProvider } from "./config/provider"
import { ConfigReference } from "./config/reference"
import { ConfigToolset } from "./config/toolset"
import { ConfigToolOutput } from "./config/tool-output"
import { ConfigWatcher } from "./config/watcher"
import { ConfigV1 } from "./v1/config/config"
import { ConfigMigrateV1 } from "./v1/config/migrate"
import { PluginBundleState } from "./plugin-bundle-state"

export class Info extends Schema.Class<Info>("Config.Info")({
  $schema: Schema.optional(Schema.String).annotate({
    description: "JSON schema reference for configuration validation",
  }),
  goal: ConfigGoal.Info.pipe(Schema.optional),
  task: ConfigTask.Info.pipe(Schema.optional),
  toolset: ConfigToolset.Info.pipe(Schema.optional),
  media: ConfigMedia.Info.pipe(Schema.optional),
  memory: ConfigMemory.Info.pipe(Schema.optional),
  memory_v2: ConfigMemory.V2.pipe(Schema.optional),
  shell: Schema.String.pipe(Schema.optional).annotate({
    description: "Default shell to use for terminal and shell tool execution",
  }),
  model: Schema.String.pipe(Schema.optional).annotate({
    description: "Default model to use when no session or agent model is selected",
  }),
  default_agent: Schema.String.pipe(Schema.optional).annotate({
    description: "Default primary agent to use when no session agent is selected",
  }),
  username: Schema.String.pipe(Schema.optional).annotate({
    description: "Username displayed in conversations and used for telemetry identity",
  }),
  permissions: Permission.Ruleset.pipe(Schema.optional).annotate({
    description: "Ordered tool permission rules applied to agent tool use",
  }),
  agents: Schema.Record(Schema.String, ConfigAgent.Info).pipe(Schema.optional).annotate({
    description: "Named built-in agent overrides and custom agent definitions",
  }),
  snapshots: Schema.Boolean.pipe(Schema.optional).annotate({
    description: "Enable snapshots used for undo and revert behavior",
  }),
  watcher: ConfigWatcher.Info.pipe(Schema.optional).annotate({
    description: "Filesystem watcher configuration",
  }),
  formatter: ConfigFormatter.Info.pipe(Schema.optional).annotate({
    description: "Enable built-in formatters or configure formatter overrides",
  }),
  lsp: ConfigLSP.Info.pipe(Schema.optional).annotate({
    description: "Enable built-in language servers or configure server overrides",
  }),
  attachments: ConfigAttachments.Info.pipe(Schema.optional).annotate({
    description: "Attachment processing configuration",
  }),
  tool_output: ConfigToolOutput.Info.pipe(Schema.optional).annotate({
    description: "Tool output truncation thresholds",
  }),
  mcp: ConfigMCP.Info.pipe(Schema.optional).annotate({
    description: "MCP server configuration",
  }),
  compaction: ConfigCompaction.Info.pipe(Schema.optional).annotate({
    description: "Conversation compaction behavior",
  }),
  skills: Schema.String.pipe(Schema.Array, Schema.optional).annotate({
    description: "Additional paths or URLs to discover skills from",
  }),
  commands: Schema.Record(Schema.String, ConfigCommand.Info).pipe(Schema.optional).annotate({
    description: "Named slash command definitions",
  }),
  instructions: Schema.String.pipe(Schema.Array, Schema.optional).annotate({
    description: "Additional paths or URLs supplying ambient instructions",
  }),
  references: ConfigReference.Info.pipe(Schema.optional).annotate({
    description: "Named local directories or Git repositories available as external context",
  }),
  plugins: ConfigPlugin.Plugins.pipe(Schema.optional).annotate({
    description: "Ordered external plugin packages to load",
  }),
  experimental: ConfigExperimental.Experimental.pipe(Schema.optional),
  providers: Schema.Record(Schema.String, ConfigProvider.Info).pipe(Schema.optional),
}) {}

export class Document extends Schema.Class<Document>("Config.Document")({
  type: Schema.Literal("document"),
  path: Schema.String.pipe(Schema.optional),
  info: Info,
  // An invalid explicit media selection must block fallback without reviving any
  // other settings from the rejected document. This is not public Config.Info.
  mediaInvalid: Schema.optional(Schema.Boolean),
  taskInvalid: Schema.optional(Schema.Boolean),
}) {}

export class Directory extends Schema.Class<Directory>("Config.Directory")({
  type: Schema.Literal("directory"),
  path: AbsolutePath,
}) {}

export type Entry = Document | Directory

export function latest<K extends keyof Info>(entries: readonly Entry[], key: K): Info[K] | undefined {
  return entries
    .filter((entry): entry is Document => entry.type === "document")
    .findLast((entry) => entry.info[key] !== undefined)?.info[key]
}

export interface Interface {
  /** Returns location config documents and supplemental directories from lowest to highest priority. */
  readonly entries: () => Effect.Effect<Entry[]>
  readonly reload?: () => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@apexo/v2/Config") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const global = yield* Global.Service
    const location = yield* Location.Service
    const policy = yield* Policy.Service
    const bundles = yield* PluginBundleState.Service
    // Legacy config names (legacy-compat.ts) first, then apexo.json(c) so Apexo files win within a directory.
    const names = [`${LEGACY_CONFIG_NAME}.json`, `${LEGACY_CONFIG_NAME}.jsonc`, "apexo.json", "apexo.jsonc"]
    const configDirs = [".apexo", LEGACY_CONFIG_DIR]
    const decodeOptions = { errors: "all", onExcessProperty: "ignore", propertyOrder: "original" } as const
    const decodeInfo = Schema.decodeUnknownOption(Info, decodeOptions)
    const decodeV1Info = Schema.decodeUnknownOption(ConfigV1.Info, decodeOptions)

    const parseText = (raw: string, filepath?: string) => {
      const text = raw.replace(/\{env:([^}]+)\}/g, (_, varName) => process.env[varName] || "")

      const errors: ParseError[] = []
      const input: unknown = parse(text, errors, { allowTrailingComma: true })
      if (errors.length) return

      const info = Option.getOrUndefined(
        ConfigMigrateV1.isV1(input)
          ? decodeV1Info(input).pipe(Option.map(ConfigMigrateV1.migrate), Option.flatMap(decodeInfo))
          : decodeInfo(input),
      )
      if (!info) {
        if (input && typeof input === "object" && (Object.hasOwn(input, "media") || Object.hasOwn(input, "task")))
          return new Document({
            type: "document",
            ...(filepath ? { path: filepath } : {}),
            info: new Info({}),
            mediaInvalid: Object.hasOwn(input, "media") || undefined,
            taskInvalid: Object.hasOwn(input, "task") || undefined,
          })
        return
      }
      return new Document({ type: "document", ...(filepath ? { path: filepath } : {}), info })
    }

    const loadFile = Effect.fnUntraced(function* (filepath: string) {
      const raw = yield* fs.readFileStringSafe(filepath)
      if (!raw) return
      return parseText(raw, filepath)
    })

    const loadDirectory = Effect.fnUntraced(function* (directory: AbsolutePath) {
      return [
        ...(yield* Effect.forEach(names, (file) => loadFile(path.join(directory, file))).pipe(
          Effect.map((configs) => configs.filter((config): config is Document => config !== undefined)),
        )),
        new Directory({ type: "directory", path: directory }),
      ]
    })

    const globalDirectory = AbsolutePath.make(global.config)
    const locationIsGlobal = path.resolve(location.directory) === path.resolve(global.config)
    const loadConfigs = Effect.fnUntraced(function* () {
      const discovered =
        locationIsGlobal || Flag.APEXO_DISABLE_PROJECT_CONFIG
          ? []
          : yield* fs
              .up({
                targets: [...configDirs, ...names.toReversed()],
                start: location.directory,
                stop: location.project.directory,
              })
              .pipe(Effect.orDie)
      const homeConfigDirs = yield* fs
        .up({
          targets: [...configDirs],
          start: global.home,
          stop: global.home,
        })
        .pipe(Effect.orDie)
      const discoveredDirs = discovered
        .filter((item) => configDirs.includes(path.basename(item)))
        .toReversed()
      const directories = [
        ...new Set([globalDirectory, ...homeConfigDirs, ...discoveredDirs].map((directory) => AbsolutePath.make(directory))),
      ]
      // A config closer to the opened directory should win over one higher up.
      // Search starts nearby, so reverse the results before applying them.
      const directPaths = discovered.filter((item) => !configDirs.includes(path.basename(item))).toReversed()
      const direct = yield* Effect.forEach(directPaths, loadFile).pipe(
        Effect.orDie,
        Effect.map((configs) => configs.filter((config): config is Document => config !== undefined)),
      )
      const supplementary = yield* Effect.forEach(directories, loadDirectory).pipe(Effect.orDie)
      const explicit = Flag.APEXO_CONFIG ? yield* loadFile(Flag.APEXO_CONFIG).pipe(Effect.orDie) : undefined
      const inline = Flag.APEXO_CONFIG_CONTENT ? parseText(Flag.APEXO_CONFIG_CONTENT) : undefined
      // Apply general settings first and more specific settings last:
      // global config, project files, `.apexo` files, explicit file, then inline content.
      const next = [
        ...(supplementary[0] ?? []),
        ...direct,
        ...supplementary.slice(1).flat(),
        ...(explicit ? [explicit] : []),
        ...(inline ? [inline] : []),
      ]
      // Rules use the opposite order so a user-global rule can override a
      // repository rule. Statement order inside each file stays unchanged.
      yield* policy.load(
        next
          .filter((config): config is Document => config.type === "document")
          .toReversed()
          .flatMap((config) => config.info.experimental?.policies ?? []),
      )
      return next
    })

    // Read configuration once when this location opens. Later calls reuse these
    // values until the location is reopened or explicitly reloaded.
    const state = { configs: yield* loadConfigs() }

    return Service.of({
      entries: Effect.fn("Config.entries")(function* () {
        const bundle = yield* bundles.get
        return [
          new Document({
            type: "document",
            info: Schema.decodeUnknownSync(Info)(ConfigMigrateV1.migrate(bundle.config)),
          }),
          ...state.configs,
        ]
      }),
      reload: Effect.fn("Config.reload")(function* () {
        state.configs = yield* loadConfigs()
      }),
    })
  }),
)

export const locationLayer = layer.pipe(
  Layer.provideMerge(Policy.locationLayer),
  Layer.provide(PluginBundleState.layer),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [FSUtil.node, Global.node, Location.node, Policy.node, PluginBundleState.node],
})
