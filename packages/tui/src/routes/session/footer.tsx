import { createMemo, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import type { AssistantMessage } from "@apexo/sdk/v2"
import { StatusLine } from "@apexo/schema/status-line"
import { useTheme } from "../../context/theme"
import { useSync } from "../../context/sync"
import { useDirectory } from "../../context/directory"
import { useConnected } from "../../component/use-connected"
import { createStore } from "solid-js/store"
import { useRoute } from "../../context/route"
import { useTuiConfig } from "../../config"
import { useSDK } from "../../context/sdk"
import { TuiStatusLine } from "../../component/status-line"

export function Footer() {
  const { theme } = useTheme()
  const sync = useSync()
  const route = useRoute()
  const sdk = useSDK()
  const tuiConfig = useTuiConfig()
  const mcp = createMemo(() => Object.values(sync.data.mcp).filter((x) => x.status === "connected").length)
  const mcpError = createMemo(() => Object.values(sync.data.mcp).some((x) => x.status === "failed"))
  const lsp = createMemo(() => Object.keys(sync.data.lsp))
  const permissions = createMemo(() => {
    if (route.data.type !== "session") return []
    return sync.data.permission[route.data.sessionID] ?? []
  })
  const directory = useDirectory()
  const connected = useConnected()

  const statusLineConfig = createMemo(() => tuiConfig.status_line)
  const statusLineContext = createMemo<StatusLine.Context>(() => {
    const sessionID = route.data.type === "session" ? route.data.sessionID : undefined
    const session = sessionID ? sync.session.get(sessionID) : undefined
    const messages = sessionID ? (sync.data.message[sessionID] ?? []) : []
    const lastAssistant = messages.findLast(
      (item): item is AssistantMessage => item.role === "assistant" && item.tokens.output > 0,
    )
    const provider = lastAssistant ? sync.data.provider.find((item) => item.id === lastAssistant.providerID) : undefined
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
    const busy = sessionID ? sync.data.session_status[sessionID]?.type === "busy" : false
    const lastUser = messages.findLast((item) => item.role === "user")

    const cwd = session?.directory || directory()

    return {
      schema_version: StatusLine.SCHEMA_VERSION,
      cwd,
      ...(sessionID ? { session_id: sessionID } : {}),
      ...(session?.title ? { session_name: session.title } : {}),
      model: {
        ...(lastAssistant ? { id: `${lastAssistant.providerID}/${lastAssistant.modelID}` } : {}),
        ...(model?.name ? { display_name: model.name } : lastAssistant ? { display_name: lastAssistant.modelID } : {}),
      },
      workspace: {
        current_dir: cwd,
        ...(sync.data.vcs?.branch ? { branch: sync.data.vcs.branch } : {}),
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
        mcp_connected: mcp(),
        mcp_error: mcpError(),
        lsp_count: lsp().length,
        pending_permissions: permissions().length,
      },
    }
  })

  const renderCommand = async (context: StatusLine.Context, signal: AbortSignal) => {
    const response = await sdk.client.v2.statusLine.render(
      { statusLineRenderRequest: { context } },
      { signal },
    )
    return response.data
  }

  const [store, setStore] = createStore({
    welcome: false,
  })

  onMount(() => {
    // Track all timeouts to ensure proper cleanup
    const timeouts: ReturnType<typeof setTimeout>[] = []

    function tick() {
      if (connected()) return
      if (!store.welcome) {
        setStore("welcome", true)
        timeouts.push(setTimeout(() => tick(), 5000))
        return
      }

      if (store.welcome) {
        setStore("welcome", false)
        timeouts.push(setTimeout(() => tick(), 10_000))
        return
      }
    }
    timeouts.push(setTimeout(() => tick(), 10_000))

    onCleanup(() => {
      timeouts.forEach(clearTimeout)
    })
  })

  return (
    <Show
      when={statusLineConfig()?.type}
      fallback={
        <box flexDirection="row" justifyContent="space-between" gap={1} flexShrink={0}>
          <text fg={theme.textMuted}>{directory()}</text>
          <box gap={2} flexDirection="row" flexShrink={0}>
            <Switch>
              <Match when={store.welcome}>
                <text fg={theme.text}>
                  Get started <span style={{ fg: theme.textMuted }}>/connect</span>
                </text>
              </Match>
              <Match when={connected()}>
                <Show when={permissions().length > 0}>
                  <text fg={theme.warning}>
                    <span style={{ fg: theme.warning }}>△</span> {permissions().length} Permission
                    {permissions().length > 1 ? "s" : ""}
                  </text>
                </Show>
                <text fg={theme.text}>
                  <span style={{ fg: lsp().length > 0 ? theme.success : theme.textMuted }}>•</span> {lsp().length} LSP
                </text>
                <Show when={mcp()}>
                  <text fg={theme.text}>
                    <Switch>
                      <Match when={mcpError()}>
                        <span style={{ fg: theme.error }}>⊙ </span>
                      </Match>
                      <Match when={true}>
                        <span style={{ fg: theme.success }}>⊙ </span>
                      </Match>
                    </Switch>
                    {mcp()} MCP
                  </text>
                </Show>
                <text fg={theme.textMuted}>/status</text>
              </Match>
            </Switch>
          </box>
        </box>
      }
    >
      <box flexDirection="row" justifyContent="space-between" gap={1} flexShrink={0}>
        <TuiStatusLine
          config={statusLineConfig}
          context={statusLineContext}
          theme={() => ({
            text: theme.text,
            muted: theme.textMuted,
            warning: theme.warning,
            error: theme.error,
            success: theme.success,
          })}
          renderCommand={renderCommand}
        />
      </box>
    </Show>
  )
}
