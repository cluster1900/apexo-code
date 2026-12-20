import { codeReviewAvailable } from "@apexo/sdk/v2/code-review"
import { taskMessageDraft } from "@apexo/sdk/v2/task-message"
import { createTaskPoller, taskPollDelay } from "@apexo/sdk/v2/task-polling"
import { nextSessionMode } from "@apexo/sdk/v2/grok-commands"
import { nativeMemoryActions } from "@apexo/tui/util/session-memory"
import { mcpActions } from "@apexo/tui/component/mcp-browser"
import { pluginsActions } from "@apexo/tui/component/plugins-browser"
import { workflowActions } from "@apexo/tui/component/workflow-browser"
import { taskActions, type TaskItem } from "@apexo/tui/util/session-tasks"
import { goalActions } from "@apexo/tui/component/session-goal"
// Top-level orchestrator for `apexo --mini`.
//
// Wires the boot sequence, lifecycle (renderer + footer), stream transport,
// and prompt queue together into a single session loop. Two entry points:
//
//   runInteractiveMode     -- used when an SDK client already exists (attach mode)
//   runInteractiveLocalMode -- used for local in-process mode (no server)
//
// Both delegate to runInteractiveRuntime, which:
//   1. resolves TUI config, model info, and session history,
//   2. creates the split-footer lifecycle (renderer + RunFooter),
//   3. starts the stream transport (SDK event subscription), lazily for fresh
//      local sessions,
//   4. runs the prompt queue until the footer closes.
import { Flag } from "@apexo/core/flag/flag"
import { SessionMessage } from "@apexo/schema/session-message"
import { nativeSessionTransport } from "@apexo/tui/transport/native-session"
import { createRunDemo } from "./demo"
import {
  resolveNativeModelInfo,
  resolveNativeSessionInfo,
  resolveRunTuiConfig,
} from "./runtime.boot"
import { createRuntimeLifecycle } from "./runtime.lifecycle"
import { trace } from "./trace"
import { cycleVariant, formatModelLabel, resolveSavedVariant, resolveVariant, saveVariant } from "./variant.shared"
import type {
  LocalReplayAnchor,
  LocalReplayRow,
  RunAgent,
  RunInput,
  RunPrompt,
  RunProvider,
  StreamCommit,
} from "./types"

/** @internal Exported for testing */
export { pickVariant, resolveVariant } from "./variant.shared"

/** @internal Exported for testing */
export { runPromptQueue } from "./runtime.queue"

type BootContext = Pick<
  RunInput,
  "sdk" | "native" | "directory" | "sessionID" | "sessionTitle" | "resume" | "agent" | "model" | "variant"
>

type CreateSessionInput = {
  agent: string | undefined
  model: RunInput["model"]
  variant: string | undefined
}

type CreateSession = (sdk: RunInput["sdk"], input: CreateSessionInput) => Promise<{ id: string; title?: string }>

type RunRuntimeInput = {
  startupNotice?: string
  signal?: AbortSignal
  boot: () => Promise<BootContext>
  afterPaint?: (ctx: BootContext) => Promise<void> | void
  resolveSession?: (
    ctx: BootContext,
  ) => Promise<{ sessionID: string; sessionTitle?: string; agent?: string | undefined }>
  createSession?: (ctx: BootContext, input: CreateSessionInput) => Promise<ResolvedSession>
  files: RunInput["files"]
  initialInput?: string
  thinking: boolean
  backgroundSubagents: boolean
  replay?: boolean
  replayLimit?: number
  demo?: RunInput["demo"]
  sandboxProfile?: () => string
  setSandboxProfile?: (profile: string) => void
}

type StreamTransportModule = Pick<
  Awaited<typeof import("./stream.transport")>,
  "createSessionTransport" | "formatUnknownError"
>

export type RunRuntimeDeps = {
  createRuntimeLifecycle?: typeof createRuntimeLifecycle
  streamTransport?: Promise<StreamTransportModule>
}

type StreamState = {
  mod: StreamTransportModule
  handle: Awaited<ReturnType<StreamTransportModule["createSessionTransport"]>>
}

type ResolvedSession = {
  sessionID: string
  sessionTitle?: string
  agent?: string | undefined
}

function createSessionResolver(fn?: CreateSession) {
  if (!fn) {
    return undefined
  }

  return async (ctx: BootContext, input: CreateSessionInput): Promise<ResolvedSession> => {
    const created = await fn(ctx.sdk, input)
    if (!created.id) {
      throw new Error("Failed to create session")
    }

    return {
      sessionID: created.id,
      sessionTitle: created.title,
      agent: input.agent,
    }
  }
}

type RuntimeState = {
  agents: RunAgent[]
  alwaysApprove: boolean
  previousAgent: string
  shown: boolean
  aborting: boolean
  model: RunInput["model"]
  providers: RunProvider[]
  variants: string[]
  limits: Record<string, number>
  activeVariant: string | undefined
  sessionID: string
  history: RunPrompt[]
  localRows: LocalReplayRow[]
  sessionTitle?: string
  agent: string | undefined
  switching?: Promise<void>
  demo?: ReturnType<typeof createRunDemo>
  selectSubagent?: (sessionID: string | undefined) => void
  session?: Promise<void>
  stream?: Promise<StreamState>
}

function hasSession(input: RunRuntimeInput, state: RuntimeState) {
  return !input.resolveSession || !!state.sessionID
}

function eagerStream(input: RunRuntimeInput, ctx: BootContext) {
  return ctx.resume === true || !input.resolveSession || !!input.demo
}

function variantsFor(providers: RunProvider[], model: RunInput["model"]) {
  if (!model) {
    return []
  }

  return Object.keys(providers.find((item) => item.id === model.providerID)?.models?.[model.modelID]?.variants ?? {})
}

const RESIZE_DELAY = 250
const LOCAL_REPLAY_ROW_LIMIT = 100

async function resolveExitTitle(
  native: NonNullable<RunInput["native"]>,
  input: RunRuntimeInput,
  state: RuntimeState,
): Promise<string | undefined> {
  if (!state.shown || !hasSession(input, state)) {
    return undefined
  }

  return native
    .get(state.sessionID)
    .then((value) => value.title ?? undefined)
    .catch(() => undefined)
}

// Core runtime loop. Boot resolves the SDK context, then we set up the
// lifecycle (renderer + footer), wire the stream transport for SDK events,
// and feed prompts through the queue until the user exits.
//
// Files only attach on the first prompt turn -- after that, includeFiles
// flips to false so subsequent turns don't re-send attachments.
async function runInteractiveRuntime(input: RunRuntimeInput, deps: RunRuntimeDeps = {}): Promise<void> {
  const start = performance.now()
  const log = trace()
  const tuiConfigTask = resolveRunTuiConfig()
  const ctx = await input.boot()
  const native = ctx.native ?? nativeSessionTransport(ctx.sdk, ctx.directory, input.signal)
  const modelTask = resolveNativeModelInfo(native, ctx.model)
  const sessionTask =
    ctx.resume === true
      ? resolveNativeSessionInfo(native, ctx.sessionID, ctx.model)
      : Promise.resolve({
          first: true,
          history: [],
          variant: undefined,
        })
  const savedTask = resolveSavedVariant(ctx.model)
  const [tuiConfig, session, savedVariant] = await Promise.all([tuiConfigTask, sessionTask, savedTask])
  const state: RuntimeState = {
    shown: !session.first,
    aborting: false,
    model: ctx.model,
    providers: [],
    variants: [],
    limits: {},
    activeVariant: resolveVariant(ctx.variant, session.variant, savedVariant, []),
    sessionID: ctx.sessionID,
    history: [...session.history],
    localRows: [],
    sessionTitle: ctx.sessionTitle,
    agent: ctx.agent,
    agents: [],
    alwaysApprove: false,
    previousAgent: "build",
  }
  let refreshTasks = async (_afterCurrent = false) => {}
  let rescheduleTasks = () => {}
  let taskWorking = false
  let taskOpened = false
  let taskFocused = true
  const ensureSession = () => {
    if (!input.resolveSession || state.sessionID) {
      return Promise.resolve()
    }

    if (state.session) {
      return state.session
    }

    state.session = input.resolveSession(ctx).then((next) => {
      state.sessionID = next.sessionID
      void refreshTasks(true)
      state.sessionTitle = next.sessionTitle ?? state.sessionTitle
      state.agent = next.agent
    })
    return state.session
  }

  const tasks = taskActions(
    ctx.sdk,
    () => state.sessionID,
    async () => "native",
  )
  const setAgent = async (agent: string) => {
    await ensureSession()
    await native.switchAgent({ sessionID: state.sessionID, agent })
    state.agent = agent
    footer.event({ type: "stream.patch", patch: { agent, status: `${agent} agent` } })
  }
  const setPermissionMode = async (mode: "normal" | "review" | "auto") => {
    await ensureSession()
    await native.setPermissionReview(state.sessionID, mode === "review" ? "review" : "manual")
    state.alwaysApprove = mode === "auto"
    footer.event({
      type: "stream.patch",
      patch: {
        permissionMode: mode,
        status: mode === "auto" ? "Always-approve mode" : mode === "review" ? "Auto-review mode" : "Normal mode",
      },
    })
  }
  const shell = await (deps.createRuntimeLifecycle ?? createRuntimeLifecycle)({
    directory: ctx.directory,
    findFiles: (query) =>
      ctx.sdk.v2.fs
        .find({ query })
        .then((x) => (x.data?.data ?? []).map((item) => item.path))
        .catch(() => []),
    agents: [],
    resources: [],
    sessionID: state.sessionID,
    sessionTitle: state.sessionTitle,
    getSessionID: () => state.sessionID,
    first: session.first,
    history: session.history,
    agent: state.agent,
    model: state.model,
    variant: state.activeVariant,
    tuiConfig,
    backgroundSubagents: input.backgroundSubagents,
    renderStatusLine: async (context, signal) => {
      const response = await ctx.sdk.v2.statusLine
        .render({ statusLineRenderRequest: { context } }, { signal })
        .catch(() => undefined)
      return response?.data
    },
    onPermissionReply: async (next) => {
      if (state.demo?.permission(next)) {
        return
      }

      log?.write("send.permission.reply", next)
      if (!next.sessionID) throw new Error("Native permission reply is missing its original Session")
      await native.replyPermission({ sessionID: next.sessionID, requestID: next.requestID, reply: next.reply })
    },
    onQuestionReply: async (next) => {
      if (state.demo?.questionReply(next)) {
        return
      }

      if (!next.sessionID || !next.answers)
        throw new Error("Native question reply is missing its original Session or answers")
      await native.replyQuestion({
        sessionID: next.sessionID,
        requestID: next.requestID,
        questionV2Reply: { answers: next.answers },
      })
    },
    onQuestionReject: async (next) => {
      if (state.demo?.questionReject(next)) {
        return
      }

      if (!next.sessionID) throw new Error("Native question rejection is missing its original Session")
      await native.rejectQuestion({ sessionID: next.sessionID, requestID: next.requestID })
    },
    onCycleVariant: () => {
      if (!state.model || state.variants.length === 0) {
        return {
          status: "no variants available",
        }
      }

      state.activeVariant = cycleVariant(state.activeVariant, state.variants)
      saveVariant(state.model, state.activeVariant)
      return {
        status: state.activeVariant ? `variant ${state.activeVariant}` : "variant default",
        modelLabel: formatModelLabel(state.model, state.activeVariant, state.providers),
        variant: state.activeVariant,
      }
    },
    onModelSelect: async (model) => {
      if (state.model?.providerID === model.providerID && state.model.modelID === model.modelID) {
        return
      }

      state.model = model
      state.activeVariant = undefined
      state.variants = variantsFor(state.providers, model)
      const switching = resolveSavedVariant(model).then((saved) => {
        const current = state.model
        if (!current || current.providerID !== model.providerID || current.modelID !== model.modelID) {
          return
        }

        state.activeVariant = resolveVariant(ctx.variant, undefined, saved, state.variants)
      })
      state.switching = switching
      await switching
      if (state.switching === switching) {
        state.switching = undefined
      }

      const current = state.model
      if (!current || current.providerID !== model.providerID || current.modelID !== model.modelID) {
        return
      }

      return {
        modelLabel: formatModelLabel(model, state.activeVariant, state.providers),
        status: `model ${model.modelID}`,
        variant: state.activeVariant,
        variants: state.variants,
      }
    },
    onVariantSelect: async (variant) => {
      if (!state.model || state.variants.length === 0) {
        return {
          status: "no variants available",
        }
      }

      if (variant && !state.variants.includes(variant)) {
        return {
          status: `variant ${variant} unavailable`,
        }
      }

      state.activeVariant = variant
      saveVariant(state.model, state.activeVariant)
      return {
        status: state.activeVariant ? `variant ${state.activeVariant}` : "variant default",
        modelLabel: formatModelLabel(state.model, state.activeVariant, state.providers),
        variant: state.activeVariant,
        variants: state.variants,
      }
    },
    onInterrupt: () => {
      if (!hasSession(input, state) || state.aborting) {
        return
      }

      state.aborting = true
      void native
        .interrupt(state.sessionID)
        .catch(() => {})
        .finally(() => {
          state.aborting = false
        })
    },
    goalActions: goalActions(
      ctx.sdk,
      async () => {
        await ensureSession()
        if (!state.sessionID) throw new Error("Session is unavailable")
        return state.sessionID
      },
      async () => {
        if (state.model)
          return {
            agent: state.agent ?? "build",
            model: { id: state.model.modelID, providerID: state.model.providerID, variant: state.activeVariant },
          }
        await ensureSession()
        const current = state.sessionID ? await native.get(state.sessionID) : undefined
        return current?.model ? { agent: state.agent ?? current.agent ?? "build", model: current.model } : undefined
      },
      async () => "native",
    ),
    pluginsActions: pluginsActions(ctx.sdk, ctx.directory),
    mcpActions: mcpActions(ctx.sdk, ctx.directory, () => state.sessionID),
    workflowActions: workflowActions(
      ctx.sdk,
      async () => {
        await ensureSession()
        if (!state.sessionID) throw new Error("Session is unavailable")
        return state.sessionID
      },
      () =>
        state.model
          ? {
              agent: state.agent ?? "build",
              model: { id: state.model.modelID, providerID: state.model.providerID, variant: state.activeVariant },
            }
          : undefined,
    ),
    mcpElicitation: { api: ctx.sdk.v2.mcpElicitation, sessions: () => (state.sessionID ? [state.sessionID] : []) },
    onTogglePermissionReview: async () => {
      await ensureSession()
      const current = await native.permissionReview(state.sessionID)
      const mode = !state.alwaysApprove && current.mode === "review" ? "normal" : "review"
      await setPermissionMode(mode)
      return mode === "review"
    },
    modeActions: {
      cycleAgent: async () => {
        const agents = state.agents.filter((agent) => agent.mode !== "subagent" && !agent.hidden)
        const next = agents[(agents.findIndex((agent) => agent.name === state.agent) + 1) % agents.length]
        if (next) await setAgent(next.name)
      },
      cycle: async () => {
        await ensureSession()
        const review = (await native.permissionReview(state.sessionID)).mode === "review"
        const next = nextSessionMode(
          state.agent === "plan" ? "plan" : state.alwaysApprove ? "always-approve" : review ? "auto" : "normal",
          { plan: state.agents.some((agent) => agent.name === "plan"), auto: true },
        )
        if (next === "plan") {
          state.previousAgent = state.agent ?? "build"
          await setAgent("plan")
          await setPermissionMode("normal")
          return
        }
        if (state.agent === "plan") await setAgent(state.previousAgent)
        await setPermissionMode(next === "auto" ? "review" : next === "always-approve" ? "auto" : "normal")
      },
      toggleAlwaysApprove: () => setPermissionMode(state.alwaysApprove ? "normal" : "auto"),
    },
    codeReviewActions: {
      available: async () => {
        await ensureSession()
        return codeReviewAvailable(ctx.sdk, state.sessionID)
      },
      list: async (after, signal) => {
        await ensureSession()
        return (
          await ctx.sdk.v2.codeReview.list(
            { sessionID: state.sessionID, ...(after ? { after } : {}) },
            { signal, throwOnError: true },
          )
        ).data
      },
      get: async (reviewID, signal, workspace) =>
        (
          await ctx.sdk.v2.codeReview.get(
            { sessionID: state.sessionID, reviewID, ...(workspace ? { compareWorkspace: "true" as const } : {}) },
            { signal, throwOnError: true },
          )
        ).data,
      start: async (codeReviewInput, signal) => {
        await ensureSession()
        return (
          await ctx.sdk.v2.codeReview.start(
            { sessionID: state.sessionID, codeReviewInput },
            { signal, throwOnError: true },
          )
        ).data
      },
      cancel: async (reviewID, signal) =>
        (await ctx.sdk.v2.codeReview.cancel({ sessionID: state.sessionID, reviewID }, { signal, throwOnError: true }))
          .data,
    },
    sideQuestionActions: {
      list: async (signal) => {
        await ensureSession()
        return (await ctx.sdk.v2.sideQuestion.list({ sessionID: state.sessionID }, { signal, throwOnError: true })).data
      },
      ask: async (sideQuestionInput, signal) => {
        await ensureSession()
        return (
          await ctx.sdk.v2.sideQuestion.ask(
            { sessionID: state.sessionID, sideQuestionInput },
            { signal, throwOnError: true },
          )
        ).data
      },
      cancel: async (questionID, signal) =>
        (
          await ctx.sdk.v2.sideQuestion.cancel(
            { sessionID: state.sessionID, questionID },
            { signal, throwOnError: true },
          )
        ).data,
    },
    commandSandboxActions: {
      get: async (signal) =>
        state.sessionID
          ? (await ctx.sdk.v2.session.sandbox({ sessionID: state.sessionID }, { signal, throwOnError: true })).data
          : undefined,
      catalog: async (signal) => (await ctx.sdk.v2.sandbox.catalog(undefined, { signal, throwOnError: true })).data,
      native: () => true,
      selected: input.sandboxProfile,
      select: input.setSandboxProfile,
    },
    hooksActions: {
      trust: async (hostHooksRepositoryTrust, signal) => {
        await ensureSession()
        return (
          await ctx.sdk.v2.hooks.trust(
            {
              sessionID: state.sessionID,
              hostHooksRepositoryTrust: {
                root: hostHooksRepositoryTrust.root,
                token: hostHooksRepositoryTrust.token,
                trusted: hostHooksRepositoryTrust.trusted,
              },
            },
            { signal, throwOnError: true },
          )
        ).data
      },
      preference: async (hookID, enabled, signal) => {
        await ensureSession()
        return (
          await ctx.sdk.v2.hooks.preference(
            { sessionID: state.sessionID, hostHooksPreference: { hookID, enabled } },
            { signal, throwOnError: true },
          )
        ).data
      },
      get: async (signal) => {
        await ensureSession()
        return (await ctx.sdk.v2.hooks.get({ sessionID: state.sessionID }, { signal, throwOnError: true })).data
      },
      reload: async (signal) => {
        await ensureSession()
        return (await ctx.sdk.v2.hooks.reload({ sessionID: state.sessionID }, { signal, throwOnError: true })).data
      },
    },
    feedbackActions: {
      list: async (signal) => {
        await ensureSession()
        return (await ctx.sdk.v2.feedback.list({ sessionID: state.sessionID }, { signal, throwOnError: true })).data
      },
      save: async (feedbackSave, signal) => {
        await ensureSession()
        return (
          await ctx.sdk.v2.feedback.save({ sessionID: state.sessionID, feedbackSave }, { signal, throwOnError: true })
        ).data
      },
      review: async (draftID, revision, signal) =>
        (
          await ctx.sdk.v2.feedback.review(
            { sessionID: state.sessionID, draftID, feedbackReview: { revision } },
            { signal, throwOnError: true },
          )
        ).data,
      image: async (draftID, revision, imageID, signal) =>
        (
          await ctx.sdk.v2.feedback.image(
            { sessionID: state.sessionID, draftID, imageID, feedbackReview: { revision } },
            { signal, throwOnError: true },
          )
        ).data,
      remove: (draftID, revision, signal) =>
        ctx.sdk.v2.feedback.remove(
          { sessionID: state.sessionID, draftID, feedbackReview: { revision } },
          { signal, throwOnError: true },
        ),
    },
    memoryActions: nativeMemoryActions(ctx.sdk, async () => {
      await ensureSession()
      return state.sessionID
    }),
    taskActions: {
      activity: (working, opened) => {
        const changed = taskWorking !== working
        const refresh = changed || (!taskOpened && opened)
        taskWorking = working
        taskOpened = opened
        if (refresh && taskFocused) {
          void refreshTasks(changed)
          return
        }
        rescheduleTasks()
      },
      focus: (focused) => {
        taskFocused = focused
        if (focused) {
          void refreshTasks(true)
          return
        }
        rescheduleTasks()
      },
      messageDraft: (target) =>
        target.source === "native-task"
          ? taskMessageDraft(ctx.sdk, state.sessionID, target.id, target.started_at)
          : undefined,
      get: (target, signal) => tasks.get(target, signal),
      wait: (target, signal) => tasks.wait(target, signal),
      changeSchedule: async (target, action, signal) => {
        const owner = state.sessionID
        const result = await tasks.changeSchedule(target, action, signal)
        if (state.sessionID === owner) await refreshTasks(true)
        return result
      },
      cancel: async (target, signal) => {
        const owner = state.sessionID
        await tasks.cancel(target, signal)
        if (state.sessionID === owner) await refreshTasks(true)
      },
    },
    onSubagentSelect: (sessionID) => {
      state.selectSubagent?.(sessionID)
      log?.write("subagent.select", {
        sessionID,
      })
    },
  })
  const footer = shell.footer
  const abort = () => footer.close()
  input.signal?.addEventListener("abort", abort, { once: true })
  if (input.signal?.aborted) abort()
  const taskAbort = new AbortController()
  let ownerAbort = new AbortController()
  let taskRevision = 0
  let taskOwner = state.sessionID
  let taskItems: TaskItem[] = []
  let taskError = false
  const taskPoller = createTaskPoller({
    poll: async () => {
      const revision = taskRevision
      const sessionID = state.sessionID
      if (!sessionID) return
      const signal = AbortSignal.any([taskAbort.signal, ownerAbort.signal, AbortSignal.timeout(10_000)])
      await tasks
        .list(signal)
        .then((result) => {
          if (!signal.aborted && revision === taskRevision && state.sessionID === sessionID) {
            taskItems = result.items
            taskError = result.issues.some((issue) => issue !== "schedules")
            footer.event({
              type: "stream.patch",
              patch: { tasks: result.items, taskNative: result.native, taskError: "", taskIssues: result.issues },
            })
          }
        })
        .catch((error: unknown) => {
          if (!taskAbort.signal.aborted && revision === taskRevision && state.sessionID === sessionID) {
            taskError = true
            footer.event({
              type: "stream.patch",
              patch: { taskError: error instanceof Error ? error.message : String(error) },
            })
          }
        })
    },
    delay: () =>
      taskAbort.signal.aborted || !taskFocused || !taskOwner
        ? undefined
        : taskPollDelay({ items: taskItems, working: taskWorking || taskError, opened: taskOpened }),
  })
  refreshTasks = (afterCurrent = false) => {
    if (taskAbort.signal.aborted) return Promise.resolve()
    if (taskOwner !== state.sessionID) {
      taskOwner = state.sessionID
      ownerAbort.abort()
      ownerAbort = new AbortController()
      taskItems = []
      taskError = false
      footer.event({ type: "stream.patch", patch: { tasks: [], taskError: "", taskIssues: [] } })
      afterCurrent = true
    }
    if (afterCurrent) taskRevision += 1
    return taskPoller.refresh(afterCurrent)
  }
  rescheduleTasks = taskPoller.reschedule
  void refreshTasks()
  const rememberLocal = (commit: StreamCommit, after?: LocalReplayAnchor) => {
    state.localRows = [...state.localRows, { commit, after }].slice(-LOCAL_REPLAY_ROW_LIMIT)
  }

  const loadCatalog = async (): Promise<void> => {
    if (footer.isClosed) {
      return
    }

    const catalog = await native.catalog()
    state.agents = catalog.agents.map((agent) => ({
      name: agent.id,
      description: agent.description ?? undefined,
      mode: agent.mode,
      hidden: agent.hidden ?? undefined,
      color: agent.color ?? undefined,
      model: agent.model ? { providerID: agent.model.providerID, modelID: agent.model.id } : undefined,
    }))
    if (!footer.isClosed)
      footer.event({
        type: "catalog",
        agents: state.agents,
        resources: [],
        commands: catalog.commands.map((command) => ({
          name: command.name,
          description: command.description ?? undefined,
          template: command.template,
          hints: command.name === "loop" ? ["[interval] <prompt>"] : [],
        })),
      })
  }

  void footer
    .idle()
    .then(loadCatalog)
    .catch(() => {})

  if (Flag.APEXO_SHOW_TTFD) {
    footer.append({
      kind: "system",
      text: `startup ${Math.max(0, Math.round(performance.now() - start))}ms`,
      phase: "final",
      source: "system",
    })
  }

  if (input.demo) {
    await ensureSession()
    state.demo = createRunDemo({
      footer,
      sessionID: state.sessionID,
      thinking: input.thinking,
      limits: () => state.limits,
    })
  }

  if (input.afterPaint) {
    void Promise.resolve(input.afterPaint(ctx)).catch(() => {})
  }

  void modelTask.then(async (info) => {
    state.providers = info.providers
    state.limits = info.limits

    if (!state.model) {
      const firstProvider = info.providers.find((p) => Object.keys(p.models ?? {}).length > 0)
      const firstModelID = firstProvider ? Object.keys(firstProvider.models ?? {})[0] : undefined
      if (firstProvider && firstModelID) {
        state.model = {
          providerID: firstProvider.id,
          modelID: firstModelID,
        }
      }
    }
    state.variants = variantsFor(state.providers, state.model)

    const next = resolveVariant(ctx.variant, session.variant, savedVariant, state.variants)
    if (next !== state.activeVariant) {
      state.activeVariant = next
    }

    if (footer.isClosed) {
      return
    }

    footer.event({ type: "models", providers: info.providers })
    footer.event({ type: "variants", variants: state.variants, current: state.activeVariant })
    if (!state.model) {
      return
    }

    footer.event({
      type: "model",
      model: formatModelLabel(state.model, state.activeVariant, state.providers),
    })
  })

  const streamTask = deps.streamTransport ?? import("./stream.transport")
  const ensureStream = () => {
    if (state.stream) {
      return state.stream
    }

    // Share eager prewarm and first-turn boot through one in-flight promise,
    // but clear it if transport creation fails so a later prompt can retry.
    const next = (async () => {
      await ensureSession()
      if (footer.isClosed) {
        throw new Error("runtime closed")
      }

      const mod = await streamTask
      if (footer.isClosed) {
        throw new Error("runtime closed")
      }

      const handle = await mod.createSessionTransport({
        sdk: ctx.sdk,
        native,
        onPermissionReview: (mode) =>
          footer.event({
            type: "stream.patch",
            patch: { permissionMode: state.alwaysApprove ? "auto" : mode === "review" ? "review" : "normal" },
          }),
        onSelection: (session) => {
          state.agent = session.agent ?? undefined
          state.model = session.model ? { modelID: session.model.id, providerID: session.model.providerID } : undefined
          state.activeVariant = session.model?.variant ?? undefined
          footer.event({
            type: "stream.patch",
            patch: {
              agent: state.agent,
              model: state.model ? formatModelLabel(state.model, state.activeVariant, state.providers) : "",
            },
          })
        },
        directory: ctx.directory,
        sessionID: state.sessionID,
        thinking: input.thinking,
        replay: input.replay,
        replayLimit: input.replayLimit,
        limits: () => state.limits,
        providers: () => state.providers,
        footer,
        trace: log,
      })
      if (footer.isClosed) {
        await handle.close()
        throw new Error("runtime closed")
      }

      state.selectSubagent = (sessionID) => handle.selectSubagent(sessionID)
      return { mod, handle }
    })()
    state.stream = next
    void next.catch(() => {
      if (state.stream === next) {
        state.stream = undefined
      }
    })
    return next
  }

  let resizeTimer: ReturnType<typeof setTimeout> | undefined
  const offResize = shell.onResize(() => {
    if (resizeTimer) {
      clearTimeout(resizeTimer)
    }

    resizeTimer = setTimeout(() => {
      resizeTimer = undefined
      if (footer.isClosed) {
        return
      }

      shell.refreshTheme()
      if (!input.replay || !state.stream) {
        return
      }

      void state.stream
        .then((item) =>
          item.handle.replayOnResize({
            localRows: () => state.localRows,
            reset: () =>
              shell.resetForReplay({
                sessionTitle: state.sessionTitle,
                sessionID: state.sessionID,
                history: state.history,
              }),
          }),
        )
        .catch(() => {})
    }, RESIZE_DELAY)
  })

  const runQueue = async () => {
    let includeFiles = true
    if (state.demo) {
      await state.demo.start()
    }

    const mod = await import("./runtime.queue")
    const createSession = input.createSession
    await mod.runPromptQueue({
      footer,
      initialInput: input.initialInput,
      trace: log,
      getSessionID: () => state.sessionID,
      onSend: (prompt) => {
        state.shown = true
        state.history.push(prompt)
        if (prompt.mode !== "shell") {
          rememberLocal({
            kind: "user",
            text: prompt.text,
            phase: "start",
            source: "system",
            messageID: prompt.messageID,
          })
        }
      },
      onNewSession: createSession
        ? async () => {
            try {
              await state.switching?.catch(() => {})
              const created = await createSession(ctx, {
                agent: state.agent,
                model: state.model,
                variant: state.activeVariant,
              })
              await footer.idle().catch(() => {})
              await state.stream?.then((item) => item.handle.close()).catch(() => {})
              state.stream = undefined
              state.session = undefined
              state.selectSubagent = undefined
              state.shown = false
              state.sessionID = created.sessionID
              void refreshTasks(true)
              state.sessionTitle = created.sessionTitle
              state.agent = created.agent ?? state.agent
              state.history = []
              state.localRows = []
              includeFiles = true
              state.demo = input.demo
                ? createRunDemo({
                    footer,
                    sessionID: state.sessionID,
                    thinking: input.thinking,
                    limits: () => state.limits,
                  })
                : undefined
              log?.write("session.new", {
                sessionID: state.sessionID,
              })
              footer.event({
                type: "stream.subagent",
                state: {
                  tabs: [],
                  details: {},
                  permissions: [],
                  questions: [],
                },
              })
              footer.event({ type: "stream.view", view: { type: "prompt" } })
              footer.event({
                type: "stream.patch",
                patch: {
                  phase: "idle",
                  duration: "",
                  usage: "",
                  first: true,
                },
              })
              footer.append({
                kind: "system",
                text: `new session ${state.sessionID}`,
                phase: "final",
                source: "system",
              })
              await state.demo?.start()
            } catch (error) {
              footer.event({
                type: "stream.patch",
                patch: {
                  phase: "idle",
                  status: "failed to start new session",
                },
              })
              const commit = {
                kind: "error",
                text: error instanceof Error ? error.message : String(error),
                phase: "start",
                source: "system",
                messageID: SessionMessage.ID.create(),
              } as const
              rememberLocal(commit)
              footer.append(commit)
            }
          }
        : undefined,
      run: async (prompt, signal) => {
        if (state.demo && (await state.demo.prompt(prompt, signal))) {
          return
        }

        await state.switching?.catch(() => {})

        let outputAnchor: LocalReplayAnchor | undefined
        try {
          const next = await ensureStream()
          await next.handle.runPromptTurn({
            agent: state.agent,
            model: state.model,
            variant: state.activeVariant,
            prompt,
            files: input.files,
            includeFiles,
            onVisibleOutput: (anchor) => {
              outputAnchor = anchor
            },
            signal,
          })
          if (prompt.messageID) {
            state.localRows = state.localRows.filter(
              (row) => row.commit.kind !== "user" || row.commit.messageID !== prompt.messageID,
            )
          }
          includeFiles = false
        } catch (error) {
          if (signal.aborted || footer.isClosed) {
            return
          }

          const text =
            (await state.stream?.then((item) => item.mod).catch(() => undefined))?.formatUnknownError(error) ??
            (error instanceof Error ? error.message : String(error))
          const commit = {
            kind: "error",
            text,
            phase: "start",
            source: "system",
            messageID: prompt.messageID,
          } as const
          rememberLocal(commit, outputAnchor)
          footer.append(commit)
        }
      },
    })
  }

  try {
    const eager = eagerStream(input, ctx)
    if (eager) {
      if (input.replay && state.shown) {
        // Replay commits immutable scrollback rows, so wait for provider names
        // before bootstrapping existing session history.
        await modelTask
      }

      await ensureStream()
    }

    if (!eager && input.resolveSession) {
      queueMicrotask(() => {
        if (footer.isClosed) {
          return
        }

        void ensureStream().catch(() => {})
      })
    }

    if (input.startupNotice) {
      const commit = { kind: "system", text: input.startupNotice, phase: "final", source: "system" } as const
      rememberLocal(commit)
      footer.append(commit)
    }

    try {
      await runQueue()
    } finally {
      if (resizeTimer) {
        clearTimeout(resizeTimer)
      }
      offResize()
      await state.stream?.then((item) => item.handle.close()).catch(() => {})
    }
  } finally {
    input.signal?.removeEventListener("abort", abort)
    taskAbort.abort()
    taskPoller.close()
    const title = await resolveExitTitle(native, input, state)

    await shell.close({
      showExit: state.shown && hasSession(input, state),
      sessionTitle: title,
      sessionID: state.sessionID,
      history: state.history,
    })
  }
}

// Attach / interactive mode. Uses the caller-provided SDK client directly.
export async function runInteractiveMode(
  input: RunInput & { createSession?: CreateSession; signal?: AbortSignal },
  deps?: RunRuntimeDeps,
): Promise<void> {
  return runInteractiveRuntime(
    {
      signal: input.signal,
      startupNotice: input.startupNotice,
      files: input.files,
      initialInput: input.initialInput,
      thinking: input.thinking,
      backgroundSubagents: input.backgroundSubagents,
      replay: input.replay,
      replayLimit: input.replayLimit,
      demo: input.demo,
      sandboxProfile: input.sandboxProfile,
      setSandboxProfile: input.setSandboxProfile,
      boot: async () => ({
        sdk: input.sdk,
        native: input.native,
        directory: input.directory,
        sessionID: input.sessionID,
        sessionTitle: input.sessionTitle,
        resume: input.resume,
        agent: input.agent,
        model: input.model,
        variant: input.variant,
      }),
      createSession: createSessionResolver(input.createSession),
    },
    deps,
  )
}
