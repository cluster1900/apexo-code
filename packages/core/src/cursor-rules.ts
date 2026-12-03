export * as CursorRules from "./cursor-rules"

import { Effect } from "effect"
import { minimatch } from "minimatch"
import path from "node:path"
import { ConfigMarkdown } from "./config/markdown"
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

/** Falls back to `fallbackDir` when `workspaceRoot` is empty or the filesystem root (non-git projects). */
export function resolveWorkspaceRoot(workspaceRoot: string | undefined, fallbackDir: string): string {
  if (!workspaceRoot || workspaceRoot === path.parse(workspaceRoot).root) return fallbackDir
  return workspaceRoot
}

function isInside(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate)
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

function isRuleFile(filepath: string): boolean {
  const ext = path.extname(filepath).toLowerCase()
  return ext === ".mdc" || ext === ".md"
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
      const part = raw.slice(start, index).trim().replace(/^["']|["']$/g, "").trim()
      if (part) result.push(part)
      start = index + 1
    }
  }
  const tail = raw.slice(start).trim().replace(/^["']|["']$/g, "").trim()
  if (tail) result.push(tail)
  return result
}

// Cursor .mdc frontmatter frequently leaves globs starting with `*` unquoted, which YAML treats as aliases.
function quoteUnquotedGlobs(content: string): string {
  return content.replace(/^(---\r?\n[\s\S]*?\r?\n---)/, (frontmatter) =>
    frontmatter
      .replace(/^([ \t]*globs[ \t]*:[ \t]*)([^"'\[{\s#][^\r\n]*)$/gm, (_, prefix, value) => {
        return `${prefix}${JSON.stringify(value.trim())}`
      })
      .replace(/^([ \t]*-[ \t]+)(\*[^\r\n]*)$/gm, (_, prefix, value) => {
        return `${prefix}${JSON.stringify(value.trim())}`
      }),
  )
}

function normalizeGlobs(value: unknown): string[] {
  if (typeof value === "string") return splitGlobList(value)
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => (typeof entry === "string" ? splitGlobList(entry) : []))
}

export function parseRule(scopeDir: string, fullPath: string, content: string): ParsedRule {
  const parsed = ConfigMarkdown.parseOption(quoteUnquotedGlobs(content))
  if (!parsed) {
    return { fullPath, scopeDir, body: content.trimStart(), kind: { type: "manual" } }
  }
  const body = parsed.content.trimStart()
  const data = parsed.data as Record<string, unknown>
  const alwaysApply =
    data.alwaysApply === true || (typeof data.alwaysApply === "string" && data.alwaysApply.toLowerCase() === "true")
  if (alwaysApply) return { fullPath, scopeDir, body, kind: { type: "global" } }
  const globs = normalizeGlobs(data.globs)
  if (globs.length > 0) return { fullPath, scopeDir, body, kind: { type: "file_globbed", globs } }
  const description = typeof data.description === "string" ? data.description.trim() : ""
  if (description) return { fullPath, scopeDir, body, kind: { type: "agent_fetched", description } }
  return { fullPath, scopeDir, body, kind: { type: "manual" } }
}

export function matchesGlob(relativePath: string, pattern: string): boolean {
  const normalizedPath = relativePath.replaceAll("\\", "/").replace(/^\.\//, "")
  const clean = pattern.trim().replaceAll("\\", "/").replace(/^\.\//, "").replace(/^\/+/, "")
  if (!clean) return false
  return minimatch(normalizedPath, clean, {
    dot: true,
    matchBase: !clean.includes("/"),
    nocase: process.platform === "win32",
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
