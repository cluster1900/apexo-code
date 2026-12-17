import { SessionV2 } from "@apexo/core/session"
import { Location } from "@apexo/core/location"
import { FSUtil } from "@apexo/core/fs-util"
import { CliError, effectCmd } from "../effect-cmd"
import { EOL } from "os"
import { Effect, Schema } from "effect"

const Archive = Schema.Struct({
  info: Schema.Record(Schema.String, Schema.Unknown),
  messages: Schema.Array(Schema.Unknown),
})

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
    const sessions = yield* SessionV2.Service
    const location = yield* Location.Service
    const json = yield* fs
      .readJson(args.file)
      .pipe(Effect.mapError((error) => new CliError({ message: formatImportFileError(args.file, error) })))
    const archive = yield* Schema.decodeUnknownEffect(Archive)(json).pipe(
      Effect.mapError(
        () => new CliError({ message: "Invalid session archive: expected session info, messages and parts." }),
      ),
    )
    const infoId = typeof archive.info.id === "string" ? archive.info.id : undefined
    if (infoId) {
      for (const raw of archive.messages) {
        if (!raw || typeof raw !== "object" || !("info" in raw) || !("parts" in raw)) continue
        const msgInfo = raw.info as { id?: unknown; sessionID?: unknown } | undefined
        const msgParts = Array.isArray(raw.parts) ? (raw.parts as Array<{ sessionID?: unknown; messageID?: unknown }>) : []
        if (
          (msgInfo?.sessionID !== undefined && msgInfo.sessionID !== infoId) ||
          msgParts.some(
            (part) =>
              (part.sessionID !== undefined && part.sessionID !== msgInfo?.sessionID) ||
              (part.messageID !== undefined && part.messageID !== msgInfo?.id),
          )
        ) {
          return yield* new CliError({
            message: "Invalid session archive: message or part ownership does not match.",
          })
        }
      }
    }
    const created = yield* sessions
      .importArchive({
        location: { directory: location.directory, workspaceID: location.workspaceID },
        title: typeof archive.info.title === "string" ? archive.info.title : undefined,
        info: archive.info,
        messages: archive.messages,
      })
      .pipe(Effect.mapError((error) => new CliError({ message: error.message })))
    process.stdout.write(`Imported session: ${created.id}${EOL}`)
  }),
})
