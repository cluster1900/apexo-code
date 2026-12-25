import { Effect } from "effect"
import path from "node:path"

export function readShellPid(directory: string) {
  return Effect.promise(async () => {
    const file = Bun.file(path.join(directory, "started"))
    if (!(await file.exists())) return
    // Redirection creates the file before echo writes the PID.
    const text = (await file.text()).trim()
    if (!text) return
    const pid = Number(text)
    if (!Number.isInteger(pid) || pid <= 0) throw new Error(`Invalid shell PID: ${text}`)
    return pid
  })
}
