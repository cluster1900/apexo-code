# BUG-20261215-001 Desktop shell PATH clobbering and short MCP startup timeouts break `browser-use`, `chrome-devtools`, and other package-runner plugins

## Affected scope

- `packages/desktop/src/main/shell-env.ts`, `packages/desktop/src/main/server.ts`
- `packages/core/src/mcp-stdio.ts`, `packages/core/src/mcp.ts`, `packages/apexo/src/mcp/index.ts`
- `packages/core/src/plugin-bundle.ts`, `packages/core/src/plugin-store.ts`, `packages/core/src/hook-dispatch.ts`

## Observed and expected behavior

- **Observed**: Launching packaged Apexo Desktop on macOS from Finder/Dock showed `Loaded shell environment with -il`, yet the running sidecar process still had `PATH=/usr/bin:/bin:/usr/sbin:/sbin`. Both `browser-use` (`uvx --python 3.12 browser-use@latest --cli-mcp`) and `chrome-devtools` (`npx --prefix ... chrome-devtools-mcp@1.16.0`) immediately logged `server unavailable status=failed` without logging the underlying error. The agent saw neither `browser-use` MCP tools nor `uv` in shell `PATH`, concluded `browser-use` was not installed, never triggered Chrome's remote debugging prompt, and fell back to AppleScript / `computer-use`. Even with a valid `PATH`, cold-starting `uvx browser-use@latest --cli-mcp` took >45s downloading Python wheels, exceeding the 5s (v1) and 10s (v2) local MCP startup timeouts. In addition, plugins shipping `mcp.json` (without leading dot) or `${PLUGIN_DATA}` were not handled by `PluginStore.inspect` / `PluginBundle.read` / `HookDispatch.run`.
- **Expected**: Desktop merges the user's login/interactive shell `PATH` ahead of macOS LaunchServices's bare `/usr/bin:/bin:/usr/sbin:/sbin` (while preserving explicit custom non-system `PATH` entries and non-`PATH` env overrides). Local stdio MCP servers receive adequate startup timeouts (30s default, 120s for package runners such as `uvx`/`npx`/`bunx`/`pnpx`/`pipx`), pass the timeout into the MCP SDK `client.connect` options, set non-interactive `npx` defaults (`npm_config_yes=true`, `npm_config_update_notifier=false`), log the actual connection failure error, and support `mcp.json` fallback + `${PLUGIN_DATA}` expansion.

## Reproduction

1. Install and enable the `browser-use` and `chrome-devtools` plugins in Apexo Desktop on macOS.
2. Launch `/Applications/Apexo.app` from Finder/Spotlight/Dock (so LaunchServices sets initial `PATH=/usr/bin:/bin:/usr/sbin:/sbin`).
3. Inspect the sidecar's `PATH` and `apexo.log`: both `browser-use:browser-use` and `chrome-devtools-mcp:chrome-devtools` fail immediately (`ENOENT` for `uvx` and `npx`).
4. Even with `/opt/homebrew/bin` in `PATH`, cold-start `uvx --python 3.12 browser-use@latest --cli-mcp` exceeds 5s / 10s while downloading wheels.

## Root cause

1. `preferAppEnv` in `packages/desktop/src/main/server.ts` merged `{ ...shellEnv, ...explicitEnv }`, causing macOS LaunchServices's stub `explicitEnv.PATH` (`/usr/bin:/bin:/usr/sbin:/sbin`) to overwrite `shellEnv.PATH`. `loadShellEnv` also abandoned the login-shell (`-l`) probe whenever `-il` timed out.
2. `packages/apexo/src/mcp/index.ts` used a 5s `DEFAULT_TIMEOUT` for local stdio MCP servers, did not forward `{ timeout }` to `client.connect(t, { timeout })` (capped at the SDK's 60s default), and omitted `status.error` from the `server unavailable` warning log. `packages/core/src/mcp.ts` defaulted local MCP startup to 10s and did not log the underlying connection error.
3. `packages/core/src/mcp-stdio.ts` did not supply `npm_config_yes=true` / `npm_config_update_notifier=false` defaults for `npx` stdio servers.
4. `packages/core/src/plugin-bundle.ts` and `packages/core/src/hook-dispatch.ts` expanded `${GROK_PLUGIN_DATA}` and `${CLAUDE_PLUGIN_DATA}` but omitted `${PLUGIN_DATA}`, and `plugin-bundle.ts` / `plugin-store.ts` checked only `.mcp.json` without falling back to `mcp.json`.

## Fix

1. Added `mergePath` and updated `mergeShellEnv` in `packages/desktop/src/main/shell-env.ts` (and wired `preferAppEnv` in `packages/desktop/src/main/server.ts` to use it) so explicit non-system `PATH` entries stay first, followed by user `shellEnv.PATH`, then bare POSIX system paths and existing standard macOS/Linux tool directories (`/opt/homebrew/bin`, `~/.local/bin`, etc.), while explicit non-`PATH` env overrides still take precedence. Made `loadShellEnv` fall back to `-l` when `-il` times out.
2. Added `McpStdio.defaultStartupTimeout` (30s for local binaries, 120s for package runners `uvx`/`npx`/`bunx`/`pnpx`/`pipx`/`uv tool run`/`npm exec`/`pnpm dlx`/`yarn dlx`/`bun x`) and `McpStdio.defaultEnvironment` (`npm_config_yes=true`, `npm_config_update_notifier=false` for `npx`/`npm`) in `packages/core/src/mcp-stdio.ts`.
3. Updated `packages/apexo/src/mcp/index.ts` and `packages/core/src/mcp.ts` to use `McpStdio.defaultStartupTimeout`, pass `{ timeout }` to `client.connect`, and log the underlying failure message on connect failure.
4. Added `${PLUGIN_DATA}` expansion to `packages/core/src/plugin-bundle.ts` and `packages/core/src/hook-dispatch.ts`, and added `mcp.json` fallback beside `.mcp.json` in `packages/core/src/plugin-bundle.ts` and `packages/core/src/plugin-store.ts`.

## Verification

- `cd packages/desktop && bun test` (`shell-env.test.ts`, `updater.test.ts`, `runtime-profile.test.ts`)
- `cd packages/apexo && bun test test/plugin/store.test.ts test/mcp/lifecycle.test.ts test/v2/mcp-native.test.ts`
- `bun turbo typecheck --concurrency=2`
- `cd packages/desktop && bunx electron-vite build`

## Release verification for v1.3.5

The Windows merge path previously skipped the PATH merge when a shell
environment was supplied. Reproduce with shell `PATH` and caller `Path`
containing overlapping tool directories. The result must keep the caller's
spelling and priority, include the remaining shell directories, and contain
one case-insensitive path key. The desktop tests cover that case. Normal
Windows startup still uses the inherited environment without a shell probe.

- In `packages/apexo`, `bun test test/plugin/ test/mcp/ test/v2/mcp-native.test.ts test/v2/plugin-data-native.test.ts`
  passed 321 tests, including a hook that attempts to override all three
  plugin data aliases.
- Starting with the macOS system PATH, the real shell probe, plugin bundle
  reader, and stdio transport connected to the installed Browser Use and Chrome
  DevTools packages. Browser Use needed 64.6 seconds and returned four tools.
  Chrome DevTools returned 37 tools. In a separate run, `browser_exec` drove
  an isolated headless Chrome profile, clicked a button on a loopback page,
  and returned the random value written by the click handler.
