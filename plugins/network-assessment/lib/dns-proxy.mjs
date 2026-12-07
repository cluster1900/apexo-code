import { readFile } from "node:fs/promises"
import net from "node:net"
import { runCommand } from "./exec.mjs"
import { isFakeIp, parseHostPort, redactProxyEnv, redactUrl } from "./redact.mjs"

const HOSTS_SAMPLE_LIMIT = 30

export function parseScutilDns(text) {
  const globalResolvers = []
  const scopedResolvers = []
  let scoped = false
  let current

  const flush = () => {
    if (!current) return
    if (scoped) scopedResolvers.push(current)
    else globalResolvers.push(current)
    current = undefined
  }

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.includes("(for scoped queries)")) {
      flush()
      scoped = true
      continue
    }
    const resolverMatch = line.match(/^resolver #(\d+)$/)
    if (resolverMatch) {
      flush()
      current = {
        id: Number(resolverMatch[1]),
        domain: undefined,
        searchDomains: [],
        nameservers: [],
        interface: undefined,
        options: undefined,
        flags: undefined,
        reach: undefined,
        order: undefined,
      }
      continue
    }
    if (!current || !line) continue
    const kv = line.match(/^([^:]+?)\s*:\s*(.+)$/)
    if (!kv) continue
    const key = kv[1].trim()
    const val = kv[2].trim()
    if (key === "domain") current.domain = val
    else if (key.startsWith("search domain[")) current.searchDomains.push(val)
    else if (key.startsWith("nameserver[")) current.nameservers.push(val)
    else if (key === "if_index") {
      const ifMatch = val.match(/\(([^)]+)\)/)
      current.interface = ifMatch ? ifMatch[1] : val
    } else if (key === "options") current.options = val
    else if (key === "flags") current.flags = val
    else if (key === "reach") current.reach = val
    else if (key === "order") current.order = Number(val)
  }
  flush()

  const activeGlobal = globalResolvers.filter((r) => r.options !== "mdns")
  const splitDnsDomains = activeGlobal
    .filter((r) => r.domain && r.nameservers.length > 0)
    .map((r) => ({ domain: r.domain, nameservers: r.nameservers, order: r.order }))
  const primaryNameservers = activeGlobal.find((r) => !r.domain && r.nameservers.length > 0)?.nameservers ?? []
  const searchDomains = Array.from(new Set(activeGlobal.flatMap((r) => r.searchDomains)))

  return {
    primaryNameservers,
    searchDomains,
    splitDnsDomains,
    globalResolvers: activeGlobal,
    scopedResolvers,
    mdnsResolverCount: globalResolvers.length - activeGlobal.length,
  }
}

export function parseResolvConf(text) {
  const nameservers = []
  const searchDomains = []
  const options = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim()
    if (!line) continue
    const parts = line.split(/\s+/)
    if (parts[0] === "nameserver" && parts[1]) nameservers.push(parts[1])
    if ((parts[0] === "search" || parts[0] === "domain") && parts.length > 1) searchDomains.push(...parts.slice(1))
    if (parts[0] === "options" && parts.length > 1) options.push(...parts.slice(1))
  }
  return {
    primaryNameservers: nameservers,
    searchDomains: Array.from(new Set(searchDomains)),
    splitDnsDomains: [],
    options,
  }
}

export function parseScutilProxy(text) {
  const dict = {}
  const exceptions = []
  let inExceptions = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith("ExceptionsList")) {
      inExceptions = true
      continue
    }
    if (inExceptions) {
      if (line === "}") {
        inExceptions = false
        continue
      }
      const item = line.match(/^\d+\s*:\s*(.+)$/)
      if (item) exceptions.push(item[1].trim())
      continue
    }
    const kv = line.match(/^([A-Za-z0-9_]+)\s*:\s*(.+)$/)
    if (kv) dict[kv[1]] = kv[2].trim()
  }

  const httpEnabled = dict.HTTPEnable === "1"
  const httpsEnabled = dict.HTTPSEnable === "1"
  const socksEnabled = dict.SOCKSEnable === "1"
  const pacEnabled = dict.ProxyAutoConfigEnable === "1"
  const wpadEnabled = dict.ProxyAutoDiscoveryEnable === "1"

  return {
    enabled: httpEnabled || httpsEnabled || socksEnabled || pacEnabled || wpadEnabled,
    http: httpEnabled && dict.HTTPProxy ? { host: dict.HTTPProxy, port: Number(dict.HTTPPort || 80) } : undefined,
    https: httpsEnabled && dict.HTTPSProxy ? { host: dict.HTTPSProxy, port: Number(dict.HTTPSPort || 443) } : undefined,
    socks: socksEnabled && dict.SOCKSProxy ? { host: dict.SOCKSProxy, port: Number(dict.SOCKSPort || 1080) } : undefined,
    pacUrl: pacEnabled && dict.ProxyAutoConfigURLString ? redactUrl(dict.ProxyAutoConfigURLString) : undefined,
    wpadEnabled,
    exceptions,
  }
}

export function parseEtcHosts(text) {
  const entries = []
  const defaults = new Set(["localhost", "localhost.localdomain", "broadcasthost", "ip6-localhost", "ip6-loopback"])
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim()
    if (!line) continue
    const parts = line.split(/\s+/)
    if (parts.length < 2) continue
    const ip = parts[0]
    const hosts = parts.slice(1).filter((h) => !defaults.has(h.toLowerCase()))
    if (!hosts.length) continue
    entries.push({ ip, hosts })
  }
  return {
    customEntryCount: entries.length,
    sample: entries.slice(0, HOSTS_SAMPLE_LIMIT),
  }
}

export function checkTcpReachable(host, port, timeoutMs = 1500) {
  const started = Date.now()
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port })
    let settled = false
    const done = (ok, error) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve({ host, port, reachable: ok, latencyMs: Date.now() - started, ...(error ? { error } : {}) })
    }
    socket.setTimeout(timeoutMs)
    socket.once("connect", () => done(true))
    socket.once("timeout", () => done(false, "timeout"))
    socket.once("error", (err) => done(false, err.code || err.message))
  })
}

export async function inspectDnsAndProxy(options = {}) {
  const platform = process.platform
  const env = options.env ?? process.env
  const timeoutMs = options.timeoutMs ?? 3000

  const [dnsRes, proxyRes, hostsRaw] = await Promise.all([
    platform === "darwin"
      ? runCommand("/usr/sbin/scutil", ["--dns"], { timeoutMs })
      : platform === "linux"
        ? readFile("/etc/resolv.conf", "utf8")
            .then((stdout) => ({ ok: true, stdout }))
            .catch(() => ({ ok: false, stdout: "" }))
        : Promise.resolve({ ok: false, stdout: "" }),
    platform === "darwin"
      ? runCommand("/usr/sbin/scutil", ["--proxy"], { timeoutMs })
      : Promise.resolve({ ok: false, stdout: "" }),
    readFile(platform === "win32" ? "C:\\Windows\\System32\\drivers\\etc\\hosts" : "/etc/hosts", "utf8").catch(
      () => "",
    ),
  ])

  const dns =
    platform === "darwin" && dnsRes.ok
      ? parseScutilDns(dnsRes.stdout)
      : platform === "linux" && dnsRes.ok
        ? parseResolvConf(dnsRes.stdout)
        : { primaryNameservers: [], searchDomains: [], splitDnsDomains: [] }

  const systemProxy =
    platform === "darwin" && proxyRes.ok
      ? parseScutilProxy(proxyRes.stdout)
      : { enabled: false, exceptions: [] }

  const envVars = redactProxyEnv(env)
  const hosts = parseEtcHosts(hostsRaw)

  const envProxyUrls = [
    env.HTTPS_PROXY,
    env.https_proxy,
    env.HTTP_PROXY,
    env.http_proxy,
    env.ALL_PROXY,
    env.all_proxy,
  ].filter(Boolean)
  const envProxyParsed = envProxyUrls.map((url) => parseHostPort(url)).filter(Boolean)

  const uniqueEndpoints = new Map()
  for (const endpoint of [systemProxy.http, systemProxy.https, systemProxy.socks, ...envProxyParsed]) {
    if (!endpoint?.host || !endpoint?.port) continue
    const key = `${endpoint.host}:${endpoint.port}`
    if (!uniqueEndpoints.has(key)) uniqueEndpoints.set(key, { host: endpoint.host, port: endpoint.port })
  }

  const proxyHealth = await Promise.all(
    Array.from(uniqueEndpoints.values()).map((ep) => checkTcpReachable(ep.host, ep.port, Math.min(timeoutMs, 1500))),
  )

  const hasLocalDnsForwarder = dns.primaryNameservers.some(
    (ns) => ns === "127.0.0.1" || ns === "::1" || ns === "127.0.0.53" || isFakeIp(ns),
  )
  const hasFakeIpDns = dns.primaryNameservers.some((ns) => isFakeIp(ns))
  const envProxyEnabled = envProxyParsed.length > 0
  const noProxyRaw = env.NO_PROXY ?? env.no_proxy ?? ""
  const noProxyEntries = noProxyRaw
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
  const tlsCustomCa = Boolean(
    env.NODE_EXTRA_CA_CERTS || env.SSL_CERT_FILE || env.REQUESTS_CA_BUNDLE || env.CURL_CA_BUNDLE,
  )
  const tlsVerifyDisabled = env.NODE_TLS_REJECT_UNAUTHORIZED === "0"

  return {
    dns: {
      ...dns,
      hasLocalDnsForwarder,
      hasFakeIpDns,
    },
    hosts,
    systemProxy,
    envProxy: {
      enabled: envProxyEnabled,
      variables: envVars,
      parsedEndpoints: envProxyParsed.map((ep) => ({
        protocol: ep.protocol,
        host: ep.host,
        port: ep.port,
        url: ep.redacted,
      })),
      noProxyEntries,
    },
    proxyHealth,
    tlsEnv: {
      customCaConfigured: tlsCustomCa,
      tlsVerifyDisabled,
    },
    consistency: {
      systemProxyWithoutEnvProxy: systemProxy.enabled && !envProxyEnabled,
      envProxyWithoutSystemProxy: envProxyEnabled && !systemProxy.enabled,
      unreachableProxies: proxyHealth.filter((p) => !p.reachable),
      missingLocalNoProxy:
        envProxyEnabled &&
        !noProxyEntries.some((entry) => entry === "localhost" || entry === "127.0.0.1" || entry === "*"),
    },
  }
}
