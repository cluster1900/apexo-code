import { EOL } from "os"
import { Effect } from "effect"
import { Catalog } from "@apexo/core/catalog"
import { ModelsDev } from "@apexo/core/models-dev"
import { ProviderV2 } from "@apexo/core/provider"
import { effectCmd, fail } from "../effect-cmd"
import { UI } from "../ui"

export const ModelsCommand = effectCmd({
  command: "models [provider]",
  describe: "list all available models",
  builder: (yargs) =>
    yargs
      .positional("provider", {
        describe: "provider ID to filter models by",
        type: "string",
        array: false,
      })
      .option("verbose", {
        describe: "use more verbose model output (includes metadata like costs)",
        type: "boolean",
      })
      .option("refresh", {
        describe: "refresh the models cache from models.dev",
        type: "boolean",
      }),
  handler: Effect.fn("Cli.models")(function* (args) {
    if (args.refresh) {
      const modelsDev = yield* ModelsDev.Service
      yield* modelsDev.refresh(true)
      UI.println(UI.Style.TEXT_SUCCESS_BOLD + "Models cache refreshed" + UI.Style.TEXT_NORMAL)
    }

    const catalog = yield* Catalog.Service
    const providers = yield* catalog.provider.available()
    const models = yield* catalog.model.available()
    const byProvider = new Map<string, typeof models>()
    for (const provider of providers) {
      byProvider.set(provider.id, [])
    }
    for (const model of models) {
      const list = byProvider.get(model.providerID)
      if (list) list.push(model)
    }

    const print = (providerID: ProviderV2.ID, verbose?: boolean) => {
      const list = (byProvider.get(providerID) ?? [])
        .filter((model) => model.status !== "deprecated")
        .toSorted((a, b) => a.id.localeCompare(b.id))
      for (const model of list) {
        process.stdout.write(`${providerID}/${model.id}`)
        process.stdout.write(EOL)
        if (verbose) {
          process.stdout.write(JSON.stringify(model, null, 2))
          process.stdout.write(EOL)
        }
      }
    }

    if (args.provider) {
      const providerID = ProviderV2.ID.make(args.provider)
      if (!byProvider.has(providerID)) return yield* fail(`Provider not found: ${args.provider}`)
      print(providerID, args.verbose)
      return
    }

    const ids = [...byProvider.keys()].toSorted((a, b) => a.localeCompare(b))
    for (const providerID of ids) print(ProviderV2.ID.make(providerID), args.verbose)
  }),
})
