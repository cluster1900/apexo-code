# Background Task provider fixture classified only the latest wire user message

- **Bug ID:** BUG-20261015-099
- **Scope:** Native background Task CLI and HTTP provider fixtures and native Monitor cancellation acceptance.
- **Status:** Task and Monitor corrections verified. The HTTP regression passed local repetition and focused tests.
- **Independent occurrences:** The provider-classification mistake has two independent authoring episodes. Cancellation before readiness has three independent episodes across the Task CLI, Monitor and Task HTTP fixtures. See [RULE-20261215-001](../../rules/cancellation-readiness.md).

## Observation and cause

The real CLI fixture reached child completion but timed out waiting for its expected completion answer. Retained local provider input showed a SystemContext reconciliation update as the latest wire-level user message. The fixture classified scenarios only from the original parent marker in that latest message, so it failed to recognize the completion request. Wire context representation is not evidence that a new durable user prompt was admitted.

## Correction

Select the exact original scenario marker from the retained request history when the latest message is a context update, and recognize completion data before the initial-parent branch. Keep assertions that the durable parent transcript still has only its original user message and the provider receives bounded Task completion data.

The same acceptance authoring episode also assumed that cancellation always follows a child provider request. Early cancellation can legitimately settle before that request starts. The joined-running-child scenario now waits for the fixture's actual child-request readiness signal before cancelling; it does not require extra product work or a timing sleep.

## Verification

From `packages/apexo`, pinned Bun 1.3.14, `bun script/grok-native-task-background.mjs cli` passed 8 checks with 32 provider calls. It covers idle/active completion, model wait, cancellation, parent Stop, deletion, failed-child completion and real process restart without replay. The backend and fixture processes were reaped. Packaged Desktop verification is a separate integration step.

## Independent Monitor cancellation episode

The shared `bun script/grok-native-monitor.mjs desktop` run passed idle, active and wait, then timed out waiting for `cancel.pid`. The retained database and transcript show a running receipt, a successful `process_cancel`, terminal `cancelled` state with suppressed notice and no output, followed by the expected parent continuation. The fixture issued cancellation about 20 ms after its first provider request, before the shell executed its first PID-file instruction. It then incorrectly required that file to appear after cancellation. Receipt creation is not proof that a command's first instruction has executed. No production cancellation defect is established.

The running-process cancellation scenario now holds its second provider response on an explicit fixture gate. The driver reads the command-owned PID file and verifies that PID is alive before releasing `process_cancel`; it still requires terminal cancellation, no event/completion reminder and a dead PID afterward. Cleanup releases the same gate if an assertion fails. No product code, timeout or cancellation expectation was weakened.

Reproduce with `bun script/grok-native-monitor.mjs desktop` from `packages/apexo`; verify the corrected script with both `cli` and `desktop`. The actual file passed formatter and `node --check`. Corrected shared CLI and rebuilt Desktop each passed all ten checks / 57 provider calls and exited zero. All twenty recorded process PIDs were absent after cleanup. The independent six-scenario installed comparison also passed; it does not verify Apexo's implementation.

## Active-delivery fixture phase episode

A new native Task delivery CLI fixture used the shared helper's `finished` flag to decide whether to spawn its initial child. That flag describes tool output after the latest wire user item. Actual retained requests showed a later SystemContext reconciliation item, so the flag became false and the fixture authored another Task after the first child had already received its correction and completed. Two failed diagnosis runs belong to this one authoring episode. The changed parent/child classifier alone did not solve it; the retained request sequence established the repeated authored launch as the cause.

The correction keeps explicit per-scenario parent launch state. Provider classification first excludes actual title/dashboard calls; child delivery checks select exact ordinary user content and require the correction exactly once. The corrected `bun script/grok-native-task-delivery.mjs cli` passed steer, queue and interject with two child provider requests per scenario. Final packaged verification is recorded in the native Task delivery implementation document. This is the second independent provider-phase/classification episode; the separate cancellation-readiness occurrence count above is unchanged.

## Task HTTP cancellation before the child request

On commit `42ae2f2e`, [Linux shard 4/6](https://github.com/cluster1900/apexo-code/actions/runs/49457700766/job/152246754985) reached the completed `PARENT_OBSERVED` reply but counted three provider calls instead of four in `native background Task cancel suppresses duplicate completion`. The launch, cancellation and final answer require three parent requests. The fixture expected one additional child request.

The parent could issue `task_cancel` as soon as it received the running Task ID. The test driver waited for three calls after submitting the prompt, but that wait did not hold back the cancellation tool call. All three calls could be parent requests if the child was cancelled before reaching the provider. The earlier green PR run did not exclude this ordering.

To reproduce, run the cancellation test repeatedly from `packages/apexo` on the affected commit with a fast parent and a slower child startup. The failure depends on scheduling. The corrected provider fixture holds the cancellation response until its child request handler runs. Teardown releases both promises. The deletion case also waits for the child request before deleting the idle parent. The four-call total, terminal state, single user message, and duplicate-notice assertions are unchanged. Production scheduling and cancellation are unchanged.

Verification from `packages/apexo`

- `bun typecheck` passed.
- `bun test --timeout 30000 --rerun-each 10 ./test/e2e/v2-task-background.e2e.test.ts -t 'cancel suppresses duplicate|deleting an idle parent'` passed all 20 runs with 160 assertions. Repeating the same command without `--rerun-each 10` in ten fresh Bun processes also passed 20/20, with separate fixture initialization and teardown.
- `bun test --timeout 30000 ./test/e2e/v2-task-background.e2e.test.ts ./test/e2e/v2-plan-task-completion.e2e.test.ts ./test/v2/task-completion.test.ts ./test/v2/task-background-ownership.test.ts` passed 12 tests with 113 assertions.
- `bun script/grok-native-task-background.mjs cli` passed 8 lifecycle checks with 32 provider requests.
