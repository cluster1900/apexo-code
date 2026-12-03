# Connecting a custom provider in an open project

## BUG-20261203-010 — Valid credentials rejected in Electron

On macOS, open Settings → Providers → Custom in the production Electron renderer, enter a valid OpenAI-compatible provider and select Automatic. The authenticated catalog probe timed out for both live providers. The renderer reported a credential failure before saving. Direct requests and the same providers in Chrome succeeded.

The form conflated a browser transport failure with an HTTP rejection. Its second opaque browser request could not verify credentials. The preflight now distinguishes a readable HTTP error from a failed browser transport. A catalog 404 probes the configured inference protocol. A transport failure allows saving and the server uses the configured credentials for inference. HTTP 401 and 403 still fail verification.

The focused form test uses real loopback HTTP responses and interrupted connections. Both live providers were saved, selected and used to answer in the Electron window. The same flow passed in the web app.

## BUG-20261203-011 — A saved provider could remain excluded

Configure an explicit provider allowlist, open the same form, connect a new provider and reopen the model picker. Saving succeeded and the provider appeared in stored configuration, but the effective catalog excluded it. Connecting it should make its models selectable.

The form used to write only the provider definition and the disabled list. It now adds the selected provider to an existing allowlist, removes its own disabled entry when present and preserves other entries. A setup without an allowlist continues to discover providers normally. The form regression exercises all three states. Switching between the two imported models worked in one live conversation in both UIs.

## BUG-20261203-012 — Native catalog kept the previous configuration

Warm the native provider list for a project, then change provider configuration through the global compatibility API. Immediately read the native list in the same project. Before the fix, a new Location could see the added providers while the already-open project continued returning its original catalog.

Native Location services cached their provider graph independently of compatibility instance disposal. The configuration handler now invalidates the cached native Locations before acknowledging a change to providers, the allowlist or the disabled list. New requests see the updated graph while already-acquired scopes can finish. The HTTP regression covers the first native read after a write in a previously warm Location. Both production UIs then discovered both providers without restarting the application.

Run `bun run test:unit` in `packages/app` and `bun test test/server/httpapi-config.test.ts test/server/httpapi-control-plane.test.ts` in `packages/apexo`. These suites passed as part of the [dual-provider acceptance run](../desktop-cli/2026-12-03-dual-provider.md).

## BUG-20261203-019 — The standalone native server could not import a provider from the UI

Start the standalone native server with an empty provider configuration. Open a project in Chrome or Electron and submit the custom provider form. The form called the compatibility authentication and configuration routes, which returned HTTP 404. Configuring the same models in a file and connecting their credentials through the native API allowed real conversations. The form should also make a saved model immediately available in the open project.

The native protocol had no operation for saving the provider definition. Both forms now use the server's negotiated protocol. The native import stores the definition and its credential in one transaction and refreshes integration and model catalogs in open projects. The client can retry an identical import and remove the provider and its credential through the native API. Provider and model catalog responses omit imported request headers.

In `packages/apexo`, `bun test test/server/httpapi-config.test.ts test/server/httpapi-control-plane.test.ts` passed. It covered two warm projects, simultaneous retries, conflicting definitions, duplicate model IDs, header-only providers, catalog visibility and removal. In both production renderers, start from an empty catalog, import one live model from onboarding and a second from Settings, use both in a single conversation, reload, disconnect both in Settings and import the first again. All steps passed. The generated Promise and Effect clients also imported providers. Both models read fresh, unique file contents after restarting the standalone server with the same database.

## BUG-20261203-020 — The native composer sent a prompt to the previous model

In an existing standalone native session, select a second model in the composer and send a prompt. Both Chrome and Electron displayed the new selection and delivered an answer, but the persisted assistant record identified the previous model. The responder should match the provider and model the user selected.

The native prompt adapter dropped the composer's model, variant and agent when converting an input to the native admission payload. Native sessions store those selections separately from admitted input. The adapter now reads the session, applies changed selections and waits for acknowledgement before submitting the prompt. Native slash commands carry the same selection through to admission.

In `packages/app`, `bun run test:unit` passed all 126 tests. The wire regression checks the order and payload of the switch requests, verifies that matching selections skip the writes, and confirms a rejected switch prevents submission. In separate Chrome and Electron profiles, Terra and MiniMax each read a different file in the same session. Both persisted assistant records identified the selected provider and model, and both answers were visible after reload.
