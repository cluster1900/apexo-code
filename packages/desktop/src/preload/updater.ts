import type { UpdateState } from "./types"

type Listener = (event: unknown, state: UpdateState) => void
type UpdateChannel = {
  on: (channel: "updater-state", listener: Listener) => void
  removeListener: (channel: "updater-state", listener: Listener) => void
  listenerCount: (channel: "updater-state") => number
  invoke: (channel: "updater-subscribe" | "updater-unsubscribe") => Promise<unknown>
}

export function subscribeToUpdates(ipc: UpdateChannel, callback: (state: UpdateState) => void) {
  const handler: Listener = (_, state) => callback(state)
  ipc.on("updater-state", handler)
  // Main sends a snapshot on subscribe and shares one stream per webContents.
  void ipc.invoke("updater-subscribe")
  return () => {
    ipc.removeListener("updater-state", handler)
    if (!ipc.listenerCount("updater-state")) void ipc.invoke("updater-unsubscribe")
  }
}
