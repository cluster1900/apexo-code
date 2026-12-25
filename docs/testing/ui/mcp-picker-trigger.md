# BUG-20261225-010 — The MCP picker left a stray @ in a draft

**Scope and reproduction.** In the Web or Desktop composer, enter text without a trailing space, choose Add context from the plus menu, then select the MCP picker. With a draft of `Compare`, attaching `note.md` produced `Compare@ @note.md`. The draft should read `Compare @note.md`.

**Cause and fix.** The menu appends a single `@` directly to the text. The picker only recognized queries at the start of a word. It now removes the bare trigger at the cursor even after a non-space character. Nonempty queries still require a word boundary so email addresses are preserved.

**Verification.** The new test in `mcp-attachments.test.ts` failed before the fix. In `packages/app`, `bun run test:unit` passed all 146 tests and `bun run build` succeeded. In `packages/apexo`, `bun script/grok-mcp-attachment-ui.mjs browser` passed all six attachment checks. The production reload benchmark (`bun script/grok-plugins-ui.mjs cli --benchmark --benchmark-only`) measured a median of 171 ms before and 168 ms after the fix.
