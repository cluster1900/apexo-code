import { EOL } from "os"
import { Effect } from "effect"
import { ProjectCatalog } from "@apexo/core/project/catalog"
import { CliError, effectCmd } from "../../effect-cmd"

export const ScrapCommand = effectCmd({
  command: "scrap",
  describe: "list all known projects",
  instance: false,
  handler: Effect.fn("Cli.debug.scrap")(function* () {
    const catalog = yield* ProjectCatalog.Service
    const list = yield* catalog.list.pipe(Effect.mapError((error) => new CliError({ message: error.message })))
    process.stdout.write(JSON.stringify(list, null, 2) + EOL)
  }),
})
