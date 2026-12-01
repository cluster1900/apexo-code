export * as ImageBudget from "./image-budget"

import type { ContentPart, Message, ToolContent, ToolResultPart } from "@apexo/llm"
import { Buffer } from "node:buffer"

export const DEFAULT_MAX_REQUEST_BYTES = 50 * 1024 * 1024
export const DEFAULT_HEADROOM_BYTES = 3 * 1024 * 1024

export const IMAGE_COMPACT_PLACEHOLDER =
  "[An earlier image was removed to keep the request within its size limit and is no longer visible. Do not describe or reason about its contents from memory; ask the user to re-share it if you need to see it again.]"

export const TOOL_IMAGE_COMPACT_NOTE =
  "[One or more images from this tool result were removed to keep the request within its size limit and are no longer visible. Do not describe or reason about its contents from memory.]"

export interface BudgetOptions {
  readonly maxRequestBytes?: number
}

export interface Outcome {
  readonly bodyBytes: number
  readonly finalBytes: number
  readonly evictedCount: number
}

export function thresholds(maxRequestBytes = DEFAULT_MAX_REQUEST_BYTES) {
  const ceiling = Math.max(1024, Math.floor(maxRequestBytes))
  const headroom = Math.min(DEFAULT_HEADROOM_BYTES, Math.floor(ceiling / 4))
  const triggerBytes = Math.max(512, ceiling - headroom)
  const reclaimTargetBytes = Math.max(256, Math.floor(ceiling / 2))
  return { ceiling, triggerBytes, reclaimTargetBytes }
}

/** Exact JSON-escaped UTF-8 byte length of a string (without enclosing quotes). */
export function encodedStringBytes(value: string): number {
  const comma = value.startsWith("data:") ? value.indexOf(",") : -1
  if (comma !== -1 && value.slice(0, comma).includes(";base64")) {
    const header = value.slice(0, comma + 1)
    const tailLen = value.length - (comma + 1)
    // Base64 characters (A-Z, a-z, 0-9, +, /, =) are single-byte ASCII and never require JSON escaping.
    return Buffer.byteLength(JSON.stringify(header), "utf8") - 2 + tailLen
  }
  return Buffer.byteLength(JSON.stringify(value), "utf8") - 2
}

function mediaPayloadBytes(data: string | Uint8Array): number {
  if (typeof data === "string") return encodedStringBytes(data)
  return Math.ceil(data.byteLength / 3) * 4
}

function isImageMediaType(mime: string | undefined): boolean {
  return typeof mime === "string" && mime.toLowerCase().startsWith("image/")
}

function estimateBaseBytes(value: unknown, isImageField: (parent: Record<string, unknown>, key: string) => boolean): {
  readonly baseBytes: number
  readonly imageBytes: number
} {
  let imageBytes = 0
  const serialized = JSON.stringify(value, function (this: unknown, key, current) {
    if (
      key &&
      typeof this === "object" &&
      this !== null &&
      isImageField(this as Record<string, unknown>, key) &&
      (typeof current === "string" || current instanceof Uint8Array || current instanceof URL)
    ) {
      imageBytes +=
        current instanceof URL ? encodedStringBytes(current.href) : mediaPayloadBytes(current)
      return ""
    }
    if (current instanceof Uint8Array) {
      imageBytes += Math.ceil(current.byteLength / 3) * 4
      return ""
    }
    return current
  })
  return {
    baseBytes: Buffer.byteLength(serialized ?? "", "utf8"),
    imageBytes,
  }
}

type V2Location =
  | { readonly kind: "user"; readonly messageIndex: number; readonly partIndex: number; readonly bytes: number }
  | {
      readonly kind: "tool"
      readonly messageIndex: number
      readonly partIndex: number
      readonly contentIndex: number
      readonly bytes: number
    }

function isV2ImageField(parent: Record<string, unknown>, key: string): boolean {
  if (key === "data" && parent.type === "media" && isImageMediaType(parent.mediaType as string | undefined)) return true
  if (key === "uri" && parent.type === "file" && isImageMediaType(parent.mime as string | undefined)) return true
  return false
}

function collectV2Images(messages: readonly Message[]): V2Location[] {
  const found: V2Location[] = []
  for (let messageIndex = 0; messageIndex < messages.length; messageIndex++) {
    const message = messages[messageIndex]!
    if (!Array.isArray(message.content)) continue
    for (let partIndex = 0; partIndex < message.content.length; partIndex++) {
      const part = message.content[partIndex]!
      if (part.type === "media" && isImageMediaType(part.mediaType)) {
        found.push({
          kind: "user",
          messageIndex,
          partIndex,
          bytes: mediaPayloadBytes(part.data),
        })
        continue
      }
      if (part.type === "tool-result" && part.result.type === "content") {
        const items = part.result.value
        for (let contentIndex = 0; contentIndex < items.length; contentIndex++) {
          const item = items[contentIndex]!
          if (item.type === "file" && isImageMediaType(item.mime)) {
            found.push({
              kind: "tool",
              messageIndex,
              partIndex,
              contentIndex,
              bytes: encodedStringBytes(item.uri),
            })
          }
        }
      }
    }
  }
  return found
}

export function apply(
  messages: readonly Message[],
  options?: BudgetOptions,
): { readonly messages: Message[]; readonly outcome: Outcome } {
  const images = collectV2Images(messages)
  if (images.length === 0) {
    return {
      messages: [...messages],
      outcome: { bodyBytes: 0, finalBytes: 0, evictedCount: 0 },
    }
  }
  const { triggerBytes, reclaimTargetBytes } = thresholds(options?.maxRequestBytes)
  const measured = estimateBaseBytes(messages, isV2ImageField)
  const bodyBytes = measured.baseBytes + measured.imageBytes
  if (bodyBytes <= triggerBytes) {
    return {
      messages: [...messages],
      outcome: { bodyBytes, finalBytes: bodyBytes, evictedCount: 0 },
    }
  }

  const next: Message[] = messages.map((message) =>
    Array.isArray(message.content) ? { ...message, content: [...message.content] } : message,
  )
  const placeholderBytes = Buffer.byteLength(JSON.stringify({ type: "text", text: IMAGE_COMPACT_PLACEHOLDER }), "utf8")
  const toolNoteBytes = Buffer.byteLength(JSON.stringify({ type: "text", text: TOOL_IMAGE_COMPACT_NOTE }), "utf8")

  const removedToolContent = new Map<string, Set<number>>()
  let running = bodyBytes
  let evictedCount = 0

  for (const loc of images) {
    if (running <= reclaimTargetBytes) break
    if (loc.kind === "user") {
      const msg = next[loc.messageIndex]
      if (!msg || !Array.isArray(msg.content)) continue
      const parts = msg.content as ContentPart[]
      parts[loc.partIndex] = { type: "text", text: IMAGE_COMPACT_PLACEHOLDER }
      running = Math.max(0, running - Math.max(0, loc.bytes - placeholderBytes))
      evictedCount += 1
      continue
    }
    const key = `${loc.messageIndex}:${loc.partIndex}`
    const set = removedToolContent.get(key) ?? new Set<number>()
    set.add(loc.contentIndex)
    removedToolContent.set(key, set)
    running = Math.max(0, running - loc.bytes)
    evictedCount += 1
  }

  for (const [key, indices] of removedToolContent) {
    const [messageIndexRaw, partIndexRaw] = key.split(":")
    const msg = next[Number(messageIndexRaw)]
    if (!msg || !Array.isArray(msg.content)) continue
    const parts = msg.content as ContentPart[]
    const part = parts[Number(partIndexRaw)]
    if (!part || part.type !== "tool-result" || part.result.type !== "content") continue
    const items: ReadonlyArray<ToolContent> = part.result.value
    const remaining: ToolContent[] = items.filter((_item: ToolContent, idx: number) => !indices.has(idx))
    const alreadyHasNote = remaining.some((item) => item.type === "text" && item.text.includes(TOOL_IMAGE_COMPACT_NOTE))
    if (!alreadyHasNote) {
      remaining.push({ type: "text", text: TOOL_IMAGE_COMPACT_NOTE })
      running += toolNoteBytes
    }
    const updated: ToolResultPart = {
      ...part,
      result: { type: "content", value: remaining },
    }
    parts[Number(partIndexRaw)] = updated
  }

  const finalMeasured = estimateBaseBytes(next, isV2ImageField)
  return {
    messages: next,
    outcome: {
      bodyBytes,
      finalBytes: finalMeasured.baseBytes + finalMeasured.imageBytes,
      evictedCount,
    },
  }
}

type V1Part = Record<string, unknown>
type V1Message = {
  readonly role: string
  readonly content: unknown
  readonly [key: string]: unknown
}

function isV1ImageField(parent: Record<string, unknown>, key: string): boolean {
  if (key === "image" && parent.type === "image") return true
  if (key === "data" && parent.type === "file" && isImageMediaType(parent.mediaType as string | undefined)) return true
  if (key === "data" && parent.type === "image-data") return true
  if (key === "data" && parent.type === "media" && isImageMediaType(parent.mediaType as string | undefined)) return true
  return false
}

function v1PartImageBytes(part: unknown): number | undefined {
  if (typeof part !== "object" || part === null) return undefined
  const record = part as V1Part
  if (record.type === "image") {
    const data = record.image
    if (typeof data === "string" || data instanceof Uint8Array) return mediaPayloadBytes(data)
    if (data instanceof URL) return encodedStringBytes(data.href)
  }
  if (record.type === "file" && isImageMediaType(record.mediaType as string | undefined)) {
    const data = record.data
    if (typeof data === "string" || data instanceof Uint8Array) return mediaPayloadBytes(data)
    if (data instanceof URL) return encodedStringBytes(data.href)
  }
  if (record.type === "image-data" && typeof record.data === "string") {
    return encodedStringBytes(record.data)
  }
  if (record.type === "media" && isImageMediaType(record.mediaType as string | undefined)) {
    const data = record.data
    if (typeof data === "string" || data instanceof Uint8Array) return mediaPayloadBytes(data)
  }
  return undefined
}

/** Cache-aware hysteresis byte budget for AI SDK ModelMessage[] (V1 compatibility path). */
export function applyV1<M extends V1Message>(
  messages: readonly M[],
  options?: BudgetOptions,
): { readonly messages: M[]; readonly outcome: Outcome } {
  type V1Loc =
    | { readonly kind: "user"; readonly messageIndex: number; readonly partIndex: number; readonly bytes: number }
    | {
        readonly kind: "tool"
        readonly messageIndex: number
        readonly partIndex: number
        readonly contentIndex: number
        readonly bytes: number
      }

  const images: V1Loc[] = []
  for (let messageIndex = 0; messageIndex < messages.length; messageIndex++) {
    const message = messages[messageIndex]!
    if (!Array.isArray(message.content)) continue
    for (let partIndex = 0; partIndex < message.content.length; partIndex++) {
      const part = message.content[partIndex]
      const direct = v1PartImageBytes(part)
      if (direct !== undefined) {
        images.push({ kind: "user", messageIndex, partIndex, bytes: direct })
        continue
      }
      if (typeof part !== "object" || part === null) continue
      const record = part as V1Part
      const output = record.output as V1Part | undefined
      if (record.type === "tool-result" && output?.type === "content" && Array.isArray(output.value)) {
        for (let contentIndex = 0; contentIndex < output.value.length; contentIndex++) {
          const itemBytes = v1PartImageBytes(output.value[contentIndex])
          if (itemBytes !== undefined) {
            images.push({ kind: "tool", messageIndex, partIndex, contentIndex, bytes: itemBytes })
          }
        }
      }
    }
  }

  if (images.length === 0) {
    return {
      messages: [...messages],
      outcome: { bodyBytes: 0, finalBytes: 0, evictedCount: 0 },
    }
  }
  const { triggerBytes, reclaimTargetBytes } = thresholds(options?.maxRequestBytes)
  const measured = estimateBaseBytes(messages, isV1ImageField)
  const bodyBytes = measured.baseBytes + measured.imageBytes
  if (bodyBytes <= triggerBytes) {
    return {
      messages: [...messages],
      outcome: { bodyBytes, finalBytes: bodyBytes, evictedCount: 0 },
    }
  }

  const next = messages.map((message) =>
    Array.isArray(message.content) ? { ...message, content: [...message.content] } : message,
  ) as M[]
  const placeholderBytes = Buffer.byteLength(JSON.stringify({ type: "text", text: IMAGE_COMPACT_PLACEHOLDER }), "utf8")
  const removedTool = new Map<string, Set<number>>()
  let running = bodyBytes
  let evictedCount = 0

  for (const loc of images) {
    if (running <= reclaimTargetBytes) break
    if (loc.kind === "user") {
      const content = next[loc.messageIndex]?.content
      if (!Array.isArray(content)) continue
      content[loc.partIndex] = { type: "text", text: IMAGE_COMPACT_PLACEHOLDER }
      running = Math.max(0, running - Math.max(0, loc.bytes - placeholderBytes))
      evictedCount += 1
      continue
    }
    const key = `${loc.messageIndex}:${loc.partIndex}`
    const set = removedTool.get(key) ?? new Set<number>()
    set.add(loc.contentIndex)
    removedTool.set(key, set)
    running = Math.max(0, running - loc.bytes)
    evictedCount += 1
  }

  for (const [key, indices] of removedTool) {
    const [messageIndexRaw, partIndexRaw] = key.split(":")
    const content = next[Number(messageIndexRaw)]?.content
    if (!Array.isArray(content)) continue
    const part = content[Number(partIndexRaw)] as V1Part | undefined
    const output = part?.output as V1Part | undefined
    if (!part || !output || !Array.isArray(output.value)) continue
    const remaining = output.value.filter((_item: unknown, idx: number) => !indices.has(idx))
    const hasNote = remaining.some(
      (item) => typeof item === "object" && item !== null && (item as V1Part).type === "text" && String((item as V1Part).text ?? "").includes(TOOL_IMAGE_COMPACT_NOTE),
    )
    if (!hasNote) remaining.push({ type: "text", text: TOOL_IMAGE_COMPACT_NOTE })
    content[Number(partIndexRaw)] = { ...part, output: { ...output, value: remaining } }
  }

  const finalMeasured = estimateBaseBytes(next, isV1ImageField)
  return {
    messages: next,
    outcome: {
      bodyBytes,
      finalBytes: finalMeasured.baseBytes + finalMeasured.imageBytes,
      evictedCount,
    },
  }
}
