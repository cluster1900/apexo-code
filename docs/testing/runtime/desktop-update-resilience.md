# BUG-20261215-008 Desktop auto-updates stalled on slow downloads and waited 4 hours between polls

- **Affected scope**: `packages/desktop` (`src/main/updater.ts`, `src/main/index.ts`, `src/main/updater.test.ts`), `packages/app` (`src/updater/types.ts`, `src/utils/check-updates.ts`, `src/utils/check-updates.test.ts`, `src/components/settings-v2/general.tsx`, `src/i18n/{en,zh,zht}.ts`)
- **Status**: Fixed and verified
- **Verified occurrences**: 1
- **Linked constraints**: None

## Observed vs. expected behavior

- **Observed**:
  1. Apexo Desktop v1.3.5 ran its initial check 15 seconds after startup (before v1.3.6 was published) and then remained silent for 4 hours (`BACKGROUND_POLL_INTERVAL_MS = 4 * 60 * 60 * 1000`) with no focus or system-resume check, so newly published releases were not discovered promptly while the app stayed open.
  2. When a download of the ~156 MB macOS installer stalled for more than 30 seconds (`CHUNK_IDLE_TIMEOUT_MS = 30_000`), `downloadAndDoubleVerifyAsset` aborted with `Download stalled before completion`, deleted the entire `.part` file without retrying or using HTTP `Range` resume, and reported the failure as a generic `network` check error (`"Could not check for updates"`).
  3. On a silent background download failure after a prior `up-to-date` state, `handleCheckFailure` reverted the updater state back to `up-to-date` instead of `idle` and scheduled no short retry backoff.
  4. When a manual `checkAndDownload({ silent: false })` joined an in-flight silent check, the check kept its original `silent = true` flag and swallowed non-security failures instead of surfacing them to the user.
  5. The same stale `up-to-date` state persisted when the release API returned a newer version but the subsequent `SHA256SUMS` request returned HTTP 503. A manual check also lost the target version and release link.
- **Expected**:
  1. Desktop downloads automatically retry transient stalls/interruptions using HTTP `Range` resume (preserving the `Range` header across trusted GitHub release redirects) while maintaining full streaming (Pass 2) and independent disk re-read (Pass 3) SHA-256 verification and discarding tampered partials immediately.
  2. Background polling checks hourly (relying on ETag `304` responses), retries transient failures with short exponential backoff (5m -> 30m cap), triggers a cooldown-gated silent check on window focus and system wake (`powerMonitor` `resume`) without bypassing startup delay, never falsely reverts to `up-to-date` after discovering a newer release, and promotes joined in-flight silent checks when manually triggered.
  3. Download interruptions are surfaced distinctly (`download-failed`) in toasts and Settings with a direct link to the target release.

## Reproduction steps

1. Launch Apexo Desktop v1.3.5 before a newer release (v1.3.6) is published; leave the window open and refocus it after v1.3.6 publishes. Observe no background check occurs until the 4-hour interval elapses.
2. Trigger an update download over a throttled or intermittent connection to GitHub Releases (`release-assets.githubusercontent.com`) that pauses >30s mid-stream.
3. Observe `desktop update check failed { code: 'network', message: 'Download stalled before completion' }`, deletion of the partial download under `updates/<version>`, and a generic check-failed UI message.
4. For the checksum case, first return the installed version from the release API. Return a newer version on the next silent check and HTTP 503 for its checksum file. Repeat with a manual check. The silent result should be idle and the manual error should identify the newer release. An API failure before discovery should preserve the previous result.

## Root cause

1. `downloadAndDoubleVerifyAsset` used a single non-retried stream with a 30s idle timeout, randomized `.part` names, and unconditionally wiped `versionDir` and deleted `.part` on any error. `fetchTrusted` also stripped non-`User-Agent` headers across redirects, preventing HTTP `Range` resumption through GitHub's `302` redirect to `release-assets.githubusercontent.com`.
2. `createUpdaterController` polled only on a fixed 4-hour `setInterval` with no focus/resume trigger or transient failure backoff, reverted any non-security silent failure to `previousState` even after discovering a newer version, and bound `silent` at check start rather than promoting it when a manual check joined `inflightCheck`.
3. `UpdateErrorCode` had no distinct `download-failed` code, so UI handlers rendered download stalls as generic release-check failures.
4. The failure handler inferred discovery from the error's version field. Transport errors raised while fetching the checksum file had no release metadata, even after a successful version comparison.

## Fix

1. Added deterministic checksum-scoped partial files (`.<asset>.<sha256-prefix>.part`), `Range` header forwarding on trusted redirects in `fetchTrusted`, validated `206 Partial Content` / `Content-Range` resumption (plus clean byte-0 fallback on `200` or `416`), pre-resume prefix hashing into Pass 2 streaming SHA-256, `O_NOFOLLOW` symlink defense (`ELOOP` -> `tampered`), 60s chunk idle timeout, 20m attempt timeout, and up to 4 attempts with exponential backoff. Security/hash mismatches still purge partial files immediately without retrying.
2. Shortened `BACKGROUND_POLL_INTERVAL_MS` to 1 hour, added capped failure retry backoff (`5m` base to `30m` max), added cooldown-gated `triggerBackgroundCheck()` wired to Electron `browser-window-focus` and `powerMonitor` `resume` (deferred while `startupTimer` is pending), prevented silent download failures from reverting to `up-to-date`, and promoted `inflightSilent` to `false` when a manual check joins an in-flight silent check.
3. Added `"download-failed"` to `UpdateErrorCode`, attached release version/URL metadata to download errors, and added localized download-interrupted copy in `en`, `zh`, and `zht` for both toast notifications and Settings.
4. Retain the newer release for the duration of the check. Use its version and URL when a later error lacks that information, preserving the original error code and retry policy.

## Verification

- In `packages/desktop`, `bun test ./src/main/updater.test.ts -t "checksum download fails"` reproduced the stale state before the fix (expected `idle`, received `up-to-date`). After the fix, `bun test` passed all 42 tests, including the checksum regression, redirect `Range` resume, partial preservation, `416` and `200` restarts, poisoned partial rejection, background retries, focus cooldown, startup delay and manual promotion. `bun typecheck` passed.
- `cd packages/app && bun run test:unit` — 146/146 tests pass (including `download-failed` toast rendering and `en`/`zh`/`zht` translation coverage).
- `bun turbo typecheck --concurrency=2` — 21/21 packages pass.
- `cd packages/app && bun run build` and `cd packages/desktop && bunx electron-vite build` — production bundles build cleanly.
- `cd packages/client && bun run check:generated` and `cd packages/sdk/js && bun run check:generated` — clean.
- A live Node probe ran the updater with current version `1.3.5` against the GitHub `v1.3.6` macOS arm64 ZIP. Closing the first stream at 1,048,576 bytes produced a retry with `Range: bytes=1048576-` through GitHub's `302` redirect. The CDN returned `206`, the complete 156,464,097-byte file passed both SHA-256 checks, and a second silent check received `304` and reused the verified file. The probe stopped before installation.
