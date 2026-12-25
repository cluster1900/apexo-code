# BUG-20261225-001 — Unsupported Effect predicate in the Markdown parser

**Scope.** Core Markdown front matter and downstream agent config readers. Fixed after one observed typecheck failure.

**Observed and expected.** The initial parser used `Predicate.isRecord`. Typechecking reported TS2339 and downstream calls could not spread the unknown value. A successful parse must expose a mapping, and an invalid header must be rejected.

**Reproduction.** In the replacement parser, use `Predicate.isRecord` to narrow an unknown header and run `bun turbo typecheck --concurrency=2` from the root.

**Cause and fix.** The pinned Effect release provides `Predicate.isObject` for non-array objects. The parser now uses that predicate and declares the shape of its return value.

**Verification.** All 21 tasks passed with `bun turbo typecheck --concurrency=2`. The Markdown tests in `packages/apexo/test/config/markdown.test.ts` cover nested mappings, array rejection, invalid syntax and serialization.
