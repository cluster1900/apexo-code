# BUG-20261203-021 Child stdin errors escaped the TUI status line

## Reproduction

The Linux PR test for the TUI status line reported an uncaught `EPIPE: broken pipe, write`. Its status commands could print a constant or exit with code 7 without reading the JSON supplied on standard input. The CLI and server should preserve the command's output and exit code. Direct callers writing to a closed input should receive a stream failure.

A focused regression starts a real child that closes file descriptor 0, signals readiness on stdout and exits with code 7. After seeing the signal, the parent writes to the child's stdin. Before the fix, this reproduced the Linux error locally.

## Cause and fix

The Node writable sink stopped observing errors between its last write and the stream's finish event. A pipe error delivered in that interval escaped through the event emitter. The process spawner now observes stdin errors for the lifetime of the pipe and forwards them to the active writer. Short-lived commands still report their own exit code.

## Verification

From `packages/apexo`, `bun test test/tool/native-process-observer.test.ts -t 'closes stdin' --rerun-each 12` passed all 12 runs. Each observed both the stream failure and exit code 7. The live TUI status line and Workflow browser plus the status command that reads its input passed in `bun test test/cli/tui-parity-e2e.test.tsx test/cli/grok-parity-a.test.ts` (17 tests). The [dual-provider acceptance run](../desktop-cli/2026-12-03-dual-provider.md) records the repository checks.

The production Electron sidecar handled 49 authenticated status line renders. A `printf` command that ignored its input returned the expected text 24 times. A command that exited with code 7 reported that exit 24 times. A third command read all of stdin with `cat` and then printed the expected completion marker.
