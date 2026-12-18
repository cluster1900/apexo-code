# BUG-20261217-002: V2 Config Env Loading, Config Validation, CLI Logging, Import ID, and Headless Parity Gaps

- **Bug ID:** `BUG-20261217-002`
- **Type:** `runtime`
- **Status:** Fixed and verified
- **Affected Scope:**
  - `packages/core/src/flag/flag.ts`
  - `packages/core/src/config.ts`
  - `packages/core/src/config-store.ts`
  - `packages/core/src/plugin/command.ts`
  - `packages/core/src/session.ts`
  - `packages/core/src/session/runner/publish-llm-event.ts`
  - `packages/protocol/src/groups/config.ts`
  - `packages/server/src/cors.ts`
  - `packages/server/src/middleware/cors.ts`
  - `packages/server/src/routes.ts`
  - `packages/server/src/handlers/config.ts`
  - `packages/apexo/src/server/server.ts`
  - `packages/apexo/src/cli/effect-cmd.ts`
  - `packages/apexo/src/cli/file-attachment.ts`
  - `packages/apexo/src/cli/native-headless.ts`
  - `packages/apexo/src/cli/native-headless-output.ts`
  - `packages/apexo/src/cli/native-local.ts`
  - `packages/apexo/src/cli/cmd/run.ts`

## Observed Behavior

After removing the legacy V1 runtime, routes, and SDK endpoints, full test execution uncovered several V2 parity gaps that had previously been masked by the V1 compatibility path:

1. `APEXO_CONFIG_CONTENT`, `APEXO_CONFIG`, and `APEXO_DISABLE_PROJECT_CONFIG` were defined on `Flag` but not consumed by V2 `Config.Service` or `ConfigStore.Service`, causing inline provider configuration (used by `createApexoServer` and CLI subprocess harnesses) to be ignored (`Model unavailable: test/test-model`).
2. `ConfigStore.update` and `ConfigStore.updateGlobal` wrote patches without schema validation and could not reject malformed `media` configuration with HTTP `400`.
3. `buildCliGlobalLayer()` in `packages/apexo/src/cli/effect-cmd.ts` omitted `Observability.layer`, allowing Effect's default `INFO` logger to write to CLI `stdout` and break JSON output for commands such as `debug config`, `doctor --json`, `sandbox exec --json`, and `models`.
4. `@apexo/server` CORS middleware did not enforce loopback `Host`-header DNS-rebinding rejection (`403 Forbidden: Invalid Host header`) or `Cache-Control: no-store` on sensitive config/provider routes.
5. V2 `CommandPlugin` (`packages/core/src/plugin/command.ts`) omitted the Grok Build built-in slash commands (`imagine`, `imagine-video`, `memory`, `remember`, `flush`, `dream`).
6. `SessionV2.importArchive` generated a fresh random session ID instead of preserving a valid `info.id` from exported archives.
7. `packages/core/src/session/runner/publish-llm-event.ts` emitted leading `<think>...</think>` blocks inside visible text instead of routing them to `SessionEvent.Reasoning.*`, and `nativeHeadlessOutput` suppressed `reasoning` parts in `--format json` when `--thinking` was false.
8. `runNativeHeadless` failed on `--attach` without `--dir` (failing to fall back to `catalog.location.directory`), silently ignored `--dir` mismatch on `--fork`, `readRunAttachment` checked `!stat.isFile()` before `stat.isDirectory()`, and `nativeLocalDirectory(undefined)` resolved stale `process.env.PWD` instead of `process.cwd()`.

## Expected Behavior

All pure-V2 server, core, and CLI code paths honor `APEXO_CONFIG_CONTENT` / `APEXO_CONFIG` / `APEXO_DISABLE_PROJECT_CONFIG` (while still discovering `$HOME/.apexo`), reject invalid config updates with HTTP `400` without touching disk or echoing secrets, route CLI Effect logs via `Observability.layer`, block non-loopback `Host` headers on loopback listeners with `403`, register Grok Build built-in commands, preserve imported archive session IDs, route leading `<think>...</think>` to reasoning events, and enforce `--attach` location fallback, `--fork` directory mismatch checks, and directory attachment errors.

## Reproduction

Run `GITHUB_ACTIONS=false bun turbo test --concurrency=2` on branch `remove-v1` at commit `64786a49`.

## Root Cause

Each capability lived only in the deleted V1 server/CLI/config runtime and had not been wired into the V2 `@apexo/core`, `@apexo/server`, and native CLI modules.

## Fix

1. Made `Flag.APEXO_CONFIG` and `Flag.APEXO_CONFIG_CONTENT` getters, wired `APEXO_DISABLE_PROJECT_CONFIG`, `APEXO_CONFIG`, `APEXO_CONFIG_CONTENT`, and always-scanned `$HOME/.apexo` directories into `packages/core/src/config.ts` and `packages/core/src/config-store.ts`.
2. Added pre-write `Config.Info` / `ConfigV1.Info` validation (without expanding `{env:...}`) in `ConfigStore` and mapped invalid patches to `InvalidRequestError` (`400`) on `config.update` and `config.updateGlobal`, regenerating `@apexo/client` and `@apexo/sdk`.
3. Provided `Observability.layer` at the tail of `buildCliGlobalLayer()` in `packages/apexo/src/cli/effect-cmd.ts`.
4. Added loopback `Host`-header validation (`403`) and `Cache-Control: no-store` on config/provider routes in `packages/server/src/cors.ts`, `packages/server/src/middleware/cors.ts`, `packages/server/src/routes.ts`, and `packages/apexo/src/server/server.ts`.
5. Registered Grok Build built-in commands (`imagine`, `imagine-video`, `memory`, `remember`, `flush`, `dream`) in `packages/core/src/plugin/command.ts`.
6. Preserved valid `info.id` in `SessionV2.importArchive` (`packages/core/src/session.ts`).
7. Added incremental leading `<think>...</think>` routing to `SessionEvent.Reasoning.*` in `packages/core/src/session/runner/publish-llm-event.ts` and emitted `reasoning` in `--format json` in `packages/apexo/src/cli/native-headless-output.ts`.
8. Added directory check in `packages/apexo/src/cli/file-attachment.ts`, `catalog.location.directory` fallback on `--attach` and explicit `--dir` mismatch check on `--fork` in `packages/apexo/src/cli/native-headless.ts`, and fixed `nativeLocalDirectory(undefined)` in `packages/apexo/src/cli/native-local.ts` to use `process.cwd()` instead of stale `process.env.PWD`.

## Verification

All 7 CI verification gates executed sequentially and passed on branch `remove-v1`:

1. `(cd packages/client && bun run check:generated)` — exit 0
2. `(cd packages/sdk/js && bun run check:generated)` — exit 0
3. `bun turbo typecheck --concurrency=2` — exit 0 (21/21 packages, 0 errors)
4. `GITHUB_ACTIONS=false bun turbo test --concurrency=2` — exit 0 (7/7 packages, 12/12 `apexo` test batches)
5. `(cd packages/app && bun run test:unit)` — exit 0 (139/139 passed across 31 files)
6. `(cd packages/apexo && bun run test:httpapi)` — exit 0 (`coverage`, `auth`, `effect`: `pass=224 fail=0 skip=0 missing=0 extra=0`, 204 V2 routes)
7. `(cd packages/apexo && bun script/build-node.ts) && node packages/apexo/bin/apexo --version` — exit 0 (`packages/apexo/dist/node/node.js` built cleanly)

## BUG-20261217-006 Config edits exposed credentials and replaced malformed files

**Scope.** Global and location configuration GET/PATCH, CLI MCP edits and the config file writer.

**Observed and expected behavior.** The V2 response included literal provider API keys and MCP OAuth client secrets. A username change replaced an unreadable JSON document. Reads and update responses should mask secrets, round trips should preserve real credentials, and failed edits should leave the file unchanged.

**Reproduction.** Store synthetic secrets in `providers.demo.api.settings.apiKey`, a model override, request headers, MCP environment and `mcp.servers.demo.oauth.client_secret`. Inspect the PATCH and GET results, submit the masked config again, and inspect the file. Repeat a username patch with truncated JSON and with an array as the JSONC root.

**Cause and fix.** Masking only visited compatibility fields. Invalid documents were treated as empty objects. ConfigStore now traverses both provider and MCP shapes, retains environment/file references, and preserves stored values when masked fields are sent back. It rejects parse errors and non-object roots and validates the rendered JSONC before writing.

**Verification.** From `packages/apexo`, `bun test ./test/server/httpapi-v2-cleanup.test.ts` passed. Response bodies contained no synthetic credentials, the saved secrets survived a read/write cycle and malformed files remained byte-identical after HTTP 400.

## BUG-20261217-007 MCP settings crossed configuration scopes and dialects

**Scope.** CLI MCP editing, the V2 MCP add route, global settings and the Desktop MCP manager.

**Observed and expected behavior.** Adding a server to a native file could fail with HTTP 503. Adding through Settings wrote both the project and global files. Deleting an item removed it from the display, then it returned after a reload. An edit should persist once at the selected scope, preserve unrelated servers and retain the destination dialect.

**Reproduction.** With an existing disabled server under `mcp.servers`, submit a flat server edit with a numeric timeout and OAuth client secret. Add, rename and delete a server through Settings, then inspect both the global and project documents after reloading the browser.

**Cause and fix.** The writes mixed flat and native keys, and omitted names survived deep merges. The manager updated local state before either write succeeded. It now waits for the global update, uses explicit null entries for removal, and refreshes the runtime after success. The CLI and API share a JSONC editor which translates compatibility edits on native files and preserves the disabled flag, timeouts, OAuth settings and comments.

**Verification.** From `packages/apexo`, `bun test ./test/server/httpapi-v2-cleanup.test.ts ./test/cli/mcp-add.test.ts` covered both dialects and native disabled startup. The focused four-file run passed 11 tests. A production App browser run against an isolated CLI server confirmed global add, rename and deletion, retained a sibling after reload, and created no project configuration file.
