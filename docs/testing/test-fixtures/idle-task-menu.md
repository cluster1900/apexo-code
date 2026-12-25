# BUG-20261225-011 — Task message acceptance waited for a hidden button

**Scope and reproduction.** Build the production App and run `bun script/grok-task-message-ui.mjs browser --completed` from `packages/apexo`. The browser timed out after 25 seconds waiting for `[data-action="session-tasks"]`. It should open the completed task and verify a follow-up message. Empty sessions use the same navigation path.

**Cause and fix.** The compact composer only shows a direct Tasks button when work needs attention. The fixture now opens Tasks through the shared More menu helper on navigation and sets the fixture locale for its English assertions. The running-task check still exercises reopening from the direct button.

**Verification.** After the change, `bun script/grok-task-message-ui.mjs browser --completed` and `bun script/grok-task-message-ui.mjs browser` both passed. Each verified steer, queue and interject delivery. The running case also verified cancellation and navigation to an empty session.

## Polling benchmark with the compact composer

The browser benchmark also waited for the direct Tasks button on a newly created empty session. It now opens the idle manager through More and still uses the direct button after switching to a session with running work. With both changes present, `bun script/grok-task-polling-counts.mjs browser --verify` in `packages/apexo` recorded 0, 12 and 0 list requests in consecutive eight-second windows with the idle manager closed, open and closed again. It observed 12 requests after switching to an active session and zero while hidden. `bun script/grok-native-task-ui.mjs browser` passed eight checks and `bun script/grok-native-scheduler-ui.mjs browser --restoration` passed four.
