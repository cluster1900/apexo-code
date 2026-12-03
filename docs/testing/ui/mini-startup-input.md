# Mini TUI prompt submission during startup

## BUG-20261203-009 First prompt could miss the queue during attach

Attach the mini TUI to an existing native session. Enter a prompt as soon as the model label and focused input render, while transport startup is still in progress. The footer could show `input queue unavailable`, restore the draft, and leave the server with no admitted input. A usable composer should accept Enter once and submit the prompt when the queue is ready.

The renderer paints the footer before the interactive runtime finishes starting its transport and subscribes the prompt queue. The submit handler now waits for that subscription. Closing the footer releases pending submissions and prevents them from reaching a closed queue.

The regression in `test/cli/run/footer.view.test.tsx` renders the real footer, types a prompt and presses Enter before registering a queue listener. It verifies the startup status and delivery to the listener without a second keypress.

Live checks with `gpt-5.6-terra` and `MiniMax-M3.1-Flash` returned visible, persisted replies in native mini and compatibility fullscreen TUI. Both providers completed multi-turn file reads in the generated Client and legacy SDK. Desktop imported both in Automatic mode, switched models within a conversation, and reopened its saved replies after a renderer reload.

An additional real-terminal check held the native permission-review request during transport startup. For each model, a single Enter rendered `starting session` while the request was held. Releasing it let the prompt generate and persist a reply.

`bun test --only-failures --timeout 30000 test/cli/run/footer.view.test.tsx test/cli/run/runtime.queue.test.ts test/cli/run/runtime.test.ts test/provider/provider.test.ts` passed 143 tests from `packages/apexo`. `bun turbo typecheck --concurrency=2` passed all 21 tasks.

`GITHUB_ACTIONS=false bun turbo test --concurrency=2` passed all 18 Apexo batches. `bun run check:generated` passed in `packages/client` and `packages/sdk/js`. `bun run test:httpapi` passed 364 checks in each of the coverage, auth, and effect modes.
