# BUG-20261225-007 — Desktop menu labels shifted in four locales

Croatian, Hungarian, Icelandic and Lithuanian mapped 80 strings by position onto 85 keys. New menu entries shifted labels from Import Session onward and left five WSL and picker messages undefined.

Run `bun run translate:app -- all --check` at the root to reproduce the invalid dictionary error on the previous revision. Each translated label should stay on its own action, and missing labels should use the app fallback.

The four dictionaries now name their keys directly. All 320 original strings were preserved. `bun run test:unit` in `packages/app` passed all 140 tests, including the native placeholder check across 62 locales. The translation audit now reads every dictionary. It still reports existing missing translations and a separate provider placeholder mismatch.
