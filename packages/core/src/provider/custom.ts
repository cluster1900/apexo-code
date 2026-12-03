export * as CustomProviders from "./custom"

import { eq } from "drizzle-orm"
import { Context, Effect, Layer } from "effect"
import { isDeepStrictEqual } from "node:util"
import { Integration } from "@apexo/schema/integration"
import type { Provider } from "@apexo/schema/provider"
import { Credential } from "../credential"
import { CredentialTable } from "../credential/sql"
import { Database } from "../database/database"
import { makeGlobalNode } from "../effect/app-node"
import { CustomProviderTable } from "./custom.sql"

// An imported endpoint must never inherit a built-in or project provider's credential.
export const integrationID = (id: Provider.ID) => Integration.ID.make(`custom:${id}`)

const make = Effect.gen(function* () {
  const database = yield* Database.Service
  const credentials = yield* Credential.Service

  return {
    list: () => database.db.select().from(CustomProviderTable).all().pipe(Effect.orDie),
    save: (id: Provider.ID, definition: Provider.CustomDefinition, key: string | undefined, reserved: boolean) =>
      database.db.transaction(
        (tx) =>
          Effect.gen(function* () {
            const existing = yield* tx.select().from(CustomProviderTable).where(eq(CustomProviderTable.id, id)).get()
            const saved = { ...definition, useStoredKey: key !== undefined }
            if (existing ? !isDeepStrictEqual(existing.definition, saved) : reserved) return false
            if (!existing) yield* tx.insert(CustomProviderTable).values({ id, definition: saved }).run()
            if (key !== undefined) {
              const integration = integrationID(id)
              const current = (yield* credentials.list(integration))[0]?.value
              if (current?.type !== "key" || current.key !== key) {
                yield* credentials.create({ integrationID: integration, value: { type: "key", key } })
              }
            }
            return true
          }),
        { behavior: "immediate" },
      ),
    remove: (id: Provider.ID) =>
      database.db.transaction(
        (tx) =>
          Effect.gen(function* () {
            const removed = yield* tx
              .delete(CustomProviderTable)
              .where(eq(CustomProviderTable.id, id))
              .returning({ id: CustomProviderTable.id })
              .get()
            if (!removed) return false
            yield* tx
              .delete(CredentialTable)
              .where(eq(CredentialTable.integration_id, integrationID(id)))
              .run()
            return true
          }),
        { behavior: "immediate" },
      ),
  }
})

export class Service extends Context.Service<Service, Effect.Success<typeof make>>()("@apexo/CustomProviders") {}

export const layer = Layer.effect(Service, make)
export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Credential.node] })
