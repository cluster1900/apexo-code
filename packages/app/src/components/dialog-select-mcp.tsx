import { Component, createMemo } from "solid-js"
import { useSync } from "@/context/sync"
import { Dialog } from "@apexo/ui/dialog"
import { useLanguage } from "@/context/language"
import { NativeMcpManager } from "./native-mcp-manager"

export const DialogSelectMcp: Component = () => {
  const sync = useSync()
  const language = useLanguage()

  const items = createMemo(() =>
    Object.entries(sync().data.mcp ?? {})
      .map(([name, status]) => ({ name, status: status.status }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  )

  const enabledCount = createMemo(() => items().filter((i) => i.status === "connected").length)
  const totalCount = createMemo(() => items().length)

  return (
    <Dialog
      title={language.t("dialog.mcp.title")}
      description={language.t("dialog.mcp.description", { enabled: enabledCount(), total: totalCount() })}
    >
      <NativeMcpManager />
    </Dialog>
  )
}
