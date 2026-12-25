import electron from "electron"
import { copyFileSync, existsSync, rmSync } from "node:fs"
import { LEGACY_STORAGE_PREFIX } from "@apexo/core/legacy-compat"
import { JsonStore, storePath } from "./json-store"

import { SETTINGS_STORE } from "./store-keys"
import { deleteStoreFileIfEmpty } from "./store-cleanup"

const cache = new Map<string, JsonStore>()

// Resolve userData only after index.ts has set the channel-specific path.
export function getStore(name = SETTINGS_STORE) {
  const cached = cache.get(name)
  if (cached) return cached
  const directory = electron.app.getPath("userData")
  const target = storePath(directory, name)
  if (name.startsWith("apexo.") && !existsSync(target)) {
    const legacy = storePath(directory, LEGACY_STORAGE_PREFIX + name.slice("apexo.".length))
    if (existsSync(legacy)) copyFileSync(legacy, target)
  }
  const next = new JsonStore(target)
  cache.set(name, next)
  return next
}

export async function removeStoreFileIfEmpty(name: string) {
  if (await deleteStoreFileIfEmpty(electron.app.getPath("userData"), name)) cache.delete(name)
}

export function removeStoreFile(name: string) {
  rmSync(storePath(electron.app.getPath("userData"), name), { force: true })
  cache.delete(name)
}
