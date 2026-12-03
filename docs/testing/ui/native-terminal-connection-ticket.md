# BUG-20261203-018 — An authenticated native terminal opened without a working shell

The shared Web and Desktop terminal created and resized a PTY on a native V2 server, but the WebSocket failed to connect. The first reproduction used the built web app in Chrome. The server accepted PTY creation and resize, the renderer skipped the ticket request, and the server refused the upgrade. The user should be able to type and see the shell execute in the selected project.

## Reproduction

1. Start the native preview CLI with `serve --register` in an isolated profile. Connect the built app to the authenticated service and open a session in a writable project.
2. Open **Toggle terminal**. Observe the PTY creation, ticket request and WebSocket handshake separately.
3. In the terminal, type `echo first > pty-check.txt`. Read the file from outside the app and confirm its exact contents.
4. Interrupt only the WebSocket with close code 1012. Leave the server and PTY running. Type a second command after the connection returns and verify its output on disk.

## Cause and fix

The component requested a single-use ticket only for the V1 protocol. Browser WebSockets cannot set the REST client's Authorization header. Each initial connection and reconnect now requests a fresh ticket from the selected protocol's endpoint. The V2 request includes the project location and reads the nested ticket. The V1 request uses the compatibility response and retains the fallback for older servers without a ticket endpoint.

## Verification

- In `packages/app`, `bun run test:unit` passed all 126 tests. The two new cases exercise the actual generated SDK over loopback HTTP and check the request method, ticket header, directory, response shape, WebSocket URL and error handling. `bun typecheck` and `bun run build` passed.
- In `packages/desktop`, `bun run build` passed. On macOS arm64 the built Electron renderer connected to both its authenticated compatibility sidecar and a separately configured authenticated native server. Both ticket requests returned 200, both handshakes returned 101, and commands typed in each terminal produced the expected bytes in the corresponding project. No uncaught renderer errors occurred.
- Chrome exercised the built web app with each authenticated protocol. Both first connections and both reconnects wrote the expected files. After a forced disconnect, each server received a second ticket request for the same PTY and accepted a distinct ticket.

The [acceptance matrix](../desktop-cli/2026-12-03-dual-provider.md) covers the other renderer and model-backed flows.
