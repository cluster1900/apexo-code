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
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000
const CHUNK_IDLE_TIMEOUT_MS = 30_000
const INITIAL_BACKGROUND_DELAY_MS = 15_000
const BACKGROUND_POLL_INTERVAL_MS = 4 * 60 * 60 * 1000
const PROGRESS_EMIT_INTERVAL_MS = 200
const MAX_REDIRECTS = 5
const MAX_CHECKSUM_FILE_BYTES = 256 * 1024
const MAX_ASSET_BYTES = 1024 * 1024 * 1024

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
  initialDelayMs?: number
  pollIntervalMs?: number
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
  const initialDelayMs = options.initialDelayMs ?? INITIAL_BACKGROUND_DELAY_MS
  const pollIntervalMs = options.pollIntervalMs ?? BACKGROUND_POLL_INTERVAL_MS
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
  let inflightCheck: Promise<UpdateState> | null = null
  let inflightInstall: Promise<void> | null = null
  let startupTimer: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null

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
        if (!file.name.endsWith(".part") && !file.name.endsWith(".tmp")) continue
        await rm(path.join(fullPath, file.name), { force: true }).catch(() => undefined)
      }
    }
  }

  const runCheckAndDownload = async (silent: boolean): Promise<UpdateState> => {
    const checkedAt = now()
    const previousState = state

    if (!parseSemver(options.currentVersion)) {
      const err = new UpdaterError("release-invalid", `Invalid current version: ${options.currentVersion}`)
      return handleCheckFailure(err, silent, previousState, checkedAt)
    }

    if (!silent) {
      emit({ status: "checking", autoUpdateEnabled, checkedAt })
    }

    try {
      const fetched = await fetchLatestRelease({
        currentVersion: options.currentVersion,
        fetch: fetchImpl,
        url: apiUrl,
        timeoutMs,
        etag: silent ? lastEtag : null,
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
        emit({
          status: "up-to-date",
          autoUpdateEnabled,
          version: options.currentVersion,
          checkedAt,
        })
        return state
      }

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
        await ensurePrivateDir(options.updatesDir)
        await rm(versionDir, { recursive: true, force: true })
        await ensurePrivateDir(versionDir)

        const totalBytes = selected.asset.size > 0 ? selected.asset.size : null
        let lastProgressEmit = 0
        emit({
          status: "downloading",
          autoUpdateEnabled,
          version: release.version,
          releaseUrl: release.releaseUrl,
          assetName: selected.asset.name,
          downloadedBytes: 0,
          totalBytes,
          checkedAt,
        })

        // Pass 2 (streaming hash + exact size) & Pass 3 (independent disk re-read hash before promotion).
        const downloaded = await downloadAndDoubleVerifyAsset({
          asset: selected.asset,
          expectedSha256: checksum.sha256,
          versionDir,
          finalPath,
          currentVersion: options.currentVersion,
          fetch: fetchImpl,
          downloadTimeoutMs,
          chunkIdleTimeoutMs,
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
        dismissed: !silent ? false : dismissedVersion === record.version,
        checkedAt,
      })

      if (!silent && dismissedVersion === record.version) {
        dismissedVersion = null
        options.writeDismissedVersion?.(null)
      }

      return state
    } catch (error) {
      return handleCheckFailure(error, silent, previousState, checkedAt)
    }
  }

  const handleCheckFailure = (
    error: unknown,
    silent: boolean,
    previousState: UpdateState,
    checkedAt: number,
  ): UpdateState => {
    const normalized = toUpdaterError(error, "network")
    const securityError = normalized.code === "hash-mismatch" || normalized.code === "tampered"
    if (securityError) {
      logger.error("desktop update verification failed", {
        code: normalized.code,
        message: normalized.message,
        version: normalized.version,
      })
    }
    if (!securityError) {
      logger.warn("desktop update check failed", {
        code: normalized.code,
        message: normalized.message,
        silent,
      })
    }

    if (silent && !securityError) {
      if (previousState.status === "ready" || previousState.status === "up-to-date") {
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
      version: normalized.version,
      releaseUrl: normalized.releaseUrl ?? RELEASES_PAGE_URL,
      checkedAt,
    })
    return state
  }

  const checkAndDownload = (callOptions?: { silent?: boolean }): Promise<UpdateState> => {
    const silent = callOptions?.silent === true
    if (inflightInstall || state.status === "installing") return Promise.resolve(state)
    if (silent && !autoUpdateEnabled) return Promise.resolve(state)
    if (inflightCheck) return inflightCheck
    inflightCheck = runCheckAndDownload(silent).finally(() => {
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

async function downloadAndDoubleVerifyAsset(input: {
  asset: ReleaseAssetCandidate
  expectedSha256: string
  versionDir: string
  finalPath: string
  currentVersion: string
  fetch: FetchLike
  downloadTimeoutMs: number
  chunkIdleTimeoutMs: number
  onProgress: (downloadedBytes: number, totalBytes: number | null) => void
  onVerifying: () => void
}): Promise<{ size: number }> {
  if (input.asset.size > MAX_ASSET_BYTES) {
    throw new UpdaterError("release-invalid", `Release asset ${input.asset.name} exceeds maximum allowed size`)
  }

  const partPath = path.join(input.versionDir, `.${input.asset.name}.${randomUUID()}.part`)
  const { response, cleanup, signal, timeoutError } = await fetchTrusted({
    url: input.asset.downloadUrl,
    fetch: input.fetch,
    headers: {
      "User-Agent": `Apexo-Desktop/${input.currentVersion}`,
    },
    timeoutMs: input.downloadTimeoutMs,
    allowApiHost: false,
  })

  let opened = false
  try {
    if (!response.ok) {
      throw new UpdaterError("network", `Failed to download ${input.asset.name}: HTTP ${response.status}`)
    }

    const contentLengthHeader = response.headers.get("content-length")
    const contentLength =
      contentLengthHeader && DIGITS_PATTERN.test(contentLengthHeader) ? Number(contentLengthHeader) : null
    if (contentLength !== null && contentLength > MAX_ASSET_BYTES) {
      throw new UpdaterError("release-invalid", `Download size ${contentLength} exceeds maximum limit`)
    }
    if (input.asset.size > 0 && contentLength !== null && contentLength !== input.asset.size) {
      throw new UpdaterError(
        "hash-mismatch",
        `Download Content-Length (${contentLength}) does not match release asset size (${input.asset.size})`,
      )
    }

    const totalBytes = input.asset.size > 0 ? input.asset.size : contentLength
    const maxAllowedBytes = input.asset.size > 0 ? input.asset.size : MAX_ASSET_BYTES

    const flags =
      constants.O_CREAT |
      constants.O_EXCL |
      constants.O_WRONLY |
      (typeof constants.O_NOFOLLOW === "number" ? constants.O_NOFOLLOW : 0)
    const handle = await open(partPath, flags, 0o600)
    opened = true

    const streamHash = createHash("sha256")
    let downloadedBytes = 0

    try {
      downloadedBytes = await writeResponseToHandle({
        response,
        handle,
        streamHash,
        assetName: input.asset.name,
        maxAllowedBytes,
        totalBytes,
        signal,
        timeoutError,
        chunkIdleTimeoutMs: input.chunkIdleTimeoutMs,
        onProgress: input.onProgress,
      })
      await handle.sync()
    } finally {
      await handle.close()
    }

    if (downloadedBytes <= 0) {
      throw new UpdaterError("hash-mismatch", `Downloaded asset ${input.asset.name} is empty`)
    }
    if (input.asset.size > 0 && downloadedBytes !== input.asset.size) {
      throw new UpdaterError(
        "hash-mismatch",
        `Downloaded size (${downloadedBytes}) did not match expected size (${input.asset.size})`,
      )
    }

    // Pass 2: Streaming hash verification.
    const computedStreamHash = streamHash.digest("hex")
    if (!constantTimeHashEquals(computedStreamHash, input.expectedSha256)) {
      throw new UpdaterError("hash-mismatch", `Streaming SHA-256 mismatch for ${input.asset.name}`)
    }

    // Pass 3: Re-read closed file from disk independently before promoting.
    input.onVerifying()
    const diskResult = await hashRegularFile(partPath)
    if (diskResult.size !== downloadedBytes || !constantTimeHashEquals(diskResult.sha256, input.expectedSha256)) {
      throw new UpdaterError("hash-mismatch", `Disk re-read SHA-256 mismatch for ${input.asset.name}`)
    }

    await rename(partPath, input.finalPath)
    opened = false
    return { size: diskResult.size }
  } catch (error) {
    if (opened) {
      await rm(partPath, { force: true }).catch(() => undefined)
    }
    throw error
  } finally {
    cleanup()
  }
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

      const response = await withAbort(
        input.fetch(currentUrl, {
          headers: hops === 0 ? input.headers : { "User-Agent": input.headers["User-Agent"] ?? "Apexo-Desktop" },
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
    if (buffer.byteLength > input.maxAllowedBytes) {
      throw new UpdaterError("hash-mismatch", `Download of ${input.assetName} exceeded expected size`)
    }
    input.streamHash.update(buffer)
    await writeAll(input.handle, buffer)
    input.onProgress(buffer.byteLength, input.totalBytes)
    return buffer.byteLength
  }

  let downloadedBytes = 0
  while (true) {
    const next = await readChunkWithTimeout(reader, input.signal, input.timeoutError, input.chunkIdleTimeoutMs)
    if (next.done) return downloadedBytes
    const chunk = next.value
    if (!chunk || chunk.byteLength === 0) continue
    downloadedBytes += chunk.byteLength
    if (downloadedBytes > input.maxAllowedBytes) {
      await reader.cancel().catch(() => undefined)
      throw new UpdaterError("hash-mismatch", `Download of ${input.assetName} exceeded expected size`)
    }
    input.streamHash.update(chunk)
    await writeAll(input.handle, chunk)
    input.onProgress(downloadedBytes, input.totalBytes)
  }
}

async function writeAll(handle: Awaited<ReturnType<typeof open>>, data: Uint8Array): Promise<void> {
  let offset = 0
  while (offset < data.byteLength) {
    const result = await handle.write(data, offset, data.byteLength - offset)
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
