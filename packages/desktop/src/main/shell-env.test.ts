import { describe, expect, test } from "bun:test"
import { mergePath, mergeShellEnv } from "./shell-env"

describe("mergePath & mergeShellEnv", () => {
  test("preserves user shell PATH ahead of macOS LaunchServices stub PATH", () => {
    const shellEnv = {
      PATH: "/Users/test/.local/bin:/Users/test/.nvm/versions/node/v25/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
      HOMEBREW_PREFIX: "/opt/homebrew",
      APEXO_PORT: "9999",
    }
    const launchServicesEnv = {
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
      APEXO_PORT: "4096",
      XDG_STATE_HOME: "/custom/state",
    }

    const merged = mergeShellEnv(shellEnv, launchServicesEnv, {
      platform: "darwin",
      homeDir: "/Users/test",
      dirExists: () => false,
    })

    expect(merged.PATH).toBe(shellEnv.PATH)
    expect(merged.HOMEBREW_PREFIX).toBe("/opt/homebrew")
    // Explicit non-PATH app/test overrides still beat shell env.
    expect(merged.APEXO_PORT).toBe("4096")
    expect(merged.XDG_STATE_HOME).toBe("/custom/state")
  })

  test("keeps explicit non-system PATH overrides ahead of shell PATH while retaining shell tools", () => {
    const merged = mergePath(
      "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
      "/tmp/custom-tools:/usr/bin:/bin",
      {
        platform: "darwin",
        homeDir: "/Users/test",
        dirExists: () => false,
      },
    )

    expect(merged).toBe("/tmp/custom-tools:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin")
  })

  test("appends existing macOS tool directories when shell env probe fails", () => {
    const existing = new Set(["/opt/homebrew/bin", "/Users/test/.local/bin"])
    const merged = mergeShellEnv(
      null,
      { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
      {
        platform: "darwin",
        homeDir: "/Users/test",
        dirExists: (dir) => existing.has(dir),
      },
    )

    expect(merged.PATH).toBe("/usr/bin:/bin:/usr/sbin:/sbin:/Users/test/.local/bin:/opt/homebrew/bin")
  })

  test("deduplicates Windows PATH case-insensitively", () => {
    const merged = mergePath("C:\\Tools;C:\\Windows\\System32", "C:\\Custom;c:\\tools", {
      platform: "win32",
    })
    expect(merged).toBe("C:\\Custom;c:\\tools;C:\\Windows\\System32")
  })

  test("merges mixed-case Windows Path keys without leaving competing values", () => {
    const merged = mergeShellEnv(
      { PATH: "C:\\Tools;C:\\Windows\\System32", CUSTOM: "shell" },
      { Path: "C:\\Custom;c:\\tools", CUSTOM: "app" },
      { platform: "win32" },
    )
    expect(merged).toEqual({ Path: "C:\\Custom;c:\\tools;C:\\Windows\\System32", CUSTOM: "app" })
  })
})
