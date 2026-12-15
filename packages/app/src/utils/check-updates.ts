import type { useLanguage } from "@/context/language"
import type { Platform } from "@/context/platform"
import type { UpdateState } from "@/updater/types"
import { showToast } from "@/utils/toast"

export const RELEASES_PAGE_URL = "https://github.com/cluster1900/apexo-code/releases"

type UpdaterPlatformSlice = Pick<Platform, "checkUpdate" | "openExternal" | "version" | "updater">
type ReadyState = Extract<UpdateState, { status: "ready" }>
type ErrorState = Extract<UpdateState, { status: "error" }>

export function showUpdateReadyToast(deps: {
  state: ReadyState
  platform: Pick<Platform, "openExternal" | "updater">
  t: ReturnType<typeof useLanguage>["t"]
  notify?: typeof showToast
}) {
  const notify = deps.notify ?? showToast
  const auto = deps.state.installMode === "auto"
  return notify({
    variant: "success",
    persistent: true,
    title: deps.t("desktop.updater.ready.title"),
    description: deps.t(auto ? "desktop.updater.ready.description.auto" : "desktop.updater.ready.description.manual", {
      version: deps.state.version,
    }),
    actions: [
      {
        label: deps.t(auto ? "desktop.updater.ready.action.auto" : "desktop.updater.ready.action.manual"),
        onClick: () => {
          void deps.platform.updater?.installUpdate(deps.state.version).catch(() => {
            void deps.platform.updater?.getState().then((latest) => {
              if (latest.status !== "error") return
              showUpdateErrorToast({
                state: latest,
                platform: deps.platform,
                t: deps.t,
                notify,
              })
            })
          })
        },
      },
      {
        label: deps.t("desktop.updater.ready.later"),
        onClick: () => {
          void deps.platform.updater?.dismissVersion(deps.state.version)
        },
      },
    ],
  })
}

export function showUpdateErrorToast(deps: {
  state: ErrorState
  platform: Pick<Platform, "openExternal">
  t: ReturnType<typeof useLanguage>["t"]
  notify?: typeof showToast
}) {
  const notify = deps.notify ?? showToast
  const target = deps.state.releaseUrl ?? RELEASES_PAGE_URL

  if (deps.state.code === "asset-missing" && deps.state.version) {
    return notify({
      title: deps.t("desktop.updater.available.title"),
      description: deps.t("desktop.updater.available.description", { version: deps.state.version }),
      actions: [
        {
          label: deps.t("desktop.updater.available.action"),
          onClick: () => deps.platform.openExternal(target),
        },
      ],
    })
  }

  if (deps.state.code === "hash-mismatch" || deps.state.code === "tampered") {
    return notify({
      variant: "error",
      persistent: true,
      title: deps.t("desktop.updater.verificationFailed.title"),
      description: deps.t("desktop.updater.verificationFailed.description"),
      actions: [
        {
          label: deps.t("desktop.updater.available.action"),
          onClick: () => deps.platform.openExternal(target),
        },
      ],
    })
  }

  if (deps.state.code === "download-failed") {
    return notify({
      variant: "error",
      title: deps.t("desktop.updater.downloadFailed.title"),
      description: deps.state.version
        ? deps.t("desktop.updater.downloadFailed.description", { version: deps.state.version })
        : deps.t("desktop.updater.failed"),
      actions: [
        {
          label: deps.t("desktop.updater.available.action"),
          onClick: () => deps.platform.openExternal(target),
        },
      ],
    })
  }

  if (deps.state.code === "install-failed") {
    return notify({
      variant: "error",
      title: deps.t("desktop.updater.installFailed.title"),
      description: deps.t("desktop.updater.installFailed.description"),
      actions: [
        {
          label: deps.t("desktop.updater.available.action"),
          onClick: () => deps.platform.openExternal(target),
        },
      ],
    })
  }

  return notify({
    title: deps.t("desktop.menu.checkForUpdates"),
    description: deps.t("desktop.updater.failed"),
    actions: [
      {
        label: deps.t("desktop.updater.available.action"),
        onClick: () => deps.platform.openExternal(target),
      },
    ],
  })
}

export async function runUpdateCheck(deps: {
  platform: UpdaterPlatformSlice
  t: ReturnType<typeof useLanguage>["t"]
  notify?: typeof showToast
}) {
  const notify = deps.notify ?? showToast
  const currentVersion = deps.platform.version ?? "dev"

  if (deps.platform.updater) {
    await runManagedUpdateCheck({
      updater: deps.platform.updater,
      platform: deps.platform,
      currentVersion,
      t: deps.t,
      notify,
    })
    return
  }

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

async function runManagedUpdateCheck(deps: {
  updater: NonNullable<UpdaterPlatformSlice["updater"]>
  platform: UpdaterPlatformSlice
  currentVersion: string
  t: ReturnType<typeof useLanguage>["t"]
  notify: typeof showToast
}) {
  const current = await deps.updater.getState().catch(() => null)
  if (current?.status === "ready") {
    showUpdateReadyToast({ state: current, platform: deps.platform, t: deps.t, notify: deps.notify })
    return
  }
  if (current?.status === "downloading") {
    deps.notify({
      title: deps.t("desktop.updater.downloading.title"),
      description: deps.t("desktop.updater.downloading.description", { version: current.version }),
    })
    return
  }
  if (current?.status === "verifying") {
    deps.notify({
      title: deps.t("desktop.menu.checkForUpdates"),
      description: deps.t("desktop.updater.verifying", { version: current.version }),
    })
    return
  }
  if (current?.status === "installing") {
    deps.notify({
      title: deps.t("desktop.menu.checkForUpdates"),
      description: deps.t("desktop.updater.installing", { version: current.version }),
    })
    return
  }

  let notifiedDownload = false
  const unsubscribe = deps.updater.subscribe((state) => {
    if (state.status !== "downloading" || notifiedDownload) return
    notifiedDownload = true
    deps.notify({
      title: deps.t("desktop.updater.downloading.title"),
      description: deps.t("desktop.updater.downloading.description", { version: state.version }),
    })
  })

  const finalState = await deps.updater
    .checkAndDownload()
    .catch(() => null)
    .finally(() => unsubscribe())

  if (!finalState) {
    deps.notify({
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

  if (finalState.status === "ready") {
    showUpdateReadyToast({ state: finalState, platform: deps.platform, t: deps.t, notify: deps.notify })
    return
  }

  if (finalState.status === "up-to-date") {
    deps.notify({
      title: deps.t("desktop.menu.checkForUpdates"),
      description: deps.t("desktop.updater.upToDate", { version: deps.currentVersion }),
    })
    return
  }

  if (finalState.status === "error") {
    showUpdateErrorToast({ state: finalState, platform: deps.platform, t: deps.t, notify: deps.notify })
  }
}
