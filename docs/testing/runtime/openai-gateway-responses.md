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

The [compatibility list](../../../packages/core/src/provider/openai-responses-models.ts) matches exact upstream model IDs for OpenAI-compatible providers with a configured HTTP(S) base URL. It selects Responses on that same endpoint and sends the output cap as `max_output_tokens`. The list includes Terra based on the gateway results above, OpenAI o3 and Pro entries based on their documented API support, and the documented Grok 4.20 Multi-Agent IDs and aliases. xAI documents Responses for this variant and limits its tools to built-in tools and remote MCP. [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) · [OpenAI model documentation](https://developers.openai.com/api/docs/models/all) · [Grok Multi-Agent guide](https://docs.grok.com/developers/model-capabilities/text/multi-agent) · [Grok model IDs](https://docs.grok.com/developers/models/grok-4.20-multi-agent-0309)

**Automatic** is the default in the custom-provider form. An explicit per-model adapter takes precedence. Use **Chat Completions** or set `options.autoResponses` to `false` to turn off automatic routing for the provider. Use **Responses API** to route every model in that provider through Responses.

This `apexo.json` example uses automatic routing for Terra on a custom gateway. Sol and Luna inherit the provider's Chat adapter. Set the gateway base URL in your local configuration and reference its API key through the environment or the provider credential store.

```json
{
  "provider": {
    "my-gateway": {
      "name": "My Gateway",
      "npm": "@ai-sdk/openai-compatible",
      "env": ["GATEWAY_API_KEY"],
      "options": { "baseURL": "https://gateway.example.com/v1" },
      "models": {
        "gpt-5.6-terra": { "name": "gpt-5.6-terra" },
        "gpt-5.6-sol": { "name": "gpt-5.6-sol" },
        "gpt-5.6-luna": { "name": "gpt-5.6-luna" }
      }
    }
  },
  "model": "my-gateway/gpt-5.6-terra"
}
```

An earlier isolated run used an explicit per-model Responses adapter for Terra and sent real requests through both runtimes with a cap of 128 tokens. Terra returned a reply through Responses and Sol returned a reply through Chat Completions in both runtimes.

## BUG-20261203-006 Built-in OpenAI routing overrode custom gateway settings

Configure the same gateway explicitly under the `openai` provider ID. With `@ai-sdk/openai-compatible`, the compatibility runner called `sdk.responses()` on a Chat-only SDK and failed before inference. With `@ai-sdk/openai` on a prerelease build, the built-in WebSocket rollout selected WebSockets for the custom origin. On this gateway the conversation repeatedly reached an unknown finish while the native Client completed over HTTP.

The compatibility loader now honors the selected SDK. The default WebSocket rollout applies to the official OpenAI origin and custom origins use HTTP. The existing explicit WebSocket opt-in still works for custom origins. Live legacy and native Client requests succeeded with both explicitly configured adapters under the `openai` ID. `bun test --timeout 30000 test/provider/provider.test.ts test/plugin/openai-ws.test.ts test/plugin/openai-rollout.test.ts` exercises the adapter routing and WebSocket behavior.

## BUG-20261203-007 Gateway parameter rejection triggered repeated identical calls

Send a capped Chat Completions request to the same gateway. The compatibility runner previously treated the wrapping HTTP 500 as transient and retried the rejected payload. A response that explicitly reports `unsupported_parameter` now ends the attempt with the original error. `bun test --timeout 30000 test/session/retry.test.ts` exercises this case and transient 5xx retries. The live compatibility runner made one attempt and surfaced the upstream error after the change.

## BUG-20261203-008 A test gateway address was embedded in the project

The first automatic routing policy included the live test endpoint in the runtime list, a provider fixture, and an example configuration. A follow-up restricted automatic routing to the official endpoint, which left Terra on Chat Completions when imported through a gateway. To reproduce, configure Terra by its upstream ID or a local alias with `id: "gpt-5.6-terra"`, then send a capped request using the provider's default compatible adapter. The expected request uses Responses on the configured base URL. The runtime list now stores only upstream IDs, and the fixtures and example use placeholder domains.

`bun test --only-failures --timeout 30000 test/provider/provider.test.ts` passed 93 tests from `packages/apexo`. It exercises two placeholder gateways, exact upstream ID matching, local model aliases, explicit Chat overrides, and the provider-level opt-out. It checks adapter selection in both catalogs and verifies the configured base URLs and output cap fields on native routes. Sol, Luna, and MiniMax keep their Chat Completions routes. The Grok fixture verifies routing and request shape.

`bun run test:unit` passed 122 App tests. `bun turbo typecheck --concurrency=2` passed all 21 tasks. The tracked files and the PR diff contain zero references to the private test hostname or test credentials.

`GITHUB_ACTIONS=false bun turbo test --concurrency=2` passed all 18 Apexo batches. `bun run check:generated` passed in `packages/client` and `packages/sdk/js`. `bun run test:httpapi` passed 364 checks in each of the coverage, auth, and effect modes.

The earlier endpoint-removal patch passed typechecking, both generated-code checks, and all three HTTP API modes. Its first local full unit run reported a broken pipe in the TUI test and a scheduler call-count failure. Batch 2 passed on its own. Batch 11 passed the scheduler test on retry and reported a broken pipe in a separate Rust search test. A focused run of all three affected files passed six tests. The initial failure causes remain unconfirmed.
