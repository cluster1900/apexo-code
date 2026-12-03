# BUG-20261202-013 — Inherited Git overrides changed local permission review tests

- Scope covers native permission review unit and HTTP integration tests launched from the desktop shell.
- The full unit gate reported `Custom shell or Git environment needs manual approval`. Tests waiting for an automatic review timed out. The fixtures expect the CI Git environment so they can exercise automatic review and the intended fallback reasons.
- Reproduce by running `bun test test/v2/permission-review.test.ts --test-name-pattern 'unknown input never becomes verified human authorization'` from `packages/apexo` with the desktop shell's Git overrides inherited.
- The shell injects `GIT_CONFIG_COUNT` and numbered `GIT_CONFIG_KEY_*` and `GIT_CONFIG_VALUE_*` entries. Core's scope reader treats these as execution-changing environment and correctly uses manual approval.
- The verification shell removed those three sets of variables for its test processes. The repository's Git identity remained available through Git configuration.
- Focused verification passed 43 permission tests across `test/v2/permission-review.test.ts`, `test/v2/permission-review-scope.test.ts`, `test/e2e/v2-permission-review.e2e.test.ts` and `test/e2e/v2-permission-review-client.e2e.test.ts` with `GITHUB_ACTIONS=false bun test` from `packages/apexo`.

During the MiniMax acceptance run, the inherited overrides reproduced the manual fallback in the repository wrapper test and caused permission review failures in Apexo batches 15 and 16. Running `GITHUB_ACTIONS=false bun turbo test --concurrency=2` with those overrides removed from the test process passed both batches, covering all 58 files across them.

The December 3 model catalog run reproduced the same manual approval error in batches 15 and 16 when the desktop shell injected the Git config overrides. The three independent observations are the original full gate recorded in `682802ce`, the MiniMax acceptance gate recorded in `f14bbf83`, and the model catalog gate. The test launch constraint is [RULE-20261203-001](../../rules/permission-review-test-environment.md).

The two affected batches passed in a subprocess with the inherited Git config variables cleared. Verification used `GITHUB_ACTIONS=false APEXO_TEST_SHARD=3/6 bun turbo test --filter=apexo --concurrency=2` from the repository root and `GITHUB_ACTIONS=false APEXO_TEST_SHARD=4/6 bun run test` from `packages/apexo`.
