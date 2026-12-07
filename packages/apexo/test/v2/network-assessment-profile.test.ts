import { expect, test } from "bun:test"
import { Schema } from "effect"
import { ConfigV1 } from "@apexo/core/v1/config/config"
import { ConfigMigrateV1 } from "@apexo/core/v1/config/migrate"
import { Config } from "@apexo/core/config"
import { PermissionV2 } from "@apexo/core/permission"
import { McpCatalog } from "@/mcp/catalog"
import { Permission } from "@/permission"
import {
  legacyPermissionProfile,
  permissionProfile,
  toolName,
  tools,
} from "../../../../plugins/network-assessment/script/build.mjs"

test("Network Assessment config profiles preserve the native permission boundary", () => {
  const v1 = ConfigMigrateV1.migrate(Schema.decodeUnknownSync(ConfigV1.Info)(legacyPermissionProfile("ask")))
  const v2 = Schema.decodeUnknownSync(Config.Info)(permissionProfile("ask"))
  for (const profile of [v1, v2]) {
    for (const tool of [...tools, "network_mutate_route", "network_set_proxy"]) {
      expect(
        PermissionV2.evaluate(toolName(tool), "*", profile.permissions ?? [], profile.agents?.build?.permissions ?? [])
          .effect,
      ).toBe(tools.includes(tool) ? "ask" : "deny")
      expect(PermissionV2.evaluate(toolName(tool), "*", profile.permissions ?? []).effect).toBe("deny")
    }
  }
})

test("Network Assessment V1 config covers compatibility Session tool names", () => {
  const profile = Schema.decodeUnknownSync(ConfigV1.Info)(legacyPermissionProfile("allow"))
  const global = Permission.fromConfig(profile.permission ?? {})
  const build = Permission.fromConfig(profile.agent?.build?.permission ?? {})
  for (const tool of [...tools, "network_mutate_route"]) {
    const name = McpCatalog.toolName("network-assessment:network", tool)
    expect(Permission.evaluate(name, "*", global).action).toBe("deny")
    expect(Permission.evaluate(name, "*", global, build).action).toBe(tools.includes(tool) ? "allow" : "deny")
  }
})
