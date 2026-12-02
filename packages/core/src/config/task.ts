export * as ConfigTask from "./task"

import { Schema } from "effect"

export const Info = Schema.Struct({
  activeMessages: Schema.optional(Schema.Boolean),
  peerMessages: Schema.optional(Schema.Boolean).annotate({
    description:
      "Allow parallel sibling Tasks under the same live parent Session to exchange messages via send_subagent_message (requires activeMessages, default false).",
  }),
  maxDepth: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 16 }))).annotate({
    description: "Maximum native Task child depth, captured at the first launch (default 1).",
  }),
})

/** Invalid explicit selections block fallback without recovering other rejected settings. */
export function maxDepth(
  entries: readonly { type: string; taskInvalid?: boolean; info?: { task?: typeof Info.Type } }[],
) {
  const selected = entries.findLast(
    (entry) => entry.type === "document" && (entry.taskInvalid || entry.info?.task !== undefined),
  )
  return selected?.taskInvalid ? undefined : (selected?.info?.task?.maxDepth ?? 1)
}

export function activeMessages(
  entries: readonly { type: string; taskInvalid?: boolean; info?: { task?: typeof Info.Type } }[],
) {
  const selected = entries.findLast(
    (entry) => entry.type === "document" && (entry.taskInvalid || entry.info?.task !== undefined),
  )
  return !selected?.taskInvalid && selected?.info?.task?.activeMessages === true
}

export function peerMessages(
  entries: readonly { type: string; taskInvalid?: boolean; info?: { task?: typeof Info.Type } }[],
) {
  const selected = entries.findLast(
    (entry) => entry.type === "document" && (entry.taskInvalid || entry.info?.task !== undefined),
  )
  return !selected?.taskInvalid && selected?.info?.task?.peerMessages === true
}
