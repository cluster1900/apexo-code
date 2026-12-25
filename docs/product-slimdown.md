# Apexo product slimdown checklist

**Proposal for Desktop, Web, and CLI at `441d05b2`.** Optimize the default experience for someone who opens a project, asks for a change, inspects the diff, runs tests, and comes back later to finish the work.

The review groups 202 Desktop and Web entries and 288 CLI entries into 81 decisions. A button, a slash command, and a script flag can all serve the same task. Each group has one primary recommendation. The counts describe product scope. Usage frequency, startup cost, and installed size still need measurement.

Check a box to endorse the proposed decision for a future change. All decisions are open. A check mark records agreement on scope only. IDs match the cross-platform review and stay stable when the list is reordered.

| Recommendation                  | Groups | What changes for users                                                                                       |
| ------------------------------- | -----: | ------------------------------------------------------------------------------------------------------------ |
| [Retire](#retire)               |     15 | Remove five distractions first, clean up four stale entry points, and give six features a migration path.    |
| [Keep](#keep)                   |     22 | Keep everyday coding, verification, safety, and recovery available by default.                               |
| [Consolidate](#consolidate)     |     18 | Give each task one primary home and retain existing shortcuts and script behavior.                           |
| [Make optional](#make-optional) |     26 | Offer specialist features when a project, platform, or user needs them. Preserve controls for existing work. |
| **Total**                       | **81** | **One decision per group across all three clients.**                                                         |

## What the default experience should look like

**Desktop and Web.** Keep attachments, model and mode selection, and send or stop next to the prompt. Of the [ten additional composer actions](../packages/app/src/components/prompt-input-v2.tsx#L129-L138), keep sandbox status visible. Show tasks when work is active, blocked, or needs attention. Put review in the diff view and MCP resources in the `@` picker. Offer goals, memory, workflows, and hooks when enabled. Retire the separate side question and feedback editors.

**CLI.** Lead with `apexo` for interactive work, `apexo run` for scripts, and `apexo review` for read-only review. Show how to connect, resume, select a model, and diagnose failures in short help. Keep the full command reference and completion available. Preserve machine-readable output, exit codes, and existing callers.

**Scope.** An unqualified item covers the clients that expose that capability. The CLI includes the full-screen terminal, Mini, and headless commands. Platform-specific behavior is called out below. The [feature inventory](feature-inventory.md) and [Desktop and CLI inventory](desktop-cli-features.md) provide additional implementation and test context.

## Retire

### First pass — five visible distractions

- [ ] **F02 — Automatic default project.** On Desktop, replace [first-run directory creation](../packages/desktop/src/main/onboarding.ts) with an open-project action. Leave every existing directory and session intact.
- [ ] **F03 — Project decoration.** Remove avatar, icon, and color editors from Desktop and Web. Keep editable names, paths, and branch labels so users can distinguish similar projects.
- [ ] **F11 — Free-model promotions.** Remove the recommendation strip from the model picker. Keep free models searchable and retain the first connection prompt.
- [ ] **F64 — Sound library.** Replace the [45 sound choices](../packages/app/src/utils/sound.ts) and previews with a default alert and mute control. Honor existing mute settings.
- [ ] **F66 — Guided tour and home tips.** Replace the separate tour with a short first-run prompt to open a project, connect a provider, and send a request. Redirect old tutorial commands to help.

### Clean up four stale or misleading entry points

- [ ] **F53 — Unsupported manual memory writes.** Hide `/remember` where the backend cannot save a note. Explain the limitation on explicit use. Preserve supported server templates and never forward private notes as ordinary prompts.
- [ ] **F78 — No-op controls.** Retire the Desktop [display backend stub](../packages/desktop/src/main/index.ts#L385) and the preview CLI's [placeholder migration](../packages/cli/src/commands/handlers/migrate.ts). Preserve real data migrations and report unsupported operations clearly.
- [ ] **F79 — Expired layout switch.** Remove the old layout preference after checking legacy URLs, window restoration, preference migration, and deep links. Identify remaining consumers before deleting views.
- [ ] **F81 — Ineffective hints and flags.** Remove the disabled Desktop and Web foreground-to-background hint and locally rejected options such as `--demo` from the affected help screens. Verify CLI `Ctrl+B` and background wait options separately. Keep direct background execution, explicit errors, and valid `serve` flags.

### Migrate six features before retiring them

- [ ] **F25 — Side questions.** Replace `/btw` with a new session or fork. Explain that users lose the separate floating conversation while the main task runs. Keep previous answers readable.
- [ ] **F33 — Automatic PR checkout.** Deprecate [`apexo pr`](../packages/apexo/src/cli/cmd/pr.ts), which can force a checkout. Point scripts to explicit Git or GitHub CLI checkout. Keep `apexo review --pr` for read-only review.
- [ ] **F38 — Built-in image creation.** Retire image generation, image editing, and `/imagine` where offered. Preserve screenshot input, image understanding, previews, and access to past outputs.
- [ ] **F39 — Built-in video creation.** Retire video generation and `/imagine-video`. Let existing jobs finish or be stopped, and keep their output files accessible.
- [ ] **F51 — Dedicated deep research action.** Replace the separate form and `/deep-research` entry with a workflow template when workflows are enabled. Preserve access to prior runs and results.
- [ ] **F67 — Feedback editor.** Replace the dedicated composer, draft tool, and attachment manager with an issue link and copyable diagnostics. Provide local export for saved drafts and attachments first. The user decides what to submit.

## Keep

### Projects, models, and conversations

- [ ] **F01 — Open and switch projects.** Keep recent projects and the current path visible. Desktop selects local or remote folders. Web browses the server filesystem. The CLI accepts `apexo [project]`.
- [ ] **F04 — Local and remote service access.** Preserve authentication, connection health, reconnection, `serve`, `attach`, and `run --attach`. Keep the HTTP API and event stream available to all clients.
- [ ] **F10 — Provider connections.** Keep one place to connect or disconnect a provider using API keys, OAuth, or custom endpoints. Identify the credential source without displaying secrets.
- [ ] **F12 — Model and agent selection.** Keep available models, recent choices, Build, Plan, custom agents, and CLI overrides. Preserve catalog refresh and saved choices.
- [ ] **F17 — Session history.** Keep creation, search, resume by ID, rename, archive, restore, and confirmed deletion wherever supported. Make it easy to continue the last task.
- [ ] **F19 — Drafts and editing.** Keep multiline input, history, long-form editing, and unsent content. Test Desktop SQLite drafts, Web IndexedDB drafts, and terminal stash or external editor behavior separately.
- [ ] **F20 — Files, screenshots, and code references.** Show what will be sent to the model. Keep file and selection references, paste and drop, and CLI `--file` and `--image` support.
- [ ] **F21 — Send, steer, queue, and stop.** Make interruption easy to find. Distinguish steering at the next safe boundary from queueing until idle. Preserve exact-retry deduplication and pending inputs.
- [ ] **F22 — Read, navigate, and copy.** Keep streaming replies, code blocks, keyboard navigation, timeline jumps, and copying answers or transcripts.
- [ ] **F23 — Retry, undo, redo, and fork.** Keep recovery actions on the relevant message. Explain when a change affects the transcript, project files, or both.
- [ ] **F24 — Session portability.** Keep import and export, readable old formats, and attachment metadata. Preserve round-trip JSON and human-readable exports.

### Change code and verify it

- [ ] **F28 — Code operations.** Preserve file reads, search, writes, edits, patches, and language intelligence. Enforce directory and write permissions and surface failures.
- [ ] **F30 — Git diffs.** Keep file and hunk navigation, comparison targets, and a clear distinction between turn changes, uncommitted edits, and branch differences.
- [ ] **F31 — AI code review.** Keep issue locations, severity, read-only execution, budgets, and CI failure thresholds. Retain `/review` and `apexo review` when moving the graphical action to the diff view.
- [ ] **F35 — Commands and tests.** Keep agent shell execution and one-off `!` commands, including output, exit status, interruption, and background process controls.

### Safety, recovery, and platform essentials

- [ ] **F40 — Permission requests and questions.** Show the tool, path, and scope before approval. Preserve denial, clarification, and explicit headless restrictions.
- [ ] **F41 — Sandbox and network limits.** Allow selection before session creation and show the fixed policy afterward. Keep actual enforcement, network rules, and external directory checks.
- [ ] **F45 — Task controls.** Keep `/tasks`, output, status, and stop controls. Paused schedules, failed work, and outstanding requests must remain discoverable even with new task creation disabled.
- [ ] **F68 — Diagnostics and recovery.** Keep `doctor`, actionable errors, retry, reconnect, restart, and optional local log export. Let users inspect and redact reports before sharing.
- [ ] **F70 — Platform lifecycle.** Preserve Desktop windows, restoration and verified updates, browser navigation and reload, and terminal exit, suspension and uninstall options that preserve data.
- [ ] **F71 — Full-screen terminal.** Maintain one primary interactive CLI with platform-specific startup, keyboard navigation, project selection, and session recovery.
- [ ] **F73 — Headless execution.** Protect `apexo run`, stdin, transient sessions, structured results and streams, output files, limits, fallback models, tool restrictions, and error exit codes.

## Consolidate

### Project and model controls

- [ ] **F05 — Server settings.** Use one connection picker for defaults, switching, and server management. Keep the current endpoint and failures visible. Document listener flags by CLI mode.
- [ ] **F07 — Project setup.** Offer initialization on an unconfigured project or in its menu. Explain that `/init` helps write instructions while `apexo init` can also create sandbox configuration. Preserve overwrite confirmation.
- [ ] **F08 — Worktrees and session moves.** Put Git worktrees and `/move` in the workspace menu. Keep choices for uncommitted changes and recovery when a worktree disappears.
- [ ] **F13 — Reasoning and context settings.** Group effort, variants, and supported context sizes under the selected model. Preserve aliases and warn before a smaller window triggers compaction.
- [ ] **F18 — Tabs and navigation.** Use one session switcher for parallel work and recently closed tabs. Respect browser history, old URLs, and terminal keyboard navigation.

### Understand and control a change

- [ ] **F26 — Execution details.** Show the current tool and task progress. Expand arguments, reasoning summaries, and full output on demand. Keep errors, pending approvals, and stop controls visible.
- [ ] **F27 — Context and cost.** Use one context indicator with details for model usage, estimates, and compaction. Keep limit warnings, `usage`, and `stats` for scripts.
- [ ] **F29 — File navigation and annotations.** Share one panel for quick open, a collapsible file tree, previews, and line comments. Preserve navigation from review findings to code.
- [ ] **F32 — Git initialization.** Offer it only in a project without a repository. Require an explicit action and keep it distinct from creating Apexo configuration.
- [ ] **F36 — Terminal and external apps.** Give Desktop and Web one collapsible terminal with tabs and reconnection. Put Desktop's external editor and file manager actions in the file menu.
- [ ] **F42 — Planning and approval.** Use one Plan and Build selector and one card to read, revise, or approve a plan. Continue to ask for protected tool actions separately.
- [ ] **F44 — Always approve.** Remove blanket approval from routine mode cycling. Require an explicit scope in permissions, show when active, and make it revocable. Audit saved grants, shortcuts, and CLI aliases before changing defaults.
- [ ] **F47 — Multi-agent dashboard.** Move search, switch, reply, stop, and approval actions into the session list and task panel. Redirect `/dashboard` once both views cover active child sessions.

### Settings, support, and developer commands

- [ ] **F60 — Commands and shortcuts.** Use one command catalog for the palette and slash menu. Show one main name per action. Keep aliases searchable, custom bindings intact, and unsupported commands clearly explained.
- [ ] **F61 — Reading preferences.** Group language, theme, font, and zoom in appearance settings. Move timestamps, compact layout, and Vim navigation under advanced preferences. Preserve text direction and narrow layouts.
- [ ] **F63 — Notifications.** Combine completion, failure, and approval preferences. Respect OS and browser consent, focus the relevant session when possible, and preserve in-app alerts.
- [ ] **F65 — Help and documentation.** Put guides, releases, and shortcuts in one help view. Retain `--help`, version, logging, shell completion, and offline recovery instructions.
- [ ] **F76 — API generation.** List `generate` in developer help. The [legacy JavaScript SDK build](../packages/sdk/js/script/build.ts#L14) invokes it. Keep the command and generation checks working.

## Make optional

### Project and provider setup

- [ ] **F06 — WSL setup.** Offer detection and installation on Windows only. Keep start, retry, and removal for existing distributions. The [WSL launcher](../packages/desktop/src/main/wsl/sidecar.ts#L39) calls `serve` with host, port, and CORS options. The [local Desktop service](../packages/desktop/src/main/sidecar.ts) has its own startup path.
- [ ] **F09 — Worktree startup scripts.** Enable per project. Show the source, working directory, and permissions before execution. Keep a way to inspect and disable configured scripts.
- [ ] **F14 — Local Qwen assistant.** Offer model download, endpoint selection, activation, and removal on demand. Identify the host that stores the weights and report optional downloads separately from base install size.
- [ ] **F15 — Claude configuration import.** Move `/import-claude` to migration settings. Retain a preview and separate confirmation for permissions, environment variables, hooks, and external connections.
- [ ] **F16 — Runtime profiles.** Default to Apexo. Put compatibility profiles in advanced settings and honor stored choices. Check backend support for memory and media before switching.
- [ ] **F34 — Parallel attempts and patches.** Default to one attempt. Group `run --attempts` and candidate selection with `apply`. Preserve standalone patch application, preflight checks, and explicit cleanup.
- [ ] **F37 — Web research tools.** Allow web fetch and search according to project network policy. Keep local code search and edits independent of network access.

### Automation and memory

- [ ] **F43 — Automatic permission review.** Require opt-in, show the current policy, and escalate uncertain cases to the user. Keep refusal available and distinguish review from blanket approval.
- [ ] **F46 — Subagents.** Start with one conversation. Expose delegation, child navigation, and messaging when needed. Keep budgets, nesting limits, isolation, and controls for existing children.
- [ ] **F48 — Monitors and schedules.** Enable creation per project. Keep the next run, pause, resume, recovery, and deletion available for existing schedules. Hiding a button must never strand a running job.
- [ ] **F49 — Long-running goals.** Offer budgets, verification, and reports for sustained work. Preserve pause, resume, clear, and report access for existing goals. Keep ordinary planning independent.
- [ ] **F50 — Workflow execution.** Evaluate packaging the [workflow worker](../packages/apexo/script/build.ts#L76-L103) and [separate interpreter](../packages/workflow-script/script/artifact.ts) together as an optional component. Preserve source checks, stop, resume, and results for existing runs.
- [ ] **F52 — Cross-session memory.** Ask before enabling capture and injection. Group search and maintenance in one browser. Preserve inspection, forgetting, auditing, and recovery even when future collection is off.

### Extensions

- [ ] **F54 — MCP connections and tools.** Show resources through `@` when configured. Group setup, authorization, and troubleshooting. Retain revocation, tool permissions, form rejection, and disconnect.
- [ ] **F55 — Exposing Apexo over MCP.** Document `mcp serve` under integrations. Preserve its standard I/O contract for external clients and keep the HTTP server independently available.
- [ ] **F56 — Skills and custom commands.** Load project and plugin contributions when enabled. Preserve source attribution, permissions, reload, and mode-specific availability in full-screen and Mini.
- [ ] **F57 — Plugin marketplace.** Remove discovery from the home screen. Consolidate sources, install, trust, activation, updates, disable, and uninstall in extension settings. Retain existing plugin data choices and clean startup.
- [ ] **F58 — Computer control and network diagnostics.** Keep these as separately installed plugins. Expose tools only on supported hosts after authorization. Keep basic application health checks in the core.
- [ ] **F59 — Hooks and repository trust.** Show hook controls in project automation settings when relevant. Preserve trust decisions, revocation, and managed policy indicators. Verify which scripts still run in the background.

### Advanced UI and distribution

- [ ] **F62 — Custom status lines.** Default to project, branch, model, context, and permissions. Require opt-in for external commands. Stop polling when disabled.
- [ ] **F69 — Traces and error reporting.** Place local trace export in diagnostics. Manage optional error collection separately and check what data leaves the machine.
- [ ] **F72 — Mini terminal.** Prioritize the full-screen interface. Measure the cost of maintaining both before separating builds. Preserve `--mini`, `run -i`, remote attachment, scrollback, and replay during migration.
- [ ] **F74 — JSONL integration.** Keep `apexo jsonl` under integrations while checking callers. Its current `session.list` request contract differs from streaming output from `run`.
- [ ] **F75 — Developer diagnostics.** Group `debug`, database access, snapshot tools, plugin validation, and developer panels separately. Keep existing scripts working and basic `doctor` checks easy to find.
- [ ] **F77 — Preview CLI.** Keep [`lildax`](../packages/cli/package.json) separate from the main CLI. Check existing service and credential management needs before retirement. Measure its package independently.
- [ ] **F80 — Unverified Desktop entry points.** Verify `apexo://` project links, session prefills, and the proposed Desktop CLI installer in the current layout before exposing or retiring them.

## How to verify a future change

1. **Record the baseline.** Use the same platform, project, build mode, and model settings for each comparison. Record download size, installed size, cold start, idle memory, and visible commands. Count optional downloads separately.
2. **Walk through a coding task on all three clients.** Open a project, resume a session, attach context, request a change, deny a protected operation, stop a run, inspect a diff, run tests, and recover the session.
3. **Exercise existing installations.** Reopen old links, drafts, attachments, and exports. Find active jobs, stop or resume them, verify disabled automation stays off, and revoke saved permissions.
4. **Replay integrations.** Compare CLI stdout, stderr, JSON events, exit status, and retry behavior. Verify Desktop local and WSL startup, browser reconnection, SDK generation, and imports of older sessions.
5. **Measure each removal separately.** Inspect the resulting bundles, workers, assets, and dependencies. Report interface changes and measured resource savings separately. Keep a rollback path for data and command migrations.
