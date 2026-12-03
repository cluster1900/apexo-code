export * as SessionExecutionPolicy from "./execution-policy"

import { Context, Effect } from "effect"
import { SessionInput } from "@apexo/schema/session-input"
import { PermissionCliRules } from "../permission/cli-rules"
import type { ToolRegistry } from "../tool/registry"
import { SessionSchema } from "./schema"

export type Policy = SessionInput.ExecutionPolicy

/** Supplied by the native runner or a privately owned foreground child launch. */
export const Current = Context.Reference<Map<SessionSchema.ID, Policy>>("@apexo/SessionExecutionPolicy", {
  defaultValue: () => new Map(),
})
export const forSession = (sessionID: SessionSchema.ID) => Effect.map(Current, (policies) => policies.get(sessionID))
/** Mutates only the map cloned for this native drain, never a process-global policy. */
export const select = (sessionID: SessionSchema.ID, policy: Policy | undefined) =>
  Effect.map(Current, (policies) => {
    if (policy) policies.set(sessionID, policy)
    else policies.delete(sessionID)
  })
export const provide = <A, E, R>(
  sessionID: SessionSchema.ID,
  policy: Policy | undefined,
  effect: Effect.Effect<A, E, R>,
) =>
  Effect.flatMap(Current, (current) => {
    const next = new Map(current)
    if (policy) next.set(sessionID, policy)
    else next.delete(sessionID)
    return effect.pipe(Effect.provideService(Current, next))
  })

/** These capabilities require an operator or an independently designed detached lifetime. */
export const unsupported = new Set([
  "question",
  "plan_enter",
  "plan_exit",
  "workflow",
  "goal",
  "create_goal",
  "update_goal",
  "monitor",
  "scheduler_create",
  "scheduler_update",
  "scheduler_delete",
  "mcp_elicitation",
  "memory_flush",
  "memory_dream",
])

const mcpMetaTools = new Set([
  "search_tool",
  "execute",
  "list_mcp_resources",
  "list_mcp_resource_templates",
  "read_mcp_resource",
])

function isToolAllowed(name: string, policy?: Policy): boolean {
  const lower = name.toLowerCase()
  const canonical = PermissionCliRules.canonicalToolName(lower)
  if (unsupported.has(lower) || unsupported.has(canonical)) return false
  if (policy?.disallowedTools?.length) {
    const denied = new Set(policy.disallowedTools.map(PermissionCliRules.canonicalToolName))
    if (denied.has(lower) || denied.has(canonical)) return false
  }
  if (policy?.tools !== undefined) {
    if (mcpMetaTools.has(lower)) return true
    const allowed = new Set(policy.tools.map(PermissionCliRules.canonicalToolName))
    if (!allowed.has(lower) && !allowed.has(canonical)) return false
  }
  return true
}

export function materialize(base: ToolRegistry.Materialization, policy?: Policy): ToolRegistry.Materialization {
  const definitions = base.definitions.filter((tool) => isToolAllowed(tool.name, policy))
  return {
    definitions,
    settle: (input) => {
      const lower = input.call.name.toLowerCase()
      const canonical = PermissionCliRules.canonicalToolName(lower)
      if (unsupported.has(lower) || unsupported.has(canonical))
        return Effect.succeed({
          result: {
            type: "error" as const,
            value: "Tool requires an interactive operator or unsupported detached execution",
          },
        })
      if (!isToolAllowed(input.call.name, policy))
        return Effect.succeed({
          result: {
            type: "error" as const,
            value: `Tool "${input.call.name}" is disabled by execution policy`,
          },
        })
      return base.settle(input)
    },
  }
}
