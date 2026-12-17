# V1 transcript upgrades and archive imports

## BUG-20261217-003 Legacy messages disappeared after upgrade

**Scope.** Session storage, CLI export, and App/Desktop transcript reads after the V1 runtime was removed.

**Observed and expected behavior.** A v1.3.7 CLI export included the saved prompt. Opening the same database on `341f50b2` showed the session title and zero messages. Export and history reads should retain the conversation without admitting or running a prompt.

**Reproduction.** In an isolated data home, import an archive with one user message and text part using the v1.3.7 CLI. Export the same session before and after switching to the new CLI, keeping `APEXO_DB` fixed. Compare the counts in `message`, `part`, and `session_message`.

**Cause and fix.** V2 reads `session_message`, while v1.3.7 could store all turns in `message` and `part`. A native agent or model switch alone did not establish a native conversation. Migration `20261217061000_legacy-transcripts` projects supported legacy turns in creation order, retaining original tables and valid, unused IDs. Sessions with an existing native conversation, history copy or native prompt are excluded. The migration records history-copy boundaries and existing todos on locally owned journals with creation evidence. Pre-journal and replay-owned sessions receive projection rows only. The migration never claims replay ownership. Unconvertible messages stay in the old tables and their skipped count is logged.

**Verification.** A real v1.3.7 import and export followed by an export against the upgraded database returned the original ID, title and text. The three row counts were 1, 1 and 1. From `packages/apexo`, `bun test ./test/cli/legacy-transcripts.test.ts` also verified a switch marker, chronological user and assistant turns, decodable history events, retained todos and two independent exports.

## BUG-20261217-004 A repeated import appended to a live session

**Scope.** CLI import and `POST /api/session/import`.

**Observed and expected behavior.** Reimporting a one-message archive doubled its messages, allowed a title change and emptied its todo list. An existing session must stay intact. Invalid ownership must fail before creating a session.

**Reproduction.** Export a session with a todo, then import its file into the same database. Separately, submit two concurrent imports with one new ID, or give a part a different parent message ID.

**Cause and fix.** Ordinary session creation adopts a matching ID. The importer treated adoption as fresh creation and published another history copy with no todos. The shared converter now validates the whole archive first. The creation lease distinguishes a new session from every adoption path. Only new sessions get a history copy. Existing IDs produce HTTP 409, malformed ownership produces HTTP 400 and CLI conflicts return a nonzero exit code.

**Verification.** From `packages/apexo`, `bun test ./test/server/httpapi-v2-cleanup.test.ts ./test/cli/legacy-transcripts.test.ts ./test/cli/mcp-add.test.ts ./test/cli/export-process.test.ts` passed 11 tests and 91 assertions. Racing imports returned one success and one conflict. The original title, message count, and todo were retained.
