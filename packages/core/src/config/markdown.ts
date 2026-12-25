export * as ConfigMarkdown from "./markdown"

import { Predicate, Schema } from "effect"
import { parseDocument, stringify } from "yaml"

export function parse(input: string): { data: Record<string, unknown>; content: string } {
  const text = input.replace(/^\uFEFF/, "")
  const opening = /^---(?!-)([^\r\n]*)(?:\r?\n|$)/.exec(text)
  if (!opening) return { data: {}, content: text }

  const language = opening[1].trim().toLowerCase()
  const rest = text.slice(opening[0].length)
  const closing = /^---[ \t]*(?:\r?\n|$)/m.exec(rest)
  const header = rest.slice(0, closing?.index)
  const content = closing ? rest.slice(closing.index + closing[0].length) : ""
  const data = parseHeader(header, language)
  if (!Predicate.isObject(data)) throw new Error("Expected a front matter mapping")
  return { data, content }
}

function parseHeader(header: string, language: string): unknown {
  if (language === "json") return Schema.decodeUnknownSync(Schema.UnknownFromJsonString)(header)
  if (language && language !== "yaml" && language !== "yml") throw new Error("Unsupported front matter format")
  const doc = parseDocument(header, { merge: true })
  const parsed = doc.errors.length ? parseDocument(sanitizeHeader(header), { merge: true }) : doc
  if (parsed.errors.length) throw parsed.errors[0]
  return parsed.toJS() ?? {}
}

export function format(content: string, data: Record<string, unknown>) {
  return `---\n${stringify(data)}---\n${content}${content.endsWith("\n") ? "" : "\n"}`
}

export function parseOption(content: string) {
  try {
    return parse(content)
  } catch {
    return undefined
  }
}

export function sanitize(content: string) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!match) return content
  return content.replace(match[1], () => sanitizeHeader(match[1]))
}

// Other coding agents accept unquoted colons in frontmatter values. Retry
// those values as YAML block scalars so existing config files keep working.
function sanitizeHeader(header: string) {
  const result = header.split(/\r?\n/).flatMap((line) => {
    if (line.trim().startsWith("#") || line.trim() === "" || /^\s+/.test(line)) return [line]
    const entry = line.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*(.*)$/)
    if (!entry) return [line]
    const value = entry[2].trim()
    if (value === "" || value === ">" || value === "|" || value.startsWith('"') || value.startsWith("'")) return [line]
    if (!value.includes(":")) return [line]
    return [`${entry[1]}: |-`, `  ${value}`]
  })
  return result.join("\n")
}
