export * as CursorRules from "./cursor-rules"

import { Effect } from "effect"
import path from "node:path"
import type { FSUtil } from "./fs-util"

const MAX_RULE_FILES_PER_SCOPE = 256
const MAX_RULE_FILE_BYTES = 128 * 1024

export type RuleKind =
  | { readonly type: "global" }
  | { readonly type: "file_globbed"; readonly globs: readonly string[] }
  | { readonly type: "agent_fetched"; readonly description: string }
  | { readonly type: "manual" }

export interface ParsedRule {
  readonly fullPath: string
  readonly scopeDir: string
  readonly body: string
  readonly kind: RuleKind
}

export interface MatchedRule {
  readonly fullPath: string
  readonly scopeDir: string
  readonly body: string
}

function isInside(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate)
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

function isRuleFile(filepath: string): boolean {
  const ext = path.extname(filepath).toLowerCase()
  return ext === ".mdc" || ext === ".md"
}

export function splitFrontmatter(content: string): { readonly frontmatter?: string; readonly body: string } {
  const normalized = content.replace(/\r\n/g, "\n")
  if (!normalized.startsWith("---\n") && normalized !== "---") {
    return { body: content }
  }
  const rest = normalized.slice(4)
  const end = rest.search(/^---[ \t]*(?:\n|$)/m)
  if (end === -1) return { body: content }
  const frontmatter = rest.slice(0, end)
  const after = rest.slice(end).replace(/^---[ \t]*\n?/, "")
  return { frontmatter, body: after }
}

function unquote(raw: string): string {
  const trimmed = raw.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function parseGlobValue(raw: string): string[] {
  const trimmed = raw.trim()
  if (!trimmed) return []
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return splitGlobList(trimmed.slice(1, -1))
  }
  return splitGlobList(trimmed)
}

function splitGlobList(raw: string): string[] {
  const result: string[] = []
  let start = 0
  let braceDepth = 0
  let quote: string | undefined
  for (let index = 0; index < raw.length; index++) {
    const ch = raw[index]!
    if (quote) {
      if (ch === quote) quote = undefined
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === "{") braceDepth += 1
    if (ch === "}" && braceDepth > 0) braceDepth -= 1
    if (ch === "," && braceDepth === 0) {
      const part = unquote(raw.slice(start, index))
      if (part) result.push(part)
      start = index + 1
    }
  }
  const tail = unquote(raw.slice(start))
  if (tail) result.push(tail)
  return result
}

export function parseFrontmatter(yaml: string): {
  readonly alwaysApply: boolean
  readonly globs: string[]
  readonly description?: string
} {
  let alwaysApply = false
  const globs: string[] = []
  let description: string | undefined
  let readingGlobsList = false

  for (const rawLine of yaml.split("\n")) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    if (readingGlobsList && line.startsWith("- ")) {
      const item = unquote(line.slice(2))
      if (item) globs.push(item)
      continue
    }
    readingGlobsList = false
    const colon = line.indexOf(":")
    if (colon === -1) continue
    const key = line.slice(0, colon).trim()
    const value = line.slice(colon + 1).trim()
    if (key === "alwaysApply") {
      alwaysApply = unquote(value).toLowerCase() === "true"
      continue
    }
    if (key === "globs") {
      if (!value) {
        readingGlobsList = true
        continue
      }
      globs.push(...parseGlobValue(value))
      continue
    }
    if (key === "description") {
      const text = unquote(value)
      if (text) description = text
    }
  }

  return { alwaysApply, globs, description }
}

export function parseRule(scopeDir: string, fullPath: string, content: string): ParsedRule {
  const split = splitFrontmatter(content)
  const body = split.body.trimStart()
  if (split.frontmatter === undefined) {
    return { fullPath, scopeDir, body, kind: { type: "manual" } }
  }
  const fm = parseFrontmatter(split.frontmatter)
  if (fm.alwaysApply) return { fullPath, scopeDir, body, kind: { type: "global" } }
  if (fm.globs.length > 0) return { fullPath, scopeDir, body, kind: { type: "file_globbed", globs: fm.globs } }
  if (fm.description) return { fullPath, scopeDir, body, kind: { type: "agent_fetched", description: fm.description } }
  return { fullPath, scopeDir, body, kind: { type: "manual" } }
}

const MAX_BRACE_VARIANTS = 64

function expandBraces(pattern: string): string[] {
  const open = pattern.indexOf("{")
  if (open === -1) return [pattern]
  let depth = 0
  let close = -1
  for (let index = open; index < pattern.length; index++) {
    if (pattern[index] === "{") depth += 1
    if (pattern[index] === "}") {
      depth -= 1
      if (depth === 0) {
        close = index
        break
      }
    }
  }
  if (close === -1) return [pattern]
  const prefix = pattern.slice(0, open)
  const suffix = pattern.slice(close + 1)
  const body = pattern.slice(open + 1, close)
  const parts: string[] = []
  let start = 0
  let innerDepth = 0
  for (let index = 0; index < body.length; index++) {
    if (body[index] === "{") innerDepth += 1
    if (body[index] === "}") innerDepth -= 1
    if (body[index] === "," && innerDepth === 0) {
      parts.push(body.slice(start, index))
      start = index + 1
    }
  }
  parts.push(body.slice(start))
  const expanded: string[] = []
  for (const part of parts) {
    for (const next of expandBraces(`${prefix}${part}${suffix}`)) {
      expanded.push(next)
      if (expanded.length >= MAX_BRACE_VARIANTS) return expanded
    }
  }
  return expanded
}

function globToRegExp(glob: string): RegExp {
  const normalized = glob.replaceAll("\\", "/").replace(/^\.\//, "").replace(/^\/+/, "")
  let regex = "^"
  for (let index = 0; index < normalized.length; index++) {
    const ch = normalized[index]!
    if (ch === "*") {
      if (normalized[index + 1] === "*") {
        if (normalized[index + 2] === "/") {
          regex += "(?:.*/)?"
          index += 2
          continue
        }
        regex += ".*"
        index += 1
        continue
      }
      regex += "[^/]*"
      continue
    }
    if (ch === "?") {
      regex += "[^/]"
      continue
    }
    if (/[.+^$()|[\]\\]/.test(ch)) {
      regex += `\\${ch}`
      continue
    }
    regex += ch
  }
  regex += "$"
  return new RegExp(regex, process.platform === "win32" ? "i" : "")
}

export function matchesGlob(relativePath: string, pattern: string): boolean {
  const normalizedPath = relativePath.replaceAll("\\", "/").replace(/^\.\//, "")
  const base = path.posix.basename(normalizedPath)
  return expandBraces(pattern.trim()).some((variant) => {
    const clean = variant.replaceAll("\\", "/").replace(/^\.\//, "")
    if (!clean) return false
    const matcher = globToRegExp(clean)
    if (matcher.test(normalizedPath)) return true
    if (!clean.includes("/") && matcher.test(base)) return true
    return false
  })
}

export function matchesAnyGlob(relativePath: string, globs: readonly string[]): boolean {
  return globs.some((glob) => matchesGlob(relativePath, glob))
}

export function ancestorScopeDirs(workspaceRoot: string, readPath: string): string[] {
  const parent = path.dirname(readPath)
  if (!isInside(workspaceRoot, parent)) return []
  const dirs: string[] = []
  let current = parent
  while (isInside(workspaceRoot, current)) {
    dirs.push(current)
    if (current === workspaceRoot) break
    const next = path.dirname(current)
    if (next === current) break
    current = next
  }
  return dirs.toReversed()
}

export function scanScopeDir(fs: FSUtil.Interface, scopeDir: string): Effect.Effect<ParsedRule[]> {
  return Effect.gen(function* () {
    const rulesDir = path.join(scopeDir, ".cursor", "rules")
    const dirInfo = yield* fs.stat(rulesDir).pipe(Effect.catch(() => Effect.succeed(undefined)))
    if (!dirInfo || dirInfo.type !== "Directory") return []
    const canonicalScope = yield* fs.realPath(scopeDir).pipe(Effect.catch(() => Effect.succeed(scopeDir)))
    const canonicalRulesDir = yield* fs.realPath(rulesDir).pipe(Effect.catch(() => Effect.succeed(rulesDir)))
    if (!isInside(canonicalScope, canonicalRulesDir)) return []

    const stack: string[] = [canonicalRulesDir]
    const rules: ParsedRule[] = []
    let seenFiles = 0

    while (stack.length > 0 && seenFiles < MAX_RULE_FILES_PER_SCOPE) {
      const dir = stack.pop()!
      const entries = yield* fs.readDirectoryEntries(dir).pipe(Effect.catch(() => Effect.succeed([])))
      const subdirs: string[] = []
      const files: string[] = []
      for (const entry of entries) {
        const candidate = path.join(dir, entry.name)
        if (entry.type === "directory") {
          subdirs.push(candidate)
          continue
        }
        if ((entry.type === "file" || entry.type === "symlink") && isRuleFile(candidate)) {
          files.push(candidate)
        }
      }
      subdirs.sort()
      files.sort()
      for (const sub of subdirs.toReversed()) stack.push(sub)

      for (const file of files) {
        if (seenFiles >= MAX_RULE_FILES_PER_SCOPE) break
        const real = yield* fs.realPath(file).pipe(Effect.catch(() => Effect.succeed(undefined)))
        if (!real || !isInside(canonicalScope, real)) continue
        const info = yield* fs.stat(real).pipe(Effect.catch(() => Effect.succeed(undefined)))
        if (!info || info.type !== "File" || Number(info.size) > MAX_RULE_FILE_BYTES) continue
        const content = yield* fs.readFileStringSafe(real).pipe(Effect.catch(() => Effect.succeed(undefined)))
        if (content === undefined) continue
        seenFiles += 1
        rules.push(parseRule(canonicalScope, real, content))
      }
    }

    return rules
  })
}

export function discoverGlobalRules(fs: FSUtil.Interface, workspaceRoot: string): Effect.Effect<MatchedRule[]> {
  return Effect.gen(function* () {
    const canonicalRoot = yield* fs.realPath(workspaceRoot).pipe(Effect.catch(() => Effect.succeed(workspaceRoot)))
    const rules = yield* scanScopeDir(fs, canonicalRoot)
    return rules
      .filter((rule) => rule.kind.type === "global" && rule.body.length > 0)
      .map((rule) => ({ fullPath: rule.fullPath, scopeDir: rule.scopeDir, body: rule.body }))
  })
}

export function matchRulesForRead(
  fs: FSUtil.Interface,
  input: {
    readonly workspaceRoot: string
    readonly readPath: string
    readonly alreadyLoaded?: ReadonlySet<string>
  },
): Effect.Effect<MatchedRule[]> {
  return Effect.gen(function* () {
    const canonicalRoot = yield* fs
      .realPath(input.workspaceRoot)
      .pipe(Effect.catch(() => Effect.succeed(path.resolve(input.workspaceRoot))))
    const canonicalRead = yield* fs
      .realPath(input.readPath)
      .pipe(Effect.catch(() => Effect.succeed(path.resolve(input.readPath))))
    const scopes = ancestorScopeDirs(canonicalRoot, canonicalRead)
    if (scopes.length === 0) return []

    const matched: MatchedRule[] = []
    const seen = new Set<string>(input.alreadyLoaded ?? [])

    for (const scope of scopes) {
      const rules = yield* scanScopeDir(fs, scope)
      const rel = path.relative(scope, canonicalRead).replaceAll("\\", "/")
      for (const rule of rules) {
        if (rule.fullPath === canonicalRead) continue
        if (seen.has(rule.fullPath)) continue
        if (!rule.body.trim()) continue
        const applies =
          rule.kind.type === "global"
            ? scope !== canonicalRoot
            : rule.kind.type === "file_globbed"
              ? matchesAnyGlob(rel, rule.kind.globs)
              : false
        if (!applies) continue
        seen.add(rule.fullPath)
        matched.push({ fullPath: rule.fullPath, scopeDir: rule.scopeDir, body: rule.body })
      }
    }

    return matched
  })
}

export function formatRulesReminder(rules: readonly MatchedRule[]): string {
  const blocks = rules.map((rule) => `Instructions from: ${rule.fullPath}\n${rule.body}`).join("\n\n")
  return `<system-reminder>\n${blocks}\n</system-reminder>`
}
