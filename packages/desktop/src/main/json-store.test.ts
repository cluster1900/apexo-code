import { afterEach, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { JsonStore, storePath } from "./json-store"
import { restoreWindowState } from "./window-state"

const directories: string[] = []
function directory() {
  const path = mkdtempSync(join(tmpdir(), "apexo-store-"))
  directories.push(path)
  return path
}

afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true })
})

test("stores reopen existing settings and retain literal keys across writers", () => {
  const dir = directory()
  const file = storePath(dir, "apexo.settings")
  writeFileSync(file, JSON.stringify({ windowIds: ["one"], autoUpdateEnabled: false }))
  const first = new JsonStore(file)
  const second = new JsonStore(file)
  expect(first.get("autoUpdateEnabled")).toBe(false)
  first.set("a.b", "value")
  second.set("__proto__", { key: true })
  expect(first.get("a.b")).toBe("value")
  expect(first.get("__proto__")).toEqual({ key: true })
  expect(first.get("toString")).toBeUndefined()
  second.delete("a.b")
  expect(first.get("a.b")).toBeUndefined()
  expect(new JsonStore(file).get("windowIds")).toEqual(["one"])
  expect(readdirSync(dir)).toEqual(["apexo.settings"])
  first.clear()
  expect(second.store).toEqual({})
})

test("failed writes and invalid JSON leave the previous file intact", () => {
  const dir = directory()
  const file = storePath(dir, "apexo.global.dat")
  const store = new JsonStore(file)
  expect(store.store).toEqual({})
  store.set("value", 1)
  expect(() => store.set("value", 1n)).toThrow()
  expect(store.get("value")).toBe(1)
  writeFileSync(file, "broken")
  expect(() => store.set("value", 2)).toThrow()
  expect(readFileSync(file, "utf8")).toBe("broken")
  expect(restoreWindowState(store, []).width).toBe(1280)
  for (const name of ["", "..", "../other", "/outside", "C:\\outside"]) expect(() => storePath(dir, name)).toThrow()
})

test("old window geometry restores on connected displays only", () => {
  const file = new JsonStore(join(directory(), "window-state-test.json"))
  const display = { x: -1920, y: 0, width: 1920, height: 1080 }
  const bounds = { x: -1810, y: 50, width: 1200, height: 800, isMaximized: true, isFullScreen: false }
  file.write({ ...bounds, displayBounds: display })
  expect(restoreWindowState(file, [display])).toEqual(bounds)
  expect(restoreWindowState(file, [{ ...display, x: 0 }])).toMatchObject({ width: 1280, isMaximized: false })
  file.write({ isFullScreen: true })
  expect(restoreWindowState(file, [display])).toMatchObject({ width: 1280, isFullScreen: true })
})
