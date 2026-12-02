import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import type { AssistantMessage } from "@apexo/sdk/v2/client"
import { StatusLine } from "@apexo/schema/status-line"
import { StatusLineRender } from "@apexo/schema/status-line-render"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"

const [configVersion, setConfigVersion] = createSignal(0)

export function notifyStatusLineConfigChanged() {
  setConfigVersion((count) => count + 1)
}

export function SessionStatusLine(props: { sessionID: () => string | undefined }) {
  const sdk = useSDK()
  const sync = useSync()
  const [tick, setTick] = createSignal(Date.now())
  const [commandText, setCommandText] = createSignal("")
  const [commandWarning, setCommandWarning] = createSignal<string | undefined>(undefined)

  const [configResponse] = createResource(
    () => [sdk().url, configVersion()] as const,
    async () => {
      const response = await sdk().client.v2.statusLine.getConfig().catch(() => undefined)
      return response?.data
    },
  )

  const config = createMemo<StatusLine.Config | undefined>(() => configResponse()?.config)
  const mode = createMemo(() => config()?.type)

  const context = createMemo<StatusLine.Context>(() => {
    const id = props.sessionID()
    const session = id ? sync().session.get(id) : undefined
    const messages = id ? (sync().data.message[id] ?? []) : []
    const lastAssistant = messages.findLast(
      (item): item is AssistantMessage => item.role === "assistant" && item.tokens.output > 0,
    )
    const provider = lastAssistant ? sync().data.provider.all.get(lastAssistant.providerID) : undefined
    const model = lastAssistant ? provider?.models[lastAssistant.modelID] : undefined
    const contextTokens = lastAssistant
      ? lastAssistant.tokens.input +
        lastAssistant.tokens.output +
        lastAssistant.tokens.reasoning +
        lastAssistant.tokens.cache.read +
        lastAssistant.tokens.cache.write
      : undefined
    const contextLimit = model?.limit.context
    const usedPct =
      contextTokens !== undefined && contextLimit && contextLimit > 0
        ? Math.min(100, Math.max(0, Math.round((contextTokens / contextLimit) * 100)))
        : undefined
    const busy = id ? sync().data.session_status[id]?.type === "busy" : false
    const lastUser = messages.findLast((item) => item.role === "user")
    const mcpValues = Object.values(sync().data.mcp ?? {})
    const mcpConnected = mcpValues.filter((item) => item.status === "connected").length
    const mcpError = mcpValues.some((item) => item.status === "failed")
    const lspCount = (sync().data.lsp ?? []).length
    const pendingPermissions = id ? (sync().data.permission[id] ?? []).length : 0
    const cwd = session?.directory || sdk().directory || ""
    const worktree = sync().data.path?.worktree
    const branch = sync().data.vcs?.branch

    return {
      schema_version: StatusLine.SCHEMA_VERSION,
      cwd,
      ...(id ? { session_id: id } : {}),
      ...(session?.title ? { session_name: session.title } : {}),
      model: {
        ...(lastAssistant ? { id: `${lastAssistant.providerID}/${lastAssistant.modelID}` } : {}),
        ...(model?.name ? { display_name: model.name } : lastAssistant ? { display_name: lastAssistant.modelID } : {}),
      },
      workspace: {
        current_dir: cwd,
        ...(worktree ? { repo_root: worktree } : {}),
        ...(branch ? { branch } : {}),
      },
      version: session?.version ?? "apexo",
      cost: {
        ...(session?.cost !== undefined ? { total_cost_usd: session.cost } : {}),
      },
      context_window: {
        ...(contextLimit ? { context_window_size: contextLimit } : {}),
        ...(contextTokens !== undefined ? { context_tokens: contextTokens } : {}),
        ...(usedPct !== undefined ? { used_percentage: usedPct, remaining_percentage: 100 - usedPct } : {}),
      },
      ...(busy && lastUser?.time?.created ? { turn: { started_at_ms: lastUser.time.created } } : {}),
      apexo: {
        mcp_connected: mcpConnected,
        mcp_error: mcpError,
        lsp_count: lspCount,
        pending_permissions: pendingPermissions,
      },
    }
  })

  createEffect(() => {
    const cfg = config()
    const items = cfg?.items?.length ? cfg.items : StatusLineRender.DEFAULT_BUILTIN_ITEMS
    if (cfg?.type !== "builtin" || !items.includes("turn_timer") || context().turn?.started_at_ms === undefined) return
    const timer = setInterval(() => setTick(Date.now()), 1000)
    onCleanup(() => clearInterval(timer))
  })

  const contextSignature = createMemo(() => JSON.stringify(context()))

  const runCommandRender = async (
    ctx: StatusLine.Context,
    trigger: "state" | "refresh_interval",
    signal: AbortSignal,
  ) => {
    if (signal.aborted) return
    const response = await sdk()
      .client.v2.statusLine.render({ statusLineRenderRequest: { context: { ...ctx, trigger } } }, { signal })
      .catch(() => undefined)
    if (signal.aborted || !response?.data) return
    setCommandText(response.data.text ?? "")
    setCommandWarning(response.data.warning)
  }

  createEffect(() => {
    const cfg = config()
    if (cfg?.type !== "command") {
      setCommandText("")
      setCommandWarning(undefined)
      return
    }
    contextSignature()
    const ctx = context()
    const controller = new AbortController()
    const debounceTimer = setTimeout(() => void runCommandRender(ctx, "state", controller.signal), 150)
    onCleanup(() => {
      controller.abort()
      clearTimeout(debounceTimer)
    })
  })

  createEffect(() => {
    const cfg = config()
    const refreshSec = cfg?.type === "command" ? (cfg.refreshInterval ?? 0) : 0
    if (refreshSec <= 0) return
    const controller = new AbortController()
    const intervalTimer = setInterval(
      () => void runCommandRender(context(), "refresh_interval", controller.signal),
      refreshSec * 1000,
    )
    onCleanup(() => {
      controller.abort()
      clearInterval(intervalTimer)
    })
  })

  const builtinSegments = createMemo(() => {
    const cfg = config()
    if (cfg?.type !== "builtin") return []
    const items = cfg.items?.length ? cfg.items : StatusLineRender.DEFAULT_BUILTIN_ITEMS
    return StatusLineRender.composeBuiltin(context(), items, tick())
  })

  const commandSpans = createMemo(() => StatusLineRender.parseSgrSpans(commandText()))

  const toneClass = (tone: StatusLine.SegmentTone) => {
    if (tone === "warn") return "text-text-warning-base"
    if (tone === "error") return "text-text-critical-base"
    if (tone === "ok") return "text-text-success-base"
    return "text-text-weak"
  }

  return (
    <Show when={mode() === "builtin" || mode() === "command"}>
      <div
        data-component="session-status-line"
        class="h-7 shrink-0 border-t border-border-weak-base bg-background-base px-3 flex items-center text-12-regular font-mono truncate select-none"
      >
        <Show when={mode() === "builtin"}>
          <div class="flex items-center truncate">
            <For each={builtinSegments()}>
              {(segment, index) => (
                <>
                  <Show when={index() > 0}>
                    <span class="text-text-weaker whitespace-pre">{StatusLineRender.SEGMENT_SEPARATOR}</span>
                  </Show>
                  <span class={toneClass(segment.tone)}>{segment.text}</span>
                </>
              )}
            </For>
          </div>
        </Show>
        <Show when={mode() === "command"}>
          <Show
            when={commandSpans().length > 0}
            fallback={
              <Show when={commandWarning()}>
                {(warning) => <span class="text-text-warning-base truncate">{warning()}</span>}
              </Show>
            }
          >
            <div class="truncate whitespace-pre">
              <For each={commandSpans()}>
                {(span) => (
                  <span
                    class={span.dim ? "text-text-weak" : "text-text-base"}
                    style={{
                      ...(span.fg ? { color: span.fg } : {}),
                      ...(span.bold ? { "font-weight": 600 } : {}),
                    }}
                  >
                    {span.text}
                  </span>
                )}
              </For>
            </div>
          </Show>
        </Show>
      </div>
    </Show>
  )
}
