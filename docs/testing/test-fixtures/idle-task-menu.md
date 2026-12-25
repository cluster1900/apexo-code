# BUG-20261225-011 — Task message acceptance waited for a hidden button

**Scope and reproduction.** Build the production App and run `bun script/grok-task-message-ui.mjs browser --completed` from `packages/apexo`. The browser timed out after 25 seconds waiting for `[data-action="session-tasks"]`. It should open the completed task and verify a follow-up message. Empty sessions use the same navigation path.

**Cause and fix.** The compact composer only shows a direct Tasks button when work needs attention. The fixture now opens Tasks through the shared More menu helper on navigation and sets the fixture locale for its English assertions. The running-task check still exercises reopening from the direct button.

**Verification.** After the change, `bun script/grok-task-message-ui.mjs browser --completed` and `bun script/grok-task-message-ui.mjs browser` both passed. Each verified steer, queue and interject delivery. The running case also verified cancellation and navigation to an empty session.
