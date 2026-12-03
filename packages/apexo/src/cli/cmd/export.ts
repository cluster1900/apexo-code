import { SessionV2 } from "@apexo/core/session"
import { SessionMessage } from "@apexo/core/session/message"
import { Session } from "@/session/session"
import { SessionV1 } from "@apexo/core/v1/session"
import { MessageV2 } from "../../session/message-v2"
import { SessionID } from "../../session/schema"
import { CliError, effectCmd, fail } from "../effect-cmd"
import { UI } from "../ui"
import * as prompts from "@clack/prompts"
import { EOL } from "os"
import { Effect, Schema } from "effect"
import { writeFile } from "fs/promises"
import { formatTranscript } from "@apexo/tui/util/transcript"

function redact(kind: string, id: string, value: string) {
  return value.trim() ? `[redacted:${kind}:${id}]` : value
}

function data(kind: string, id: string, value: Record<string, unknown> | undefined) {
  if (!value) return value
  return Object.keys(value).length ? { redacted: `${kind}:${id}` } : value
}

function span(id: string, value: { value: string; start: number; end: number }) {
  return {
    ...value,
    value: redact("file-text", id, value.value),
  }
}

function diff(kind: string, diffs: { file?: string; patch?: string }[] | undefined) {
  return diffs?.map((item, i) => ({
    ...item,
    file: item.file === undefined ? undefined : redact(`${kind}-file`, String(i), item.file),
    patch: item.patch === undefined ? undefined : redact(`${kind}-patch`, String(i), item.patch),
  }))
}

function source(part: SessionV1.FilePart) {
  if (!part.source) return part.source
  if (part.source.type === "symbol") {
    return {
      ...part.source,
      path: redact("file-path", part.id, part.source.path),
      name: redact("file-symbol", part.id, part.source.name),
      text: span(part.id, part.source.text),
    }
  }
  if (part.source.type === "resource") {
    return {
      ...part.source,
      clientName: redact("file-client", part.id, part.source.clientName),
      uri: redact("file-uri", part.id, part.source.uri),
      text: span(part.id, part.source.text),
    }
  }
  return {
    ...part.source,
    path: redact("file-path", part.id, part.source.path),
    text: span(part.id, part.source.text),
  }
}

function filepart(part: SessionV1.FilePart): SessionV1.FilePart {
  return {
    ...part,
    url: redact("file-url", part.id, part.url),
    filename: part.filename === undefined ? undefined : redact("file-name", part.id, part.filename),
    source: source(part),
  }
}

function part(part: SessionV1.Part): SessionV1.Part {
  switch (part.type) {
    case "text":
      return {
        ...part,
        text: redact("text", part.id, part.text),
        metadata: data("text-metadata", part.id, part.metadata),
      }
    case "reasoning":
      return {
        ...part,
        text: redact("reasoning", part.id, part.text),
        metadata: data("reasoning-metadata", part.id, part.metadata),
      }
    case "file":
      return filepart(part)
    case "subtask":
      return {
        ...part,
        prompt: redact("subtask-prompt", part.id, part.prompt),
        description: redact("subtask-description", part.id, part.description),
        command: part.command === undefined ? undefined : redact("subtask-command", part.id, part.command),
      }
    case "tool":
      return {
        ...part,
        metadata: data("tool-metadata", part.id, part.metadata),
        state:
          part.state.status === "pending"
            ? {
                ...part.state,
                input: data("tool-input", part.id, part.state.input) ?? part.state.input,
                raw: redact("tool-raw", part.id, part.state.raw),
              }
            : part.state.status === "running"
              ? {
                  ...part.state,
                  input: data("tool-input", part.id, part.state.input) ?? part.state.input,
                  title: part.state.title === undefined ? undefined : redact("tool-title", part.id, part.state.title),
                  metadata: data("tool-state-metadata", part.id, part.state.metadata),
                }
              : part.state.status === "completed"
                ? {
                    ...part.state,
                    input: data("tool-input", part.id, part.state.input) ?? part.state.input,
                    output: redact("tool-output", part.id, part.state.output),
                    title: redact("tool-title", part.id, part.state.title),
                    metadata: data("tool-state-metadata", part.id, part.state.metadata) ?? part.state.metadata,
                    attachments: part.state.attachments?.map(filepart),
                  }
                : {
                    ...part.state,
                    input: data("tool-input", part.id, part.state.input) ?? part.state.input,
                    metadata: data("tool-state-metadata", part.id, part.state.metadata),
                  },
      }
    case "patch":
      return {
        ...part,
        hash: redact("patch", part.id, part.hash),
        files: part.files.map((item: string, i: number) => redact("patch-file", `${part.id}-${i}`, item)),
      }
    case "snapshot":
      return {
        ...part,
        snapshot: redact("snapshot", part.id, part.snapshot),
      }
    case "step-start":
      return {
        ...part,
        snapshot: part.snapshot === undefined ? undefined : redact("snapshot", part.id, part.snapshot),
      }
    case "step-finish":
      return {
        ...part,
        snapshot: part.snapshot === undefined ? undefined : redact("snapshot", part.id, part.snapshot),
      }
    case "agent":
      return {
        ...part,
        source: !part.source
          ? part.source
          : {
              ...part.source,
              value: redact("agent-source", part.id, part.source.value),
            },
      }
    default:
      return part
  }
}

const partFn = part

function sanitize(data: { info: Session.Info; messages: SessionV1.WithParts[] }) {
  return {
    info: {
      ...data.info,
      title: redact("session-title", data.info.id, data.info.title),
      directory: redact("session-directory", data.info.id, data.info.directory),
      ...(data.info.path === undefined ? {} : { path: redact("session-path", data.info.id, data.info.path) }),
      summary: !data.info.summary
        ? data.info.summary
        : {
            ...data.info.summary,
            diffs: diff("session-diff", data.info.summary.diffs),
          },
      revert: !data.info.revert
        ? data.info.revert
        : {
            ...data.info.revert,
            snapshot:
              data.info.revert.snapshot === undefined
                ? undefined
                : redact("revert-snapshot", data.info.id, data.info.revert.snapshot),
            diff:
              data.info.revert.diff === undefined
                ? undefined
                : redact("revert-diff", data.info.id, data.info.revert.diff),
          },
    },
    messages: data.messages.map((msg) => ({
      info:
        msg.info.role === "user"
          ? {
              ...msg.info,
              system: msg.info.system === undefined ? undefined : redact("system", msg.info.id, msg.info.system),
              summary: !msg.info.summary
                ? msg.info.summary
                : {
                    ...msg.info.summary,
                    title:
                      msg.info.summary.title === undefined
                        ? undefined
                        : redact("summary-title", msg.info.id, msg.info.summary.title),
                    body:
                      msg.info.summary.body === undefined
                        ? undefined
                        : redact("summary-body", msg.info.id, msg.info.summary.body),
                    diffs: diff("message-diff", msg.info.summary.diffs),
                  },
            }
          : {
              ...msg.info,
              path: {
                cwd: redact("cwd", msg.info.id, msg.info.path.cwd),
                root: redact("root", msg.info.id, msg.info.path.root),
              },
            },
      parts: msg.parts.map(partFn),
    })),
  }
}

export const ExportCommand = effectCmd({
  command: "export [sessionID] [output]",
  describe: "export session data as JSON, or the transcript as Markdown",
  builder: (yargs) =>
    yargs
      .positional("sessionID", {
        describe: "session id to export",
        type: "string",
      })
      .positional("output", {
        describe: "file to write, which must not exist yet (default: stdout)",
        type: "string",
      })
      .option("format", {
        describe: "json (re-importable session data) or markdown (readable transcript)",
        choices: ["json", "markdown"] as const,
        default: "json" as const,
      })
      .option("clipboard", {
        alias: ["c"],
        describe: "copy to the clipboard instead of writing to stdout",
        type: "boolean",
      })
      .option("sanitize", {
        describe: "redact sensitive transcript and file data",
        type: "boolean",
      }),
  handler: Effect.fn("Cli.export")(function* (args) {
    return yield* run(args)
  }),
})

const run = Effect.fn("Cli.export.body")(function* (args: {
  sessionID?: string
  output?: string
  format?: "json" | "markdown"
  clipboard?: boolean
  sanitize?: boolean
}) {
  if (args.sanitize && args.format === "markdown") return yield* fail("--sanitize applies to JSON export only")
  if (args.sessionID && !Schema.is(SessionID)(args.sessionID)) {
    return yield* fail(`Session '${args.sessionID}' not found.`)
  }
  const svc = yield* Session.Service
  let sessionID = args.sessionID ? SessionID.make(args.sessionID) : undefined

  if (!sessionID) {
    const sessions = yield* svc.list()
    sessions.sort((a, b) => b.time.updated - a.time.updated)

    if (sessions.length === 0) {
      return yield* fail("No sessions found.")
    }

    if (!process.stdin.isTTY || !process.stdout.isTTY || !process.stderr.isTTY) {
      sessionID = sessions[0].id
      process.stderr.write(`Exporting session: ${sessionID}\n`)
    } else {
      UI.empty()
      prompts.intro("Export session", { output: process.stderr })

      const selectedSession = yield* Effect.promise(() =>
        prompts.autocomplete({
          message: "Select session to export",
          maxItems: 10,
          options: sessions.map((session) => ({
            label: session.title,
            value: session.id,
            hint: `${new Date(session.time.updated).toLocaleString()} • ${session.id.slice(-8)}`,
          })),
          output: process.stderr,
        }),
      )

      if (prompts.isCancel(selectedSession)) {
        return yield* Effect.die(new UI.CancelledError())
      }

      sessionID = selectedSession

      prompts.outro(`Exporting session: ${sessionID}`, { output: process.stderr })
    }
  }

  const info = yield* svc.get(sessionID).pipe(Effect.catchCause(() => fail(`Session '${sessionID}' not found.`)))
  const legacy = yield* svc
    .messages({ sessionID: info.id })
    .pipe(Effect.mapError((error) => new CliError({ message: error.message })))
  const native = yield* SessionV2.Service
  const records = yield* native
    .messages({ sessionID: info.id, order: "asc" })
    .pipe(Effect.mapError((error) => new CliError({ message: error.message })))
  const messages = records.length ? yield* portableMessages(info, legacy, records) : legacy
  const exportData = { info, messages }
  if (args.sessionID) process.stderr.write(`Exporting session: ${sessionID}\n`)
  const text =
    args.format === "markdown"
      ? formatTranscript(exportData.info, exportData.messages, {
          thinking: false,
          toolDetails: false,
          assistantMetadata: false,
        })
      : JSON.stringify(args.sanitize ? sanitize(exportData) : exportData, null, 2) + EOL

  // Like Grok Build, an output file must be new: an existing file is left unchanged.
  if (args.output) {
    const output = args.output
    return yield* Effect.tryPromise({
      try: () => writeFile(output, text, { flag: "wx" }),
      catch: (error) => error,
    }).pipe(
      Effect.tap(() => Effect.sync(() => process.stderr.write(`Exported to ${output}${EOL}`))),
      Effect.catch((error) =>
        fail(
          error instanceof Error && "code" in error && error.code === "EEXIST"
            ? `Not exported: ${output} already exists. Choose a new file name.`
            : `Not exported: ${error instanceof Error ? error.message : String(error)}`,
        ),
      ),
    )
  }
  if (args.clipboard) {
    const { write } = yield* Effect.promise(() => import("@apexo/tui/clipboard"))
    yield* Effect.tryPromise({
      try: () => write(text),
      catch: (error) => error,
    }).pipe(
      Effect.catch((error) =>
        fail(`Failed to copy to clipboard: ${error instanceof Error ? error.message : String(error)}`),
      ),
    )
    process.stderr.write(`Copied session ${exportData.info.id} to the clipboard${EOL}`)
    return
  }
  yield* Effect.promise(
    () =>
      new Promise<void>((resolve, reject) => {
        process.stdout.write(text, (err) => (err ? reject(err) : resolve()))
      }),
  )
})

const portableMessages = Effect.fn("Cli.export.portableMessages")(function* (
  info: Session.Info,
  legacy: SessionV1.WithParts[],
  records: SessionMessage.Message[],
) {
  const { terminalMessages } = yield* Effect.promise(() => import("@apexo/tui/transport/native-session-view"))
  const existing = new Set(legacy.map((message) => String(message.info.id)))
  const encode = Schema.encodeSync(SessionMessage.Message)
  const projected = terminalMessages(
    info.id,
    info.directory,
    records.map((message) => encode(message)),
    info,
  )
    .filter((message) => !existing.has(message.info.id))
    .map((message) => ({
      info: message.info,
      parts: message.parts.map((part, index) => {
        // Provider fragment IDs are scoped to a message. Portable V1 part IDs are globally unique.
        const id = `prt_${message.info.id}_${String(index).padStart(6, "0")}`
        if (part.type !== "tool" || part.state.status !== "completed") return { ...part, id }
        return {
          ...part,
          id,
          state: {
            ...part.state,
            metadata: part.state.metadata ?? {},
            attachments: part.state.attachments?.map((file, i) => ({ ...file, id: `${id}_file_${i}` })),
          },
        }
      }),
    }))
  const messages = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Array(SessionV1.WithParts)))(
    JSON.stringify(projected),
  ).pipe(
    Effect.mapError(
      () => new CliError({ message: "The native transcript could not be represented in the session archive." }),
    ),
  )
  return [...legacy, ...(messages as SessionV1.WithParts[])].sort((a, b) => a.info.time.created - b.info.time.created)
})
