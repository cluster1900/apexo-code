import { desktopRendererOrigin, legacyDesktopRendererOrigin } from "@apexo/core/desktop-origin"
import { Context } from "effect"

export type CorsOptions = {
  readonly cors?: ReadonlyArray<string>
  readonly hostname?: string
}

export const CorsConfig = Context.Reference<CorsOptions | undefined>("@apexo/ServerCorsConfig", {
  defaultValue: () => undefined,
})

export function isAllowedCorsOrigin(input: string | undefined, opts?: CorsOptions) {
  if (!input) return true
  if (input.startsWith("http://localhost:")) return true
  if (input.startsWith("http://127.0.0.1:")) return true
  if (input === desktopRendererOrigin || input === legacyDesktopRendererOrigin) return true
  if (input === "tauri://localhost" || input === "http://tauri.localhost" || input === "https://tauri.localhost")
    return true
  return opts?.cors?.includes(input) ?? false
}

export function isAllowedRequestOrigin(input: string | undefined, host: string | undefined, opts?: CorsOptions) {
  if (!input) return true
  if (host && sameHost(input, host)) return true
  return isAllowedCorsOrigin(input, opts)
}

export function isLoopbackHostname(hostname: string | undefined): boolean {
  if (!hostname) return true
  const normalized = hostname.trim().toLowerCase()
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized.startsWith("127.") ||
    normalized === "::1" ||
    normalized === "[::1]"
  )
}

export function isAllowedLoopbackHostHeader(hostHeader: string): boolean {
  const trimmed = hostHeader.trim().toLowerCase()
  if (!trimmed) return true
  const host = trimmed.startsWith("[")
    ? trimmed.slice(0, trimmed.indexOf("]") + 1)
    : (trimmed.split(":")[0] ?? "")
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "[::1]" ||
    host === "::" ||
    host === "[::]" ||
    host === "apexo.internal" ||
    host === "apexo.local"
  )
}

function sameHost(origin: string, host: string) {
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}
