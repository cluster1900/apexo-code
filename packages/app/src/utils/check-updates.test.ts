import { describe, expect, test } from "bun:test"
import { resolveTemplate } from "@solid-primitives/i18n"
import type { ToastOptions } from "@apexo/ui/toast"
import { dict } from "@/i18n/en"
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

  test("retains complete updater translations in zh and zht", () => {
    const keys = [
      "desktop.updater.available.title",
      "desktop.updater.available.description",
      "desktop.updater.available.action",
      "desktop.updater.upToDate",
      "desktop.updater.failed",
      "desktop.updater.unavailable",
    ] as const
    const [zh, zht] = translations
    for (const key of keys) {
      expect(dict[key]).toBeTruthy()
      expect(zh.dict[key]).toBeTruthy()
      expect(zht.dict[key]).toBeTruthy()
    }
  })
})
