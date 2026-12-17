import { LSP } from "@apexo/core/lsp"
import { Effect } from "effect"
import { fileURLToPath } from "node:url"
import { CliError, effectCmd } from "../../effect-cmd"
import { cmd } from "../cmd"
import { EOL } from "os"

export const LSPCommand = cmd({
  command: "lsp",
  describe: "LSP debugging utilities",
  builder: (yargs) =>
    yargs.command(DiagnosticsCommand).command(SymbolsCommand).command(DocumentSymbolsCommand).demandCommand(),
  async handler() {},
})

const DiagnosticsCommand = effectCmd({
  command: "diagnostics <file>",
  describe: "get diagnostics for a file",
  builder: (yargs) => yargs.positional("file", { type: "string", demandOption: true }),
  handler: Effect.fn("Cli.debug.lsp.diagnostics")(function* (args) {
    const lsp = yield* LSP.Service
    const out = yield* lsp.diagnose([{ file: args.file }])
    process.stdout.write(JSON.stringify(out ?? {}, null, 2) + EOL)
  }),
})

export const SymbolsCommand = effectCmd({
  command: "symbols <query>",
  describe: "search workspace symbols",
  builder: (yargs) => yargs.positional("query", { type: "string", demandOption: true }),
  handler: Effect.fn("Cli.debug.lsp.symbols")(function* (args) {
    yield* Effect.logInfo("symbols")
    const lsp = yield* LSP.Service
    const results = yield* lsp
      .execute({ operation: "workspaceSymbol", query: args.query })
      .pipe(Effect.mapError((error) => new CliError({ message: error.message })))
    process.stdout.write(JSON.stringify(results, null, 2) + EOL)
  }),
})

export const DocumentSymbolsCommand = effectCmd({
  command: "document-symbols <uri>",
  describe: "get symbols from a document",
  builder: (yargs) => yargs.positional("uri", { type: "string", demandOption: true }),
  handler: Effect.fn("Cli.debug.lsp.documentSymbols")(function* (args) {
    yield* Effect.logInfo("document-symbols")
    const lsp = yield* LSP.Service
    const file = args.uri.startsWith("file://") ? fileURLToPath(args.uri) : args.uri
    const results = yield* lsp
      .execute({ operation: "documentSymbol", file })
      .pipe(Effect.mapError((error) => new CliError({ message: error.message })))
    process.stdout.write(JSON.stringify(results, null, 2) + EOL)
  }),
})
