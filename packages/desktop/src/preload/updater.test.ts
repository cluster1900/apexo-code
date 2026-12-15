import { expect, test } from "bun:test"
import { EventEmitter } from "node:events"
import { subscribeToUpdates } from "./updater"

test("closing settings and finishing a manual check keep the window's background watcher connected", () => {
  const calls: string[] = []
  const ipc = Object.assign(new EventEmitter(), {
    invoke: async (channel: string) => calls.push(channel),
  })
  const statuses: string[] = []
  const watch = subscribeToUpdates(ipc, (state) => statuses.push(state.status))
  const settings = subscribeToUpdates(ipc, () => undefined)
  const check = subscribeToUpdates(ipc, () => undefined)
  check()
  settings()
  expect(calls).not.toContain("updater-unsubscribe")
  ipc.emit("updater-state", {}, { status: "checking", autoUpdateEnabled: true })
  expect(statuses).toEqual(["checking"])
  watch()
  expect(calls.at(-1)).toBe("updater-unsubscribe")
  expect(ipc.listenerCount("updater-state")).toBe(0)
})
