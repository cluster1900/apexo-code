import { describe, expect, test } from "bun:test"
import { execFile, spawn } from "node:child_process"
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import type { UpdateState } from "@apexo/app/updater/types"
import {
  checkForUpdates,
  compareSemver,
  constantTimeHashEquals,
  createUpdaterController,
  LATEST_RELEASE_API_URL,
  parseSha256Sums,
  RELEASES_PAGE_URL,
  sha256Hex,
} from "./updater"
import {
  detectInstallContext,
  getHelperScripts,
  resolveMacAppBundlePath,
  runPlatformInstall,
  selectReleaseAsset,
  writeHelperScript,
  type ReleaseAssetCandidate,
} from "./updater-installer"

const execFileAsync = promisify(execFile)

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), "apexo-updater-test-"))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function buildReleaseFixture(input: {
  tagName?: string
  assetName: string
  payload: Uint8Array
  sumsOverride?: string
  assetDigestOverride?: string | null
  sumsDigestOverride?: string | null
  omitSums?: boolean
  assetSizeOverride?: number
  etag?: string
}) {
  const tagName = input.tagName ?? "v1.4.0"
  const assetSha = sha256Hex(input.payload)
  const sumsText = input.sumsOverride ?? `${assetSha}  ${input.assetName}\n`
  const sumsBytes = new TextEncoder().encode(sumsText)
  const sumsSha = sha256Hex(sumsBytes)

  const assetUrl = `https://github.com/cluster1900/apexo-code/releases/download/${tagName}/${input.assetName}`
  const sumsUrl = `https://github.com/cluster1900/apexo-code/releases/download/${tagName}/SHA256SUMS`
  const cdnAssetUrl = `https://objects.githubusercontent.com/github-production-release-asset-2e65be/${input.assetName}`
  const cdnSumsUrl = `https://objects.githubusercontent.com/github-production-release-asset-2e65be/SHA256SUMS`

  const assets: Record<string, unknown>[] = [
    {
      name: input.assetName,
      size: input.assetSizeOverride ?? input.payload.byteLength,
      browser_download_url: assetUrl,
      ...(input.assetDigestOverride === null
        ? {}
        : { digest: input.assetDigestOverride ?? `sha256:${assetSha}` }),
    },
  ]

  if (!input.omitSums) {
    assets.push({
      name: "SHA256SUMS",
      size: sumsBytes.byteLength,
      browser_download_url: sumsUrl,
      ...(input.sumsDigestOverride === null ? {} : { digest: input.sumsDigestOverride ?? `sha256:${sumsSha}` }),
    })
  }

  return {
    tagName,
    assetSha,
    sumsBytes,
    assetUrl,
    sumsUrl,
    cdnAssetUrl,
    cdnSumsUrl,
    releaseJson: {
      tag_name: tagName,
      html_url: `https://github.com/cluster1900/apexo-code/releases/tag/${tagName}`,
      draft: false,
      prerelease: false,
      assets,
    },
  }
}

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
  test("the default transport exposes redirects for validation before following them", async () => {
    const paths: string[] = []
    using server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const url = new URL(request.url)
        paths.push(url.pathname)
        if (url.pathname === "/latest") return Response.redirect(new URL("/asset", url), 302)
        return Response.json({ tag_name: "v1.4.0" })
      },
    })
    await expect(
      checkForUpdates({ currentVersion: "1.3.0", url: new URL("/latest", server.url).href }),
    ).rejects.toThrow("non-HTTPS")
    expect(paths).toEqual(["/latest"])
  })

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

describe("parseSha256Sums & constantTimeHashEquals", () => {
  const hashA = "a".repeat(64)
  const hashB = "b".repeat(64)

  test("parses standard and binary-mode SHA256SUMS lines and normalizes case", () => {
    const map = parseSha256Sums(
      `${hashA.toUpperCase()}  apexo-desktop-mac-arm64.zip\r\n${hashB} *apexo-desktop-win-x64.exe\n\n`,
    )
    expect(map.get("apexo-desktop-mac-arm64.zip")).toBe(hashA)
    expect(map.get("apexo-desktop-win-x64.exe")).toBe(hashB)
    expect(constantTimeHashEquals(hashA, hashA.toUpperCase())).toBe(true)
    expect(constantTimeHashEquals(hashA, hashB)).toBe(false)
    expect(constantTimeHashEquals("short", hashA)).toBe(false)
  })

  test("rejects malformed lines, path traversal names, and conflicting duplicate entries", () => {
    expect(() => parseSha256Sums("not-a-valid-line")).toThrow("Malformed")
    expect(() => parseSha256Sums(`${hashA}  ../evil.exe`)).toThrow()
    expect(() => parseSha256Sums(`${hashA}  apexo.exe\n${hashB}  apexo.exe\n`)).toThrow("Conflicting")
    expect(() => parseSha256Sums("   \n")).toThrow("no checksum entries")
  })
})

describe("platform detection & asset selection", () => {
  const releaseAssets: ReleaseAssetCandidate[] = [
    { name: "apexo-desktop-mac-arm64.zip", size: 100, downloadUrl: "https://github.com/a", digest: null },
    { name: "apexo-desktop-mac-arm64.dmg", size: 100, downloadUrl: "https://github.com/b", digest: null },
    { name: "apexo-desktop-win-x64.exe", size: 100, downloadUrl: "https://github.com/c", digest: null },
    { name: "apexo-desktop-linux-x86_64.AppImage", size: 100, downloadUrl: "https://github.com/d", digest: null },
    { name: "apexo-desktop-linux-amd64.deb", size: 100, downloadUrl: "https://github.com/e", digest: null },
    { name: "apexo-desktop-linux-x86_64.rpm", size: 100, downloadUrl: "https://github.com/f", digest: null },
  ]

  test("resolves macOS .app bundle paths and rejects mounted DMG or AppTranslocation paths", () => {
    expect(resolveMacAppBundlePath("/Applications/Apexo.app/Contents/MacOS/Apexo")).toBe("/Applications/Apexo.app")
    expect(resolveMacAppBundlePath("/Volumes/Apexo 1.0/Apexo.app/Contents/MacOS/Apexo")).toBeNull()
    expect(
      resolveMacAppBundlePath("/private/var/folders/xx/AppTranslocation/1234/d/Apexo.app/Contents/MacOS/Apexo"),
    ).toBeNull()
    expect(resolveMacAppBundlePath("/usr/local/bin/apexo")).toBeNull()
  })

  test("selects the optimal asset and install mode for macOS, Windows, and Linux", async () => {
    const macAuto = await detectInstallContext({
      platform: "darwin",
      arch: "arm64",
      execPath: "/Applications/Apexo.app/Contents/MacOS/Apexo",
      isWritable: async () => true,
    })
    expect(selectReleaseAsset(releaseAssets, macAuto)).toEqual({
      asset: releaseAssets[0],
      installMode: "auto",
    })

    const macManual = await detectInstallContext({
      platform: "darwin",
      arch: "arm64",
      execPath: "/Volumes/Apexo/Apexo.app/Contents/MacOS/Apexo",
      isWritable: async () => true,
    })
    expect(selectReleaseAsset(releaseAssets, macManual)).toEqual({
      asset: releaseAssets[1],
      installMode: "manual",
    })

    const winTarget = await detectInstallContext({ platform: "win32", arch: "x64" })
    expect(selectReleaseAsset(releaseAssets, winTarget)).toEqual({
      asset: releaseAssets[2],
      installMode: "auto",
    })

    const linuxAppImageAuto = await detectInstallContext({
      platform: "linux",
      arch: "x64",
      env: { APPIMAGE: "/home/user/Applications/Apexo.AppImage" },
      isRegularFile: async () => true,
      isWritable: async () => true,
    })
    expect(selectReleaseAsset(releaseAssets, linuxAppImageAuto)).toEqual({
      asset: releaseAssets[3],
      installMode: "auto",
    })

    const linuxDeb = await detectInstallContext({
      platform: "linux",
      arch: "x64",
      env: {},
      detectLinuxPackageKind: async () => "deb",
    })
    expect(selectReleaseAsset(releaseAssets, linuxDeb)).toEqual({
      asset: releaseAssets[4],
      installMode: "manual",
    })

    const linuxRpm = await detectInstallContext({
      platform: "linux",
      arch: "x64",
      env: {},
      detectLinuxPackageKind: async () => "rpm",
    })
    expect(selectReleaseAsset(releaseAssets, linuxRpm)).toEqual({
      asset: releaseAssets[5],
      installMode: "manual",
    })
  })
})

describe("createUpdaterController multi-pass hash verification & anti-poisoning", () => {
  test("downloads via trusted GitHub redirect, verifies all passes, reuses verified cache, and installs", async () => {
    await withTempDir(async (dir) => {
      const payload = new TextEncoder().encode("authentic-apexo-installer-binary-v1.4.0")
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-win-x64.exe",
        payload,
      })

      let assetDownloadCount = 0
      let sumsFetchCount = 0
      let redirectsClosed = 0
      const observedStates: UpdateState["status"][] = []
      const handoffCalls: { filePath: string; expectedSha256: string }[] = []

      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir: path.join(dir, "updates"),
        enabled: true,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        runInstall: async (input) => {
          handoffCalls.push({ filePath: input.filePath, expectedSha256: input.expectedSha256 })
        },
        fetch: async (url) => {
          if (url === LATEST_RELEASE_API_URL) {
            return Response.json(fixture.releaseJson, { headers: { etag: '"v1.4.0-etag"' } })
          }
          if (url === fixture.sumsUrl) {
            sumsFetchCount += 1
            return new Response(null, { status: 302, headers: { location: fixture.cdnSumsUrl } })
          }
          if (url === fixture.cdnSumsUrl) {
            return new Response(fixture.sumsBytes, { status: 200 })
          }
          if (url === fixture.assetUrl) {
            assetDownloadCount += 1
            const body = new ReadableStream({
              cancel() {
                redirectsClosed++
              },
            })
            return new Response(body, { status: 302, headers: { location: fixture.cdnAssetUrl } })
          }
          if (url === fixture.cdnAssetUrl) {
            return new Response(payload, {
              status: 200,
              headers: { "content-length": String(payload.byteLength) },
            })
          }
          return new Response("not found", { status: 404 })
        },
      })

      controller.subscribe((next) => observedStates.push(next.status))

      const ready = await controller.checkAndDownload({ silent: false })
      expect(ready.status).toBe("ready")
      if (ready.status === "ready") {
        expect(ready.version).toBe("1.4.0")
        expect(ready.sha256).toBe(fixture.assetSha)
        expect(ready.verifiedSources).toEqual(["sha256sums", "github-asset-digest"])
        expect(ready.installMode).toBe("auto")
      }
      expect(observedStates).toContain("checking")
      expect(observedStates).toContain("downloading")
      expect(observedStates).toContain("verifying")
      expect(assetDownloadCount).toBe(1)
      expect(redirectsClosed).toBe(1)

      // Second check re-hashes the cached file against fresh SHA256SUMS without re-downloading.
      const reused = await controller.checkAndDownload({ silent: false })
      expect(reused.status).toBe("ready")
      expect(assetDownloadCount).toBe(1)
      expect(sumsFetchCount).toBe(2)

      // An older toast cannot authorize a different release.
      await expect(controller.installUpdate("1.3.9")).rejects.toThrow("No verified update")
      expect(handoffCalls).toHaveLength(0)

      // Install performs Pass 4a (local disk re-hash) + Pass 4b (live remote SHA256SUMS recheck).
      await controller.installUpdate("1.4.0")
      expect(sumsFetchCount).toBe(3)
      expect(handoffCalls).toHaveLength(1)
      expect(handoffCalls[0].expectedSha256).toBe(fixture.assetSha)
    })
  })

  test("refuses a redirected cache root before deleting an existing version directory", async () => {
    await withTempDir(async (dir) => {
      const payload = new TextEncoder().encode("verified installer")
      const fixture = buildReleaseFixture({ assetName: "apexo-desktop-win-x64.exe", payload })
      const outside = path.join(dir, "unrelated")
      const marker = path.join(outside, "1.4.0", "keep")
      await mkdir(path.dirname(marker), { recursive: true })
      await writeFile(marker, "keep")
      const updatesDir = path.join(dir, "updates")
      await symlink(outside, updatesDir, "junction")
      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir,
        enabled: true,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        fetch: async (url) => {
          if (url === LATEST_RELEASE_API_URL) return Response.json(fixture.releaseJson)
          if (url === fixture.sumsUrl) return new Response(fixture.sumsBytes)
          throw new Error("unexpected download")
        },
      })
      expect(await controller.checkAndDownload()).toMatchObject({ status: "error", code: "tampered" })
      expect(await readFile(marker, "utf8")).toBe("keep")
    })
  })

  test("aborts BEFORE downloading when GitHub asset digest conflicts with SHA256SUMS", async () => {
    await withTempDir(async (dir) => {
      const payload = new TextEncoder().encode("installer-bytes")
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-win-x64.exe",
        payload,
        assetDigestOverride: `sha256:${"f".repeat(64)}`,
      })

      let attemptedAssetDownload = false
      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir: path.join(dir, "updates"),
        enabled: true,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        fetch: async (url) => {
          if (url === LATEST_RELEASE_API_URL) return Response.json(fixture.releaseJson)
          if (url === fixture.sumsUrl) return new Response(fixture.sumsBytes, { status: 200 })
          if (url === fixture.assetUrl) {
            attemptedAssetDownload = true
            return new Response(payload, { status: 200 })
          }
          return new Response("not found", { status: 404 })
        },
      })

      const result = await controller.checkAndDownload({ silent: true })
      expect(result.status).toBe("error")
      if (result.status === "error") {
        expect(result.code).toBe("hash-mismatch")
      }
      expect(attemptedAssetDownload).toBe(false)
    })
  })

  test("aborts when SHA256SUMS file bytes fail its GitHub asset digest", async () => {
    await withTempDir(async (dir) => {
      const payload = new TextEncoder().encode("installer-bytes")
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-win-x64.exe",
        payload,
        sumsDigestOverride: `sha256:${"e".repeat(64)}`,
      })

      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir: path.join(dir, "updates"),
        enabled: true,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        fetch: async (url) => {
          if (url === LATEST_RELEASE_API_URL) return Response.json(fixture.releaseJson)
          if (url === fixture.sumsUrl) return new Response(fixture.sumsBytes, { status: 200 })
          return new Response("not found", { status: 404 })
        },
      })

      const result = await controller.checkAndDownload({ silent: false })
      expect(result.status).toBe("error")
      if (result.status === "error") {
        expect(result.code).toBe("hash-mismatch")
      }
    })
  })

  test("purges poisoned download bytes that fail streaming SHA-256 verification", async () => {
    await withTempDir(async (dir) => {
      const genuine = new TextEncoder().encode("genuine-apexo-binary")
      const poisoned = new TextEncoder().encode("poisoned-apexo-binar")
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-win-x64.exe",
        payload: genuine,
      })
      const updatesDir = path.join(dir, "updates")

      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir,
        enabled: true,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        fetch: async (url) => {
          if (url === LATEST_RELEASE_API_URL) return Response.json(fixture.releaseJson)
          if (url === fixture.sumsUrl) return new Response(fixture.sumsBytes, { status: 200 })
          if (url === fixture.assetUrl) {
            return new Response(poisoned, {
              status: 200,
              headers: { "content-length": String(poisoned.byteLength) },
            })
          }
          return new Response("not found", { status: 404 })
        },
      })

      const result = await controller.checkAndDownload({ silent: false })
      expect(result.status).toBe("error")
      if (result.status === "error") {
        expect(result.code).toBe("hash-mismatch")
      }
      const exists = await stat(path.join(updatesDir, "1.4.0", "apexo-desktop-win-x64.exe")).then(
        () => true,
        () => false,
      )
      expect(exists).toBe(false)
    })
  })

  test("rejects redirects to untrusted domains or insecure HTTP downgrades", async () => {
    await withTempDir(async (dir) => {
      const payload = new TextEncoder().encode("genuine-apexo-binary")
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-win-x64.exe",
        payload,
      })

      for (const badLocation of [
        "https://evil.example/apexo-desktop-win-x64.exe",
        "http://objects.githubusercontent.com/apexo-desktop-win-x64.exe",
      ]) {
        const controller = createUpdaterController({
          currentVersion: "1.3.0",
          updatesDir: path.join(dir, "updates"),
          enabled: true,
          detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
          stopSidecars: async () => undefined,
          quitApp: () => undefined,
          openPath: async () => "",
          showItemInFolder: () => undefined,
          fetch: async (url) => {
            if (url === LATEST_RELEASE_API_URL) return Response.json(fixture.releaseJson)
            if (url === fixture.sumsUrl) return new Response(fixture.sumsBytes, { status: 200 })
            if (url === fixture.assetUrl) {
              return new Response(null, { status: 302, headers: { location: badLocation } })
            }
            return new Response("not found", { status: 404 })
          },
        })

        const result = await controller.checkAndDownload({ silent: false })
        expect(result.status).toBe("error")
        if (result.status === "error") {
          expect(result.code).toBe("tampered")
        }
      }
    })
  })

  test("detects local post-download tampering right before install (Pass 4a) and purges file", async () => {
    await withTempDir(async (dir) => {
      const payload = new TextEncoder().encode("clean-installer-v1.4.0")
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-win-x64.exe",
        payload,
      })
      const updatesDir = path.join(dir, "updates")
      let installInvoked = false

      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir,
        enabled: true,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        runInstall: async () => {
          installInvoked = true
        },
        fetch: async (url) => {
          if (url === LATEST_RELEASE_API_URL) return Response.json(fixture.releaseJson)
          if (url === fixture.sumsUrl) return new Response(fixture.sumsBytes, { status: 200 })
          if (url === fixture.assetUrl) return new Response(payload, { status: 200 })
          return new Response("not found", { status: 404 })
        },
      })

      const ready = await controller.checkAndDownload({ silent: false })
      expect(ready.status).toBe("ready")

      // Tamper with the staged file on disk before user clicks Install.
      const stagedPath = path.join(updatesDir, "1.4.0", "apexo-desktop-win-x64.exe")
      await writeFile(stagedPath, "clean-installer-v1.4.X")

      await expect(controller.installUpdate("1.4.0")).rejects.toThrow("SHA-256")
      expect(installInvoked).toBe(false)
      const after = controller.getState()
      expect(after.status).toBe("error")
      if (after.status === "error") expect(after.code).toBe("tampered")

      const stillExists = await stat(stagedPath).then(
        () => true,
        () => false,
      )
      expect(stillExists).toBe(false)
    })
  })

  test("aborts and purges if remote SHA256SUMS changed or was revoked before install (Pass 4b)", async () => {
    await withTempDir(async (dir) => {
      const payload = new TextEncoder().encode("clean-installer-v1.4.0")
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-win-x64.exe",
        payload,
      })
      const updatesDir = path.join(dir, "updates")
      let remoteRevoked = false
      let installInvoked = false

      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir,
        enabled: true,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        runInstall: async () => {
          installInvoked = true
        },
        fetch: async (url) => {
          if (url === LATEST_RELEASE_API_URL) return Response.json(fixture.releaseJson)
          if (url === fixture.sumsUrl) {
            if (remoteRevoked) {
              return new Response(`${"9".repeat(64)}  apexo-desktop-win-x64.exe\n`, { status: 200 })
            }
            return new Response(fixture.sumsBytes, { status: 200 })
          }
          if (url === fixture.assetUrl) return new Response(payload, { status: 200 })
          return new Response("not found", { status: 404 })
        },
      })

      expect((await controller.checkAndDownload({ silent: false })).status).toBe("ready")
      remoteRevoked = true

      await expect(controller.installUpdate("1.4.0")).rejects.toThrow("no longer matches")
      expect(installInvoked).toBe(false)
      const after = controller.getState()
      expect(after.status).toBe("error")
      if (after.status === "error") expect(after.code).toBe("tampered")
    })
  })

  test("allows offline install when Pass 4a disk hash passes and remote recheck is unreachable", async () => {
    await withTempDir(async (dir) => {
      const payload = new TextEncoder().encode("offline-safe-installer-v1.4.0")
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-win-x64.exe",
        payload,
      })
      let offline = false
      let installInvoked = false

      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir: path.join(dir, "updates"),
        enabled: true,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        runInstall: async () => {
          installInvoked = true
        },
        fetch: async (url) => {
          if (offline) throw new Error("network unreachable")
          if (url === LATEST_RELEASE_API_URL) return Response.json(fixture.releaseJson)
          if (url === fixture.sumsUrl) return new Response(fixture.sumsBytes, { status: 200 })
          if (url === fixture.assetUrl) return new Response(payload, { status: 200 })
          return new Response("not found", { status: 404 })
        },
      })

      expect((await controller.checkAndDownload({ silent: false })).status).toBe("ready")
      offline = true

      await controller.installUpdate("1.4.0")
      expect(installInvoked).toBe(true)
    })
  })

  test("re-downloads cleanly if cached file on disk was corrupted between checks", async () => {
    await withTempDir(async (dir) => {
      const payload = new TextEncoder().encode("fresh-installer-v1.4.0")
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-win-x64.exe",
        payload,
      })
      const updatesDir = path.join(dir, "updates")
      let downloadCalls = 0

      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir,
        enabled: true,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        fetch: async (url) => {
          if (url === LATEST_RELEASE_API_URL) return Response.json(fixture.releaseJson)
          if (url === fixture.sumsUrl) return new Response(fixture.sumsBytes, { status: 200 })
          if (url === fixture.assetUrl) {
            downloadCalls += 1
            return new Response(payload, { status: 200 })
          }
          return new Response("not found", { status: 404 })
        },
      })

      expect((await controller.checkAndDownload({ silent: false })).status).toBe("ready")
      expect(downloadCalls).toBe(1)

      // Corrupt cached file on disk.
      const stagedPath = path.join(updatesDir, "1.4.0", "apexo-desktop-win-x64.exe")
      await writeFile(stagedPath, "corrupted-bytes-on-disk")

      // Next check detects mismatch, purges corrupt cache, and re-downloads verified copy.
      const recovered = await controller.checkAndDownload({ silent: false })
      expect(recovered.status).toBe("ready")
      expect(downloadCalls).toBe(2)
      expect(await readFile(stagedPath, "utf8")).toBe("fresh-installer-v1.4.0")
    })
  })

  test("honors autoUpdateEnabled toggle, dismissVersion, and ETag 304 caching", async () => {
    await withTempDir(async (dir) => {
      const payload = new TextEncoder().encode("etag-installer-v1.4.0")
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-win-x64.exe",
        payload,
      })
      let apiCalls = 0
      let sawIfNoneMatch = false

      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir: path.join(dir, "updates"),
        enabled: true,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        fetch: async (url, init) => {
          if (url === LATEST_RELEASE_API_URL) {
            apiCalls += 1
            const headers = new Headers(init?.headers)
            if (headers.get("if-none-match") === '"etag-140"') {
              sawIfNoneMatch = true
              return new Response(null, { status: 304 })
            }
            return Response.json(fixture.releaseJson, { headers: { etag: '"etag-140"' } })
          }
          if (url === fixture.sumsUrl) return new Response(fixture.sumsBytes, { status: 200 })
          if (url === fixture.assetUrl) return new Response(payload, { status: 200 })
          return new Response("not found", { status: 404 })
        },
      })

      controller.setAutoUpdateEnabled(false)
      await controller.checkAndDownload({ silent: true })
      expect(apiCalls).toBe(0)

      controller.setAutoUpdateEnabled(true)
      const first = await controller.checkAndDownload({ silent: true })
      expect(first.status).toBe("ready")
      const dismissed = controller.dismissVersion("1.4.0")
      expect(dismissed.status === "ready" && dismissed.dismissed).toBe(true)

      const second = await controller.checkAndDownload({ silent: true })
      expect(second.status).toBe("ready")
      expect(sawIfNoneMatch).toBe(true)
      expect(second.status === "ready" && second.dismissed).toBe(true)
    })
  })

  test("retries and resumes a stalled download across GitHub redirects using HTTP Range", async () => {
    await withTempDir(async (dir) => {
      const firstHalf = new TextEncoder().encode("first-half-of-apexo-installer-")
      const secondHalf = new TextEncoder().encode("second-half-of-apexo-installer!")
      const payload = new Uint8Array(firstHalf.byteLength + secondHalf.byteLength)
      payload.set(firstHalf, 0)
      payload.set(secondHalf, firstHalf.byteLength)
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-mac-arm64.zip",
        payload,
      })

      const cdnRanges: Array<string | null> = []
      const progressBytes: number[] = []
      let assetAttempts = 0

      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir: path.join(dir, "updates"),
        enabled: true,
        chunkIdleTimeoutMs: 40,
        downloadRetryDelayMs: 5,
        maxDownloadAttempts: 3,
        detectTarget: async () => ({
          platform: "darwin",
          arch: "arm64",
          installMode: "auto",
          appBundlePath: "/Users/test/Applications/Apexo.app",
          bundleId: "com.apexolab.desktop",
        }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        fetch: async (url, init) => {
          const headers = new Headers(init?.headers)
          if (url === LATEST_RELEASE_API_URL) return Response.json(fixture.releaseJson)
          if (url === fixture.sumsUrl) return new Response(fixture.sumsBytes, { status: 200 })
          if (url === fixture.assetUrl) {
            assetAttempts += 1
            return new Response(null, { status: 302, headers: { location: fixture.cdnAssetUrl } })
          }
          if (url === fixture.cdnAssetUrl) {
            cdnRanges.push(headers.get("range"))
            if (assetAttempts === 1) {
              const stalledStream = new ReadableStream<Uint8Array>({
                start(streamController) {
                  streamController.enqueue(firstHalf)
                },
              })
              return new Response(stalledStream, {
                status: 200,
                headers: { "content-length": String(payload.byteLength) },
              })
            }
            expect(headers.get("range")).toBe(`bytes=${firstHalf.byteLength}-`)
            if (assetAttempts === 2) {
              // Simulate a proxy/CDN closing a resumed 206 stream immediately before delivering any new bytes.
              const emptyTruncatedStream = new ReadableStream<Uint8Array>({
                start(streamController) {
                  streamController.close()
                },
              })
              return new Response(emptyTruncatedStream, {
                status: 206,
                headers: {
                  "content-length": String(secondHalf.byteLength),
                  "content-range": `bytes ${firstHalf.byteLength}-${payload.byteLength - 1}/${payload.byteLength}`,
                },
              })
            }
            return new Response(secondHalf, {
              status: 206,
              headers: {
                "content-length": String(secondHalf.byteLength),
                "content-range": `bytes ${firstHalf.byteLength}-${payload.byteLength - 1}/${payload.byteLength}`,
              },
            })
          }
          return new Response("not found", { status: 404 })
        },
      })

      controller.subscribe((next) => {
        if (next.status === "downloading") progressBytes.push(next.downloadedBytes)
      })

      const ready = await controller.checkAndDownload({ silent: false })
      expect(ready.status).toBe("ready")
      if (ready.status === "ready") {
        expect(ready.sha256).toBe(fixture.assetSha)
        expect(ready.size).toBe(payload.byteLength)
      }
      expect(assetAttempts).toBe(3)
      expect(cdnRanges).toEqual([null, `bytes=${firstHalf.byteLength}-`, `bytes=${firstHalf.byteLength}-`])
      expect(progressBytes).toContain(payload.byteLength)

      const stagedPath = path.join(dir, "updates", "1.4.0", "apexo-desktop-mac-arm64.zip")
      expect(new Uint8Array(await readFile(stagedPath))).toEqual(payload)
    })
  })

  test("preserves partial download across checks, handles 416 restart, and deletes poisoned resumed partials", async () => {
    await withTempDir(async (dir) => {
      const firstHalf = new TextEncoder().encode("part-one-bytes-1234567890")
      const secondHalf = new TextEncoder().encode("part-two-bytes-abcdefghij")
      const payload = new Uint8Array(firstHalf.byteLength + secondHalf.byteLength)
      payload.set(firstHalf, 0)
      payload.set(secondHalf, firstHalf.byteLength)
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-win-x64.exe",
        payload,
      })
      const updatesDir = path.join(dir, "updates")

      let mode: "truncate" | "reject-range-then-full" | "poison-resume" = "truncate"
      let downloadRequests = 0
      const seenRanges: Array<string | null> = []

      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir,
        enabled: true,
        maxDownloadAttempts: 1,
        downloadRetryDelayMs: 0,
        failureRetryBaseMs: 60_000,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        fetch: async (url, init) => {
          const headers = new Headers(init?.headers)
          if (url === LATEST_RELEASE_API_URL) return Response.json(fixture.releaseJson)
          if (url === fixture.sumsUrl) return new Response(fixture.sumsBytes, { status: 200 })
          if (url === fixture.assetUrl) {
            downloadRequests += 1
            seenRanges.push(headers.get("range"))
            if (mode === "truncate") {
              return new Response(firstHalf, { status: 200 })
            }
            if (mode === "poison-resume") {
              const poisonedTail = new TextEncoder().encode("POISONED-bytes-abcdefghij")
              return new Response(poisonedTail, {
                status: 206,
                headers: {
                  "content-length": String(poisonedTail.byteLength),
                  "content-range": `bytes ${firstHalf.byteLength}-${payload.byteLength - 1}/${payload.byteLength}`,
                },
              })
            }
            if (headers.get("range")) {
              return new Response(null, { status: 416 })
            }
            return new Response(payload, {
              status: 200,
              headers: { "content-length": String(payload.byteLength) },
            })
          }
          return new Response("not found", { status: 404 })
        },
      })

      // First check truncates after first half -> download-failed and preserves .part on disk.
      const interrupted = await controller.checkAndDownload({ silent: false })
      expect(interrupted.status).toBe("error")
      if (interrupted.status === "error") {
        expect(interrupted.code).toBe("download-failed")
        expect(interrupted.version).toBe("1.4.0")
        expect(interrupted.releaseUrl).toBe(fixture.releaseJson.html_url)
      }

      const partPath = path.join(updatesDir, "1.4.0", `.apexo-desktop-win-x64.exe.${fixture.assetSha.slice(0, 16)}.part`)
      expect((await stat(partPath)).size).toBe(firstHalf.byteLength)

      // Poisoned second half fails Pass 2 SHA-256 and purges the partial immediately.
      mode = "poison-resume"
      const poisoned = await controller.checkAndDownload({ silent: false })
      expect(poisoned.status).toBe("error")
      if (poisoned.status === "error") {
        expect(poisoned.code).toBe("hash-mismatch")
      }
      expect(
        await stat(partPath).then(
          () => true,
          () => false,
        ),
      ).toBe(false)

      // Recreate partial then verify 416 forces a clean restart from byte 0 within a multi-attempt check.
      mode = "truncate"
      await controller.checkAndDownload({ silent: false })
      expect((await stat(partPath)).size).toBe(firstHalf.byteLength)

      const retryingController = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir,
        enabled: true,
        maxDownloadAttempts: 2,
        downloadRetryDelayMs: 0,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        fetch: async (url, init) => {
          const headers = new Headers(init?.headers)
          if (url === LATEST_RELEASE_API_URL) return Response.json(fixture.releaseJson)
          if (url === fixture.sumsUrl) return new Response(fixture.sumsBytes, { status: 200 })
          if (url === fixture.assetUrl) {
            if (headers.get("range")) return new Response(null, { status: 416 })
            return new Response(payload, {
              status: 200,
              headers: { "content-length": String(payload.byteLength) },
            })
          }
          return new Response("not found", { status: 404 })
        },
      })

      const recovered = await retryingController.checkAndDownload({ silent: false })
      expect(recovered.status).toBe("ready")
      expect(downloadRequests).toBe(3)
      expect(seenRanges).toEqual([null, `bytes=${firstHalf.byteLength}-`, null])
      controller.stopBackgroundLoop()
      retryingController.stopBackgroundLoop()
    })
  })

  test("does not report up-to-date when a newer release's checksum download fails", async () => {
    await withTempDir(async (dir) => {
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-win-x64.exe",
        payload: new TextEncoder().encode("installer"),
      })
      let checks = 0
      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir: dir,
        enabled: true,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        fetch: async (url) => {
          if (url === fixture.sumsUrl) return new Response(null, { status: 503 })
          if (url !== LATEST_RELEASE_API_URL) throw new Error("Unexpected asset request")
          checks += 1
          if (checks === 1) return Response.json({ tag_name: "v1.3.0" })
          if (checks === 2) return new Response(null, { status: 503 })
          return Response.json(fixture.releaseJson)
        },
      })

      try {
        const current = await controller.checkAndDownload({ silent: true })
        expect(current.status).toBe("up-to-date")
        expect(await controller.checkAndDownload({ silent: true })).toEqual(current)
        expect((await controller.checkAndDownload({ silent: true })).status).toBe("idle")
        expect(await controller.checkAndDownload()).toMatchObject({
          status: "error",
          code: "network",
          version: "1.4.0",
          releaseUrl: fixture.releaseJson.html_url,
        })
      } finally {
        controller.stopBackgroundLoop()
      }
    })
  })

  test("does not revert to up-to-date on silent download failure, retries in background, and honors focus cooldown", async () => {
    await withTempDir(async (dir) => {
      const payload = new TextEncoder().encode("resilient-background-update-v1.4.0")
      const fixtureV130 = buildReleaseFixture({
        tagName: "v1.3.0",
        assetName: "apexo-desktop-win-x64.exe",
        payload: new TextEncoder().encode("old"),
      })
      const fixtureV140 = buildReleaseFixture({
        tagName: "v1.4.0",
        assetName: "apexo-desktop-win-x64.exe",
        payload,
      })

      let currentTime = 1_000_000
      let releasePublished = false
      let failDownloadOnce = true
      let apiCalls = 0

      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir: path.join(dir, "updates"),
        enabled: true,
        now: () => currentTime,
        maxDownloadAttempts: 1,
        downloadRetryDelayMs: 0,
        failureRetryBaseMs: 30,
        focusCheckCooldownMs: 10_000,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        fetch: async (url) => {
          if (url === LATEST_RELEASE_API_URL) {
            apiCalls += 1
            return Response.json(releasePublished ? fixtureV140.releaseJson : fixtureV130.releaseJson)
          }
          if (url === fixtureV140.sumsUrl) return new Response(fixtureV140.sumsBytes, { status: 200 })
          if (url === fixtureV140.assetUrl) {
            if (failDownloadOnce) {
              failDownloadOnce = false
              return new Response("upstream busy", { status: 503 })
            }
            return new Response(payload, {
              status: 200,
              headers: { "content-length": String(payload.byteLength) },
            })
          }
          return new Response("not found", { status: 404 })
        },
      })

      try {
        // Initial check sees 1.3.0 (up-to-date).
        expect((await controller.checkAndDownload({ silent: true })).status).toBe("up-to-date")
        expect(apiCalls).toBe(1)

        // Focus check inside cooldown does not hit GitHub again.
        currentTime += 5_000
        controller.triggerBackgroundCheck()
        expect(apiCalls).toBe(1)

        // After v1.4.0 publishes and cooldown elapses, focus check discovers it.
        // First download attempt fails with 503; state must NOT falsely revert to up-to-date,
        // and the scheduled background failure retry completes it automatically.
        releasePublished = true
        currentTime += 10_000

        const readyPromise = new Promise<UpdateState>((resolve) => {
          const off = controller.subscribe((next) => {
            if (next.status !== "ready") return
            off()
            resolve(next)
          })
        })

        let sawIdleAfterDownloadFailure = false
        let sawStaleUpToDateAfterDiscovery = false
        let sawDownloading = false
        const offObserver = controller.subscribe((next) => {
          if (next.status === "downloading") sawDownloading = true
          if (sawDownloading && next.status === "idle") sawIdleAfterDownloadFailure = true
          if (sawDownloading && next.status === "up-to-date") sawStaleUpToDateAfterDiscovery = true
        })

        controller.triggerBackgroundCheck()
        const finalReady = await readyPromise
        offObserver()

        expect(finalReady.status).toBe("ready")
        expect(sawIdleAfterDownloadFailure).toBe(true)
        expect(sawStaleUpToDateAfterDiscovery).toBe(false)
        expect(apiCalls).toBe(3)
      } finally {
        controller.stopBackgroundLoop()
      }
    })
  })

  test("defers focus checks while startup delay is pending and restarts cleanly when server ignores Range with 200 OK", async () => {
    await withTempDir(async (dir) => {
      const firstHalf = new TextEncoder().encode("alpha-beta-gamma-")
      const secondHalf = new TextEncoder().encode("delta-epsilon-zeta")
      const payload = new Uint8Array(firstHalf.byteLength + secondHalf.byteLength)
      payload.set(firstHalf, 0)
      payload.set(secondHalf, firstHalf.byteLength)
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-win-x64.exe",
        payload,
      })

      let apiCalls = 0
      let assetCalls = 0
      const ranges: Array<string | null> = []

      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir: path.join(dir, "updates"),
        enabled: true,
        initialDelayMs: 60_000,
        pollIntervalMs: 60_000,
        maxDownloadAttempts: 2,
        downloadRetryDelayMs: 0,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        fetch: async (url, init) => {
          const headers = new Headers(init?.headers)
          if (url === LATEST_RELEASE_API_URL) {
            apiCalls += 1
            return Response.json(fixture.releaseJson)
          }
          if (url === fixture.sumsUrl) return new Response(fixture.sumsBytes, { status: 200 })
          if (url === fixture.assetUrl) {
            assetCalls += 1
            ranges.push(headers.get("range"))
            if (assetCalls === 1) return new Response(firstHalf, { status: 200 })
            // Server ignores Range header and returns full 200 OK body.
            return new Response(payload, {
              status: 200,
              headers: { "content-length": String(payload.byteLength) },
            })
          }
          return new Response("not found", { status: 404 })
        },
      })

      try {
        controller.startBackgroundLoop()
        controller.triggerBackgroundCheck()
        expect(apiCalls).toBe(0)

        const ready = await controller.checkAndDownload({ silent: false })
        expect(ready.status).toBe("ready")
        expect(assetCalls).toBe(2)
        expect(ranges).toEqual([null, `bytes=${firstHalf.byteLength}-`])
        const stagedPath = path.join(dir, "updates", "1.4.0", "apexo-desktop-win-x64.exe")
        expect(new Uint8Array(await readFile(stagedPath))).toEqual(payload)
      } finally {
        controller.stopBackgroundLoop()
      }
    })
  })

  test("promotes an in-flight silent check when the user manually clicks Check for Updates", async () => {
    await withTempDir(async (dir) => {
      const payload = new TextEncoder().encode("manual-join-payload")
      const fixture = buildReleaseFixture({
        assetName: "apexo-desktop-win-x64.exe",
        payload,
      })

      let releaseAssetFetch: (() => void) | null = null
      const assetFetchStarted = new Promise<void>((resolve) => {
        releaseAssetFetch = resolve
      })
      let continueAssetFetch: (() => void) | null = null
      const waitForContinue = new Promise<void>((resolve) => {
        continueAssetFetch = resolve
      })

      const controller = createUpdaterController({
        currentVersion: "1.3.0",
        updatesDir: path.join(dir, "updates"),
        enabled: true,
        maxDownloadAttempts: 1,
        downloadRetryDelayMs: 0,
        failureRetryBaseMs: 60_000,
        detectTarget: async () => ({ platform: "win32", arch: "x64", installMode: "auto" }),
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "",
        showItemInFolder: () => undefined,
        fetch: async (url) => {
          if (url === LATEST_RELEASE_API_URL) return Response.json(fixture.releaseJson)
          if (url === fixture.sumsUrl) return new Response(fixture.sumsBytes, { status: 200 })
          if (url === fixture.assetUrl) {
            releaseAssetFetch?.()
            await waitForContinue
            return new Response("server error", { status: 502 })
          }
          return new Response("not found", { status: 404 })
        },
      })

      try {
        const silentPromise = controller.checkAndDownload({ silent: true })
        await assetFetchStarted

        // User triggers manual check while silent download is in flight.
        const manualPromise = controller.checkAndDownload({ silent: false })
        continueAssetFetch?.()

        const [silentResult, manualResult] = await Promise.all([silentPromise, manualPromise])
        expect(silentResult.status).toBe("error")
        expect(manualResult.status).toBe("error")
        if (manualResult.status === "error") {
          expect(manualResult.code).toBe("download-failed")
          expect(manualResult.version).toBe("1.4.0")
        }
      } finally {
        controller.stopBackgroundLoop()
      }
    })
  })
})

describe("detached platform install helpers (Pass 5 verification)", () => {
  test("Linux AppImage helper verifies SHA-256 and atomically swaps binary, rejecting tampered copies", async () => {
    await withTempDir(async (dir) => {
      const updatesDir = path.join(dir, "updates")
      const targetDir = path.join(dir, "apps")
      await mkdir(updatesDir, { recursive: true })
      await mkdir(targetDir, { recursive: true })

      const targetAppImage = path.join(targetDir, "Apexo.AppImage")
      const stagedAppImage = path.join(updatesDir, "apexo-desktop-linux-x86_64.AppImage")
      const oldContent = "#!/bin/sh\necho old\n"
      const newContent = "#!/bin/sh\necho new-v1.4.0\n"
      const expectedSha = sha256Hex(new TextEncoder().encode(newContent))

      await writeFile(targetAppImage, oldContent, "utf8")
      await chmod(targetAppImage, 0o755)
      await writeFile(stagedAppImage, newContent, "utf8")

      // Pass 5 failure test: tamper staged file before running helper.
      const tamperedScript = await writeHelperScript(updatesDir, "sh", getHelperScripts().linuxAppImage)
      await writeFile(stagedAppImage, "#!/bin/sh\necho evil\n", "utf8")
      await expect(
        execFileAsync("/bin/sh", [tamperedScript], {
          env: {
            ...process.env,
            APEXO_UPDATE_PID: "999999",
            APEXO_UPDATE_FILE: stagedAppImage,
            APEXO_UPDATE_SHA256: expectedSha,
            APEXO_UPDATE_TARGET_APPIMAGE: targetAppImage,
            APEXO_UPDATE_SCRIPT: tamperedScript,
            APEXO_UPDATE_RELAUNCH: "0",
          },
        }),
      ).rejects.toThrow()
      expect(await readFile(targetAppImage, "utf8")).toBe(oldContent)
      expect(
        await stat(stagedAppImage).then(
          () => true,
          () => false,
        ),
      ).toBe(false)

      // Pass 5 success test: authentic staged file replaces target atomically and cleans up script.
      await writeFile(stagedAppImage, newContent, "utf8")
      const validScript = await writeHelperScript(updatesDir, "sh", getHelperScripts().linuxAppImage)
      await execFileAsync("/bin/sh", [validScript], {
        env: {
          ...process.env,
          APEXO_UPDATE_PID: "999999",
          APEXO_UPDATE_FILE: stagedAppImage,
          APEXO_UPDATE_SHA256: expectedSha,
          APEXO_UPDATE_TARGET_APPIMAGE: targetAppImage,
          APEXO_UPDATE_SCRIPT: validScript,
          APEXO_UPDATE_RELAUNCH: "0",
        },
      })
      expect(await readFile(targetAppImage, "utf8")).toBe(newContent)
      const mode = (await stat(targetAppImage)).mode & 0o777
      expect(mode & 0o111).toBeGreaterThan(0)
      expect(
        await stat(validScript).then(
          () => true,
          () => false,
        ),
      ).toBe(false)
    })
  })

  if (process.platform === "darwin") {
    test("macOS zip helper verifies SHA-256 and CFBundleIdentifier before replacing .app bundle", async () => {
      await withTempDir(async (dir) => {
        const updatesDir = path.join(dir, "updates")
        const appsDir = path.join(dir, "Applications")
        const buildDir = path.join(dir, "build")
        await mkdir(updatesDir, { recursive: true })
        await mkdir(appsDir, { recursive: true })
        await mkdir(buildDir, { recursive: true })

        const targetApp = path.join(appsDir, "Apexo.app")
        await mkdir(path.join(targetApp, "Contents", "MacOS"), { recursive: true })
        await writeFile(path.join(targetApp, "Contents", "version.txt"), "1.3.0")

        const createZip = async (bundleId: string, versionText: string, zipName: string) => {
          const srcDir = path.join(buildDir, zipName.replace(".zip", ""))
          const appDir = path.join(srcDir, "Apexo.app", "Contents")
          await mkdir(path.join(appDir, "MacOS"), { recursive: true })
          await writeFile(
            path.join(appDir, "Info.plist"),
            `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${bundleId}</string></dict></plist>`,
          )
          await writeFile(path.join(appDir, "version.txt"), versionText)
          const zipPath = path.join(updatesDir, zipName)
          await execFileAsync("/usr/bin/ditto", ["-c", "-k", "--keepParent", path.join(srcDir, "Apexo.app"), zipPath])
          const bytes = await readFile(zipPath)
          return { zipPath, sha256: sha256Hex(bytes) }
        }

        // Rejects mismatched CFBundleIdentifier even with valid zip hash.
        const wrongBundle = await createZip("com.evil.other", "9.9.9", "wrong-bundle.zip")
        const wrongScript = await writeHelperScript(updatesDir, "sh", getHelperScripts().macosZip)
        await expect(
          execFileAsync("/bin/sh", [wrongScript], {
            env: {
              ...process.env,
              APEXO_UPDATE_PID: "999999",
              APEXO_UPDATE_ARCHIVE: wrongBundle.zipPath,
              APEXO_UPDATE_SHA256: wrongBundle.sha256,
              APEXO_UPDATE_TARGET_APP: targetApp,
              APEXO_UPDATE_BUNDLE_ID: "com.apexolab.desktop",
              APEXO_UPDATE_WORK_DIR: updatesDir,
              APEXO_UPDATE_SCRIPT: wrongScript,
              APEXO_UPDATE_RELAUNCH: "0",
            },
          }),
        ).rejects.toThrow()
        expect(await readFile(path.join(targetApp, "Contents", "version.txt"), "utf8")).toBe("1.3.0")

        // Valid archive + matching bundle ID + matching SHA-256 replaces the .app cleanly.
        const valid = await createZip("com.apexolab.desktop", "1.4.0", "apexo-desktop-mac-arm64.zip")
        const validScript = await writeHelperScript(updatesDir, "sh", getHelperScripts().macosZip)
        await execFileAsync("/bin/sh", [validScript], {
          env: {
            ...process.env,
            APEXO_UPDATE_PID: "999999",
            APEXO_UPDATE_ARCHIVE: valid.zipPath,
            APEXO_UPDATE_SHA256: valid.sha256,
            APEXO_UPDATE_TARGET_APP: targetApp,
            APEXO_UPDATE_BUNDLE_ID: "com.apexolab.desktop",
            APEXO_UPDATE_WORK_DIR: updatesDir,
            APEXO_UPDATE_SCRIPT: validScript,
            APEXO_UPDATE_RELAUNCH: "0",
          },
        })
        expect(await readFile(path.join(targetApp, "Contents", "version.txt"), "utf8")).toBe("1.4.0")
      })
    })
  }

  test("a missing installer helper leaves the running app and its sidecars intact", async () => {
    await withTempDir(async (dir) => {
      const events: string[] = []
      await expect(
        runPlatformInstall({
          filePath: path.join(dir, "apexo-desktop-win-x64.exe"),
          expectedSha256: "a".repeat(64),
          updatesDir: dir,
          target: { platform: "win32", arch: "x64", installMode: "auto" },
          stopSidecars: async () => {
            events.push("stop")
          },
          quitApp: () => events.push("quit"),
          openPath: async () => "",
          showItemInFolder: () => undefined,
          spawnProcess: () => spawn(path.join(dir, "missing-helper")),
        }),
      ).rejects.toThrow()
      expect(events).toEqual([])
    })
  })

  test("runPlatformInstall hands off Windows NSIS via hidden PowerShell helper and falls back to openPath for manual installers", async () => {
    await withTempDir(async (dir) => {
      const updatesDir = path.join(dir, "updates")
      const events: string[] = []
      let spawnedCommand = ""
      let spawnedEnv: Record<string, string | undefined> | undefined

      await runPlatformInstall({
        filePath: path.join(updatesDir, "1.4.0", "apexo-desktop-win-x64.exe"),
        expectedSha256: "a".repeat(64),
        updatesDir,
        target: { platform: "win32", arch: "x64", installMode: "auto" },
        stopSidecars: async () => {
          events.push("stopSidecars")
        },
        quitApp: () => {
          events.push("quitApp")
        },
        openPath: async () => "",
        showItemInFolder: () => undefined,
        spawnProcess: (command, _args, opts) => {
          events.push("spawn")
          spawnedCommand = command
          spawnedEnv = opts.env
          return spawn(process.execPath, ["-e", ""], { stdio: "ignore" })
        },
      })

      expect(events).toEqual(["spawn", "stopSidecars", "quitApp"])
      expect(spawnedCommand).toBe("powershell.exe")
      expect(spawnedEnv?.APEXO_UPDATE_SHA256).toBe("a".repeat(64))

      const revealed: string[] = []
      await runPlatformInstall({
        filePath: path.join(updatesDir, "1.4.0", "apexo-desktop-linux-amd64.deb"),
        expectedSha256: "b".repeat(64),
        updatesDir,
        target: { platform: "linux", arch: "x64", installMode: "manual", packageKind: "deb", appImagePath: null },
        stopSidecars: async () => undefined,
        quitApp: () => undefined,
        openPath: async () => "failed to open",
        showItemInFolder: (p) => revealed.push(p),
      })
      expect(revealed).toEqual([path.join(updatesDir, "1.4.0", "apexo-desktop-linux-amd64.deb")])
    })
  })
})
