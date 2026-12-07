# Native catalog availability for inline provider credentials

## BUG-20261207-001 Built-in integration providers with inline `apiKey` stayed unavailable in native `Catalog`

- **Affected scope:** `packages/core/src/catalog.ts` (`Catalog.available`), native V2 provider catalog resolution for V1-migrated and native `apexo.json` provider definitions.
- **Observed behavior:** Configuring a provider whose ID matches a registered `Integration` (such as `openai`, `anthropic`, `google`, or `minimax`) with an inline `options.apiKey` (V1 config) or `api.settings.apiKey` (native V2 config) without also setting the corresponding environment variable left the provider excluded from `Catalog.provider.available()` and `Catalog.model.available()`. Native execution rejected the model with `SessionRunnerModel.ModelUnavailableError`.
- **Expected behavior:** When a provider explicitly supplies inline credentials via `request.body.apiKey`, non-empty `api.settings.apiKey`, or non-empty lowered authentication headers (`Authorization`, `x-api-key`, `x-goog-api-key`, `api-key`), `Catalog` treats the provider as available even if its `Integration` has no active environment or OAuth connections, while providers without credentials remain unavailable.
- **Reproduction steps:**
  1. Configure `apexo.json` with a V1 `provider.openai` (`npm: "@ai-sdk/openai-compatible"`, `options: { apiKey: "<key>", baseURL: "https://gateway.example/v1" }`) or `provider.anthropic` (`npm: "@ai-sdk/anthropic"`, `options: { apiKey: "<key>" }`), and ensure no `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` env var is set.
  2. Register the corresponding `Integration` entries with no connections (as `ModelsDev` does at startup).
  3. Query `Catalog.model.available()` in a native Location runtime.
- **Root cause:** `ConfigProviderOptionsV1` lowers `@ai-sdk/openai-compatible` `options.apiKey` into `provider.api.settings.apiKey` and lowers `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`, and `@ai-sdk/azure` `options.apiKey` into authentication headers (`Authorization`, `x-api-key`, `x-goog-api-key`, `api-key`). `SessionRunnerModel`, `MemoryEmbedding`, and `MediaTool` already read `api.settings?.apiKey`, whereas `Catalog.available()` only checked `typeof provider.request.body.apiKey === "string"`.
- **Fix:** Updated `packages/core/src/catalog.ts` to check `request.body.apiKey`, non-empty `api.settings.apiKey`, and non-empty lowered authentication headers (`authorization`, `x-api-key`, `x-goog-api-key`, `api-key`) in `hasConfiguredAuth`. Added a regression test in `packages/apexo/test/provider/provider.test.ts`.
- **Verification:**
  - `bun test --timeout 30000 test/provider/provider.test.ts` from `packages/apexo`
  - Live CLI and native V2 end-to-end runs with `plugins/network-assessment` using both OpenAI gateway (`gpt-5.6-terra`) and MiniMax (`MiniMax-M3.1-Flash`) configurations supplied via runtime environment variables.
