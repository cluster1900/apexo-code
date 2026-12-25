# Workspace dependency audit

Compared with `441d05b2`, the root and 23 Bun workspaces now resolve **50 fewer external packages**. Of those, 21 were declared directly and 29 were transitive only. The lockfile dropped 68 distinct package/version pairs and added none.

| Measure | Before | After |
| --- | ---: | ---: |
| External declarations across manifests | 427 | 319 |
| Distinct external names declared directly | 181 | 151 |
| External names present only transitively | 896 | 876 |
| All external names in the lockfile | 1,077 | 1,027 |
| Distinct external package/version pairs | 1,216 | 1,148 |

The declaration count includes runtime, development, optional and peer dependencies. It counts a dependency once for each workspace and section declaring it. The other rows deduplicate names or resolved versions from `bun.lock`, excluding workspace links. Peer contexts can create multiple lockfile entries for one version. These figures cover the Bun graph only.

## Replacements

| Removed package | Replacement and compatibility |
| --- | --- |
| `remeda` | Array methods, maps, sets, Node equality checks and a small merge for TUI config. Later arrays replace earlier ones. |
| `solid-list` | The filtered list owns selection, arrow wrapping, Ctrl+N/P, Home, End and Tab navigation. |
| `xdg-basedir` | Core reads the four XDG overrides and falls back to the user's home directory. |
| `gray-matter` | Core handles Markdown fences and serializes agent files. It uses the already resolved `yaml` parser for YAML and supports JSON. Executable headers are rejected. |
| `electron-store` | The main process reads the existing extensionless JSON files, treats dotted keys literally and renames a flushed sibling file into place on writes. |
| `electron-window-state` | Electron supplies normal bounds and display geometry. The existing per-window files retain size, position, maximized and fullscreen state. |
| `clipboardy` | Native commands handle text. macOS uses `pbcopy` and `pbpaste`, Linux needs `wl-clipboard`, `xclip` or `xsel`, Windows and WSL can use PowerShell, and Termux uses its clipboard commands. Bundled helper binaries are gone. Terminal OSC 52 copy and image handling remain. |

Build scripts use Bun's semver support. CLI and TUI code use Node's VT control character stripping, and CLI MIME lookup delegates to Core. Other consumers still require the underlying semver, ANSI or MIME packages.

## Other removals

Fourteen unused direct packages also left the graph. These were `@solid-primitives/active-element`, `@solid-primitives/audio`, `@solid-primitives/bounds`, `@solid-primitives/scroll`, `@solid-primitives/timer`, `@solid-primitives/websocket`, `@valibot/to-json-schema`, `decimal.js`, `partial-json`, `sury`, `ulid`, `vscode-languageserver-types`, `why-is-node-running` and `zod-openapi`.

The following 29 transitive packages lost their last consumer.

- `@isaacs/balanced-match`, `@isaacs/brace-expansion`, `atomically`, `conf`, `debounce-fn`, `dot-prop`, `esprima`, `execa`, `extend-shallow` and `human-signals`
- `is-extendable`, `is-stream`, `is64bit`, `kind-of`, `merge-stream`, `mimic-fn`, `mimic-function`, `npm-run-path`, `onetime` and `section-matter`
- `strip-bom-string`, `strip-final-newline`, `stubborn-fs`, `stubborn-utils`, `system-architecture`, `tagged-tag`, `uint8array-extras`, `valibot` and `when-exit`

Ten former direct dependencies remain transitively through other consumers. They are `@ai-sdk/provider-utils`, `@effect/platform-node-shared`, `@shikijs/transformers`, `@standard-schema/spec`, `@types/babel__core`, `@types/ws`, `chokidar`, `motion-dom`, `motion-utils` and `ws`. Moving `yaml` from transitive to direct accounts for the remaining change in the direct count.

## Retained dependencies

The review covered imports, conditional exports, build scripts, package binaries, optional peers, tests and platform packaging. The runtime frameworks, provider SDKs, package installer, parsers, HTML sanitizer, native filesystem watchers and terminal bindings still have active consumers. Reimplementing their protocols or platform behavior would require separate compatibility work. In particular, [Effect's Node tracing adapter](../testing/build/node-tracing-peer.md) imports an optional peer that a source-only scan misses.

To verify the graph, compare each revision's `bun.lock` using the first element of each `packages` value as the resolved identity. Remove workspace links, deduplicate the identities, and split each at its last `@` to compare names. Intersect the missing names with the old workspace declarations to distinguish direct and transitive removals. Check a fresh checkout with `bun install --frozen-lockfile` before testing the builds.
