#!/usr/bin/env bun

import { Script } from "@apexo/script"
import path from "path"
import { fileURLToPath } from "url"

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const dir = path.resolve(__dirname, "..")

process.chdir(dir)

const generated = await import("./generate.ts")
const workflowWorker = "workflow-js-worker.mjs"

await Bun.build({
  target: "node",
  entrypoints: ["./src/node.ts"],
  outdir: "./dist/node",
  format: "esm",
  sourcemap: "linked",
  external: ["jsonc-parser", "@lydell/node-pty"],
  define: {
    APEXO_MODELS_DEV: generated.modelsData,
    APEXO_VERSION: `'${Script.version}'`,
    APEXO_CHANNEL: `'${Script.channel}'`,
    APEXO_WORKFLOW_JS_WORKER_FILENAME: JSON.stringify(workflowWorker),
  },
  files: {
    "apexo-web-ui.gen.ts": "",
  },
})

await Bun.build({
  target: "node",
  entrypoints: ["./src/cli/workflow-js-worker.ts"],
  outdir: "./dist/node",
  format: "esm",
  naming: workflowWorker,
})

console.log("Build complete")
