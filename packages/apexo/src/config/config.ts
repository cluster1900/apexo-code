import { PluginBundle } from "@apexo/core/plugin-bundle"
import { LayerNode } from "@apexo/core/effect/layer-node"
import { httpClient } from "@apexo/core/effect/app-node-platform"
import { serviceUse } from "@apexo/core/effect/service-use"
import path from "path"
import { fileURLToPath, pathToFileURL } from "url"
import os from "os"
import { mergeDeep } from "remeda"
import { Global } from "@apexo/core/global"
import { Glob } from "@apexo/core/util/glob"
import { LEGACY_APP_DIR_NAME, LEGACY_CONFIG_NAME, PLUGIN_SDK_NPM_SPEC } from "@apexo/core/legacy-compat"
import fsNode from "fs/promises"
import { Flag } from "@apexo/core/flag/flag"
import { Auth } from "../auth"
import { Env } from "../env"
import { applyEdits, modify } from "jsonc-parser"
import { InstallationLocal, InstallationVersion } from "@apexo/core/installation/version"
import { existsSync } from "fs"
import { isRecord } from "@/util/record"
import { FSUtil } from "@apexo/core/fs-util"
import { InstanceState } from "@/effect/instance-state"
import { Context, Duration, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { HttpClient, HttpClientRequest } from "effect/unstable/http"
import { containsPath, type InstanceContext } from "../project/instance-context"
import { ConfigV1 } from "@apexo/core/v1/config/config"
import { RemoteAuthError } from "@apexo/core/v1/config/error"
import { ConfigPermissionV1 } from "@apexo/core/v1/config/permission"
import { ConfigPluginV1 } from "@apexo/core/v1/config/plugin"
import { ConfigAgent } from "./agent"
import { ConfigCommand } from "./command"
import { ConfigManaged } from "./managed"
import { ConfigParse } from "./parse"
import { ConfigPaths } from "./paths"
import { ConfigPlugin } from "./plugin"
import { ConfigVariable } from "./variable"
import { ConfigV2Compat } from "./v2-compat"
import { Npm } from "@apexo/core/npm"
import { withTransientReadRetry } from "@/util/effect-http-client"

// Custom merge function that concatenates array fields instead of replacing them
// Keep remeda's deep conditional merge type out of hot config-loading paths; TS profiling showed it dominates here.
function mergeConfig(target: Info, source: Info): Info {
  return mergeDeep(target, source) as Info
}

function mergeConfigConcatArrays(target: Info, source: Info): Info {
  const merged = mergeConfig(target, source)
  if (target.instructions && source.instructions) {
    merged.instructions = Array.from(new Set([...target.instructions, ...source.instructions]))
  }
  return merged
}

function normalizeLoadedConfig(data: unknown) {
  if (!isRecord(data)) return data
  const copy = { ...data }
  const hadLegacy = "theme" in copy || "keybinds" in copy || "tui" in copy
  if (!hadLegacy) return copy
  delete copy.theme
  delete copy.keybinds
  delete copy.tui
  return copy
}

async function substituteWellKnownRemoteConfig(input: {
  value: unknown
  dir: string
  source: string
  env: Record<string, string>
}) {
  if (!isRecord(input.value) || typeof input.value.url !== "string") return undefined

  const url = await ConfigVariable.substitute({
    text: input.value.url,
    type: "virtual",
    dir: input.dir,
    source: input.source,
    env: input.env,
  })
  const headers = isRecord(input.value.headers)
    ? Object.fromEntries(
        await Promise.all(
          Object.entries(input.value.headers)
            .filter((entry): entry is [string, string] => typeof entry[1] === "string")
            .map(async ([key, value]) => [
              key,
              await ConfigVariable.substitute({
                text: value,
                type: "virtual",
                dir: input.dir,
                source: input.source,
                env: input.env,
              }),
            ]),
        ),
      )
    : undefined

  return { url, headers }
}

async function resolveLoadedPlugins<T extends { plugin?: ConfigPluginV1.Spec[] }>(config: T, filepath: string) {
  if (!config.plugin) return config
  for (let i = 0; i < config.plugin.length; i++) {
    // Normalize path-like plugin specs while we still know which config file declared them.
    // This prevents `./plugin.ts` from being reinterpreted relative to some later merge location.
    config.plugin[i] = await ConfigPlugin.resolvePluginSpec(config.plugin[i], filepath)
  }
  return config
}

type Info = ConfigV1.Info & {
  // plugin_origins is derived state, not a persisted config field. It keeps each winning plugin spec together
  // with the file and scope it came from so later runtime code can make location-sensitive decisions.
  plugin_origins?: ConfigPlugin.Origin[]
}

type State = {
  config: Info
  bundles: Awaited<ReturnType<typeof PluginBundle.capture>>["value"] | undefined
  directories: string[]
  deps: Fiber.Fiber<void>[]
}

export interface Interface {
  readonly get: () => Effect.Effect<Info>
  readonly bundles: () => Effect.Effect<State["bundles"]>
  readonly getGlobal: () => Effect.Effect<Info>
  readonly update: (config: Info) => Effect.Effect<void>
  readonly updateGlobal: (config: Info) => Effect.Effect<{ info: Info; changed: boolean }>
  readonly removeGlobalProvider: (providerID: string) => Effect.Effect<{ info: Info; changed: boolean }>
  readonly invalidate: () => Effect.Effect<void>
  readonly directories: () => Effect.Effect<string[]>
  readonly waitForDependencies: () => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@apexo/Config") {}

export const use = serviceUse(Service)

function globalConfigFile() {
  const candidates = [...[...ConfigPaths.CONFIG_FILES].reverse(), "config.json"].map((file) =>
    path.join(Global.Path.config, file),
  )
  for (const file of candidates) {
    if (existsSync(file)) return file
  }
  // New installs get apexo.jsonc; a legacy global config directory keeps its legacy file name.
  const legacy = path.basename(Global.Path.config) === LEGACY_APP_DIR_NAME
  return path.join(Global.Path.config, `${legacy ? LEGACY_CONFIG_NAME : "apexo"}.jsonc`)
}

function isV1McpMap(value: Record<string, unknown>) {
  return Object.values(value).every((v) => isRecord(v) && (v.type === "local" || v.type === "remote"))
}

function removedV1McpKeys(existing: unknown, next: Record<string, unknown>) {
  if (!isV1McpMap(next)) return []
  const prev = isRecord(existing) && isRecord(existing.mcp) ? existing.mcp : undefined
  if (!prev) return []
  return Object.entries(prev)
    .filter(([k, v]) => !(k in next) && isRecord(v) && (v.type === "local" || v.type === "remote"))
    .map(([k]) => k)
}

function replaceWholesale(path: string[]) {
  return (
    (path.length === 3 && path[0] === "provider" && path[2] === "models") ||
    (path.length === 4 && path[0] === "provider" && path[2] === "options" && path[3] === "headers")
  )
}

function patchJsonc(input: string, patch: unknown, path: string[] = []): string {
  if (!isRecord(patch) || replaceWholesale(path)) {
    const edits = modify(input, path, patch, {
      formattingOptions: {
        insertSpaces: true,
        tabSize: 2,
      },
    })
    return applyEdits(input, edits)
  }

  const next = Object.entries(patch).reduce((result, [key, value]) => patchJsonc(result, value, [...path, key]), input)
  if (path.length === 1 && path[0] === "mcp") {
    const removed = removedV1McpKeys(ConfigParse.jsonc(input, "config.jsonc"), patch)
    return removed.reduce(
      (result, key) =>
        applyEdits(
          result,
          modify(result, ["mcp", key], undefined, {
            formattingOptions: {
              insertSpaces: true,
              tabSize: 2,
            },
          }),
        ),
      next,
    )
  }
  return next
}

function writable(info: Info) {
  const { plugin_origins: _plugin_origins, ...next } = info
  return next
}

function writableGlobal(info: Info) {
  const next = writable(info)
  // When a user changes config from a value back to default in the Desktop app, we don't want to leave a blank `"shell": "",` key
  if ("shell" in next && next.shell === "") return { ...next, shell: undefined }
  return next
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const authSvc = yield* Auth.Service
    const npmSvc = yield* Npm.Service
    const http = yield* HttpClient.HttpClient

    const readConfigFile = (filepath: string) => fs.readFileStringSafe(filepath).pipe(Effect.orDie)

    const decodeConfig = Effect.fnUntraced(function* (input: unknown, source: string) {
      const result = ConfigV2Compat.lower(normalizeLoadedConfig(input), source)
      yield* Effect.forEach(result.diagnostics, (diagnostic) =>
        Effect.logWarning("configuration compatibility diagnostic", {
          source,
          path: diagnostic.path,
          kind: diagnostic.kind,
          action: diagnostic.message,
        }),
      )
      return ConfigParse.schema(ConfigV1.Info, result.value, source)
    })

    const fetchRemoteJson = Effect.fnUntraced(function* <S extends Schema.Top>(
      url: string,
      headers: Record<string, string> | undefined,
      schema: S,
      loginOrigin: string,
    ) {
      const response = yield* HttpClient.filterStatusOk(withTransientReadRetry(http))
        .execute(
          HttpClientRequest.get(url).pipe(HttpClientRequest.acceptJson, HttpClientRequest.setHeaders(headers ?? {})),
        )
        .pipe(
          Effect.catch((error) => Effect.die(new Error(`failed to fetch remote config from ${url}: ${String(error)}`))),
        )
      const body = yield* response.text.pipe(
        Effect.catch((error) => Effect.die(new Error(`failed to read remote config from ${url}: ${String(error)}`))),
      )
      // An auth proxy can answer with an HTML login page at HTTP 200 (passes filterStatusOk); treat it as a re-auth error, not a decode failure.
      const contentType = (response.headers["content-type"] ?? "").toLowerCase()
      if (contentType.includes("html") || /^\s*<!doctype|^\s*<html/i.test(body)) {
        return yield* Effect.die(new RemoteAuthError({ url: loginOrigin, remote: url }))
      }
      return yield* Schema.decodeEffect(Schema.fromJsonString(schema))(body).pipe(
        Effect.catch((error) => Effect.die(new Error(`failed to decode remote config from ${url}: ${String(error)}`))),
      )
    })

    const loadConfig = Effect.fnUntraced(function* (
      text: string,
      options: { path: string } | { dir: string; source: string },
      env?: Record<string, string>,
    ) {
      const source = "path" in options ? options.path : options.source
      const expanded = yield* Effect.promise(() =>
        ConfigVariable.substitute(
          "path" in options
            ? { text, type: "path", path: options.path, env }
            : { text, type: "virtual", ...options, env },
        ),
      )
      const parsed = ConfigParse.jsonc(expanded, source)
      const data = yield* decodeConfig(parsed, source)
      if (!("path" in options)) return data

      yield* Effect.promise(() => resolveLoadedPlugins(data, options.path))
      if (!data.$schema) {
        data.$schema = "https://raw.githubusercontent.com/cluster1900/apexo-code/main/schemas/config.json"
        const updated = text.replace(
          /^\s*\{/,
          '{\n  "$schema": "https://raw.githubusercontent.com/cluster1900/apexo-code/main/schemas/config.json",',
        )
        yield* fs.writeFileString(options.path, updated).pipe(Effect.catch(() => Effect.void))
      } else if (data.$schema === "https://raw.githubusercontent.com/cluster1900/apexo-grok/main/schemas/config.json") {
        data.$schema = "https://raw.githubusercontent.com/cluster1900/apexo-code/main/schemas/config.json"
      }
      return data
    })

    const loadFile = Effect.fnUntraced(function* (filepath: string, env?: Record<string, string>) {
      yield* Effect.logInfo("loading", { path: filepath })
      const text = yield* readConfigFile(filepath)
      if (!text) return {} as Info
      return yield* loadConfig(text, { path: filepath }, env)
    })

    const loadGlobal = Effect.fnUntraced(function* (env?: Record<string, string>) {
      let result: Info = {}
      // Seed the default global config with the schema for editor completion, but avoid writing when the user
      // explicitly routes config through env-provided paths or content.
      if (!Flag.APEXO_CONFIG && !Flag.APEXO_CONFIG_DIR && !Flag.APEXO_CONFIG_CONTENT) {
        const file = globalConfigFile()
        if (!existsSync(file)) {
          yield* fs
            .writeWithDirs(
              file,
              JSON.stringify(
                { $schema: "https://raw.githubusercontent.com/cluster1900/apexo-code/main/schemas/config.json" },
                null,
                2,
              ),
            )
            .pipe(Effect.catch(() => Effect.void))
        }
      }
      result = mergeConfig(result, yield* loadFile(path.join(Global.Path.config, "config.json"), env))
      for (const file of ConfigPaths.CONFIG_FILES) {
        result = mergeConfig(result, yield* loadFile(path.join(Global.Path.config, file), env))
      }

      const legacy = path.join(Global.Path.config, "config")
      if (existsSync(legacy)) {
        yield* Effect.promise(() =>
          import(pathToFileURL(legacy).href, { with: { type: "toml" } })
            .then(async (mod) => {
              const { provider, model, ...rest } = mod.default
              if (provider && model) result.model = `${provider}/${model}`
              result["$schema"] = "https://raw.githubusercontent.com/cluster1900/apexo-code/main/schemas/config.json"
              result = mergeConfig(result, rest)
              await fsNode.writeFile(path.join(Global.Path.config, "config.json"), JSON.stringify(result, null, 2))
              await fsNode.unlink(legacy)
            })
            .catch(() => {}),
        )
      }

      return result
    })

    const [cachedGlobal, invalidateGlobal] = yield* Effect.cachedInvalidateWithTTL(
      loadGlobal().pipe(
        Effect.tapError((error) =>
          Effect.logError("failed to load global config, using defaults", { error: String(error) }),
        ),
        Effect.orElseSucceed((): Info => ({})),
      ),
      Duration.infinity,
    )

    const getGlobal = Effect.fn("Config.getGlobal")(function* () {
      return yield* cachedGlobal
    })

    const ensureGitignore = Effect.fn("Config.ensureGitignore")(function* (dir: string) {
      yield* fs.ensureDir(dir)
      const gitignore = path.join(dir, ".gitignore")
      const hasIgnore = yield* fs.existsSafe(gitignore)
      if (!hasIgnore) {
        yield* fs
          .writeFileString(
            gitignore,
            ["node_modules", "package.json", "package-lock.json", "bun.lock", ".gitignore"].join("\n"),
          )
          .pipe(
            Effect.catchIf(
              (e) => e.reason._tag === "PermissionDenied",
              () => Effect.void,
            ),
          )
      }
    })

    const loadInstanceState = Effect.fn("Config.loadInstanceState")(
      function* (ctx: InstanceContext) {
        const auth = yield* authSvc.all().pipe(Effect.orDie)

        // Commands, hooks and skills must all use the same trusted capture, including on failure.
        const bundles = Flag.APEXO_PURE
          ? undefined
          : yield* Effect.acquireRelease(
              Effect.tryPromise(() => PluginBundle.capture(path.join(Global.Path.data, "plugins"))),
              (capture) => Effect.promise(capture.release),
            ).pipe(
              Effect.map((capture) => capture.value),
              Effect.catch((error) =>
                Effect.logError("failed to load installed plugin bundles", {
                  error: error.cause instanceof Error ? error.cause.message : String(error.cause),
                }).pipe(Effect.as(undefined)),
              ),
            )
        let result: Info = bundles?.config ?? {}
        const authEnv: Record<string, string> = {}

        const pluginScopeForSource = Effect.fnUntraced(function* (source: string) {
          if (source.startsWith("http://") || source.startsWith("https://")) return "global"
          if (source === "APEXO_CONFIG_CONTENT") return "local"
          if (containsPath(source, ctx)) return "local"
          return "global"
        })

        const mergePluginOrigins = Effect.fnUntraced(function* (
          source: string,
          // mergePluginOrigins receives raw Specs from one config source, before provenance for this merge step
          // is attached.
          list: ConfigPluginV1.Spec[] | undefined,
          // Scope can be inferred from the source path, but some callers already know whether the config should
          // behave as global or local and can pass that explicitly.
          kind?: ConfigPlugin.Scope,
        ) {
          if (!list?.length) return
          const hit = kind ?? (yield* pluginScopeForSource(source))
          // Merge newly seen plugin origins with previously collected ones, then dedupe by plugin identity while
          // keeping the winning source/scope metadata for downstream installs, writes, and diagnostics.
          const plugins = ConfigPlugin.deduplicatePluginOrigins([
            ...(result.plugin_origins ?? []),
            ...list.map((spec) => ({ spec, source, scope: hit })),
          ])
          result.plugin = plugins.map((item) => item.spec)
          result.plugin_origins = plugins
        })

        const merge = (source: string, next: Info, kind?: ConfigPlugin.Scope) => {
          result = mergeConfigConcatArrays(result, next)
          return mergePluginOrigins(source, next.plugin, kind)
        }

        for (const [key, value] of Object.entries(auth)) {
          if (value.type === "wellknown") {
            const url = key.replace(/\/+$/, "")
            authEnv[value.key] = value.token
            const wellknownURL = `${url}/.well-known/apexo`
            yield* Effect.logDebug("fetching remote config", { url: wellknownURL })
            const wellknown = yield* fetchRemoteJson(wellknownURL, undefined, ConfigV1.WellKnown, url)
            const remote = yield* Effect.promise(() =>
              substituteWellKnownRemoteConfig({
                value: wellknown.remote_config,
                dir: url,
                source: wellknownURL,
                env: authEnv,
              }),
            )
            const fetchedConfig = remote
              ? yield* Effect.gen(function* () {
                  yield* Effect.logDebug("fetching remote config", { url: remote.url })
                  const data = yield* fetchRemoteJson(remote.url, remote.headers, Schema.Json, url)
                  if (isRecord(data) && isRecord(data.config)) return data.config
                  if (isRecord(data)) return data
                  return yield* Effect.die(
                    new Error(`failed to decode remote config from ${remote.url}: expected object`),
                  )
                })
              : {}
            const remoteConfig = mergeConfig(isRecord(wellknown.config) ? wellknown.config : {}, fetchedConfig)
            if (!remoteConfig.$schema)
              remoteConfig.$schema = "https://raw.githubusercontent.com/cluster1900/apexo-code/main/schemas/config.json"
            const source = wellknownURL
            const next = yield* loadConfig(
              JSON.stringify(remoteConfig),
              {
                dir: path.dirname(source),
                source,
              },
              authEnv,
            )
            yield* merge(source, next, "global")
            yield* Effect.logDebug("loaded remote config from well-known", { url })
          }
        }

        const global = Object.keys(authEnv).length ? yield* loadGlobal(authEnv) : yield* getGlobal()
        yield* merge(Global.Path.config, global, "global")

        if (Flag.APEXO_CONFIG) {
          yield* merge(Flag.APEXO_CONFIG, yield* loadFile(Flag.APEXO_CONFIG, authEnv))
          yield* Effect.logDebug("loaded custom config", { path: Flag.APEXO_CONFIG })
        }

        if (!Flag.APEXO_DISABLE_PROJECT_CONFIG) {
          for (const file of yield* ConfigPaths.files(ConfigPaths.CONFIG_NAMES, ctx.directory, ctx.worktree).pipe(
            Effect.orDie,
          )) {
            yield* merge(file, yield* loadFile(file, authEnv), "local")
          }
        }

        result.agent = result.agent || {}
        result.mode = result.mode || {}
        result.plugin = result.plugin || []

        const directories = yield* ConfigPaths.directories(ctx.directory, ctx.worktree)

        if (Flag.APEXO_CONFIG_DIR) {
          yield* Effect.logDebug("loading config from APEXO_CONFIG_DIR", { path: Flag.APEXO_CONFIG_DIR })
        }

        const deps: Fiber.Fiber<void>[] = []
        const dirsWithPlugins = new Set<string>()

        for (const dir of directories) {
          if (ConfigPaths.isConfigDir(dir) || dir === Flag.APEXO_CONFIG_DIR) {
            for (const file of ConfigPaths.CONFIG_FILES) {
              const source = path.join(dir, file)
              yield* Effect.logDebug(`loading config from ${source}`)
              yield* merge(source, yield* loadFile(source, authEnv))
              result.agent ??= {}
              result.mode ??= {}
              result.plugin ??= []
            }
          }

          yield* ensureGitignore(dir).pipe(Effect.orDie)

          result.command = mergeDeep(result.command ?? {}, yield* Effect.promise(() => ConfigCommand.load(dir)))
          result.agent = mergeDeep(result.agent ?? {}, yield* Effect.promise(() => ConfigAgent.load(dir)))
          result.agent = mergeDeep(result.agent ?? {}, yield* Effect.promise(() => ConfigAgent.loadMode(dir)))
          // Auto-discovered plugins under `.apexo/plugin(s)` are already local files, so ConfigPlugin.load
          // returns normalized Specs and we only need to attach origin metadata here.
          const list = yield* Effect.promise(() => ConfigPlugin.load(dir))
          if (list.length > 0) dirsWithPlugins.add(dir)
          yield* mergePluginOrigins(dir, list)
        }

        if (process.env.APEXO_CONFIG_CONTENT) {
          const source = "APEXO_CONFIG_CONTENT"
          const next = yield* loadConfig(process.env.APEXO_CONFIG_CONTENT, {
            dir: ctx.directory,
            source,
          })
          yield* merge(source, next, "local")
          yield* Effect.logDebug("loaded custom config from APEXO_CONFIG_CONTENT")
        }

        const managedDir = ConfigManaged.managedConfigDir()
        if (existsSync(managedDir)) {
          for (const file of ConfigPaths.CONFIG_FILES) {
            const source = path.join(managedDir, file)
            yield* merge(source, yield* loadFile(source), "global")
          }
        }

        // macOS managed preferences (.mobileconfig deployed via MDM) override everything
        const managed = yield* Effect.promise(() => ConfigManaged.readManagedPreferences())
        if (managed) {
          result = mergeConfigConcatArrays(
            result,
            yield* loadConfig(managed.text, {
              dir: path.dirname(managed.source),
              source: managed.source,
            }),
          )
        }

        const localPluginFiles = (result.plugin_origins ?? []).flatMap((item) => {
          const file = localPluginPath(ConfigPlugin.pluginSpecifier(item.spec))
          return file ? [file] : []
        })

        // Only install config-scoped JS/TS dependencies when a directory actually contains
        // local plugins, custom tools, or a package.json; Arborist reify against npm blocks the
        // event loop and pollutes non-plugin config directories (e.g. sandbox.toml, skills).
        for (const dir of directories) {
          const hasPlugins = dirsWithPlugins.has(dir) || localPluginFiles.some((file) => isPathWithinDir(dir, file))
          const hasPackage = hasPlugins ? false : yield* fs.existsSafe(path.join(dir, "package.json"))
          const hasTools =
            hasPlugins || hasPackage
              ? false
              : (yield* Effect.promise(() =>
                  Glob.scan("{tool,tools}/*.{js,ts}", { cwd: dir, dot: true, symlink: true }).catch(() => []),
                )).length > 0
          if (!hasPlugins && !hasPackage && !hasTools) continue

          const dep = yield* npmSvc
            .install(dir, {
              add: [
                {
                  name: "@apexo/plugin",
                  version: InstallationLocal ? PLUGIN_SDK_NPM_SPEC : `${PLUGIN_SDK_NPM_SPEC}@${InstallationVersion}`,
                },
              ],
            })
            .pipe(
              Effect.exit,
              Effect.tap((exit) =>
                Exit.isFailure(exit)
                  ? Effect.logWarning("background dependency install failed", { dir, error: String(exit.cause) })
                  : Effect.void,
              ),
              Effect.asVoid,
              Effect.forkDetach,
            )
          deps.push(dep)
        }

        for (const [name, mode] of Object.entries(result.mode ?? {})) {
          result.agent = mergeDeep(result.agent ?? {}, {
            [name]: {
              ...mode,
              mode: "primary" as const,
            },
          })
        }

        if (Flag.APEXO_PERMISSION) {
          try {
            result.permission = mergeDeep(result.permission ?? {}, JSON.parse(Flag.APEXO_PERMISSION))
          } catch (err) {
            yield* Effect.logWarning("APEXO_PERMISSION contains invalid JSON, skipping", { err })
          }
        }

        if (result.tools) {
          const perms: Record<string, ConfigPermissionV1.Action> = {}
          for (const [tool, enabled] of Object.entries(result.tools)) {
            const action: ConfigPermissionV1.Action = enabled ? "allow" : "deny"
            if (tool === "write" || tool === "edit" || tool === "patch") {
              perms.edit = action
              continue
            }
            perms[tool] = action
          }
          result.permission = mergeDeep(perms, result.permission ?? {})
        }

        if (!result.username) {
          try {
            result.username = os.userInfo().username || "user"
          } catch (err) {
            yield* Effect.logWarning("failed to read system username, using fallback", { err })
            result.username = "user"
          }
        }

        if (Flag.APEXO_DISABLE_AUTOCOMPACT) {
          result.compaction = { ...result.compaction, auto: false }
        }
        if (Flag.APEXO_DISABLE_PRUNE) {
          result.compaction = { ...result.compaction, prune: false }
        }

        return {
          config: result,
          bundles,
          directories,
          deps,
        }
      },
      Effect.provideService(FSUtil.Service, fs),
    )

    const state = yield* InstanceState.make<State>(
      Effect.fn("Config.state")(function* (ctx) {
        const parent = yield* Scope.Scope
        const scope = yield* Scope.fork(parent)
        return yield* Scope.provide(loadInstanceState(ctx), scope).pipe(
          Effect.onExit((exit) => (Exit.isFailure(exit) ? Scope.close(scope, exit) : Effect.void)),
          Effect.orDie,
        )
      }),
      "leases",
    )

    const get = Effect.fn("Config.get")(function* () {
      return yield* InstanceState.use(state, (s) => s.config)
    })

    const directories = Effect.fn("Config.directories")(function* () {
      return yield* InstanceState.use(state, (s) => s.directories)
    })

    const waitForDependencies = Effect.fn("Config.waitForDependencies")(function* () {
      yield* InstanceState.useEffect(state, (s) =>
        Effect.forEach(s.deps, Fiber.join, { concurrency: "unbounded" }).pipe(Effect.asVoid),
      )
    })

    const update = Effect.fn("Config.update")(function* (config: Info) {
      const dir = yield* InstanceState.directory
      const jsonc = path.join(dir, "apexo.jsonc")
      const file = (yield* fs.existsSafe(jsonc)) ? jsonc : path.join(dir, "apexo.json")
      const existing = yield* loadFile(file)
      const text = yield* readConfigFile(file)
      const original = text ? ConfigParse.jsonc(text, file) : writable(existing)
      yield* fs
        .writeFileString(
          file,
          file.endsWith(".jsonc")
            ? patchJsonc(text ?? "{}", writable(config))
            : JSON.stringify(mergeDeep(isRecord(original) ? original : writable(existing), writable(config)), null, 2),
        )
        .pipe(Effect.orDie)
    })

    const invalidate = Effect.fn("Config.invalidate")(function* () {
      yield* invalidateGlobal
    })

    const updateGlobal = Effect.fn("Config.updateGlobal")(function* (config: Info) {
      const file = globalConfigFile()
      const before = (yield* readConfigFile(file)) ?? "{}"
      const patch = writableGlobal(config)

      let next: Info
      let changed: boolean
      if (!file.endsWith(".jsonc")) {
        const existing = ConfigParse.jsonc(before, file)
        ConfigParse.schema(ConfigV1.Info, ConfigV2Compat.lower(normalizeLoadedConfig(existing), file).value, file)
        const merged = mergeDeep(isRecord(existing) ? existing : {}, patch)
        if ("provider" in patch && isRecord(patch.provider) && isRecord(merged.provider)) {
          for (const [providerID, nextProvider] of Object.entries(patch.provider)) {
            if (!isRecord(nextProvider) || !isRecord(merged.provider[providerID])) continue
            if ("models" in nextProvider && isRecord(nextProvider.models)) {
              merged.provider[providerID].models = nextProvider.models
            }
            if (
              "options" in nextProvider &&
              isRecord(nextProvider.options) &&
              "headers" in nextProvider.options &&
              isRecord(nextProvider.options.headers) &&
              isRecord(merged.provider[providerID].options)
            ) {
              merged.provider[providerID].options.headers = nextProvider.options.headers
            }
          }
        }
        if ("mcp" in patch && isRecord(patch.mcp) && isRecord(merged.mcp)) {
          for (const key of removedV1McpKeys(existing, patch.mcp)) {
            delete merged.mcp[key]
          }
        }
        const serialized = JSON.stringify(merged, null, 2)
        next = yield* decodeConfig(merged, file)
        changed = serialized !== before
        if (changed) yield* fs.writeFileString(file, serialized).pipe(Effect.orDie)
      } else {
        const updated = patchJsonc(before, patch)
        next = yield* decodeConfig(ConfigParse.jsonc(updated, file), file)
        changed = updated !== before
        if (changed) yield* fs.writeFileString(file, updated).pipe(Effect.orDie)
      }

      if (changed) yield* invalidate()
      return { info: next, changed }
    })

    const removeGlobalProvider = Effect.fn("Config.removeGlobalProvider")(function* (providerID: string) {
      const file = globalConfigFile()
      const before = (yield* readConfigFile(file)) ?? "{}"
      const parsed = ConfigParse.jsonc(before, file)
      const existing = isRecord(parsed) ? parsed : {}
      const hasProvider = isRecord(existing.provider) && providerID in existing.provider
      const disabledChanged =
        Array.isArray(existing.disabled_providers) && existing.disabled_providers.includes(providerID)
      const enabledChanged =
        Array.isArray(existing.enabled_providers) && existing.enabled_providers.includes(providerID)
      if (!hasProvider && !disabledChanged && !enabledChanged) {
        return { info: yield* decodeConfig(existing, file), changed: false }
      }
      const disabled = disabledChanged
        ? (existing.disabled_providers as unknown[]).filter(
            (id): id is string => typeof id === "string" && id !== providerID,
          )
        : undefined
      const enabled = enabledChanged
        ? (existing.enabled_providers as unknown[]).filter(
            (id): id is string => typeof id === "string" && id !== providerID,
          )
        : undefined

      let next: Info
      let changed: boolean
      if (!file.endsWith(".jsonc")) {
        const copy: Record<string, unknown> = { ...existing }
        if (hasProvider && isRecord(copy.provider)) {
          const rest = Object.fromEntries(Object.entries(copy.provider).filter(([id]) => id !== providerID))
          if (Object.keys(rest).length > 0) copy.provider = rest
          else delete copy.provider
        }
        if (disabled !== undefined) copy.disabled_providers = disabled
        if (enabled !== undefined) copy.enabled_providers = enabled
        const serialized = JSON.stringify(copy, null, 2)
        next = yield* decodeConfig(copy, file)
        changed = serialized !== before
        if (changed) yield* fs.writeFileString(file, serialized).pipe(Effect.orDie)
      } else {
        const formattingOptions = { insertSpaces: true, tabSize: 2 }
        let updated = before
        if (hasProvider) {
          updated = applyEdits(updated, modify(updated, ["provider", providerID], undefined, { formattingOptions }))
        }
        if (disabled !== undefined) {
          updated = applyEdits(updated, modify(updated, ["disabled_providers"], disabled, { formattingOptions }))
        }
        if (enabled !== undefined) {
          updated = applyEdits(updated, modify(updated, ["enabled_providers"], enabled, { formattingOptions }))
        }
        next = yield* decodeConfig(ConfigParse.jsonc(updated, file), file)
        changed = updated !== before
        if (changed) yield* fs.writeFileString(file, updated).pipe(Effect.orDie)
      }

      if (changed) yield* invalidate()
      return { info: next, changed }
    })

    return Service.of({
      get,
      bundles: () => InstanceState.use(state, (s) => s.bundles),
      getGlobal,
      update,
      updateGlobal,
      removeGlobalProvider,
      invalidate,
      directories,
      waitForDependencies,
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [FSUtil.node, Auth.node, Env.node, Npm.node, httpClient],
})

function localPluginPath(spec: string) {
  if (!spec.startsWith("file://")) return undefined
  try {
    return fileURLToPath(spec)
  } catch {
    return undefined
  }
}

function isPathWithinDir(dir: string, file: string) {
  if (FSUtil.contains(dir, file)) return true
  try {
    return FSUtil.contains(FSUtil.resolve(dir), FSUtil.resolve(file))
  } catch {
    return false
  }
}

export * as Config from "./config"
