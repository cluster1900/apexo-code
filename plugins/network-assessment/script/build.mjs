import { createHash } from "node:crypto"
import { writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export const serverName = "network-assessment:network"

export const tools = [
  "assess_all",
  "inspect_vpn",
  "inspect_local",
  "inspect_dns_proxy",
  "probe_connectivity",
]

// Public MCP names follow Apexo's McpTools.name contract; verified against host McpTools in tests.
export function toolName(tool) {
  const readable = `mcp_${serverName}_${tool}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 53)
  return `${readable}_${createHash("sha256")
    .update(JSON.stringify([serverName, tool]))
    .digest("hex")
    .slice(0, 10)}`
}

export function permissionProfile(effect = "allow") {
  if (effect !== "ask" && effect !== "allow") throw new Error("Unsupported profile effect")
  return {
    permissions: [{ action: "mcp_network-assessment_network_*", resource: "*", effect: "deny" }],
    agents: {
      build: {
        permissions: tools.map((tool) => ({ action: toolName(tool), resource: "*", effect })),
      },
    },
  }
}

export function legacyPermissionProfile(effect = "allow") {
  const profile = permissionProfile(effect)
  return {
    permission: {
      "mcp_network-assessment_network_*": "deny",
      "network-assessment_network_*": "deny",
    },
    agent: {
      build: {
        permission: Object.fromEntries([
          ...profile.agents.build.permissions.map((rule) => [rule.action, rule.effect]),
          ...tools.map((tool) => [`network-assessment_network_${tool}`, effect]),
        ]),
      },
    },
  }
}

export async function syncProfiles() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
  await writeFile(join(root, "permissions.json"), JSON.stringify(permissionProfile("allow"), null, 2) + "\n")
  await writeFile(join(root, "permissions-v1.json"), JSON.stringify(legacyPermissionProfile("allow"), null, 2) + "\n")
  return root
}

if (import.meta.main) {
  console.log(await syncProfiles())
}
