import { expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import path from "node:path"
import { legacyPermissionProfile, permissionProfile, toolName, tools } from "../script/build.mjs"
import { McpTools } from "../../../packages/core/src/mcp-tools"
import { PermissionV2 } from "../../../packages/core/src/permission"
import { PluginBundle } from "../../../packages/core/src/plugin-bundle"
import { PluginStore } from "../../../packages/core/src/plugin-store"

const source = path.resolve(import.meta.dir, "..")

test("the plugin bundle expands paths and loads skill, command, and MCP server via the host loader", async () => {
  const inspected = await PluginStore.inspect(source)
  expect(inspected.name).toBe("network-assessment")

  const bundle = await PluginBundle.read(source, undefined, { native: true, data: "/private/plugin-data" })
  expect(bundle.config.mcp?.["network-assessment:network"]).toMatchObject({
    type: "local",
    command: [path.join(source, "bin/mcp")],
  })
  expect(bundle.skills.map((skill) => skill.name)).toEqual(["network-assessment:network-assessment"])
  expect(bundle.skills[0].content).toContain(path.join(source, "bin/assess"))
  // Keep the installed skill self-contained so reading plugin-packaged reference files never triggers external_directory prompts.
  expect(await readdir(path.join(source, "skills/network-assessment"))).toEqual(["SKILL.md"])
  expect(Object.keys(bundle.config.command ?? {})).toEqual(["network-assessment:assess"])
  expect(bundle.config.command?.["network-assessment:assess"]?.template).toContain(path.join(source, "bin/assess"))
})

test("committed permission profiles match canonical host MCP tool names and deny unlisted tools", async () => {
  const generatedV2 = permissionProfile("allow")
  const generatedV1 = legacyPermissionProfile("allow")
  expect(await Bun.file(path.join(source, "permissions.json")).json()).toEqual(generatedV2)
  expect(await Bun.file(path.join(source, "permissions-v1.json")).json()).toEqual(generatedV1)

  const defaults = [{ action: "*", resource: "*", effect: "allow" }] as const
  for (const tool of tools) {
    const canonical = toolName(tool)
    expect(canonical).toBe(McpTools.name("network-assessment:network", tool))
    // Keep readable MCP tool prefixes within Apexo's 53-character bound so names are never truncated mid-word.
    expect(`mcp_network-assessment_network_${tool}`.length).toBeLessThanOrEqual(53)
    expect(canonical).toContain(`_${tool}_`)
    expect(
      PermissionV2.evaluate(canonical, "*", defaults, generatedV2.permissions, generatedV2.agents.build.permissions)
        .effect,
    ).toBe("allow")
    expect(PermissionV2.evaluate(canonical, "*", defaults, generatedV2.permissions).effect).toBe("deny")
  }
  expect(
    PermissionV2.evaluate(
      McpTools.name("network-assessment:network", "network_mutate_route"),
      "*",
      defaults,
      generatedV2.permissions,
      generatedV2.agents.build.permissions,
    ).effect,
  ).toBe("deny")
})
