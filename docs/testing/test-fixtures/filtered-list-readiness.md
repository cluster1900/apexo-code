# BUG-20261225-002 — Filtered list assertion ran before the first load

**Scope.** App tests for the shared filtered list. Fixed after one observed test failure.

**Observed and expected.** The first assertion saw an empty list. The resolved groups should flatten to `beta`, `bravo`, `alpha` before checking keyboard selection.

**Reproduction.** In `packages/app/src/hooks/filtered-list.test.ts`, await an immediate `list.refetch()` after creating the list and then inspect `list.flat()`. Run `bun run test:unit` in `packages/app`.

**Cause and fix.** Solid can coalesce a refetch while the initial resource request is scheduled. Awaiting that call did not ensure the first result was available. The fixture now observes the resource state, resolves on readiness and propagates any load error. It disposes the Solid root after the assertions.

**Verification.** `bun run test:unit` passed all 140 app tests in the working tree and in a fresh install.
