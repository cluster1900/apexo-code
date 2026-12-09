import { sqliteTable, text } from "drizzle-orm/sqlite-core"
import type { Provider } from "@apexo/schema/provider"

export type StoredCustomDefinition = Provider.CustomDefinition & {
  useStoredKey: boolean
  disconnected?: boolean
}

export const CustomProviderTable = sqliteTable("custom_provider", {
  id: text().$type<Provider.ID>().primaryKey(),
  definition: text({ mode: "json" }).$type<StoredCustomDefinition>().notNull(),
})
