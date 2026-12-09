# DeepSeek Official Provider, Dynamic Effort Discovery, and Custom Provider Disconnect Lifecycle

## BUG-20261208-002 — Disconnecting a custom provider deleted its saved definition, official DeepSeek was missing from Popular/V2 catalogs, DeepSeek `"none"` thinking overlay was rejected by `HttpTransport`, and composer model switches leaked previous variants

- **Affected scope**: `packages/schema` (`src/provider.ts`), `packages/core` (`src/models-dev.ts`, `src/config/provider.ts`, `src/config/plugin/provider.ts`, `src/v1/config/migrate.ts`, `src/provider/deepseek.ts`, `src/provider/custom.sql.ts`, `src/provider/custom.ts`, `src/plugin/custom-providers.ts`, `src/plugin/models-dev.ts`, `src/plugin/provider.ts`, `src/plugin/provider/deepseek.ts`, `src/session/runner/model.ts`), `packages/llm` (`src/protocols/openai-chat.ts`), `packages/protocol` (`src/groups/provider.ts`), `packages/server` (`src/handlers/provider.ts`, `src/handlers/integration.ts`), `packages/apexo` (`script/generate.ts`, `src/config/config.ts`, `src/provider/provider.ts`, `src/provider/transform.ts`, `src/server/routes/instance/httpapi/groups/provider.ts`, `src/server/routes/instance/httpapi/handlers/provider.ts`, `test/server/httpapi-exercise/index.ts`), `packages/cli` (`script/generate.ts`), `packages/client` (generated), `packages/sdk/js` (generated), `packages/app` (`src/hooks/use-providers.ts`, `src/context/global-sync/{bootstrap,utils}.ts`, `src/context/{local,model-variant}.ts`, `src/pages/session/composer/prompt-model-selection.ts`, `src/components/{dialog-connect-provider,dialog-custom-provider,dialog-custom-provider-form,settings-providers}.tsx`, `src/components/settings-v2/providers.tsx`, `src/i18n/{en,zh,zht}.ts`)
- **Status**: Fixed and verified
- **Verified occurrences**: 1
- **Linked constraints**: None

### Observed vs. expected behavior

- **Observed**:
  1. Disconnecting a V2 custom provider called `DELETE /api/provider/:id/custom`, permanently erasing its saved base URL, models, and effort configuration so users had to re-enter everything to reconnect; V1 had no separate delete path and left disconnected custom providers hidden without edit/reconnect controls.
  2. Official `deepseek` was stripped by `ALLOWED_PROVIDERS` and omitted from `popularProviders`, `ProviderPickerV2`, and V2's unconnected provider bootstrap list, forcing users to add DeepSeek manually as a custom provider.
  3. Official DeepSeek models did not query `GET https://api.deepseek.com/models` for per-model `effort.supported_levels`, and mapping `"none"` to `{ thinking: { type: "disabled" } }` in V2 collided with `HttpTransport`'s `PROTOCOL_BODY_OVERLAY_DENYLIST` (`"thinking"`).
  4. Switching models in the Desktop chat composer (`PromptInputV2` / `local.tsx`) preserved the previous model's transient `variant`, leaking an incompatible or unintended reasoning effort onto the newly selected model.
  5. Calling `Config.removeGlobalProvider` when `apexo.jsonc` did not yet contain a `provider` object threw `Can not delete in empty document` from `jsonc-parser`.
- **Expected**:
  1. Disconnecting a custom provider clears its credentials and hides its models from the chat selector while keeping its saved definition visible, editable, and reconnectable across restarts; only an explicit separate Delete confirmation removes the definition permanently.
  2. Official DeepSeek appears in Popular Providers across both V1 and V2, while unconnected providers never leak into the chat model selector.
  3. Official DeepSeek discovers per-model `effort.supported_levels` dynamically from `GET /models` on connect/discovery without guessing from model names for arbitrary gateways, sends `reasoning_effort` for non-`"none"` efforts, sends `thinking: { type: "disabled" }` for `"none"`, and sends neither for `"default"`.
  4. Switching between models with different effort sets resets the transient selection so each model resolves only its own supported/saved effort.

### Root cause

1. V2 Settings wired the Disconnect button to `provider.removeCustom` instead of a non-destructive disconnect state (`disconnected: true`), and `ImportedProviderPlugin` lacked a saved-list API separate from the active catalog.
2. `ALLOWED_PROVIDERS` in `packages/core/src/models-dev.ts`, `packages/apexo/script/generate.ts`, and `packages/cli/script/generate.ts` excluded `"deepseek"`; `ProviderPickerV2` hardcoded four popular IDs; and `loadProvidersQuery` only fetched `provider.list` (connected/available providers) without merging unconnected connectable integrations.
3. No DeepSeek model-discovery plugin existed to fetch `/models` effort metadata, and `SessionRunnerModel.fromCatalogModel` forwarded `variant.body.thinking` through `http.body` where `PROTOCOL_BODY_OVERLAY_DENYLIST` blocks `"thinking"`.
4. `prompt-model-selection.ts` and `local.tsx` unconditionally carried `prev.variant` across `model.set(...)` even when `providerID` or `modelID` changed.
5. `Config.removeGlobalProvider` passed `["provider", providerID]` to `jsonc-parser` `modify(..., undefined)` without first checking whether `"provider"` existed in the document.

### Fix

1. **Custom provider disconnect/edit/reconnect/delete lifecycle**:
   - Added `disconnected?: boolean` to `StoredCustomDefinition`, added `CustomProviders.disconnect(id)` and `save(..., { replace })`, skipped registering disconnected providers in `ImportedProviderPlugin` catalog/integrations, and added V2 endpoints `GET /api/provider/custom` (with headers omitted) and bodyless `POST /api/provider/:providerID/custom/disconnect`.
   - Added V1 `Config.removeGlobalProvider(providerID)` (with early return when absent to avoid empty-document JSONC errors) and `DELETE /provider/:providerID`, plus wholesale replacement of `provider.<id>.models` and `provider.<id>.options.headers` in `patchJsonc`/`updateGlobal`.
   - Updated `DialogCustomProvider` to support pre-filled Edit and Reconnect modes, and updated Settings Providers to keep disconnected custom providers visible with Edit, Reconnect, and a separate Delete confirmation dialog.
2. **Official DeepSeek in Popular Providers (V1 & V2)**:
   - Added `"deepseek"` to `ALLOWED_PROVIDERS`, `Provider.ID.deepseek`, `popularProviders`, and `ProviderPickerV2`.
   - Added `DeepSeekPlugin` (`packages/core/src/plugin/provider/deepseek.ts`) and V1 fallback/discovery loader, and updated V2 `loadProvidersQuery`/`normalizeProviderList` to include unconnected non-`custom:*` integrations in `all` without marking them `connected`.
3. **Dynamic DeepSeek effort metadata & Chat Completions wire mapping**:
   - Added `packages/core/src/provider/deepseek.ts` (`parseDeepSeekModelsResponse`, `fetchDeepSeekModels` with full header+body timeout, `isDeepSeekEndpoint`, `deepSeekChatVariantBody`, `deepSeekV1VariantOptions`).
   - Updated V1/V2 DeepSeek variant generation so `"none"` emits `{ thinking: { type: "disabled" } }` and non-`"none"` efforts emit `reasoning_effort` / `reasoningEffort`.
   - Routed `@ai-sdk/openai-compatible` `request.body.thinking` in `SessionRunnerModel.fromCatalogModel` through `providerOptions.openaiCompatible.thinking` and lowered it explicitly in `packages/llm/src/protocols/openai-chat.ts` so `PROTOCOL_BODY_OVERLAY_DENYLIST` remains intact for Anthropic while DeepSeek `"none"` serializes `{ thinking: { type: "disabled" } }` onto the wire JSON body.
4. **Composer model-switch variant isolation**:
   - Added `selectVariantOnModelChange` in `packages/app/src/context/model-variant.ts` and used it in both `prompt-model-selection.ts` and `local.tsx` so switching models clears the previous model's transient variant.
5. **Codegen & HttpApi coverage**:
   - Regenerated `packages/client` and `packages/sdk/js`, verified idempotency, and added `httpapi-exercise` scenarios for `DELETE /provider/{providerID}`, `GET /api/provider/custom`, and `POST /api/provider/{providerID}/custom/disconnect`.
6. **Follow-up review fixes (2026-12-08)**:
   - **Preserve V2 custom headers on edit/reconnect**: exposed non-sensitive `headerNames` on `SavedCustom`, preserved stored headers in `CustomProviders.save` when `definition.headers` is omitted during replace/reconnect while treating `headers: {}` as an explicit clear, added a preserved-header notice + explicit Clear action in `DialogCustomProvider`, and skipped renderer-side probing when secret saved headers reside only on the server.
   - **Enforce auth requirement on V2 reconnect**: kept `useStoredKey` intact in `CustomProviders.disconnect` (only clearing credentials and marking `disconnected: true`), rejected empty-key reconnects for key-authenticated providers with HTTP 400 (`InvalidRequestError`) and form validation while keeping keyless providers reconnectable without a key.
   - **Honor V1 `disabled_providers` and manage legacy config-based custom providers natively in V2**: added `disabled` to `ConfigProvider.Info`, migrated V1 `disabled_providers`/`enabled_providers` in `ConfigMigrateV1.migrate`, applied `provider.disabled` in `ConfigProviderPlugin`, exposed legacy `apexo.json`/`apexo.jsonc` custom providers directly through V2 `GET /api/provider/custom`, `PUT /api/provider/:id/custom`, `POST /api/provider/:id/custom/disconnect`, and `DELETE /api/provider/:id/custom` (so Electron Desktop native V2 sidecars never depend on V1 `/global/config` or `/provider/:id`), preserved existing legacy model metadata (`limit`, `capabilities` including `tools` and multimodal inputs, `cost`, `family`, `time`, `api.id`, `request`) when overriding a legacy provider in `ImportedProviderPlugin`, and restricted legacy header fallback strictly to first-time migration (before a SQLite row exists) so explicitly cleared headers stay cleared across subsequent saves.
   - **Server-side API key verification with merged saved headers**: added `CustomProviders.probeCustomProvider` and ran it inside `provider.importCustom` whenever an `apiKey` is supplied, merging hidden server-stored or legacy headers before probing so invalid keys are rejected with HTTP 400 before persisting or reconnecting.
   - **Preserve `"none"` (thinking disabled) on live DeepSeek discovery**: added shared `deepSeekEffortLevels` so live `effort.supported_levels` (`low`/`high`/`max`) retains `"none"` (`{ thinking: { type: "disabled" } }`) in both V1 and V2.

### Verification

- `bun turbo typecheck --concurrency=2` — 21/21 packages pass.
- `cd packages/apexo && bun test test/provider/custom-provider.test.ts test/provider/deepseek.test.ts test/provider/models-dev-variants.test.ts test/provider/xai-explicit-chat.test.ts test/provider/provider.test.ts test/provider/transform.test.ts test/session/llm-openai-chat-deepseek.test.ts test/server/httpapi-config.test.ts` — 688/688 pass (1690 assertions).
- `cd packages/apexo && bun run script/httpapi-exercise.ts --mode coverage --fail-on-missing --fail-on-skip` — 369/369 pass, missing=0.
- `cd packages/apexo && bun run script/httpapi-exercise.ts --mode auth --fail-on-missing --fail-on-skip` — 369/369 pass, missing=0.
- `cd packages/apexo && bun run script/httpapi-exercise.ts --mode effect --include provider` — 15/15 pass, missing=0.
- `cd packages/app && bun test --conditions=browser --preload ./happydom.ts src/context/sync.test.ts src/context/model-variant.test.ts src/utils/check-updates.test.ts` — 13/13 pass.
- `cd packages/app && bun test --conditions=browser --preload ./happydom.ts -t "custom provider (saves|only marks|edit helpers|connecting)" src/components/dialog-custom-provider-form.test.ts` — 3/3 pass.
- `cd packages/app && bun run build` — production Vite build succeeds cleanly.
- `packages/client` and `packages/sdk/js` regeneration idempotency verified (SHA-1 identical before and after re-running codegen).
