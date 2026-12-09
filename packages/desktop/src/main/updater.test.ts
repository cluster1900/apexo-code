import { describe, expect, test } from "bun:test"
import { checkForUpdates, compareSemver, LATEST_RELEASE_API_URL, RELEASES_PAGE_URL } from "./updater"

describe("compareSemver", () => {
  test("compares major, minor, patch, and leading v prefix", () => {
    expect(compareSemver("v1.3.1", "1.3.0")).toBe(1)
    expect(compareSemver("1.3.1", "v1.3.1")).toBe(0)
    expect(compareSemver("1.3.0", "1.3.1")).toBe(-1)
    expect(compareSemver("2.0.0", "1.99.99")).toBe(1)
    expect(compareSemver("1.10.0", "1.2.0")).toBe(1)
  })

  test("handles prerelease precedence and ignores build metadata", () => {
    expect(compareSemver("1.3.1", "1.3.1-beta.1")).toBe(1)
    expect(compareSemver("1.3.1-beta.10", "1.3.1-beta.2")).toBe(1)
    expect(compareSemver("1.3.1-beta.1", "1.3.1-alpha.9")).toBe(1)
    expect(compareSemver("1.3.1-alpha", "1.3.1-1")).toBe(1)
    expect(compareSemver("1.3.1-0a", "1.3.1-0")).toBe(1)
    expect(compareSemver("1.3.1+build.01", "1.3.1+build.02")).toBe(0)
  })

  test("rejects invalid SemVer 2.0.0 inputs", () => {
    expect(compareSemver("latest", "1.3.0")).toBeNull()
    expect(compareSemver("1.3", "1.3.0")).toBeNull()
    expect(compareSemver("1.3.0-", "1.3.0")).toBeNull()
    expect(compareSemver("01.3.1", "1.3.0")).toBeNull()
    expect(compareSemver("1.3.1+", "1.3.0")).toBeNull()
    expect(compareSemver("1.3.1-01", "1.3.0")).toBeNull()
    expect(compareSemver("1.3.1+a..b", "1.3.0")).toBeNull()
    expect(compareSemver("vv1.3.1", "1.3.0")).toBeNull()
  })
})

describe("checkForUpdates", () => {
  test("reports an available update when latest release tag is newer", async () => {
    let seenUrl = ""
    let seenHeaders: Headers | null = null
    const result = await checkForUpdates({
      currentVersion: "1.3.0",
      fetch: async (input, init) => {
        seenUrl = input
        seenHeaders = new Headers(init?.headers)
        return Response.json({
          tag_name: "v1.3.1",
          html_url: "https://github.com/cluster1900/apexo-code/releases/tag/v1.3.1",
          draft: false,
          prerelease: false,
        })
      },
    })

    expect(seenUrl).toBe(LATEST_RELEASE_API_URL)
    expect(seenHeaders?.get("accept")).toBe("application/vnd.github+json")
    expect(seenHeaders?.get("user-agent")).toBe("Apexo-Desktop/1.3.0")
    expect(result).toEqual({
      updateAvailable: true,
      version: "1.3.1",
      url: "https://github.com/cluster1900/apexo-code/releases/tag/v1.3.1",
    })
  })

  test("reports up-to-date when current version matches or exceeds latest release", async () => {
    const fetchLatest = async () =>
      Response.json({
        tag_name: "v1.3.1",
        html_url: "https://github.com/cluster1900/apexo-code/releases/tag/v1.3.1",
        draft: false,
        prerelease: false,
      })

    const equal = await checkForUpdates({ currentVersion: "1.3.1", fetch: fetchLatest })
    expect(equal.updateAvailable).toBe(false)
    expect(equal.version).toBe("1.3.1")

    const ahead = await checkForUpdates({ currentVersion: "1.18.35", fetch: fetchLatest })
    expect(ahead.updateAvailable).toBe(false)
    expect(ahead.version).toBe("1.3.1")
  })

  test("falls back to canonical releases URL when html_url is untrusted", async () => {
    const result = await checkForUpdates({
      currentVersion: "1.3.0",
      fetch: async () =>
        Response.json({
          tag_name: "v1.3.1",
          html_url: "https://evil.example/cluster1900/apexo-code/releases/tag/v1.3.1",
          draft: false,
          prerelease: false,
        }),
    })
    expect(result.url).toBe(RELEASES_PAGE_URL)
  })

  test("rejects on HTTP error, draft/prerelease, invalid tag, header timeout, or hung body", async () => {
    await expect(
      checkForUpdates({
        currentVersion: "1.3.0",
        fetch: async () => new Response("rate limited", { status: 403 }),
      }),
    ).rejects.toThrow("403")

    await expect(
      checkForUpdates({
        currentVersion: "1.3.0",
        fetch: async () => Response.json({ tag_name: "v1.3.1", prerelease: true }),
      }),
    ).rejects.toThrow("stable release")

    await expect(
      checkForUpdates({
        currentVersion: "1.3.0",
        fetch: async () => Response.json({ tag_name: "01.3.1" }),
      }),
    ).rejects.toThrow("Invalid release version")

    await expect(
      checkForUpdates({
        currentVersion: "1.3.0",
        timeoutMs: 20,
        fetch: (_input, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))
          }),
      }),
    ).rejects.toThrow()

    await expect(
      checkForUpdates({
        currentVersion: "1.3.0",
        timeoutMs: 20,
        fetch: async () =>
          new Response(
            new ReadableStream({
              start(controller) {
                setTimeout(() => {
                  controller.enqueue(new TextEncoder().encode(JSON.stringify({ tag_name: "v1.3.1" })))
                  controller.close()
                }, 100)
              },
            }),
            { headers: { "content-type": "application/json" } },
          ),
      }),
    ).rejects.toThrow("timed out")
  })
})
