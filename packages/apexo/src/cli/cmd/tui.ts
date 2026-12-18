import { cmd } from "@/cli/cmd/cmd"
import { ModeSwitch, type ModeSwitchRequest } from "@apexo/core/mode-switch"
import path from "path"
import { fileURLToPath } from "url"
import { UI } from "@/cli/ui"
import { withNetworkOptions, resolveNetworkOptionsNoConfig, hasArg } from "@/cli/network"
import { Filesystem } from "@/util/filesystem"

declare global {
  const APEXO_WORKER_PATH: string
}

async function target() {
  if (typeof APEXO_WORKER_PATH !== "undefined") return APEXO_WORKER_PATH
  const dist = new URL("./cli/tui/worker.js", import.meta.url)
  if (await Filesystem.exists(fileURLToPath(dist))) return dist
  return new URL("../tui/worker.ts", import.meta.url)
}

async function input(value?: string) {
  const piped = process.stdin.isTTY ? undefined : await Bun.stdin.text()
  if (!value) return piped
  if (!piped) return value
  return piped + "\n" + value
}

export function resolveThreadDirectory(project?: string, envPWD = process.env.PWD, cwd = process.cwd()) {
  const root = Filesystem.resolve(envPWD ?? cwd)
  if (project) return Filesystem.resolve(path.isAbsolute(project) ? project : path.join(root, project))
  return Filesystem.resolve(cwd)
}

export const TuiThreadCommand = cmd({
  command: "$0 [project]",
  describe: "start apexo tui",
  builder: (yargs) =>
    withNetworkOptions(yargs)
      .positional("project", {
        type: "string",
        describe: "path to start apexo in",
      })
      .option("model", {
        type: "string",
        alias: ["m"],
        describe: "model to use in the format of provider/model",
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
        type: "string",
        describe: "session id to continue",
      })
      .option("fork", {
        type: "boolean",
        describe: "fork the session when continuing (use with --continue or --session)",
      })
      .option("prompt", {
        type: "string",
        describe: "prompt to use",
      })
      .option("agent", {
        type: "string",
        describe: "agent to use",
      })
      .option("sandbox", {
        type: "string",
        describe: "command sandbox profile for new sessions",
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
      .option("mini", {
        type: "boolean",
        describe: "start the minimal interactive interface",
        default: false,
      })
      .option("replay", {
        type: "boolean",
        hidden: true,
      })
      .option("no-replay", {
        type: "boolean",
        describe: "disable mini session history replay on resume and after resize",
      })
      .option("replay-limit", {
        type: "number",
        describe: "cap visible mini replay to the newest N messages",
      })
      .option("demo", {
        type: "boolean",
        hidden: true,
      }),
  handler: async (args) => {
    if (
      args.project &&
      !/^[.~/\\]|[/\\]/.test(args.project) &&
      !(await Filesystem.isDir(resolveThreadDirectory(args.project)))
    ) {
      UI.error(`Unknown command: ${args.project}`)
      process.exitCode = 1
      return
    }
    if (args.replay === true) {
      UI.error("--replay is not supported; replay is enabled by default")
      process.exitCode = 1
      return
    }
    const noReplay = args.replay === false || args.noReplay === true
    const networkFlag = ["--port", "--hostname", "--mdns", "--no-mdns", "--mdns-domain", "--cors"].find((option) =>
      process.argv.some((arg) => arg === option || arg.startsWith(option + "=")),
    )

    let handoff: ModeSwitchRequest | undefined
    if (args.mini) {
      if (networkFlag) {
        UI.error(`${networkFlag} cannot be used with --mini`)
        process.exitCode = 1
        return
      }
      const { runNativeLocalMini } = await import("../native-local")
      ModeSwitch.setAvailable(!args.demo)
      await runNativeLocalMini({
        ...args,
        port: undefined,
        dir: resolveThreadDirectory(args.project),
        message: args.prompt ? [args.prompt] : [],
        replay: noReplay ? false : undefined,
        "replay-limit": args.replayLimit,
      })
      handoff = ModeSwitch.take()
      if (!handoff) return
    }

    const unsupported = [
      ["--no-replay", noReplay && !handoff],
      ["--replay-limit", args.replayLimit !== undefined && !handoff],
      ["--demo", args.demo !== undefined && !handoff],
    ].find((entry) => entry[1])?.[0]
    if (unsupported) {
      UI.error(`${unsupported} requires --mini`)
      process.exitCode = 1
      return
    }

    if (args["session-protocol"] === "native" && networkFlag) {
      throw new Error(`${networkFlag} is not available for native local interactive startup`)
    }

    const network = resolveNetworkOptionsNoConfig(args)
    const external = hasArg("--port") || hasArg("--hostname") || network.mdns === true
    const { runNativeLocalFullscreen } = await import("../native-local-fullscreen")
    await runNativeLocalFullscreen({
      directory: resolveThreadDirectory(args.project),
      worker: await target(),
      prompt: handoff ? undefined : await input(args.prompt),
      session: handoff?.sessionID ?? args.session,
      continue: handoff ? false : args.continue,
      fork: handoff ? false : args.fork,
      agent: handoff?.agent ?? args.agent,
      model: handoff?.model ?? args.model,
      sandbox: args.sandbox,
      allow: args.allow,
      deny: args.deny,
      auto: args.auto || args.yolo || args["dangerously-skip-permissions"],
      noReplay,
      replayLimit: args.replayLimit,
      ...(external ? { hostname: network.hostname, port: network.port } : {}),
    })
  },
})
