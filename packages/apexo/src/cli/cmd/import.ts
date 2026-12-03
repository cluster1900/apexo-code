import { SessionV1 } from "@apexo/core/v1/session"
import { Session } from "@/session/session"
import { CliError, effectCmd } from "../effect-cmd"
import { EOL } from "os"
import { FSUtil } from "@apexo/core/fs-util"
import { Effect, Schema } from "effect"

const Archive = Schema.Struct({ info: Session.Info, messages: Schema.Array(SessionV1.WithParts) })

export function formatImportFileError(file: string, error: FSUtil.Error) {
  if (error._tag === "PlatformError") {
    if (error.reason._tag === "NotFound") return `File not found: ${file}`
    if (error.reason._tag === "PermissionDenied") return `Failed to read file: Permission denied`
    return `Failed to read file: ${error.message}`
  }

  const detail = error.cause instanceof Error ? error.cause.message : error.message
  return `Invalid JSON in ${file}: ${detail}`
}

export const ImportCommand = effectCmd({
  command: "import <file>",
  describe: "import session data from a JSON file",
  builder: (yargs) =>
    yargs.positional("file", {
      describe: "path to JSON file",
      type: "string",
      demandOption: true,
    }),
  handler: Effect.fn("Cli.import")(function* (args) {
    const fs = yield* FSUtil.Service
    const session = yield* Session.Service
    const json = yield* fs
      .readJson(args.file)
      .pipe(Effect.mapError((error) => new CliError({ message: formatImportFileError(args.file, error) })))
    const archive = yield* Schema.decodeUnknownEffect(Archive)(json).pipe(
      Effect.mapError(
        () => new CliError({ message: "Invalid session archive: expected session info, messages and parts." }),
      ),
    )
    if (
      archive.messages.some(
        ({ info, parts }) =>
          info.sessionID !== archive.info.id ||
          parts.some((part) => part.sessionID !== info.sessionID || part.messageID !== info.id),
      )
    )
      return yield* new CliError({ message: "Invalid session archive: message or part ownership does not match." })
    yield* session
      .restoreArchive(archive.info as Session.Info, archive.messages as SessionV1.WithParts[])
      .pipe(Effect.mapError((error) => new CliError({ message: error.message })))
    process.stdout.write(`Imported session: ${archive.info.id}${EOL}`)
  }),
})
