# BUG-20261225-006 — Child placement HTTP fixture could reach a different listener

**Scope.** Session creation in `packages/apexo/test/e2e/v2-child-placement.e2e.test.ts`, observed once on macOS ARM64 with Bun 1.4.4.

**Observed and expected.** The Workflow reconstruction case received HTTP 200 for the initial `POST /api/session`, but the body began with `<` and JSON decoding failed. The fixture expects a JSON Session ID before exercising worktree restoration. The original test passed in five separate follow-up processes, so a passing rerun alone was inconclusive.

**Diagnosis.** The default Node test layer binds a wildcard address on an ephemeral port. Effect normalizes the wildcard to IPv4 loopback when constructing its test client. After the failure, `lsof` showed another long-running process listening on the exact IPv4 loopback port from the failed request. The original test did not capture the responding socket, so the identity of that responder remains unverified.

**Reproduction.** In Bun on macOS, create two `node:http` servers with distinct response bodies. Bind the first to `127.0.0.1` on port zero. Bind the second to the assigned port without specifying a host. Both binds succeeded, with the second listening on `::`. A request to the IPv4 loopback URL returned the first server's body. Trying another explicit IPv4 loopback bind on the same port failed with `EADDRINUSE`. This reproduces the address ambiguity independently of any third-party service.

**Fix.** The shared API fixture in `packages/apexo/test/lib/api-server.ts` now requests an ephemeral port on `127.0.0.1` explicitly. The test client uses the same address, with keepalive still disabled. The routes, assertions and production server are unchanged.

**Verification.** In `packages/apexo`, `bun test --timeout 30000 test/e2e/v2-child-placement.e2e.test.ts` passed all five cases and 94 assertions after the change. At the root, `bun turbo typecheck --concurrency=2` passed all 21 tasks.

## BUG-20261225-008 — Unexpected session response in the media redirect test

**Observed and expected.** During `GITHUB_ACTIONS=false bun turbo test --concurrency=2` on macOS, the API redirect case in `v2-media.e2e.test.ts` received an Origin or Referer rejection instead of a Session ID. This occurred before the media request. The expected path rejects the redirect, sends no request to its target and saves no output.

**Cause and change.** The response text does not occur in the application sources. The log omitted the peer address, so the responder and the cause remain unknown. The media fixture had the wildcard binding described above. All 37 V2 end-to-end suites now share the explicit loopback layer. This removes the address ambiguity without changing redirect handling, origin checks, test deadlines or assertions.

**Verification.** In `packages/apexo`, `bun test --timeout 30000 test/e2e/v2-media.e2e.test.ts test/e2e/v2-child-placement.e2e.test.ts` passed all 19 cases and 198 assertions. `bun typecheck` passed.
