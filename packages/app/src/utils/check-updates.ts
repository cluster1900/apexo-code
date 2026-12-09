import type { useLanguage } from "@/context/language"
import type { Platform } from "@/context/platform"
import { showToast } from "@/utils/toast"

export const RELEASES_PAGE_URL = "https://github.com/cluster1900/apexo-code/releases"

export async function runUpdateCheck(deps: {
  platform: Pick<Platform, "checkUpdate" | "openExternal" | "version">
  t: ReturnType<typeof useLanguage>["t"]
  notify?: typeof showToast
}) {
  const notify = deps.notify ?? showToast
  const currentVersion = deps.platform.version ?? "dev"
  if (!deps.platform.checkUpdate) {
    notify({
      title: deps.t("desktop.menu.checkForUpdates"),
      description: deps.t("desktop.updater.unavailable", { version: currentVersion }),
      actions: [
        {
          label: deps.t("desktop.updater.available.action"),
          onClick: () => deps.platform.openExternal(RELEASES_PAGE_URL),
        },
      ],
    })
    return
  }

  const result = await deps.platform.checkUpdate().catch(() => null)
  if (!result) {
    notify({
      title: deps.t("desktop.menu.checkForUpdates"),
      description: deps.t("desktop.updater.failed"),
      actions: [
        {
          label: deps.t("desktop.updater.available.action"),
          onClick: () => deps.platform.openExternal(RELEASES_PAGE_URL),
        },
      ],
    })
    return
  }

  if (result.updateAvailable && result.version) {
    const target = result.url ?? RELEASES_PAGE_URL
    notify({
      title: deps.t("desktop.updater.available.title"),
      description: deps.t("desktop.updater.available.description", { version: result.version }),
      actions: [
        {
          label: deps.t("desktop.updater.available.action"),
          onClick: () => deps.platform.openExternal(target),
        },
      ],
    })
    return
  }

  notify({
    title: deps.t("desktop.menu.checkForUpdates"),
    description: deps.t("desktop.updater.upToDate", { version: currentVersion }),
  })
}
