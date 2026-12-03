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

## BUG-20261204-001 Native custom provider imports dropped per-model reasoning efforts

Merging PR #211 into PR #213 combined the native custom provider import with the per-model effort selector. The save path sent the model ID and name to the import endpoint, and the import schema and catalog projection had no effort field. The resulting catalog had no variants for the selected efforts.

To reproduce with the original import path, connect a custom provider in a V2 session with distinct effort selections for a Chat Completions model and a Responses model. After saving, inspect each model in `GET /api/model`. Each model should expose its own selected variants, while models with no explicit selection should use the existing defaults.

The app now sends optional per-model efforts with the validated import. The import schema validates the effort values and uniqueness. The catalog projects each selected effort using the model's resolved API and gives imported models the same text and tool capabilities as the legacy form. The merged app tests use the shared model-row factory for the API-mode fixture, which initially failed because the fixture lacked the new efforts array.

Verification with Bun 1.4.4

- `packages/app` ran `bun run test:unit` with 128 passes and zero failures.
- `packages/apexo` ran `bun test --timeout 30000 --only-failures test/server/httpapi-config.test.ts test/provider/models-dev-variants.test.ts test/provider/provider.test.ts test/session/llm-openai-chat-deepseek.test.ts` with 108 passes and zero failures. The import test checks persistence across open project catalogs, Chat and Responses request bodies, invalid or duplicate effort rejection, and models with the field omitted.
