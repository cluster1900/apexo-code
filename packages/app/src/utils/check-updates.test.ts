import { describe, expect, test } from "bun:test"
import { resolveTemplate } from "@solid-primitives/i18n"
import type { ToastOptions } from "@apexo/ui/toast"
import { dict } from "@/i18n/en"
import type { DesktopUpdaterPlatform, UpdateState } from "@/updater/types"
import { RELEASES_PAGE_URL, runUpdateCheck } from "./check-updates"

const translations = await Promise.all([import("@/i18n/zh"), import("@/i18n/zht")])

const t = ((key: string, params?: Record<string, string | number | boolean>) => {
  const value = dict[key as keyof typeof dict] ?? key
  return params ? resolveTemplate(value, params) : value
}) as Parameters<typeof runUpdateCheck>[0]["t"]

function createRecorder() {
  const toasts: ToastOptions[] = []
  const opened: string[] = []
  return {
    toasts,
    opened,
    notify: (options: ToastOptions | string) => {
      if (typeof options !== "string") toasts.push(options)
      return toasts.length
    },
    openExternal: (url: string) => {
      opened.push(url)
    },
  }
}

function createFakeUpdater(initial: UpdateState, overrides?: Partial<DesktopUpdaterPlatform>): DesktopUpdaterPlatform {
  const listeners = new Set<(state: UpdateState) => void>()
  let state = initial
  return {
    getState: async () => state,
    subscribe: (cb) => {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    checkAndDownload: async () => state,
    installUpdate: async () => undefined,
    setAutoUpdateEnabled: async (enabled) => {
      state = { ...state, autoUpdateEnabled: enabled }
      return state
    },
    dismissVersion: async (version) => {
      if (state.status === "ready" && state.version === version) {
        state = { ...state, dismissed: true }
      }
      return state
    },
    ...overrides,
  }
}

describe("runUpdateCheck", () => {
  test("shows update available toast with release page action", async () => {
    const rec = createRecorder()
    await runUpdateCheck({
      platform: {
        version: "1.3.0",
        openExternal: rec.openExternal,
        checkUpdate: async () => ({
          updateAvailable: true,
          version: "1.3.1",
          url: "https://github.com/cluster1900/apexo-code/releases/tag/v1.3.1",
        }),
      },
      t,
      notify: rec.notify,
    })

    expect(rec.toasts).toHaveLength(1)
    expect(rec.toasts[0].title).toBe(dict["desktop.updater.available.title"])
    expect(rec.toasts[0].description).toContain("1.3.1")
    const action = rec.toasts[0].actions?.[0]
    expect(action?.label).toBe(dict["desktop.updater.available.action"])
    if (action && typeof action.onClick === "function") action.onClick()
    expect(rec.opened).toEqual(["https://github.com/cluster1900/apexo-code/releases/tag/v1.3.1"])
  })

  test("shows up-to-date toast when no newer release exists", async () => {
    const rec = createRecorder()
    await runUpdateCheck({
      platform: {
        version: "1.3.1",
        openExternal: rec.openExternal,
        checkUpdate: async () => ({ updateAvailable: false, version: "1.3.1" }),
      },
      t,
      notify: rec.notify,
    })

    expect(rec.toasts).toHaveLength(1)
    expect(rec.toasts[0].description).toContain("1.3.1")
    expect(rec.toasts[0].actions).toBeUndefined()
  })

  test("shows check-failed toast with releases link when checkUpdate rejects", async () => {
    const rec = createRecorder()
    await runUpdateCheck({
      platform: {
        version: "1.3.0",
        openExternal: rec.openExternal,
        checkUpdate: async () => {
          throw new Error("network down")
        },
      },
      t,
      notify: rec.notify,
    })

    expect(rec.toasts).toHaveLength(1)
    expect(rec.toasts[0].description).toBe(dict["desktop.updater.failed"])
    const action = rec.toasts[0].actions?.[0]
    if (action && typeof action.onClick === "function") action.onClick()
    expect(rec.opened).toEqual([RELEASES_PAGE_URL])
  })

  test("shows unavailable toast when platform does not provide checkUpdate", async () => {
    const rec = createRecorder()
    await runUpdateCheck({
      platform: {
        version: "1.3.0",
        openExternal: rec.openExternal,
      },
      t,
      notify: rec.notify,
    })

    expect(rec.toasts).toHaveLength(1)
    expect(rec.toasts[0].description).toContain("1.3.0")
    expect(rec.toasts[0].description).toContain("GitHub Releases")
  })

  test("prompts user to install and restart when managed updater reaches ready state", async () => {
    const rec = createRecorder()
    const installed: string[] = []
    let dismissed = ""
    const readyState: UpdateState = {
      status: "ready",
      autoUpdateEnabled: true,
      version: "1.4.0",
      releaseUrl: "https://github.com/cluster1900/apexo-code/releases/tag/v1.4.0",
      assetName: "apexo-desktop-mac-arm64.zip",
      sha256: "a".repeat(64),
      size: 12345,
      installMode: "auto",
      verifiedSources: ["sha256sums", "github-asset-digest"],
      dismissed: false,
      checkedAt: 1000,
    }
    const updater = createFakeUpdater(readyState, {
      installUpdate: async (version) => {
        installed.push(version)
      },
      dismissVersion: async (version) => {
        dismissed = version
        return { ...readyState, dismissed: true }
      },
    })

    await runUpdateCheck({
      platform: {
        version: "1.3.0",
        openExternal: rec.openExternal,
        updater,
      },
      t,
      notify: rec.notify,
    })

    expect(rec.toasts).toHaveLength(1)
    expect(rec.toasts[0].persistent).toBe(true)
    expect(rec.toasts[0].title).toBe(dict["desktop.updater.ready.title"])
    expect(rec.toasts[0].description).toContain("1.4.0")
    expect(rec.toasts[0].actions?.[0]?.label).toBe(dict["desktop.updater.ready.action.auto"])
    expect(rec.toasts[0].actions?.[1]?.label).toBe(dict["desktop.updater.ready.later"])

    const installAction = rec.toasts[0].actions?.[0]
    if (installAction && typeof installAction.onClick === "function") installAction.onClick()
    expect(installed).toEqual(["1.4.0"])

    const laterAction = rec.toasts[0].actions?.[1]
    if (laterAction && typeof laterAction.onClick === "function") laterAction.onClick()
    expect(dismissed).toBe("1.4.0")
  })

  test("shows verification failure warning when managed updater rejects a tampered download", async () => {
    const rec = createRecorder()
    const errorState: UpdateState = {
      status: "error",
      autoUpdateEnabled: true,
      code: "hash-mismatch",
      message: "SHA-256 mismatch",
      version: "1.4.0",
      releaseUrl: "https://github.com/cluster1900/apexo-code/releases/tag/v1.4.0",
      checkedAt: 2000,
    }
    const updater = createFakeUpdater({ status: "idle", autoUpdateEnabled: true }, {
      checkAndDownload: async () => errorState,
    })

    await runUpdateCheck({
      platform: {
        version: "1.3.0",
        openExternal: rec.openExternal,
        updater,
      },
      t,
      notify: rec.notify,
    })

    expect(rec.toasts).toHaveLength(1)
    expect(rec.toasts[0].variant).toBe("error")
    expect(rec.toasts[0].persistent).toBe(true)
    expect(rec.toasts[0].title).toBe(dict["desktop.updater.verificationFailed.title"])
  })

  test("falls back to GitHub Releases link when no asset exists for current architecture", async () => {
    const rec = createRecorder()
    const errorState: UpdateState = {
      status: "error",
      autoUpdateEnabled: true,
      code: "asset-missing",
      message: "No asset",
      version: "1.4.0",
      releaseUrl: "https://github.com/cluster1900/apexo-code/releases/tag/v1.4.0",
      checkedAt: 3000,
    }
    const updater = createFakeUpdater({ status: "idle", autoUpdateEnabled: true }, {
      checkAndDownload: async () => errorState,
    })

    await runUpdateCheck({
      platform: {
        version: "1.3.0",
        openExternal: rec.openExternal,
        updater,
      },
      t,
      notify: rec.notify,
    })

    expect(rec.toasts).toHaveLength(1)
    expect(rec.toasts[0].title).toBe(dict["desktop.updater.available.title"])
    expect(rec.toasts[0].description).toContain("1.4.0")
  })

  test("shows download-interrupted toast with release link when download fails", async () => {
    const rec = createRecorder()
    const errorState: UpdateState = {
      status: "error",
      autoUpdateEnabled: true,
      code: "download-failed",
      message: "Download stalled before completion",
      version: "1.4.0",
      releaseUrl: "https://github.com/cluster1900/apexo-code/releases/tag/v1.4.0",
      checkedAt: 4000,
    }
    const updater = createFakeUpdater({ status: "idle", autoUpdateEnabled: true }, {
      checkAndDownload: async () => errorState,
    })

    await runUpdateCheck({
      platform: {
        version: "1.3.0",
        openExternal: rec.openExternal,
        updater,
      },
      t,
      notify: rec.notify,
    })

    expect(rec.toasts).toHaveLength(1)
    expect(rec.toasts[0].variant).toBe("error")
    expect(rec.toasts[0].title).toBe(dict["desktop.updater.downloadFailed.title"])
    expect(rec.toasts[0].description).toContain("1.4.0")
    const action = rec.toasts[0].actions?.[0]
    if (action && typeof action.onClick === "function") action.onClick()
    expect(rec.opened).toEqual(["https://github.com/cluster1900/apexo-code/releases/tag/v1.4.0"])
  })

  test("retains complete updater translations in zh and zht", () => {
    const keys = [
      "desktop.updater.available.title",
      "desktop.updater.available.description",
      "desktop.updater.available.action",
      "desktop.updater.upToDate",
      "desktop.updater.failed",
      "desktop.updater.unavailable",
      "desktop.updater.checking",
      "desktop.updater.downloading.title",
      "desktop.updater.downloading.description",
      "desktop.updater.downloading.progress",
      "desktop.updater.verifying",
      "desktop.updater.ready.title",
      "desktop.updater.ready.description.auto",
      "desktop.updater.ready.description.manual",
      "desktop.updater.ready.action.auto",
      "desktop.updater.ready.action.manual",
      "desktop.updater.ready.later",
      "desktop.updater.installing",
      "desktop.updater.verificationFailed.title",
      "desktop.updater.verificationFailed.description",
      "desktop.updater.downloadFailed.title",
      "desktop.updater.downloadFailed.description",
      "desktop.updater.installFailed.title",
      "desktop.updater.installFailed.description",
      "settings.general.section.updates",
      "settings.general.row.autoUpdate.title",
      "settings.general.row.autoUpdate.description",
      "settings.general.row.updateStatus.title",
      "settings.general.row.updateStatus.readySummary",
      "settings.general.row.updateStatus.idle",
      "settings.general.row.updateStatus.checkNow",
    ] as const
    const [zh, zht] = translations
    for (const key of keys) {
      expect(dict[key]).toBeTruthy()
      expect(zh.dict[key]).toBeTruthy()
      expect(zht.dict[key]).toBeTruthy()
    }
  })
})
