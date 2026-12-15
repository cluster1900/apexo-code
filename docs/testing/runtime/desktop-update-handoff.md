# BUG-20261215-002 Desktop update downloads failed at GitHub redirects

## Scope and reproduction

In the Electron main process, run the updater against a newer stable GitHub
release with a matching Desktop asset. Use the packaged app's network adapter
and a fresh update directory. With Electron 42.3.3 and the v1.3.4 release,
the API returned 200 but the first checksum redirect failed with
`Redirect was cancelled`. The updater should follow each approved HTTPS hop,
verify both files, and present the verified version for installation.

## Cause and fix

Electron's `net.fetch` cancelled the manual redirect before the updater could
read the Location header. The controller now uses the main process's Node
fetch implementation, which exposes the redirect for validation. Each
intermediate response body is cancelled and incomplete requests are aborted
during cleanup. The host allowlist, size checks, and digest checks remain in
effect.

## Related lifecycle defects found in the same review

- **BUG-20261215-003, lost notifications.** Subscribe the persistent watcher,
  open Settings, run a manual check, then dispose both temporary listeners.
  The main process has one stream per window, but each listener previously
  disconnected it on disposal. The preload now releases the stream only when
  the last local listener leaves.
- **BUG-20261215-004, stale install action.** Leave a ready toast open while
  a check replaces the staged version. Clicking the old toast previously
  installed whichever file was current. Both UI actions now send the displayed
  version through IPC. Installation waits for an active check, requires that
  exact ready version, and excludes further checks during handoff.
- **BUG-20261215-005, cache ownership.** Point the updates directory at an
  unrelated directory with a symlink and place a matching version directory
  there. A cache miss could remove that directory before rejecting the root.
  Cleanup, replacement, and purge now validate the root before removal.
  Version pruning leaves unrelated directories alone.
- **BUG-20261215-006, installer startup.** Try an absent helper executable.
  Launch previously stopped sidecars and requested quit without waiting for
  the asynchronous spawn result. The app now waits for OS confirmation before
  stopping sidecars and quitting. All three helpers also abort if the app
  remains alive at the end of their wait.

## Verification

- In `packages/desktop`, `bun test` passed 36 tests and `bun typecheck` passed.
  Coverage includes a real HTTP redirect, response cleanup, shared listener
  lifetime, stale actions, a redirected cache root, a missing executable,
  macOS bundle replacement, and a Linux AppImage swap.
- In `packages/app`, `bun run test:unit` passed 143 tests, including the
  version supplied by the install action.
- A separate Electron 42.3.3 process used a temporary profile to check from
  1.3.3, download the 156,441,290-byte official v1.3.4 macOS arm64 ZIP,
  verify the GitHub and SHA256SUMS digests, and recheck before handoff.
  The detached helper replaced a temporary app with relaunch disabled.
  Its Info.plist reported `com.apexolab.desktop` and `1.3.4`.
- A hidden sandboxed Electron window using the built preload still observed
  `checking` and `ready` after temporary subscribers left. Removing the last
  watcher released the stream. Windows handoff was tested at the process
  boundary without running NSIS on a Windows machine.
- With a live parent process held open for the full wait period, both the
  macOS and AppImage shell helpers exited with code 10 and left the original
  target unchanged.
