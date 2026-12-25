# BUG-20261225-003 — Missing Node tracing peer in a clean CLI build

**Scope.** Core telemetry and bundling the macOS ARM64 CLI. Fixed after one observed failure.

**Observed and expected.** Typechecking passed, but the CLI bundler could not resolve `@opentelemetry/sdk-trace-node` from Effect's `NodeSdk.js`. A fresh install should build the CLI and support tracing when an OTLP endpoint is configured.

**Reproduction.** With the tracing SDK removed from all workspace manifests, regenerate the lockfile and install in a clean checkout. Set `MODELS_DEV_API_JSON` to the absolute path of `packages/apexo/test/tool/fixtures/models-api.json`. Run `bun run build --single --skip-install` in `packages/apexo`.

**Cause and fix.** The Node adapter in `@effect/opentelemetry` imports the SDK even though its package metadata marks the peer optional. Removing the old CLI declaration left no workspace supplying it. Core now declares version `2.6.1` alongside its telemetry dependencies.

**Verification.** A fresh `bun install --frozen-lockfile` and the same build passed. The compiled CLI returned its version and help. In `packages/core`, running `tracingLayer()` from `src/observability/otlp.ts` with a loopback `OTEL_EXPORTER_OTLP_ENDPOINT` returned a layer distinct from `Layer.empty`. This checks module loading without sending telemetry.
