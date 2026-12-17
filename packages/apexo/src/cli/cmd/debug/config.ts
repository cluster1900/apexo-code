import { EOL } from "os"
import { Effect } from "effect"
import { ConfigStore } from "@apexo/core/config-store"
import { Location } from "@apexo/core/location"
import { CliError, effectCmd } from "../../effect-cmd"
import { redactConfig } from "./redact"

export const ConfigCommand = effectCmd({
  command: "config",
  describe: "show resolved configuration",
  handler: Effect.fn("Cli.debug.config")(function* () {
    const store = yield* ConfigStore.Service
    const location = yield* Location.Service
    const config = yield* store
      .get({ directory: location.directory, workspaceID: location.workspaceID })
      .pipe(Effect.mapError((error) => new CliError({ message: error.message })))
    process.stdout.write(JSON.stringify(redactConfig(config), null, 2) + EOL)
  }),
})
