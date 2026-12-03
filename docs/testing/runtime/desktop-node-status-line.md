# BUG-20261203-003 Desktop status line fails on the Node sidecar

## Scope and reproduction

Start a production Desktop build with its default sidecar and open Status line settings. The sidecar returned HTTP 503 from `GET /api/status-line/config` even though its health endpoint returned 200. The sidecar should read and save the user status line configuration and render both builtin segments and command output.

## Root cause and fix

Core used `Bun.file` for status line configuration and `Bun.spawn` for custom commands. Desktop's default Electron sidecar runs Node. Status line configuration now uses Node file I/O, and custom commands run through `AppProcess` with bounded stdout and a three-second deadline. Both HTTP hosts provide the process service to the status line handler.

## Verification

`bun test test/cli/grok-parity-a.test.ts` passed from `packages/apexo`, including user configuration persistence, JSONC fallback, reset, and command input and output. Against the rebuilt Electron sidecar, the configuration read and reset succeeded, builtin rendering included the configured model, and the command received the versioned JSON on stdin. A separate command returned the timeout warning after approximately three seconds.
