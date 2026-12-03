export * as StatusLineRender from "./status-line-render"

import type { StatusLine } from "./status-line"

export const SEGMENT_SEPARATOR = " │ "
export const DEFAULT_BUILTIN_ITEMS: readonly StatusLine.Item[] = ["cwd", "branch", "model", "context", "cost"]

const CONTEXT_WARN_PCT = 80
const MIN_DISPLAYED_COST_USD = 0.005
const MAX_COMMAND_CHARS = 512

export interface SgrSpan {
  readonly text: string
  readonly fg?: string
  readonly bold?: boolean
  readonly dim?: boolean
}

const ANSI_COLOR_MAP: Record<number, string> = {
  30: "#1e1e1e",
  31: "#e06c75",
  32: "#98c379",
  33: "#e5c07b",
  34: "#61afef",
  35: "#c678dd",
  36: "#56b6c2",
  37: "#abb2bf",
  90: "#636d83",
  91: "#ff7b86",
  92: "#a8d98b",
  93: "#f0d192",
  94: "#7cc2ff",
  95: "#d98ef0",
  96: "#70d0dc",
  97: "#ffffff",
}

function stripControls(text: string): string {
  let out = ""
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) continue
    out += ch
  }
  return out
}

function fitChars(text: string, maxChars: number): string {
  const clean = stripControls(text)
  const chars = Array.from(clean)
  if (chars.length <= maxChars) return clean
  if (maxChars <= 1) return "…"
  return `${chars.slice(0, maxChars - 1).join("")}…`
}

function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rem = seconds % 60
  if (minutes < 60) return rem > 0 ? `${minutes}m ${rem}s` : `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const remMin = minutes % 60
  return remMin > 0 ? `${hours}h ${remMin}m` : `${hours}h`
}

export function composeBuiltin(
  ctx: StatusLine.Context,
  items: readonly StatusLine.Item[] = DEFAULT_BUILTIN_ITEMS,
  nowMs = Date.now(),
): StatusLine.Segment[] {
  const segments: StatusLine.Segment[] = []
  for (const item of items) {
    if (item === "cwd") {
      const parts = ctx.cwd.split(/[\\/]/).filter(Boolean)
      const short = parts.at(-1)
      if (short) segments.push({ text: fitChars(short, 40), tone: "dim" })
      continue
    }
    if (item === "branch") {
      const branch = ctx.workspace.branch?.trim()
      if (branch) segments.push({ text: fitChars(branch, 32), tone: "dim" })
      continue
    }
    if (item === "model") {
      const label = ctx.model.display_name?.trim() || ctx.model.id?.trim()
      if (label) segments.push({ text: fitChars(label, 30), tone: "dim" })
      continue
    }
    if (item === "context") {
      const pct = ctx.context_window.used_percentage
      if (pct !== undefined) {
        const warnAt = ctx.context_window.auto_compact_threshold_percent ?? CONTEXT_WARN_PCT
        segments.push({ text: `${pct}% ctx`, tone: pct >= warnAt ? "warn" : "dim" })
      }
      continue
    }
    if (item === "cost") {
      const usd = ctx.cost.total_cost_usd
      if (usd !== undefined && usd >= MIN_DISPLAYED_COST_USD) {
        segments.push({ text: `$${usd.toFixed(2)}`, tone: "dim" })
      }
      continue
    }
    if (item === "turn_timer") {
      const started = ctx.turn?.started_at_ms
      if (started !== undefined) {
        const secs = Math.floor(Math.max(0, nowMs - started) / 1000)
        if (secs > 0) segments.push({ text: formatElapsed(secs), tone: "dim" })
      }
      continue
    }
    if (item === "session_name") {
      const name = ctx.session_name?.trim()
      if (name) segments.push({ text: fitChars(name, 40), tone: "dim" })
      continue
    }
    if (item === "permissions") {
      const count = ctx.apexo?.pending_permissions ?? 0
      if (count > 0) {
        segments.push({ text: `△ ${count} Permission${count > 1 ? "s" : ""}`, tone: "warn" })
      }
      continue
    }
    if (item === "lsp") {
      const count = ctx.apexo?.lsp_count
      if (count !== undefined) {
        segments.push({ text: `${count} LSP`, tone: count > 0 ? "ok" : "dim" })
      }
      continue
    }
    if (item === "mcp") {
      const count = ctx.apexo?.mcp_connected ?? 0
      if (count > 0 || ctx.apexo?.mcp_error) {
        segments.push({ text: `${count} MCP`, tone: ctx.apexo?.mcp_error ? "error" : "ok" })
      }
    }
  }
  return segments
}

/**
 * Sanitize untrusted stdout from a user status-line script:
 * - takes the first non-empty line
 * - strips OSC / DCS / APC / non-SGR CSI terminal escape sequences
 * - preserves safe SGR color sequences (`\x1b[...m`) while dropping all other control chars
 * - caps total visible characters to keep footers bounded
 */
export function sanitizeCommandOutput(raw: string): string {
  const firstLine =
    raw
      .replace(/\r\n/g, "\n")
      .split("\n")
      .map((line) => line.replace(/\r/g, ""))
      .find((line) => line.trim().length > 0) ?? ""
  if (!firstLine) return ""

  // Strip OSC (ESC ] ... BEL or ST), DCS/APC/PM/SOS (ESC P/^/_/X ... ST), and 2-char ESC sequences.
  const withoutOsc = firstLine
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, "")
    .replace(/\x1b[PX^_][\s\S]*?(?:\x1b\\|$)/g, "")

  let result = ""
  let visible = 0
  let index = 0
  while (index < withoutOsc.length && visible < MAX_COMMAND_CHARS) {
    const ch = withoutOsc[index]!
    if (ch === "\x1b" && withoutOsc[index + 1] === "[") {
      let end = index + 2
      while (end < withoutOsc.length && (withoutOsc.charCodeAt(end) < 0x40 || withoutOsc.charCodeAt(end) > 0x7e)) {
        end += 1
      }
      if (end < withoutOsc.length) {
        const finalByte = withoutOsc[end]!
        const params = withoutOsc.slice(index + 2, end)
        if (finalByte === "m" && /^[0-9;]*$/.test(params)) {
          result += `\x1b[${params}m`
        }
        index = end + 1
        continue
      }
      break
    }
    if (ch === "\x1b") {
      index += 2
      continue
    }
    const code = withoutOsc.codePointAt(index) ?? 0
    const step = code > 0xffff ? 2 : 1
    if (code >= 0x20 && code !== 0x7f && (code < 0x80 || code > 0x9f)) {
      result += withoutOsc.slice(index, index + step)
      visible += 1
    }
    index += step
  }
  return result.trimEnd()
}

export function stripSgr(text: string): string {
  return text.replace(/\x1b\[[0-9;]*m/g, "")
}

/** Parse sanitized SGR-styled status line output into safe structured spans for Web/Desktop or TUI rendering. */
export function parseSgrSpans(sanitized: string): SgrSpan[] {
  const spans: SgrSpan[] = []
  let fg: string | undefined
  let bold = false
  let dim = false
  let buffer = ""

  const flush = () => {
    if (!buffer) return
    spans.push({
      text: buffer,
      ...(fg ? { fg } : {}),
      ...(bold ? { bold } : {}),
      ...(dim ? { dim } : {}),
    })
    buffer = ""
  }

  let index = 0
  while (index < sanitized.length) {
    if (sanitized[index] === "\x1b" && sanitized[index + 1] === "[") {
      const end = sanitized.indexOf("m", index + 2)
      if (end !== -1 && /^[0-9;]*$/.test(sanitized.slice(index + 2, end))) {
        flush()
        const raw = sanitized.slice(index + 2, end)
        const codes = raw ? raw.split(";").map(Number) : [0]
        for (let i = 0; i < codes.length; i++) {
          const code = codes[i]!
          if (code === 0) {
            fg = undefined
            bold = false
            dim = false
          } else if (code === 1) {
            bold = true
          } else if (code === 2) {
            dim = true
          } else if (code === 22) {
            bold = false
            dim = false
          } else if (code === 39) {
            fg = undefined
          } else if (ANSI_COLOR_MAP[code]) {
            fg = ANSI_COLOR_MAP[code]
          } else if (code === 38 && codes[i + 1] === 2 && i + 4 < codes.length) {
            const r = Math.min(255, Math.max(0, codes[i + 2]!))
            const g = Math.min(255, Math.max(0, codes[i + 3]!))
            const b = Math.min(255, Math.max(0, codes[i + 4]!))
            fg = `rgb(${r}, ${g}, ${b})`
            i += 4
          }
        }
        index = end + 1
        continue
      }
    }
    buffer += sanitized[index]!
    index += 1
  }
  flush()
  return spans
}
