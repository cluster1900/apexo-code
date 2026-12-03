import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

export default {
  id: "20261203135118_custom-providers",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`custom_provider\` (
          \`id\` text PRIMARY KEY,
          \`definition\` text NOT NULL
        );
      `)
    })
  },
} satisfies DatabaseMigration.Migration
