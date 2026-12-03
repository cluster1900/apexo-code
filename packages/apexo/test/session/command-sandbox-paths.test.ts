import { expect, test } from "bun:test"
import { link, mkdir, mkdtemp, rename, rm, symlink, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { CommandSandboxPaths } from "@apexo/core/command-sandbox/paths"
import { CommandSandboxPolicy } from "@apexo/core/command-sandbox/policy"
import { Bwrap } from "@apexo/core/command-sandbox/linux"
import { Seatbelt } from "@apexo/core/command-sandbox/seatbelt"

test("protected hardlinks and symbolic authority roots are refused before any launch", async () => {
  const root = await mkdtemp(path.join(homedir(), ".apexo-policy-"))
  try {
    const workspace = path.join(root, "work")
    await mkdir(workspace)
    const config = path.join(workspace, "apexo.json")
    await writeFile(config, "{}")
    await link(config, path.join(workspace, "alias"))
    const failure = await Effect.runPromise(
      CommandSandboxPaths.resolve({ workspace, profile: "workspace", protected: [config] }).pipe(Effect.flip),
    )
    expect(failure.code).toBe("unsafe_path")
    await symlink(workspace, path.join(root, "symbolic"))
    const symbolic = await Effect.runPromise(
      CommandSandboxPaths.resolve({ workspace: path.join(root, "symbolic"), profile: "workspace", protected: [] }).pipe(
        Effect.flip,
      ),
    )
    expect(symbolic.code).toBe("unsafe_path")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a renamed and replaced authority directory cannot reuse a captured path policy", async () => {
  const root = await mkdtemp(path.join(homedir(), ".apexo-policy-"))
  try {
    const workspace = path.join(root, "work")
    await mkdir(workspace)
    const policy = await Effect.runPromise(
      CommandSandboxPaths.resolve({ workspace, profile: "workspace", protected: [path.join(workspace, "apexo.json")] }),
    )
    expect(policy.profile).toBe("workspace")
    if (CommandSandboxPolicy.isOff(policy)) throw new Error("Unexpected off policy")
    await Effect.runPromise(CommandSandboxPaths.verify(policy))
    await rename(workspace, path.join(root, "old"))
    await mkdir(workspace)
    const failure = await Effect.runPromise(CommandSandboxPaths.verify(policy).pipe(Effect.flip))
    expect(failure.code).toBe("unsafe_path")
    expect(Object.isFrozen(policy.identities)).toBe(true)
    expect(Object.isFrozen(policy.identities[0])).toBe(true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("sandbox.toml rejects invalid deny globs, relative escapes, and unknown custom profiles with invalid_policy", async () => {
  const root = await mkdtemp(path.join(homedir(), ".apexo-policy-toml-"))
  try {
    const workspace = path.join(root, "work")
    await mkdir(path.join(workspace, ".grok"), { recursive: true })

    const unknownProfile = await Effect.runPromise(
      CommandSandboxPaths.resolve({ workspace, home: root, profile: "nonexistent-profile", protected: [] }).pipe(
        Effect.flip,
      ),
    )
    expect(unknownProfile.code).toBe("invalid_policy")

    await writeFile(path.join(workspace, ".grok", "sandbox.toml"), ["[filesystem]", 'deny = ["foo/**bar"]'].join("\n"))
    const badGlob = await Effect.runPromise(
      CommandSandboxPaths.resolve({ workspace, home: root, profile: "workspace", protected: [] }).pipe(Effect.flip),
    )
    expect(badGlob.code).toBe("invalid_policy")

    await writeFile(
      path.join(workspace, ".grok", "sandbox.toml"),
      ["[filesystem]", 'deny = ["../outside.txt"]'].join("\n"),
    )
    const relativeEscape = await Effect.runPromise(
      CommandSandboxPaths.resolve({ workspace, home: root, profile: "workspace", protected: [] }).pipe(Effect.flip),
    )
    expect(relativeEscape.code).toBe("invalid_policy")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("Linux Bwrap.prepare constructs unshare-net, strict/workspace mounts, deny mounts, and confirmation marker", () => {
  const workspace = "/home/tester/workspace"
  const temporary = "/tmp/apexo-tmp"
  const home = "/home/tester"
  const strictPrepared = Bwrap.prepare({
    profile: "strict",
    base: "strict",
    network: "off",
    workspace,
    temporary,
    home,
    cwd: workspace,
    shell: "/bin/bash",
    command: "echo hi",
    protected: [`${workspace}/apexo.json`],
    ancestors: [],
    readOnly: ["/opt/shared-ro"],
    readWrite: ["/opt/shared-rw"],
    denyLiterals: [`${home}/.ssh`],
  })
  const strictJson = JSON.stringify(strictPrepared.args)
  expect(strictJson).toContain("--die-with-parent")
  expect(strictJson).toContain("--unshare-pid")
  expect(strictJson).toContain("--unshare-net")
  expect(strictJson).toContain("/opt/shared-ro")
  expect(strictJson).toContain("/opt/shared-rw")
  expect(strictJson).toContain(`${home}/.ssh`)
  expect(strictJson).not.toContain('"--ro-bind","/","/"')

  const devboxPrepared = Bwrap.prepare({
    profile: "devbox",
    base: "devbox",
    network: "unrestricted",
    workspace,
    temporary,
    home,
    cwd: workspace,
    shell: "/bin/bash",
    command: "echo devbox",
    protected: [],
    ancestors: [],
  })
  const devboxJson = JSON.stringify(devboxPrepared.args)
  expect(devboxJson).not.toContain("--unshare-net")
  expect(devboxJson).toContain('"--ro-bind","/","/"')
  expect(
    devboxPrepared.confirm({
      command: "bwrap",
      exitCode: 0,
      stdout: Buffer.from("forged\n"),
      stderr: Buffer.alloc(0),
      stdoutTruncated: false,
      stderrTruncated: false,
    }),
  ).toBeUndefined()
  const marker = devboxPrepared.args[devboxPrepared.args.length - 3]!
  const confirmed = devboxPrepared.confirm({
    command: "bwrap",
    exitCode: 0,
    stdout: Buffer.from(`${marker}real-stdout\n`),
    stderr: Buffer.alloc(0),
    stdoutTruncated: false,
    stderrTruncated: false,
  })
  expect(confirmed?.stdout.toString("utf8")).toBe("real-stdout\n")
})

test("default sandbox policy denies ~/.config and ~/.git-credentials while preserving dev-tool configs and explicit overrides", async () => {
  const root = await mkdtemp(path.join(homedir(), ".apexo-policy-defaults-"))
  try {
    const workspace = path.join(root, "work")
    await mkdir(workspace, { recursive: true })
    await mkdir(path.join(root, ".config", "gh"), { recursive: true })
    await mkdir(path.join(root, ".config", "git"), { recursive: true })
    await mkdir(path.join(root, ".config", "allowed-app"), { recursive: true })
    await writeFile(path.join(root, ".git-credentials"), "https://user:secret@example.com\n")
    await writeFile(path.join(root, ".config", "gh", "hosts.yml"), "oauth_token: secret\n")
    await writeFile(path.join(root, ".config", "git", "config"), "[user]\nname = Tester\n")
    await writeFile(path.join(root, ".config", "allowed-app", "config.json"), '{"ok":true}\n')

    const basePolicy = await Effect.runPromise(
      CommandSandboxPaths.resolve({ workspace, home: root, profile: "workspace", protected: [] }),
    )
    if (CommandSandboxPolicy.isOff(basePolicy)) throw new Error("Unexpected off policy")

    const gitCreds = await CommandSandboxPaths.resolveTarget(path.join(root, ".git-credentials"))
    const ghHosts = await CommandSandboxPaths.resolveTarget(path.join(root, ".config", "gh", "hosts.yml"))
    const gitConfig = await CommandSandboxPaths.resolveTarget(path.join(root, ".config", "git", "config"))
    expect(CommandSandboxPaths.canRead(basePolicy, gitCreds.lexical, gitCreds.canonical)).toBe(false)
    expect(CommandSandboxPaths.canRead(basePolicy, ghHosts.lexical, ghHosts.canonical)).toBe(false)
    expect(CommandSandboxPaths.canRead(basePolicy, gitConfig.lexical, gitConfig.canonical)).toBe(true)

    // Symlink inside ~/.config/git pointing into denied ~/.config/gh must still be denied
    const escapeLink = path.join(root, ".config", "git", "escape-gh")
    await symlink(path.join(root, ".config", "gh", "hosts.yml"), escapeLink)
    const escapeTarget = await CommandSandboxPaths.resolveTarget(escapeLink)
    expect(CommandSandboxPaths.canRead(basePolicy, escapeTarget.lexical, escapeTarget.canonical)).toBe(false)
    expect(CommandSandboxPaths.isDenied(basePolicy, escapeTarget.lexical, escapeTarget.canonical)).toBe(true)

    // Explicit read_only overrides default ~/.config deny, while explicit deny overrides dev-tool exception
    await mkdir(path.join(root, ".grok"), { recursive: true })
    await writeFile(
      path.join(root, ".grok", "sandbox.toml"),
      [
        "[profiles.custom-config]",
        'extends = "workspace"',
        'read_only = ["~/.config/allowed-app"]',
        'deny = ["~/.config/git"]',
      ].join("\n"),
    )
    const customPolicy = await Effect.runPromise(
      CommandSandboxPaths.resolve({ workspace, home: root, profile: "custom-config", protected: [] }),
    )
    if (CommandSandboxPolicy.isOff(customPolicy)) throw new Error("Unexpected off policy")
    const allowedApp = await CommandSandboxPaths.resolveTarget(path.join(root, ".config", "allowed-app", "config.json"))
    expect(CommandSandboxPaths.canRead(customPolicy, allowedApp.lexical, allowedApp.canonical)).toBe(true)
    expect(CommandSandboxPaths.canRead(customPolicy, ghHosts.lexical, ghHosts.canonical)).toBe(false)
    expect(CommandSandboxPaths.canRead(customPolicy, gitConfig.lexical, gitConfig.canonical)).toBe(false)

    // Workspace living inside ~/.config is never self-denied
    const nestedWorkspace = path.join(root, ".config", "my-dotfiles")
    await mkdir(nestedWorkspace, { recursive: true })
    await writeFile(path.join(nestedWorkspace, "init.lua"), "-- ok\n")
    const nestedPolicy = await Effect.runPromise(
      CommandSandboxPaths.resolve({ workspace: nestedWorkspace, home: root, profile: "workspace", protected: [] }),
    )
    if (CommandSandboxPolicy.isOff(nestedPolicy)) throw new Error("Unexpected off policy")
    const nestedFile = await CommandSandboxPaths.resolveTarget(path.join(nestedWorkspace, "init.lua"))
    expect(CommandSandboxPaths.canRead(nestedPolicy, nestedFile.lexical, nestedFile.canonical)).toBe(true)
    expect(CommandSandboxPaths.canWrite(nestedPolicy, nestedFile.lexical, nestedFile.canonical)).toBe(true)

    // Linux bwrap uses /dev/null bind for existing regular files, 0111 tmpfs for dirs with allowed children,
    // skips missing default-deny paths, omits default-deny mounts in strict mode, and omits protected binds under defaultDenyLiterals
    const missingDefault = path.join(root, ".nonexistent-credentials")
    const configDir = await CommandSandboxPaths.resolveTarget(path.join(root, ".config"))
    const bwrap = Bwrap.prepare({
      profile: "workspace",
      base: "workspace",
      network: "off",
      workspace,
      temporary: path.join(root, "tmp"),
      home: root,
      cwd: workspace,
      shell: "/bin/bash",
      command: "true",
      protected: [path.join(root, ".config", "apexo")],
      ancestors: [],
      defaultDenyLiterals: [...(basePolicy.defaultDenyLiterals ?? []), missingDefault],
      defaultReadAllow: basePolicy.defaultReadAllow,
    })
    const bwrapJson = JSON.stringify(bwrap.args)
    expect(bwrapJson).toContain(`"--ro-bind","/dev/null",${JSON.stringify(gitCreds.canonical)}`)
    expect(bwrapJson).toContain(`"--perms","0111","--tmpfs",${JSON.stringify(configDir.canonical)}`)
    expect(bwrapJson).not.toContain(JSON.stringify(missingDefault))
    expect(bwrapJson).not.toContain(`"--ro-bind-try",${JSON.stringify(path.join(root, ".config", "apexo"))}`)

    const strictBwrap = Bwrap.prepare({
      profile: "strict",
      base: "strict",
      network: "off",
      workspace,
      temporary: path.join(root, "tmp"),
      home: root,
      cwd: workspace,
      shell: "/bin/bash",
      command: "true",
      protected: [],
      ancestors: [],
      defaultDenyLiterals: basePolicy.defaultDenyLiterals,
      defaultReadAllow: basePolicy.defaultReadAllow,
    })
    expect(JSON.stringify(strictBwrap.args)).not.toContain(JSON.stringify(configDir.canonical))

    // Protected paths inside readWrite remain read-only even when also covered by defaultDenyLiterals
    const protectedApexo = path.join(root, ".config", "apexo")
    const rwBwrap = Bwrap.prepare({
      profile: "workspace",
      base: "workspace",
      network: "off",
      workspace,
      temporary: path.join(root, "tmp"),
      home: root,
      cwd: workspace,
      shell: "/bin/bash",
      command: "true",
      protected: [protectedApexo],
      ancestors: [],
      readWrite: [protectedApexo],
      defaultDenyLiterals: basePolicy.defaultDenyLiterals,
      defaultReadAllow: basePolicy.defaultReadAllow,
    })
    expect(JSON.stringify(rwBwrap.args)).toContain(`"--ro-bind-try",${JSON.stringify(protectedApexo)}`)

    // Seatbelt emits default write denies after WORKSPACE so running inside ~ still blocks writes to ~/.config
    const homeSeatbelt = Seatbelt.prepare({
      profile: "workspace",
      base: "workspace",
      network: "off",
      workspace: root,
      temporary: path.join(root, "tmp"),
      home: root,
      cwd: root,
      shell: "/bin/sh",
      command: "true",
      protected: [],
      ancestors: [],
      defaultDenyLiterals: basePolicy.defaultDenyLiterals,
      defaultReadAllow: basePolicy.defaultReadAllow,
    })
    const seatbeltProfile = homeSeatbelt.command._tag === "StandardCommand" ? (homeSeatbelt.command.args[1] ?? "") : ""
    const wsWriteIndex = seatbeltProfile.indexOf('(allow file-write* (subpath (param "WORKSPACE")))')
    const defaultWriteDenyIndex = seatbeltProfile.indexOf('(deny file-write* (subpath (param "DEFAULT_DENY_0")))')
    expect(wsWriteIndex).toBeGreaterThan(-1)
    expect(defaultWriteDenyIndex).toBeGreaterThan(wsWriteIndex)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
