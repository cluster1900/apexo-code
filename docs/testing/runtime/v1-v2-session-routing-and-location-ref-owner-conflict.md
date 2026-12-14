# V1/V2 session routing deadlock and `LocationServiceMap` Hook snapshot owner conflict

## BUG-20261214-001 Shared `session.next.*` revert events misrouted V1 sessions to V2 and unnormalized `Location.Ref` keys caused `HookSnapshotFailure (owner_conflict)`

- **Affected scope:**
  - `packages/core/src/location-services.ts` (`buildLocationServiceMap`)
  - `packages/apexo/src/server/routes/instance/httpapi/handlers/file.ts` (`fileHandlers`)
  - `packages/apexo/src/server/routes/instance/httpapi/handlers/pty.ts` (`ptyHandlers`, `ptyConnectHandlers`)
  - `packages/app/src/context/server-session.ts` (`applyV2`, `fetchMessages`, `isNativeSessionEvent`)
  - `packages/app/src/utils/server-compat.ts` (`createV1Api.session.revert`)
- **Observed behavior:**
  1. Retrying or deleting a message in a Desktop V1 session called `createV1Api.session.revert.commit`, which invoked V2 `revert.commit` and emitted `session.next.revert.committed`. The renderer's `applyV2` handler marked the V1 session as a V2 native session (`markNativeSession`).
  2. When the active V1 `SessionPrompt.loop` later paused on V1 permission prompts, subsequent prompt submissions, permission replies, and stop/interrupt requests routed exclusively to V2 endpoints, leaving the V1 loop blocked and unresponsive.
  3. Follow-up prompts admitted to V2 `session_input` returned HTTP 200 (showing no UI error) while every background `SessionRunner.run` drain failed immediately with `HookSnapshotFailure` (`code: "owner_conflict"`), leaving follow-up inputs unpromoted (`promoted_seq IS NULL`).
  4. Separately, `fileHandlers`, `ptyHandlers`, and `ptyConnectHandlers` provided a private `locationServiceMapLayer`, booting a duplicate Location runtime for the same directory instead of sharing the server's `LocationServiceMap`.
- **Expected behavior:**
  1. Shared `session.next.*` metadata/revert/move events (`session.next.moved`, `session.next.revert.staged`, `session.next.revert.cleared`, `session.next.revert.committed`, `session.next.agent.switched`, `session.next.model.switched`) must not reclassify a V1 session as a V2 native session, while genuinely native sessions route `revert.stage`, `revert.clear`, and `revert.commit` to V2.
  2. `LocationServiceMap` must treat implicit-local `Location.Ref` values with omitted `workspaceID` (`{ directory }`) and explicit `workspaceID: undefined` (`{ directory, workspaceID: undefined }`) as the same cache key so V1 (`CompatHookSnapshotLocation`) and V2 (`SessionExecutionLocal` / `HookSnapshotLocation`) share one Location runtime and one `SessionHookSnapshot` owner.
  3. Instance HTTP handlers (`fileHandlers`, `ptyHandlers`, `ptyConnectHandlers`) must consume the server's shared `LocationServiceMap.Service` rather than constructing a separate `locationServiceMapLayer`.
- **Reproduction steps:**
  1. Run Apexo Desktop (v1 protocol sidecar) and open a project directory, creating a V1 session.
  2. Trigger a V1 message retry/delete so `createV1Api.session.revert.commit` emits `session.next.revert.committed` and `applyV2` processes it.
  3. Observe that `isNativeSession(sessionID)` flips to `true`, causing subsequent `prompt`, `permission.reply`, and `interrupt` calls to target V2 instead of V1.
  4. In the same server process, capture a Hook snapshot for that session via V1 `CompatHookSnapshotLocation.capture` (`Location.Ref.make({ directory })`, 1 own key), then invoke V2 `HookSnapshotLocation.capture` via `locations.get(session.location)` (`{ directory, workspaceID: undefined }`, 2 own keys). Observe `LocationServiceMap` booting a second Location runtime and `SessionHookSnapshot` failing with `HookSnapshotFailure({ code: "owner_conflict" })`.
- **Root cause:**
  1. `packages/app/src/context/server-session.ts` called `markNativeSession(sessionID)` for every `session.next.*` event without excluding shared session-table events emitted on V1 sessions (such as `session.next.revert.committed` from `createV1Api.session.revert.commit` or `session.next.moved`), and `fetchMessages` marked a session native even when fallback V2 history was empty.
  2. `Location.Ref` is a plain `Schema.Struct`. Effect's `LayerMap` / `RcMap` hashes and compares plain objects by own-property structure, so `{ directory }` and `{ directory, workspaceID: undefined }` had different hashes and compared unequal (`Equal.equals === false`). V1 `CompatHookSnapshotLocation` passed `{ directory }` while V2 `SessionStore.get` / `SessionExecutionLocal` / `LocationMiddleware` passed `{ directory, workspaceID: undefined }`, booting two Location runtimes with distinct `SessionHookSnapshot` owners for the same directory.
  3. `fileHandlers`, `ptyHandlers`, and `ptyConnectHandlers` shadowed the server's `locationServiceMapV2` with `.pipe(Layer.provide(locationServiceMapLayer))`.
- **Fix:**
  - Canonicalized `Location.Ref` keys in `packages/core/src/location-services.ts` (`normalizeLocationRef`) across `get`, `contextEffect`, `invalidate`, and Location boot inside `buildLocationServiceMap`.
  - Removed private `.pipe(Layer.provide(locationServiceMapLayer))` wrappers from `packages/apexo/src/server/routes/instance/httpapi/handlers/file.ts` and `packages/apexo/src/server/routes/instance/httpapi/handlers/pty.ts` so they share the server's `LocationServiceMap.Service`.
  - Added `isNativeSessionEvent` in `packages/app/src/context/server-session.ts` to exclude shared metadata/revert/move `session.next.*` events from `markNativeSession`, guarded empty V2 fallback marking in `fetchMessages`, and routed `createV1Api.session.revert.{stage,clear,commit}` to V2 only when `isNativeSession(sessionID)` is already true in `packages/app/src/utils/server-compat.ts`.
  - Added regression tests in `packages/apexo/test/v2/location-ref-hook-snapshot.test.ts` and `packages/app/src/utils/server-native-prompt.test.ts`.
- **Verification:**
  - `bun test test/v2/location-ref-hook-snapshot.test.ts test/plugin/hook-preferences-events.test.ts` from `packages/apexo`: 2/2 pass (12 assertions).
  - `bun test test/server/httpapi-pty.test.ts test/server/httpapi-v2-pty.test.ts test/server/httpapi-file.test.ts` from `packages/apexo`: 15/15 pass (72 assertions).
  - `bun run test:unit` from `packages/app`: 139/139 pass across 30 files (1172 assertions), including `src/utils/server-native-prompt.test.ts` (7/7 pass, 43 assertions).
  - `bun run check:generated` from `packages/client` and `packages/sdk/js`: both pass with clean diffs.
  - `bun turbo typecheck --concurrency=2` from repo root: 21/21 packages pass.
  - `bun run test:httpapi` from `packages/apexo`: coverage 369/369, auth 369/369, effect 369/369 pass (0 fail, 0 skip).
  - `GITHUB_ACTIONS=false bun turbo test --filter='!apexo' --concurrency=2` from repo root: `@apexo/workflow-script` 5/5 pass; `bun test test` in `plugins/computer-use` (4/4) and `plugins/network-assessment` (13/13) pass.
  - `GITHUB_ACTIONS=false bun turbo test --concurrency=2` from repo root: `packages/apexo` batches 1–18/19 passed; batch 19/19 had one 30s timeout in `test/server/httpapi-cors.test.ts` (`allows browser preflight requests without credentials`) under concurrent load, which then passed in both `APEXO_TEST_SHARD=19/19 bun run test` (28 files, 51.81s) and standalone `bun test --timeout 30000 test/server/httpapi-cors.test.ts` (3/3 pass, 5.17s).
