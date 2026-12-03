import { sqliteTable, text } from "drizzle-orm/sqlite-core"
import type { Provider } from "@apexo/schema/provider"

export const CustomProviderTable = sqliteTable("custom_provider", {
  id: text().$type<Provider.ID>().primaryKey(),
  definition: text({ mode: "json" }).$type<Provider.CustomDefinition & { useStoredKey: boolean }>().notNull(),
})
