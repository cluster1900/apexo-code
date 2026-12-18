import { DateTime, Option, Schema } from "effect"
import { Model } from "@apexo/schema/model"
import { Provider } from "@apexo/schema/provider"
import { SessionMessage } from "@apexo/schema/session-message"
import type { SessionID } from "@apexo/schema/session-id"

function isPart(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && "type" in value && typeof value.type === "string"
}

const decodeV2Message = Schema.decodeUnknownOption(SessionMessage.Message)

export function convertImportedMessage(
  sessionID: SessionID,
  raw: unknown,
  id = SessionMessage.ID.create(),
): SessionMessage.Message | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const record = raw as Record<string, unknown>
  if (record.sessionID !== undefined && record.sessionID !== sessionID) return undefined
  const direct = decodeV2Message(record)
  if (Option.isSome(direct)) {
    return direct.value.type === "synthetic" ? { ...direct.value, id, sessionID } : { ...direct.value, id }
  }
  const info = record.info
  if (!info || typeof info !== "object") return undefined
  const meta = info as Record<string, unknown>
  if (!Array.isArray(record.parts) || !record.parts.every(isPart)) return undefined
  const parts = record.parts
  if (
    (meta.sessionID !== undefined && meta.sessionID !== sessionID) ||
    parts.some(
      (part) =>
        (part.sessionID !== undefined && part.sessionID !== sessionID) ||
        (part.messageID !== undefined && part.messageID !== meta.id),
    )
  )
    return undefined
  const timeRecord = meta.time && typeof meta.time === "object" ? (meta.time as Record<string, unknown>) : undefined
  const createdMs =
    typeof timeRecord?.created === "number" && Number.isFinite(timeRecord.created) ? timeRecord.created : Date.now()
  const completedMs =
    typeof timeRecord?.completed === "number" && Number.isFinite(timeRecord.completed)
      ? timeRecord.completed
      : undefined
  if (meta.role === "user") {
    const text = parts
      .flatMap((part) => (part.type === "text" && typeof part.text === "string" ? [part.text] : []))
      .join("\n")
    const files = parts.flatMap((part) =>
      part.type === "file" && typeof part.url === "string" && typeof part.mime === "string"
        ? [{ uri: part.url, mime: part.mime, ...(typeof part.filename === "string" ? { name: part.filename } : {}) }]
        : [],
    )
    const agents = parts.flatMap((part) =>
      part.type === "agent" && typeof part.name === "string" ? [{ name: part.name }] : [],
    )
    return SessionMessage.User.make({
      id,
      type: "user",
      text,
      ...(files.length ? { files } : {}),
      ...(agents.length ? { agents } : {}),
      time: { created: DateTime.makeUnsafe(createdMs) },
    })
  }
  if (meta.role !== "assistant") return undefined
  const content: SessionMessage.AssistantContent[] = []
  for (const [index, part] of parts.entries()) {
    const partID = typeof part.id === "string" && part.id ? part.id : `prt_${index}`
    if (part.type === "text" && typeof part.text === "string") {
      content.push({ type: "text", id: partID, text: part.text })
      continue
    }
    if (part.type === "reasoning" && typeof part.text === "string") {
      content.push({ type: "reasoning", id: partID, text: part.text })
      continue
    }
    if (part.type === "tool" && typeof part.tool === "string") {
      const state = part.state && typeof part.state === "object" ? (part.state as Record<string, unknown>) : {}
      const toolInput =
        state.input && typeof state.input === "object" && !Array.isArray(state.input)
          ? (state.input as Record<string, unknown>)
          : {}
      const outputText = typeof state.output === "string" ? state.output : ""
      content.push({
        type: "tool",
        id: typeof part.callID === "string" && part.callID ? part.callID : partID,
        name: part.tool,
        state:
          state.status === "error"
            ? {
                status: "error",
                input: toolInput,
                content: [],
                structured: {},
                error: {
                  type: "unknown",
                  message: typeof state.error === "string" ? state.error : "Tool failed",
                },
              }
            : {
                status: "completed",
                input: toolInput,
                content: outputText ? [{ type: "text", text: outputText }] : [],
                structured: {},
              },
        time: { created: DateTime.makeUnsafe(createdMs) },
      })
    }
  }
  const providerID = typeof meta.providerID === "string" && meta.providerID ? meta.providerID : "imported"
  const modelID = typeof meta.modelID === "string" && meta.modelID ? meta.modelID : "imported"
  const agent =
    typeof meta.agent === "string" && meta.agent
      ? meta.agent
      : typeof meta.mode === "string" && meta.mode
        ? meta.mode
        : "build"
  const tokensRaw =
    meta.tokens && typeof meta.tokens === "object" ? (meta.tokens as Record<string, unknown>) : undefined
  const cacheRaw =
    tokensRaw?.cache && typeof tokensRaw.cache === "object" ? (tokensRaw.cache as Record<string, unknown>) : undefined
  const tokens =
    tokensRaw &&
    typeof tokensRaw.input === "number" &&
    typeof tokensRaw.output === "number" &&
    typeof tokensRaw.reasoning === "number"
      ? {
          input: tokensRaw.input,
          output: tokensRaw.output,
          reasoning: tokensRaw.reasoning,
          cache: {
            read: typeof cacheRaw?.read === "number" ? cacheRaw.read : 0,
            write: typeof cacheRaw?.write === "number" ? cacheRaw.write : 0,
          },
        }
      : undefined
  return SessionMessage.Assistant.make({
    id,
    type: "assistant",
    agent,
    model: {
      providerID: Provider.ID.make(providerID),
      id: Model.ID.make(modelID),
      ...(typeof meta.variant === "string" && meta.variant ? { variant: Model.VariantID.make(meta.variant) } : {}),
    },
    content,
    ...(typeof meta.finish === "string" ? { finish: meta.finish } : {}),
    ...(typeof meta.cost === "number" && Number.isFinite(meta.cost) ? { cost: meta.cost } : {}),
    ...(tokens ? { tokens } : {}),
    time: {
      created: DateTime.makeUnsafe(createdMs),
      ...(completedMs !== undefined ? { completed: DateTime.makeUnsafe(completedMs) } : {}),
    },
  })
}
