import { expect, test } from "bun:test"
import { $ } from "bun"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { wslInstallScript, wslPackage, wslResolveScript } from "./install"

test("WSL selects the versioned Linux platform tarball, including scoped packages", () => {
  expect(wslPackage("apexo-code", "1.3.8", "x86_64")).toEqual({
    metadata: "https://registry.npmjs.org/apexo-code-linux-x64/1.3.8",
    tarball: "https://registry.npmjs.org/apexo-code-linux-x64/-/apexo-code-linux-x64-1.3.8.tgz",
  })
  expect(wslPackage("@org/cli", "1.3.8", "aarch64")?.tarball).toBe(
    "https://registry.npmjs.org/@org/cli-linux-arm64/-/cli-linux-arm64-1.3.8.tgz",
  )
  expect(wslPackage("apexo-code", "latest", "x86_64")).toBeUndefined()
  expect(wslPackage("apexo-code", "1.3.8", "unknown")).toBeUndefined()
})

test.skipIf(process.platform === "win32")(
  "WSL checks both integrity and version before installing the pair",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "apexo-wsl-"))
    try {
      await Bun.write(home + "/package/bin/apexo", "#!/bin/sh\necho 1.3.8\n")
      await Bun.write(home + "/package/bin/apexo-workflow-script", "#!/bin/sh\necho workflow\n")
      await $`tar -czf package.tgz package/bin`.cwd(home).quiet()
      const digest = new Bun.CryptoHasher("sha512")
        .update(await Bun.file(home + "/package.tgz").arrayBuffer())
        .digest("hex")
      const install = (sha: string, version: string) =>
        Bun.spawnSync(
          [
            "bash",
            "-c",
            'curl() { cp "$HOME/package.tgz" package.tgz; }\n' + wslInstallScript,
            "apexo",
            "unused",
            sha,
            version,
          ],
          { env: { ...process.env, HOME: home } },
        )
      await Bun.write(home + "/.apexo/bin/apexo", "old")
      expect(install("0".repeat(128), "1.3.8").exitCode).not.toBe(0)
      expect(install(digest, "1.3.9").exitCode).not.toBe(0)
      expect(await Bun.file(home + "/.apexo/bin/apexo").text()).toBe("old")
      expect(install(digest, "1.3.8").exitCode).toBe(0)
      const path = (await $`sh -c ${wslResolveScript}`.env({ ...process.env, HOME: home }).text()).trim()
      expect(path).toBe(home + "/.apexo/bin/apexo")
      expect((await $`${path} --version`.text()).trim()).toBe("1.3.8")
      expect((await $`${path + "-workflow-script"}`.text()).trim()).toBe("workflow")
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  },
)
