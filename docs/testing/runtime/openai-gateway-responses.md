# OpenAI gateway model compatibility

## BUG-20261203-005 Custom providers could only send Chat Completions

Import `gpt-5.6-terra` from an OpenAI-compatible gateway that lists it at `GET /v1/models`. The model appears in the picker. The first Desktop prompt previously failed because the custom-provider form always selected the Chat Completions adapter. The gateway accepts Chat requests when neither token-cap field is present. With either `max_tokens` or `max_completion_tokens`, it returned HTTP 500 with an upstream `unsupported_parameter` error for `max_tokens`. Its Responses endpoint accepted `max_output_tokens` and returned `response.completed`.

The first fix added a **Responses API** selection that saves `@ai-sdk/openai`, keeps the configured model ID, and probes `/responses` if model listing returns HTTP 404. Both settings layouts recognize the Responses adapter as a custom provider so the disable and reconnect flow applies.

`bun run test:unit` passed from `packages/app`, including both form configurations. A production Desktop build imported the real provider, selected the model, and displayed and persisted two replies. The generated Client, legacy SDK, native mini TUI, and compatibility fullscreen TUI also returned real replies through Responses. The fullscreen run used an environment-based credential. A direct gateway function call and function-result round trip completed.

### Mixed provider routing

Import `gpt-5.6-terra`, `gpt-5.6-sol`, and `gpt-5.6-luna` together with the Chat adapter and send capped requests. On December 3, one test gateway returned the following results for a cap of 64 tokens.

| Upstream model ID | Chat `max_tokens` | Chat `max_completion_tokens` | Responses `max_output_tokens` |
| --- | --- | --- | --- |
| `gpt-5.6-terra` | HTTP 500, `unsupported_parameter` | HTTP 500, `unsupported_parameter` | HTTP 200 |
| `gpt-5.6-sol` | HTTP 200 | HTTP 200 | HTTP 200 |
| `gpt-5.6-luna` | HTTP 200 | HTTP 200 | HTTP 200 |

The same key returned HTTP 403 for `gpt-5.4-responses`, `gpt-5.5-responses`, and `gpt-oss-20b`. Their parameter support on this gateway remains unverified.

The [compatibility list](../../../packages/core/src/provider/openai-responses-models.ts) applies to the official OpenAI API and matches the exact upstream ID. It covers documented Pro models and the o3 models that reject legacy `max_tokens`. The output limit uses `max_output_tokens` on Responses. [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) · [OpenAI Responses](https://developers.openai.com/api/reference/resources/responses/methods/create) · [OpenAI model documentation](https://developers.openai.com/api/docs/models/all)

**Automatic** is the default in the custom-provider form. An explicit per-model adapter takes precedence. Use **Chat Completions** or set `options.autoResponses` to `false` to turn off automatic routing for the provider. Use **Responses API** to route every model in that provider through Responses.

This `apexo.json` example selects Responses for Terra on a custom gateway. Sol and Luna inherit the provider's Chat adapter. Use your own base URL and reference the API key through the environment or the provider credential store.

```json
{
  "provider": {
    "my-gateway": {
      "name": "My Gateway",
      "npm": "@ai-sdk/openai-compatible",
      "env": ["GATEWAY_API_KEY"],
      "options": { "baseURL": "https://gateway.example.com/v1" },
      "models": {
        "gpt-5.6-terra": {
          "name": "gpt-5.6-terra",
          "provider": { "npm": "@ai-sdk/openai" }
        },
        "gpt-5.6-sol": { "name": "gpt-5.6-sol" },
        "gpt-5.6-luna": { "name": "gpt-5.6-luna" }
      }
    }
  },
  "model": "my-gateway/gpt-5.6-terra"
}
```

An isolated run sent real requests through both runtimes with a cap of 128 tokens. Terra returned a reply through Responses and Sol returned a reply through Chat Completions in both runtimes.

## BUG-20261203-006 Built-in OpenAI routing overrode custom gateway settings

Configure the same gateway explicitly under the `openai` provider ID. With `@ai-sdk/openai-compatible`, the compatibility runner called `sdk.responses()` on a Chat-only SDK and failed before inference. With `@ai-sdk/openai` on a prerelease build, the built-in WebSocket rollout selected WebSockets for the custom origin. On this gateway the conversation repeatedly reached an unknown finish while the native Client completed over HTTP.

The compatibility loader now honors the selected SDK. The default WebSocket rollout applies to the official OpenAI origin and custom origins use HTTP. The existing explicit WebSocket opt-in still works for custom origins. Live legacy and native Client requests succeeded with both explicitly configured adapters under the `openai` ID. `bun test --timeout 30000 test/provider/provider.test.ts test/plugin/openai-ws.test.ts test/plugin/openai-rollout.test.ts` exercises the adapter routing and WebSocket behavior.

## BUG-20261203-007 Gateway parameter rejection triggered repeated identical calls

Send a capped Chat Completions request to the same gateway. The compatibility runner previously treated the wrapping HTTP 500 as transient and retried the rejected payload. A response that explicitly reports `unsupported_parameter` now ends the attempt with the original error. `bun test --timeout 30000 test/session/retry.test.ts` exercises this case and transient 5xx retries. The live compatibility runner made one attempt and surfaced the upstream error after the change.

## BUG-20261203-008 A test gateway address was embedded in the project

The first automatic routing policy included the live test endpoint in the runtime list, a provider fixture, and an example configuration. The test endpoint should be supplied through local provider configuration. The built-in list now covers documented models on the official OpenAI endpoint. The mixed gateway example uses a placeholder URL and selects Responses per model.

`bun test --only-failures --timeout 30000 test/provider/provider.test.ts` passed 93 tests from `packages/apexo`. Both catalogs preserved automatic routing for an official model and explicit Responses selection for a custom gateway model. The native request assertions verified the corresponding output cap fields. A search of the tracked files found zero references to the test hostname.

Typechecking, both generated-code checks, and all three HTTP API modes passed. The first local full unit run reported a broken pipe in the TUI test and a scheduler call-count failure. Batch 2 passed on its own. Batch 11 passed the scheduler test on retry and reported a broken pipe in a separate Rust search test. A focused run of all three affected files passed six tests. The initial failure causes remain unconfirmed.
