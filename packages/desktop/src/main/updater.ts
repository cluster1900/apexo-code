import { createHash, randomUUID, timingSafeEqual } from "node:crypto"
import { constants, createReadStream } from "node:fs"
import { lstat, mkdir, open, readdir, rename, rm } from "node:fs/promises"
import path from "node:path"
import type {
  UpdateErrorCode,
  UpdateInstallMode,
  UpdateState,
  UpdateVerificationSource,
} from "@apexo/app/updater/types"
import type { UpdateCheckResult } from "../preload/types"
import {
  detectInstallContext,
  runPlatformInstall,
  selectReleaseAsset,
  type InstallContextOptions,
  type InstallHandoffInput,
  type PlatformInstallTarget,
  type ReleaseAssetCandidate,
} from "./updater-installer"

export const GITHUB_OWNER = "cluster1900"
export const GITHUB_REPO = "apexo-code"
export const LATEST_RELEASE_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`
export const CHECKSUM_ASSET_NAME = "SHA256SUMS"

const DEFAULT_TIMEOUT_MS = 10_000
const DOWNLOAD_TIMEOUT_MS = 20 * 60 * 1000
const CHUNK_IDLE_TIMEOUT_MS = 60_000
const MAX_DOWNLOAD_ATTEMPTS = 4
const DOWNLOAD_RETRY_DELAY_MS = 3_000
const INITIAL_BACKGROUND_DELAY_MS = 15_000
const BACKGROUND_POLL_INTERVAL_MS = 60 * 60 * 1000
const FAILURE_RETRY_BASE_MS = 5 * 60 * 1000
const FAILURE_RETRY_MAX_MS = 30 * 60 * 1000
const FOCUS_CHECK_COOLDOWN_MS = 15 * 60 * 1000
const PROGRESS_EMIT_INTERVAL_MS = 200
const MAX_REDIRECTS = 5
const MAX_CHECKSUM_FILE_BYTES = 256 * 1024
const MAX_ASSET_BYTES = 1024 * 1024 * 1024
const CONTENT_RANGE_PATTERN = /^bytes (\d+)-(\d+)\/(\d+)$/

// Official SemVer 2.0.0 grammar: disallows leading zeros in numeric identifiers and empty build metadata.
const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/
const DIGITS_PATTERN = /^\d+$/
const SHA256_HEX_PATTERN = /^[0-9a-fA-F]{64}$/
const GITHUB_SHA256_DIGEST_PATTERN = /^sha256:([0-9a-fA-F]{64})$/
const SHA256SUMS_LINE_PATTERN = /^([0-9a-fA-F]{64}) [ *]([^\r\n/\\]+)$/
const SAFE_NAME_PATTERN = /^[A-Za-z0-9._-]+$/
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "github-releases.githubusercontent.com",
])

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

type ParsedSemver = {
  major: number
  minor: number
  patch: number
  prerelease: string[]
}

export type ParsedRelease = {
  tagName: string
  version: string
  releaseUrl: string
  assets: ReleaseAssetCandidate[]
}

export type StagedUpdateRecord = {
  version: string
  tagName: string
  assetName: string
  filePath: string
  sha256: string
  size: number
  releaseUrl: string
  sha256SumsUrl: string
  installMode: UpdateInstallMode
  verifiedSources: UpdateVerificationSource[]
  verifiedAt: number
}

export type UpdaterLogger = {
  log: (message: string, meta?: Record<string, unknown>) => void
  warn: (message: string, meta?: unknown) => void
  error: (message: string, meta?: unknown) => void
}

export type UpdaterControllerOptions = {
  currentVersion: string
  updatesDir: string
  enabled: boolean
  fetch?: FetchLike
  apiUrl?: string
  timeoutMs?: number
  downloadTimeoutMs?: number
  chunkIdleTimeoutMs?: number
  maxDownloadAttempts?: number
  downloadRetryDelayMs?: number
  initialDelayMs?: number
  pollIntervalMs?: number
  failureRetryBaseMs?: number
  focusCheckCooldownMs?: number
  readAutoUpdateEnabled?: () => boolean
  writeAutoUpdateEnabled?: (enabled: boolean) => void
  readDismissedVersion?: () => string | null
  writeDismissedVersion?: (version: string | null) => void
  detectTarget?: () => Promise<PlatformInstallTarget>
  installContextOptions?: InstallContextOptions
  runInstall?: (input: InstallHandoffInput) => Promise<void>
  stopSidecars: () => Promise<void>
  quitApp: () => void
  openPath: (targetPath: string) => Promise<string>
  showItemInFolder: (targetPath: string) => void
  logger?: UpdaterLogger
  now?: () => number
}

export type UpdaterController = {
  getState: () => UpdateState
  subscribe: (listener: (state: UpdateState) => void) => () => void
  checkAndDownload: (options?: { silent?: boolean }) => Promise<UpdateState>
  installUpdate: (version: string) => Promise<void>
  setAutoUpdateEnabled: (enabled: boolean) => UpdateState
  dismissVersion: (version: string) => UpdateState
  startBackgroundLoop: () => void
  stopBackgroundLoop: () => void
  triggerBackgroundCheck: () => void
}

export class UpdaterError extends Error {
  readonly code: UpdateErrorCode
  readonly version?: string
  readonly releaseUrl?: string

  constructor(code: UpdateErrorCode, message: string, meta?: { version?: string; releaseUrl?: string }) {
    super(message)
    this.name = "UpdaterError"
    this.code = code
    this.version = meta?.version
    this.releaseUrl = meta?.releaseUrl
  }
}

export async function checkForUpdates(options: {
  currentVersion: string
  fetch?: FetchLike
  url?: string
  timeoutMs?: number
}): Promise<UpdateCheckResult> {
  if (!parseSemver(options.currentVersion)) {
    throw new UpdaterError("release-invalid", `Invalid current version: ${options.currentVersion}`)
  }

  const fetched = await fetchLatestRelease({
    currentVersion: options.currentVersion,
    fetch: options.fetch ?? fetch,
    url: options.url ?? LATEST_RELEASE_API_URL,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  })
  if (fetched.notModified || !fetched.release) {
    throw new UpdaterError("release-invalid", "Unexpected empty GitHub release payload")
  }

  const compared = compareSemver(fetched.release.version, options.currentVersion)
  if (compared === null) {
    throw new UpdaterError("release-invalid", `Invalid release version: ${fetched.release.tagName}`)
  }

  return {
    updateAvailable: compared > 0,
    version: fetched.release.version,
    url: fetched.release.releaseUrl,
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

export function parseSha256Sums(content: string): Map<string, string> {
  const entries = new Map<string, string>()
  const lines = content.replaceAll("\r\n", "\n").split("\n")

  for (const rawLine of lines) {
    const line = rawLine.trimEnd()
    if (!line) continue
    const match = SHA256SUMS_LINE_PATTERN.exec(line)
    if (!match) {
      throw new UpdaterError("release-invalid", `Malformed SHA256SUMS entry: ${line.slice(0, 80)}`)
    }
    const digest = match[1].toLowerCase()
    const fileName = match[2]
    if (!SAFE_NAME_PATTERN.test(fileName) || fileName === "." || fileName === "..") {
      throw new UpdaterError("release-invalid", `Unsafe asset name in SHA256SUMS: ${fileName}`)
    }
    const existing = entries.get(fileName)
    if (existing && !constantTimeHashEquals(existing, digest)) {
      throw new UpdaterError("hash-mismatch", `Conflicting SHA256SUMS entries for ${fileName}`)
    }
    entries.set(fileName, digest)
  }

  if (entries.size === 0) {
    throw new UpdaterError("checksum-missing", "SHA256SUMS contains no checksum entries")
  }

  return entries
}

export function constantTimeHashEquals(left: string, right: string): boolean {
  if (!SHA256_HEX_PATTERN.test(left) || !SHA256_HEX_PATTERN.test(right)) return false
  const leftBytes = Buffer.from(left.toLowerCase(), "hex")
  const rightBytes = Buffer.from(right.toLowerCase(), "hex")
  if (leftBytes.length !== 32 || rightBytes.length !== 32) return false
  return timingSafeEqual(leftBytes, rightBytes)
}

export function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex")
}

export async function hashRegularFile(filePath: string): Promise<{ sha256: string; size: number }> {
  const info = await lstat(filePath)
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new UpdaterError("tampered", `Refusing to hash non-regular file: ${path.basename(filePath)}`)
  }

  const hash = createHash("sha256")
  let bytesRead = 0
  for await (const chunk of createReadStream(filePath)) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk
    bytesRead += buf.byteLength
    hash.update(buf)
  }

  if (bytesRead !== info.size) {
    throw new UpdaterError("tampered", `File size changed during SHA-256 verification: ${path.basename(filePath)}`)
  }

  return {
    sha256: hash.digest("hex"),
    size: bytesRead,
  }
}

export function createUpdaterController(options: UpdaterControllerOptions): UpdaterController {
  const fetchImpl = options.fetch ?? fetch
  const apiUrl = options.apiUrl ?? LATEST_RELEASE_API_URL
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const downloadTimeoutMs = options.downloadTimeoutMs ?? DOWNLOAD_TIMEOUT_MS
  const chunkIdleTimeoutMs = options.chunkIdleTimeoutMs ?? CHUNK_IDLE_TIMEOUT_MS
  const maxDownloadAttempts = Math.max(1, options.maxDownloadAttempts ?? MAX_DOWNLOAD_ATTEMPTS)
  const downloadRetryDelayMs = Math.max(0, options.downloadRetryDelayMs ?? DOWNLOAD_RETRY_DELAY_MS)
  const initialDelayMs = options.initialDelayMs ?? INITIAL_BACKGROUND_DELAY_MS
  const pollIntervalMs = options.pollIntervalMs ?? BACKGROUND_POLL_INTERVAL_MS
  const failureRetryBaseMs = Math.max(0, options.failureRetryBaseMs ?? FAILURE_RETRY_BASE_MS)
  const failureRetryMaxMs = Math.max(failureRetryBaseMs, FAILURE_RETRY_MAX_MS)
  const focusCheckCooldownMs = Math.max(0, options.focusCheckCooldownMs ?? FOCUS_CHECK_COOLDOWN_MS)
  const now = options.now ?? (() => Date.now())
  const logger: UpdaterLogger = options.logger ?? {
    log: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  }

  let autoUpdateEnabled = options.readAutoUpdateEnabled ? options.readAutoUpdateEnabled() : true
  let dismissedVersion = options.readDismissedVersion ? options.readDismissedVersion() : null
  let state: UpdateState = { status: "idle", autoUpdateEnabled }
  let staged: StagedUpdateRecord | null = null
  let cachedTarget: PlatformInstallTarget | null = null
  let lastEtag: string | null = null
  let lastRelease: ParsedRelease | null = null
  let lastCheckAt = 0
  let consecutiveFailures = 0
  let inflightCheck: Promise<UpdateState> | null = null
  let inflightSilent = true
  let inflightInstall: Promise<void> | null = null
  let startupTimer: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null

  const listeners = new Set<(next: UpdateState) => void>()

  const emit = (next: UpdateState) => {
    state = next
    for (const listener of listeners) {
      listener(next)
    }
  }

  const resolveTarget = async () => {
    if (cachedTarget) return cachedTarget
    cachedTarget = await (options.detectTarget
      ? options.detectTarget()
      : detectInstallContext(options.installContextOptions))
    return cachedTarget
  }

  const purgeStagedVersion = async (version: string) => {
    const versionDir = safeVersionDir(options.updatesDir, version)
    if (staged?.version === version) staged = null
    await assertNotSymlinkDir(options.updatesDir)
      .then(() => rm(versionDir, { recursive: true, force: true }))
      .catch(() => undefined)
  }

  const cleanupStartupArtifacts = async () => {
    const entries = await assertNotSymlinkDir(options.updatesDir)
      .then(() => readdir(options.updatesDir, { withFileTypes: true }))
      .catch(() => [])
    for (const entry of entries) {
      const fullPath = path.join(options.updatesDir, entry.name)
      if (entry.isFile() && (entry.name.startsWith("install-helper-") || entry.name.endsWith(".part"))) {
        await rm(fullPath, { force: true }).catch(() => undefined)
        continue
      }
      if (!entry.isDirectory()) continue
      if (entry.name.startsWith("stage.")) {
        await rm(fullPath, { recursive: true, force: true }).catch(() => undefined)
        continue
      }
      const compared = compareSemver(entry.name, options.currentVersion)
      if (compared === null) continue
      if (compared <= 0) {
        await rm(fullPath, { recursive: true, force: true }).catch(() => undefined)
        continue
      }
      const inner = await readdir(fullPath, { withFileTypes: true }).catch(() => [])
      for (const file of inner) {
        if (!file.name.endsWith(".tmp")) continue
        await rm(path.join(fullPath, file.name), { force: true }).catch(() => undefined)
      }
    }
  }

  const clearRetryTimer = () => {
    if (!retryTimer) return
    clearTimeout(retryTimer)
    retryTimer = null
  }

  const scheduleFailureRetry = () => {
    if (!options.enabled || !autoUpdateEnabled) return
    consecutiveFailures += 1
    const delay = Math.min(failureRetryMaxMs, failureRetryBaseMs * 2 ** (consecutiveFailures - 1))
    clearRetryTimer()
    retryTimer = setTimeout(() => {
      retryTimer = null
      if (!autoUpdateEnabled) return
      void checkAndDownload({ silent: true })
    }, delay)
    retryTimer.unref?.()
  }

  const runCheckAndDownload = async (): Promise<UpdateState> => {
    const checkedAt = now()
    lastCheckAt = checkedAt
    clearRetryTimer()
    const previousState = state

    if (!parseSemver(options.currentVersion)) {
      const err = new UpdaterError("release-invalid", `Invalid current version: ${options.currentVersion}`)
      return handleCheckFailure(err, previousState, checkedAt)
    }

    if (!inflightSilent) {
      emit({ status: "checking", autoUpdateEnabled, checkedAt })
    }

    let available: ParsedRelease | undefined
    try {
      const fetched = await fetchLatestRelease({
        currentVersion: options.currentVersion,
        fetch: fetchImpl,
        url: apiUrl,
        timeoutMs,
        etag: inflightSilent ? lastEtag : null,
      })

      const release = fetched.notModified ? lastRelease : fetched.release
      if (!release) {
        throw new UpdaterError("release-invalid", "GitHub release metadata was unavailable")
      }
      if (!fetched.notModified) {
        lastRelease = release
        lastEtag = fetched.etag
      }

      const compared = compareSemver(release.version, options.currentVersion)
      if (compared === null) {
        throw new UpdaterError("release-invalid", `Invalid release version: ${release.tagName}`)
      }

      if (compared <= 0) {
        staged = null
        consecutiveFailures = 0
        emit({
          status: "up-to-date",
          autoUpdateEnabled,
          version: options.currentVersion,
          checkedAt,
        })
        return state
      }

      available = release
      const target = await resolveTarget()
      const selected = selectReleaseAsset(release.assets, target)
      if (!selected) {
        throw new UpdaterError(
          "asset-missing",
          `No Desktop installer asset found in ${release.tagName} for ${target.platform}/${target.arch}`,
          { version: release.version, releaseUrl: release.releaseUrl },
        )
      }

      // Pass 1: Fetch SHA256SUMS, verify SHA256SUMS digest if provided, and cross-check target asset digest.
      const checksum = await resolveVerifiedChecksum({
        release,
        targetAsset: selected.asset,
        currentVersion: options.currentVersion,
        fetch: fetchImpl,
        timeoutMs,
      })

      const versionDir = safeVersionDir(options.updatesDir, release.version)
      const finalPath = path.join(versionDir, selected.asset.name)
      assertPathInside(options.updatesDir, finalPath)

      // Never trust previously cached files blindly: re-hash from disk against live verified checksum.
      const reused = await tryReuseVerifiedCache({
        updatesDir: options.updatesDir,
        versionDir,
        filePath: finalPath,
        expectedSha256: checksum.sha256,
        expectedSize: selected.asset.size,
      })

      let verifiedSize = reused?.size ?? 0
      if (!reused) {
        const partName = `.${selected.asset.name}.${checksum.sha256.slice(0, 16)}.part`
        const partPath = path.join(versionDir, partName)
        assertPathInside(options.updatesDir, partPath)

        await ensurePrivateDir(options.updatesDir)
        await ensurePrivateDir(versionDir)
        await cleanUnrelatedVersionFiles(versionDir, partName)

        const initialResumeOffset = await inspectResumablePart(partPath, selected.asset.size)
        logger.log("desktop update available, starting download", {
          version: release.version,
          assetName: selected.asset.name,
          size: selected.asset.size,
          installMode: selected.installMode,
          resumeOffset: initialResumeOffset,
        })

        const totalBytes = selected.asset.size > 0 ? selected.asset.size : null
        let lastProgressEmit = 0
        emit({
          status: "downloading",
          autoUpdateEnabled,
          version: release.version,
          releaseUrl: release.releaseUrl,
          assetName: selected.asset.name,
          downloadedBytes: initialResumeOffset,
          totalBytes,
          checkedAt,
        })

        // Pass 2 (streaming hash + exact size) & Pass 3 (independent disk re-read hash before promotion).
        const downloaded = await downloadAndDoubleVerifyAsset({
          asset: selected.asset,
          version: release.version,
          releaseUrl: release.releaseUrl,
          expectedSha256: checksum.sha256,
          updatesDir: options.updatesDir,
          versionDir,
          partPath,
          finalPath,
          currentVersion: options.currentVersion,
          fetch: fetchImpl,
          downloadTimeoutMs,
          chunkIdleTimeoutMs,
          maxAttempts: maxDownloadAttempts,
          retryDelayMs: downloadRetryDelayMs,
          logger,
          onProgress: (downloadedBytes, knownTotal) => {
            const tick = now()
            if (tick - lastProgressEmit < PROGRESS_EMIT_INTERVAL_MS && downloadedBytes !== knownTotal) return
            lastProgressEmit = tick
            emit({
              status: "downloading",
              autoUpdateEnabled,
              version: release.version,
              releaseUrl: release.releaseUrl,
              assetName: selected.asset.name,
              downloadedBytes,
              totalBytes: knownTotal,
              checkedAt,
            })
          },
          onVerifying: () => {
            emit({
              status: "verifying",
              autoUpdateEnabled,
              version: release.version,
              releaseUrl: release.releaseUrl,
              assetName: selected.asset.name,
              checkedAt,
            })
          },
        })
        verifiedSize = downloaded.size
      }

      const record: StagedUpdateRecord = {
        version: release.version,
        tagName: release.tagName,
        assetName: selected.asset.name,
        filePath: finalPath,
        sha256: checksum.sha256,
        size: verifiedSize,
        releaseUrl: release.releaseUrl,
        sha256SumsUrl: checksum.sha256SumsUrl,
        installMode: selected.installMode,
        verifiedSources: checksum.sources,
        verifiedAt: now(),
      }

      await writeStagedManifest(versionDir, record)
      await pruneOtherStagedVersions(options.updatesDir, release.version)

      staged = record
      consecutiveFailures = 0
      logger.log("desktop update downloaded and verified", {
        version: record.version,
        assetName: record.assetName,
        sha256: record.sha256,
        size: record.size,
        installMode: record.installMode,
        verifiedSources: record.verifiedSources,
        reusedCache: Boolean(reused),
      })

      emit({
        status: "ready",
        autoUpdateEnabled,
        version: record.version,
        releaseUrl: record.releaseUrl,
        assetName: record.assetName,
        sha256: record.sha256,
        size: record.size,
        installMode: record.installMode,
        verifiedSources: record.verifiedSources,
        dismissed: !inflightSilent ? false : dismissedVersion === record.version,
        checkedAt,
      })

      if (!inflightSilent && dismissedVersion === record.version) {
        dismissedVersion = null
        options.writeDismissedVersion?.(null)
      }

      return state
    } catch (error) {
      return handleCheckFailure(error, previousState, checkedAt, available)
    }
  }

  const handleCheckFailure = (
    error: unknown,
    previousState: UpdateState,
    checkedAt: number,
    available?: ParsedRelease,
  ): UpdateState => {
    const silent = inflightSilent
    const normalized = toUpdaterError(error, "network")
    // Checksum and filesystem errors may carry no metadata even after discovery.
    const version = normalized.version ?? available?.version
    const securityError = normalized.code === "hash-mismatch" || normalized.code === "tampered"
    const transientError = normalized.code === "network" || normalized.code === "download-failed"
    if (securityError) {
      logger.error("desktop update verification failed", {
        code: normalized.code,
        message: normalized.message,
        version,
      })
    }
    if (!securityError) {
      logger.warn("desktop update check failed", {
        code: normalized.code,
        message: normalized.message,
        version,
        silent,
      })
    }
    if (transientError) {
      scheduleFailureRetry()
    }

    if (silent && !securityError) {
      if (previousState.status === "ready") {
        emit({ ...previousState, autoUpdateEnabled })
        return state
      }
      if (previousState.status === "up-to-date" && !version) {
        emit({ ...previousState, autoUpdateEnabled })
        return state
      }
      emit({ status: "idle", autoUpdateEnabled, checkedAt })
      return state
    }

    emit({
      status: "error",
      autoUpdateEnabled,
      code: normalized.code,
      message: normalized.message,
      version,
      releaseUrl: normalized.releaseUrl ?? available?.releaseUrl ?? RELEASES_PAGE_URL,
      checkedAt,
    })
    return state
  }

  const checkAndDownload = (callOptions?: { silent?: boolean }): Promise<UpdateState> => {
    const silent = callOptions?.silent === true
    if (inflightInstall || state.status === "installing") return Promise.resolve(state)
    if (silent && !autoUpdateEnabled) return Promise.resolve(state)
    if (inflightCheck) {
      if (!silent && inflightSilent) {
        inflightSilent = false
        if (state.status === "idle" || state.status === "up-to-date") {
          emit({ status: "checking", autoUpdateEnabled, checkedAt: now() })
        }
      }
      return inflightCheck
    }
    inflightSilent = silent
    inflightCheck = runCheckAndDownload().finally(() => {
      inflightCheck = null
    })
    return inflightCheck
  }

  const runInstallUpdate = async (version: string): Promise<void> => {
    // A persistent toast can outlive a background check that replaced or rejected its release.
    if (inflightCheck) await inflightCheck
    if (!staged || state.status !== "ready" || staged.version !== version) {
      throw new UpdaterError("install-failed", "No verified update is staged for installation")
    }
    const currentStaged = staged
    const checkedAt = now()

    if (compareSemver(currentStaged.version, options.currentVersion) !== 1) {
      await purgeStagedVersion(currentStaged.version)
      const err = new UpdaterError("tampered", "Refusing to install non-upgrade version", {
        version: currentStaged.version,
        releaseUrl: currentStaged.releaseUrl,
      })
      emit({
        status: "error",
        autoUpdateEnabled,
        code: err.code,
        message: err.message,
        version: err.version,
        releaseUrl: err.releaseUrl,
        checkedAt,
      })
      throw err
    }

    emit({
      status: "installing",
      autoUpdateEnabled,
      version: currentStaged.version,
      assetName: currentStaged.assetName,
      installMode: currentStaged.installMode,
      checkedAt,
    })

    // Pass 4a: Local disk integrity + symlink check right before install (TOCTOU defense).
    try {
      assertPathInside(options.updatesDir, currentStaged.filePath)
      await assertNotSymlinkDir(options.updatesDir)
      await assertNotSymlinkDir(path.dirname(currentStaged.filePath))
      const disk = await hashRegularFile(currentStaged.filePath)
      if (disk.size !== currentStaged.size || !constantTimeHashEquals(disk.sha256, currentStaged.sha256)) {
        throw new UpdaterError(
          "tampered",
          `Staged update ${currentStaged.assetName} failed pre-install SHA-256 verification`,
          { version: currentStaged.version, releaseUrl: currentStaged.releaseUrl },
        )
      }
    } catch (error) {
      await purgeStagedVersion(currentStaged.version)
      const tampered = toUpdaterError(error, "tampered", {
        version: currentStaged.version,
        releaseUrl: currentStaged.releaseUrl,
      })
      logger.error("pre-install local hash verification failed", {
        assetName: currentStaged.assetName,
        message: tampered.message,
      })
      emit({
        status: "error",
        autoUpdateEnabled,
        code: "tampered",
        message: tampered.message,
        version: currentStaged.version,
        releaseUrl: currentStaged.releaseUrl,
        checkedAt,
      })
      throw tampered
    }

    // Pass 4b: Live remote SHA256SUMS re-confirmation (aborts hard on hash change or removed release; tolerates offline).
    try {
      await reconfirmRemoteChecksum({
        staged: currentStaged,
        currentVersion: options.currentVersion,
        fetch: fetchImpl,
        timeoutMs,
        logger,
      })
    } catch (error) {
      await purgeStagedVersion(currentStaged.version)
      const tampered = toUpdaterError(error, "tampered", {
        version: currentStaged.version,
        releaseUrl: currentStaged.releaseUrl,
      })
      logger.error("pre-install remote checksum re-confirmation failed", {
        assetName: currentStaged.assetName,
        message: tampered.message,
      })
      emit({
        status: "error",
        autoUpdateEnabled,
        code: tampered.code,
        message: tampered.message,
        version: currentStaged.version,
        releaseUrl: currentStaged.releaseUrl,
        checkedAt,
      })
      throw tampered
    }

    try {
      const target = await resolveTarget()
      const handoff = options.runInstall ?? runPlatformInstall
      await handoff({
        filePath: currentStaged.filePath,
        expectedSha256: currentStaged.sha256,
        updatesDir: options.updatesDir,
        target,
        stopSidecars: options.stopSidecars,
        quitApp: options.quitApp,
        openPath: options.openPath,
        showItemInFolder: options.showItemInFolder,
      })

      if (currentStaged.installMode === "manual") {
        emit({
          status: "ready",
          autoUpdateEnabled,
          version: currentStaged.version,
          releaseUrl: currentStaged.releaseUrl,
          assetName: currentStaged.assetName,
          sha256: currentStaged.sha256,
          size: currentStaged.size,
          installMode: currentStaged.installMode,
          verifiedSources: currentStaged.verifiedSources,
          dismissed: false,
          checkedAt,
        })
      }
    } catch (error) {
      const failed = toUpdaterError(error, "install-failed", {
        version: currentStaged.version,
        releaseUrl: currentStaged.releaseUrl,
      })
      logger.error("failed to launch update installer", {
        assetName: currentStaged.assetName,
        message: failed.message,
      })
      emit({
        status: "error",
        autoUpdateEnabled,
        code: "install-failed",
        message: failed.message,
        version: currentStaged.version,
        releaseUrl: currentStaged.releaseUrl,
        checkedAt,
      })
      throw failed
    }
  }

  const installUpdate = (version: string): Promise<void> => {
    if (inflightInstall) return inflightInstall
    inflightInstall = runInstallUpdate(version).finally(() => {
      inflightInstall = null
    })
    return inflightInstall
  }

  const setAutoUpdateEnabled = (enabled: boolean): UpdateState => {
    autoUpdateEnabled = enabled
    options.writeAutoUpdateEnabled?.(enabled)
    emit({ ...state, autoUpdateEnabled })
    if (!enabled) {
      consecutiveFailures = 0
      stopBackgroundLoop()
      return state
    }
    if (options.enabled) schedulePoll()
    return state
  }

  const dismissVersion = (version: string): UpdateState => {
    dismissedVersion = version
    options.writeDismissedVersion?.(version)
    if (state.status === "ready" && state.version === version) {
      emit({ ...state, dismissed: true })
    }
    return state
  }

  const schedulePoll = () => {
    if (pollTimer) return
    pollTimer = setInterval(() => {
      if (!autoUpdateEnabled) return
      void checkAndDownload({ silent: true })
    }, pollIntervalMs)
    pollTimer.unref?.()
  }

  const startBackgroundLoop = () => {
    void cleanupStartupArtifacts()
    if (!options.enabled || !autoUpdateEnabled) return
    if (startupTimer || pollTimer) return

    startupTimer = setTimeout(() => {
      startupTimer = null
      if (!autoUpdateEnabled) return
      void checkAndDownload({ silent: true })
      schedulePoll()
    }, initialDelayMs)
    startupTimer.unref?.()
  }

  const stopBackgroundLoop = () => {
    if (startupTimer) {
      clearTimeout(startupTimer)
      startupTimer = null
    }
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    clearRetryTimer()
  }

  const triggerBackgroundCheck = () => {
    if (!options.enabled || !autoUpdateEnabled) return
    if (startupTimer || inflightCheck || inflightInstall || state.status === "installing" || state.status === "ready") {
      return
    }
    if (lastCheckAt > 0 && now() - lastCheckAt < focusCheckCooldownMs) return
    void checkAndDownload({ silent: true })
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      listener(state)
      return () => {
        listeners.delete(listener)
      }
    },
    checkAndDownload,
    installUpdate,
    setAutoUpdateEnabled,
    dismissVersion,
    startBackgroundLoop,
    stopBackgroundLoop,
    triggerBackgroundCheck,
  }
}

async function fetchLatestRelease(input: {
  currentVersion: string
  fetch: FetchLike
  url: string
  timeoutMs: number
  etag?: string | null
}): Promise<{ notModified: boolean; etag: string | null; release: ParsedRelease | null }> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": `Apexo-Desktop/${input.currentVersion}`,
    "X-GitHub-Api-Version": "2022-11-28",
  }
  if (input.etag) headers["If-None-Match"] = input.etag

  const { response, cleanup, signal, timeoutError } = await fetchTrusted({
    url: input.url,
    fetch: input.fetch,
    headers,
    timeoutMs: input.timeoutMs,
    allowApiHost: true,
    allowCustomInitialUrl: input.url !== LATEST_RELEASE_API_URL,
  })

  try {
    if (response.status === 304) {
      return { notModified: true, etag: input.etag ?? null, release: null }
    }
    if (!response.ok) {
      throw new UpdaterError("network", `GitHub release check failed with status ${response.status}`)
    }
    const payload = await withAbort(response.json(), signal, timeoutError)
    const release = parseGitHubReleasePayload(payload)
    return {
      notModified: false,
      etag: response.headers.get("etag"),
      release,
    }
  } finally {
    cleanup()
  }
}

function parseGitHubReleasePayload(payload: unknown): ParsedRelease {
  if (!isRecord(payload)) {
    throw new UpdaterError("release-invalid", "Invalid GitHub release payload")
  }
  if (payload.draft === true || payload.prerelease === true) {
    throw new UpdaterError("release-invalid", "Latest GitHub release is not a stable release")
  }
  if (typeof payload.tag_name !== "string") {
    throw new UpdaterError("release-invalid", "GitHub release payload missing tag_name")
  }
  const tagName = payload.tag_name.trim()
  if (!tagName || !SAFE_NAME_PATTERN.test(tagName) || tagName === "." || tagName === "..") {
    throw new UpdaterError("release-invalid", `Invalid release tag: ${payload.tag_name}`)
  }

  const version = normalizeVersion(tagName)
  if (!parseSemver(version)) {
    throw new UpdaterError("release-invalid", `Invalid release version: ${payload.tag_name}`)
  }

  const releaseUrl = resolveReleaseURL(payload.html_url)
  const rawAssets = Array.isArray(payload.assets) ? payload.assets : []
  const assets: ReleaseAssetCandidate[] = []

  for (const item of rawAssets) {
    if (!isRecord(item)) continue
    if (typeof item.name !== "string" || typeof item.browser_download_url !== "string") continue
    if (!SAFE_NAME_PATTERN.test(item.name) || item.name === "." || item.name === "..") continue
    if (!isCanonicalReleaseAssetURL(item.browser_download_url, tagName, item.name)) continue
    const size = typeof item.size === "number" && Number.isInteger(item.size) && item.size >= 0 ? item.size : 0
    const digest = parseGitHubAssetDigest(item.digest)
    assets.push({
      name: item.name,
      size,
      downloadUrl: item.browser_download_url,
      digest,
    })
  }

  return {
    tagName,
    version,
    releaseUrl,
    assets,
  }
}

async function resolveVerifiedChecksum(input: {
  release: ParsedRelease
  targetAsset: ReleaseAssetCandidate
  currentVersion: string
  fetch: FetchLike
  timeoutMs: number
}): Promise<{ sha256: string; sha256SumsUrl: string; sources: UpdateVerificationSource[] }> {
  const checksumAsset = input.release.assets.find((asset) => asset.name === CHECKSUM_ASSET_NAME)
  if (!checksumAsset) {
    throw new UpdaterError("checksum-missing", `Release ${input.release.tagName} is missing ${CHECKSUM_ASSET_NAME}`, {
      version: input.release.version,
      releaseUrl: input.release.releaseUrl,
    })
  }

  if (checksumAsset.size > MAX_CHECKSUM_FILE_BYTES) {
    throw new UpdaterError("release-invalid", `${CHECKSUM_ASSET_NAME} exceeds maximum allowed size`, {
      version: input.release.version,
      releaseUrl: input.release.releaseUrl,
    })
  }

  const rawBytes = await downloadBoundedBytes({
    url: checksumAsset.downloadUrl,
    currentVersion: input.currentVersion,
    fetch: input.fetch,
    timeoutMs: input.timeoutMs,
    maxBytes: MAX_CHECKSUM_FILE_BYTES,
  })

  if (checksumAsset.digest) {
    const actualChecksumFileDigest = sha256Hex(rawBytes)
    if (!constantTimeHashEquals(actualChecksumFileDigest, checksumAsset.digest)) {
      throw new UpdaterError(
        "hash-mismatch",
        `${CHECKSUM_ASSET_NAME} digest did not match GitHub release metadata`,
        { version: input.release.version, releaseUrl: input.release.releaseUrl },
      )
    }
  }

  const sums = parseSha256Sums(new TextDecoder("utf-8", { fatal: true }).decode(rawBytes))
  const expectedFromSums = sums.get(input.targetAsset.name)
  if (!expectedFromSums) {
    throw new UpdaterError(
      "checksum-missing",
      `${CHECKSUM_ASSET_NAME} does not contain an entry for ${input.targetAsset.name}`,
      { version: input.release.version, releaseUrl: input.release.releaseUrl },
    )
  }

  const sources: UpdateVerificationSource[] = ["sha256sums"]
  if (input.targetAsset.digest) {
    if (!constantTimeHashEquals(input.targetAsset.digest, expectedFromSums)) {
      throw new UpdaterError(
        "hash-mismatch",
        `Hash conflict for ${input.targetAsset.name}: GitHub asset digest disagrees with ${CHECKSUM_ASSET_NAME}`,
        { version: input.release.version, releaseUrl: input.release.releaseUrl },
      )
    }
    sources.push("github-asset-digest")
  }

  return {
    sha256: expectedFromSums,
    sha256SumsUrl: checksumAsset.downloadUrl,
    sources,
  }
}

async function reconfirmRemoteChecksum(input: {
  staged: StagedUpdateRecord
  currentVersion: string
  fetch: FetchLike
  timeoutMs: number
  logger: UpdaterLogger
}): Promise<void> {
  if (!isCanonicalReleaseAssetURL(input.staged.sha256SumsUrl, input.staged.tagName, CHECKSUM_ASSET_NAME)) {
    throw new UpdaterError("tampered", "Staged checksum URL is not a canonical GitHub release URL", {
      version: input.staged.version,
      releaseUrl: input.staged.releaseUrl,
    })
  }

  let responseResult: Awaited<ReturnType<typeof fetchTrusted>>
  try {
    responseResult = await fetchTrusted({
      url: input.staged.sha256SumsUrl,
      fetch: input.fetch,
      headers: {
        "User-Agent": `Apexo-Desktop/${input.currentVersion}`,
        "Cache-Control": "no-cache",
      },
      timeoutMs: input.timeoutMs,
      allowApiHost: false,
    })
  } catch (error) {
    if (error instanceof UpdaterError && error.code !== "network") throw error
    input.logger.warn("skipping remote checksum re-confirmation while offline", error)
    return
  }

  try {
    if (responseResult.response.status === 404 || responseResult.response.status === 410) {
      throw new UpdaterError(
        "tampered",
        `Release ${input.staged.tagName} ${CHECKSUM_ASSET_NAME} is no longer available on GitHub`,
        { version: input.staged.version, releaseUrl: input.staged.releaseUrl },
      )
    }
    if (!responseResult.response.ok) {
      input.logger.warn("remote checksum re-confirmation returned transient HTTP status", {
        status: responseResult.response.status,
      })
      return
    }

    let bytes: Uint8Array
    try {
      bytes = await readBoundedResponseBytes(
        responseResult.response,
        MAX_CHECKSUM_FILE_BYTES,
        responseResult.signal,
        responseResult.timeoutError,
      )
    } catch (error) {
      if (error instanceof UpdaterError && error.code !== "network") throw error
      input.logger.warn("skipping remote checksum re-confirmation after transient read failure", error)
      return
    }
    const sums = parseSha256Sums(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
    const remoteHash = sums.get(input.staged.assetName)
    if (!remoteHash || !constantTimeHashEquals(remoteHash, input.staged.sha256)) {
      throw new UpdaterError(
        "tampered",
        `Remote ${CHECKSUM_ASSET_NAME} hash for ${input.staged.assetName} no longer matches staged download`,
        { version: input.staged.version, releaseUrl: input.staged.releaseUrl },
      )
    }
  } finally {
    responseResult.cleanup()
  }
}

async function tryReuseVerifiedCache(input: {
  updatesDir: string
  versionDir: string
  filePath: string
  expectedSha256: string
  expectedSize: number
}): Promise<{ size: number } | null> {
  const dirOk = await lstat(input.updatesDir).then(
    (info) => info.isDirectory() && !info.isSymbolicLink(),
    () => false,
  )
  if (!dirOk) return null

  const versionDirOk = await lstat(input.versionDir).then(
    (info) => info.isDirectory() && !info.isSymbolicLink(),
    () => false,
  )
  if (!versionDirOk) return null

  const hashed = await hashRegularFile(input.filePath).catch(() => null)
  if (!hashed) return null
  if (input.expectedSize > 0 && hashed.size !== input.expectedSize) return null
  if (!constantTimeHashEquals(hashed.sha256, input.expectedSha256)) return null
  return { size: hashed.size }
}

class DownloadAttemptError extends Error {
  readonly cause: UpdaterError
  readonly retryable: boolean

  constructor(cause: UpdaterError, retryable: boolean) {
    super(cause.message)
    this.cause = cause
    this.retryable = retryable
  }
}

async function downloadAndDoubleVerifyAsset(input: {
  asset: ReleaseAssetCandidate
  version: string
  releaseUrl: string
  expectedSha256: string
  updatesDir: string
  versionDir: string
  partPath: string
  finalPath: string
  currentVersion: string
  fetch: FetchLike
  downloadTimeoutMs: number
  chunkIdleTimeoutMs: number
  maxAttempts: number
  retryDelayMs: number
  logger: UpdaterLogger
  onProgress: (downloadedBytes: number, totalBytes: number | null) => void
  onVerifying: () => void
}): Promise<{ size: number }> {
  const meta = { version: input.version, releaseUrl: input.releaseUrl }
  if (input.asset.size > MAX_ASSET_BYTES) {
    throw new UpdaterError("release-invalid", `Release asset ${input.asset.name} exceeds maximum allowed size`, meta)
  }

  const maxAttempts = Math.max(1, input.maxAttempts)
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let cleanup: (() => void) | null = null
    try {
      await assertNotSymlinkDir(input.updatesDir)
      await assertNotSymlinkDir(input.versionDir)
      assertPathInside(input.updatesDir, input.partPath)

      const resumeOffset = await inspectResumablePart(input.partPath, input.asset.size)
      const headers: Record<string, string> = {
        "User-Agent": `Apexo-Desktop/${input.currentVersion}`,
      }
      if (resumeOffset > 0) {
        headers.Range = `bytes=${resumeOffset}-`
      }

      const fetched = await fetchTrusted({
        url: input.asset.downloadUrl,
        fetch: input.fetch,
        headers,
        timeoutMs: input.downloadTimeoutMs,
        allowApiHost: false,
      })
      cleanup = fetched.cleanup

      if (fetched.response.status === 416 && resumeOffset > 0) {
        await rm(input.partPath, { force: true }).catch(() => undefined)
        if (attempt < maxAttempts) {
          input.logger.warn("desktop update range rejected, restarting from byte 0", {
            version: input.version,
            assetName: input.asset.name,
            attempt,
          })
          continue
        }
        throw new DownloadAttemptError(
          new UpdaterError("download-failed", `Failed to resume ${input.asset.name}: HTTP 416`, meta),
          false,
        )
      }

      if (!fetched.response.ok) {
        const retryable =
          fetched.response.status === 408 || fetched.response.status === 429 || fetched.response.status >= 500
        throw new DownloadAttemptError(
          new UpdaterError(
            "download-failed",
            `Failed to download ${input.asset.name}: HTTP ${fetched.response.status}`,
            meta,
          ),
          retryable,
        )
      }

      const contentLengthHeader = fetched.response.headers.get("content-length")
      const contentLength =
        contentLengthHeader && DIGITS_PATTERN.test(contentLengthHeader) ? Number(contentLengthHeader) : null
      if (contentLength !== null && contentLength > MAX_ASSET_BYTES) {
        throw new UpdaterError("release-invalid", `Download size ${contentLength} exceeds maximum limit`, meta)
      }

      let startOffset = 0
      let totalBytes = input.asset.size > 0 ? input.asset.size : contentLength
      let maxAllowedBytes = input.asset.size > 0 ? input.asset.size : MAX_ASSET_BYTES

      if (fetched.response.status === 206) {
        const range = parseContentRange(fetched.response.headers.get("content-range"))
        const validRange =
          range !== null && range.start === resumeOffset && range.end >= range.start && range.total > range.end
        if (!validRange) {
          await rm(input.partPath, { force: true }).catch(() => undefined)
          if (resumeOffset > 0 && attempt < maxAttempts) {
            input.logger.warn("desktop update received invalid Content-Range, restarting from byte 0", {
              version: input.version,
              assetName: input.asset.name,
              attempt,
            })
            continue
          }
          throw new DownloadAttemptError(
            new UpdaterError("download-failed", `Invalid Content-Range while resuming ${input.asset.name}`, meta),
            false,
          )
        }
        if (range.total > MAX_ASSET_BYTES) {
          throw new UpdaterError("release-invalid", `Download size ${range.total} exceeds maximum limit`, meta)
        }
        if (input.asset.size > 0 && range.total !== input.asset.size) {
          throw new UpdaterError(
            "hash-mismatch",
            `Download Content-Range total (${range.total}) does not match release asset size (${input.asset.size})`,
            meta,
          )
        }
        const expectedChunkBytes = range.end - range.start + 1
        if (contentLength !== null && contentLength !== expectedChunkBytes) {
          throw new UpdaterError(
            "hash-mismatch",
            `Download Content-Length (${contentLength}) does not match Content-Range length (${expectedChunkBytes})`,
            meta,
          )
        }
        startOffset = resumeOffset
        totalBytes = range.total
        maxAllowedBytes = range.total
      }

      if (fetched.response.status !== 206 && input.asset.size > 0 && contentLength !== null && contentLength !== input.asset.size) {
        throw new UpdaterError(
          "hash-mismatch",
          `Download Content-Length (${contentLength}) does not match release asset size (${input.asset.size})`,
          meta,
        )
      }

      const streamHash = createHash("sha256")
      if (startOffset > 0) {
        await hashPrefixInto(input.partPath, startOffset, streamHash)
      }

      const handle = await openPartHandle(input.partPath, startOffset, meta)
      let downloadedBytes = startOffset

      try {
        downloadedBytes = await writeResponseToHandle({
          response: fetched.response,
          handle,
          streamHash,
          assetName: input.asset.name,
          startOffset,
          maxAllowedBytes,
          totalBytes,
          signal: fetched.signal,
          timeoutError: fetched.timeoutError,
          chunkIdleTimeoutMs: input.chunkIdleTimeoutMs,
          onProgress: input.onProgress,
        })
      } finally {
        await handle.sync().catch(() => undefined)
        await handle.close()
      }

      if (input.asset.size > 0 && downloadedBytes < input.asset.size) {
        throw new DownloadAttemptError(
          new UpdaterError(
            "download-failed",
            `Download of ${input.asset.name} ended early (${downloadedBytes}/${input.asset.size} bytes)`,
            meta,
          ),
          true,
        )
      }
      if (downloadedBytes <= 0) {
        throw new UpdaterError("hash-mismatch", `Downloaded asset ${input.asset.name} is empty`, meta)
      }
      if (input.asset.size > 0 && downloadedBytes > input.asset.size) {
        throw new UpdaterError(
          "hash-mismatch",
          `Downloaded size (${downloadedBytes}) did not match expected size (${input.asset.size})`,
          meta,
        )
      }

      // Pass 2: Streaming hash verification across bytes 0..EOF (including any resumed prefix).
      const computedStreamHash = streamHash.digest("hex")
      if (!constantTimeHashEquals(computedStreamHash, input.expectedSha256)) {
        throw new UpdaterError("hash-mismatch", `Streaming SHA-256 mismatch for ${input.asset.name}`, meta)
      }

      // Pass 3: Re-read closed file from disk independently before promoting.
      input.onVerifying()
      const diskResult = await hashRegularFile(input.partPath)
      if (diskResult.size !== downloadedBytes || !constantTimeHashEquals(diskResult.sha256, input.expectedSha256)) {
        throw new UpdaterError("hash-mismatch", `Disk re-read SHA-256 mismatch for ${input.asset.name}`, meta)
      }

      await rename(input.partPath, input.finalPath)
      return { size: diskResult.size }
    } catch (error) {
      cleanup?.()
      cleanup = null
      const resolved = resolveDownloadAttemptError(error, meta)
      if (!resolved.preservePart) {
        await rm(input.partPath, { force: true }).catch(() => undefined)
      }
      if (resolved.preservePart) {
        const saved = await inspectResumablePart(input.partPath, input.asset.size).catch(() => 0)
        if (resolved.retryable && attempt < maxAttempts) {
          input.logger.warn("desktop update download attempt failed, retrying", {
            version: input.version,
            assetName: input.asset.name,
            attempt,
            maxAttempts,
            downloadedBytes: saved,
            message: resolved.error.message,
          })
          const backoffMs = input.retryDelayMs * 2 ** (attempt - 1)
          if (backoffMs > 0) await delayMs(backoffMs)
          continue
        }
      }
      throw resolved.error
    } finally {
      cleanup?.()
    }
  }

  throw new UpdaterError("download-failed", `Failed to download ${input.asset.name}`, meta)
}

function resolveDownloadAttemptError(
  error: unknown,
  meta: { version: string; releaseUrl: string },
): { error: UpdaterError; retryable: boolean; preservePart: boolean } {
  if (error instanceof DownloadAttemptError) {
    return { error: error.cause, retryable: error.retryable, preservePart: true }
  }
  if (error instanceof UpdaterError) {
    const transient = error.code === "network" || error.code === "download-failed"
    if (transient) {
      return {
        error: new UpdaterError("download-failed", error.message, meta),
        retryable: true,
        preservePart: true,
      }
    }
    return {
      error: new UpdaterError(error.code, error.message, meta),
      retryable: false,
      preservePart: false,
    }
  }
  return {
    error: toUpdaterError(error, "download-failed", meta),
    retryable: true,
    preservePart: true,
  }
}

async function cleanUnrelatedVersionFiles(versionDir: string, keepPartName: string): Promise<void> {
  const entries = await readdir(versionDir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (entry.name === keepPartName) continue
    await rm(path.join(versionDir, entry.name), { recursive: true, force: true }).catch(() => undefined)
  }
}

async function inspectResumablePart(partPath: string, expectedSize: number): Promise<number> {
  const info = await lstat(partPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null
    throw error
  })
  if (!info) return 0
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new UpdaterError("tampered", `Refusing to resume non-regular update file: ${path.basename(partPath)}`)
  }
  if (info.size <= 0 || info.size >= MAX_ASSET_BYTES || (expectedSize > 0 && info.size >= expectedSize)) {
    await rm(partPath, { force: true }).catch(() => undefined)
    return 0
  }
  return info.size
}

async function hashPrefixInto(
  filePath: string,
  expectedBytes: number,
  hash: ReturnType<typeof createHash>,
): Promise<void> {
  const info = await lstat(filePath)
  if (info.isSymbolicLink() || !info.isFile() || info.size !== expectedBytes) {
    throw new UpdaterError("tampered", `Partial update file changed before resume: ${path.basename(filePath)}`)
  }
  let bytesRead = 0
  for await (const chunk of createReadStream(filePath)) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk
    bytesRead += buf.byteLength
    hash.update(buf)
  }
  if (bytesRead !== expectedBytes) {
    throw new UpdaterError("tampered", `Partial update size changed during pre-resume hash: ${path.basename(filePath)}`)
  }
}

async function openPartHandle(
  partPath: string,
  startOffset: number,
  meta: { version: string; releaseUrl: string },
): Promise<Awaited<ReturnType<typeof open>>> {
  const nofollow = typeof constants.O_NOFOLLOW === "number" ? constants.O_NOFOLLOW : 0
  const openNoFollow = async (flags: number) =>
    open(partPath, flags, 0o600).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ELOOP") {
        throw new UpdaterError("tampered", `Refusing to open symbolic link: ${path.basename(partPath)}`, meta)
      }
      throw error
    })

  if (startOffset > 0) {
    const handle = await openNoFollow(constants.O_WRONLY | nofollow)
    const info = await handle.stat()
    if (!info.isFile() || info.size !== startOffset) {
      await handle.close()
      throw new UpdaterError("tampered", `Partial update file changed before append: ${path.basename(partPath)}`, meta)
    }
    return handle
  }
  await rm(partPath, { force: true }).catch(() => undefined)
  return openNoFollow(constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | nofollow)
}

function parseContentRange(header: string | null): { start: number; end: number; total: number } | null {
  if (!header) return null
  const match = CONTENT_RANGE_PATTERN.exec(header.trim())
  if (!match) return null
  const start = Number(match[1])
  const end = Number(match[2])
  const total = Number(match[3])
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || !Number.isSafeInteger(total)) return null
  return { start, end, total }
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
  })
}

async function fetchTrusted(input: {
  url: string
  fetch: FetchLike
  headers: Record<string, string>
  timeoutMs: number
  allowApiHost: boolean
  allowCustomInitialUrl?: boolean
}): Promise<{
  response: Response
  cleanup: () => void
  signal: AbortSignal
  timeoutError: Error
}> {
  const controller = new AbortController()
  const timeoutError = new UpdaterError("network", "Update request timed out")
  const timer = setTimeout(() => controller.abort(timeoutError), input.timeoutMs)
  const cleanup = () => {
    clearTimeout(timer)
    // Stop unread bodies on early return, including size errors and stalled streams.
    controller.abort()
  }

  let currentUrl = input.url
  let hops = 0

  try {
    while (true) {
      if (!(hops === 0 && input.allowCustomInitialUrl)) {
        assertTrustedUrl(currentUrl, input.allowApiHost)
      }

      const redirectHeaders: Record<string, string> = {
        "User-Agent": input.headers["User-Agent"] ?? "Apexo-Desktop",
      }
      if (input.headers.Range) redirectHeaders.Range = input.headers.Range

      const response = await withAbort(
        input.fetch(currentUrl, {
          headers: hops === 0 ? input.headers : redirectHeaders,
          redirect: "manual",
          cache: "no-store",
          signal: controller.signal,
        }),
        controller.signal,
        timeoutError,
      )

      if (!REDIRECT_STATUSES.has(response.status)) {
        return { response, cleanup, signal: controller.signal, timeoutError }
      }

      void response.body?.cancel().catch(() => undefined)
      const location = response.headers.get("location")
      if (!location) {
        throw new UpdaterError("network", `Redirect response (${response.status}) missing Location header`)
      }
      if (hops >= MAX_REDIRECTS) {
        throw new UpdaterError("network", "Too many redirects while contacting GitHub Releases")
      }

      const nextUrl = new URL(location, currentUrl)
      assertTrustedUrl(nextUrl.href, input.allowApiHost && nextUrl.hostname === "api.github.com")
      currentUrl = nextUrl.href
      hops += 1
    }
  } catch (error) {
    cleanup()
    throw error
  }
}

function assertTrustedUrl(rawUrl: string, allowApiHost: boolean): void {
  if (!URL.canParse(rawUrl)) {
    throw new UpdaterError("release-invalid", `Invalid update URL: ${rawUrl}`)
  }
  const parsed = new URL(rawUrl)
  if (parsed.protocol !== "https:") {
    throw new UpdaterError("tampered", `Refusing non-HTTPS update URL: ${parsed.protocol}`)
  }
  const allowed = ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname) || (allowApiHost && parsed.hostname === "api.github.com")
  if (!allowed) {
    throw new UpdaterError("tampered", `Refusing untrusted update host: ${parsed.hostname}`)
  }
}

function isCanonicalReleaseAssetURL(rawUrl: string, tagName: string, assetName: string): boolean {
  if (!URL.canParse(rawUrl)) return false
  const parsed = new URL(rawUrl)
  if (parsed.protocol !== "https:" || parsed.hostname !== "github.com") return false
  const expectedPath = `/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/${tagName}/${assetName}`
  const encodedPath = `/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/${encodeURIComponent(tagName)}/${encodeURIComponent(assetName)}`
  return parsed.pathname === expectedPath || parsed.pathname === encodedPath
}

function parseGitHubAssetDigest(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== "string") {
    throw new UpdaterError("release-invalid", "GitHub release asset digest has invalid type")
  }
  const trimmed = raw.trim()
  if (!trimmed) return null
  const match = GITHUB_SHA256_DIGEST_PATTERN.exec(trimmed)
  if (!match) {
    throw new UpdaterError("release-invalid", `Unsupported GitHub release asset digest format: ${trimmed.slice(0, 32)}`)
  }
  return match[1].toLowerCase()
}

async function downloadBoundedBytes(input: {
  url: string
  currentVersion: string
  fetch: FetchLike
  timeoutMs: number
  maxBytes: number
}): Promise<Uint8Array> {
  const { response, cleanup, signal, timeoutError } = await fetchTrusted({
    url: input.url,
    fetch: input.fetch,
    headers: {
      "User-Agent": `Apexo-Desktop/${input.currentVersion}`,
      "Cache-Control": "no-cache",
    },
    timeoutMs: input.timeoutMs,
    allowApiHost: false,
  })
  try {
    if (!response.ok) {
      throw new UpdaterError("network", `Failed to fetch ${CHECKSUM_ASSET_NAME}: HTTP ${response.status}`)
    }
    return await readBoundedResponseBytes(response, input.maxBytes, signal, timeoutError)
  } finally {
    cleanup()
  }
}

async function readBoundedResponseBytes(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
  timeoutError: Error,
): Promise<Uint8Array> {
  const reader = response.body?.getReader()
  if (!reader) {
    const buf = new Uint8Array(await withAbort(response.arrayBuffer(), signal, timeoutError))
    if (buf.byteLength > maxBytes) {
      throw new UpdaterError("release-invalid", "Checksum file exceeded maximum allowed size")
    }
    return buf
  }

  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const next = await withAbort(reader.read(), signal, timeoutError)
    if (next.done) break
    const chunk = next.value
    if (!chunk || chunk.byteLength === 0) continue
    total += chunk.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      throw new UpdaterError("release-invalid", "Checksum file exceeded maximum allowed size")
    }
    chunks.push(chunk)
  }

  const combined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return combined
}

async function readChunkWithTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal,
  abortError: Error,
  idleTimeoutMs: number,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  const idlePromise = new Promise<never>((_resolve, reject) => {
    idleTimer = setTimeout(() => reject(new UpdaterError("network", "Download stalled before completion")), idleTimeoutMs)
  })
  try {
    return await Promise.race([withAbort(reader.read(), signal, abortError), idlePromise])
  } finally {
    if (idleTimer) clearTimeout(idleTimer)
  }
}

async function writeResponseToHandle(input: {
  response: Response
  handle: Awaited<ReturnType<typeof open>>
  streamHash: ReturnType<typeof createHash>
  assetName: string
  startOffset: number
  maxAllowedBytes: number
  totalBytes: number | null
  signal: AbortSignal
  timeoutError: Error
  chunkIdleTimeoutMs: number
  onProgress: (downloadedBytes: number, totalBytes: number | null) => void
}): Promise<number> {
  const reader = input.response.body?.getReader()
  if (!reader) {
    const buffer = new Uint8Array(await withAbort(input.response.arrayBuffer(), input.signal, input.timeoutError))
    const totalDownloaded = input.startOffset + buffer.byteLength
    if (totalDownloaded > input.maxAllowedBytes) {
      throw new UpdaterError("hash-mismatch", `Download of ${input.assetName} exceeded expected size`)
    }
    input.streamHash.update(buffer)
    await writeAll(input.handle, buffer, input.startOffset)
    input.onProgress(totalDownloaded, input.totalBytes)
    return totalDownloaded
  }

  let downloadedBytes = input.startOffset
  try {
    while (true) {
      const next = await readChunkWithTimeout(reader, input.signal, input.timeoutError, input.chunkIdleTimeoutMs)
      if (next.done) return downloadedBytes
      const chunk = next.value
      if (!chunk || chunk.byteLength === 0) continue
      const writePosition = downloadedBytes
      downloadedBytes += chunk.byteLength
      if (downloadedBytes > input.maxAllowedBytes) {
        await reader.cancel().catch(() => undefined)
        throw new UpdaterError("hash-mismatch", `Download of ${input.assetName} exceeded expected size`)
      }
      input.streamHash.update(chunk)
      await writeAll(input.handle, chunk, writePosition)
      input.onProgress(downloadedBytes, input.totalBytes)
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    throw error
  }
}

async function writeAll(
  handle: Awaited<ReturnType<typeof open>>,
  data: Uint8Array,
  position: number,
): Promise<void> {
  let offset = 0
  while (offset < data.byteLength) {
    const result = await handle.write(data, offset, data.byteLength - offset, position + offset)
    if (result.bytesWritten <= 0) {
      throw new UpdaterError("network", "Short write while saving update file")
    }
    offset += result.bytesWritten
  }
}

async function writeStagedManifest(versionDir: string, record: StagedUpdateRecord): Promise<void> {
  const tempPath = path.join(versionDir, `.manifest.${randomUUID()}.tmp`)
  const targetPath = path.join(versionDir, "manifest.json")
  const flags =
    constants.O_CREAT |
    constants.O_EXCL |
    constants.O_WRONLY |
    (typeof constants.O_NOFOLLOW === "number" ? constants.O_NOFOLLOW : 0)
  const handle = await open(tempPath, flags, 0o600)
  try {
    await handle.writeFile(JSON.stringify(record, null, 2) + "\n", "utf8")
    await handle.sync()
  } finally {
    await handle.close()
  }
  await rename(tempPath, targetPath)
}

async function pruneOtherStagedVersions(updatesDir: string, keepVersion: string): Promise<void> {
  await assertNotSymlinkDir(updatesDir)
  const entries = await readdir(updatesDir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === keepVersion || !parseSemver(entry.name)) continue
    await rm(path.join(updatesDir, entry.name), { recursive: true, force: true }).catch(() => undefined)
  }
}

async function ensurePrivateDir(dirPath: string): Promise<void> {
  await mkdir(dirPath, { recursive: true, mode: 0o700 })
  await assertNotSymlinkDir(dirPath)
}

async function assertNotSymlinkDir(dirPath: string): Promise<void> {
  const info = await lstat(dirPath)
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new UpdaterError("tampered", `Updates directory is invalid or a symbolic link: ${dirPath}`)
  }
}

function safeVersionDir(updatesDir: string, version: string): string {
  if (!SAFE_NAME_PATTERN.test(version) || version === "." || version === "..") {
    throw new UpdaterError("release-invalid", `Unsafe update version directory: ${version}`)
  }
  const resolved = path.join(updatesDir, version)
  assertPathInside(updatesDir, resolved)
  return resolved
}

function assertPathInside(parentDir: string, childPath: string): void {
  const parent = path.resolve(parentDir)
  const child = path.resolve(childPath)
  const rel = path.relative(parent, child)
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new UpdaterError("tampered", `Resolved update path escapes updates directory: ${childPath}`)
  }
}

function toUpdaterError(
  error: unknown,
  fallbackCode: UpdateErrorCode,
  meta?: { version?: string; releaseUrl?: string },
): UpdaterError {
  if (error instanceof UpdaterError) return error
  const message = error instanceof Error ? error.message : String(error)
  return new UpdaterError(fallbackCode, message, meta)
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
  if (!parsed.pathname.startsWith(`/${GITHUB_OWNER}/${GITHUB_REPO}/releases`)) return RELEASES_PAGE_URL
  return parsed.href
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
