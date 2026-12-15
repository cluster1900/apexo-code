import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { homedir, userInfo } from "node:os"
import { basename, join } from "node:path"

const TIMEOUT = 5_000
const POSIX_SYSTEM_PATHS = new Set(["/usr/bin", "/bin", "/usr/sbin", "/sbin"])

type Probe = { type: "Loaded"; value: Record<string, string> } | { type: "Timeout" } | { type: "Unavailable" }
type ShellEnvLogger = {
  log: (message: string) => void
}

export type MergePathOptions = {
  platform?: NodeJS.Platform
  homeDir?: string
  dirExists?: (dir: string) => boolean
}

export function resolveUserShell(envShell: string | undefined, loginShell: string | null | undefined) {
  const resolvedLoginShell = loginShell && loginShell !== "unknown" ? loginShell : undefined
  return envShell || resolvedLoginShell || "/bin/sh"
}

export function getUserShell() {
  try {
    return resolveUserShell(process.env.SHELL, userInfo().shell)
  } catch {
    return resolveUserShell(process.env.SHELL, undefined)
  }
}

export function parseShellEnv(out: Buffer) {
  const env: Record<string, string> = {}
  for (const line of out.toString("utf8").split("\0")) {
    if (!line) continue
    const ix = line.indexOf("=")
    if (ix <= 0) continue
    env[line.slice(0, ix)] = line.slice(ix + 1)
  }
  return env
}

function probe(shell: string, mode: "-il" | "-l"): Probe {
  const out = spawnSync(shell, [mode, "-c", "env -0"], {
    stdio: ["ignore", "pipe", "ignore"],
    timeout: TIMEOUT,
    windowsHide: true,
  })

  const err = out.error as NodeJS.ErrnoException | undefined
  if (err) {
    if (err.code === "ETIMEDOUT") return { type: "Timeout" }
    console.log(`[server] Shell env probe failed for ${shell} ${mode}: ${err.message}`)
    return { type: "Unavailable" }
  }

  if (out.status !== 0) {
    console.log(`[server] Shell env probe exited with non-zero status for ${shell} ${mode}`)
    return { type: "Unavailable" }
  }

  const env = parseShellEnv(out.stdout)
  if (Object.keys(env).length === 0) {
    console.log(`[server] Shell env probe returned empty env for ${shell} ${mode}`)
    return { type: "Unavailable" }
  }

  return { type: "Loaded", value: env }
}

export function isNushell(shell: string) {
  const name = basename(shell).toLowerCase()
  const raw = shell.toLowerCase()
  return name === "nu" || name === "nu.exe" || raw.endsWith("\\nu.exe")
}

export function loadShellEnv(shell: string, logger: ShellEnvLogger) {
  if (isNushell(shell)) {
    logger.log(`[server] Skipping shell env probe for nushell: ${shell}`)
    return null
  }

  const interactive = probe(shell, "-il")
  if (interactive.type === "Loaded") {
    logger.log(`[server] Loaded shell environment with -il (${Object.keys(interactive.value).length} vars)`)
    return interactive.value
  }
  if (interactive.type === "Timeout") {
    logger.log(`[server] Interactive shell env probe timed out, retrying login shell: ${shell}`)
  }

  const login = probe(shell, "-l")
  if (login.type === "Loaded") {
    logger.log(`[server] Loaded shell environment with -l (${Object.keys(login.value).length} vars)`)
    return login.value
  }

  logger.log(`[server] Falling back to app environment: ${shell}`)
  return null
}

export function mergePath(
  shellPath: string | undefined,
  explicitPath: string | undefined,
  options: MergePathOptions = {},
): string {
  const platform = options.platform ?? process.platform
  if (platform === "win32") {
    const entries = [...splitPath(explicitPath, ";"), ...splitPath(shellPath, ";")]
    return dedupe(entries, true).join(";")
  }

  const explicitEntries = splitPath(explicitPath, ":")
  const explicitCustom = explicitEntries.filter((dir) => !POSIX_SYSTEM_PATHS.has(dir))
  const explicitSystem = explicitEntries.filter((dir) => POSIX_SYSTEM_PATHS.has(dir))
  const shellEntries = splitPath(shellPath, ":")
  const dirExists = options.dirExists ?? existsSync
  const home = options.homeDir ?? homedir()
  const fallbackCandidates =
    platform === "darwin"
      ? [
          join(home, ".local", "bin"),
          "/opt/homebrew/bin",
          "/opt/homebrew/sbin",
          "/usr/local/bin",
          join(home, ".bun", "bin"),
          join(home, ".cargo", "bin"),
        ]
      : [join(home, ".local", "bin"), "/usr/local/bin", join(home, ".bun", "bin"), join(home, ".cargo", "bin")]
  const fallbacks = fallbackCandidates.filter((dir) => dirExists(dir))

  // Preserve custom caller-injected directories first, then the user's shell PATH,
  // before macOS/Linux LaunchServices's bare system PATH and existing tool fallbacks.
  return dedupe([...explicitCustom, ...shellEntries, ...explicitSystem, ...fallbacks], false).join(":")
}

export function mergeShellEnv(
  shell: Record<string, string> | null,
  env: Record<string, string>,
  options: MergePathOptions = {},
) {
  const merged: Record<string, string> = {
    ...shell,
    ...env,
  }
  if ((options.platform ?? process.platform) === "win32") {
    // Windows treats Path and PATH as one variable, even when the JS objects don't.
    const pathKey = (key: string) => key.toLowerCase() === "path"
    const explicitKey = Object.keys(env).find(pathKey)
    const shellKey = Object.keys(shell ?? {}).find(pathKey)
    if (!shellKey) return merged
    const key = explicitKey ?? shellKey
    if (key !== shellKey) delete merged[shellKey]
    merged[key] = mergePath(shell?.[shellKey], env[key], options)
    return merged
  }
  const pathValue = mergePath(shell?.PATH, env.PATH, options)
  if (pathValue) merged.PATH = pathValue
  return merged
}

function splitPath(value: string | undefined, delimiter: ":" | ";"): string[] {
  if (!value) return []
  return value
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
}

function dedupe(entries: readonly string[], ignoreCase: boolean): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const entry of entries) {
    const key = ignoreCase ? entry.toLowerCase() : entry
    if (seen.has(key)) continue
    seen.add(key)
    result.push(entry)
  }
  return result
}
