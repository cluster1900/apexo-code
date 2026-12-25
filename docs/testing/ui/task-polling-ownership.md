# Session task polling ownership and idle cadence

- **Bug ID:** BUG-20261220-task-polling-ownership.
- **Scope:** Desktop/Web Session task manager, fullscreen terminal task status and manager, and Mini terminal task status and manager.
- **Observed:** Each client fetched the task, process, and schedule lists every two seconds in an idle Session. The fullscreen terminal registered a second independent list poller when `/tasks` opened, so both the status and manager requested the same three resources. Mini and App already had one list owner, but retained the two-second idle cadence.
- **Expected:** A Session has one list refresh owner per client. Closed idle Sessions use a low-frequency refresh; active work and open task managers remain responsive. Explicit actions, foreground return, execution state transitions, and Session changes request current state promptly. Interrupted/failed rows and paused schedule rows remain accessible.
- **Root cause:** Fixed two-second timers were installed without regard to visible activity. The fullscreen dialog also owned a separate list controller with its own timer and lifetime.
- **Fix:** Use a client-side, single-flight refresh scheduler with a 15-second idle interval and a two-second active/open interval. Mutations invalidate the outstanding result and request at most one trailing refresh. The fullscreen status and manager share a Session-owned controller; dialog actions and detail selection retain dialog lifetime. Mini retains its one list owner, refreshes on new Session admission, and cancels obsolete list work. Browser visibility and terminal focus suspend periodic refresh; returning to the foreground requests current state. List query results and row availability remain unchanged.

## Actual request measurements

The acceptance script counts only `GET /api/session/{sessionID}/task`, `/process`, and `/schedule` recorded by the real native fixture server. Each phase is eight seconds after initial list hydration. The baseline was run on `441d05b2525a520ef98d739b9221de37f6bcec36`. Browser used a production App build and Chromium; fullscreen and Mini used the actual `apexo attach` entry point in a PTY.

| Client | Idle, manager closed | Idle, manager open | Idle, manager closed again |
| --- | ---: | ---: | ---: |
| Web before | 11 | 12 | 10 |
| Web after | 0 | 12 | 0 |
| Fullscreen before | 12 | 21 | 12 |
| Fullscreen after | 0 | 12 | 0 |
| Mini before | 9 | 12 | 12 |
| Mini after | 0 | 9–12 | 0 |

These are measured request counts in fixed windows. The 15-second closed-idle interval means an idle client still refreshes periodically. Both Web and fullscreen active work after switching to the fixture Session produced 12 list GETs in eight seconds; their previous Sessions produced none. Mini `/new` also fetched the new Session immediately and issued no further list requests for the previous Session in the following eight seconds. A repeat Mini open-manager run measured nine requests, consistent with sampling the same two-second cadence at a different phase. Browser visibility-event simulation on the real document stopped active periodic requests, and PTY focus-out stopped idle periodic requests in the sample. Returning visibility/focus triggered a new request promptly. Terminal focus reporting was exercised by sending the standard terminal escape sequences. Web measurements also apply to the shared App controller used by Desktop; packaged Desktop and OS-window focus were not independently benchmarked here.

Reproduction, using Bun 1.4.4 and installed workspace dependencies:

```sh
cd packages/app
bun run build
cd ../apexo
bun script/grok-task-polling-counts.mjs browser --verify
bun script/grok-task-polling-counts.mjs fullscreen --verify
bun script/grok-task-polling-counts.mjs mini --verify
```

To reproduce the original baseline, copy the measurement script from `6facccfe` into a clean checkout of `441d05b2`, build App, and omit `--verify`. That revision uses the original always-visible Tasks button. The current script opens idle tasks through More and uses the direct button for an active session.

## Regression verification

- `packages/app`: `bun run test:unit` passed 142 tests, including three direct polling regressions for cadence, in-flight coalescing, one trailing refresh, suspension, and disposal.
- `packages/apexo`: `bun script/grok-native-task-ui.mjs browser` passed six checks, including conflict feedback, cancellation, interrupted task guidance, output, reopen, and a Session switch.
- `packages/apexo`: `bun script/grok-native-task-tui.mjs --fullscreen --narrow` and `bun script/grok-native-task-tui.mjs --narrow` each passed three checks for passive list, conflict feedback, cancellation, interrupted tasks, and long output.
- `packages/apexo`: `bun script/grok-native-scheduler-ui.mjs browser --restoration` passed four checks, including future-only restoration and persistent manual pause. `bun script/grok-native-scheduler-tui.mjs --fullscreen` and `bun script/grok-native-scheduler-tui.mjs` each passed five checks, including pause/resume, deletion, restoration, and permission-controlled loop admission.
- The repository gates passed: `bun turbo typecheck --concurrency=2` (21 tasks), `GITHUB_ACTIONS=false bun turbo test --concurrency=2` (7 tasks, all 12 Apexo test batches), both `bun run check:generated` checks, and `bun run test:httpapi` (224 cases passed in each of three modes). The initial Client generation command exited without a diagnostic under the inherited environment; the clean-environment rerun passed with no generated diff.
- The existing acceptance drivers now explicitly initialize English for their English assertions and check the actual fullscreen stop shortcut. This removes dependence on the host language and the obsolete `Stop task` label.
