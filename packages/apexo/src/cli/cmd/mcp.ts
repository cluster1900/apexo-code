import { cmd } from "./cmd"
import { McpServeCommand } from "./mcp-serve"
import { CliError, effectCmd, fail } from "../effect-cmd"
import { Cause, Effect } from "effect"
import * as prompts from "@clack/prompts"
import { UI } from "../ui"
import { Config } from "@apexo/core/config"
import type { ConfigMCP } from "@apexo/core/config/mcp"
import { Location } from "@apexo/core/location"
import { MCP } from "@apexo/core/mcp"
import { McpOAuth } from "@apexo/core/mcp-oauth"
import { McpOAuthStore } from "@apexo/core/mcp-oauth-store"
import { Global } from "@apexo/core/global"
import { LEGACY_APP_DIR_NAME, LEGACY_CONFIG_DIR, LEGACY_CONFIG_NAME } from "@apexo/core/legacy-compat"
import { rm } from "node:fs/promises"
import path from "path"
import { modify, applyEdits, parse } from "jsonc-parser"
import { Filesystem } from "@/util/filesystem"

type McpServerConfig = typeof ConfigMCP.Server.Type

function configuredServers(entries: readonly Config.Entry[]) {
  const servers: Record<string, McpServerConfig> = {}
  for (const entry of entries) {
    if (entry.type !== "document") continue
    for (const [name, cfg] of Object.entries(entry.info.mcp?.servers ?? {})) {
      servers[name] = cfg
    }
  }
  return Object.entries(servers)
}

function isRemoteOAuth(server: McpServerConfig): server is ConfigMCP.Remote {
  return server.type === "remote" && server.oauth !== false
}

function getAuthStatusIcon(status: "authenticated" | "expired" | "not_authenticated"): string {
  if (status === "authenticated") return "✓"
  if (status === "expired") return "⚠"
  return "✗"
}

function getAuthStatusText(status: "authenticated" | "expired" | "not_authenticated"): string {
  if (status === "authenticated") return "authenticated"
  if (status === "expired") return "expired"
  return "not authenticated"
}

async function resolveConfigPath(baseDir: string, global = false) {
  const legacy = [`${LEGACY_CONFIG_NAME}.json`, `${LEGACY_CONFIG_NAME}.jsonc`]
  const candidates = [
    path.join(baseDir, "apexo.json"),
    path.join(baseDir, "apexo.jsonc"),
    ...legacy.map((file) => path.join(baseDir, file)),
  ]

  if (!global) {
    candidates.push(
      path.join(baseDir, ".apexo", "apexo.json"),
      path.join(baseDir, ".apexo", "apexo.jsonc"),
      ...legacy.map((file) => path.join(baseDir, LEGACY_CONFIG_DIR, file)),
    )
  }

  for (const candidate of candidates) {
    if (await Filesystem.exists(candidate)) {
      return candidate
    }
  }

  return global && path.basename(baseDir) === LEGACY_APP_DIR_NAME ? candidates[2]! : candidates[0]!
}

async function addMcpToConfig(name: string, mcpConfig: Record<string, unknown>, configPath: string) {
  let text = "{}"
  if (await Filesystem.exists(configPath)) {
    const existing = await Filesystem.readText(configPath)
    if (existing.trim()) text = existing
  }

  const edits = modify(text, ["mcp", name], mcpConfig, {
    formattingOptions: { tabSize: 2, insertSpaces: true },
  })
  const result = applyEdits(text, edits)

  await Filesystem.write(configPath, result)
  return configPath
}

async function removeMcpFromConfig(name: string, configPath: string) {
  if (!(await Filesystem.exists(configPath))) return false
  const text = await Filesystem.readText(configPath)
  if (!text.trim()) return false
  const parsed = parse(text, [], { allowTrailingComma: true })
  if (!parsed || typeof parsed !== "object" || !("mcp" in parsed) || !parsed.mcp || typeof parsed.mcp !== "object") {
    return false
  }
  const mcpObj = parsed.mcp as Record<string, unknown>
  const keyPath =
    name in mcpObj
      ? ["mcp", name]
      : mcpObj.servers && typeof mcpObj.servers === "object" && name in (mcpObj.servers as Record<string, unknown>)
        ? ["mcp", "servers", name]
        : undefined
  if (!keyPath) return false
  const edits = modify(text, keyPath, undefined, {
    formattingOptions: { tabSize: 2, insertSpaces: true },
  })
  if (edits.length === 0) return false
  const next = applyEdits(text, edits)
  if (next === text) return false
  await Filesystem.write(configPath, next)
  return true
}

export const McpCommand = cmd({
  command: "mcp",
  describe: "manage MCP (Model Context Protocol) servers",
  builder: (yargs) =>
    yargs
      .command(McpAddCommand)
      .command(McpRemoveCommand)
      .command(McpListCommand)
      .command(McpAuthCommand)
      .command(McpLogoutCommand)
      .command(McpDebugCommand)
      .command(McpServeCommand)
      .demandCommand(),
  async handler() {},
})

export const McpListCommand = effectCmd({
  command: "list",
  aliases: ["ls"],
  describe: "list MCP servers and their status",
  handler: Effect.fn("Cli.mcp.list")(function* () {
    UI.empty()
    prompts.intro("MCP Servers")

    const cfgSvc = yield* Config.Service
    const mcp = yield* MCP.Service
    const servers = configuredServers(yield* cfgSvc.entries())
    const statuses = yield* mcp.status

    if (servers.length === 0) {
      prompts.log.warn("No MCP servers configured")
      prompts.outro("Add servers with: apexo mcp add")
      return
    }

    for (const [name, serverConfig] of servers) {
      const status = statuses[name]
      let statusIcon = "○"
      let statusText = "not initialized"
      let hint = ""

      if (status) {
        if (status.status === "connected") {
          statusIcon = "✓"
          statusText = "connected"
          if (status.authentication?.credentials === "available") hint = " (OAuth)"
        } else if (status.status === "disabled") {
          statusIcon = "○"
          statusText = "disabled"
        } else if (status.status === "needs_auth") {
          statusIcon = "⚠"
          statusText = "needs authentication"
        } else if (status.status === "failed") {
          statusIcon = "✗"
          statusText = "failed"
          hint = "\n    " + status.error
        } else {
          statusIcon = "○"
          statusText = status.status
        }
      }

      const typeHint = serverConfig.type === "remote" ? serverConfig.url : serverConfig.command.join(" ")
      prompts.log.info(
        `${statusIcon} ${name} ${UI.Style.TEXT_DIM}${statusText}${hint}\n    ${UI.Style.TEXT_DIM}${typeHint}`,
      )
    }

    prompts.outro(`${servers.length} server(s)`)
  }),
})

export const McpAuthCommand = effectCmd({
  command: "auth [name]",
  describe: "authenticate with an OAuth-enabled MCP server",
  builder: (yargs) =>
    yargs
      .positional("name", {
        describe: "name of the MCP server",
        type: "string",
      })
      .command(McpAuthListCommand),
  handler: Effect.fn("Cli.mcp.auth")(function* (args) {
    UI.empty()
    prompts.intro("MCP OAuth Authentication")

    const cfgSvc = yield* Config.Service
    const mcp = yield* MCP.Service
    const allServers = configuredServers(yield* cfgSvc.entries())
    const oauthList = allServers.filter((entry): entry is [string, ConfigMCP.Remote] => isRemoteOAuth(entry[1]))
    const statuses = yield* mcp.status

    if (oauthList.length === 0) {
      prompts.log.warn("No OAuth-capable MCP servers configured")
      prompts.outro("Done")
      return
    }

    let serverName = args.name
    if (!serverName) {
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        return yield* fail("MCP server name is required in non-interactive mode.")
      }
      const options = oauthList.map(([name, cfg]) => {
        const stored = statuses[name]?.authentication?.credentials === "available"
        const authStatus = stored ? "authenticated" : "not_authenticated"
        return {
          label: `${getAuthStatusIcon(authStatus)} ${name} (${getAuthStatusText(authStatus)})`,
          value: name,
          hint: cfg.url,
        }
      })
      const selected = yield* Effect.promise(() =>
        prompts.select({
          message: "Select MCP server to authenticate",
          options,
        }),
      )
      if (prompts.isCancel(selected)) return yield* Effect.die(new UI.CancelledError())
      serverName = selected
    }

    const match = oauthList.find(([name]) => name === serverName)
    if (!match) {
      prompts.log.error(`MCP server ${serverName} is not an OAuth-capable remote server`)
      prompts.outro("Done")
      return
    }

    const spinner = prompts.spinner()
    spinner.start("Starting OAuth flow...")
    const started = yield* mcp.authStart(serverName).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          spinner.stop("Authentication failed", 1)
          const error = Cause.squash(cause)
          prompts.log.error(error instanceof Error ? error.message : String(error))
          return undefined
        }),
      ),
    )
    if (!started) {
      prompts.outro("Done")
      return
    }
    spinner.stop("Authorize in your browser:")
    prompts.log.info(started.authorizationUrl)
    spinner.start("Waiting for authorization...")
    const deadline = Date.now() + 300_000
    while (Date.now() < deadline) {
      yield* Effect.sleep("500 millis")
      const next = (yield* mcp.status)[serverName]
      if (next?.status === "connected") {
        spinner.stop("Authentication successful!")
        prompts.outro("Done")
        return
      }
      if (next?.authentication?.flow?.phase === "failed") {
        spinner.stop("Authentication failed", 1)
        if (next.authentication.flow.error) prompts.log.error(next.authentication.flow.error)
        prompts.outro("Done")
        return
      }
    }
    yield* mcp.authCancel(serverName, started.id).pipe(Effect.catch(() => Effect.void))
    spinner.stop("Authentication timed out", 1)
    prompts.outro("Done")
  }),
})

export const McpAuthListCommand = effectCmd({
  command: "list",
  aliases: ["ls"],
  describe: "list OAuth-capable MCP servers and their auth status",
  handler: Effect.fn("Cli.mcp.auth.list")(function* () {
    UI.empty()
    prompts.intro("MCP OAuth Status")

    const cfgSvc = yield* Config.Service
    const mcp = yield* MCP.Service
    const servers = configuredServers(yield* cfgSvc.entries()).filter((entry): entry is [string, ConfigMCP.Remote] =>
      isRemoteOAuth(entry[1]),
    )
    const statuses = yield* mcp.status

    if (servers.length === 0) {
      prompts.log.warn("No OAuth-capable MCP servers configured")
      prompts.outro("Done")
      return
    }

    for (const [name, serverConfig] of servers) {
      const authStatus =
        statuses[name]?.authentication?.credentials === "available" ? "authenticated" : "not_authenticated"
      prompts.log.info(
        `${getAuthStatusIcon(authStatus)} ${name} ${UI.Style.TEXT_DIM}${getAuthStatusText(authStatus)}\n    ${UI.Style.TEXT_DIM}${serverConfig.url}`,
      )
    }

    prompts.outro(`${servers.length} OAuth-capable server(s)`)
  }),
})

export const McpLogoutCommand = effectCmd({
  command: "logout [name]",
  describe: "remove OAuth credentials for an MCP server",
  builder: (yargs) =>
    yargs.positional("name", {
      describe: "name of the MCP server",
      type: "string",
    }),
  handler: Effect.fn("Cli.mcp.logout")(function* (args) {
    UI.empty()
    prompts.intro("MCP OAuth Logout")

    const cfgSvc = yield* Config.Service
    const location = yield* Location.Service
    const global = yield* Global.Service
    const servers = configuredServers(yield* cfgSvc.entries()).filter((entry): entry is [string, ConfigMCP.Remote] =>
      isRemoteOAuth(entry[1]),
    )

    if (servers.length === 0) {
      prompts.log.warn("No OAuth-capable MCP servers configured")
      prompts.outro("Done")
      return
    }

    let serverName = args.name
    if (!serverName) {
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        return yield* fail("MCP server name is required in non-interactive mode.")
      }
      const selected = yield* Effect.promise(() =>
        prompts.select({
          message: "Select MCP server to logout",
          options: servers.map(([name, cfg]) => ({ label: name, value: name, hint: cfg.url })),
        }),
      )
      if (prompts.isCancel(selected)) return yield* Effect.die(new UI.CancelledError())
      serverName = selected
    }

    const match = servers.find(([name]) => name === serverName)
    if (!match) {
      prompts.log.error(`No OAuth server found for: ${serverName}`)
      prompts.outro("Done")
      return
    }

    const identity = McpOAuth.identity({ directory: location.directory, workspaceID: location.workspaceID }, match[0], match[1])
    yield* Effect.promise(() => rm(McpOAuthStore.file(global.data, identity), { force: true }))
    prompts.log.success(`Removed OAuth credentials for ${serverName}`)
    prompts.outro("Done")
  }),
})

export const McpRemoveCommand = effectCmd({
  command: "remove <name>",
  aliases: ["rm", "delete"],
  describe: "remove an MCP server",
  builder: (yargs) =>
    yargs.positional("name", {
      describe: "name of the MCP server to remove",
      type: "string",
      demandOption: true,
    }),
  handler: Effect.fn("Cli.mcp.remove")(function* (args) {
    const location = yield* Location.Service
    const [projectConfigPath, globalConfigPath] = yield* Effect.promise(() =>
      Promise.all([resolveConfigPath(location.project.directory), resolveConfigPath(Global.Path.config, true)]),
    )
    const removedProject = yield* Effect.promise(() => removeMcpFromConfig(args.name, projectConfigPath))
    const removedGlobal = yield* Effect.promise(() => removeMcpFromConfig(args.name, globalConfigPath))
    if (!removedProject && !removedGlobal) {
      return yield* fail(`MCP server not found: ${args.name}`)
    }
    const targetPath = removedProject ? projectConfigPath : globalConfigPath
    prompts.log.success(`MCP server "${args.name}" removed from ${targetPath}`)
  }),
})

export const McpAddCommand = effectCmd({
  command: "add [name]",
  describe: "add an MCP server",
  builder: (yargs) =>
    yargs
      .positional("name", {
        describe: "name of the MCP server",
        type: "string",
      })
      .option("url", {
        describe: "URL for a remote MCP server",
        type: "string",
      })
      .option("env", {
        describe: "environment variable for a local MCP server (KEY=VALUE)",
        type: "string",
        array: true,
      })
      .option("header", {
        describe: "HTTP header for a remote MCP server (KEY=VALUE)",
        type: "string",
        array: true,
      }),
  handler: Effect.fn("Cli.mcp.add")(function* (args) {
    const location = yield* Location.Service
    yield* Effect.tryPromise({
      try: async () => {
        const command = args["--"] ?? []
        if (!args.name && (args.url || args.env?.length || args.header?.length || command.length)) {
          throw new CliError({ message: "A server name is required for non-interactive MCP configuration" })
        }
        if (args.name) {
          if (!!args.url === !!command.length) {
            throw new CliError({ message: "Provide either --url <url> or a command after --" })
          }
          if (args.url && !URL.canParse(args.url)) {
            throw new CliError({ message: `Invalid URL: ${args.url}` })
          }
          if (args.url && args.env?.length) {
            throw new CliError({ message: "--env is only valid for local MCP servers" })
          }
          if (command.length && args.header?.length) {
            throw new CliError({ message: "--header is only valid for remote MCP servers" })
          }

          const entries = (values: string[], kind: string) =>
            Object.fromEntries(
              values.map((entry) => {
                const index = entry.indexOf("=")
                if (index < 1) throw new CliError({ message: `Invalid ${kind}: ${entry}. Expected KEY=VALUE` })
                return [entry.slice(0, index), entry.slice(index + 1)]
              }),
            )
          const environment = entries(args.env ?? [], "environment variable")
          const headers = entries(args.header ?? [], "HTTP header")
          const mcpConfig = args.url
            ? {
                type: "remote",
                url: args.url,
                ...(Object.keys(headers).length ? { headers } : {}),
              }
            : {
                type: "local",
                command,
                ...(Object.keys(environment).length ? { environment } : {}),
              }

          const configPath = await resolveConfigPath(Global.Path.config, true)
          await addMcpToConfig(args.name, mcpConfig, configPath)
          prompts.log.success(`MCP server "${args.name}" added to ${configPath}`)
          return
        }

        if (!process.stdin.isTTY || !process.stdout.isTTY) {
          throw new CliError({
            message: "Interactive MCP configuration requires a TTY. Provide <name> and --url or -- <command>.",
          })
        }

        UI.empty()
        prompts.intro("Add MCP server")

        const [projectConfigPath, globalConfigPath] = await Promise.all([
          resolveConfigPath(location.project.directory),
          resolveConfigPath(Global.Path.config, true),
        ])

        let configPath = globalConfigPath
        if (location.vcs?.type === "git") {
          const scopeResult = await prompts.select({
            message: "Location",
            options: [
              { label: "Current project", value: projectConfigPath, hint: projectConfigPath },
              { label: "Global", value: globalConfigPath, hint: globalConfigPath },
            ],
          })
          if (prompts.isCancel(scopeResult)) throw new UI.CancelledError()
          configPath = scopeResult
        }

        const name = await prompts.text({
          message: "Enter MCP server name",
          validate: (x) => (x && x.length > 0 ? undefined : "Required"),
        })
        if (prompts.isCancel(name)) throw new UI.CancelledError()

        const type = await prompts.select({
          message: "Select MCP server type",
          options: [
            { label: "Local", value: "local", hint: "Run a local command" },
            { label: "Remote", value: "remote", hint: "Connect to a remote URL" },
          ],
        })
        if (prompts.isCancel(type)) throw new UI.CancelledError()

        if (type === "local") {
          const cmdText = await prompts.text({
            message: "Enter command to run",
            placeholder: "e.g., npx -y @modelcontextprotocol/server-filesystem",
            validate: (x) => (x && x.length > 0 ? undefined : "Required"),
          })
          if (prompts.isCancel(cmdText)) throw new UI.CancelledError()
          await addMcpToConfig(name, { type: "local", command: cmdText.split(" ") }, configPath)
          prompts.log.success(`MCP server "${name}" added to ${configPath}`)
          prompts.outro("MCP server added successfully")
          return
        }

        const url = await prompts.text({
          message: "Enter MCP server URL",
          placeholder: "e.g., https://example.com/mcp",
          validate: (x) => {
            if (!x) return "Required"
            return URL.canParse(x) ? undefined : "Invalid URL"
          },
        })
        if (prompts.isCancel(url)) throw new UI.CancelledError()

        const useOAuth = await prompts.confirm({
          message: "Does this server require OAuth authentication?",
          initialValue: false,
        })
        if (prompts.isCancel(useOAuth)) throw new UI.CancelledError()

        const mcpConfig: Record<string, unknown> = { type: "remote", url }
        if (useOAuth) {
          const hasClientId = await prompts.confirm({
            message: "Do you have a pre-registered client ID?",
            initialValue: false,
          })
          if (prompts.isCancel(hasClientId)) throw new UI.CancelledError()
          if (hasClientId) {
            const clientId = await prompts.text({
              message: "Enter client ID",
              validate: (x) => (x && x.length > 0 ? undefined : "Required"),
            })
            if (prompts.isCancel(clientId)) throw new UI.CancelledError()
            const hasSecret = await prompts.confirm({
              message: "Do you have a client secret?",
              initialValue: false,
            })
            if (prompts.isCancel(hasSecret)) throw new UI.CancelledError()
            let clientSecret: string | undefined
            if (hasSecret) {
              const secret = await prompts.password({ message: "Enter client secret" })
              if (prompts.isCancel(secret)) throw new UI.CancelledError()
              clientSecret = secret
            }
            mcpConfig.oauth = { client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}) }
          } else {
            mcpConfig.oauth = {}
          }
        }

        await addMcpToConfig(name, mcpConfig, configPath)
        prompts.log.success(`MCP server "${name}" added to ${configPath}`)
        prompts.outro("MCP server added successfully")
      },
      catch: (err) => {
        if (err instanceof CliError || err instanceof UI.CancelledError) return err
        return new CliError({ message: err instanceof Error ? err.message : String(err) })
      },
    }).pipe(
      Effect.catchIf(
        (err): err is UI.CancelledError => err instanceof UI.CancelledError,
        (err) => Effect.die(err),
      ),
    )
  }),
})

export const McpDebugCommand = effectCmd({
  command: "debug <name>",
  describe: "debug OAuth connection for an MCP server",
  builder: (yargs) =>
    yargs.positional("name", {
      describe: "name of the MCP server",
      type: "string",
      demandOption: true,
    }),
  handler: Effect.fn("Cli.mcp.debug")(function* (args) {
    UI.empty()
    prompts.intro("MCP OAuth Debug")

    const cfgSvc = yield* Config.Service
    const mcp = yield* MCP.Service
    const servers = Object.fromEntries(configuredServers(yield* cfgSvc.entries()))
    const serverConfig = servers[args.name]

    if (!serverConfig) {
      prompts.log.error(`MCP server not found: ${args.name}`)
      prompts.outro("Done")
      process.exitCode = 1
      return
    }
    if (serverConfig.type !== "remote") {
      prompts.log.error(`MCP server ${args.name} is not a remote server`)
      prompts.outro("Done")
      process.exitCode = 1
      return
    }
    if (serverConfig.oauth === false) {
      prompts.log.warn(`MCP server ${args.name} has OAuth explicitly disabled`)
      prompts.outro("Done")
      return
    }

    const status = (yield* mcp.status)[args.name]
    prompts.log.info(`Server: ${args.name}`)
    prompts.log.info(`URL: ${serverConfig.url}`)
    prompts.log.info(`Status: ${status?.status ?? "unknown"}`)
    if (status?.authentication) {
      prompts.log.info(
        `Stored OAuth credentials: ${status.authentication.credentials === "available" ? "yes" : "no"}`,
      )
      if (status.authentication.flow) {
        prompts.log.info(`Auth flow: ${status.authentication.flow.phase}`)
      }
    }
    if (status?.status === "failed" && status.error) {
      prompts.log.error(status.error)
    }
    prompts.outro("Done")
  }),
})
