# RULE-20261215-001 — Observe child startup before testing cancellation of running work

- **Scope** covers tests that expect a child provider request or a live child process before cancellation, interruption or deletion.
- **MUST** wait for a signal from that child, such as its matched provider request or a validated live PID. If a model issues the cancellation, hold its tool response until that signal arrives. Bound the wait and release held responses during teardown.
- **NEVER** infer that the child started from a running Task receipt, an idle parent, a fixed delay or a request count that the parent can reach alone.
- **Verification** preserves the exact call counts, terminal receipts, cleanup and duplicate-delivery assertions. Tests of early cancellation may intentionally cancel before startup and must allow that outcome.
- **Source** links the three independent episodes in [BUG-20261015-099](../testing/test-fixtures/task-background-provider-classifier.md) covering the Task CLI, Monitor and Task HTTP fixtures.
