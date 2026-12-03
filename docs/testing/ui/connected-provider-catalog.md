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
