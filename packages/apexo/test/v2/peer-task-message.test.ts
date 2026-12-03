import { expect } from "bun:test"
import { asc, eq } from "drizzle-orm"
import { ConfigProvider, Effect, Layer, Schema } from "effect"
import { AppNodeBuilder } from "@apexo/core/effect/app-node-builder"
import { LayerNode } from "@apexo/core/effect/layer-node"
import { CrossSpawnSpawner } from "@apexo/core/cross-spawn-spawner"
import { Config } from "@apexo/core/config"
import { ConfigTask } from "@apexo/core/config/task"
import { Database } from "@apexo/core/database/database"
import { EventTable } from "@apexo/core/event/sql"
import { Global } from "@apexo/core/global"
import { ModelsDev } from "@apexo/core/models-dev"
import { AgentV2 } from "@apexo/core/agent"
import { AbsolutePath } from "@apexo/core/schema"
import { SessionV2 } from "@apexo/core/session"
import { SessionExecution } from "@apexo/core/session/execution"
import { SessionGoal } from "@apexo/core/session/goal"
import { SessionTaskMessage } from "@apexo/core/session/task-message"
import { SessionTaskRole } from "@apexo/core/session/task-role"
import { SessionTaskStore } from "@apexo/core/session/task-store"
import { SessionIncarnation } from "@apexo/core/session/incarnation"
import { SessionMessage } from "@apexo/core/session/message"
import { toLLMMessages } from "@apexo/core/session/runner/to-llm-message"
import { Model } from "@apexo/llm"
import { OpenAIResponses } from "@apexo/llm/protocols/openai-responses"
import { nativeSessionView } from "@apexo/tui/transport/native-session-view"
import { EventV2 } from "@apexo/core/event"
import { tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(AppNodeBuilder.build(CrossSpawnSpawner.node))

it.live("ConfigTask.peerMessages defaults false and fails closed on invalid task config", () =>
  Effect.sync(() => {
    expect(ConfigTask.peerMessages([])).toBe(false)
    const enabled = new Config.Document({
      type: "document",
      info: new Config.Info({ task: { activeMessages: true, peerMessages: true } }),
    })
    expect(ConfigTask.peerMessages([enabled])).toBe(true)
    const disabled = new Config.Document({
      type: "document",
      info: new Config.Info({ task: { activeMessages: true, peerMessages: false } }),
    })
    expect(ConfigTask.peerMessages([enabled, disabled])).toBe(false)
    const invalid = new Config.Document({
      type: "document",
      info: new Config.Info({}),
      taskInvalid: true,
    })
    expect(ConfigTask.peerMessages([enabled, invalid])).toBe(false)
    expect(() => Schema.decodeUnknownSync(ConfigTask.Info)({ peerMessages: "yes" })).toThrow()
  }),
)

it.live("SessionTaskRole.materialize exposes peer tools only when peerMessages is enabled", () =>
  Effect.sync(() => {
    const names = ["read", "task", "task_cancel", "send_subagent_message", "list_peer_subagents"]
    const base = {
      definitions: names.map((name) => ({ name, description: name, inputSchema: { type: "object" as const } })),
      settle: () => Effect.succeed({ result: { type: "text" as const, value: "ok" } }),
    }
    const delegation = {
      rootID: SessionV2.ID.create(),
      rootCreated: "evt_root",
      depth: 1,
      maxDepth: 1,
    }
    const withoutPeer = SessionTaskRole.materialize(base, false, delegation, undefined, false)
    expect(withoutPeer.definitions.map((tool) => tool.name)).toEqual(["read"])

    const withPeer = SessionTaskRole.materialize(base, false, delegation, undefined, true)
    expect(withPeer.definitions.map((tool) => tool.name)).toEqual([
      "read",
      "send_subagent_message",
      "list_peer_subagents",
    ])
  }),
)

it.live(
  "peer subagent delivery enforces sibling ownership, anti-loop quotas, sender metadata propagation, and receipt isolation",
  () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      const directory = yield* tmpdirScoped()
      return yield* Effect.gen(function* () {
        const sessions = yield* SessionV2.Service
        const database = yield* Database.Service
        const tasks = yield* SessionTaskStore.Service
        const messages = yield* SessionTaskMessage.Service
        const roles = yield* SessionTaskRole.Service

        const parent = yield* sessions.create({ location: { directory: AbsolutePath.make(directory) } })
        const otherParent = yield* sessions.create({ location: parent.location })
        const siblingA = yield* sessions.create({ location: parent.location, parentID: parent.id })
        const siblingB = yield* sessions.create({ location: parent.location, parentID: parent.id })
        const siblingNoPeer = yield* sessions.create({ location: parent.location, parentID: parent.id })
        const outsider = yield* sessions.create({ location: parent.location, parentID: otherParent.id })

        const parentCreated = (yield* SessionIncarnation.created(database.db, parent.id))!
        const otherParentCreated = (yield* SessionIncarnation.created(database.db, otherParent.id))!

        const registerChild = (input: {
          sessionID: SessionV2.ID
          parentID: SessionV2.ID
          parentCreated: string
          launchID: string
          description: string
          peerMessages: boolean
        }) =>
          Effect.gen(function* () {
            const record: SessionTaskStore.Record = {
              sessionID: input.sessionID,
              parentID: input.parentID,
              parentCreated: input.parentCreated,
              childCreated: (yield* SessionIncarnation.created(database.db, input.sessionID))!,
              agent: AgentV2.ID.make("general"),
              authority: [],
              createdAt: Date.now(),
            }
            yield* tasks.create(record)
            yield* tasks.begin({
              id: input.launchID,
              sessionID: input.sessionID,
              parentID: input.parentID,
              request: {
                description: input.description,
                prompt: "initial",
                agent: record.agent,
                activeMessages: true,
                ...(input.peerMessages ? { peerMessages: true } : {}),
              },
            })
            yield* roles.attach(input.sessionID, {
              launchID: input.launchID,
              ...(input.peerMessages ? { peerMessages: true } : {}),
              inputID: SessionMessage.ID.create(),
              record,
              attempt: undefined,
              observe: undefined,
              take: () => true,
            })
            yield* messages.open(input.launchID)
          })

        yield* registerChild({
          sessionID: siblingA.id,
          parentID: parent.id,
          parentCreated,
          launchID: "launch-a",
          description: "Backend worker",
          peerMessages: true,
        })
        yield* registerChild({
          sessionID: siblingB.id,
          parentID: parent.id,
          parentCreated,
          launchID: "launch-b",
          description: "Frontend worker",
          peerMessages: true,
        })
        yield* registerChild({
          sessionID: siblingNoPeer.id,
          parentID: parent.id,
          parentCreated,
          launchID: "launch-c",
          description: "Isolated worker",
          peerMessages: false,
        })
        yield* registerChild({
          sessionID: outsider.id,
          parentID: otherParent.id,
          parentCreated: otherParentCreated,
          launchID: "launch-d",
          description: "Outsider worker",
          peerMessages: true,
        })

        // Self-messaging is rejected
        const selfFail = yield* messages
          .send(siblingA.id, siblingA.id, { inputID: SessionMessage.ID.create(), text: "self" }, { source: "tool", peer: true })
          .pipe(Effect.result)
        expect(selfFail._tag).toBe("Failure")

        // Cross-parent messaging is rejected
        const crossParentFail = yield* messages
          .send(siblingA.id, outsider.id, { inputID: SessionMessage.ID.create(), text: "cross" }, { source: "tool", peer: true })
          .pipe(Effect.result)
        expect(crossParentFail._tag).toBe("Failure")

        // Target sibling without peerMessages enabled is rejected
        const targetDisabledFail = yield* messages
          .send(
            siblingA.id,
            siblingNoPeer.id,
            { inputID: SessionMessage.ID.create(), text: "disabled target" },
            { source: "tool", peer: true },
          )
          .pipe(Effect.result)
        expect(targetDisabledFail._tag).toBe("Failure")

        // Valid sibling A -> sibling B delivery succeeds with sender attribution
        const peerInput = { inputID: SessionMessage.ID.create(), text: "API schema is ready at /api/v2/items" }
        const admitted = yield* messages.send(siblingA.id, siblingB.id, peerInput, {
          source: "tool",
          peer: true,
        })
        expect(admitted).toMatchObject({
          inputID: peerInput.inputID,
          taskID: siblingB.id,
          delivery: "steer",
          status: "admitted",
          fromSessionID: siblingA.id,
          peer: true,
        })

        // Idempotent retry returns the exact same receipt
        expect(
          yield* messages.send(siblingA.id, siblingB.id, peerInput, {
            source: "tool",
            peer: true,
          }),
        ).toEqual(admitted)

        // Sibling A and Parent can inspect receipt; unrelated sibling cannot
        expect(yield* messages.receipt(siblingA.id, siblingB.id, peerInput.inputID)).toEqual(admitted)
        expect(yield* messages.receipt(parent.id, siblingB.id, peerInput.inputID)).toEqual(admitted)
        expect(
          (yield* messages.receipt(siblingNoPeer.id, siblingB.id, peerInput.inputID).pipe(Effect.result))._tag,
        ).toBe("Failure")

        // Promotion preserves peerMessage metadata on durable event, LLM input, and TUI view
        const promotedCount = yield* messages.promote("launch-b", "steer")
        expect(promotedCount).toBe(1)

        const durableEvents = yield* database.db
          .select()
          .from(EventTable)
          .where(eq(EventTable.aggregate_id, siblingB.id))
          .orderBy(asc(EventTable.seq))
          .all()
        const view = nativeSessionView(siblingB.id, directory)
        for (const row of durableEvents) {
          if (!row.type.startsWith("session.next.")) continue
          view.apply({
            id: row.id,
            type: row.type.replace(/\.\d+$/, ""),
            data: row.data,
            durable: { aggregateID: row.aggregate_id, seq: row.seq, version: 1 },
          })
        }
        const snapshot = view.snapshot()
        const peerPart = snapshot.flatMap((m) => m.parts).find((part) => part.type === "text" && part.metadata?.peerMessage)
        expect(peerPart?.type).toBe("text")
        expect(peerPart && "metadata" in peerPart ? peerPart.metadata : undefined).toEqual({
          peerMessage: { fromSessionID: siblingA.id, fromDescription: "Backend worker" },
        })

        const projected = yield* sessions.messages({ sessionID: siblingB.id, order: "asc" })
        const llmModel = Model.make({
          id: "gpt-test",
          provider: "openai",
          route: OpenAIResponses.route,
        })
        const llmResult = toLLMMessages(projected, llmModel)
        expect(llmResult._tag).toBe("Success")
        if (llmResult._tag === "Success") {
          const userMsg = llmResult.success.find((m) => m.role === "user")
          const textPart =
            userMsg && Array.isArray(userMsg.content)
              ? userMsg.content.find((p) => p.type === "text")
              : undefined
          expect(textPart && textPart.type === "text" ? textPart.text : "").toContain(
            `[Peer subagent message from ${siblingA.id} (Backend worker)]`,
          )
        }

        // Anti-loop pending quota: max 8 pending peer messages from one sender
        for (let i = 0; i < 8; i++) {
          yield* messages.send(
            siblingA.id,
            siblingB.id,
            { inputID: SessionMessage.ID.create(), text: `ping ${i}` },
            { source: "tool", peer: true },
          )
        }
        const quotaExceeded = yield* messages
          .send(
            siblingA.id,
            siblingB.id,
            { inputID: SessionMessage.ID.create(), text: "ping 9" },
            { source: "tool", peer: true },
          )
          .pipe(Effect.result)
        expect(quotaExceeded._tag).toBe("Failure")
        if (quotaExceeded._tag === "Failure") {
          expect(quotaExceeded.failure.code).toBe("busy")
          expect(quotaExceeded.failure.message).toContain("Peer Task message rate limit reached")
        }
      }).pipe(
        Effect.provide(
          AppNodeBuilder.build(
            LayerNode.group([
              SessionV2.node,
              SessionGoal.node,
              Database.node,
              EventV2.node,
              SessionTaskStore.node,
              SessionTaskMessage.node,
              SessionTaskRole.node,
            ]),
            [
              [SessionExecution.node, SessionExecution.noopLayer],
              [Global.node, Global.layerWith({ home })],
              [
                ModelsDev.node,
                Layer.succeed(ModelsDev.Service, { get: () => Effect.succeed({}), refresh: () => Effect.void }),
              ],
            ],
          ).pipe(
            Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ APEXO_RUNTIME_PROFILE: "grok-build" }))),
          ),
        ),
      )
    }),
)
