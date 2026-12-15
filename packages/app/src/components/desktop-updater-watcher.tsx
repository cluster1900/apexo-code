import { onCleanup, onMount } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { showUpdateErrorToast, showUpdateReadyToast } from "@/utils/check-updates"

export function DesktopUpdaterWatcher() {
  const platform = usePlatform()
  const language = useLanguage()

  onMount(() => {
    const updater = platform.updater
    if (platform.platform !== "desktop" || !updater) return

    let promptedVersion: string | null = null
    let lastSecurityErrorAt = 0

    const unsubscribe = updater.subscribe((state) => {
      if (state.status === "ready") {
        if (state.dismissed || promptedVersion === state.version) return
        promptedVersion = state.version
        showUpdateReadyToast({
          state,
          platform,
          t: language.t,
        })
        void platform.notify(
          language.t("desktop.updater.ready.title"),
          language.t(
            state.installMode === "auto"
              ? "desktop.updater.ready.description.auto"
              : "desktop.updater.ready.description.manual",
            { version: state.version },
          ),
        )
        return
      }

      if (state.status === "error" && (state.code === "hash-mismatch" || state.code === "tampered")) {
        if (state.checkedAt === lastSecurityErrorAt) return
        lastSecurityErrorAt = state.checkedAt
        showUpdateErrorToast({
          state,
          platform,
          t: language.t,
        })
      }
    })

    onCleanup(unsubscribe)
  })

  return null
}
