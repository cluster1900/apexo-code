/** @jsxImportSource @opentui/solid */
import type { ColorInput } from "@opentui/core"
import type { StatusLine } from "@apexo/schema/status-line"
import { StatusLineRender } from "@apexo/schema/status-line-render"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"

export type StatusLineTheme = {
  readonly text: ColorInput
  readonly muted: ColorInput
  readonly warning: ColorInput
  readonly error: ColorInput
  readonly success: ColorInput
}

export function TuiStatusLine(props: {
  config: () => StatusLine.Config | undefined
  context: () => StatusLine.Context
  theme: () => StatusLineTheme
  renderCommand?: (context: StatusLine.Context, signal: AbortSignal) => Promise<StatusLine.Rendered | undefined>
}) {
  const [commandText, setCommandText] = createSignal("")
  const [commandWarning, setCommandWarning] = createSignal<string | undefined>(undefined)
  const [tick, setTick] = createSignal(Date.now())

  const mode = createMemo(() => props.config()?.type)
  const padding = createMemo(() => props.config()?.padding ?? 0)

  const builtinSegments = createMemo(() => {
    const cfg = props.config()
    if (cfg?.type !== "builtin") return []
    const items = cfg.items?.length ? cfg.items : StatusLineRender.DEFAULT_BUILTIN_ITEMS
    return StatusLineRender.composeBuiltin(props.context(), items, tick())
  })

  createEffect(() => {
    const cfg = props.config()
    const hasTurnTimer = cfg?.type === "builtin" && (cfg.items ?? StatusLineRender.DEFAULT_BUILTIN_ITEMS).includes("turn_timer")
    if (!hasTurnTimer || props.context().turn?.started_at_ms === undefined) return
    const timer = setInterval(() => setTick(Date.now()), 1000)
    onCleanup(() => clearInterval(timer))
  })

  const contextSignature = createMemo(() => JSON.stringify(props.context()))

  const runCommandRender = async (
    runner: NonNullable<typeof props.renderCommand>,
    ctx: StatusLine.Context,
    trigger: "state" | "refresh_interval",
    signal: AbortSignal,
  ) => {
    if (signal.aborted) return
    const rendered = await runner({ ...ctx, trigger }, signal).catch(() => undefined)
    if (signal.aborted || !rendered) return
    setCommandText(rendered.text ?? "")
    setCommandWarning(rendered.warning)
  }

  createEffect(() => {
    const cfg = props.config()
    const runner = props.renderCommand
    if (cfg?.type !== "command" || !runner) {
      setCommandText("")
      setCommandWarning(undefined)
      return
    }
    contextSignature()
    const ctx = props.context()
    const controller = new AbortController()
    const debounceTimer = setTimeout(() => void runCommandRender(runner, ctx, "state", controller.signal), 120)
    onCleanup(() => {
      controller.abort()
      clearTimeout(debounceTimer)
    })
  })

  createEffect(() => {
    const cfg = props.config()
    const runner = props.renderCommand
    const refreshSec = cfg?.type === "command" && runner ? (cfg.refreshInterval ?? 0) : 0
    if (refreshSec <= 0 || !runner) return
    const controller = new AbortController()
    const intervalTimer = setInterval(
      () => void runCommandRender(runner, props.context(), "refresh_interval", controller.signal),
      refreshSec * 1000,
    )
    onCleanup(() => {
      controller.abort()
      clearInterval(intervalTimer)
    })
  })

  const commandSpans = createMemo(() => StatusLineRender.parseSgrSpans(commandText()))

  const toneColor = (tone: StatusLine.SegmentTone): ColorInput => {
    if (tone === "warn") return props.theme().warning
    if (tone === "error") return props.theme().error
    if (tone === "ok") return props.theme().success
    return props.theme().muted
  }

  return (
    <box flexDirection="row" paddingLeft={padding()} paddingRight={padding()} flexShrink={1}>
      <Show when={mode() === "builtin"}>
        <text fg={props.theme().muted} wrapMode="none" truncate>
          <For each={builtinSegments()}>
            {(segment, index) => (
              <>
                <Show when={index() > 0}>{StatusLineRender.SEGMENT_SEPARATOR}</Show>
                <span style={{ fg: toneColor(segment.tone) }}>{segment.text}</span>
              </>
            )}
          </For>
        </text>
      </Show>
      <Show when={mode() === "command"}>
        <Show
          when={commandSpans().length > 0}
          fallback={
            <Show when={commandWarning()}>
              {(warning) => (
                <text fg={props.theme().warning} wrapMode="none" truncate>
                  {warning()}
                </text>
              )}
            </Show>
          }
        >
          <text fg={props.theme().text} wrapMode="none" truncate>
            <For each={commandSpans()}>
              {(span) => (
                <span
                  style={{
                    fg: span.fg ?? (span.dim ? props.theme().muted : props.theme().text),
                    bold: span.bold,
                  }}
                >
                  {span.text}
                </span>
              )}
            </For>
          </text>
        </Show>
      </Show>
    </box>
  )
}
