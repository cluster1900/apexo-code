import { EventEmitter } from "node:events"

EventEmitter.defaultMaxListeners = Math.max(EventEmitter.defaultMaxListeners, 100)

export type { rpc } from "./worker-native"

const queue: MessageEvent[] = []
onmessage = (evt) => {
  queue.push(evt)
}

await import("./worker-native")

for (const evt of queue) {
  onmessage?.call(globalThis as unknown as Window, evt)
}
