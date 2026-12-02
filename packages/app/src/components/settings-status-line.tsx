import { createEffect, createMemo, createResource, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { Button } from "@apexo/ui/button"
import { Select } from "@apexo/ui/select"
import type { StatusLine } from "@apexo/schema/status-line"
import { StatusLineRender } from "@apexo/schema/status-line-render"
import { useLanguage } from "@/context/language"
import { useServerSDK } from "@/context/server-sdk"
import { notifyStatusLineConfigChanged } from "./session-status-line"

type ModeOption = "default" | "builtin" | "command"

const ALL_ITEMS: readonly StatusLine.Item[] = [
  "cwd",
  "branch",
  "model",
  "context",
  "cost",
  "turn_timer",
  "session_name",
  "mcp",
  "lsp",
  "permissions",
]

export function SettingsStatusLine() {
  const sdk = useServerSDK()
  const language = useLanguage()
  const [state, setState] = createStore({
    mode: "default" as ModeOption,
    items: [...StatusLineRender.DEFAULT_BUILTIN_ITEMS] as StatusLine.Item[],
    command: "",
    refreshInterval: "0",
    saving: false,
    saved: false,
    error: "",
  })

  const [loaded] = createResource(
    () => sdk().url,
    async () => {
      const response = await sdk().client.v2.statusLine.getConfig().catch(() => undefined)
      return response?.data
    },
  )

  createEffect(() => {
    const data = loaded()
    if (!data) return
    const cfg = data.config
    setState({
      mode: cfg.type ?? "default",
      items: cfg.items?.length ? [...cfg.items] : [...StatusLineRender.DEFAULT_BUILTIN_ITEMS],
      command: cfg.command ?? "",
      refreshInterval: String(cfg.refreshInterval ?? 0),
    })
  })

  const modeOptions = createMemo(() => [
    { value: "default" as const, label: language.t("settings.statusLine.mode.default") },
    { value: "builtin" as const, label: language.t("settings.statusLine.mode.builtin") },
    { value: "command" as const, label: language.t("settings.statusLine.mode.command") },
  ])

  const toggleItem = (item: StatusLine.Item) => {
    const current = state.items
    const next = current.includes(item) ? current.filter((x) => x !== item) : [...current, item]
    setState({ items: next, saved: false, error: "" })
  }

  const save = async () => {
    if (state.saving) return
    const refresh = Number(state.refreshInterval.trim() || "0")
    if (!Number.isInteger(refresh) || refresh < 0 || refresh > 3600) {
      setState("error", language.t("settings.statusLine.invalidRefresh"))
      return
    }
    if (state.mode === "command" && !state.command.trim()) {
      setState("error", language.t("settings.statusLine.emptyCommand"))
      return
    }
    setState({ saving: true, saved: false, error: "" })
    const payload =
      state.mode === "default"
        ? {}
        : state.mode === "builtin"
          ? {
              type: "builtin" as const,
              items: state.items.length ? [...state.items] : [...StatusLineRender.DEFAULT_BUILTIN_ITEMS],
            }
          : {
              type: "command" as const,
              command: state.command.trim(),
              refreshInterval: refresh,
            }
    try {
      await sdk().client.v2.statusLine.updateConfig({ statusLineConfig: payload }, { throwOnError: true })
      notifyStatusLineConfigChanged()
      setState({ saving: false, saved: true })
    } catch {
      setState({ saving: false, error: language.t("settings.statusLine.saveError") })
    }
  }

  return (
    <div data-component="settings-status-line" class="flex flex-col gap-3">
      <div>
        <h3 class="text-14-medium text-text-strong">{language.t("settings.statusLine.title")}</h3>
        <p class="text-12-regular text-text-weak">{language.t("settings.statusLine.description")}</p>
      </div>

      <div class="flex items-center justify-between gap-4">
        <span class="text-12-regular text-text-weak">{language.t("settings.statusLine.modeLabel")}</span>
        <Select
          data-action="settings-status-line-mode"
          options={modeOptions()}
          current={modeOptions().find((option) => option.value === state.mode)}
          value={(option) => option.value}
          label={(option) => option.label}
          onSelect={(option) => option && setState({ mode: option.value, saved: false, error: "" })}
          disabled={state.saving}
          variant="secondary"
          size="small"
          triggerVariant="settings"
          aria-label={language.t("settings.statusLine.modeLabel")}
        />
      </div>

      <Show when={state.mode === "builtin"}>
        <div class="flex flex-col gap-1.5">
          <span class="text-12-regular text-text-weak">{language.t("settings.statusLine.segmentsLabel")}</span>
          <div class="flex flex-wrap gap-1.5">
            <For each={ALL_ITEMS}>
              {(item) => {
                const active = () => state.items.includes(item)
                return (
                  <button
                    type="button"
                    data-status-line-item={item}
                    aria-pressed={active()}
                    onClick={() => toggleItem(item)}
                    classList={{
                      "px-2 py-1 rounded-md border text-12-regular transition-colors": true,
                      "border-border-strong-base bg-surface-raised-base text-text-strong": active(),
                      "border-border-weak-base bg-surface-inset-base text-text-weak hover:text-text-base": !active(),
                    }}
                  >
                    {item}
                  </button>
                )
              }}
            </For>
          </div>
        </div>
      </Show>

      <Show when={state.mode === "command"}>
        <div class="flex flex-col gap-2">
          <label class="flex flex-col gap-1 text-12-regular text-text-weak">
            {language.t("settings.statusLine.commandLabel")}
            <input
              data-action="settings-status-line-command"
              type="text"
              placeholder="~/.config/apexo/statusline.sh"
              value={state.command}
              onInput={(event) => setState({ command: event.currentTarget.value, saved: false, error: "" })}
              class="w-full rounded-md border border-border-base bg-surface-inset-base px-2.5 py-1.5 text-13-regular text-text-base font-mono"
            />
          </label>
          <label class="flex flex-col gap-1 text-12-regular text-text-weak">
            {language.t("settings.statusLine.refreshLabel")}
            <input
              data-action="settings-status-line-refresh"
              type="number"
              min="0"
              max="3600"
              value={state.refreshInterval}
              onInput={(event) => setState({ refreshInterval: event.currentTarget.value, saved: false, error: "" })}
              class="w-32 rounded-md border border-border-base bg-surface-inset-base px-2.5 py-1.5 text-13-regular text-text-base"
            />
          </label>
          <p class="text-11-regular text-text-weak">{language.t("settings.statusLine.userScopeNote")}</p>
        </div>
      </Show>

      <div class="flex items-center gap-3">
        <Button
          data-action="settings-status-line-save"
          variant="secondary"
          size="small"
          disabled={state.saving}
          onClick={() => void save()}
        >
          {language.t("settings.statusLine.save")}
        </Button>
        <Show when={state.saved}>
          <span role="status" class="text-12-regular text-text-success-base">
            {language.t("settings.statusLine.saved")}
          </span>
        </Show>
        <Show when={state.error}>
          {(message) => (
            <span role="alert" class="text-12-regular text-text-critical-base">
              {message()}
            </span>
          )}
        </Show>
      </div>
    </div>
  )
}
