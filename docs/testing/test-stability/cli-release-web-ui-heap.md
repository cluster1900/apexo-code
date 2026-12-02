# BUG-20261202-014 — CLI release build exhausted the Node heap

- Scope covers the macOS CLI release job when it builds the embedded Web UI.
- The build exited with signal SIGABRT after Vite reached the runner's roughly 2 GB Node heap limit. The CLI embed step must produce the same Web UI assets that a regular App build produces. [Failed CLI release job](https://github.com/cluster1900/apexo-code/actions/runs/46848047424/job/143349323105)
- Reproduce by running `bun run build --skip-install` from `packages/apexo` in the release job with its staged workflow interpreter artifacts and default Node heap.
- The CLI build launches a Node-based Vite build. The release step now gives that subprocess the same 6144 MiB heap limit used for Desktop packaging.
- Verification passed from `packages/app` with `NODE_OPTIONS=--max-old-space-size=6144 APEXO_CHANNEL=latest bun run build --outDir <output-directory>`. The build produced a nonempty `index.html`. The release workflow parsed and its CLI heap setting matched the Desktop job.
