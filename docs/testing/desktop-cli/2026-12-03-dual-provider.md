# Dual-provider acceptance on macOS arm64

Date: 2026-12-03. Branch: `p0-upstream-parity`, PR #211. The production Electron application, built web app in Chrome, compiled CLI and generated clients used isolated projects and databases. The live models were `gpt-5.6-terra` and `MiniMax-M3.1-Flash`. Runtime credentials and gateway addresses were supplied at execution.

## Model-backed cases

Every row passed for **both** models. The Electron and Chrome rows were exercised separately in each renderer. File tests compared independently generated fixture contents against assistant output or actual filesystem bytes.

| ID | Entry point | Action and observed result |
| --- | --- | --- |
| M01 | Provider catalog | The configured model was visible with its selected adapter. |
| M02 | Native and compatibility requests | Capped Terra requests used Responses with `max_output_tokens`. Capped MiniMax requests used Chat Completions with `max_tokens`. Both returned successful responses. |
| M03 | Generated native client | Submitted a file-read prompt, verified the completed tool and persisted final assistant text. |
| M04 | Generated native client | Sent a follow-up and verified a distinctive result from the preceding turn. |
| M05 | Generated native client | Admitted a queued input, retried its exact ID and rejected conflicting reuse. |
| M06 | Generated native client | Released the queue and verified delivery exactly once. |
| M07 | Generated native client | Received native server-sent events and queried history and context. |
| M08 | Generated native client | Forked the session, deleted the fork and confirmed the original still existed. |
| M09 | Generated native client | Asked a side question and observed its completion. |
| M10 | Generated native client | Interrupted a running shell tool and completed another turn in the same session. |
| M11 | Compatibility SDK | Read a file, wrote a file and compared its contents on disk. |
| M12 | Compatibility SDK | Continued the original conversation and checked assistant model identity. |
| M13 | Compatibility SDK | Renamed, forked and read saved history. |
| M14 | Compiled CLI | Ran headless with the native protocol and verified file contents in JSON output. |
| M15 | Compiled CLI | Repeated the headless file test with the compatibility protocol. |
| M16 | Compiled CLI | Exported a session and read its trace, usage and archive messages. |
| M17 | Compiled CLI | Restored into a separate store, repeated the import, forked and continued with a value known only from the saved transcript. Checked the process output and exit code. |
| M18 | Preview CLI | Started an isolated daemon, used the raw API to create a session, submitted a prompt, waited for execution and verified file contents in messages. Checked daemon status and stopped it. |
| M19 | Native mini TUI | Sent two turns over an operating-system PTY, verified the displayed replies and resized the terminal. |
| M20 | Native fullscreen TUI | Repeated the two-turn and resize checks in the alternate screen. |
| M21 | Compatibility mini TUI | Repeated the two-turn and resize checks. MiniMax's follow-up read a second independent file. |
| M22 | Compatibility fullscreen TUI | Repeated the two-turn and resize checks. MiniMax's follow-up read a second independent file. |
| M23 | Electron and Chrome | Entered the custom provider in the Automatic form and saved it in an existing project. |
| M24 | Electron and Chrome | Found the imported model immediately in the active catalog and selected it. |
| M25 | Electron and Chrome | Read a project file, observed the final rendered answer and matched it to the persisted assistant message for the selected model. |
| M26 | Electron and Chrome | Switched between the two imported providers in the same session and recovered its transcript after renderer reload. |
| M27 | Electron and Chrome | Attached a text file to a multiline prompt and verified its distinctive token in the assistant reply. |
| M28 | Electron and Chrome | Denied a shell permission, observed the failed tool result and verified that the requested file was never created. |
| M29 | Electron and Chrome | Granted a single shell permission, confirmed execution by its file side effect, pressed Stop and verified the abort and a successful next turn. |
| M30 | Native execution | Requested a structured JSON object and validated its shape. |
| M31 | Native Workflow | After a completed headless input, ran a Workflow on the same session. A real child read a project file and completed. |
| M32 | Native Goal | Started a goal, inspected its state and reports, paused it and cleared it. |
| M33 | Native compaction | Requested manual compaction and verified a persisted summary. |
| M34 | ACP over stdio | Completed the editor protocol handshake, created a session, selected the model, observed a real tool call and reconstructed the assistant reply from streamed content. The turn returned the normal end reason. |
| M35 | Native CLI output | Read a prompt file, applied a turn limit, streamed JSON, joined the text chunks, checked the final-message file and verified that the ephemeral session was removed. |
| M36 | Native conversation export | Exported all user/assistant messages to a portable archive, imported it into a clean database, repeated the import, exported Markdown and continued the fork with the earlier answer. |
| M37 | Standalone native server, Electron and Chrome | Opened an empty provider catalog. Imported Terra from onboarding and MiniMax from Settings. Each native import returned HTTP 204 and appeared in the open project. |
| M38 | Standalone native server, Electron and Chrome | Selected each imported model in the same session, read separate files and matched the persisted assistant provider and model to the picker selection. Both answers remained visible after reload. |
| M39 | Standalone native server, Electron and Chrome | Disconnected each import from Settings. The native delete returned HTTP 204 and the model disappeared from the open project. Reimported a removed ID successfully. |
| M40 | Generated Promise and Effect clients | Imported the two providers through the public clients, restarted the standalone native server against its existing database, obtained a fresh hidden-file answer from each model, and removed both providers. |
| M41 | Compiled CLI attached to the standalone native server | Used each model saved in the GUI. The final-message file and the persisted assistant record both matched a new, independently generated file. |
| M42 | Attached mini TUI | Sent a file-read prompt through a real PTY to each GUI-imported model. Verified the reply on the terminal screen and its model in the stored message. |
| M43 | Attached fullscreen TUI | Repeated the file-read check for each GUI-imported model in the fullscreen interface. |

## Renderer and terminal checks

| Area | Checks and result |
| --- | --- |
| Settings | General, Shortcuts, Servers, Providers, Plugins, MCP and Models opened in Electron and Chrome. A built-in status line configuration persisted. |
| Session actions | The command palette opened and filtered commands. Help and the Goal, Workflow, Code review, Hooks, Feedback and Tasks panels each opened in both UIs. |
| File tree | Enabled the File tree setting, opened All files, selected a real file and observed its contents in both UIs. |
| Embedded terminal | Electron and Chrome each connected to authenticated V1 and V2 servers. Ticket issuance succeeded and the shells wrote the expected bytes to their respective projects. Electron recorded HTTP 200 for issuance and 101 for both upgrades. |
| Terminal reconnection | After a forced WebSocket disconnect in Chrome, both protocols issued a distinct ticket for the same PTY. The next command in the reopened terminal wrote a second independently verified file. |
| Provider changes during terminal use | An already connected terminal on the standalone server wrote three files through the same WebSocket, before importing a provider, after import and after removal. |
| Archive and export | Archived a disposable session from the command palette on both UIs and checked the persisted timestamp and unchanged message IDs. In Chrome, exported the session and verified the downloaded JSON identity and message count. |
| Window size | A narrow viewport and the return to the transcript worked in both UIs. The tested actions raised no uncaught renderer exceptions. |
| Long transcripts | A 200-message fixture was independently verified in storage. On four successive loads in each UI, the last message and composer became visible, the palette opened and typed text appeared. No blank screen or uncaught renderer exception occurred. |

Elapsed times below include browser automation and are local observations. They measure visibility and interactions after navigation, independently of provider generation time.

| Renderer | Reload to composer and last message, ms | Open palette, ms | Fill and confirm input, ms |
| --- | --- | --- | --- |
| Electron | 1015, 887, 887, 852 | 230, 174, 170, 177 | 48, 22, 38, 21 |
| Chrome | 492, 314, 499, 267 | 426, 131, 177, 162 | 16, 9, 14, 8 |

The following **15** supplementary commands used deterministic local services. The terminal checks used an actual PTY. The permission-review client used the Promise and Effect clients.

| Command in `packages/apexo/script` | Feature exercised |
| --- | --- |
| `grok-slash-tui.mjs` | Mini slash actions, context, history, effort, empty plan, doctor, tutorial, settings, plan mode, multiline input, Vim scroll keys, spacing and confirmed deletion. |
| `grok-slash-tui.mjs --fullscreen` | The same actions in fullscreen. |
| `grok-mode-switch-tui.mjs --from-mini` | Mini → fullscreen → mini with the same session and a working subsequent prompt. |
| `grok-task-message-tui.mjs` | Sent a steering correction to a real local child. Two child calls and the corrected result were observed. |
| `grok-workflow-tui.mjs` | Launched a Workflow, inspected its dashboard, validated saved source, exercised its budget, pause/resume and confirmed stop. |
| `grok-feedback-tui.mjs` | List, new, review, Markdown export, edit, conflict, refresh and delete. |
| `grok-hooks-tui.mjs` | Loaded hook state, refreshed metadata and tested available actions. |
| `grok-mcp-tui.mjs` | Opened the MCP panel and exercised its local connection controls. |
| `grok-memory-browser-tui.mjs` | Browsed persisted memory in the terminal UI. |
| `grok-native-local-terminal.mjs --permission --resume` | Mini input, permission and resume. |
| `grok-native-local-terminal.mjs --fullscreen --permission --resume` | Fullscreen input, permission and resume. |
| `grok-native-local-terminal.mjs --stop` | Stopped a running turn and verified terminal state. |
| `grok-native-local-terminal.mjs --fullscreen` | Native fullscreen interaction and a user question. |
| `grok-native-local-terminal.mjs --plan` | Native plan interaction. |
| `permission-review-client.mjs` | Mode get/set, canonical events, pending reviewer state, fallback and manual reply. |

## CLI inventory

The compiled CLI sweep passed **119/119** checks. Of those, **89** checked the recursively discovered help tree. The other **30** performed the actions listed below, including three help checks for the separate preview CLI. The live archive and preview round trips above were additional runs.

| # | Action |
| --- | --- |
| 1 | `--version` |
| 2 | `providers list` |
| 3 | `models [Terra fixture]` |
| 4 | `models [MiniMax fixture]` |
| 5 | `agent list` |
| 6 | `memory status` |
| 7 | `mcp list` |
| 8 | `plugins list` |
| 9 | `stats` |
| 10 | `db path` |
| 11 | `session list --format json` |
| 12 | `completion bash` |
| 13 | `completion zsh` |
| 14 | `doctor --json` |
| 15 | `JSONL valid, unknown, malformed, valid` |
| 16 | `headless real file native terra` |
| 17 | `headless real file compatibility terra` |
| 18 | `usage terra` |
| 19 | `trace terra` |
| 20 | `export terra` |
| 21 | `export messages terra` |
| 22 | `headless real file native minimax` |
| 23 | `headless real file compatibility minimax` |
| 24 | `usage minimax` |
| 25 | `trace minimax` |
| 26 | `export minimax` |
| 27 | `export messages minimax` |
| 28 | `preview help` |
| 29 | `preview serve help` |
| 30 | `preview api help` |

<details>
<summary>89 help entries, including the root</summary>

- `apexo acp --help`
- `apexo agent --help`
- `apexo agent create --help`
- `apexo agent list --help`
- `apexo apply --help`
- `apexo attach --help`
- `apexo completion --help`
- `apexo db --help`
- `apexo db path --help`
- `apexo debug --help`
- `apexo debug agent --help`
- `apexo debug config --help`
- `apexo debug file --help`
- `apexo debug file list --help`
- `apexo debug file read --help`
- `apexo debug file search --help`
- `apexo debug info --help`
- `apexo debug lsp --help`
- `apexo debug lsp diagnostics --help`
- `apexo debug lsp document-symbols --help`
- `apexo debug lsp symbols --help`
- `apexo debug paths --help`
- `apexo debug rg --help`
- `apexo debug rg files --help`
- `apexo debug rg search --help`
- `apexo debug scrap --help`
- `apexo debug skill --help`
- `apexo debug snapshot --help`
- `apexo debug snapshot diff --help`
- `apexo debug snapshot patch --help`
- `apexo debug snapshot track --help`
- `apexo debug startup --help`
- `apexo debug v2 --help`
- `apexo debug wait --help`
- `apexo doctor --help`
- `apexo export --help`
- `apexo goal --help`
- `apexo import --help`
- `apexo init --help`
- `apexo jsonl --help`
- `apexo local-qwen --help`
- `apexo mcp --help`
- `apexo mcp add --help`
- `apexo mcp auth --help`
- `apexo mcp auth list --help`
- `apexo mcp debug --help`
- `apexo mcp list --help`
- `apexo mcp logout --help`
- `apexo mcp remove --help`
- `apexo mcp serve --help`
- `apexo memory --help`
- `apexo memory clear --help`
- `apexo memory status --help`
- `apexo models --help`
- `apexo plugin --help`
- `apexo plugins --help`
- `apexo plugins add-source --help`
- `apexo plugins details --help`
- `apexo plugins disable --help`
- `apexo plugins download --help`
- `apexo plugins enable --help`
- `apexo plugins install --help`
- `apexo plugins list --help`
- `apexo plugins refresh --help`
- `apexo plugins remove-source --help`
- `apexo plugins sources --help`
- `apexo plugins tag --help`
- `apexo plugins uninstall --help`
- `apexo plugins update --help`
- `apexo plugins validate --help`
- `apexo pr --help`
- `apexo providers --help`
- `apexo providers list --help`
- `apexo providers login --help`
- `apexo providers logout --help`
- `apexo review --help`
- `apexo --help`
- `apexo run --help`
- `apexo sandbox --help`
- `apexo serve --help`
- `apexo session --help`
- `apexo session delete --help`
- `apexo session fork --help`
- `apexo session list --help`
- `apexo stats --help`
- `apexo trace --help`
- `apexo uninstall --help`
- `apexo usage --help`
- `apexo web --help`

</details>

## Automated coverage

| Surface | Result |
| --- | --- |
| Repository typecheck | The root `bun turbo typecheck --concurrency=2` gate completed all 21 tasks. |
| Repository tests | `GITHUB_ACTIONS=false bun turbo test --concurrency=2` completed six tasks. All 18 Apexo batches ran successfully, covering the 536 test files inventoried below. Individual framework skips retain their original status. |
| Public HTTP API | `bun run test:httpapi` exercised 366 scenarios in each of coverage, authentication and Effect modes. Each mode reported zero failed, skipped, missing or extra cases. |
| Generated clients | `bun run check:generated` passed in both `packages/client` and `packages/sdk/js`. |
| Web app | `bun run test:unit` passed 126 tests across 28 files, including both terminal ticket protocols. The repository Playwright root-shell smoke test also passed in Chrome. |
| Compatibility SDK | All 63 Bun tests across six SDK files passed. |
| Desktop | The Electron build succeeded, the three Desktop unit tests passed and the built renderer with its authenticated sidecar was used for the live cases. |
| Other entry points | Four plugin installer tests and five native media fixture checks passed. The Rust Workflow runtime tests passed. The VS Code extension build and lint completed with zero errors and 48 warnings. |

The backend unit gate includes the following groups. Each count is a file count, not an assertion count.

| Test group | Files | Test group | Files |
| --- | ---: | --- | ---: |
| acp | 10 | patch | 1 |
| agent | 3 | permission | 3 |
| auth | 1 | plugin | 29 |
| background | 2 | project | 10 |
| cli | 75 | provider | 7 |
| config | 14 | question | 1 |
| control-plane | 2 | root | 3 |
| e2e | 41 | sdk | 1 |
| effect | 8 | server | 55 |
| filesystem | 1 | session | 58 |
| fixture | 1 | skill | 3 |
| format | 1 | snapshot | 1 |
| git | 1 | storage | 1 |
| image | 1 | tool | 62 |
| lsp | 5 | tui | 5 |
| mcp | 12 | util | 14 |
| npm | 1 | v2 | 87 |
| parity | 1 | workflow | 15 |

## Findings and scope

- The live runs and local fixtures identified twelve product defects. The records cover [five provider import and model selection defects](../ui/connected-provider-catalog.md), [five session and routing defects](../runtime/provider-session-roundtrip.md), [the authenticated native terminal](../ui/native-terminal-connection-ticket.md) and [the early-closing status command pipe](../runtime/child-stdin-early-close.md).
- During two earlier compatibility-TUI follow-ups MiniMax returned unexpected arithmetic answers. The backend stored the same text shown in the terminal. Independent hidden-file follow-ups passed in both modes. Model answer quality is a separate observation from delivery and rendering.
- The Linux unit and typecheck status for the submitted change is tracked on [PR #211](https://github.com/cluster1900/apexo-code/pull/211). The desktop acceptance environment was macOS arm64. Windows and Linux desktop interaction, operating-system-native file dialogs, a live VS Code extension host, external OAuth, third-party publishing, installer updates and long-running production usage were outside this live run. Tests that require those separate environments have no live acceptance result here.
