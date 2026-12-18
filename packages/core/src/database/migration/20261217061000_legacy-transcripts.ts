import { Event } from "@apexo/schema/event"
import { SessionEvent } from "@apexo/schema/session-event"
import { SessionID } from "@apexo/schema/session-id"
import { SessionMessage } from "@apexo/schema/session-message"
import { sql } from "drizzle-orm"
import { Effect, Option, Schema } from "effect"
import { convertImportedMessage } from "../../session/archive"
import type { DatabaseMigration } from "../migration"

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))
const encode = Schema.encodeSync(SessionMessage.Message)

export default {
  id: "20261217061000_legacy-transcripts",
  up(tx) {
    return Effect.gen(function* () {
      // V1 could already project agent/model switches without projecting a single turn.
      // Never replace native history or resurrect a reverted native prompt.
      const sessions = yield* tx.all<{ id: string; created: string | null; revision: number | null }>(sql`
        SELECT s.id, (SELECT id FROM event WHERE aggregate_id = s.id AND type = 'session.created.1' ORDER BY seq LIMIT 1) AS created,
               CASE WHEN e.owner_id IS NULL THEN e.seq END AS revision
        FROM session s LEFT JOIN event_sequence e ON e.aggregate_id = s.id
        WHERE EXISTS (SELECT 1 FROM message WHERE session_id = s.id)
          AND NOT EXISTS (SELECT 1 FROM session_message WHERE session_id = s.id AND type NOT IN ('agent-switched', 'model-switched'))
          AND NOT EXISTS (SELECT 1 FROM event WHERE aggregate_id = s.id AND type IN ('session.next.history.copy.started.1', 'session.next.prompted.1'))
      `)
      for (const session of sessions) {
        if (!Schema.is(SessionID)(session.id)) continue
        const sessionID = session.id
        const rows = yield* tx.all<{ id: string; data: string; time_created: number; taken: number }>(sql`
          SELECT id, data, time_created, EXISTS(SELECT 1 FROM session_message n WHERE n.id = message.id) AS taken
          FROM message WHERE session_id = ${sessionID} ORDER BY time_created, id
        `)
        const parts = new Map<string, Record<string, unknown>[]>()
        for (const row of yield* tx.all<{ id: string; message_id: string; data: string }>(sql`
          SELECT id, message_id, data FROM part WHERE session_id = ${sessionID} ORDER BY message_id, id
        `)) {
          const data = decode(row.data)
          if (Option.isNone(data)) continue
          const list = parts.get(row.message_id) ?? []
          list.push({ ...data.value, id: row.id })
          parts.set(row.message_id, list)
        }
        const messages = []
        for (const row of rows) {
          const data = decode(row.data)
          if (Option.isNone(data)) continue
          const info = { time: { created: row.time_created }, ...data.value, id: row.id }
          const id = !row.taken && Schema.is(SessionMessage.ID)(row.id) ? row.id : SessionMessage.ID.create()
          const message = yield* Effect.try({
            try: () => {
              const converted = convertImportedMessage(sessionID, { info, parts: parts.get(row.id) ?? [] }, id)
              return converted && encode(converted)
            },
            catch: () => row.id,
          }).pipe(Effect.catch(() => Effect.succeed(undefined)))
          if (message) messages.push(message)
        }
        if (messages.length !== rows.length)
          yield* Effect.logWarning("Some legacy messages could not be converted", {
            sessionID,
            skipped: rows.length - messages.length,
          })
        if (!messages.length) continue

        // Preserve creation and replay ownership. Pre-journal transcripts have no creation
        // proof, so place them before native sequence zero without granting execution authority.
        const source =
          session.revision !== null && Schema.is(Event.ID)(session.created)
            ? { sessionID, created: session.created, revision: session.revision }
            : undefined
        const timestamp = Date.now()
        const boundary = { sessionID, timestamp, source, count: messages.length }
        const append = (definition: Event.Definition, seq: number, data: unknown) =>
          tx.run(sql`INSERT INTO event (id, aggregate_id, seq, type, data)
            VALUES (${Event.ID.create()}, ${sessionID}, ${seq}, ${Event.versionedType(definition.type, 1)}, ${JSON.stringify(data)})`)
        if (source) yield* append(SessionEvent.HistoryCopy.Started, source.revision + 1, boundary)
        for (const [index, message] of messages.entries()) {
          const seq = source ? source.revision + index + 2 : index - messages.length
          if (source)
            yield* append(SessionEvent.HistoryCopy.Message, seq, {
              sessionID,
              timestamp,
              source,
              sourceMessageID: message.id,
              message,
            })
          const { id, type, ...data } = message
          yield* tx.run(sql`INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data)
            VALUES (${id}, ${sessionID}, ${type}, ${seq}, ${message.time.created}, ${timestamp}, ${JSON.stringify(data)})`)
        }
        if (source) {
          const seq = source.revision + messages.length + 2
          const todos = yield* tx.all(
            sql`SELECT content, status, priority FROM todo WHERE session_id = ${sessionID} ORDER BY position`,
          )
          yield* append(SessionEvent.HistoryCopy.Completed, seq, { ...boundary, todos })
          yield* tx.run(sql`UPDATE event_sequence SET seq = ${seq} WHERE aggregate_id = ${sessionID}`)
        }
      }
    })
  },
} satisfies DatabaseMigration.Migration
