# BUG-20261220-001 Composer task command disappeared during approval

**Scope.** Shared Desktop and Web session composer, including the legacy layout, the V2 layout, and the task manager.

**Observed and expected behavior.** On the original `441d05b2` implementation, `BackgroundTasksButton` registers `/tasks`. The session composer unmounts its input while a tool permission, question, or MCP form needs a response. This also disposes that registration. Task discovery and recovery should remain available for the active session while an approval is pending and after the session is reopened.

**Reproduction.** Open an existing session with a schedule whose resume operation requires permission. Open Tasks, request Resume, close the dialog without responding, and open the command palette. Before the change the task command has no owner while the composer is unmounted. Review the schedule, then allow or deny the outstanding permission separately. Reopen an idle session to reach completed history through More.

**Cause and fix.** The command registration belonged to the visible button. The task controller already belongs to the session page, so the registration and the action to open the existing task dialog now live there. An ongoing or failed task, blocked task, active or paused schedule, or list failure also exposes a direct Tasks button. Idle history is available from More. The permission dock retains its existing response actions.

## Composer inventory

| Session state | Previous additional controls | Compact controls |
| --- | --- | --- |
| New draft | Sandbox and a disabled Code review button | Sandbox |
| Existing idle session | Goal, Memory, Code review, side question, Workflow, Feedback, Hooks, MCP resources, Sandbox, Tasks | Sandbox, More |
| Running with outstanding work | The same ten controls | Sandbox, Tasks, More |
| Awaiting permission, question, or MCP form | Input and its ten controls unmounted | Existing approval dock, Sandbox, More, and Tasks when it requires attention |

The attachment, model, mode, delivery, and submit/stop controls remain in the composer. Code review is now available in the diff panel, feedback in Help, MCP resources in the `@` picker, and side questions through `/btw`. Hooks also appear in the current project's menu while retaining their session-scoped action in More. Goal, Memory, Workflow, and task history can still be opened through More or their existing commands.

## Production browser benchmark

On the same macOS arm64 host, use `bun run build` from `packages/app` and `bun script/grok-plugins-ui.mjs cli --benchmark --benchmark-only` from `packages/apexo`. The fixture measures reload to the first animation frame with a visible composer. Two warmup samples are excluded. The reported p95 is the maximum of the eight recorded samples.

| Metric | Before | After |
| --- | ---: | ---: |
| Composer paint median | 98.5 ms | 98.5 ms |
| Composer paint reported p95 | 109 ms | 104 ms |
| Production assets including maps | 86,229,017 bytes | 86,239,151 bytes |
| Production assets excluding maps | 36,466,130 bytes | 36,467,810 bytes |

The baseline samples were 186, 354, 109, 100, 100, 97, 95, 94, 95, and 101 ms. The initial compact implementation samples were 105, 104, 102, 98, 100, 99, 104, 98, 98, and 96 ms. This small sample does not establish a performance improvement. Cold start, idle memory, and packaged Desktop size were not measured by this browser fixture.

## Verification

- `bun turbo typecheck --concurrency=2` passed 21 tasks. `GITHUB_ACTIONS=false bun turbo test --concurrency=2` passed all seven tasks, including all 12 Apexo test batches. Both Client and JavaScript SDK generation checks passed. `bun run test:httpapi` passed 224 cases in each of its three modes.
- `bun run test:unit` in App passed 143 cases, including task visibility and MCP draft preservation. Production Web and Electron builds succeeded. A final typecheck found an untyped menu ref callback; the callback now declares the existing DOM element type and the repeated 21-task typecheck passed.
- `bun script/grok-native-task-ui.mjs browser` and `bun script/grok-native-task-ui.mjs native` each passed eight checks. The browser also verified containment at a 390-pixel viewport. Both opened a new draft, reopened completed history, stopped the intended task, and used the keyboard menu and `/tasks`.
- `bun script/grok-native-scheduler-ui.mjs browser --permission` passed the real approval, denial, resume, and route-cleanup checks. It reopened Tasks from More while the composer was unmounted and verified the outstanding permission remained pending. The restoration run (`browser --restoration`) passed four checks including rearming eligible schedules without replaying interrupted work.
- `bun script/grok-mcp-attachment-ui.mjs browser` passed six checks. It selected the picker from `@`, prepared a resource and parameterized template, cancelled a held request, and delivered the exact bytes to the fixture provider.

### Acceptance issues corrected during verification

- When the first More implementation opened a dialog during the menu's own close animation, the keyboard focus could return to the still-open menu. The following typed slash command then reopened the menu. The shared menu-dismiss controller now waits for removal of the menu before launching its chosen command, preserving the session identity. The browser and native task tests exercise this exact keyboard sequence.
- The MCP fixture expected zero resource-list events even though the existing directory synchronization already lists resources for `@`. HTTP evidence identified a directory-level `/api/mcp/resources` request before any session picker operation. The acceptance test now checks zero reads, template enumeration, session attachment actions, or model work before the picker opens. The subsequent six-case run passed.
- The browser's current preferred locale was Chinese. The focused fixtures now explicitly set the test locale before English assertions. Chromium's aborted HAR request used `net::ERR_ABORTED (canceled)`; the scheduler fixture accepts that equivalent exact status while still requiring a matching aborted Resume request.
- Opening session feedback from global Help originally retained Help’s global dialog owner, which has no session SDK provider. After closing Help first, the feedback action opens under its session owner. The real browser run verified draft creation, reopening, revision conflict recovery, and export. Its refresh assertion also waits for the new revision title rather than a row that existed before refresh.
- The Electron fixture originally connected to the browser-level CDP endpoint and agent-browser attempted `Target.createTarget`, which Electron rejected. It now waits for the real `apexo://renderer/index.html` page and attaches to its reported target endpoint. Its sidecar uses a reserved local port and isolated data. The native acceptance run then passed eight checks.

The Hooks browser acceptance passed ten checks through More, including passive open, repository-specific preferences, and explicit reload. The Code review fixture passed 21 checks, including entry through the diff panel, report navigation, interruption, history, and slash alias. Feedback passed 12 checks from Help, including draft persistence, exact-revision editing and export, conflict handling, and confirmed deletion.

The legacy layout shares the same action component and passes typechecking. The current release retires that layout after September 14, 2026; the native and browser acceptance runs above exercise the current default layout.
