# BUG-20261203-002 Native model picker hides models with an unknown release date

## Scope and reproduction

Connect Desktop to a native Apexo server that lists a configured MiniMax-M3.1-Flash model with `time.released` set to `0`. In a profile with no visibility override for that model, open the composer model picker and search for its exact ID. The picker showed “No model results” even though the server catalog and the composer could identify the model. The picker should show selectable configured models with unknown release dates by default.

## Root cause and fix

The native catalog adapter converted `0`, the sentinel for an unknown date, to `1970-01-01`. The picker treated that as a known old release and hid the model. The adapter now emits an empty release date for the sentinel, which matches the compatibility catalog and preserves the picker's existing handling of unknown dates.

## Verification

`bun test src/utils/native-agent-catalog.test.ts` passed from `packages/app` with an assertion for the sentinel. The rebuilt Desktop connected to the native server with an empty visibility store, found and selected the model by its exact ID, and displayed its real MiniMax reply.
