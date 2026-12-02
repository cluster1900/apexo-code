export * as PermissionCliRules from "./cli-rules"

import type { Permission } from "@apexo/schema/permission"
import { PermissionV1 } from "../v1/permission"

const TOOL_NAME_ALIASES: Record<string, string> = {
  run_terminal_cmd: "bash",
  run_terminal_command: "bash",
  shell: "bash",
  read_file: "read",
  list_dir: "list",
  search_replace: "edit",
  spawn_subagent: "task",
  enter_plan_mode: "plan_enter",
  exit_plan_mode: "plan_exit",
  todo_write: "todowrite",
  ask_user_question: "question",
  web_fetch: "webfetch",
  web_search: "websearch",
  tool_search: "search_tool",
}

const RULE_PREFIX_ALIASES: Record<string, string> = {
  bash: "bash",
  shell: "bash",
  run_terminal_cmd: "bash",
  run_terminal_command: "bash",
  edit: "edit",
  write: "edit",
  search_replace: "edit",
  apply_patch: "edit",
  patch: "edit",
  read: "read",
  read_file: "read",
  grep: "grep",
  glob: "glob",
  list: "list",
  list_dir: "list",
  webfetch: "webfetch",
  web_fetch: "webfetch",
  websearch: "websearch",
  web_search: "websearch",
  task: "task",
  agent: "task",
  spawn_subagent: "task",
  send_subagent_message: "task",
  list_peer_subagents: "task",
}

export function canonicalToolName(name: string): string {
  const normalized = name.trim().toLowerCase()
  return TOOL_NAME_ALIASES[normalized] ?? normalized
}

export function splitCsvAtDepthZero(raw: string): string[] {
  const items: string[] = []
  let start = 0
  let depth = 0
  for (let index = 0; index < raw.length; index++) {
    const ch = raw[index]
    if (ch === "(") depth += 1
    if (ch === ")") {
      depth -= 1
      if (depth < 0) throw new Error(`Invalid tool filter syntax (unmatched ')'): ${raw}`)
    }
    if (ch === "," && depth === 0) {
      items.push(raw.slice(start, index).trim())
      start = index + 1
    }
  }
  if (depth !== 0) throw new Error(`Invalid tool filter syntax (unclosed '('): ${raw}`)
  items.push(raw.slice(start).trim())
  return items.filter(Boolean)
}

export function parseToolFilters(input: {
  readonly tools?: readonly string[]
  readonly disallowedTools?: readonly string[]
}): {
  readonly tools?: string[]
  readonly disallowedTools?: string[]
  readonly disallowedAgents?: "*" | string[]
} {
  const tools = parseAllowTools(input.tools)
  const disallowed = parseDisallowed(input.disallowedTools)
  return {
    ...(tools === undefined ? {} : { tools }),
    ...(disallowed.tools === undefined ? {} : { disallowedTools: disallowed.tools }),
    ...(disallowed.disallowedAgents === undefined ? {} : { disallowedAgents: disallowed.disallowedAgents }),
  }
}

function parseAllowTools(rawValues: readonly string[] | undefined): string[] | undefined {
  if (rawValues === undefined) return undefined
  const parsed = rawValues.flatMap(splitCsvAtDepthZero).map(canonicalToolName)
  if (parsed.length === 0) throw new Error("--tools requires at least one tool name")
  return [...new Set(parsed)]
}

function parseDisallowed(rawValues: readonly string[] | undefined): {
  readonly tools?: string[]
  readonly disallowedAgents?: "*" | string[]
} {
  if (rawValues === undefined) return {}
  const entries = rawValues.flatMap(splitCsvAtDepthZero)
  if (entries.length === 0) throw new Error("--disallowed-tools requires at least one tool name")
  const tools: string[] = []
  let blockAllAgents = false
  const blockedAgents: string[] = []
  for (const entry of entries) {
    const agentMatch = /^agent(?:\(([^)]*)\))?$/i.exec(entry)
    if (agentMatch) {
      const inner = agentMatch[1]
      if (inner === undefined) {
        blockAllAgents = true
        tools.push("task")
        continue
      }
      const names = inner
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
      if (names.length === 0) throw new Error(`Invalid Agent filter in --disallowed-tools: ${entry}`)
      blockedAgents.push(...names)
      continue
    }
    tools.push(canonicalToolName(entry))
  }
  return {
    ...(tools.length > 0 ? { tools: [...new Set(tools)] } : {}),
    ...(blockAllAgents
      ? { disallowedAgents: "*" as const }
      : blockedAgents.length > 0
        ? { disallowedAgents: [...new Set(blockedAgents)] }
        : {}),
  }
}

export function parsePermissionRule(raw: string, effect: "allow" | "deny"): Permission.Rule {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error(`Permission rule for --${effect} cannot be empty`)
  const open = trimmed.indexOf("(")
  const prefix = (open === -1 ? trimmed : trimmed.slice(0, open)).trim()
  if (!prefix) throw new Error(`Invalid permission rule for --${effect}: ${raw}`)
  const pattern = (() => {
    if (open === -1) return undefined
    if (!trimmed.endsWith(")")) throw new Error(`Invalid permission rule for --${effect} (missing ')'): ${raw}`)
    const inner = trimmed.slice(open + 1, -1).trim()
    if (!inner) throw new Error(`Invalid permission rule for --${effect} (empty pattern): ${raw}`)
    return inner
  })()

  const lower = prefix.toLowerCase()
  if (lower === "mcptool" || lower === "mcp") {
    return {
      action: pattern ? (pattern.includes("__") || pattern.includes("*") ? pattern : `${pattern}__*`) : "*__*",
      resource: "*",
      effect,
    }
  }

  const action = RULE_PREFIX_ALIASES[lower] ?? PermissionV1.canonicalPermission(lower)
  return {
    action,
    resource: normalizeRulePattern(action, pattern),
    effect,
  }
}

export function parsePermissionRules(input: {
  readonly allow?: readonly string[]
  readonly deny?: readonly string[]
}): Permission.Ruleset {
  const allows = (input.allow ?? []).map((rule) => parsePermissionRule(rule, "allow"))
  const denies = (input.deny ?? []).map((rule) => parsePermissionRule(rule, "deny"))
  return [...allows, ...denies]
}

function normalizeRulePattern(action: string, pattern: string | undefined): string {
  if (pattern === undefined) return "*"
  if (action === "bash") return pattern.endsWith(":*") ? `${pattern.slice(0, -2)} *` : pattern
  if (action === "webfetch" && pattern.toLowerCase().startsWith("domain:")) {
    const host = pattern.slice("domain:".length).trim().replace(/\/+$/, "")
    if (!host) throw new Error(`Invalid WebFetch domain rule: ${pattern}`)
    return `*://${host}*`
  }
  return pattern
}
