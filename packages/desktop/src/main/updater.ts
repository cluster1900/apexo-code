import type { UpdateCheckResult } from "../preload/types"

export const LATEST_RELEASE_API_URL = "https://api.github.com/repos/cluster1900/apexo-code/releases/latest"
export const RELEASES_PAGE_URL = "https://github.com/cluster1900/apexo-code/releases"

const DEFAULT_TIMEOUT_MS = 10_000
// Official SemVer 2.0.0 grammar: disallows leading zeros in numeric identifiers and empty build metadata.
const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/
const DIGITS_PATTERN = /^\d+$/

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

type ParsedSemver = {
  major: number
  minor: number
  patch: number
  prerelease: string[]
}

export async function checkForUpdates(options: {
  currentVersion: string
  fetch?: FetchLike
  url?: string
  timeoutMs?: number
}): Promise<UpdateCheckResult> {
  if (!parseSemver(options.currentVersion)) {
    throw new Error(`Invalid current version: ${options.currentVersion}`)
  }

  const controller = new AbortController()
  const timeoutError = new Error("Update check timed out")
  const timer = setTimeout(() => controller.abort(timeoutError), options.timeoutMs ?? DEFAULT_TIMEOUT_MS)

  const payload = await (async () => {
    const response = await withAbort(
      (options.fetch ?? fetch)(options.url ?? LATEST_RELEASE_API_URL, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": `Apexo-Desktop/${options.currentVersion}`,
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: controller.signal,
      }),
      controller.signal,
      timeoutError,
    )

    if (!response.ok) {
      throw new Error(`GitHub release check failed with status ${response.status}`)
    }

    return withAbort(response.json(), controller.signal, timeoutError)
  })().finally(() => clearTimeout(timer))

  if (!isRecord(payload)) {
    throw new Error("Invalid GitHub release payload")
  }
  if (payload.draft === true || payload.prerelease === true) {
    throw new Error("Latest GitHub release is not a stable release")
  }
  if (typeof payload.tag_name !== "string") {
    throw new Error("GitHub release payload missing tag_name")
  }

  const version = normalizeVersion(payload.tag_name)
  const compared = compareSemver(version, options.currentVersion)
  if (compared === null) {
    throw new Error(`Invalid release version: ${payload.tag_name}`)
  }

  return {
    updateAvailable: compared > 0,
    version,
    url: resolveReleaseURL(payload.html_url),
  }
}

export function compareSemver(a: string, b: string): number | null {
  const left = parseSemver(a)
  const right = parseSemver(b)
  if (!left || !right) return null

  if (left.major !== right.major) return left.major > right.major ? 1 : -1
  if (left.minor !== right.minor) return left.minor > right.minor ? 1 : -1
  if (left.patch !== right.patch) return left.patch > right.patch ? 1 : -1

  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0
  if (left.prerelease.length === 0) return 1
  if (right.prerelease.length === 0) return -1

  const length = Math.max(left.prerelease.length, right.prerelease.length)
  for (let i = 0; i < length; i++) {
    const l = left.prerelease[i]
    const r = right.prerelease[i]
    if (l === undefined) return -1
    if (r === undefined) return 1
    if (l === r) continue

    const lNum = DIGITS_PATTERN.test(l)
    const rNum = DIGITS_PATTERN.test(r)
    if (lNum && rNum) return Number(l) > Number(r) ? 1 : -1
    if (lNum) return -1
    if (rNum) return 1
    return l > r ? 1 : -1
  }

  return 0
}

function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^[vV]/, "")
}

function parseSemver(raw: string): ParsedSemver | null {
  const match = SEMVER_PATTERN.exec(normalizeVersion(raw))
  if (!match) return null

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  }
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal, fallback: Error): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason instanceof Error ? signal.reason : fallback)
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason instanceof Error ? signal.reason : fallback)
    signal.addEventListener("abort", onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener("abort", onAbort)
        reject(error)
      },
    )
  })
}

function resolveReleaseURL(value: unknown): string {
  if (typeof value !== "string" || !URL.canParse(value)) return RELEASES_PAGE_URL
  const parsed = new URL(value)
  if (parsed.protocol !== "https:" || parsed.hostname !== "github.com") return RELEASES_PAGE_URL
  if (!parsed.pathname.startsWith("/cluster1900/apexo-code/releases")) return RELEASES_PAGE_URL
  return parsed.href
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
