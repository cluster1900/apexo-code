# Subprocess deadlines during the dependency audit

These were two distinct observations in one local macOS ARM64 run with Bun 1.4.4. Both are **Investigating**. Neither has a confirmed root cause.

## BUG-20261225-004 — Scheduler lock worker did not report readiness

The live-owner test in `packages/apexo/test/tool/scheduler-persistence.test.ts` failed after about five seconds. It expects the worker to acquire a lock and create its readiness file before the test ages the heartbeat. The poll expired before the test reached either lease-recovery assertion. The log does not distinguish slow startup from a worker failure.

## BUG-20261225-005 — Doctor test exceeded its subprocess deadline

The environment and permissions test in `packages/apexo/test/v2/doctor-and-v2-hardening.test.ts` exceeded its 45-second limit. The malformed-config subprocess returned a null exit code where the test expected exit code 1 and a JSON report. The log does not establish why the subprocess failed to finish in time.

## Reproduction and verification

Run `GITHUB_ACTIONS=false bun turbo test --concurrency=2` at the root. In the affected run, a separate checkout ran `bun turbo typecheck --concurrency=2 --force` during the later batches. Batches 10 and 11 exceeded individual test deadlines. The overlap is a possible contributor. Reproduction is intermittent.

With no concurrent build or typecheck, `bun test --timeout 30000 test/tool/scheduler-persistence.test.ts test/v2/doctor-and-v2-hardening.test.ts` in `packages/apexo` passed all 11 tests. The lock case finished in 0.39 seconds and the doctor case in 7.45 seconds. The original assertions and deadlines remain unchanged. No product fix is claimed.

The final sequential verification also passed all 12 batches of `GITHUB_ACTIONS=false bun turbo test --concurrency=2` and all 224 HTTP scenarios in each mode. The cause of the earlier deadline overruns remains unconfirmed.
