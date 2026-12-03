# BUG-20261202-009: Unconditional background `@apexo/plugin` Arborist installs froze the Bun event loop across CI shards and `httpapi` runs

- Status: Fixed; local typecheck (21/21), generated checks, targeted tests (224/224), zero-npm-hit batch and `httpapi` traces, and full PR #211 GitHub Actions CI (`test` run `46813440757`, 15/15 jobs; `typecheck` run `46813440880`; 18/18 PR checks) pass.
- Scope: `packages/apexo/src/config/config.ts`, `packages/apexo/test/config/config.test.ts`, `packages/apexo/test/preload.ts`, `packages/apexo/test/server/httpapi-exercise/environment.ts`.

## Observed and expected behavior

Every `apexo tests` shard (`1/6`–`6/6`) and every `httpapi (effect 1/4`–`4/4)` shard failed on GitHub Actions Linux runners — including unmodified `main` (`4e9056ca`, run `46807818352`, 0/10 shards passed) and after testing `ubuntu-24.04` (run `46809337481`, 3/10 shards passed, which additionally broke `bwrap` sandboxing due to AppArmor userns restrictions).

Unrelated, pure-local tests timed out with elapsed durations far past their 30s/55s/60s deadlines (for example `processor-effect.test.ts` at `84.5s`–`176.9s`, `memory-catalog.test.ts` at `74.2s`, `httpapi-workspace-owner.test.ts` at `>55s`, and random `httpapi (effect)` scenarios hitting `scenarioTimeout=30s`), while `httpapi (auth)` and `httpapi (coverage)` passed consistently because they never loaded an instance config.

Expected behavior: loading config directories without local JS/TS plugins, custom tools, or `package.json` should not trigger live npm registry installs, and test/exerciser runs should not perform live `registry.npmjs.org` or `models.dev` network fetches.

## Reproduction

1. Run a cold-cache `@npmcli/arborist` `reify({ add: ["@apexo/plugin@npm:@opencode-ai/plugin"] })` (or pinned `@1.19.6`) in `packages/core` with a 50ms `setInterval` lag probe:
   - Unpinned: `totalMs: 52096`, `maxLagMs: 42432` (42.4s synchronous main-thread event-loop block on Apple Silicon).
   - Pinned (`@1.19.6`): `totalMs: 52127`, `maxLagMs: 43382` (43.4s synchronous block; `loadActual: 4ms`, `buildIdealTree: 4809ms`, `reify: 51929ms`).
2. Point `npm_config_registry` at a local HTTP request counter and run CI `batch 9/18` (`processor-effect.test.ts` batch) and `bun run script/httpapi-exercise.ts --mode effect --shard 1/4 --fail-on-missing --fail-on-skip` before the fix:
   - `batch 9/18` fired **16** live requests to `/@opencode-ai%2fplugin`.
   - `httpapi (effect 1/4)` fired **8** live requests to `/@opencode-ai%2fplugin`.

## Root cause

1. `Config.loadInstanceState` (`packages/apexo/src/config/config.ts`) unconditionally forked a detached background `npmSvc.install(dir, { add: [{ name: "@apexo/plugin", version: ... }] })` (`Effect.forkDetach`) for every discovered config directory (`Global.Path.config`, project `.apexo`/`.opencode`, home `.apexo`/`.opencode`, `APEXO_CONFIG_DIR`) regardless of whether the directory contained local plugins, custom tools, or a `package.json`.
2. `@opencode-ai/plugin` on npm now has 11,970 published versions (12.5 MB abbreviated corgi / 27.7 MB full packument) and pulls `effect@4.0.0-beta.83`, `zod@4.1.8`, `@opencode-ai/sdk`, and `@ai-sdk/provider`. In-process `@npmcli/arborist` `reify` blocks the Bun main-thread event loop synchronously for 42s+ on Apple Silicon and 55s–176s on 2–4 core GitHub Actions Linux x64 runners, preventing test timers from firing until the stall ends.
3. Although `packages/apexo/test/preload.ts` previously pre-marked `Global.Path.config` ready (commit `1f284c89`), dozens of tests create `.apexo/` directories for non-plugin features (`skills/`, `sandbox.toml`, `workflows/`, `themes/`), and `packages/apexo/test/server/httpapi-exercise/environment.ts` (also used by `httpapi-workspace-owner.fixture.ts`) does not load `preload.ts`.
4. Additionally, neither `packages/apexo/test/preload.ts` nor `packages/apexo/test/server/httpapi-exercise/environment.ts` disabled `ModelsDev`'s background `models.dev/api.json` refresh (`APEXO_DISABLE_MODELS_FETCH`), and `httpapi-exercise/environment.ts` did not point `APEXO_MODELS_PATH` at the local fixture.

## Fix

1. `packages/apexo/src/config/config.ts`: only fork background `npmSvc.install(dir, "@apexo/plugin")` when `dir` actually has auto-discovered local plugins (`{plugin,plugins}/*.{ts,js}`), custom tools (`{tool,tools}/*.{js,ts}`), a `package.json`, or a configured `file://` plugin whose path resolves inside `dir`.
2. `packages/apexo/test/preload.ts`: set `APEXO_DISABLE_MODELS_FETCH="true"` alongside `APEXO_MODELS_PATH`.
3. `packages/apexo/test/server/httpapi-exercise/environment.ts`: set `APEXO_MODELS_PATH` (and `Flag.APEXO_MODELS_PATH`) to `test/tool/fixtures/models-api.json` and set `APEXO_DISABLE_MODELS_FETCH="true"` (and `Flag.APEXO_DISABLE_MODELS_FETCH = true`).
4. `packages/apexo/test/config/config.test.ts`: added unit tests verifying non-plugin config directories skip `Npm.install` while directories with auto-discovered plugins, custom tools, `package.json`, or configured `file://` plugins still invoke `Npm.install`.
5. Reverted the temporary `.github/workflows/test.yml` `ubuntu-24.04` pin back to `ubuntu-latest`.

## Verification

- `bun test test/config/config.test.ts test/server/httpapi-workspace-owner.test.ts test/server/httpapi-provider.test.ts test/provider/provider.test.ts test/tool/registry.test.ts` from `packages/apexo`: 224/224 pass (`httpapi-workspace-owner.test.ts` completed in 8.39s).
- `bun test test/config/config.test.ts` + `bun typecheck` from `packages/apexo`: 113/113 pass, `tsgo --noEmit` exits 0.
- `bun turbo typecheck --concurrency=2` from repo root: 21/21 packages pass.
- `bun run check:generated` in `packages/client` and `packages/sdk/js`: both pass with clean diffs.
- Local npm-registry request-counter verification:
  - CI `batch 9/18` (30 files): `262 pass, 1 skip, 0 fail` in 49.96s with `npm hits = {}` (down from 16).
  - CI `batch 1/18` (30 files): `279 pass, 4 skip, 0 fail` in 80.56s with `npm hits = {}`.
  - `bun run script/httpapi-exercise.ts --mode effect --shard 1/4 --fail-on-missing --fail-on-skip`: `91 pass, 0 fail, 0 skip` with `npm hits = {}` (down from 8).
- GitHub Actions PR #211 (`f1cb0f65`):
  - `test` run `46813440757`: 15/15 jobs green (`apexo tests 1/6`–`6/6`, `httpapi effect 1/4`–`4/4`, `httpapi auth`, `httpapi coverage`, `workflow-script`, `generated`, `unit (linux)`).
  - `typecheck` run `46813440880`: green (`1m56s`).
  - `gh pr checks 211`: 18/18 checks successful.
