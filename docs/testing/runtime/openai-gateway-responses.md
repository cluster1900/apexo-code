# OpenAI gateway model compatibility

## BUG-20261203-005 Custom providers could only send Chat Completions

Import `gpt-5.6-terra` from an OpenAI-compatible gateway that lists it at `GET /v1/models`. The model appears in the picker. The first Desktop prompt previously failed because the custom-provider form always selected the Chat Completions adapter. The gateway accepts Chat requests when neither token-cap field is present. With either `max_tokens` or `max_completion_tokens`, it returned HTTP 500 with an upstream `unsupported_parameter` error for `max_tokens`. Its Responses endpoint accepted `max_output_tokens` and returned `response.completed`.

Select **Responses API** in the custom-provider form for this gateway. The form saves `@ai-sdk/openai`, keeps the exact configured model ID, and uses `/responses` for the connectivity probe if model listing returns HTTP 404. The form defaults to Chat Completions. Both settings layouts recognize the Responses adapter as a custom provider so the existing disable and reconnect flow applies.

The same configuration can be written in `apexo.json`. Reference the key through the environment or save it with the provider credential store.

```json
{
  "provider": {
    "legend-gateway": {
      "name": "Legend Gateway",
      "npm": "@ai-sdk/openai",
      "env": ["LEGEND_GATEWAY_API_KEY"],
      "options": { "baseURL": "https://gateway.example.invalid/v1" },
      "models": { "gpt-5.6-terra": { "name": "gpt-5.6-terra" } }
    }
  },
  "model": "legend-gateway/gpt-5.6-terra"
}
```

`bun run test:unit` passed from `packages/app`, including both form configurations. A production Desktop build imported the real provider, selected the model, and displayed and persisted two replies. The generated Client, legacy SDK, native mini TUI, and compatibility fullscreen TUI also returned real replies through Responses. The fullscreen run used the environment-based credential shown above. A direct gateway function call and function-result round trip completed.

## BUG-20261203-006 Built-in OpenAI routing overrode custom gateway settings

Configure the same gateway explicitly under the `openai` provider ID. With `@ai-sdk/openai-compatible`, the compatibility runner called `sdk.responses()` on a Chat-only SDK and failed before inference. With `@ai-sdk/openai` on a prerelease build, the built-in WebSocket rollout selected WebSockets for the custom origin. On this gateway the conversation repeatedly reached an unknown finish while the native Client completed over HTTP.

The compatibility loader now honors the selected SDK. The default WebSocket rollout applies to the official OpenAI origin and custom origins use HTTP. The existing explicit WebSocket opt-in still works for custom origins. Live legacy and native Client requests succeeded with both explicitly configured adapters under the `openai` ID. `bun test --timeout 30000 test/provider/provider.test.ts test/plugin/openai-ws.test.ts test/plugin/openai-rollout.test.ts` exercises the adapter routing and WebSocket behavior.

## BUG-20261203-007 Gateway parameter rejection triggered repeated identical calls

Send a capped Chat Completions request to the same gateway. The compatibility runner previously treated the wrapping HTTP 500 as transient and retried the rejected payload. A response that explicitly reports `unsupported_parameter` now ends the attempt with the original error. `bun test --timeout 30000 test/session/retry.test.ts` exercises this case and transient 5xx retries. The live compatibility runner made one attempt and surfaced the upstream error after the change.
