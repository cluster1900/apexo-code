# BUG-20261203-001: DeepSeek custom model options leaked efforts, lacked tool capability and V2 effort variants

- **Scope:** Custom provider form (`packages/app`), V1 → V2 config migration (`packages/core/src/v1/config/migrate.ts`), V2 models.dev catalog plugin (`packages/core/src/plugin/models-dev.ts`) and the V2 OpenAI Chat protocol (`packages/llm/src/protocols/openai-chat.ts`).
- **Status:** Fixed; verified by the commands below.
- **Observed:**
  1. A custom model saved with a subset of efforts still showed the unchecked ones (for example `medium` for `deepseek-flash`, `low`/`medium` for `deepseek-v4-pro`) in the V1 selector, because V1 `Provider` merges the generated default variants with the configured ones.
  2. The form wrote only `name`, `reasoning` and `variants`, so after V2 migration the model fell back to `capabilities.tools = false` and tool-dependent paths (Goal role selection) rejected it. A model with only the `none` effort was also marked `reasoning: true`.
  3. V2 ignored models.dev `reasoning_options`, so built-in DeepSeek models had no effort variants.
  4. V2 `OpenAIChat` omitted `reasoning_content` on replayed DeepSeek assistant turns without reasoning, which the DeepSeek API rejects with HTTP 400 during multi-turn tool calls.
- **Expected:** Only the selected efforts are offered; custom models are tool-capable text models by default; V2 exposes the declared DeepSeek efforts; replayed DeepSeek assistant turns always carry `reasoning_content` (empty when no reasoning exists).
- **Reproduction:** Save a custom OpenAI-compatible provider with `deepseek-v4-pro` and efforts `high`/`max`, then list its variants (V1) or migrate its config (V2); load models.dev DeepSeek in V2; prepare an `openai-compatible` request with `provider: "deepseek"` and an assistant tool-call history.
- **Root cause:**
  1. Config variants were treated as overrides on top of generated defaults; the form never expressed "this effort is off".
  2. The form omitted `tool_call` and `modalities`; V2 `Model.Info.empty` defaults `tools` to `false`.
  3. `applyModel` hard-coded `draft.variants = []`.
  4. `lowerAssistantMessage` returned `undefined` when there was neither a reasoning part nor native `reasoning_content`, unlike V1 `ProviderTransform.message`, which injects an empty reasoning part for DeepSeek.
- **Fix:**
  1. The form writes `{ disabled: true }` for every unchecked effort, which keeps the existing V1 `disabled` merge semantics. V1 → V2 migration drops disabled variants and strips the `disabled` key.
  2. The form writes `tool_call: true` and text input/output modalities, and sets `reasoning: true` only when an effort other than `none` is selected.
  3. `reasoningVariants(model, npm)` builds `{ id, headers: {}, body: { reasoning_effort: id } }` variants from `effort` options (`null` → `none`) for packages that lower `reasoningEffort` to `reasoning_effort`.
  4. When the model ID or provider contains `deepseek`, assistant messages default `reasoning_content` to `""`. Reasoning parts and native values keep precedence; other models are unchanged.
- **Verification (Bun 1.4.4):**
  - `packages/app`: `bun test --conditions=browser --preload ./happydom.ts ./src` → 120 pass, 0 fail; `bun run typecheck` passes.
  - `packages/apexo`: `bun test test/provider test/session/llm.test.ts test/session/llm-native.test.ts test/session/goal-role-selection.test.ts test/config/v2-compat.test.ts` → 770 pass, 0 fail (includes `models-dev-variants.test.ts`, `llm-openai-chat-deepseek.test.ts`); `bun run typecheck` passes.
  - `packages/core`, `packages/llm`: `bun run typecheck` passes.
  - `bun run lint` on the changed files reports 0 errors (existing warnings only).
