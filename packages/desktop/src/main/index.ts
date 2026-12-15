import { createRuntimeProfile } from "./runtime-profile"
import { AUTO_UPDATE_ENABLED_KEY, DISMISSED_UPDATE_VERSION_KEY, RUNTIME_PROFILE_KEY } from "./store-keys"
import { getStore } from "./store"
import { randomUUID } from "node:crypto"
import { mkdirSync, rmSync } from "node:fs"
import { migrateAppDirectory } from "@apexo/core/app-directory"
import { LEGACY_DESKTOP_APP_ID } from "@apexo/core/legacy-compat"
import * as http from "node:http"
import { createServer } from "node:net"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { getCACertificates, setDefaultCACertificates } from "node:tls"
import type { Event } from "electron"
import { app, BrowserWindow, powerMonitor, session, shell } from "electron"

import { Deferred, Effect, Fiber } from "effect"
import contextMenu from "electron-context-menu"

import type { ServerReadyData } from "../preload/types"
import { checkAppExists, resolveAppPath } from "./apps"
import { CHANNEL } from "./constants"
import { registerIpcHandlers, sendDeepLinks, sendMenuCommand } from "./ipc"
import { forwardInitializationFailure } from "./initialization"
import { exportDebugLogs, initCrashReporter, initLogging, startNetLog, write as writeLog } from "./logging"
import { createMenu } from "./menu"
import {
  finishFirstLaunchOnboarding,
  initializeOldLayoutEligibility,
  isFirstLaunchOnboardingPending,
  isOldLayoutEligible,
} from "./onboarding"
import {
  getDefaultServerUrl,
  preferAppEnv,
  setDefaultServerUrl,
  spawnLocalServer,
  type SidecarListener,
} from "./server"
import { safeWebContentsURL } from "./window-state"
import {
  getLastFocusedWindow,
  registerRendererProtocol,
  setRelaunchHandler,
  setAppQuitting,
  setBackgroundColor,
  setDockIcon,
  restoreMainWindows,
} from "./windows"
import { createWslServersController } from "./wsl/servers"
import { registerWslIpcHandlers } from "./wsl/ipc"
import { spawnWslSidecar } from "./wsl/sidecar"
import { cleanupStoreFiles } from "./store-cleanup"
import { startBackgroundCli } from "./background-cli"
import { setNativeTranslations } from "./native-translations"
import { migrateRendererStorage } from "./renderer-storage"
import { checkForUpdates, createUpdaterController } from "./updater"

const APP_NAMES: Record<string, string> = {
  dev: "Apexo Dev",
  beta: "Apexo Beta",
  prod: "Apexo",
}
const APP_IDS: Record<string, string> = {
  dev: "com.apexolab.desktop.dev",
  beta: "com.apexolab.desktop.beta",
  prod: "com.apexolab.desktop",
}

const TEST_ONBOARDING = process.env.APEXO_TEST_ONBOARDING === "1"
const SIDECAR_VERSION = process.env.APEXO_SIDECAR_V2 === "1" ? "v2" : "v1"
const jsCallStackFeature = "DocumentPolicyIncludeJSCallStacksInCrashReports"

let logger: ReturnType<typeof initLogging>
let server: SidecarListener | null = null

const deepLinksFromArgs = (argv: string[]) => argv.filter((arg) => arg.startsWith("apexo://"))
const pendingDeepLinks = process.platform === "darwin" ? [] : deepLinksFromArgs(process.argv)

// Launch Services can deliver a URL while the profile directory is still migrating.
app.on("open-url", (event: Event, url: string) => {
  event.preventDefault()
  logger?.log("deep link received via open-url", { url })
  emitDeepLinks([url])
})

function useEnvProxy() {
  try {
    // Electron 41.2 runs Node 24.14.1; latest @types/node@24 is 24.12.2.
    ;(http as any).setGlobalProxyFromEnv()
  } catch (error) {
    logger.warn("failed to load proxy environment", error)
  }
}

function emitDeepLinks(urls: string[]) {
  if (urls.length === 0) return
  pendingDeepLinks.push(...urls)
  const win = getLastFocusedWindow()
  if (win) sendDeepLinks(win, urls)
}

async function killSidecar() {
  if (!server) return
  const current = server
  server = null
  await current.stop()
}

function ensureLoopbackNoProxy() {
  const loopback = ["127.0.0.1", "localhost", "::1"]
  const upsert = (key: string) => {
    const items = (process.env[key] ?? "")
      .split(",")
      .map((value: string) => value.trim())
      .filter((value: string) => Boolean(value))

    for (const host of loopback) {
      if (items.some((value: string) => value.toLowerCase() === host)) continue
      items.push(host)
    }

    process.env[key] = items.join(",")
  }

  upsert("NO_PROXY")
  upsert("no_proxy")
}

const main = Effect.gen(function* () {
  contextMenu({ showSaveImageAs: true, showLookUpSelection: false, showSearchWithGoogle: false })

  // on macOS apps run in `/` which can cause issues with ripgrep
  try {
    process.chdir(homedir())
  } catch {}

  process.env.APEXO_DISABLE_EMBEDDED_WEB_UI = "true"

  const appId = app.isPackaged ? APP_IDS[CHANNEL] : "com.apexolab.desktop.dev"
  const onboardingTestRoot = ((): string | undefined => {
    if (!TEST_ONBOARDING) return

    const root = join(tmpdir(), `apexo-onboarding-${randomUUID()}`)
    rmSync(root, { recursive: true, force: true })
    ;["data", "config", "cache", "state", "desktop", "session"].forEach((dir) =>
      mkdirSync(join(root, dir), { recursive: true }),
    )
    process.env.APEXO_DB = ":memory:"
    process.env.XDG_DATA_HOME = join(root, "data")
    process.env.XDG_CONFIG_HOME = join(root, "config")
    process.env.XDG_CACHE_HOME = join(root, "cache")
    process.env.XDG_STATE_HOME = join(root, "state")
    return root
  })()
  app.setName(app.isPackaged ? APP_NAMES[CHANNEL] : "Apexo Dev")
  app.setAppUserModelId(appId)
  const userData = onboardingTestRoot
    ? join(onboardingTestRoot, "desktop")
    : yield* Effect.promise(() =>
        migrateAppDirectory(
          app.getPath("appData"),
          appId,
          appId.replace(/^com\.apexolab\.desktop/, LEGACY_DESKTOP_APP_ID),
        ),
      )
  app.setPath("userData", userData)
  if (onboardingTestRoot) app.setPath("sessionData", join(onboardingTestRoot, "session"))
  initializeOldLayoutEligibility(app.getPath("userData"))
  logger = initLogging()
  initCrashReporter()

  const wslServers = createWslServersController(
    app.getVersion(),
    async (distro) => {
      logger.log("spawning wsl sidecar", { distro })
      return spawnWslSidecar(distro, {
        onLine: (line) => logger.log("wsl sidecar", { distro, stream: line.stream, text: line.text }),
      })
    },
    {
      logger: {
        log: (message, meta) => logger.log(message, meta),
        error: (message, meta) => logger.error(message, meta),
      },
    },
  )
  const stopSidecars = async () => {
    await killSidecar()
    wslServers.stopAll()
  }
  const relaunch = () => {
    setAppQuitting()
    void stopSidecars().finally(() => {
      app.relaunch()
      app.quit()
    })
  }

  try {
    setDefaultCACertificates([...new Set([...getCACertificates("default"), ...getCACertificates("system")])])
  } catch (error) {
    logger.warn("failed to load system certificates", error)
  }

  logger.log("app starting", {
    version: app.getVersion(),
    packaged: app.isPackaged,
    onboardingTest: Boolean(onboardingTestRoot),
  })

  ensureLoopbackNoProxy()
  useEnvProxy()
  app.commandLine.appendSwitch("proxy-bypass-list", "<-loopback>")
  app.commandLine.appendSwitch("disable-http-cache")
  try {
    const appDataRoot = app.getPath("appData")
    const cacheRoot =
      process.env.XDG_CACHE_HOME ??
      join(app.getPath("home"), process.platform === "darwin" ? "Library/Caches" : ".cache")
    const candidateIds = [...Object.values(APP_IDS), ...Object.values(APP_NAMES), "Electron"]
    const roots = new Set<string>([
      app.getPath("userData"),
      app.getPath("sessionData"),
      ...candidateIds.map((id) => join(appDataRoot, id)),
      ...candidateIds.map((id) => join(cacheRoot, id)),
    ])
    for (const root of roots) {
      for (const subdir of [["Cache", "Cache_Data"], ["Cache"], ["Code Cache"]]) {
        try {
          rmSync(join(root, ...subdir), { recursive: true, force: true })
        } catch {}
      }
    }
  } catch {}
  const features = app.commandLine.getSwitchValue("enable-features")
  app.commandLine.appendSwitch("enable-features", features ? `${jsCallStackFeature},${features}` : jsCallStackFeature)
  if (!app.isPackaged && !app.commandLine.hasSwitch("remote-debugging-port"))
    app.commandLine.appendSwitch("remote-debugging-port", process.env.APEXO_REMOTE_DEBUGGING_PORT ?? "9222")

  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }

  const shellEnv = preferAppEnv(app.getPath("userData"))
  const runtimeProfile = createRuntimeProfile({
    read: () => getStore().get(RUNTIME_PROFILE_KEY),
    write: (profile) => getStore().set(RUNTIME_PROFILE_KEY, profile),
    environment: process.env.APEXO_RUNTIME_PROFILE,
    supported: SIDECAR_VERSION === "v1",
  })
  const activeProfile = runtimeProfile.get().active
  if (activeProfile) process.env.APEXO_RUNTIME_PROFILE = activeProfile

  app.on("second-instance", (_event: Event, argv: string[]) => {
    const urls = deepLinksFromArgs(argv)
    if (urls.length) {
      logger.log("deep link received via second-instance", { urls })
      emitDeepLinks(urls)
    }
    const win = getLastFocusedWindow()
    if (win) {
      win.show()
      win.focus()
    }
  })

  app.on("before-quit", () => {
    setAppQuitting()
    void stopSidecars()
  })

  // Use Node's fetch. Electron net.fetch cancels manual redirects before the
  // updater can validate GitHub's Location header for each release asset.
  const updater = createUpdaterController({
    currentVersion: app.getVersion(),
    updatesDir: join(app.getPath("userData"), "updates"),
    enabled: (app.isPackaged && CHANNEL !== "dev") || process.env.APEXO_ENABLE_AUTO_UPDATE === "1",
    readAutoUpdateEnabled: () => getStore().get(AUTO_UPDATE_ENABLED_KEY) !== false,
    writeAutoUpdateEnabled: (enabled) => getStore().set(AUTO_UPDATE_ENABLED_KEY, enabled),
    readDismissedVersion: () => {
      const value = getStore().get(DISMISSED_UPDATE_VERSION_KEY)
      return typeof value === "string" ? value : null
    },
    writeDismissedVersion: (version) => {
      if (version) {
        getStore().set(DISMISSED_UPDATE_VERSION_KEY, version)
        return
      }
      getStore().delete(DISMISSED_UPDATE_VERSION_KEY)
    },
    installContextOptions: { bundleId: appId },
    stopSidecars,
    quitApp: () => {
      setAppQuitting()
      app.quit()
    },
    openPath: (targetPath) => shell.openPath(targetPath),
    showItemInFolder: (targetPath) => shell.showItemInFolder(targetPath),
    logger: {
      log: (message, meta) => logger.log(message, meta),
      warn: (message, meta) => logger.warn(message, meta),
      error: (message, meta) => logger.error(message, meta),
    },
  })

  app.on("will-quit", () => {
    updater.stopBackgroundLoop()
    setAppQuitting()
    void stopSidecars()
  })

  app.on("child-process-gone", (_event, details) => {
    writeLog("utility", "child process gone", { details }, "error")
  })

  app.on("render-process-gone", (_event, webContents, details) => {
    writeLog("window", "app render process gone", { url: safeWebContentsURL(webContents), details }, "error")
  })

  setRelaunchHandler(() => {
    relaunch()
  })

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      setAppQuitting()
      void stopSidecars().finally(() => app.quit())
    })
  }

  const serverReady = Deferred.makeUnsafe<ServerReadyData, unknown>()

  yield* Effect.promise(() => app.whenReady())
  yield* Effect.promise(() => session.defaultSession.clearCache()).pipe(Effect.ignore)

  yield* Effect.promise(() => cleanupStoreFiles(app.getPath("userData"))).pipe(
    Effect.tap((result) =>
      Effect.sync(() => {
        if (result.deleted.length === 0) return
        logger.log("cleaned scoped store files", { count: result.deleted.length, scanned: result.scanned })
      }),
    ),
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn("failed to clean scoped store files", error)
      }),
    ),
  )
  app.setAsDefaultProtocolClient("apexo")
  registerRendererProtocol()
  yield* Effect.tryPromise(() => migrateRendererStorage()).pipe(
    Effect.catch((error) => Effect.sync(() => logger.warn("failed to migrate renderer storage", error))),
  )
  setDockIcon()
  app.setAboutPanelOptions({
    applicationName: app.getName(),
    applicationVersion: app.getVersion(),
    version: app.isPackaged ? app.getVersion() : `${app.getVersion()}-dev`,
    credits: "https://github.com/cluster1900/apexo-code",
  })
  const menuDeps = {
    trigger: (id: string) => {
      const win = getLastFocusedWindow()
      if (win) sendMenuCommand(win, id)
    },
    relaunch,
  }
  registerIpcHandlers({
    getRuntimeProfile: runtimeProfile.get,
    setRuntimeProfile: runtimeProfile.set,
    killSidecar: () => killSidecar(),
    relaunch,
    awaitInitialization: Effect.fnUntraced(
      function* () {
        logger.log("awaiting server ready")
        const res = yield* Deferred.await(serverReady)
        logger.log("server ready", { url: res.url })
        return res
      },
      (e) => Effect.runPromise(e),
    ),
    consumeInitialDeepLinks: () => pendingDeepLinks.splice(0),
    getDefaultServerUrl: () => getDefaultServerUrl(),
    setDefaultServerUrl: (url) => setDefaultServerUrl(url),
    isFirstLaunchOnboardingPending,
    finishFirstLaunchOnboarding,
    isOldLayoutEligible,
    getDisplayBackend: async () => null,
    setDisplayBackend: async () => undefined,
    checkAppExists: (appName) => checkAppExists(appName),
    resolveAppPath: async (appName) => resolveAppPath(appName),
    setBackgroundColor: (color) => setBackgroundColor(color),
    exportDebugLogs: () => exportDebugLogs(),
    checkUpdate: () =>
      checkForUpdates({
        currentVersion: app.getVersion(),
      }).catch((error) => {
        logger.warn("failed to check for updates", error)
        throw error
      }),
    updater,
    recordFatalRendererError: (error) => writeLog("renderer", "fatal renderer error", { ...error }, "error"),
    setNativeTranslations: (bundle) => {
      if (setNativeTranslations(bundle)) createMenu(menuDeps)
    },
  })
  registerWslIpcHandlers(wslServers)
  yield* Effect.promise(() => startNetLog()).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn("failed to start net log", error)
      }),
    ),
  )

  const loadingTask = yield* Effect.gen(function* () {
    logger.log("sidecar connection started", { version: SIDECAR_VERSION })

    ensureLoopbackNoProxy()
    useEnvProxy()

    if (SIDECAR_VERSION === "v2") {
      logger.log("spawning v2 sidecar")
      const sidecar = yield* Effect.promise(() => startBackgroundCli(logger, shellEnv?.XDG_STATE_HOME))
      yield* Deferred.succeed(serverReady, {
        url: sidecar.url,
        username: sidecar.username,
        password: sidecar.password,
      })

      if (process.platform === "win32") {
        void wslServers.initialize().catch((error) => logger.error("wsl server initialization failed", error))
      }

      logger.log("loading task finished")
      return
    }

    const port = yield* Effect.gen(function* () {
      const fromEnv = process.env.APEXO_PORT
      if (fromEnv) {
        const parsed = Number.parseInt(fromEnv, 10)
        if (!Number.isNaN(parsed)) return parsed
      }

      const res = yield* Deferred.make<number, unknown>()
      const tryListen = (candidate: number) => {
        const socket = createServer()
        socket.on("error", (e) => {
          if (candidate !== 0) {
            tryListen(0)
            return
          }
          Deferred.failSync(res, () => e)
        })
        socket.listen(candidate, "127.0.0.1", () => {
          const address = socket.address()
          if (typeof address !== "object" || !address) {
            socket.close()
            Deferred.failSync(res, () => new Error("Failed to get port"))
            return
          }
          const resolvedPort = address.port
          socket.close(() => Effect.runSync(Deferred.succeed(res, resolvedPort)))
        })
      }
      tryListen(4096)

      return yield* Deferred.await(res)
    })
    const hostname = "127.0.0.1"
    const url = `http://${hostname}:${port}`
    const password = randomUUID()

    logger.log("spawning sidecar", { url })
    const { listener, health } = yield* Effect.promise(() =>
      spawnLocalServer(hostname, port, password, {
        userDataPath: app.getPath("userData"),
        onStdout: (message) => writeLog("server", "stdout", { message }),
        onStderr: (message) => writeLog("server", "stderr", { message }, "warn"),
        onExit: (code) => writeLog("utility", "sidecar exited", { code }, "warn"),
      }),
    )
    server = listener
    yield* Deferred.succeed(serverReady, {
      url,
      username: "apexo",
      password,
    })

    if (process.platform === "win32") {
      void wslServers.initialize().catch((error) => logger.error("wsl server initialization failed", error))
    }

    yield* Effect.promise(() => health.wait).pipe(
      Effect.timeout("30 seconds"),
      Effect.catch((e) =>
        Effect.sync(() => {
          logger.error("sidecar health check failed", e.toString())
        }),
      ),
    )

    logger.log("loading task finished")
  }).pipe(forwardInitializationFailure(serverReady), Effect.forkChild)

  yield* Fiber.await(loadingTask)

  app.on("window-all-closed", () => {
    if (process.platform === "darwin") return
    app.quit()
  })
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length > 0) return
    restoreMainWindows()
  })

  const windows = restoreMainWindows()
  if (windows.length) createMenu(menuDeps)
  updater.startBackgroundLoop()
  app.on("browser-window-focus", () => {
    updater.triggerBackgroundCheck()
  })
  powerMonitor.on("resume", () => {
    updater.triggerBackgroundCheck()
  })
})

Effect.runFork(main)
