# BUG-20261203-004 Desktop bundle omits the JavaScript workflow worker

## Scope and reproduction

In a built Desktop app with its default sidecar, validate a JavaScript workflow containing `return 42;`. The handler returned HTTP 400 because the workflow worker module was missing from the sidecar chunk directory. The workflow should validate and execute in the bundled app.

## Root cause and fix

The Node build bundled the server without its JavaScript worker, so the bundled server tried to load the source-relative `js-worker.ts`. The Node build now emits a standalone ESM worker and the Desktop build copies it beside the server chunk. The worker keeps the existing isolated environment and JavaScript sandbox.

## Verification

`bun test test/workflow/js-workflow.test.ts` passed from `packages/apexo`. The rebuilt Electron sidecar accepted valid JavaScript, returned a diagnostic for invalid syntax, and completed a workflow with its expected return value. The macOS arm64 app package also completed and its Electron executable loaded the worker from `app.asar`.
