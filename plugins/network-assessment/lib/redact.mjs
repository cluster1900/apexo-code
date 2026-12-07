const SECRET_QUERY_KEY =
  /(token|key|secret|password|passwd|pwd|auth|sig|signature|credential|cookie|session|jwt|assertion|bearer|code|sas)/i
const JWT_VALUE = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/
const FLAG_WITH_SECRET = /(--?(?:password|passwd|pwd|token|secret|auth|key|psk|cookie|proxy-user|user)\s*=?\s*)(\S+)/gi
const BEARER_PATTERN = /(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi

export function redactUrl(value) {
  if (typeof value !== "string") return value
  const trimmed = value.trim()
  if (!trimmed) return trimmed
  try {
    const parsed = new URL(trimmed)
    let changed = false
    if (parsed.username) {
      parsed.username = "***"
      changed = true
    }
    if (parsed.password) {
      parsed.password = "***"
      changed = true
    }
    for (const [key, paramValue] of Array.from(parsed.searchParams.entries())) {
      if (!SECRET_QUERY_KEY.test(key) && !JWT_VALUE.test(paramValue)) continue
      parsed.searchParams.set(key, "***")
      changed = true
    }
    return changed ? parsed.toString() : trimmed
  } catch {
    return trimmed.replace(/([a-z][a-z0-9+.-]*:\/\/)([^/@\s]+)@/gi, "$1***@")
  }
}

export function redactCommandLine(value) {
  if (typeof value !== "string") return ""
  return value
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^/@\s]+)@/gi, "$1***@")
    .replace(FLAG_WITH_SECRET, "$1***")
    .replace(BEARER_PATTERN, "$1***")
}

export function redactProxyEnv(env = process.env) {
  const keys = [
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "no_proxy",
    "FTP_PROXY",
    "ftp_proxy",
    "NODE_EXTRA_CA_CERTS",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "REQUESTS_CA_BUNDLE",
    "CURL_CA_BUNDLE",
    "NODE_TLS_REJECT_UNAUTHORIZED",
  ]
  const out = {}
  for (const key of keys) {
    const raw = env[key]
    if (raw === undefined || raw === "") continue
    const lower = key.toLowerCase()
    out[key] = lower.includes("proxy") && !lower.includes("no_proxy") ? redactUrl(raw) : raw
  }
  return out
}

export function normalizeBsdCidr(destination) {
  if (typeof destination !== "string") return ""
  const value = destination.trim()
  if (!value) return ""
  if (value === "default" || value === "0.0.0.0/0" || value === "::/0") return value
  const slash = value.indexOf("/")
  const base = slash === -1 ? value : value.slice(0, slash)
  const prefix = slash === -1 ? undefined : value.slice(slash + 1)
  if (!/^\d+(?:\.\d+){0,3}$/.test(base)) return value
  const parts = base.split(".")
  while (parts.length < 4) parts.push("0")
  const ip = parts.join(".")
  return prefix === undefined ? ip : `${ip}/${prefix}`
}

export function ipv4ToInt(ip) {
  if (typeof ip !== "string") return undefined
  const parts = ip.split(".")
  if (parts.length !== 4) return undefined
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return undefined
    const num = Number(part)
    if (num < 0 || num > 255) return undefined
    value = (value << 8) | num
  }
  return value >>> 0
}

export function ipv4InCidr(ip, cidr) {
  const [net, bitsRaw] = cidr.split("/")
  const bits = Number(bitsRaw)
  const ipInt = ipv4ToInt(ip)
  const netInt = ipv4ToInt(net)
  if (ipInt === undefined || netInt === undefined || !Number.isInteger(bits) || bits < 0 || bits > 32) return false
  if (bits === 0) return true
  const mask = (0xffffffff << (32 - bits)) >>> 0
  return (ipInt & mask) === (netInt & mask)
}

export function classifyIp(ip) {
  if (typeof ip !== "string" || !ip) return "unknown"
  const clean = ip.split("%")[0].split("/")[0].trim().toLowerCase()
  if (!clean) return "unknown"
  if (clean.includes(":")) {
    if (clean === "::1") return "loopback"
    if (clean.startsWith("fe80:")) return "link-local"
    if (clean.startsWith("fc") || clean.startsWith("fd")) return "ula-private"
    if (clean.startsWith("ff")) return "multicast"
    if (clean === "::") return "unspecified"
    return "public-ipv6"
  }
  if (ipv4InCidr(clean, "127.0.0.0/8")) return "loopback"
  if (ipv4InCidr(clean, "169.254.0.0/16")) return "link-local"
  if (ipv4InCidr(clean, "198.18.0.0/15")) return "fake-ip-benchmark"
  if (ipv4InCidr(clean, "100.64.0.0/10")) return "cgnat-tailscale"
  if (
    ipv4InCidr(clean, "10.0.0.0/8") ||
    ipv4InCidr(clean, "172.16.0.0/12") ||
    ipv4InCidr(clean, "192.168.0.0/16")
  ) {
    return "private-rfc1918"
  }
  if (ipv4InCidr(clean, "224.0.0.0/4")) return "multicast"
  if (ipv4InCidr(clean, "0.0.0.0/8")) return "unspecified"
  if (ipv4ToInt(clean) === undefined) return "unknown"
  return "public-ipv4"
}

export function isIntranetTarget(destination) {
  const normalized = normalizeBsdCidr(destination)
  if (!normalized || normalized === "default" || normalized === "0.0.0.0/0" || normalized === "::/0") return false
  const kind = classifyIp(normalized)
  return kind === "private-rfc1918" || kind === "cgnat-tailscale" || kind === "ula-private"
}

export function isFakeIp(value) {
  return classifyIp(normalizeBsdCidr(value)) === "fake-ip-benchmark"
}

export function isTunnelInterfaceName(name) {
  if (typeof name !== "string") return false
  return /^(utun\d+|tun\d+|tap\d+|ppp\d+|ipsec\d+|wg\d+|tailscale\d*|zt[a-z0-9]+|gpd\d+|cscotun\d+|feth\d+|nordlynx|proton\d+|cloudflarewarp|warp\d*)$/i.test(
    name.trim(),
  )
}

export function parseHostPort(proxyUrl) {
  if (typeof proxyUrl !== "string" || !proxyUrl.trim()) return undefined
  const trimmed = proxyUrl.trim()
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
  try {
    const parsed = new URL(withScheme)
    const defaultPort =
      parsed.protocol === "https:" ? 443 : parsed.protocol.startsWith("socks") ? 1080 : 80
    const port = parsed.port ? Number(parsed.port) : defaultPort
    if (!parsed.hostname || !Number.isInteger(port) || port < 1 || port > 65535) return undefined
    const result = {
      protocol: parsed.protocol.replace(/:$/, ""),
      host: parsed.hostname,
      port,
      redacted: redactUrl(withScheme),
    }
    // Keep Basic proxy auth non-enumerable so JSON serialization never leaks credentials.
    if (parsed.username || parsed.password) {
      const token = Buffer.from(
        `${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`,
      ).toString("base64")
      Object.defineProperty(result, "proxyAuthorization", {
        value: `Basic ${token}`,
        enumerable: false,
      })
    }
    return result
  } catch {
    return undefined
  }
}
