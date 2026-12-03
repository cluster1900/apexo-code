# Session continuation and provider routing

## BUG-20261203-013 — An explicit Workflow remained pending after a headless turn

Create a native session, complete one headless input and launch a standalone Workflow on that session. The Workflow was accepted but remained pending. The runner rejected the wake with “Headless continuation requires a newly admitted input”. The expected outcome is execution of the new Workflow with the original input retaining its terminal state.

The runner tested for a headless continuation before dispatching an explicitly pending Workflow. The forced, unowned drain now dispatches that Workflow first. Ordinary continuation and managed-child guards still apply. Pure and mixed HTTP regressions verify the Workflow result, the original input's status and the parent provider call count. A real child read a file and completed on each supplied model.

Verify in `packages/apexo` with `bun test test/e2e/v2-headless.e2e.test.ts`.

## BUG-20261203-014 — Restored CLI archives could not fork or continue

Export a compatibility conversation, import its JSON into a fresh database and run `apexo session fork <id> --format json`. The import reported success, but forking failed with “The Session has no unambiguous creation proof”. The expected behavior is a usable imported conversation with its saved messages and original session ID.

The importer inserted projection rows directly. A new import now publishes the canonical local creation event, binds the local command sandbox policy and persists the transcript in the same transaction. For a child import, the parent must already exist locally and supply its policy. The command validates the full archive and message ownership before restoring it. Re-importing an existing identity preserves its creation record. Historical rows without valid authority do not acquire it through re-import.

A service regression exercised root import, exact retry, child inheritance, a historical row without a creation proof and a compatibility fork. On both live models, CLI export → import into a separate database → import again → fork → recall a value from the saved history passed. Verify with `bun test test/cli/import.test.ts test/session/command-sandbox-creation.test.ts` in `packages/apexo`.

## BUG-20261203-015 — Local CLI resume could persist an answer without printing it or exiting

Launch the CLI from a program that sets the subprocess working directory while retaining its own PWD. Resume an existing session in the subprocess directory using `apexo run --session <id> --format json`. Both models finished the assistant message, verified in the database, but the CLI produced no output and waited past the test deadline.

The local client subscribed to directory-scoped events using the inherited shell path while execution emitted events from the session's stored directory. The CLI now defaults to the process working directory when there is no explicit directory argument and subscribes in the resolved session directory. The subprocess regression deliberately supplies a stale PWD. Both rebuilt CLI processes emitted the expected text and exited successfully.

Verify with `bun test test/cli/export-process.test.ts` in `packages/apexo`.

## BUG-20261203-016 — Built-in xAI models ignored a configured provider endpoint

Configure a local xAI-compatible provider endpoint, select a built-in model and start the Task messaging terminal fixture. The initial parent call reached the vendor's default endpoint with the fixture credential and returned HTTP 400. The expected local child call never arrived. Only a disposable fixture credential was used for this case.

The xAI plugin copied its default endpoint into each built-in model. An explicit model URL takes precedence over a provider URL, so this shadowed the user's provider setting. Built-in models now inherit the provider endpoint, whose default remains available on the provider itself. The real terminal fixture then observed two local child calls and delivered the correction. Verify with `bun script/grok-task-message-tui.mjs` in `packages/apexo`.

The [acceptance matrix](../desktop-cli/2026-12-03-dual-provider.md) records the live and deterministic coverage for these fixes.
