import { execFile, spawn, type ChildProcess, type SpawnOptions } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { constants } from "node:fs"
import { access, lstat, mkdir, open } from "node:fs/promises"
import path from "node:path"
import type { UpdateInstallMode } from "@apexo/app/updater/types"

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/

export type ReleaseAssetCandidate = {
  name: string
  size: number
  downloadUrl: string
  digest: string | null
}

export type PlatformInstallTarget =
  | {
      platform: "darwin"
      arch: string
      installMode: UpdateInstallMode
      appBundlePath: string | null
      bundleId: string
    }
  | {
      platform: "win32"
      arch: string
      installMode: "auto"
    }
  | {
      platform: "linux"
      arch: string
      installMode: UpdateInstallMode
      packageKind: "appimage" | "deb" | "rpm" | "unknown"
      appImagePath: string | null
    }
  | {
      platform: "other"
      rawPlatform: string
      arch: string
      installMode: "manual"
    }

export type SelectedReleaseAsset = {
  asset: ReleaseAssetCandidate
  installMode: UpdateInstallMode
}

export type InstallHandoffInput = {
  filePath: string
  expectedSha256: string
  updatesDir: string
  target: PlatformInstallTarget
  pid?: number
  relaunch?: boolean
  stopSidecars: () => Promise<void>
  quitApp: () => void
  openPath: (targetPath: string) => Promise<string>
  showItemInFolder: (targetPath: string) => void
  spawnProcess?: (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess
}

export type InstallContextOptions = {
  platform?: string
  arch?: string
  execPath?: string
  bundleId?: string
  env?: Record<string, string | undefined>
  isWritable?: (targetPath: string) => Promise<boolean>
  isRegularFile?: (targetPath: string) => Promise<boolean>
  detectLinuxPackageKind?: () => Promise<"deb" | "rpm" | "unknown">
}

const MACOS_ZIP_INSTALLER_SCRIPT = `#!/bin/sh
set -eu

STAGE_DIR=""
STAGED_IN_PARENT=""
cleanup() {
  if [ -n "$STAGE_DIR" ] && [ -d "$STAGE_DIR" ]; then
    rm -rf "$STAGE_DIR" 2>/dev/null || true
  fi
  if [ -n "$STAGED_IN_PARENT" ] && [ -e "$STAGED_IN_PARENT" ]; then
    rm -rf "$STAGED_IN_PARENT" 2>/dev/null || true
  fi
  if [ -n "\${APEXO_UPDATE_SCRIPT:-}" ] && [ -f "$APEXO_UPDATE_SCRIPT" ]; then
    rm -f "$APEXO_UPDATE_SCRIPT" 2>/dev/null || true
  fi
}
trap cleanup EXIT

attempts=0
while [ "$attempts" -lt 300 ]; do
  if ! kill -0 "$APEXO_UPDATE_PID" 2>/dev/null; then
    break
  fi
  sleep 0.2 2>/dev/null || sleep 1
  attempts=$((attempts + 1))
done
if kill -0 "$APEXO_UPDATE_PID" 2>/dev/null; then exit 10; fi

if [ -L "$APEXO_UPDATE_ARCHIVE" ] || [ ! -f "$APEXO_UPDATE_ARCHIVE" ]; then
  exit 11
fi

ACTUAL_SHA=$(/usr/bin/shasum -a 256 "$APEXO_UPDATE_ARCHIVE" | awk '{print tolower($1)}')
if [ "$ACTUAL_SHA" != "$APEXO_UPDATE_SHA256" ]; then
  rm -f "$APEXO_UPDATE_ARCHIVE" 2>/dev/null || true
  exit 12
fi

STAGE_DIR=$(/usr/bin/mktemp -d "\${APEXO_UPDATE_WORK_DIR%/}/stage.XXXXXX")
/usr/bin/ditto -x -k "$APEXO_UPDATE_ARCHIVE" "$STAGE_DIR"

APP_COUNT=0
NEW_APP=""
for candidate in "$STAGE_DIR"/*.app; do
  if [ -e "$candidate" ]; then
    APP_COUNT=$((APP_COUNT + 1))
    NEW_APP="$candidate"
  fi
done

if [ "$APP_COUNT" -ne 1 ] || [ -L "$NEW_APP" ] || [ ! -d "$NEW_APP" ]; then
  exit 13
fi

INFO_PLIST="$NEW_APP/Contents/Info.plist"
if [ ! -f "$INFO_PLIST" ]; then
  exit 14
fi

if [ -n "\${APEXO_UPDATE_BUNDLE_ID:-}" ] && [ -x /usr/libexec/PlistBuddy ]; then
  ACTUAL_BUNDLE_ID=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$INFO_PLIST" 2>/dev/null || true)
  if [ "$ACTUAL_BUNDLE_ID" != "$APEXO_UPDATE_BUNDLE_ID" ]; then
    exit 15
  fi
fi

PARENT_DIR=$(dirname "$APEXO_UPDATE_TARGET_APP")
APP_NAME=$(basename "$APEXO_UPDATE_TARGET_APP")
STAGED_IN_PARENT="$PARENT_DIR/.\${APP_NAME}.apexo-new.$$"
BACKUP_APP="$PARENT_DIR/.\${APP_NAME}.apexo-backup.$$"

rm -rf "$STAGED_IN_PARENT" "$BACKUP_APP" 2>/dev/null || true
/usr/bin/ditto "$NEW_APP" "$STAGED_IN_PARENT"

if [ -e "$APEXO_UPDATE_TARGET_APP" ]; then
  mv "$APEXO_UPDATE_TARGET_APP" "$BACKUP_APP"
fi

if ! mv "$STAGED_IN_PARENT" "$APEXO_UPDATE_TARGET_APP"; then
  if [ -e "$BACKUP_APP" ]; then
    mv "$BACKUP_APP" "$APEXO_UPDATE_TARGET_APP" 2>/dev/null || true
  fi
  exit 16
fi
STAGED_IN_PARENT=""

rm -rf "$BACKUP_APP" 2>/dev/null || true
if [ "\${APEXO_UPDATE_RELAUNCH:-1}" = "1" ]; then
  /usr/bin/open -n "$APEXO_UPDATE_TARGET_APP" >/dev/null 2>&1 || true
fi
`

const LINUX_APPIMAGE_INSTALLER_SCRIPT = `#!/bin/sh
set -eu

TARGET_TMP=""
cleanup() {
  if [ -n "$TARGET_TMP" ] && [ -e "$TARGET_TMP" ]; then
    rm -f "$TARGET_TMP" 2>/dev/null || true
  fi
  if [ -n "\${APEXO_UPDATE_SCRIPT:-}" ] && [ -f "$APEXO_UPDATE_SCRIPT" ]; then
    rm -f "$APEXO_UPDATE_SCRIPT" 2>/dev/null || true
  fi
}
trap cleanup EXIT

hash_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print tolower($1)}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print tolower($1)}'
  else
    return 1
  fi
}

attempts=0
while [ "$attempts" -lt 300 ]; do
  if ! kill -0 "$APEXO_UPDATE_PID" 2>/dev/null; then
    break
  fi
  sleep 0.2 2>/dev/null || sleep 1
  attempts=$((attempts + 1))
done
if kill -0 "$APEXO_UPDATE_PID" 2>/dev/null; then exit 10; fi

if [ -L "$APEXO_UPDATE_FILE" ] || [ ! -f "$APEXO_UPDATE_FILE" ]; then
  exit 21
fi

ACTUAL_SHA=$(hash_file "$APEXO_UPDATE_FILE")
if [ "$ACTUAL_SHA" != "$APEXO_UPDATE_SHA256" ]; then
  rm -f "$APEXO_UPDATE_FILE" 2>/dev/null || true
  exit 22
fi

TARGET_DIR=$(dirname "$APEXO_UPDATE_TARGET_APPIMAGE")
TARGET_BASE=$(basename "$APEXO_UPDATE_TARGET_APPIMAGE")
TARGET_TMP="$TARGET_DIR/.\${TARGET_BASE}.apexo-new.$$"
BACKUP="$TARGET_DIR/.\${TARGET_BASE}.apexo-backup.$$"

cp "$APEXO_UPDATE_FILE" "$TARGET_TMP"
chmod 0755 "$TARGET_TMP"

COPIED_SHA=$(hash_file "$TARGET_TMP")
if [ "$COPIED_SHA" != "$APEXO_UPDATE_SHA256" ]; then
  rm -f "$TARGET_TMP" 2>/dev/null || true
  exit 23
fi

if [ -e "$APEXO_UPDATE_TARGET_APPIMAGE" ]; then
  mv -f "$APEXO_UPDATE_TARGET_APPIMAGE" "$BACKUP"
fi

if ! mv -f "$TARGET_TMP" "$APEXO_UPDATE_TARGET_APPIMAGE"; then
  if [ -e "$BACKUP" ]; then
    mv -f "$BACKUP" "$APEXO_UPDATE_TARGET_APPIMAGE" 2>/dev/null || true
  fi
  exit 24
fi
TARGET_TMP=""

rm -f "$BACKUP" 2>/dev/null || true
if [ "\${APEXO_UPDATE_RELAUNCH:-1}" = "1" ]; then
  "$APEXO_UPDATE_TARGET_APPIMAGE" >/dev/null 2>&1 &
fi
`

const WINDOWS_NSIS_INSTALLER_SCRIPT = `$ErrorActionPreference = 'Stop'
$scriptPath = $env:APEXO_UPDATE_SCRIPT
try {
  $targetPid = [int]$env:APEXO_UPDATE_PID
  $installer = $env:APEXO_UPDATE_FILE
  $expected = $env:APEXO_UPDATE_SHA256.ToLowerInvariant()

  if ($targetPid -gt 0) {
    try {
      Wait-Process -Id $targetPid -Timeout 60 -ErrorAction SilentlyContinue
    } catch {}
    if (Get-Process -Id $targetPid -ErrorAction SilentlyContinue) { exit 30 }
  }

  if ([string]::IsNullOrWhiteSpace($installer) -or -not (Test-Path -LiteralPath $installer -PathType Leaf)) {
    exit 31
  }

  $item = Get-Item -LiteralPath $installer -Force
  if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
    exit 32
  }

  $actual = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $expected) {
    Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
    exit 33
  }

  if ($env:APEXO_UPDATE_RELAUNCH -ne '0') {
    Start-Process -FilePath $installer
  }
} finally {
  if (-not [string]::IsNullOrWhiteSpace($scriptPath) -and (Test-Path -LiteralPath $scriptPath -PathType Leaf)) {
    Remove-Item -LiteralPath $scriptPath -Force -ErrorAction SilentlyContinue
  }
}
`

export function resolveMacAppBundlePath(execPath: string): string | null {
  const normalized = path.posix.normalize(execPath)
  const macosDir = path.posix.dirname(normalized)
  if (path.posix.basename(macosDir) !== "MacOS") return null
  const contentsDir = path.posix.dirname(macosDir)
  if (path.posix.basename(contentsDir) !== "Contents") return null
  const bundlePath = path.posix.dirname(contentsDir)
  if (!bundlePath.endsWith(".app")) return null
  if (bundlePath.startsWith("/Volumes/")) return null
  if (bundlePath.includes("/AppTranslocation/")) return null
  return bundlePath
}

export async function detectInstallContext(options: InstallContextOptions = {}): Promise<PlatformInstallTarget> {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const execPath = options.execPath ?? process.execPath
  const env = options.env ?? process.env
  const isWritable = options.isWritable ?? defaultIsWritable
  const isRegularFile = options.isRegularFile ?? defaultIsRegularFile

  if (platform === "darwin") {
    const bundlePath = resolveMacAppBundlePath(execPath)
    const writable =
      bundlePath !== null && (await isWritable(bundlePath)) && (await isWritable(path.posix.dirname(bundlePath)))
    return {
      platform: "darwin",
      arch,
      installMode: writable ? "auto" : "manual",
      appBundlePath: writable ? bundlePath : null,
      bundleId: options.bundleId ?? "com.apexolab.desktop",
    }
  }

  if (platform === "win32") {
    return {
      platform: "win32",
      arch,
      installMode: "auto",
    }
  }

  if (platform === "linux") {
    const appImagePath = env.APPIMAGE?.trim() || null
    if (appImagePath) {
      const writable =
        (await isRegularFile(appImagePath)) &&
        (await isWritable(appImagePath)) &&
        (await isWritable(path.posix.dirname(appImagePath)))
      return {
        platform: "linux",
        arch,
        installMode: writable ? "auto" : "manual",
        packageKind: "appimage",
        appImagePath: writable ? appImagePath : null,
      }
    }

    const packageKind = await (options.detectLinuxPackageKind ?? detectLinuxSystemPackageKind)()
    return {
      platform: "linux",
      arch,
      installMode: "manual",
      packageKind,
      appImagePath: null,
    }
  }

  return {
    platform: "other",
    rawPlatform: platform,
    arch,
    installMode: "manual",
  }
}

export function selectReleaseAsset(
  assets: readonly ReleaseAssetCandidate[],
  target: PlatformInstallTarget,
): SelectedReleaseAsset | null {
  const byName = new Map(assets.map((asset) => [asset.name, asset]))
  const pick = (candidates: readonly string[], installMode: UpdateInstallMode): SelectedReleaseAsset | null => {
    for (const name of candidates) {
      const asset = byName.get(name)
      if (asset) return { asset, installMode }
    }
    return null
  }

  if (target.platform === "darwin") {
    const archToken = target.arch === "arm64" || target.arch === "x64" ? target.arch : null
    if (!archToken) return null
    const zip = `apexo-desktop-mac-${archToken}.zip`
    const dmg = `apexo-desktop-mac-${archToken}.dmg`
    if (target.installMode === "auto") {
      return pick([zip], "auto") ?? pick([dmg], "manual")
    }
    return pick([dmg, zip], "manual")
  }

  if (target.platform === "win32") {
    const archToken = target.arch === "x64" || target.arch === "arm64" ? target.arch : null
    if (!archToken) return null
    return pick([`apexo-desktop-win-${archToken}.exe`], "auto")
  }

  if (target.platform === "linux") {
    const groups = linuxAssetCandidates(target.arch)
    if (!groups) return null
    if (target.packageKind === "appimage") {
      return (
        pick(groups.appimage, target.installMode) ??
        pick(groups.deb, "manual") ??
        pick(groups.rpm, "manual")
      )
    }
    if (target.packageKind === "deb") {
      return (
        pick(groups.deb, "manual") ??
        pick(groups.appimage, "manual") ??
        pick(groups.rpm, "manual")
      )
    }
    if (target.packageKind === "rpm") {
      return (
        pick(groups.rpm, "manual") ??
        pick(groups.appimage, "manual") ??
        pick(groups.deb, "manual")
      )
    }
    return (
      pick(groups.appimage, "manual") ??
      pick(groups.deb, "manual") ??
      pick(groups.rpm, "manual")
    )
  }

  return null
}

export async function runPlatformInstall(input: InstallHandoffInput): Promise<void> {
  if (!SHA256_HEX_PATTERN.test(input.expectedSha256)) {
    throw new Error("Invalid expected SHA-256 digest for installer handoff")
  }
  const pid = input.pid ?? process.pid
  if (!Number.isInteger(pid) || pid <= 0) {
    throw new Error(`Invalid process ID for installer handoff: ${pid}`)
  }

  const launch = async (command: string, args: string[], options: SpawnOptions) => {
    const child = (input.spawnProcess ?? spawn)(command, args, options)
    // A missing helper (for example PowerShell) fails asynchronously. Keep the
    // app and its sidecars running until the OS confirms a successful spawn.
    await once(child, "spawn")
    child.unref()
    await input.stopSidecars()
    input.quitApp()
  }
  const relaunch = input.relaunch === false ? "0" : "1"

  if (
    input.target.platform === "darwin" &&
    input.target.installMode === "auto" &&
    input.target.appBundlePath &&
    input.filePath.endsWith(".zip")
  ) {
    const scriptPath = await writeHelperScript(input.updatesDir, "sh", MACOS_ZIP_INSTALLER_SCRIPT)
    return launch("/bin/sh", [scriptPath], {
      detached: true,
      stdio: "ignore",
      env: {
        ...process.env,
        APEXO_UPDATE_PID: String(pid),
        APEXO_UPDATE_ARCHIVE: input.filePath,
        APEXO_UPDATE_SHA256: input.expectedSha256,
        APEXO_UPDATE_TARGET_APP: input.target.appBundlePath,
        APEXO_UPDATE_BUNDLE_ID: input.target.bundleId,
        APEXO_UPDATE_WORK_DIR: input.updatesDir,
        APEXO_UPDATE_SCRIPT: scriptPath,
        APEXO_UPDATE_RELAUNCH: relaunch,
      },
    })
  }

  if (
    input.target.platform === "linux" &&
    input.target.installMode === "auto" &&
    input.target.appImagePath &&
    input.filePath.endsWith(".AppImage")
  ) {
    const scriptPath = await writeHelperScript(input.updatesDir, "sh", LINUX_APPIMAGE_INSTALLER_SCRIPT)
    return launch("/bin/sh", [scriptPath], {
      detached: true,
      stdio: "ignore",
      env: {
        ...process.env,
        APEXO_UPDATE_PID: String(pid),
        APEXO_UPDATE_FILE: input.filePath,
        APEXO_UPDATE_SHA256: input.expectedSha256,
        APEXO_UPDATE_TARGET_APPIMAGE: input.target.appImagePath,
        APEXO_UPDATE_SCRIPT: scriptPath,
        APEXO_UPDATE_RELAUNCH: relaunch,
      },
    })
  }

  if (input.target.platform === "win32" && input.target.installMode === "auto" && input.filePath.endsWith(".exe")) {
    const scriptPath = await writeHelperScript(input.updatesDir, "ps1", WINDOWS_NSIS_INSTALLER_SCRIPT)
    return launch(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", scriptPath],
      {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env: {
          ...process.env,
          APEXO_UPDATE_PID: String(pid),
          APEXO_UPDATE_FILE: input.filePath,
          APEXO_UPDATE_SHA256: input.expectedSha256,
          APEXO_UPDATE_SCRIPT: scriptPath,
          APEXO_UPDATE_RELAUNCH: relaunch,
        },
      },
    )
  }

  const openError = await input.openPath(input.filePath)
  if (openError) {
    input.showItemInFolder(input.filePath)
  }
}

export async function writeHelperScript(updatesDir: string, extension: "sh" | "ps1", content: string): Promise<string> {
  await mkdir(updatesDir, { recursive: true, mode: 0o700 })
  const scriptPath = path.join(updatesDir, `install-helper-${randomUUID()}.${extension}`)
  const flags =
    constants.O_CREAT |
    constants.O_EXCL |
    constants.O_WRONLY |
    (typeof constants.O_NOFOLLOW === "number" ? constants.O_NOFOLLOW : 0)
  const handle = await open(scriptPath, flags, 0o700)
  try {
    await handle.writeFile(content, "utf8")
    await handle.sync()
  } finally {
    await handle.close()
  }
  return scriptPath
}

export function getHelperScripts() {
  return {
    macosZip: MACOS_ZIP_INSTALLER_SCRIPT,
    linuxAppImage: LINUX_APPIMAGE_INSTALLER_SCRIPT,
    windowsNsis: WINDOWS_NSIS_INSTALLER_SCRIPT,
  }
}

function linuxAssetCandidates(arch: string) {
  if (arch === "x64") {
    return {
      appimage: ["apexo-desktop-linux-x86_64.AppImage", "apexo-desktop-linux-x64.AppImage"],
      deb: ["apexo-desktop-linux-amd64.deb", "apexo-desktop-linux-x64.deb"],
      rpm: ["apexo-desktop-linux-x86_64.rpm", "apexo-desktop-linux-x64.rpm"],
    }
  }
  if (arch === "arm64") {
    return {
      appimage: ["apexo-desktop-linux-arm64.AppImage", "apexo-desktop-linux-aarch64.AppImage"],
      deb: ["apexo-desktop-linux-arm64.deb"],
      rpm: ["apexo-desktop-linux-aarch64.rpm", "apexo-desktop-linux-arm64.rpm"],
    }
  }
  return null
}

async function defaultIsWritable(targetPath: string): Promise<boolean> {
  return access(targetPath, constants.W_OK).then(
    () => true,
    () => false,
  )
}

async function defaultIsRegularFile(targetPath: string): Promise<boolean> {
  return lstat(targetPath).then(
    (info) => info.isFile(),
    () => false,
  )
}

async function detectLinuxSystemPackageKind(): Promise<"deb" | "rpm" | "unknown"> {
  if (await commandSucceeds("dpkg-query", ["-W", "-f=${Status}", "com.apexolab.desktop"])) return "deb"
  if (await commandSucceeds("dpkg-query", ["-W", "-f=${Status}", "apexo"])) return "deb"
  if (await commandSucceeds("rpm", ["-q", "apexo"])) return "rpm"
  if (await commandSucceeds("rpm", ["-q", "apexo-beta"])) return "rpm"
  if (await fileExists("/etc/debian_version")) return "deb"
  if ((await fileExists("/etc/fedora-release")) || (await fileExists("/etc/redhat-release"))) return "rpm"
  return "unknown"
}

function commandSucceeds(command: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 3000 }, (error) => resolve(!error))
  })
}

async function fileExists(targetPath: string): Promise<boolean> {
  return access(targetPath, constants.F_OK).then(
    () => true,
    () => false,
  )
}
