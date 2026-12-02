export * as StatusLineService from "./status-line"

import { mkdir, rename, writeFile } from "node:fs/promises"
import path from "node:path"
import { parse } from "jsonc-parser"
import { Schema } from "effect"
import { StatusLine } from "@apexo/schema/status-line"
import { StatusLineRender } from "@apexo/schema/status-line-render"

const COMMAND_TIMEOUT_MS = 3_000
const COMMAND_MAX_STDOUT_BYTES = 16 * 1024
export const PROJECT_COMMAND_WARNING =
  "Project-level status_line command was ignored; only user-level configuration may run status line commands."

const inflight = new Map<string, Promise<{ readonly text: string; readonly warning?: string }>>()
const decodeConfig = Schema.decodeUnknownOption(StatusLine.Config)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function normalizeRawConfig(raw: unknown): { readonly config: StatusLine.Config; readonly warning?: string } {
  if (!isRecord(raw)) return { config: {} }
  const normalized: Record<string, unknown> = {}
  if (raw.type === "builtin" || raw.type === "command") normalized.type = raw.type
  if (typeof raw.command === "string" && raw.command.trim()) normalized.command = raw.command.trim()
  if (Array.isArray(raw.items)) {
    const validItems = raw.items.filter((item): item is StatusLine.Item => Schema.is(StatusLine.Item)(item))
    normalized.items = validItems
  }
  if (typeof raw.padding === "number" && Number.isInteger(raw.padding) && raw.padding >= 0 && raw.padding <= 8) {
    normalized.padding = raw.padding
  }
  const refresh = raw.refreshInterval ?? raw.refresh_interval
  if (typeof refresh === "number" && Number.isInteger(refresh) && refresh >= 0 && refresh <= 3600) {
    normalized.refreshInterval = refresh
  }
  const decoded = decodeConfig(normalized)
  if (decoded._tag === "None") return { config: {}, warning: "Invalid status_line configuration ignored." }
  return { config: decoded.value }
}

export function enforceConfigScope(
  config: StatusLine.Config,
  scope: "user" | "project",
): { readonly config: StatusLine.Config; readonly warning?: string } {
  if (scope === "user") return { config }
  if (config.type === "command" || config.command !== undefined) {
    const { command: _cmd, type: _type, ...rest } = config
    return {
      config: rest.items?.length ? { ...rest, type: "builtin" } : rest,
      warning: PROJECT_COMMAND_WARNING,
    }
  }
  return { config }
}

function userTuiConfigPaths(globalConfigDir: string): readonly [string, string] {
  return [path.join(globalConfigDir, "tui.json"), path.join(globalConfigDir, "tui.jsonc")]
}

export async function loadUserConfig(globalConfigDir: string): Promise<StatusLine.ConfigResponse> {
  for (const filepath of userTuiConfigPaths(globalConfigDir)) {
    const file = Bun.file(filepath)
    if (!(await file.exists())) continue
    const text = await file.text().catch(() => "")
    if (!text.trim()) continue
    const parsed = parse(text)
    if (!isRecord(parsed)) continue
    const container = isRecord(parsed.tui) ? parsed.tui : parsed
    const raw = container.status_line ?? parsed.status_line
    if (raw === undefined) continue
    const normalized = normalizeRawConfig(raw)
    return {
      config: normalized.config,
      source: Object.keys(normalized.config).length > 0 ? "user" : "default",
      ...(normalized.warning ? { warning: normalized.warning } : {}),
    }
  }
  return { config: {}, source: "default" }
}

async function fileHasStatusLine(filepath: string) {
  const file = Bun.file(filepath)
  if (!(await file.exists())) return false
  const text = await file.text().catch(() => "")
  if (!text.trim()) return false
  const parsed = parse(text)
  if (!isRecord(parsed)) return false
  const container = isRecord(parsed.tui) ? parsed.tui : parsed
  return container.status_line !== undefined || parsed.status_line !== undefined
}

export async function saveUserConfig(
  globalConfigDir: string,
  nextConfig: StatusLine.Config,
): Promise<StatusLine.ConfigResponse> {
  const paths = userTuiConfigPaths(globalConfigDir)
  const target = paths[0]
  const jsoncPath = paths[1]
  const existing = await (async () => {
    const file = Bun.file(target)
    if (await file.exists()) {
      const text = await file.text().catch(() => "")
      const parsed = parse(text)
      if (isRecord(parsed)) return { ...parsed }
    }
    return {} as Record<string, unknown>
  })()

  const cleaned: Record<string, unknown> = {}
  if (nextConfig.type !== undefined) cleaned.type = nextConfig.type
  if (nextConfig.items !== undefined) cleaned.items = [...nextConfig.items]
  if (nextConfig.command !== undefined && nextConfig.command.trim()) cleaned.command = nextConfig.command.trim()
  if (nextConfig.padding !== undefined) cleaned.padding = nextConfig.padding
  if (nextConfig.refreshInterval !== undefined) cleaned.refresh_interval = nextConfig.refreshInterval

  if (isRecord(existing.tui) && "status_line" in existing.tui) {
    const tuiCopy = { ...existing.tui }
    delete tuiCopy.status_line
    existing.tui = tuiCopy
  }
  const resetting = Object.keys(cleaned).length === 0 || nextConfig.type === undefined
  const shadowsJsonc = resetting && (await fileHasStatusLine(jsoncPath))
  if (!resetting) existing.status_line = cleaned
  if (shadowsJsonc) existing.status_line = {}
  if (resetting && !shadowsJsonc) delete existing.status_line

  await mkdir(globalConfigDir, { recursive: true })
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, `${JSON.stringify(existing, null, 2)}\n`, "utf8")
  await rename(temp, target)

  const normalized = normalizeRawConfig(existing.status_line)
  return {
    config: normalized.config,
    source: Object.keys(normalized.config).length > 0 ? "user" : "default",
    ...(normalized.warning ? { warning: normalized.warning } : {}),
  }
}

async function readBoundedStream(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<string> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value) continue
      const remaining = maxBytes - total
      chunks.push(value.byteLength > remaining ? value.subarray(0, remaining) : value)
      total += Math.min(value.byteLength, remaining)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks))
}

export async function runCommand(
  command: string,
  context: StatusLine.Context,
): Promise<{ readonly text: string; readonly warning?: string }> {
  const key = `${context.session_id ?? "global"}:${command}`
  const existing = inflight.get(key)
  if (existing) return existing

  const work = (async () => {
    const shell =
      process.platform === "win32"
        ? [process.env.COMSPEC || "cmd.exe", "/c", command]
        : [process.env.SHELL || "/bin/sh", "-c", command]
    const payload = JSON.stringify({
      ...context,
      schema_version: StatusLine.SCHEMA_VERSION,
    })
    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const proc = Bun.spawn(shell, {
        cwd: context.cwd || process.cwd(),
        stdin: new Response(payload),
        stdout: "pipe",
        stderr: "ignore",
        env: process.env,
      })
      timer = setTimeout(() => {
        timedOut = true
        proc.kill()
      }, COMMAND_TIMEOUT_MS)
      const [stdout, exitCode] = await Promise.all([
        readBoundedStream(proc.stdout, COMMAND_MAX_STDOUT_BYTES),
        proc.exited,
      ])
      if (timedOut) {
        return { text: "", warning: `status_line command timed out after ${COMMAND_TIMEOUT_MS}ms` }
      }
      if (exitCode !== 0) {
        return { text: "", warning: `status_line command exited with code ${exitCode}` }
      }
      return { text: StatusLineRender.sanitizeCommandOutput(stdout) }
    } catch (error) {
      return { text: "", warning: error instanceof Error ? error.message : String(error) }
    } finally {
      if (timer) clearTimeout(timer)
    }
  })().finally(() => {
    inflight.delete(key)
  })

  inflight.set(key, work)
  return work
}

export async function render(
  globalConfigDir: string,
  request: StatusLine.RenderRequest,
): Promise<StatusLine.Rendered> {
  const loaded = await loadUserConfig(globalConfigDir)
  const config = loaded.config
  const padding = config.padding ?? 0

  // Preview override for builtin items (never accepts arbitrary command from HTTP payload).
  if (request.items !== undefined) {
    return {
      mode: "builtin",
      segments: StatusLineRender.composeBuiltin(request.context, request.items),
      padding,
      ...(config.refreshInterval !== undefined ? { refreshInterval: config.refreshInterval } : {}),
    }
  }

  if (config.type === "command" && config.command) {
    const result = await runCommand(config.command, request.context)
    return {
      mode: "command",
      segments: [],
      text: result.text,
      padding,
      ...(config.refreshInterval !== undefined ? { refreshInterval: config.refreshInterval } : {}),
      ...(result.warning ? { warning: result.warning } : loaded.warning ? { warning: loaded.warning } : {}),
    }
  }

  if (config.type === "builtin") {
    const items = config.items?.length ? config.items : StatusLineRender.DEFAULT_BUILTIN_ITEMS
    return {
      mode: "builtin",
      segments: StatusLineRender.composeBuiltin(request.context, items),
      padding,
      ...(config.refreshInterval !== undefined ? { refreshInterval: config.refreshInterval } : {}),
      ...(loaded.warning ? { warning: loaded.warning } : {}),
    }
  }

  return {
    mode: "default",
    segments: [],
    padding,
    ...(loaded.warning ? { warning: loaded.warning } : {}),
  }
}
