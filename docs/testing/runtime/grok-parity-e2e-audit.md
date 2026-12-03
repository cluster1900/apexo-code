# Grok Parity Phase A/B Holistic CLI, TUI, and Desktop E2E Audit

Audited on 2026-12-02 on branch `p0-upstream-parity` against Phase A (`36d56404`) and Phase B (`7fd100f7`).
Each entry below represents a distinct defect uncovered by holistic code review and live end-to-end execution across CLI, TUI, and Desktop.

## BUG-20261202-001: Desktop `SettingsStatusLine` crashed on persisted session routes due to missing `SDKProvider`

- Priority: P0.
- Scope: `packages/app/src/components/settings-status-line.tsx`.
- Observed: opening Settings via Command Palette (`Open settings`) while viewing a persisted session route (`/server/:serverKey/session/:id`) crashed the application to the `"Something went wrong"` error boundary with `Error: SDK context must be used within a context provider`.
- Expected: opening Settings from any Desktop route renders `SettingsStatusLine` cleanly and reads/writes user-level status line configuration.
- Reproduction:
  1. Start a live Apexo native server and Desktop dev server.
  2. Open a persisted session route (`/server/:serverKey/session/:id`).
  3. Trigger `Open settings` from the Command Palette.
- Root cause: `openSettings()` in `packages/app/src/pages/layout.tsx` opens `DialogSettings` at `Layout` level under `ServerSDKProvider`, outside any directory-scoped `SDKProvider`. Unlike `SettingsGeneral`, `SettingsProviders`, and `SettingsModels` (which all use `useServerSDK()`), `SettingsStatusLine` called `useSDK()`.
- Fix: switched `SettingsStatusLine` from `useSDK()` to `useServerSDK()`.
- Verification: reloaded the live persisted session route in the browser, opened Settings directly on `/server/.../session/...` with zero error boundary and zero console/network errors, saved a failing custom command (`exit 7`) to confirm stale output cleared and displayed `status_line command exited with code 7`, and switched back to `Built-in segments` to confirm `project │ main` restored.

## BUG-20261202-002: V2 `ReadTool` failed to inject `.cursor/rules/*.mdc` on normal text reads and in non-git workspaces

- Priority: P0.
- Scope: `packages/core/src/tool/read.ts`, `packages/core/src/instruction-context.ts`.
- Observed: reading a small UTF-8 `.ts` file through V2 `ReadTool` in a live CLI session did not emit `<system-reminder>` for matching `.cursor/rules/*.mdc` globs, and non-git workspaces skipped `.cursor/rules/*.mdc` discovery altogether.
- Expected: V2 `ReadTool` injects matching `.cursor/rules/*.mdc` rules once per file path across both `TextPage` and `FileSystem.Content` UTF-8 reads, and falls back to `location.directory` when `location.project.directory` is filesystem root.
- Reproduction:
  1. Create a non-git fixture workspace with `.cursor/rules/global.mdc` (`alwaysApply: true`) and `.cursor/rules/ts-style.mdc` (`globs: ["src/**/*.ts"]`) plus a small `src/app.ts`.
  2. Run headless `apexo run --session-protocol native --format streaming-json` against a local OpenAI-compatible mock server that invokes `read` on `src/app.ts` twice.
- Root cause: `Tool.make` passes an encoded plain-object copy to `toModelOutput`, breaking the `WeakMap` lookup keyed on the unencoded output; `ReadToolFileSystem.read` returns `FileSystem.Content` (`encoding: "utf8"`) rather than `TextPage` for small unpaged files; and non-git projects set `project.directory` to filesystem root (`/`).
- Fix: replaced the `WeakMap` with `AnnotatedContent` carrying `loaded?: string[]` and appending `<system-reminder>` on both `TextPage` and UTF-8 `FileSystem.Content` branches; fell back to `location.directory` when `project.directory === path.parse(project.directory).root` in both `read.ts` and `instruction-context.ts`.
- Verification: live CLI E2E confirmed global `.mdc` presence in system context and exact single injection of glob-matched `.mdc` on the first `read` of `src/app.ts` (occurrences = 1 across two reads).

## BUG-20261202-003: V2 tool image outputs in `part.state.content` were dropped by `nativeSessionView`

- Priority: P1.
- Scope: `packages/tui/src/transport/native-session-view.ts`.
- Observed: when V2 `read` returned an image file, `streaming-json` `tool_call_update` emitted only text and omitted the `{ type: "content", content: { type: "image", ... } }` block.
- Expected: V2 completed tool file parts in `part.state.content` are surfaced as tool `attachments` for both TUI and headless `streaming-json`.
- Reproduction: invoke `read` on a PNG file in headless `--session-protocol native --format streaming-json` and inspect `tool_call_update.content`.
- Root cause: `terminalMessages` mapped only `part.state.attachments` and ignored `{ type: "file" }` entries inside `part.state.content`, where V2 tool `toModelOutput` stores file payloads.
- Fix: merged `part.state.content` file entries with `part.state.attachments` (deduplicated by `uri`) in `packages/tui/src/transport/native-session-view.ts`.
- Verification: live CLI E2E verified `{ type: "content", content: { type: "image", data, mimeType: "image/png" } }` in stdout, and `grok-parity-a.test.ts` covers `terminalMessages` image promotion directly.

## BUG-20261202-004: Yargs array CLI flags swallowed trailing positional prompts

- Priority: P1.
- Scope: `packages/apexo/src/cli/cmd/run.ts`, `packages/apexo/src/cli/cmd/tui.ts`.
- Observed: invoking `apexo run --image pixel.png "Inspect this image"` parsed `"Inspect this image"` as a second `--image` path instead of the positional prompt.
- Expected: `--tools`, `--disallowed-tools`, `--allow`, `--deny`, and `--image` each consume exactly one argument per occurrence while remaining repeatable.
- Root cause: yargs `array: true` options without `nargs: 1` greedily consume subsequent non-flag tokens.
- Fix: added `nargs: 1` to `--tools`, `--disallowed-tools`, `--allow`, `--deny`, and `--image` in both `run.ts` and `tui.ts`.
- Verification: live CLI E2E verified `--image not-an-image.txt "hello"` preserved positional prompt parsing and cleanly rejected only `not-an-image.txt`; `test/cli/help/help-snapshots.test.ts` passes.

## BUG-20261202-005: Status line command reactivity, stale error text, emoji sanitization, and `tui.json`/`tui.jsonc` persistence bugs

- Priority: P1.
- Scope: `packages/app/src/components/session-status-line.tsx`, `packages/tui/src/component/status-line.tsx`, `packages/schema/src/status-line-render.ts`, `packages/core/src/status-line.ts`, `packages/core/src/cursor-rules.ts`.
- Observed:
  1. Combining state debouncing and `refresh_interval` in a single `createEffect` caused streaming updates to reset the periodic timer, and failing commands kept stale output when `response.data.text` was empty.
  2. `sanitizeCommandOutput` checked `ch.codePointAt(0)` on single UTF-16 code units, breaking astral emoji surrogate pairs.
  3. `loadUserConfig` stopped early on `tui.json` without `status_line` instead of checking `tui.jsonc`; `saveUserConfig` did not clear nested `tui.status_line`, did not shadow `tui.jsonc` on reset, spawned outside `try`, and left `stderr: "pipe"` unread.
  4. `CursorRules.expandBraces` lacked a variant cap against pathological nested/repeated brace patterns.
- Fix:
  1. Split debounced state render (keyed on serialized context signature) from the `refresh_interval` effect and unconditionally applied `setCommandText(response.data.text ?? "")` in both Desktop and TUI components.
  2. Used `withoutOsc.codePointAt(index)` in `sanitizeCommandOutput`.
  3. Continued scanning `tui.json` -> `tui.jsonc`, cleared nested `tui.status_line`, shadowed `tui.jsonc` on reset without overwriting JSONC comments, moved `Bun.spawn` inside `try`, and set `stderr: "ignore"`.
  4. Capped `CursorRules.expandBraces` at `MAX_BRACE_VARIANTS = 64`.
- Verification: verified across live Desktop browser E2E, live OpenTUI + HTTP server E2E (`packages/apexo/test/cli/tui-parity-e2e.test.tsx`), and unit regressions (`packages/apexo/test/cli/grok-parity-a.test.ts`).

## Final Verification Gate Summary

- `bun turbo typecheck --concurrency=2`: 21/21 packages passed.
- `cd packages/apexo && bun run test:httpapi`: `coverage` 364/364, `auth` 364/364, `effect` 364/364 (`fail=0`, `skip=0`, `missing=0`, `extra=0`).
- `cd packages/client && bun run check:generated` & `cd packages/sdk/js && bun run check:generated`: passed with zero diff.
- `cd packages/app && bun run test:unit && bun run build`: 118/118 unit tests passed (1049 assertions); production `vite build` succeeded (2634 modules).
- `cd packages/apexo && bun test test/cli/grok-parity-a.test.ts test/cli/tui-parity-e2e.test.tsx test/cli/workflow-browser.test.tsx test/workflow/js-workflow.test.ts test/v2/peer-task-message.test.ts test/tool/read.test.ts`: 68/68 passed (221 assertions); `test/cli/help/help-snapshots.test.ts`: passed.
- Live E2E: headless CLI against local OpenAI-compatible mock server, OpenTUI against live native HTTP server, and live Desktop app in Chromium browser on `/server/.../session/...` all passed with zero page/console errors and zero HTTP 4xx/5xx responses.

## Follow-up PR #211 Simplification & CI Audit Fixes

### BUG-20261202-006: `v2.statusLine.render` `httpapi` exercise scenario depended on cross-shard state

- Priority: P1.
- Scope: `packages/apexo/test/server/httpapi-exercise/index.ts`.
- Observed: `httpapi (effect 1/4)` failed on GitHub Actions with `Error: status line render mode should be builtin` when `v2.statusLine.updateConfig` ran in another shard.
- Expected: `v2.statusLine.render` is self-contained and shard-independent, and `v2.statusLine.updateConfig` resets mutated state via `.mutating()`.
- Fix: passed `items: ["cwd", "model"]` directly in the `v2.statusLine.render` exercise payload and marked `v2.statusLine.updateConfig` `.mutating()`.
- Verification: standalone `bun run script/httpapi-exercise.ts --mode effect --include v2.statusLine.render` (plus `updateConfig` and `getConfig`) each pass 1/1 independently.

### BUG-20261202-007: V1 `Instruction` service resolved non-git workspace root to `/` for `.cursor/rules/*.mdc`

- Priority: P1.
- Scope: `packages/apexo/src/session/instruction.ts`, `packages/core/src/cursor-rules.ts`.
- Observed: V1 `Instruction.system` and `Instruction.resolve` used `ctx.worktree || ctx.directory`, which evaluated to `"/"` in non-git workspaces.
- Fix: centralized `CursorRules.resolveWorkspaceRoot(workspaceRoot, fallbackDir)` in `packages/core/src/cursor-rules.ts`, replaced custom frontmatter/glob implementations with `@apexo/core`'s existing `ConfigMarkdown.parseOption` and `minimatch` (avoiding `gray-matter`'s cache-hit omission of `parsed.matter`), and reused `resolveWorkspaceRoot` across V1 and V2 instruction/read callers.
- Verification: `grok-parity-a.test.ts`, `tool/read.test.ts`, and live CLI E2E all pass.

### BUG-20261202-008: User-configured custom provider models matching stealth codenames (`terra`, `luna`, `daybreak`, `sol`) were hidden

- Priority: P1.
- Scope: `packages/apexo/src/provider/provider.ts`, `packages/app/src/context/global-sync/utils.ts`, `packages/app/src/context/models.tsx`, `packages/app/src/context/local.tsx`, `packages/app/src/components/settings-v2/models.tsx`.
- Observed: an OpenAI-compatible custom provider configured in `apexo.json` with model `gpt-5.6-terra` connected cleanly, but the model disappeared from the Desktop bottom model selector and Settings -> Models.
- Expected: upstream catalog stealth codenames remain hidden by default, while models explicitly configured by the user in `apexo.json` (`configProvider.models` / `source === "config"`) are preserved and selectable.
- Fix: exempted `configProvider?.models?.[modelID]` in `Provider` and `provider.source === "config"` in `normalizeProviderList`, removed redundant frontend stealth re-filters in `models.tsx`, `local.tsx`, and `settings-v2/models.tsx`, and trusted V2 backend's pre-filtered model catalog.
- Verification: `packages/apexo/test/provider/provider.test.ts` (90/90) and `packages/app` (`typecheck`, `test:unit` 119/119, `vite build`) pass.

#### December 3 follow-up

The remaining name filters also hid public OpenAI models imported from Models.dev. In an isolated profile, connect the OpenAI provider and compare its model list with the upstream catalog. Active Sol, Terra, and Luna entries should appear alongside other active models. Daybreak Blue and Red are now marked deprecated in the upstream catalog. [OpenAI model catalog](https://developers.openai.com/api/docs/models/all)

The legacy importer, native importer, and Desktop normalizer matched these names before model availability was evaluated. Remove those checks and disable deprecated upstream entries in the native catalog. Removing the name rules also exposed experimental mode aliases to automatic legacy selection. The fallback now uses the selected alias's base model when that model is eligible. Configured defaults, recent selections, and direct selection of a mode still take precedence.

`bun test --only-failures --timeout 30000 test/provider/provider.test.ts test/provider/model-status.test.ts test/acp` passed 232 tests from `packages/apexo`. `bun run test:unit` passed 121 tests from `packages/app`. An isolated check with the live Models.dev catalog and a fixture credential found Sol, Terra, and Luna selectable in both catalogs. Both lists omitted retired Daybreak entries. The native default stayed `gpt-6-astra-healthcare`. After the change, the legacy fallback selected `gpt-5.6-terra`, and `gpt-5.6-terra-pro` was still available for explicit selection.

`bun turbo typecheck --concurrency=2`, both `bun run check:generated` commands, and `bun run test:httpapi` passed. The full unit gate passed 16 of 18 Apexo batches on its first run. Both remaining batches passed with the permission review test environment described in [BUG-20261202-013](../test-stability/permission-review-git-environment.md).
