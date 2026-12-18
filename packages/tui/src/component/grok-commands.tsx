import { createSignal } from "solid-js"
import {
  contextUsage,
  contextWindowLabel,
  effectiveContextWindow,
  parseContextWindow,
  docsGuides,
  docsURL,
  parseSlashInput,
  promptHistory,
  releaseNotesURL,
  resolveDocs,
  resolveEffort,
  resolveSessionReference,
  tutorialTopics,
} from "@apexo/sdk/v2/grok-commands"
import { InstallationVersion } from "@apexo/core/installation/version"
import { openUrl } from "@apexo/core/open"
import { sessionUsage } from "@apexo/sdk/v2/session-report"
import { useDialog } from "../ui/dialog"
import { DialogAlert } from "../ui/dialog-alert"
import { DialogConfirm } from "../ui/dialog-confirm"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { useExit } from "../context/exit"
import { ModeSwitch } from "@apexo/core/mode-switch"
import { useSDK } from "../context/sdk"
import { useSync } from "../context/sync"
import { useLocal } from "../context/local"
import { useRoute } from "../context/route"
import { usePromptRef } from "../context/prompt"
import { useKV } from "../context/kv"
import { useClipboard } from "../context/clipboard"
import { useTuiPaths } from "../context/runtime"
import { useVimMode } from "../context/vim-mode"
import { useCompactMode } from "../context/compact-mode"
import { contextWindowChoice, setContextWindowChoice } from "../context/context-window"
import { copyBackupFile, copyResponse, resolveModelArgs, turnResponses, writeNewFile } from "../util/slash-args"
import { formatTranscript } from "../util/transcript"
import { DialogVariant } from "./dialog-variant"
import { DialogThemeList } from "./dialog-theme-list"
import { DialogModel } from "./dialog-model"
import { DialogAgent } from "./dialog-agent"
import { DialogProvider as DialogProviderList } from "./dialog-provider"
import { DialogSessionList } from "./dialog-session-list"
import { terminalSession } from "../transport/native-catalog"

/**
 * Grok Build slash commands (docs/user-guide/04-slash-commands.md) that had no Apexo counterpart.
 * Desktop implements the same names in packages/app/src/components/grok-commands.tsx.
 */
export function useGrokCommands() {
  const dialog = useDialog()
  const toast = useToast()
  const sdk = useSDK()
  const sync = useSync()
  const local = useLocal()
  const route = useRoute()
  const exit = useExit()
  const promptRef = usePromptRef()
  const kv = useKV()
  const [multiline, setMultiline] = kv.signal<boolean>("multiline", false)
  const vimMode = useVimMode()
  const compactMode = useCompactMode()
  const vim = vimMode.enabled
  const clipboard = useClipboard()
  const paths = useTuiPaths()
  const sessionID = () => (route.data.type === "session" ? route.data.sessionID : undefined)
  const alert = (title: string, message: string) =>
    dialog.replace(() => <DialogAlert title={title} message={message} />)
  const requireSession = () => {
    const id = sessionID()
    if (!id) toast.show({ variant: "info", message: "Open a session first." })
    return id
  }
  const open = (url: string) => {
    toast.show({ variant: "info", message: `Opening ${url}` })
    openUrl(url).catch(() => toast.show({ variant: "info", message: url }))
    dialog.clear()
  }

  const usageReport = () => {
    const id = requireSession()
    if (!id) return
    const sessionData = sync.session.get(id)
    if (!sessionData) return
    const messages = sync.data.message[id] ?? []
    const usage = sessionUsage({
      info: sessionData,
      messages: messages.map((msg) => ({ info: msg, parts: sync.data.part[msg.id] ?? [] })),
    })
    const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`
    const lines = [
      `${plural(usage.turns, "turn")} · ${plural(usage.calls, "model call")} · $${usage.costUsd.toFixed(4)}`,
      `${usage.inputTokens.toLocaleString()} input / ${usage.outputTokens.toLocaleString()} output tokens`,
      ...usage.models.map(
        (model) =>
          `${model.providerID}/${model.modelID} ($${model.costUsd.toFixed(4)}): ${plural(model.calls, "call")} · ${model.inputTokens.toLocaleString()} in / ${model.outputTokens.toLocaleString()} out`,
      ),
    ]
    alert("Session usage", lines.join("\n"))
  }

  const effort = (level = "") => {
    const variants = local.model.variant.list()
    if (!level) {
      if (!variants.length) return toast.show({ variant: "info", message: "The current model has no effort levels." })
      return dialog.replace(() => <DialogVariant />)
    }
    const variant = resolveEffort(level, variants)
    if (!variant)
      return toast.show({
        variant: "warning",
        message: variants.length
          ? `Effort "${level}" is not available. Choose one of: ${variants.join(", ")}`
          : "The current model has no effort levels.",
      })
    local.model.variant.set(variant)
    toast.show({ variant: "info", message: `Effort set to ${variant}` })
  }

  const docs = (args = "") => {
    const target = resolveDocs(args)
    if (target) return open(target.url)
    if (args.trim() && args.trim() !== "how-to")
      return toast.show({ variant: "warning", message: `No guide matches "${args.trim()}"` })
    dialog.replace(() => (
      <DialogSelect
        title="How-to Guides"
        options={[
          ...docsGuides.map((guide) => ({ title: guide.title, value: guide.url })),
          { title: "Online docs", value: docsURL },
        ]}
        onSelect={(option) => open(option.value)}
      />
    ))
  }

  const plan = (description = "") => {
    if (!sync.data.agent.some((agent) => agent.name === "plan"))
      return toast.show({ variant: "warning", message: "No plan agent is configured." })
    local.agent.set("plan")
    if (!description)
      return toast.show({ variant: "info", message: "Plan mode: edits are disabled until the plan is approved." })
    return description
  }

  const viewPlan = async () => {
    const id = requireSession()
    if (!id) return
    const session = sync.session.get(id)
    if (!session) return
    const file = `.apexo/plans/${session.time.created}-${session.slug}.md`
    const query = sdk.directory ? `?location[directory]=${encodeURIComponent(sdk.directory)}` : ""
    let content = await sdk
      .fetch(`${sdk.url.replace(/\/+$/, "")}/api/fs/read/${file}${query}`)
      .then((res) => (res.ok ? res.text() : ""))
      .catch(() => "")
    if (!content.trim()) {
      const messages = sync.data.message[id] ?? []
      const planAssistant = [...messages]
        .reverse()
        .find((msg) => msg.role === "assistant" && ("agent" in msg ? msg.agent === "plan" : false))
      if (planAssistant) {
        content = (sync.data.part[planAssistant.id] ?? [])
          .flatMap((part) => (part.type === "text" && !part.synthetic ? [part.text] : []))
          .join("\n")
      }
    }
    if (!content.trim()) return alert("Plan", "No saved plan for this session yet. Run /plan to create one.")
    alert(`Plan · ${file}`, content.length > 20_000 ? content.slice(0, 20_000) + "\n…" : content)
  }

  const context = () => {
    const id = requireSession()
    if (!id) return
    const messages = (sync.data.message[id] ?? []) as Array<{
      role: string
      providerID?: string
      modelID?: string
      tokens?: { input: number; output: number; reasoning: number; cache: { read: number; write: number } }
    }>
    const last = messages.findLast((message) => message.role === "assistant" && message.modelID)
    const current = local.model.current()
    const model =
      (current
        ? sync.data.provider.find((item) => item.id === current.providerID)?.models[current.modelID]
        : undefined) ??
      (last ? sync.data.provider.find((item) => item.id === last.providerID)?.models[last.modelID!] : undefined)
    const limit =
      effectiveContextWindow(contextWindowChoice(id), model?.limit.context_options) ?? model?.limit.context ?? 0
    const usage = contextUsage(messages, limit)
    if (!usage)
      return alert(
        "Context",
        [
          model ? `Model: ${model.providerID}/${model.id}` : "",
          `Window: ${limit ? limit.toLocaleString() : "?"} tokens`,
          "Used: 0 tokens (no model response yet in this session)",
        ]
          .filter(Boolean)
          .join("\n"),
      )
    const pct = (value: number) => (usage.limit ? ` (${Math.round((value / usage.limit) * 100)}%)` : "")
    alert(
      "Context",
      [
        `Window: ${usage.limit ? usage.limit.toLocaleString() : "?"} tokens`,
        `Used: ${usage.used.toLocaleString()}${pct(usage.used)}`,
        `  Input (system prompt, tools, messages): ${usage.input.toLocaleString()}`,
        `  Cached input: ${usage.cache.toLocaleString()}`,
        `  Output: ${usage.output.toLocaleString()}`,
        `  Reasoning: ${usage.reasoning.toLocaleString()}`,
        usage.limit
          ? `Free: ${Math.max(0, usage.limit - usage.used).toLocaleString()}${pct(Math.max(0, usage.limit - usage.used))}`
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
    )
  }

  const history = () => {
    const id = requireSession()
    if (!id) return
    const prompts = (sync.data.message[id] ?? [])
      .filter((message) => message.role === "user")
      .map((message) =>
        (sync.data.part[message.id] ?? [])
          .flatMap((part) => (part.type === "text" && !part.synthetic ? [part.text] : []))
          .join("\n"),
      )
    const items = promptHistory(prompts)
    if (!items.length) return toast.show({ variant: "info", message: "No prompts in this session yet." })
    dialog.replace(() => (
      <DialogSelect
        title="Prompt history"
        options={items.map((text) => ({ title: text.split("\n")[0]!.slice(0, 120), value: text }))}
        onSelect={(option) => {
          const current = promptRef.current
          current?.set({ ...current.current, input: option.value, parts: [] })
          dialog.clear()
        }}
      />
    ))
  }

  // /import-claude: Grok Build's Claude settings import modal. Pick sections, then import into the global config.
  const sectionTitles: Record<string, string> = {
    permissions: "Permissions",
    env: "Environment variables",
    mcp: "MCP servers",
    hooks: "Hooks",
    paths: "Rule paths (~/.claude/rules)",
  }
  const importClaude = async () => {
    const location = sdk.directory ? { directory: sdk.directory } : undefined
    const result = await sdk.client.v2.config.claudeImportPreview(location ? { location } : undefined)
    const preview = result.data
    if (!preview) return toast.show({ variant: "error", message: "Failed to read Claude settings" })
    const available = preview.sections.filter((section) => Number(section.count) > 0)
    if (!preview.found || !available.length)
      return toast.show({
        variant: "info",
        message: preview.found
          ? preview.skipped.length
            ? `No importable Claude settings in ~/.claude (${preview.skipped[0]})`
            : "Claude settings file in ~/.claude has no importable sections"
          : "No Claude settings found in ~/.claude",
      })
    const chosen = new Set(available.map((section) => section.id))
    const show = (current?: string) =>
      dialog.replace(() => (
        <DialogSelect
          title="Import Claude settings"
          current={current}
          options={[
            ...available.map((section) => ({
              title: `${chosen.has(section.id) ? "[x]" : "[ ]"} ${sectionTitles[section.id]} (${section.count})`,
              value: section.id as string,
              description: section.items.slice(0, 4).join(", ") + (section.items.length > 4 ? ", …" : ""),
            })),
            { title: `Import ${chosen.size} selected`, value: "import" },
          ]}
          onSelect={async (option) => {
            if (option.value !== "import") {
              if (chosen.has(option.value as never)) chosen.delete(option.value as never)
              else chosen.add(option.value as never)
              return show(option.value)
            }
            if (!chosen.size) return toast.show({ variant: "info", message: "Select at least one section" })
            const applied = await sdk.client.v2.config.claudeImportApply({
              ...(location ? { location } : {}),
              sections: [...chosen],
            })
            if (!applied.data) return toast.show({ variant: "error", message: "Claude settings import failed" })
            dialog.clear()
            toast.show({
              variant: "info",
              message:
                `Imported Claude settings: ${applied.data.applied.map((section) => `${sectionTitles[section.id]} (${section.count})`).join(", ")}` +
                (applied.data.skipped.length ? ` · skipped ${applied.data.skipped.length}` : ""),
            })
          }}
        />
      ))
    show()
  }

  const remove = () => {
    const id = requireSession()
    if (!id) return
    dialog.replace(() => (
      <DialogConfirm
        title="Delete session"
        message="Delete this session's history? Running work in it is stopped first."
        label="Delete"
        onConfirm={async () => {
          await sdk.interrupt(id).catch(() => undefined)
          const result = await sdk.client.v2.session.remove({ sessionID: id })
          if (result.error) return toast.show({ variant: "error", message: "Failed to delete session" })
          route.navigate({ type: "home" })
        }}
      />
    ))
  }

  const tutorial = () =>
    dialog.replace(() => (
      <DialogSelect
        title="Tutorial"
        options={tutorialTopics.map((topic, index) => ({ title: `${index + 1}. ${topic.title}`, value: index }))}
        onSelect={(option) => alert(tutorialTopics[option.value]!.title, tutorialTopics[option.value]!.body)}
      />
    ))

  const doctor = () => {
    const env = process.env
    const truecolor = env.COLORTERM === "truecolor" || env.COLORTERM === "24bit"
    const checks = [
      [
        `Terminal: ${env.TERM_PROGRAM ?? env.TERM ?? "unknown"}`,
        env.TERM ? "" : "TERM is not set; colors and keys may be wrong.",
      ],
      [
        `Color: ${truecolor ? "truecolor" : (env.COLORTERM ?? "256 or fewer")}`,
        truecolor ? "" : "Set COLORTERM=truecolor if your terminal supports it.",
      ],
      [
        `Editor: ${env.VISUAL ?? env.EDITOR ?? "not set"}`,
        env.VISUAL || env.EDITOR ? "" : "Set $VISUAL or $EDITOR for /editor.",
      ],
      [
        `Multiplexer: ${env.TMUX ? "tmux" : env.STY ? "screen" : "none"}`,
        env.TMUX ? "In tmux, enable `set -g allow-passthrough on` for clipboard (OSC 52) and notifications." : "",
      ],
      [
        `SSH: ${env.SSH_CONNECTION ? "yes" : "no"}`,
        env.SSH_CONNECTION
          ? `The local clipboard may be unreachable; /copy also writes a backup file (${copyBackupFile()}) and /copy <path> writes a new file.`
          : "",
      ],
      [`Server: ${sync.status}`, sync.status === "complete" ? "" : "The server connection is not ready."],
    ]
    alert("Doctor", checks.map(([found, fix]) => (fix ? `✗ ${found}\n    ${fix}` : `✓ ${found}`)).join("\n"))
  }

  const settings = () =>
    dialog.replace(() => (
      <DialogSelect
        title="Settings"
        options={[
          { title: "Theme", value: "theme" },
          { title: "Model", value: "model" },
          { title: "Effort", value: "effort" },
          { title: "Agent", value: "agent" },
          { title: "Providers", value: "providers" },
          {
            title:
              local.permission.mode === "auto"
                ? "Permissions: always approve (on)"
                : local.permission.mode === "review"
                  ? "Permissions: auto-review (on)"
                  : "Permissions: ask (always approve off)",
            value: "permission",
          },
        ]}
        onSelect={(option) => {
          if (option.value === "theme") return dialog.replace(() => <DialogThemeList />)
          if (option.value === "model") return dialog.replace(() => <DialogModel />)
          if (option.value === "effort") return effort()
          if (option.value === "agent") return dialog.replace(() => <DialogAgent />)
          if (option.value === "providers") return dialog.replace(() => <DialogProviderList />)
          local.permission.toggle()
          dialog.clear()
        }}
      />
    ))

  const logout = () => {
    const providers = sync.data.provider
    if (!providers.length) return toast.show({ variant: "info", message: "No connected providers." })
    dialog.replace(() => (
      <DialogSelect
        title="Log out of provider"
        options={providers.map((provider) => ({ title: provider.name, value: provider.id }))}
        onSelect={async (option) => {
          const location = sdk.directory ? { directory: sdk.directory } : undefined
          const ok = await sdk.client.v2.integration
            .get({ integrationID: option.value, location })
            .then(async (res) => {
              const ids = (res.data?.data?.connections ?? []).flatMap((c) => (c.type === "credential" ? [c.id] : []))
              await Promise.all(
                ids.map((credentialID) =>
                  sdk.client.v2.credential.remove({ credentialID, location }, { throwOnError: true }),
                ),
              )
              return true
            })
            .catch(() => false)
          dialog.clear()
          if (!ok) return toast.show({ variant: "error", message: "Failed to remove credentials" })
          await sdk.client.v2.location.dispose({ location }).catch(() => undefined)
          toast.show({ variant: "info", message: `Logged out of ${option.title}` })
        }}
      />
    ))
  }

  // /context-window: listed only when the current model supports more than one size.
  const windowOptions = () => {
    const current = local.model.current()
    if (!current) return []
    return (
      sync.data.provider.find((item) => item.id === current.providerID)?.models[current.modelID]?.limit
        .context_options ?? []
    )
  }
  const setWindow = (size: number) => {
    const id = requireSession()
    const current = local.model.current()
    if (!id || !current) return
    setContextWindowChoice(id, size)
    const usage = contextUsage((sync.data.message[id] ?? []) as Parameters<typeof contextUsage>[0], size)
    if (usage && usage.used > size) {
      toast.show({ variant: "info", message: `Context window set to ${contextWindowLabel(size)}; compacting to fit` })
      void sdk.client.v2.session.compact({ sessionID: id })
      return
    }
    toast.show({ variant: "info", message: `Context window set to ${contextWindowLabel(size)}` })
  }
  const contextWindow = (arg?: string) => {
    const options = windowOptions()
    if (options.length < 2)
      return toast.show({ variant: "info", message: "The current model supports a single context window." })
    if (arg) {
      const parsed = parseContextWindow(arg, options)
      if ("error" in parsed) return toast.show({ variant: "error", message: parsed.error })
      return setWindow(parsed.size)
    }
    const chosen = contextWindowChoice(sessionID())
    dialog.replace(() => (
      <DialogSelect
        title="Context window"
        options={options.map((size) => ({
          title: contextWindowLabel(size),
          value: size,
          description: size === chosen ? "current" : `${size.toLocaleString()} tokens`,
        }))}
        onSelect={(option) => {
          dialog.clear()
          setWindow(option.value)
        }}
      />
    ))
  }

  // `/resume <id or title>`: open the one session it names, else the picker filtered by the text (Grok 1.0.61).
  const resume = async (query: string) => {
    const byID = /^\S+$/u.test(query) ? await sdk.sessionInfo(query).catch(() => undefined) : undefined
    const listed = byID
      ? []
      : await sdk.client.v2.session
          .list({ directory: sdk.directory, limit: 100, order: "desc" })
          .then(
            (result) => (result.data?.data ?? []).map(terminalSession).filter((item) => !item.parentID),
            () => [],
          )
    const candidates = [...listed, ...sync.data.session.filter((item) => !item.parentID)]
    // The server list and the synced list overlap; a duplicate would make an exact title look ambiguous.
    const found =
      byID ??
      resolveSessionReference(
        query,
        candidates.filter((item, index) => candidates.findIndex((other) => other.id === item.id) === index),
      )
    if (!found) return dialog.replace(() => <DialogSessionList filter={query} />)
    void sdk
      .restoreSession(found.id)
      .then((notice) => {
        if (notice) toast.show({ message: notice, variant: "warning" })
      })
      .catch(() =>
        toast.show({ message: "Could not restore schedules. Check the connection and try again.", variant: "error" }),
      )
    route.navigate({ type: "session", sessionID: found.id })
    dialog.clear()
  }

  const rename = async (title: string) => {
    const id = requireSession()
    if (!id) return
    const result = await sdk.client.v2.session.update({ sessionID: id, title }).catch(() => undefined)
    if (!result || result.error) return toast.show({ variant: "error", message: "Failed to rename the session" })
    toast.show({ variant: "info", message: `Session renamed to "${title}"` })
  }

  // `/copy [N] [path]`: the Nth-latest response's source markdown (Grok Build), not the whole transcript.
  const copy = async (args = "") => {
    const id = requireSession()
    if (!id) return
    const revert = sync.session.get(id)?.revert?.messageID
    const messages = (sync.data.message[id] ?? []).filter((message) => !revert || message.id < revert)
    const result = await copyResponse({
      responses: turnResponses(
        messages.map((message) => ({
          role: message.role,
          text: (sync.data.part[message.id] ?? [])
            .flatMap((part) => (part.type === "text" && !part.synthetic && !part.ignored ? [part.text] : []))
            .join("\n"),
        })),
      ),
      args,
      cwd: paths.cwd,
      write: clipboard.write,
    })
    dialog.clear()
    toast.show({ variant: result.ok ? "success" : "warning", message: result.message })
  }

  const model = (args: string) => {
    const resolved = resolveModelArgs(args, sync.data.provider, local.model.current()?.providerID)
    if ("error" in resolved) return toast.show({ variant: "warning", message: resolved.error })
    local.model.set({ providerID: resolved.providerID, modelID: resolved.modelID }, { recent: true })
    if (resolved.effort) local.model.variant.set(resolved.effort)
    toast.show({
      variant: "info",
      message: `Model set to ${resolved.providerID}/${resolved.modelID}${resolved.effort ? ` (${resolved.effort} effort)` : ""}`,
    })
  }

  // `/feedback <message>`: save a local draft directly; /feedback alone opens the drafts browser to review it.
  const feedback = async (message: string) => {
    const id = requireSession()
    if (!id) return
    const api = sdk.client.v2.feedback
    const title = message.split("\n")[0]!.slice(0, 80)
    const saved = await api
      .save({ sessionID: id, feedbackSave: { title, details: message, type: "bug" } }, { throwOnError: true })
      .then(
        () => true,
        () => false,
      )
    toast.show(
      saved
        ? { variant: "success", message: "Feedback saved as a local draft. Run /feedback to review and submit it." }
        : { variant: "error", message: "Failed to save feedback" },
    )
  }

  // `/export <file>`: write the transcript to a new file; a taken name is refused and left unchanged.
  const exportTranscript = async (file: string) => {
    const id = requireSession()
    if (!id) return
    const session = sync.session.get(id)
    if (!session) return
    const transcript = formatTranscript(
      session,
      (sync.data.message[id] ?? []).map((message) => ({ info: message, parts: sync.data.part[message.id] ?? [] })),
      {
        thinking: true,
        toolDetails: kv.get("tool_details_visibility", true),
        assistantMetadata: kv.get("assistant_metadata_visibility", true),
        providers: sync.data.provider,
      },
    )
    const written = await writeNewFile(file, transcript, paths.cwd)
    toast.show({
      variant: written.ok ? "success" : "warning",
      message: written.ok ? `Session exported to ${written.path}` : written.message,
    })
  }

  const commands = [
    {
      name: "grok.usage",
      title: "Session usage",
      category: "Session",
      slashName: "usage",
      slashAliases: ["cost"],
      run: usageReport,
    },
    {
      name: "grok.context",
      title: "Show context window usage",
      category: "Session",
      slashName: "context",
      run: context,
    },
    { name: "grok.delete", title: "Delete session", category: "Session", slashName: "delete", run: remove },
    {
      name: "grok.copy",
      title: "Copy the latest response",
      category: "Session",
      slashName: "copy",
      run: () => void copy(),
    },
    { name: "grok.history", title: "Search prompt history", category: "Session", slashName: "history", run: history },
    { name: "grok.plan", title: "Enter plan mode", category: "Agent", slashName: "plan", run: () => void plan() },
    {
      name: "grok.view_plan",
      title: "View saved plan",
      category: "Agent",
      slashName: "view-plan",
      slashAliases: ["show-plan", "plan-view"],
      run: () => void viewPlan(),
    },
    { name: "grok.effort", title: "Set reasoning effort", category: "Agent", slashName: "effort", run: () => effort() },
    {
      name: "grok.docs",
      title: "How-to guides and docs",
      category: "System",
      slashName: "docs",
      slashAliases: ["howto", "guides"],
      run: () => docs(),
    },
    {
      name: "grok.release_notes",
      title: "Release notes",
      category: "System",
      slashName: "release-notes",
      slashAliases: ["changelog"],
      run: () => open(releaseNotesURL(InstallationVersion)),
    },
    {
      name: "grok.tutorial",
      title: "Tutorial",
      category: "System",
      slashName: "tutorial",
      slashAliases: ["tour", "onboarding"],
      run: tutorial,
    },
    {
      name: "grok.doctor",
      title: "Check terminal and session setup",
      category: "System",
      slashName: "doctor",
      slashAliases: ["terminal-setup", "terminal-check", "terminal-info"],
      run: doctor,
    },
    {
      name: "grok.settings",
      title: "Settings",
      category: "System",
      slashName: "settings",
      slashAliases: ["config", "preferences", "prefs"],
      run: settings,
    },
    {
      name: "grok.multiline",
      title: multiline() ? "Turn off multiline input" : "Turn on multiline input",
      category: "Prompt",
      slashName: "multiline",
      slashAliases: ["ml"],
      run: () => {
        const next = !multiline()
        setMultiline(() => next)
        toast.show({
          variant: "info",
          message: next
            ? "Multiline on: Enter inserts a newline, Shift+Enter or Alt+Enter sends"
            : "Multiline off: Enter sends",
        })
        dialog.clear()
      },
    },
    {
      name: "grok.minimal",
      title: "Switch to the minimal interface",
      category: "System",
      slashName: "minimal",
      run: () => {
        if (!ModeSwitch.available)
          return toast.show({
            variant: "info",
            message: "Switching interfaces needs a local session; restart with --mini",
          })
        const current = promptRef.current?.current
        ModeSwitch.request({
          mode: "minimal",
          sessionID: sessionID(),
          draft: current?.input || undefined,
          agent: local.agent.current()?.name,
          model: local.model.current()
            ? `${local.model.current()!.providerID}/${local.model.current()!.modelID}`
            : undefined,
        })
        dialog.clear()
        exit()
      },
    },
    {
      name: "grok.fullscreen",
      title: "Fullscreen interface (current)",
      category: "System",
      slashName: "fullscreen",
      slashAliases: ["full"],
      hidden: true,
      run: () => {
        toast.show({ variant: "info", message: "Already in the fullscreen interface; /minimal switches to inline" })
        dialog.clear()
      },
    },
    {
      name: "grok.import-claude",
      title: "Import Claude settings",
      category: "System",
      slashName: "import-claude",
      run: () => void importClaude(),
    },
    {
      name: "grok.auto",
      title:
        local.permission.mode === "review" ? "Turn off auto-review permissions" : "Turn on auto-review permissions",
      category: "System",
      slashName: "auto",
      run: async () => {
        await local.permission.toggleReview()
        toast.show({
          variant: "info",
          message:
            local.permission.mode === "review"
              ? "Auto-review on: routine tool calls are approved; risky ones still ask"
              : "Auto-review off: tool calls ask for approval",
        })
        dialog.clear()
      },
    },
    {
      name: "grok.vim-mode",
      title: vim() ? "Turn off vim scrollback keys" : "Turn on vim scrollback keys",
      category: "Prompt",
      slashName: "vim-mode",
      run: () => {
        const next = vimMode.toggle()
        toast.show({
          variant: "info",
          message: next
            ? "Vim mode on: Esc on an empty prompt enters the scrollback (j/k, h/l, g/G, y/Y, Ctrl+D/U; i to type)"
            : "Vim mode off",
        })
        dialog.clear()
      },
    },
    {
      name: "grok.compact-mode",
      title: compactMode.enabled() ? "Turn off compact display" : "Turn on compact display",
      category: "Session",
      slashName: "compact-mode",
      run: () => {
        const next = compactMode.toggle()
        compactMode.sync()
        toast.show({ variant: "info", message: next ? "Compact display on" : "Compact display off" })
        dialog.clear()
      },
    },
    {
      name: "grok.context-window",
      title: "Set the context window",
      category: "Session",
      slashName: "context-window",
      hidden: windowOptions().length < 2,
      run: () => contextWindow(),
    },
    { name: "grok.logout", title: "Log out of a provider", category: "Provider", slashName: "logout", run: logout },
    {
      name: "grok.local-qwen",
      title: "Manage local Qwen 0.8B edge accelerator",
      category: "Provider",
      slashName: "local-qwen",
      slashAliases: ["qwen"],
      run: () => void localQwen(),
    },
  ]

  const localQwen = async (args = "") => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    const { formatMegabytes, formatProgressBar, inspectLocalQwenStatus, runLocalQwenCommand } =
      await import("@apexo/core/local-qwen")
    const trimmed = args.trim()
    if (!trimmed) {
      const status = await inspectLocalQwenStatus({ ensureSidecar: false })
      const summary = status.enabled
        ? `Enabled · ${status.downloaded ? formatMegabytes(status.sizeBytes) : "weights not downloaded"} · ${status.endpoint ? (status.healthy ? `${status.endpoint} (healthy)` : `${status.endpoint} (unreachable)`) : "no endpoint"}`
        : `Disabled · ${status.downloaded ? `weights cached (${formatMegabytes(status.sizeBytes)})` : "not downloaded"}`
      dialog.replace(() => (
        <DialogSelect
          title={`Local Qwen 0.8B (${summary})`}
          options={[
            { title: "Status", value: "status", description: "Inspect weights, runtime binary, and active endpoint" },
            {
              title: status.downloaded ? "Install / Activate Weights (Cached)" : "Install / Download Weights (~610 MB)",
              value: "install",
              description: "Install or activate Qwen 0.8B GGUF in global cache and enable auto-takeover",
            },
            {
              title: "Enable Auto-Takeover",
              value: "enable",
              description: "Activate local Qwen 0.8B hooks and start sidecar",
            },
            {
              title: "Disable Auto-Takeover",
              value: "disable",
              description: "Pause local Qwen 0.8B hooks and stop sidecar (keep weights)",
            },
            {
              title: "Remove Cached Weights",
              value: "remove",
              description: "Stop sidecar, remove active GGUF file, and disable",
            },
          ]}
          onSelect={(option) => {
            void localQwen(option.value)
          }}
        />
      ))
      return
    }

    const isInstall = /^(?:install|download|reinstall)\b/i.test(trimmed)
    const [progressText, setProgressText] = createSignal(
      isInstall ? "Preparing Local Qwen 0.8B installation..." : `Running /local-qwen ${trimmed}...`,
    )
    dialog.replace(() => <DialogAlert title="Local Qwen 0.8B Edge Accelerator" message={progressText()} />)

    if (isInstall) {
      toast.show({
        title: "Local Qwen 0.8B",
        message: "Starting model installation...",
        variant: "info",
        duration: 3_000,
      })
    }

    try {
      const report = await runLocalQwenCommand(trimmed, {
        onProgress: (progress) => {
          const bar = formatProgressBar(progress)
          setProgressText(`Downloading Qwen 0.8B GGUF weights...\n\n${bar}`)
          toast.show({
            title: "Downloading Local Qwen 0.8B",
            message: bar,
            variant: "info",
            duration: 2_500,
          })
        },
      })
      const plain = report.replace(/^###\s+/gm, "").replace(/\*\*/g, "").replace(/`/g, "")
      setProgressText(plain)
      toast.show({
        title: "Local Qwen 0.8B",
        message: isInstall ? "Installation complete & auto-takeover enabled" : plain.split("\n")[0] ?? "Done",
        variant: "success",
        duration: 4_000,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setProgressText(`Failed: ${message}`)
      toast.show({
        title: "Local Qwen 0.8B failed",
        message,
        variant: "error",
        duration: 5_000,
      })
    }
  }

  /**
   * Handles built-ins typed with arguments: `/effort <level>`, `/context-window <size>`, `/docs <target>`,
   * `/plan <description>`, `/resume <id or title>`, `/rename <title>`, `/copy [N] [path]`, `/model <name> [effort]`,
   * `/feedback <message>`, `/export <file>` and `/local-qwen <action>`.
   */
  const submit = (text: string): { handled: true } | { handled: false; text?: string } => {
    const input = parseSlashInput(text)
    if (!input?.args) return { handled: false }
    if (["local-qwen", "qwen"].includes(input.name)) return (void localQwen(input.args), { handled: true })
    if (input.name === "effort") return (effort(input.args), { handled: true })
    if (input.name === "context-window") return (contextWindow(input.args), { handled: true })
    if (["docs", "howto", "guides"].includes(input.name)) return (docs(input.args), { handled: true })
    if (input.name === "plan") {
      const description = plan(input.args)
      return typeof description === "string" ? { handled: false, text: description } : { handled: true }
    }
    if (["resume", "continue"].includes(input.name)) return (void resume(input.args), { handled: true })
    if (["rename", "title"].includes(input.name)) return (void rename(input.args), { handled: true })
    if (input.name === "copy") return (void copy(input.args), { handled: true })
    if (["model", "models", "m", "mo"].includes(input.name)) return (model(input.args), { handled: true })
    if (input.name === "feedback") return (void feedback(input.args), { handled: true })
    if (input.name === "export") return (void exportTranscript(input.args), { handled: true })
    return { handled: false }
  }

  return { commands, submit }
}
