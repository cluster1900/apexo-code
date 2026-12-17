import { expect } from "bun:test"
import { Database } from "bun:sqlite"
import { Effect, Schema } from "effect"
import { SessionEvent } from "@apexo/schema/session-event"
import { cliIt } from "../lib/cli-process"

cliIt.live(
  "upgrades legacy-only messages once and keeps the original transcript and todos on import conflict",
  ({ home, apexo }) =>
    Effect.gen(function* () {
      const env = { PWD: home, APEXO_DB: home + "/upgrade.db" }
      const file = home + "/legacy.json"
      const id = "ses_legacy"
      yield* Effect.promise(() => Bun.write(file, JSON.stringify({ info: { id, title: "kept" }, messages: [] })))
      apexo.expectExit(yield* apexo.spawn(["import", file], { env }), 0)
      {
        using db = new Database(env.APEXO_DB)
        db.run("DELETE FROM migration WHERE id = '20261217061000_legacy-transcripts'")
        // Switching agents in V1 already wrote a native marker, but no native conversation.
        db.run("INSERT INTO session_message VALUES ('msg_switch', ?, 'agent-switched', 0, 1, 1, ?)", [
          id,
          JSON.stringify({ agent: "build", time: { created: 1 } }),
        ])
        db.run("INSERT INTO todo VALUES (?, 'keep me', 'pending', 'high', 0, 1, 1)", [id])
        for (const [role, time] of [
          ["assistant", 20],
          ["user", 10],
        ] as const) {
          const message = "msg_" + role
          db.run("INSERT INTO message VALUES (?, ?, ?, ?, ?)", [
            message,
            id,
            time,
            time,
            JSON.stringify({ role, time: { created: time } }),
          ])
          db.run("INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)", [
            "prt_" + role,
            message,
            id,
            time,
            time,
            JSON.stringify({ type: "text", text: "old " + role }),
          ])
        }
      }
      for (const attempt of [1, 2]) {
        const exported = yield* apexo.spawn(["export", id], { env })
        apexo.expectExit(exported, 0)
        expect(JSON.parse(exported.stdout)).toMatchObject({
          info: { id, title: "kept" },
          messages: [
            { info: { id: "msg_user", role: "user" }, parts: [{ text: "old user" }] },
            { info: { id: "msg_assistant", role: "assistant" }, parts: [{ text: "old assistant" }] },
          ],
        })
        if (attempt === 1) {
          yield* Effect.promise(() => Bun.write(file, exported.stdout))
          const conflict = yield* apexo.spawn(["import", file], { env })
          expect(conflict.exitCode).toBe(1)
          expect(conflict.stderr).toContain("already exists")
        }
      }
      using db = new Database(env.APEXO_DB)
      expect(db.query("SELECT content FROM todo").all()).toEqual([{ content: "keep me" }])
      for (const table of ["message", "part"]) expect(db.query("SELECT id FROM " + table).all()).toHaveLength(2)
      expect(db.query("SELECT id FROM session_message ORDER BY seq").all()).toEqual([
        { id: "msg_switch" },
        { id: "msg_user" },
        { id: "msg_assistant" },
      ])
      const events = db
        .query<
          { type: string; data: string; seq: number },
          []
        >("SELECT * FROM event WHERE type LIKE 'session.next.history.copy.%' ORDER BY seq")
        .all()
      expect(events).toHaveLength(4)
      const copy = SessionEvent.HistoryCopy
      for (const [index, definition] of [copy.Started, copy.Message, copy.Message, copy.Completed].entries()) {
        expect(events[index].type).toBe(definition.type + ".1")
        expect(events[index].seq).toBe(events[0].seq + index)
        expect(Schema.decodeUnknownSync(definition.data)(JSON.parse(events[index].data)).sessionID.toString()).toBe(id)
      }
    }),
  60_000,
)
