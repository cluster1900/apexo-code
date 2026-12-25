import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

export function storePath(directory: string, name: string) {
  if (!name || name === "." || name === ".." || /[\\/:\0]/.test(name)) throw new Error("Invalid store name")
  return join(directory, name)
}

export class JsonStore {
  constructor(private readonly file: string) {}

  // Other windows and cleanup tasks can change or remove the file between calls.
  get store(): Record<string, unknown> {
    if (!existsSync(this.file)) return {}
    const value: unknown = JSON.parse(readFileSync(this.file, "utf8"))
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid store contents")
    return Object.fromEntries(Object.entries(value))
  }

  get(key: string) {
    const data = this.store
    return Object.hasOwn(data, key) ? data[key] : undefined
  }

  set(key: string, value: unknown) {
    if (value === undefined) throw new TypeError("Cannot store undefined")
    this.write({ ...this.store, [key]: value })
  }

  delete(key: string) {
    const data = this.store
    if (!Object.hasOwn(data, key)) return
    delete data[key]
    this.write(data)
  }

  clear() {
    this.write({})
  }

  write(data: Record<string, unknown>) {
    const content = JSON.stringify(data, null, "\t")
    const dir = dirname(this.file)
    mkdirSync(dir, { recursive: true })
    const temp = join(dir, `.${randomUUID()}.tmp`)
    try {
      writeFileSync(temp, content, { flag: "wx", mode: 0o600, flush: true })
      renameSync(temp, this.file)
    } finally {
      rmSync(temp, { force: true })
    }
  }
}
