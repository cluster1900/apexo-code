import type { SessionScheduleRecord } from "./session/schedule-record"
import type { SessionSchedule } from "@apexo/schema/session-schedule"
import { SessionInputExecution } from "./session/input-execution"
import { SessionManagedChild } from "./session/managed-child"
import { CommandSandbox } from "./command-sandbox"
import { CommandSandboxPaths } from "./command-sandbox/paths"
import { CommandSandboxPolicy } from "./command-sandbox/policy"
import { SessionCommandSandbox } from "./session/command-sandbox"
import { SessionHistoryCopy } from "./session/history-copy"
import { SessionIncarnation } from "./session/incarnation"
import { Sandbox } from "@apexo/schema/sandbox"
import { SessionRemoval } from "./session/removal"
export * as SessionV2 from "./session"
export * from "./session/schema"

import { FileDiff } from "@apexo/schema/file-diff"
import { ChildProcess } from "effect/unstable/process"
import { AppProcess } from "./process"
import { Config } from "./config"
import { ProviderV2 } from "./provider"
import { Shell } from "./shell"
import { ShellEnvironment } from "./shell-environment"
import { SessionInputAdmission } from "./session/input-admission"
import { SessionLifecycle } from "./session/lifecycle"
import { Cause, DateTime, Effect, Layer, Option, Schema, Context, Stream } from "effect"
import { ListAnchor } from "@apexo/schema/session"
import { and, asc, desc, eq, gt, inArray, like, lt, or, type SQL } from "drizzle-orm"
import { ProjectV2 } from "./project"
import { WorkspaceV2 } from "./workspace"
import { ModelV2 } from "./model"
import { Location } from "./location"
import { SessionMessage } from "./session/message"
import { Prompt } from "./session/prompt"
import { PromptInput } from "@apexo/schema/prompt-input"
import { EventV2 } from "./event"
import { Database } from "./database/database"
import { SessionProjector } from "./session/projector"
import { SessionMessageTable, SessionTable } from "./session/sql"
import { SessionSchema } from "./session/schema"
import { AbsolutePath, NonNegativeInt, PositiveInt, RelativePath } from "./schema"
import { AgentV2 } from "./agent"
import { Permission } from "@apexo/schema/permission"
import { MessageID, PartID, SessionV1 } from "./v1/session"
import { InstallationVersion } from "./installation/version"
import { Slug } from "./util/slug"
import { ProjectTable } from "./project/sql"
import path from "path"
import { fromRow } from "./session/info"
import { SessionRunner } from "./session/runner/index"
import { SessionStore } from "./session/store"
import { SessionExecution } from "./session/execution"
import { SessionRunCoordinator } from "./session/run-coordinator"
import { makeGlobalNode } from "./effect/app-node"
import { LocationServiceMap } from "./location-service-map"
import { MessageDecodeError } from "./session/error"
import { SessionEvent } from "./session/event"
import { SessionInput } from "./session/input"
import { Snapshot } from "./snapshot"
import { SessionRevert } from "./session/revert"
import { Revert } from "@apexo/schema/revert"
import { FSUtil } from "./fs-util"
import { SessionDurable } from "@apexo/schema/durable-event-manifest"
import { migratedWorktreePaths } from "./app-directory"
import { Global } from "./global"

export const RevertState = Revert.State
export type RevertState = Revert.State

// get project -> project.locations
//
// get all sessions
//

// - by project
//   - by subpath
// - by workspace (home is special)

export { ListAnchor }

const ListInputBase = {
  workspaceID: WorkspaceV2.ID.pipe(Schema.optional),
  search: Schema.String.pipe(Schema.optional),
  limit: PositiveInt.pipe(Schema.optional),
  order: Schema.Literals(["asc", "desc"]).pipe(Schema.optional),
  anchor: ListAnchor.pipe(Schema.optional),
}

const ListDirectoryInput = Schema.Struct({
  ...ListInputBase,
  directory: AbsolutePath,
})

const ListProjectInput = Schema.Struct({
  ...ListInputBase,
  project: ProjectV2.ID,
  subpath: RelativePath.pipe(Schema.optional),
})

const ListAllInput = Schema.Struct(ListInputBase)

export const ListInput = Schema.Union([ListDirectoryInput, ListProjectInput, ListAllInput])
export type ListInput = typeof ListInput.Type

type CreateInput = {
  commandSandbox?: Sandbox.Profile
  permissions?: Permission.Ruleset
  parentID?: SessionSchema.ID
  title?: string
  metadata?: Record<string, string>
  id?: SessionSchema.ID
  agent?: AgentV2.ID
  model?: ModelV2.Ref
  location: Location.Ref
}

type CompactInput = {
  sessionID: SessionSchema.ID
}

export class NotFoundError extends Schema.TaggedErrorClass<NotFoundError>()("Session.NotFoundError", {
  sessionID: SessionSchema.ID,
}) {}

export class OperationUnavailableError extends Schema.TaggedErrorClass<OperationUnavailableError>()(
  "Session.OperationUnavailableError",
  {
    operation: Schema.Literals(["move", "shell", "skill", "switchAgent", "compact", "wait"]),
  },
) {}

export { ContextSnapshotDecodeError, MessageDecodeError } from "./session/error"

export class PromptConflictError extends Schema.TaggedErrorClass<PromptConflictError>()("Session.PromptConflictError", {
  sessionID: SessionSchema.ID,
  messageID: SessionMessage.ID,
}) {}
export class ManagedInputError extends Schema.TaggedErrorClass<ManagedInputError>()("Session.ManagedInputError", {
  sessionID: SessionSchema.ID,
}) {}

export const MessageNotFoundError = SessionRevert.MessageNotFoundError
export type MessageNotFoundError = SessionRevert.MessageNotFoundError

export type Error =
  | NotFoundError
  | MessageDecodeError
  | OperationUnavailableError
  | PromptConflictError
  | ManagedInputError

export interface Interface {
  readonly inputExecution: (
    target: SessionInputExecution.Target,
  ) => Effect.Effect<SessionInput.Execution, NotFoundError | SessionInputExecution.Failure>
  readonly waitInput: (
    target: SessionInputExecution.Target,
    timeoutMs?: number,
  ) => Effect.Effect<SessionInput.ExecutionWait, NotFoundError | SessionInputExecution.Failure>
  readonly interruptInput: (
    target: SessionInputExecution.Target,
  ) => Effect.Effect<SessionInput.Execution, NotFoundError | SessionInputExecution.Failure>
  readonly list: (input?: ListInput) => Effect.Effect<SessionSchema.Info[]>
  readonly remove: (sessionID: SessionSchema.ID) => Effect.Effect<void, SessionLifecycle.Failure>
  readonly create: (
    input: CreateInput,
  ) => Effect.Effect<SessionSchema.Info, NotFoundError | CommandSandboxPolicy.Failure>
  readonly fork: (input: {
    sessionID: SessionSchema.ID
    messageID?: SessionMessage.ID
    title?: string
  }) => Effect.Effect<
    SessionSchema.Info,
    | NotFoundError
    | MessageNotFoundError
    | ManagedInputError
    | SessionHistoryCopy.Conflict
    | CommandSandboxPolicy.Failure
  >
  readonly get: (sessionID: SessionSchema.ID) => Effect.Effect<SessionSchema.Info, NotFoundError>
  readonly update: (input: {
    sessionID: SessionSchema.ID
    title?: string
    archived?: number | null
    permissions?: Permission.Ruleset
  }) => Effect.Effect<SessionSchema.Info, NotFoundError>
  readonly importArchive: (input: {
    location: Location.Ref
    title?: string
    info?: Record<string, unknown>
    messages: ReadonlyArray<unknown>
  }) => Effect.Effect<SessionSchema.Info, NotFoundError | CommandSandboxPolicy.Failure>
  readonly children: (sessionID: SessionSchema.ID) => Effect.Effect<SessionSchema.Info[], NotFoundError>
  readonly diff: (sessionID: SessionSchema.ID) => Effect.Effect<FileDiff.Info[], NotFoundError>
  readonly messages: (input: {
    sessionID: SessionSchema.ID
    limit?: number
    order?: "asc" | "desc"
    cursor?: {
      id: SessionMessage.ID
      direction: "previous" | "next"
    }
  }) => Effect.Effect<SessionMessage.Message[], NotFoundError | MessageDecodeError>
  readonly message: (input: {
    sessionID: SessionSchema.ID
    messageID: SessionMessage.ID
  }) => Effect.Effect<SessionMessage.Message | undefined>
  readonly context: (
    sessionID: SessionSchema.ID,
  ) => Effect.Effect<SessionMessage.Message[], NotFoundError | MessageDecodeError>
  readonly events: (input: {
    sessionID: SessionSchema.ID
    after?: number
  }) => Stream.Stream<SessionEvent.DurableEvent, NotFoundError>
  readonly history: (input: {
    sessionID: SessionSchema.ID
    after?: number
    limit: number
  }) => Effect.Effect<{ events: ReadonlyArray<SessionEvent.DurableEvent>; hasMore: boolean }, NotFoundError>
  readonly switchAgent: (input: { sessionID: SessionSchema.ID; agent: string }) => Effect.Effect<void, NotFoundError>
  readonly switchModel: (input: {
    sessionID: SessionSchema.ID
    model: ModelV2.Ref
  }) => Effect.Effect<void, NotFoundError>
  readonly prompt: (input: {
    id?: SessionMessage.ID
    sessionID: SessionSchema.ID
    prompt: PromptInput.Prompt
    executionPolicy?: SessionInput.ExecutionPolicy
    delivery?: SessionInput.Delivery
    resume?: boolean
  }) => Effect.Effect<SessionInput.Admitted, NotFoundError | PromptConflictError | ManagedInputError>
  readonly shell: (input: {
    id?: SessionMessage.ID
    sessionID: SessionSchema.ID
    command: string
  }) => Effect.Effect<SessionMessage.Shell, NotFoundError | ManagedInputError>
  readonly skill: (input: {
    id?: EventV2.ID
    sessionID: SessionSchema.ID
    skill: string
    resume?: boolean
  }) => Effect.Effect<void, OperationUnavailableError>
  readonly compact: (
    input: CompactInput,
  ) => Effect.Effect<void, NotFoundError | SessionRunner.CompactError | SessionRunCoordinator.ControlCancelled>
  readonly wait: (id: SessionSchema.ID) => Effect.Effect<void, NotFoundError | SessionRunner.RunError>
  readonly active: Effect.Effect<ReadonlySet<SessionSchema.ID>>
  readonly restore: (
    sessionID: SessionSchema.ID,
  ) => Effect.Effect<
    SessionSchedule.Restoration,
    NotFoundError | SessionScheduleRecord.Failure | SessionRunCoordinator.ControlCancelled
  >
  readonly resume: (sessionID: SessionSchema.ID) => Effect.Effect<void, NotFoundError | SessionRunner.RunError>
  readonly interrupt: (sessionID: SessionSchema.ID) => Effect.Effect<void>
  readonly revert: {
    readonly stage: (input: {
      sessionID: SessionSchema.ID
      messageID: SessionMessage.ID
      files?: boolean
    }) => Effect.Effect<Revert.State, NotFoundError | MessageNotFoundError | Snapshot.Error>
    readonly clear: (sessionID: SessionSchema.ID) => Effect.Effect<void, NotFoundError | Snapshot.Error>
    readonly commit: (sessionID: SessionSchema.ID) => Effect.Effect<void, NotFoundError>
  }
}

export class Service extends Context.Service<Service, Interface>()("@apexo/v2/Session") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const policies = yield* SessionCommandSandbox.Service
    const removal = yield* SessionRemoval.Service
    const lifecycle = yield* SessionLifecycle.Service
    const inputAdmission = yield* SessionInputAdmission.Service
    const database = yield* Database.Service
    const global = yield* Global.Service
    const db = database.db
    const events = yield* EventV2.Service
    const projects = yield* ProjectV2.Service
    const execution = yield* SessionExecution.Service
    const inputExecutions = yield* SessionInputExecution.Service
    const tasks = yield* SessionManagedChild.Service
    const store = yield* SessionStore.Service
    const locations = yield* LocationServiceMap.Service
    const proc = yield* AppProcess.Service
    const decodeMessage = Schema.decodeUnknownEffect(SessionMessage.Message)
    const isDurableSessionEvent = Schema.is(SessionEvent.Durable)
    const decode = (row: typeof SessionMessageTable.$inferSelect) =>
      decodeMessage({ ...row.data, id: row.id, type: row.type }).pipe(
        Effect.mapError(
          () =>
            new MessageDecodeError({
              sessionID: SessionSchema.ID.make(row.session_id),
              messageID: SessionMessage.ID.make(row.id),
            }),
        ),
      )

    const mutate = <A, E, R>(sessionID: SessionSchema.ID, effect: Effect.Effect<A, E, R>) =>
      lifecycle
        .use(sessionID, effect)
        .pipe(Effect.catchTag("SessionLifecycle.Closed", () => Effect.fail(new NotFoundError({ sessionID }))))
    const readInput = <A, E>(target: SessionInputExecution.Target, effect: Effect.Effect<A, E>) =>
      lifecycle
        .read(
          target.sessionID,
          Effect.gen(function* () {
            yield* result.get(target.sessionID)
            const claim = yield* lifecycle.capture(target.sessionID)
            const value = yield* effect
            if (!lifecycle.available(claim)) return yield* new NotFoundError({ sessionID: target.sessionID })
            return value
          }),
        )
        .pipe(
          Effect.catchTag("SessionLifecycle.Closed", () =>
            Effect.fail(new NotFoundError({ sessionID: target.sessionID })),
          ),
        )
    const result = Service.of({
      inputExecution: (target) => readInput(target, inputExecutions.get(target)),
      waitInput: (target, timeoutMs) => readInput(target, inputExecutions.wait(target, timeoutMs)),
      interruptInput: (target) =>
        readInput(target, inputExecutions.interrupt(target, execution.interrupt)).pipe(Effect.uninterruptible),
      remove: removal.remove,
      create: Effect.fn("V2Session.create")(function* (input) {
        const sessionID = input.id ?? SessionSchema.ID.create()
        const claim = yield* lifecycle.capture(sessionID).pipe(Effect.mapError(() => new NotFoundError({ sessionID })))
        return yield* lifecycle
          .owned(
            claim,
            Effect.gen(function* () {
              const adopt = (recorded: SessionSchema.Info) =>
                policies.adopt(sessionID, input.commandSandbox).pipe(Effect.as(recorded))
              const recorded = yield* store.get(sessionID)
              if (recorded) return yield* adopt(recorded)
              const parent = input.parentID
                ? yield* Effect.gen(function* () {
                    if (!(yield* store.get(input.parentID!)))
                      return yield* new NotFoundError({ sessionID: input.parentID! })
                    const captured = yield* policies.capture(input.parentID!)
                    yield* policies.adopt(input.parentID!, input.commandSandbox)
                    return captured
                  })
                : undefined
              // Backend probing and Location construction never hold a Session write lease.
              const policy =
                parent || !input.commandSandbox || input.commandSandbox === "off"
                  ? CommandSandboxPolicy.off
                  : yield* Effect.gen(function* () {
                      const sandbox = yield* CommandSandbox.Service
                      return yield* sandbox.preflight(input.commandSandbox!)
                    }).pipe(
                      Effect.provide(locations.get(input.location)),
                      Effect.mapError((error) =>
                        error instanceof CommandSandboxPolicy.Failure
                          ? error
                          : new CommandSandboxPolicy.Failure({
                              code: "unavailable",
                              message: "The command sandbox Location could not be prepared.",
                            }),
                      ),
                    )
              const project = yield* projects.resolve(input.location.directory)
              const prepared = parent
                ? yield* policies.prepareChild(parent, sessionID)
                : yield* policies.prepareRoot(sessionID, policy)
              const create = Effect.gen(function* () {
                const recorded = yield* store.get(sessionID)
                if (recorded) return yield* adopt(recorded)
                yield* db
                  .insert(ProjectTable)
                  .values({ id: project.id, worktree: project.directory, vcs: project.vcs?.type, sandboxes: [] })
                  .onConflictDoNothing()
                  .run()
                  .pipe(Effect.orDie)
                const now = Date.now()
                const info = SessionV1.SessionInfo.make({
                  id: sessionID,
                  parentID: input.parentID,
                  metadata: input.metadata,
                  slug: Slug.create(),
                  version: InstallationVersion,
                  projectID: project.id,
                  directory: input.location.directory,
                  path: path.relative(project.directory, input.location.directory).replaceAll("\\", "/"),
                  workspaceID: input.location.workspaceID ? WorkspaceV2.ID.make(input.location.workspaceID) : undefined,
                  title: input.title ?? `New session - ${new Date(now).toISOString()}`,
                  agent: input.agent,
                  model: input.model
                    ? {
                        id: ModelV2.ID.make(input.model.id),
                        providerID: input.model.providerID,
                        variant: input.model.variant,
                      }
                    : undefined,
                  cost: 0,
                  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
                  permission: input.permissions?.length
                    ? input.permissions.map((rule) => ({
                        permission: rule.action,
                        pattern: rule.resource,
                        action: rule.effect,
                      }))
                    : undefined,
                  time: { created: now, updated: now },
                })
                const projected = yield* events
                  .publish(
                    SessionV1.Event.Created,
                    { sessionID, info },
                    {
                      location: input.location,
                      id: prepared.eventID,
                      commit: () => prepared.commit.pipe(Effect.orDie),
                    },
                  )
                  .pipe(
                    Effect.as({ type: "created" } as const),
                    Effect.catchDefect((defect) => {
                      if (defect instanceof CommandSandboxPolicy.Failure) return Effect.fail(defect)
                      if (!(defect instanceof SessionProjector.SessionAlreadyProjected)) return Effect.die(defect)
                      return store
                        .get(sessionID)
                        .pipe(
                          Effect.flatMap((session) =>
                            session
                              ? adopt(session).pipe(Effect.map((session) => ({ type: "existing", session }) as const))
                              : Effect.die(defect),
                          ),
                        )
                    }),
                  )
                if (projected.type === "existing") return projected.session
                return yield* result.get(sessionID)
              })
              return yield* input.parentID
                ? lifecycle.child(input.parentID, sessionID, create)
                : lifecycle.use(sessionID, create)
            }),
          )
          .pipe(Effect.catchTag("SessionLifecycle.Closed", () => Effect.fail(new NotFoundError({ sessionID }))))
      }),
      fork: Effect.fn("V2Session.fork")(
        function* (input) {
          const source = yield* result.get(input.sessionID)
          if (
            yield* tasks
              .managed(input.sessionID)
              .pipe(Effect.mapError(() => new ManagedInputError({ sessionID: input.sessionID })))
          )
            return yield* new ManagedInputError({ sessionID: input.sessionID })
          if ((yield* execution.active).has(input.sessionID))
            return yield* new SessionHistoryCopy.Conflict({ message: "Cannot fork an active Session" })
          const sourcePolicy = yield* policies.get(input.sessionID)
          if (CommandSandboxPolicy.isConfined(sourcePolicy)) {
            yield* CommandSandboxPaths.verify(sourcePolicy)
          }
          const snapshot = yield* SessionHistoryCopy.captureForFork(db, {
            sessionID: input.sessionID,
            messageID: input.messageID,
            revertMessageID: source.revert?.messageID,
          })
          const truncated = input.messageID !== undefined || Boolean(source.revert?.messageID)
          const agent = truncated
            ? (snapshot.messages.findLast(
                (message): message is SessionMessage.AgentSwitched | SessionMessage.Assistant =>
                  message.type === "agent-switched" || message.type === "assistant",
              )?.agent ?? snapshot.initialAgent)
            : source.agent
          const model = truncated
            ? (snapshot.messages.findLast(
                (message): message is SessionMessage.ModelSwitched | SessionMessage.Assistant =>
                  message.type === "model-switched" || message.type === "assistant",
              )?.model ?? snapshot.initialModel)
            : source.model
          const forkedID = SessionSchema.ID.create()
          const claim = yield* lifecycle
            .capture(forkedID)
            .pipe(Effect.mapError(() => new NotFoundError({ sessionID: forkedID })))
          return yield* lifecycle
            .owned(
              claim,
              lifecycle.use(
                forkedID,
                Effect.gen(function* () {
                  const project = yield* projects.resolve(source.location.directory)
                  const prepared = yield* policies.prepareRoot(forkedID, sourcePolicy)
                  yield* db
                    .insert(ProjectTable)
                    .values({ id: project.id, worktree: project.directory, vcs: project.vcs?.type, sandboxes: [] })
                    .onConflictDoNothing()
                    .run()
                    .pipe(Effect.orDie)
                  const now = Date.now()
                  const info = SessionV1.SessionInfo.make({
                    id: forkedID,
                    parentID: undefined,
                    slug: Slug.create(),
                    version: InstallationVersion,
                    projectID: project.id,
                    directory: source.location.directory,
                    path: path.relative(project.directory, source.location.directory).replaceAll("\\", "/"),
                    workspaceID: source.location.workspaceID
                      ? WorkspaceV2.ID.make(source.location.workspaceID)
                      : undefined,
                    title: input.title?.trim() || forkedTitle(source.title),
                    agent,
                    model: model
                      ? {
                          id: ModelV2.ID.make(model.id),
                          providerID: model.providerID,
                          variant: model.variant,
                        }
                      : undefined,
                    cost: 0,
                    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
                    time: { created: now, updated: now },
                  })
                  yield* events
                    .publish(
                      SessionV1.Event.Created,
                      { sessionID: forkedID, info },
                      {
                        location: source.location,
                        id: prepared.eventID,
                        commit: () => prepared.commit.pipe(Effect.orDie),
                      },
                    )
                    .pipe(
                      Effect.catchDefect((defect) =>
                        defect instanceof CommandSandboxPolicy.Failure ? Effect.fail(defect) : Effect.die(defect),
                      ),
                    )
                  yield* SessionHistoryCopy.copy(db, events, snapshot, forkedID)
                  return yield* result.get(forkedID)
                }),
              ),
            )
            .pipe(Effect.tapError(() => removal.remove(forkedID).pipe(Effect.ignore)))
        },
        (effect, input) => mutate(input.sessionID, effect),
      ),
      get: Effect.fn("V2Session.get")(function* (sessionID) {
        const session = yield* store.get(sessionID)
        if (!session) return yield* new NotFoundError({ sessionID })
        return session
      }),
      update: Effect.fn("V2Session.update")(
        function* (input) {
          const row = yield* db
            .select()
            .from(SessionTable)
            .where(eq(SessionTable.id, input.sessionID))
            .get()
            .pipe(Effect.orDie)
          if (!row) return yield* new NotFoundError({ sessionID: input.sessionID })
          const now = Date.now()
          const archived =
            input.archived === undefined
              ? (row.time_archived ?? undefined)
              : input.archived === null || input.archived === 0
                ? undefined
                : input.archived
          const info = SessionV1.SessionInfo.make({
            id: input.sessionID,
            slug: row.slug,
            projectID: row.project_id,
            directory: row.directory,
            path: row.path ?? undefined,
            workspaceID: row.workspace_id ?? undefined,
            parentID: row.parent_id ?? undefined,
            title: input.title ?? row.title,
            version: row.version,
            agent: row.agent ?? undefined,
            model: row.model
              ? {
                  id: ModelV2.ID.make(row.model.id),
                  providerID: ProviderV2.ID.make(row.model.providerID),
                  variant: row.model.variant,
                }
              : undefined,
            cost: row.cost,
            tokens: {
              input: row.tokens_input,
              output: row.tokens_output,
              reasoning: row.tokens_reasoning,
              cache: { read: row.tokens_cache_read, write: row.tokens_cache_write },
            },
            metadata: row.metadata ?? undefined,
            share: row.share_url ? { url: row.share_url } : undefined,
            summary:
              row.summary_additions !== null ||
              row.summary_deletions !== null ||
              row.summary_files !== null ||
              row.summary_diffs !== null
                ? {
                    additions: row.summary_additions ?? 0,
                    deletions: row.summary_deletions ?? 0,
                    files: row.summary_files ?? 0,
                    diffs: row.summary_diffs ?? undefined,
                  }
                : undefined,
            revert: row.revert
              ? {
                  messageID: MessageID.make(row.revert.messageID),
                  partID: row.revert.partID ? PartID.make(row.revert.partID) : undefined,
                  snapshot: row.revert.snapshot,
                  diff: row.revert.diff,
                }
              : undefined,
            permission:
              input.permissions !== undefined
                ? input.permissions.map((rule) => ({
                    permission: rule.action,
                    pattern: rule.resource,
                    action: rule.effect,
                  }))
                : (row.permission ?? undefined),
            time: {
              created: row.time_created,
              updated: now,
              compacting: row.time_compacting ?? undefined,
              archived,
            },
          })
          yield* events.publish(SessionV1.Event.Updated, { sessionID: input.sessionID, info })
          return yield* result.get(input.sessionID)
        },
        (effect, input) => mutate(input.sessionID, effect),
      ),
      importArchive: Effect.fn("V2Session.importArchive")(function* (input) {
        const archiveID = Option.getOrUndefined(Schema.decodeUnknownOption(SessionSchema.ID)(input.info?.id))
        const created = yield* result.create({
          ...(archiveID ? { id: archiveID } : {}),
          location: input.location,
        })
        const rawTitle =
          typeof input.title === "string" && input.title.trim()
            ? input.title.trim()
            : typeof input.info?.title === "string" && input.info.title.trim()
              ? input.info.title.trim()
              : undefined
        if (rawTitle) {
          yield* result.update({ sessionID: created.id, title: rawTitle })
        }
        const messages = input.messages.flatMap((entry) => {
          const converted = convertImportedMessage(created.id, entry)
          return converted ? [converted] : []
        })
        if (messages.length > 0) {
          const createdEventID = yield* SessionIncarnation.created(db, created.id).pipe(Effect.orDie)
          if (createdEventID) {
            const timestamp = yield* DateTime.now
            const source = {
              sessionID: created.id,
              created: createdEventID,
              revision: NonNegativeInt.make(yield* EventV2.latestSequence(db, created.id)),
            }
            const count = NonNegativeInt.make(messages.length)
            yield* events.publish(SessionEvent.HistoryCopy.Started, {
              sessionID: created.id,
              timestamp,
              source,
              count,
            })
            for (const message of messages) {
              yield* events.publish(SessionEvent.HistoryCopy.Message, {
                sessionID: created.id,
                timestamp,
                source,
                sourceMessageID: message.id,
                message,
              })
            }
            yield* events.publish(SessionEvent.HistoryCopy.Completed, {
              sessionID: created.id,
              timestamp,
              source,
              count,
              todos: [],
            })
          }
        }
        return yield* result.get(created.id)
      }),
      children: Effect.fn("V2Session.children")(function* (sessionID) {
        yield* result.get(sessionID)
        const rows = yield* db
          .select()
          .from(SessionTable)
          .where(eq(SessionTable.parent_id, sessionID))
          .orderBy(asc(SessionTable.time_created), asc(SessionTable.id))
          .all()
          .pipe(Effect.orDie)
        return rows.map((row) => fromRow(row))
      }),
      diff: Effect.fn("V2Session.diff")(function* (sessionID) {
        const session = yield* result.get(sessionID)
        const row = yield* db
          .select({ summary_diffs: SessionTable.summary_diffs })
          .from(SessionTable)
          .where(eq(SessionTable.id, sessionID))
          .get()
          .pipe(Effect.orDie)
        const legacyDiffs: FileDiff.Info[] = (row?.summary_diffs ?? []).map((item) => ({
          ...(item.file === undefined ? {} : { file: item.file }),
          ...(item.patch === undefined ? {} : { patch: item.patch }),
          additions: item.additions,
          deletions: item.deletions,
          ...(item.status === undefined ? {} : { status: item.status }),
        }))
        const messages = yield* store.context(sessionID).pipe(Effect.catch(() => Effect.succeed([])))
        const assistantSnapshots = messages.flatMap((message) =>
          message.type === "assistant" && message.snapshot ? [message.snapshot] : [],
        )
        const from = assistantSnapshots.find((item) => item.start)?.start
        if (!from) return legacyDiffs
        const lastEnd = assistantSnapshots.findLast((item) => item.end)?.end
        return yield* Effect.gen(function* () {
          const snapshot = yield* Snapshot.Service
          const to = lastEnd ?? (yield* snapshot.capture())
          if (!to || from === to) return legacyDiffs
          const diffs = yield* snapshot.diff({ from: Snapshot.ID.make(from), to: Snapshot.ID.make(to) })
          return diffs.map((item) => ({
            file: item.path,
            patch: item.patch,
            additions: item.additions,
            deletions: item.deletions,
            status: item.status,
          }))
        }).pipe(
          Effect.provide(locations.get(session.location)),
          Effect.catch(() => Effect.succeed(legacyDiffs)),
        )
      }),
      list: Effect.fn("V2Session.list")(function* (input = {}) {
        const direction = input.anchor?.direction ?? "next"
        const requestedOrder = input.order ?? "desc"
        const order = direction === "previous" ? (requestedOrder === "asc" ? "desc" : "asc") : requestedOrder
        const sortColumn = SessionTable.time_created
        const conditions: SQL[] = []
        if ("directory" in input)
          conditions.push(inArray(SessionTable.directory, migratedWorktreePaths(global.data, input.directory)))
        if (input.workspaceID) conditions.push(eq(SessionTable.workspace_id, input.workspaceID))
        if ("project" in input) conditions.push(eq(SessionTable.project_id, input.project))
        if (input.search) conditions.push(like(SessionTable.title, `%${input.search}%`))
        if (input.anchor) {
          conditions.push(
            order === "asc"
              ? or(
                  gt(sortColumn, input.anchor.time),
                  and(eq(sortColumn, input.anchor.time), gt(SessionTable.id, input.anchor.id)),
                )!
              : or(
                  lt(sortColumn, input.anchor.time),
                  and(eq(sortColumn, input.anchor.time), lt(SessionTable.id, input.anchor.id)),
                )!,
          )
        }
        const query = db
          .select()
          .from(SessionTable)
          .where(conditions.length > 0 ? and(...conditions) : undefined)
          .orderBy(
            order === "asc" ? asc(sortColumn) : desc(sortColumn),
            order === "asc" ? asc(SessionTable.id) : desc(SessionTable.id),
          )
        const rows = yield* (input.limit === undefined ? query.all() : query.limit(input.limit).all()).pipe(
          Effect.orDie,
        )
        return (direction === "previous" ? rows.toReversed() : rows).map((row) => fromRow(row))
      }),
      messages: Effect.fn("V2Session.messages")(function* (input) {
        yield* result.get(input.sessionID)
        const direction = input.cursor?.direction ?? "next"
        const requestedOrder = input.order ?? "desc"
        const order = direction === "previous" ? (requestedOrder === "asc" ? "desc" : "asc") : requestedOrder
        const anchor = input.cursor
          ? yield* db
              .select({ seq: SessionMessageTable.seq })
              .from(SessionMessageTable)
              .where(
                and(eq(SessionMessageTable.session_id, input.sessionID), eq(SessionMessageTable.id, input.cursor.id)),
              )
              .get()
              .pipe(Effect.orDie)
          : undefined
        if (input.cursor && !anchor) return []
        const boundary = anchor
          ? order === "asc"
            ? gt(SessionMessageTable.seq, anchor.seq)
            : lt(SessionMessageTable.seq, anchor.seq)
          : undefined
        const where = boundary
          ? and(eq(SessionMessageTable.session_id, input.sessionID), boundary)
          : eq(SessionMessageTable.session_id, input.sessionID)
        const query = db
          .select()
          .from(SessionMessageTable)
          .where(where)
          .orderBy(order === "asc" ? asc(SessionMessageTable.seq) : desc(SessionMessageTable.seq))
        const rows = yield* (input.limit === undefined ? query.all() : query.limit(input.limit).all()).pipe(
          Effect.orDie,
        )
        return yield* Effect.forEach(direction === "previous" ? rows.toReversed() : rows, decode)
      }),
      message: Effect.fn("V2Session.message")(function* (input) {
        const stored = yield* store.message(input.messageID)
        return stored?.sessionID === input.sessionID ? stored.message : undefined
      }),
      context: Effect.fn("V2Session.context")(function* (sessionID) {
        yield* result.get(sessionID)
        return yield* store.context(sessionID)
      }),
      events: (input) =>
        Stream.unwrap(
          result
            .get(input.sessionID)
            .pipe(Effect.as(events.durable({ aggregateID: input.sessionID, after: input.after }))),
        ).pipe(Stream.filter((event): event is SessionEvent.DurableEvent => isDurableSessionEvent(event))),
      history: Effect.fn("V2Session.history")(function* (input) {
        yield* result.get(input.sessionID)
        return yield* EventV2.readAggregate(db, {
          ...input,
          aggregateID: input.sessionID,
          manifest: SessionDurable,
        })
      }),
      prompt: Effect.fn("V2Session.prompt")((input) =>
        mutate(
          input.sessionID,
          Effect.uninterruptible(
            Effect.gen(function* () {
              yield* result.get(input.sessionID)
              if (
                yield* tasks
                  .managed(input.sessionID)
                  .pipe(Effect.mapError(() => new ManagedInputError({ sessionID: input.sessionID })))
              )
                return yield* new ManagedInputError({ sessionID: input.sessionID })
              const prompt = resolvePrompt(input.prompt)
              const messageID = input.id ?? SessionMessage.ID.create()
              const delivery = input.delivery ?? "steer"
              const expected = {
                sessionID: input.sessionID,
                messageID,
                prompt,
                delivery,
                executionPolicy: input.executionPolicy,
              }
              const claim = yield* lifecycle.capture(input.sessionID)
              const admitted = yield* inputAdmission.admit(
                claim,
                Effect.gen(function* () {
                  const existing = yield* SessionInput.find(db, messageID)
                  const admitted = yield* SessionInput.admit(db, events, {
                    id: messageID,
                    sessionID: input.sessionID,
                    prompt,
                    delivery,
                    executionPolicy: input.executionPolicy,
                  }).pipe(
                    Effect.catchDefect((defect) =>
                      defect instanceof SessionInput.LifecycleConflict
                        ? new PromptConflictError({ sessionID: input.sessionID, messageID })
                        : Effect.die(defect),
                    ),
                  )
                  if (!SessionInput.equivalent(admitted, expected))
                    return yield* new PromptConflictError({ sessionID: input.sessionID, messageID })
                  return { value: admitted, changed: existing === undefined && admitted.promotedSeq === undefined }
                }),
              )
              if (input.resume !== false) yield* execution.wake(admitted.sessionID)
              return admitted
            }),
          ),
        ),
      ),
      shell: Effect.fn("V2Session.shell")(
        function* (input) {
          const session = yield* result.get(input.sessionID)
          if (
            yield* tasks
              .managed(input.sessionID)
              .pipe(Effect.mapError(() => new ManagedInputError({ sessionID: input.sessionID })))
          )
            return yield* new ManagedInputError({ sessionID: input.sessionID })
          const messageID = input.id ?? SessionMessage.ID.create()
          const callID = `shell_${crypto.randomUUID().slice(0, 12)}`
          const startedAt = yield* DateTime.now
          yield* events.publish(SessionEvent.Shell.Started, {
            sessionID: input.sessionID,
            messageID,
            callID,
            command: input.command,
            timestamp: startedAt,
          })
          const output = yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const shellEnv = yield* ShellEnvironment.Service
            const location = yield* Location.Service
            const entries = yield* config.entries()
            const configuredShell = Config.latest(entries, "shell")
            const shellPath = Shell.preferred(configuredShell)
            const shellArgs = Shell.args(shellPath, input.command, location.directory)
            const overrides = yield* shellEnv.resolve({
              cwd: location.directory,
              sessionID: input.sessionID,
              callID,
            })
            const env = ShellEnvironment.subprocessEnv(overrides, { scrub: false })
            const run = yield* proc
              .run(
                ChildProcess.make(shellPath, shellArgs, {
                  cwd: location.directory,
                  env,
                  extendEnv: false,
                }),
                {
                  combineOutput: true,
                  maxOutputBytes: 1024 * 1024,
                  timeout: "2 minutes",
                },
              )
              .pipe(
                Effect.map((res) => (res.output ?? res.stdout).toString("utf8")),
                Effect.catch((error) => Effect.succeed(error.message)),
              )
            return run
          }).pipe(
            Effect.provide(locations.get(session.location)),
            Effect.catchCause((cause) => Effect.succeed(Cause.pretty(cause))),
          )
          const completedAt = yield* DateTime.now
          yield* events.publish(SessionEvent.Shell.Ended, {
            sessionID: input.sessionID,
            callID,
            output,
            timestamp: completedAt,
          })
          return SessionMessage.Shell.make({
            id: messageID,
            type: "shell",
            callID,
            command: input.command,
            output,
            time: { created: startedAt, completed: completedAt },
          })
        },
        (effect, input) => mutate(input.sessionID, effect),
      ),
      skill: Effect.fn("V2Session.skill")(function* () {
        return yield* new OperationUnavailableError({ operation: "skill" })
      }),
      switchAgent: Effect.fn("V2Session.switchAgent")(
        function* (input) {
          yield* result.get(input.sessionID)
          yield* events.publish(SessionEvent.AgentSwitched, {
            sessionID: input.sessionID,
            messageID: SessionMessage.ID.create(),
            timestamp: yield* DateTime.now,
            agent: input.agent,
          })
        },
        (effect, input) => mutate(input.sessionID, effect),
      ),
      switchModel: Effect.fn("V2Session.switchModel")(
        function* (input) {
          const session = yield* result.get(input.sessionID)
          if (
            session.model?.providerID === input.model.providerID &&
            session.model.id === input.model.id &&
            (session.model.variant ?? "default") === (input.model.variant ?? "default")
          )
            return
          yield* events.publish(SessionEvent.ModelSwitched, {
            sessionID: input.sessionID,
            messageID: SessionMessage.ID.create(),
            timestamp: yield* DateTime.now,
            model: input.model,
          })
        },
        (effect, input) => mutate(input.sessionID, effect),
      ),
      compact: Effect.fn("V2Session.compact")(function* (input) {
        yield* result.get(input.sessionID)
        yield* execution.compact(input.sessionID)
      }),
      wait: Effect.fn("V2Session.wait")(function* (sessionID) {
        yield* result.get(sessionID)
        yield* execution.wait(sessionID)
      }),
      active: execution.active,
      restore: Effect.fn("V2Session.restore")(
        function* (sessionID) {
          const { SessionScheduleRuntime } = yield* Effect.promise(() => import("./session/schedule"))
          const session = yield* result.get(sessionID)
          return yield* execution.control(
            sessionID,
            SessionScheduleRuntime.Service.use((runtime) => runtime.restore(sessionID)).pipe(
              Effect.provide(locations.get(session.location)),
            ),
          )
        },
        (effect, sessionID) =>
          lifecycle
            .run(sessionID, effect)
            .pipe(Effect.catchTag("SessionLifecycle.Closed", () => Effect.fail(new NotFoundError({ sessionID })))),
      ),
      resume: Effect.fn("V2Session.resume")(function* (sessionID) {
        yield* result.get(sessionID)
        yield* execution.resume(sessionID)
      }),
      interrupt: Effect.fn("V2Session.interrupt")((sessionID) =>
        Effect.uninterruptible(execution.interrupt(sessionID)),
      ),
      revert: {
        stage: Effect.fn("V2Session.revert.stage")(
          function* (input) {
            const session = yield* result.get(input.sessionID)
            return yield* SessionRevert.stage({ session, messageID: input.messageID, files: input.files }).pipe(
              Effect.provideService(Database.Service, database),
              Effect.provideService(EventV2.Service, events),
              Effect.provide(locations.get(session.location)),
            )
          },
          (effect, input) => mutate(input.sessionID, effect),
        ),
        clear: Effect.fn("V2Session.revert.clear")(
          function* (sessionID) {
            const session = yield* result.get(sessionID)
            yield* SessionRevert.clear(session).pipe(
              Effect.provideService(EventV2.Service, events),
              Effect.provide(locations.get(session.location)),
            )
          },
          (effect, sessionID) => mutate(sessionID, effect),
        ),
        commit: Effect.fn("V2Session.revert.commit")(
          function* (sessionID) {
            const session = yield* result.get(sessionID)
            yield* SessionRevert.commit(session).pipe(Effect.provideService(EventV2.Service, events))
          },
          (effect, sessionID) => mutate(sessionID, effect),
        ),
      },
    })

    return result
  }),
)

const resolvePrompt = (input: PromptInput.Prompt) =>
  Prompt.make({
    text: input.text,
    agents: input.agents,
    files: input.files?.map((file) => {
      const dataMime = file.uri.match(/^data:([^;,]+)[;,]/i)?.[1]
      const target = URL.canParse(file.uri) ? new URL(file.uri).pathname : (file.name ?? file.uri)
      return {
        ...file,
        mime: dataMime ?? (target.endsWith("/") ? "application/x-directory" : FSUtil.mimeType(target)),
      }
    }),
  })

function forkedTitle(title: string) {
  const match = title.match(/^(.+) \(fork #(\d+)\)$/)
  if (match) return `${match[1]} (fork #${Number.parseInt(match[2], 10) + 1})`
  return `${title} (fork #1)`
}

const decodeV2Message = Schema.decodeUnknownOption(SessionMessage.Message)

function convertImportedMessage(sessionID: SessionSchema.ID, raw: unknown): SessionMessage.Message | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const record = raw as Record<string, unknown>
  const direct = decodeV2Message(record)
  if (Option.isSome(direct)) {
    const id = SessionMessage.ID.create()
    return direct.value.type === "synthetic" ? { ...direct.value, id, sessionID } : { ...direct.value, id }
  }
  const info = record.info
  if (!info || typeof info !== "object") return undefined
  const meta = info as Record<string, unknown>
  const parts = Array.isArray(record.parts)
    ? record.parts.filter((part): part is Record<string, unknown> => Boolean(part) && typeof part === "object")
    : []
  const timeRecord = meta.time && typeof meta.time === "object" ? (meta.time as Record<string, unknown>) : undefined
  const createdMs = typeof timeRecord?.created === "number" && Number.isFinite(timeRecord.created) ? timeRecord.created : Date.now()
  const completedMs =
    typeof timeRecord?.completed === "number" && Number.isFinite(timeRecord.completed) ? timeRecord.completed : undefined
  const id = SessionMessage.ID.create()
  if (meta.role === "user") {
    const text = parts
      .flatMap((part) => (part.type === "text" && typeof part.text === "string" ? [part.text] : []))
      .join("\n")
    return SessionMessage.User.make({
      id,
      type: "user",
      text,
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
  const agent = typeof meta.agent === "string" && meta.agent ? meta.agent : typeof meta.mode === "string" && meta.mode ? meta.mode : "build"
  const tokensRaw = meta.tokens && typeof meta.tokens === "object" ? (meta.tokens as Record<string, unknown>) : undefined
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
      providerID: ProviderV2.ID.make(providerID),
      id: ModelV2.ID.make(modelID),
      ...(typeof meta.variant === "string" && meta.variant ? { variant: ModelV2.VariantID.make(meta.variant) } : {}),
    },
    content,
    ...(typeof meta.cost === "number" && Number.isFinite(meta.cost) ? { cost: meta.cost } : {}),
    ...(tokens ? { tokens } : {}),
    time: {
      created: DateTime.makeUnsafe(createdMs),
      ...(completedMs !== undefined ? { completed: DateTime.makeUnsafe(completedMs) } : {}),
    },
  })
}

export const node = makeGlobalNode({
  service: Service,
  layer: layer.pipe(Layer.orDie),
  deps: [
    SessionInputAdmission.node,
    SessionInputExecution.node,
    SessionLifecycle.node,
    SessionCommandSandbox.node,
    SessionRemoval.node,
    Database.node,
    Global.node,
    EventV2.node,
    ProjectV2.node,
    SessionExecution.node,
    SessionStore.node,
    SessionManagedChild.node,
    LocationServiceMap.node,
    SessionProjector.node,
    AppProcess.node,
  ],
})
