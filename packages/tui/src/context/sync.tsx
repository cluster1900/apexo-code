import { PermissionReview } from "@apexo/schema/permission-review"
import { terminalCatalog, terminalSession } from "../transport/native-catalog"
import { terminalPermission, terminalQuestion, terminalRequestEvent } from "../transport/native-session-events"
import type { nativeSessionView } from "../transport/native-session-view"
import { SessionEvent } from "@apexo/core/session/event"
import { Option, Schema } from "effect"
import type {
  Message,
  Agent,
  Provider,
  Session,
  Part,
  Config,
  Todo,
  Command,
  PermissionRequest,
  QuestionRequest,
  LspStatus,
  McpStatus,
  McpResource,
  FormatterStatus,
  SessionStatus,
  ProviderListResponse,
  ProviderAuthMethod,
  VcsInfo,
  SnapshotFileDiff,
} from "@apexo/sdk/v2"
import { createStore, reconcile } from "solid-js/store"
import { useProject } from "./project"
import { useSDK } from "./sdk"
import { useTuiStartup } from "./runtime"
import { createSimpleContext } from "./helper"
import { useExit } from "./exit"
import { batch, onMount, onCleanup } from "solid-js"
import path from "path"
import { useKV } from "./kv"
import { usePermission } from "./permission"

function search<T>(items: T[], target: string, key: (item: T) => string) {
  let left = 0
  let right = items.length - 1
  while (left <= right) {
    const middle = Math.floor((left + right) / 2)
    const value = key(items[middle])
    if (value === target) return { found: true, index: middle }
    if (value < target) left = middle + 1
    else right = middle - 1
  }
  return { found: false, index: left }
}

export const {
  context: SyncContext,
  use: useSync,
  provider: SyncProvider,
} = createSimpleContext({
  name: "Sync",
  init: () => {
    const startup = useTuiStartup()
    const kv = useKV()
    const permission = usePermission()

    const [store, setStore] = createStore<{
      native: boolean
      status: "loading" | "partial" | "complete"
      provider: Provider[]
      provider_default: Record<string, string>
      provider_next: ProviderListResponse
      capabilities: {
        experimentalBackgroundSubagents: boolean
        memoryManagement: boolean
      }
      provider_auth: Record<string, ProviderAuthMethod[]>
      agent: Agent[]
      command: Command[]
      permission: {
        [sessionID: string]: PermissionRequest[]
      }
      question: {
        [sessionID: string]: QuestionRequest[]
      }
      config: Config
      session: Session[]
      session_status: {
        [sessionID: string]: SessionStatus
      }
      session_diff: {
        [sessionID: string]: SnapshotFileDiff[]
      }
      todo: {
        [sessionID: string]: Todo[]
      }
      message: {
        [sessionID: string]: Message[]
      }
      part: {
        [messageID: string]: Part[]
      }
      lsp: LspStatus[]
      mcp: {
        [key: string]: McpStatus
      }
      mcp_resource: {
        [key: string]: McpResource
      }
      formatter: FormatterStatus[]
      vcs: VcsInfo | undefined
    }>({
      native: true,
      provider_next: {
        all: [],
        default: {},
        connected: [],
      },
      capabilities: {
        experimentalBackgroundSubagents: false,
        memoryManagement: true,
      },
      provider_auth: {},
      config: {},
      status: "loading",
      agent: [],
      permission: {},
      question: {},
      command: [],
      provider: [],
      provider_default: {},
      session: [],
      session_status: {},
      session_diff: {},
      todo: {},
      message: {},
      part: {},
      lsp: [],
      mcp: {},
      mcp_resource: {},
      formatter: [],
      vcs: undefined,
    })

    const project = useProject()
    const sdk = useSDK()

    const nativeViews = new Map<string, ReturnType<typeof nativeSessionView>>()
    const nativeSerial = new Map<string, Promise<void>>()
    const activityRevision = new Map<string, number>()
    const nativeActivity = { timer: undefined as ReturnType<typeof setTimeout> | undefined, closed: false }
    onCleanup(() => {
      nativeActivity.closed = true
      clearTimeout(nativeActivity.timer)
    })

    const refreshNativeActivity = async () => {
      try {
        const selected = await sdk.transport()
        if (nativeActivity.closed) return
        const revisions = new Map(activityRevision)
        const active = await selected.active()
        if (nativeActivity.closed) return
        batch(() => {
          for (const session of store.session) {
            if (revisions.get(session.id) !== activityRevision.get(session.id)) continue
            setStore("session_status", session.id, active[session.id] ? { type: "busy" } : { type: "idle" })
          }
        })
      } catch (error) {
        if (!nativeActivity.closed) console.error("Native activity read failed", error)
      } finally {
        if (!nativeActivity.closed) nativeActivity.timer = setTimeout(refreshNativeActivity, 500)
      }
    }

    const decodeNative = Schema.decodeUnknownOption(SessionEvent.All)
    const publishNative = (sessionID: string, view: ReturnType<typeof nativeSessionView>) => {
      const messages = view.snapshot()
      batch(() => {
        setStore("message", sessionID, reconcile(messages.map((message) => message.info)))
        for (const message of messages) setStore("part", message.info.id, reconcile(message.parts))
      })
    }

    const syncNative = async (sessionID: string) => {
      const selected = await sdk.transport()
      const [session, view, permissions, questions, active, todo, diff] = await Promise.all([
        selected.get(sessionID),
        selected.history(sessionID),
        selected.permissions(sessionID),
        selected.questions(sessionID),
        selected.active(),
        selected.todo(sessionID).catch(() => []),
        selected.diff(sessionID).catch(() => []),
      ])
      if (nativeActivity.closed) return
      nativeViews.set(sessionID, view)
      setStore(
        "session",
        reconcile(
          [...store.session.filter((item) => item.id !== sessionID), terminalSession(session)].sort((a, b) =>
            a.id.localeCompare(b.id),
          ),
        ),
      )
      publishNative(sessionID, view)
      setStore("todo", sessionID, reconcile(todo))
      setStore("session_diff", sessionID, reconcile(diff as unknown as SnapshotFileDiff[]))
      setStore("permission", sessionID, reconcile(permissions.map(terminalPermission)))
      setStore("question", sessionID, reconcile(questions.map(terminalQuestion)))
      setStore("session_status", sessionID, active[sessionID] ? { type: "busy" } : { type: "idle" })
    }

    const reviewEvent = Schema.decodeUnknownOption(
      Schema.Union([PermissionReview.Event.Started, PermissionReview.Event.Settled]),
    )
    const connectedEvent = Schema.decodeUnknownOption(Schema.Struct({ type: Schema.Literal("server.connected") }))

    onCleanup(
      sdk.nativeEvent.on((value) => {
        if (Option.isSome(connectedEvent(value))) {
          for (const id of nativeViews.keys()) {
            const next = (nativeSerial.get(id) ?? Promise.resolve())
              .then(() => syncNative(id))
              .catch((error) => console.error("Native replay failed", error))
            nativeSerial.set(id, next)
          }
          return
        }
        const parsed = decodeNative(value)
        if (Option.isSome(parsed)) {
          const event = parsed.value
          const id = event.data.sessionID
          if (
            !store.session.some((session) => session.id === id) &&
            event.location?.directory !== project.instance.directory()
          )
            return
          const previous = nativeSerial.get(id) ?? Promise.resolve()
          const next = previous
            .then(async () => {
              if (!nativeViews.has(id)) await syncNative(id)
              const current = nativeViews.get(id)
              if (event.durable && current && event.durable.seq > current.sequence + 1) await syncNative(id)
              const view = nativeViews.get(id)
              if (nativeActivity.closed) return
              if (view?.apply(value)) publishNative(id, view)
              if (event.type === "session.next.step.started") {
                activityRevision.set(id, (activityRevision.get(id) ?? 0) + 1)
                setStore("session_status", id, { type: "busy" })
              }
              if (event.type === "session.next.agent.switched" || event.type === "session.next.model.switched") {
                const selected = await sdk.transport()
                const session = terminalSession(await selected.get(id))
                setStore(
                  "session",
                  reconcile(
                    [...store.session.filter((row) => row.id !== id), session].sort((a, b) => a.id.localeCompare(b.id)),
                  ),
                )
              }
            })
            .catch((error) => {
              console.error("native terminal projection failed", error)
            })
          nativeSerial.set(id, next)
          return
        }
        const review = reviewEvent(value)
        if (Option.isSome(review)) {
          const event = review.value
          setStore("permission", event.data.sessionID, (items = []) =>
            items.map((item) =>
              item.id !== event.data.requestID
                ? item
                : {
                    ...item,
                    metadata: {
                      ...item.metadata,
                      nativeReview:
                        event.type === "permission.review.started"
                          ? { status: "reviewing" }
                          : { status: "ask_manual", reason: event.data.reason },
                    },
                  },
            ),
          )
          return
        }
        if (value && typeof value === "object" && "type" in value) {
          const typed = value as { type: string; data?: Record<string, unknown> }
          if (typed.type === "vcs.branch.updated" && typeof typed.data?.branch === "string") {
            setStore("vcs", { branch: typed.data.branch })
            return
          }
          if (typed.type === "session.deleted" && typeof typed.data?.sessionID === "string") {
            const removedID = typed.data.sessionID
            setStore("session", (items) => items.filter((item) => item.id !== removedID))
            return
          }
          if (typed.type === "session.updated" && typeof typed.data?.sessionID === "string") {
            const updatedID = typed.data.sessionID
            void sdk
              .transport()
              .then((selected) => selected.get(updatedID))
              .then((session) => {
                setStore(
                  "session",
                  reconcile(
                    [...store.session.filter((row) => row.id !== updatedID), terminalSession(session)].sort((a, b) =>
                      a.id.localeCompare(b.id),
                    ),
                  ),
                )
              })
              .catch(() => undefined)
            return
          }
        }
        const event = terminalRequestEvent(value)
        if (!event) return
        if (event.type === "question.asked")
          setStore("question", event.properties.sessionID, (items = []) => [
            ...items.filter((item) => item.id !== event.properties.id),
            event.properties,
          ])
        if (event.type === "question.replied" || event.type === "question.rejected")
          setStore("question", event.properties.sessionID, (items = []) =>
            items.filter((item) => item.id !== event.properties.requestID),
          )
        if (event.type === "permission.asked" && permission.mode === "auto")
          void sdk.replyPermission({
            sessionID: event.properties.sessionID,
            requestID: event.properties.id,
            reply: "once",
          })
        if (event.type === "permission.asked")
          setStore("permission", event.properties.sessionID, (items = []) => [
            ...items.filter((item) => item.id !== event.properties.id),
            event.properties,
          ])
        if (event.type === "permission.replied")
          setStore("permission", event.properties.sessionID, (items = []) =>
            items.filter((item) => item.id !== event.properties.requestID),
          )
      }),
    )

    function sessionListQuery(): { scope?: "project"; path?: string } {
      if (!kv.get("session_directory_filter_enabled", true)) return { scope: "project" }
      if (!project.data.instance.path.worktree || !project.data.instance.path.directory) return { scope: "project" }
      return {
        path: path
          .relative(path.resolve(project.data.instance.path.worktree), project.data.instance.path.directory)
          .replaceAll("\\", "/"),
      }
    }

    async function listSessions() {
      const selected = await sdk.transport()
      return (await selected.list()).data.map(terminalSession).sort((a, b) => a.id.localeCompare(b.id))
    }

    const exit = useExit()

    async function bootstrap(input: { fatal?: boolean } = {}) {
      const fatal = input.fatal ?? true
      const selected = await sdk.transport().catch((error) => {
        if (fatal) exit(error)
        throw error
      })
      const [catalog, sessions] = await Promise.all([selected.catalog(), listSessions(), project.sync()]).catch(
        (error) => {
          if (fatal) exit(error)
          throw error
        },
      )
      const display = terminalCatalog(catalog)
      const location = sdk.directory ? { location: { directory: sdk.directory } } : undefined
      batch(() => {
        setStore("native", true)
        setStore("capabilities", "memoryManagement", true)
        setStore("command", reconcile(display.commands))
        setStore("provider", reconcile(display.providers))
        setStore("provider_default", display.defaults)
        setStore("provider_next", {
          all: display.providers,
          default: display.defaults,
          connected: display.providers.map((provider) => provider.id),
        })
        setStore("agent", reconcile(display.agents))
        setStore("session", reconcile(sessions))
        setStore("status", "complete")
      })
      void Promise.all([
        sdk.client.v2.config
          .get(location)
          .then((x) => {
            if (!x.data) return
            const cfg = x.data as unknown as Config
            setStore("config", reconcile(cfg))
            permission.applyConfig(cfg.ui?.permission_mode)
          })
          .catch(() => {}),
        sdk.client.v2.vcs
          .get(location)
          .then((x) => {
            if (x.data) setStore("vcs", reconcile(x.data as VcsInfo))
          })
          .catch(() => {}),
        sdk.client.v2.mcp
          .status(location)
          .then((x) => {
            if (x.data) setStore("mcp", reconcile(x.data as unknown as Record<string, McpStatus>))
          })
          .catch(() => {}),
        sdk.client.v2.mcp
          .resources(location)
          .then((x) => {
            if (x.data) setStore("mcp_resource", reconcile(x.data as unknown as Record<string, McpResource>))
          })
          .catch(() => {}),
        sdk.client.v2.lsp
          .status(location)
          .then((x) => {
            if (x.data) setStore("lsp", reconcile(x.data as unknown as LspStatus[]))
          })
          .catch(() => {}),
        sdk.client.v2.integration
          .list(location)
          .then((x) => {
            const items = x.data?.data ?? []
            const auth = Object.fromEntries(
              items.map((item) => [
                item.id,
                item.methods.map((method): ProviderAuthMethod => {
                  if (method.type === "oauth") {
                    return {
                      type: "oauth",
                      label: method.label,
                      prompts: method.prompts as ProviderAuthMethod["prompts"],
                    }
                  }
                  if (method.type === "external") {
                    return {
                      type: "external",
                      label: method.label,
                      command: [...method.command],
                    }
                  }
                  return {
                    type: "api",
                    label: method.type === "key" ? (method.label ?? "API key") : "API key",
                  }
                }),
              ]),
            )
            setStore("provider_auth", reconcile(auth))
          })
          .catch(() => {}),
      ])
      if (!nativeActivity.timer) void refreshNativeActivity()
    }

    onMount(() => {
      void bootstrap()
    })

    const result = {
      data: store,
      set: setStore,
      get status() {
        return store.status
      },
      get ready() {
        if (startup.skipInitialLoading) return true
        return store.status !== "loading"
      },
      get path() {
        return project.instance.path()
      },
      session: {
        get(sessionID: string) {
          const match = search(store.session, sessionID, (s) => s.id)
          if (match.found) return store.session[match.index]
          return undefined
        },
        query() {
          return sessionListQuery()
        },
        async refresh() {
          const list = await listSessions()
          setStore("session", reconcile(list))
        },
        status(sessionID: string) {
          const session = result.session.get(sessionID)
          if (!session) return "idle"
          if (session.time.compacting) return "compacting"
          const messages = store.message[sessionID] ?? []
          const last = messages.at(-1)
          if (!last) return "idle"
          if (last.role === "user") return "working"
          return last.time.completed ? "idle" : "working"
        },
        async sync(sessionID: string) {
          const next = (nativeSerial.get(sessionID) ?? Promise.resolve()).then(() => syncNative(sessionID))
          nativeSerial.set(sessionID, next)
          await next
        },
      },
      bootstrap,
    }
    return result
  },
})
