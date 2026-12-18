import { Effect } from "effect"
import { Snapshot } from "@apexo/core/snapshot"
import { CliError, effectCmd, fail } from "../../effect-cmd"
import { cmd } from "../cmd"

export const SnapshotCommand = cmd({
  command: "snapshot",
  describe: "snapshot debugging utilities",
  builder: (yargs) => yargs.command(TrackCommand).command(PatchCommand).command(DiffCommand).demandCommand(),
  async handler() {},
})

const TrackCommand = effectCmd({
  command: "track",
  describe: "track current snapshot state",
  handler: Effect.fn("Cli.debug.snapshot.track")(function* () {
    const snapshot = yield* Snapshot.Service
    const out = yield* snapshot.capture()
    if (!out) return yield* fail("Snapshots are disabled or current directory is not a git repository")
    console.log(out)
  }),
})

const PatchCommand = effectCmd({
  command: "patch <hash>",
  describe: "show changed files for a snapshot hash",
  builder: (yargs) =>
    yargs.positional("hash", {
      type: "string",
      description: "hash",
      demandOption: true,
    }),
  handler: Effect.fn("Cli.debug.snapshot.patch")(function* (args) {
    if (!/^[0-9a-f]{7,64}$/i.test(args.hash)) return yield* fail(`Invalid snapshot hash: ${args.hash}`)
    const snapshot = yield* Snapshot.Service
    const current = yield* snapshot.capture()
    if (!current) return yield* fail("Snapshots are disabled or current directory is not a git repository")
    const files = yield* snapshot
      .files({ from: Snapshot.ID.make(args.hash), to: current })
      .pipe(Effect.mapError((error) => new CliError({ message: error.message })))
    console.log({ hash: args.hash, files })
  }),
})

const DiffCommand = effectCmd({
  command: "diff <hash>",
  describe: "show diff for a snapshot hash",
  builder: (yargs) =>
    yargs.positional("hash", {
      type: "string",
      description: "hash",
      demandOption: true,
    }),
  handler: Effect.fn("Cli.debug.snapshot.diff")(function* (args) {
    if (!/^[0-9a-f]{7,64}$/i.test(args.hash)) return yield* fail(`Invalid snapshot hash: ${args.hash}`)
    const snapshot = yield* Snapshot.Service
    const current = yield* snapshot.capture()
    if (!current) return yield* fail("Snapshots are disabled or current directory is not a git repository")
    const diffs = yield* snapshot
      .diff({ from: Snapshot.ID.make(args.hash), to: current })
      .pipe(Effect.mapError((error) => new CliError({ message: error.message })))
    console.log(JSON.stringify(diffs, null, 2))
  }),
})
