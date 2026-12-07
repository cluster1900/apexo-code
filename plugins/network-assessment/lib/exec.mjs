import { execFile } from "node:child_process"
import { access } from "node:fs/promises"
import { constants } from "node:fs"

const DEFAULT_TIMEOUT_MS = 4000
const DEFAULT_MAX_BUFFER = 2 * 1024 * 1024

export function runCommand(command, args = [], options = {}) {
  const timeout = Math.min(Math.max(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 500), 15_000)
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        timeout,
        maxBuffer,
        windowsHide: true,
        env: options.env ?? process.env,
      },
      (error, stdout, stderr) => {
        const out = typeof stdout === "string" ? stdout : stdout?.toString("utf8") ?? ""
        const err = typeof stderr === "string" ? stderr : stderr?.toString("utf8") ?? ""
        if (!error) {
          resolve({ ok: true, code: 0, stdout: out, stderr: err, missing: false, timedOut: false })
          return
        }
        const errObj = error
        const missing = errObj.code === "ENOENT"
        const timedOut = Boolean(errObj.killed && errObj.signal === "SIGTERM")
        resolve({
          ok: false,
          code: typeof errObj.code === "number" ? errObj.code : -1,
          stdout: out,
          stderr: err || errObj.message || "",
          missing,
          timedOut,
        })
      },
    )
  })
}

export async function findExecutable(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue
    if (!candidate.includes("/")) return candidate
    const exists = await access(candidate, constants.X_OK)
      .then(() => true)
      .catch(() => false)
    if (exists) return candidate
  }
  return undefined
}
