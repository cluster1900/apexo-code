# Desktop Check for Updates

## BUG-20261208-001 — Desktop "Check for Updates" never queried GitHub releases and referenced removed toast i18n keys

- **Affected scope**: `packages/desktop` (`src/main/updater.ts`, `src/main/index.ts`, `src/main/ipc.ts`, `src/preload/index.ts`, `src/preload/types.ts`, `src/renderer/index.tsx`), `packages/app` (`src/context/platform.tsx`, `src/utils/check-updates.ts`, `src/components/settings-dialog.tsx`, `src/components/dialog-help-v2.tsx`, `src/i18n/{en,zh,zht}.ts`)
- **Status**: Fixed and verified
- **Verified occurrences**: 1
- **Linked constraints**: None

### Observed vs. expected behavior

- **Observed**: In Apexo Desktop v1.3.0 (and v1.3.1), clicking **Check for Updates** from the native application menu, the Windows app menu, the command palette, or the Help dialog always displayed `"Automatic updates are not configured for {{version}}. Check GitHub Releases for new versions."` without querying GitHub Releases. In addition, the UI branch for an available update referenced removed i18n keys (`toast.update.title` / `toast.update.description`) and lacked a direct link to the release page, while rejected checks fell back to the `"unavailable"` message instead of reporting a check failure.
- **Expected**: Clicking **Check for Updates** queries GitHub's `releases/latest` endpoint from the Electron main process, compares the latest stable release tag against `app.getVersion()` using SemVer 2.0.0 precedence, and displays clear localized notifications for **Update available** (with a link to the release page), **Up to date**, or **Check failed** (with a fallback link to GitHub Releases).

### Reproduction steps

1. Launch Apexo Desktop v1.3.0 (while v1.3.1 is published as the latest GitHub Release).
2. Click **Check for Updates** in the application menu or in **Help → Check for Updates**.
3. Observe that no GitHub request is issued and the toast reports automatic updates are unavailable.

### Root cause

1. After `electron-updater` was removed in commit `0ff23105`, `packages/desktop/src/renderer/index.tsx` no longer provided `platform.checkUpdate`, and no main-process IPC handler existed to query the latest release.
2. The remaining update-check handlers duplicated in `packages/app/src/components/settings-dialog.tsx` and `packages/app/src/components/dialog-help-v2.tsx` referenced `toast.update.title` and `toast.update.description` which had been deleted in `0ff23105`, and treated both missing `platform.checkUpdate` and runtime check failures identically.

### Fix

1. Added `packages/desktop/src/main/updater.ts` implementing strict SemVer 2.0.0 `compareSemver` (rejecting leading zeros like `01.3.1`, empty build metadata `1.3.1+`, numeric prereleases with leading zeros `1.3.1-01`, and duplicate `v` prefixes) and `checkForUpdates`, which queries `https://api.github.com/repos/cluster1900/apexo-code/releases/latest` with a 10s abort timeout covering both headers and reading `response.json()`, rejects non-2xx responses and draft/prerelease/invalid payloads, validates that `html_url` points to `https://github.com/cluster1900/apexo-code/releases...`, and compares the normalized tag against `app.getVersion()`.
2. Wired `check-update` through `packages/desktop/src/main/index.ts` (using Electron `net.fetch`), `src/main/ipc.ts`, `src/preload/index.ts`, `src/preload/types.ts`, and `src/renderer/index.tsx`.
3. Extended `Platform.checkUpdate` in `packages/app/src/context/platform.tsx` with optional `url?: string`, added complete `desktop.updater.*` strings in `en.ts`, `zh.ts`, and `zht.ts`, and consolidated both UI call sites onto `packages/app/src/utils/check-updates.ts`.

### Verification

- `cd packages/desktop && bun test src/main/updater.test.ts src/main/runtime-profile.test.ts && bun run typecheck` — 10/10 pass (including invalid SemVer 2.0.0 cases and hung `ReadableStream` body timeout), typecheck clean.
- `cd packages/app && bun test --conditions=browser --preload ./happydom.ts src/utils/check-updates.test.ts && bun run build` — 5/5 pass, production Vite build clean.
- `bun turbo typecheck --concurrency=2` — 21/21 packages pass.
- Live GitHub API probe via `checkForUpdates({ currentVersion: "1.3.0" })` and `checkForUpdates({ currentVersion: "1.3.1" })` — confirmed `1.3.0` reports `{ updateAvailable: true, version: "1.3.1", url: "https://github.com/cluster1900/apexo-code/releases/tag/v1.3.1" }` and `1.3.1` reports `{ updateAvailable: false, version: "1.3.1", ... }`.
