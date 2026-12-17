# BUG-20261217-009 Desktop actions referenced removed SDK methods

**Scope.** App goal reports, new-session worktree creation, archive and undo, server health retries, and the production browser fixture.

**Observed and expected behavior.** After removing the V1 SDK, `bun typecheck` in `packages/app` reported missing `goal`, `worktree`, `session` and `global` properties. These actions should call the current API and report failed requests. The production benchmark failed during setup on the old plugin route.

**Reproduction.** Typecheck the App with the V2-only SDK. Build the production App, then run `bun script/grok-plugins-ui.mjs cli --benchmark --benchmark-only` from `packages/apexo`.

**Cause and fix.** Several call sites still used deleted SDK namespaces and payloads. Worktree creation now passes a location. Archive and undo use the V2 archived field and handle failed updates. Goal reports use the V2 API type. The health probe retries supported transport failures on the current endpoint. The browser fixture uses the V2 plugin and session routes and unwraps the created session.

**Verification.** Root `bun turbo typecheck --concurrency=2` passed 21 tasks. From `packages/app`, `bun run test:unit` passed 139 tests and `bun run build` succeeded. The browser benchmark measured reload to the first frame with a visible composer. It excluded two warmups and reported the maximum of the remaining eight samples as p95.

| Production build | Ten samples in milliseconds | Median | Reported p95 |
| --- | --- | --- | --- |
| Before session UI edits | 211, 175, 166, 176, 176, 155, 162, 158, 167, 158 | 164 ms | 176 ms |
| After session UI edits | 175, 163, 160, 186, 163, 162, 173, 176, 169, 192 | 171 ms | 192 ms |

The median was 7 ms higher in this pair. A single pair does not establish a performance trend.
