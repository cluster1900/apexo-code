import dns from "node:dns/promises"
import http from "node:http"
import https from "node:https"
import net from "node:net"
import tls from "node:tls"
import { runCommand } from "./exec.mjs"
import { classifyIp, isFakeIp, isTunnelInterfaceName, parseHostPort, redactUrl } from "./redact.mjs"

const DEFAULT_EXTRANET_TARGETS = [
  { label: "Apple Captive Check", url: "https://captive.apple.com/hotspot-detect.html", region: "global-baseline" },
  { label: "Baidu (CN Mainland)", url: "https://www.baidu.com", region: "china" },
  { label: "GitHub (Global Dev)", url: "https://github.com", region: "global" },
  { label: "OpenAI API (Global AI)", url: "https://api.openai.com", region: "global" },
]

const EGRESS_V4_ENDPOINTS = [
  { url: "https://ipinfo.io/json", parse: (body) => JSON.parse(body) },
  { url: "https://api4.ipify.org?format=json", parse: (body) => JSON.parse(body).ip },
  { url: "https://ifconfig.me/ip", parse: (body) => body.trim() },
]

const EGRESS_V6_ENDPOINTS = [{ url: "https://api6.ipify.org?format=json", parse: (body) => JSON.parse(body).ip }]

const SUSPECTED_INSPECTION_CA =
  /(zscaler|netskope|palo alto|fortinet|fortigate|sangfor|kaspersky|forcepoint|blue coat|symantec wss|charles|mitmproxy|proxyman|fiddler|portswigger|burp|corporate|internal ca|root proxy)/i

export function normalizeTarget(raw) {
  const trimmed = String(raw ?? "").trim()
  if (!trimmed) return undefined
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      return {
        raw: redactUrl(trimmed),
        kind: "http",
        protocol: parsed.protocol,
        host: parsed.hostname,
        port: parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80,
        path: `${parsed.pathname}${parsed.search}`,
      }
    } catch {
      return undefined
    }
  }
  const ipv6Bracket = trimmed.match(/^\[([^\]]+)\]:(\d+)$/)
  if (ipv6Bracket) {
    return { raw: trimmed, kind: "tcp", host: ipv6Bracket[1], port: Number(ipv6Bracket[2]) }
  }
  const hostPort = trimmed.match(/^([^:/\s]+):(\d+)$/)
  if (hostPort) {
    return { raw: trimmed, kind: "tcp", host: hostPort[1], port: Number(hostPort[2]) }
  }
  if (/^[^\s/]+$/.test(trimmed)) {
    return { raw: trimmed, kind: "http", protocol: "https:", host: trimmed, port: 443, path: "/" }
  }
  return undefined
}

export async function resolveHost(hostname) {
  if (net.isIP(hostname)) {
    return {
      ok: true,
      addresses: [{ address: hostname, family: net.isIP(hostname), scope: classifyIp(hostname) }],
      hasFakeIp: isFakeIp(hostname),
      latencyMs: 0,
    }
  }
  const started = Date.now()
  try {
    const results = await dns.lookup(hostname, { all: true })
    const addresses = results.map((entry) => ({
      address: entry.address,
      family: entry.family,
      scope: classifyIp(entry.address),
    }))
    return {
      ok: true,
      addresses,
      hasFakeIp: addresses.some((a) => isFakeIp(a.address)),
      latencyMs: Date.now() - started,
    }
  } catch (error) {
    return {
      ok: false,
      addresses: [],
      hasFakeIp: false,
      latencyMs: Date.now() - started,
      error: error?.code || error?.message || "DNS lookup failed",
    }
  }
}

export async function lookupOsRoute(ip, timeoutMs = 2000) {
  if (!ip || !net.isIP(ip)) return undefined
  if (process.platform === "darwin") {
    const flag = net.isIP(ip) === 6 ? ["-n", "get", "-inet6", ip] : ["-n", "get", ip]
    const res = await runCommand("/sbin/route", flag, { timeoutMs })
    if (!res.ok) return undefined
    const iface = res.stdout.match(/interface:\s*(\S+)/)?.[1]
    const gateway = res.stdout.match(/gateway:\s*(\S+)/)?.[1]
    return iface ? { interface: iface, gateway, viaTunnel: isTunnelInterfaceName(iface) } : undefined
  }
  if (process.platform === "linux") {
    const res = await runCommand("ip", ["route", "get", ip], { timeoutMs })
    if (!res.ok) return undefined
    const iface = res.stdout.match(/\bdev\s+(\S+)/)?.[1]
    const gateway = res.stdout.match(/\bvia\s+(\S+)/)?.[1]
    return iface ? { interface: iface, gateway, viaTunnel: isTunnelInterfaceName(iface) } : undefined
  }
  return undefined
}

function tcpConnect(host, port, timeoutMs) {
  const started = Date.now()
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port })
    let settled = false
    const finish = (ok, extra = {}) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve({ ok, latencyMs: Date.now() - started, ...extra })
    }
    socket.setTimeout(timeoutMs)
    socket.once("connect", () =>
      finish(true, { remoteAddress: socket.remoteAddress, remoteFamily: socket.remoteFamily }),
    )
    socket.once("timeout", () => finish(false, { error: "timeout" }))
    socket.once("error", (err) => finish(false, { error: err.code || err.message }))
  })
}

function directHttpRequest(target, timeoutMs, family) {
  const started = Date.now()
  const mod = target.protocol === "https:" ? https : http
  return new Promise((resolve) => {
    let certInfo
    let tlsProtocol
    let remoteAddress
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(deadline)
      resolve(result)
    }
    const req = mod.request(
      {
        hostname: target.host,
        port: target.port,
        path: target.path || "/",
        method: target.method || "GET",
        timeout: timeoutMs,
        family,
        headers: {
          "user-agent": "apexo-network-assessment/0.1",
          accept: "application/json,text/plain,*/*",
        },
      },
      (res) => {
        const chunks = []
        let size = 0
        const complete = () =>
          finish({
            ok: true,
            statusCode: res.statusCode,
            latencyMs: Date.now() - started,
            remoteAddress,
            tlsProtocol,
            tls: certInfo,
            body: Buffer.concat(chunks).toString("utf8"),
          })
        res.on("data", (chunk) => {
          chunks.push(chunk)
          size += chunk.length
          if (size >= 8192) {
            res.destroy()
            complete()
          }
        })
        res.on("end", complete)
        res.on("close", complete)
      },
    )
    const deadline = setTimeout(() => {
      req.destroy(new Error("timeout"))
    }, timeoutMs)
    req.on("socket", (socket) => {
      socket.once("connect", () => {
        remoteAddress = socket.remoteAddress
      })
      socket.once("secureConnect", () => {
        remoteAddress = socket.remoteAddress
        tlsProtocol = typeof socket.getProtocol === "function" ? socket.getProtocol() : undefined
        const cert = typeof socket.getPeerCertificate === "function" ? socket.getPeerCertificate() : undefined
        if (cert && Object.keys(cert).length > 0) {
          const issuerOrg = cert.issuer?.O
          const issuerCn = cert.issuer?.CN
          const issuerLabel = [issuerOrg, issuerCn].filter(Boolean).join(" / ")
          certInfo = {
            subjectCN: cert.subject?.CN,
            issuerO: issuerOrg,
            issuerCN: issuerCn,
            validTo: cert.valid_to,
            authorized: socket.authorized,
            suspectedSslInspection: SUSPECTED_INSPECTION_CA.test(issuerLabel),
          }
        }
      })
    })
    req.on("timeout", () => {
      req.destroy(new Error("timeout"))
    })
    req.on("error", (err) => {
      finish({
        ok: false,
        latencyMs: Date.now() - started,
        remoteAddress,
        error: err.code || err.message,
      })
    })
    req.end()
  })
}

function httpViaHttpProxy(target, proxyEndpoint, timeoutMs) {
  const started = Date.now()
  const proxyMod = proxyEndpoint.protocol === "https" ? https : http
  return new Promise((resolve) => {
    let settled = false
    let activeReq
    let activeSocket
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(deadline)
      resolve(result)
    }
    const connectHeaders = proxyEndpoint.proxyAuthorization
      ? { "proxy-authorization": proxyEndpoint.proxyAuthorization }
      : {}
    const connectReq = proxyMod.request({
      host: proxyEndpoint.host,
      port: proxyEndpoint.port,
      method: "CONNECT",
      path: `${target.host}:${target.port}`,
      headers: connectHeaders,
      timeout: timeoutMs,
    })
    const deadline = setTimeout(() => {
      connectReq.destroy(new Error("timeout"))
      activeReq?.destroy(new Error("timeout"))
      activeSocket?.destroy()
      finish({ ok: false, latencyMs: Date.now() - started, error: "timeout" })
    }, timeoutMs)
    connectReq.once("connect", (res, socket) => {
      activeSocket = socket
      if (res.statusCode !== 200) {
        socket.destroy()
        finish({ ok: false, latencyMs: Date.now() - started, error: `proxy CONNECT ${res.statusCode}` })
        return
      }
      const tlsSocket =
        target.protocol === "https:"
          ? tls.connect({ socket, servername: target.host })
          : socket
      activeSocket = tlsSocket
      const req = (target.protocol === "https:" ? https : http).request(
        {
          hostname: target.host,
          port: target.port,
          path: target.path || "/",
          method: "GET",
          createConnection: () => tlsSocket,
          timeout: timeoutMs,
          headers: {
            "user-agent": "apexo-network-assessment/0.1",
            accept: "application/json,text/plain,*/*",
            connection: "close",
          },
        },
        (httpRes) => {
          const chunks = []
          let size = 0
          const complete = () =>
            finish({
              ok: true,
              statusCode: httpRes.statusCode,
              latencyMs: Date.now() - started,
              body: Buffer.concat(chunks).toString("utf8"),
            })
          httpRes.on("data", (chunk) => {
            chunks.push(chunk)
            size += chunk.length
            if (size >= 8192) {
              httpRes.destroy()
              complete()
            }
          })
          httpRes.on("end", complete)
          httpRes.on("close", complete)
        },
      )
      activeReq = req
      req.on("timeout", () => req.destroy(new Error("timeout")))
      req.on("error", (err) => finish({ ok: false, latencyMs: Date.now() - started, error: err.code || err.message }))
      req.end()
    })
    connectReq.once("timeout", () => connectReq.destroy(new Error("timeout")))
    connectReq.once("error", (err) =>
      finish({ ok: false, latencyMs: Date.now() - started, error: err.code || err.message }),
    )
    connectReq.end()
  })
}

async function detectEgress(endpoints, options = {}) {
  const { timeoutMs = 3500, family, proxyEndpoint } = options
  for (const endpoint of endpoints) {
    const target = normalizeTarget(endpoint.url)
    if (!target) continue
    const res = proxyEndpoint
      ? await httpViaHttpProxy(target, proxyEndpoint, timeoutMs)
      : await directHttpRequest(target, timeoutMs, family)
    if (!res.ok || (res.statusCode && res.statusCode >= 400)) continue
    try {
      const parsed = endpoint.parse(res.body)
      if (typeof parsed === "string" && net.isIP(parsed)) {
        return { ok: true, ip: parsed, latencyMs: res.latencyMs, source: target.host }
      }
      if (parsed && typeof parsed === "object" && parsed.ip && net.isIP(parsed.ip)) {
        return {
          ok: true,
          ip: parsed.ip,
          org: parsed.org,
          city: parsed.city,
          region: parsed.region,
          country: parsed.country,
          latencyMs: res.latencyMs,
          source: target.host,
        }
      }
    } catch {
      continue
    }
  }
  return { ok: false, error: "Unable to determine public egress IP within timeout" }
}

export async function probeTarget(rawTarget, options = {}) {
  const timeoutMs = options.timeoutMs ?? 3500
  const target = typeof rawTarget === "string" ? normalizeTarget(rawTarget) : normalizeTarget(rawTarget.url)
  if (!target) return { raw: String(rawTarget), ok: false, error: "Invalid target syntax" }
  const label = typeof rawTarget === "object" && rawTarget.label ? rawTarget.label : target.raw
  const region = typeof rawTarget === "object" ? rawTarget.region : undefined

  const dnsResult = await resolveHost(target.host)
  const firstIp = dnsResult.addresses[0]?.address
  const osRoute = firstIp ? await lookupOsRoute(firstIp, Math.min(timeoutMs, 1500)) : undefined

  if (target.kind === "tcp") {
    const tcp = dnsResult.ok ? await tcpConnect(target.host, target.port, timeoutMs) : { ok: false, error: dnsResult.error }
    return {
      label,
      target: target.raw,
      kind: "tcp",
      region,
      ok: tcp.ok,
      dns: dnsResult,
      route: osRoute,
      latencyMs: tcp.latencyMs,
      remoteAddress: tcp.remoteAddress,
      ...(tcp.error ? { error: tcp.error } : {}),
    }
  }

  const httpRes = await directHttpRequest({ ...target, method: "HEAD" }, timeoutMs)
  return {
    label,
    target: target.raw,
    kind: "http",
    region,
    ok: httpRes.ok,
    statusCode: httpRes.statusCode,
    dns: dnsResult,
    route: osRoute,
    latencyMs: httpRes.latencyMs,
    remoteAddress: httpRes.remoteAddress,
    tlsProtocol: httpRes.tlsProtocol,
    tls: httpRes.tls,
    ...(httpRes.error ? { error: httpRes.error } : {}),
  }
}

export async function probeConnectivity(options = {}) {
  const includeExternal = options.includeExternal !== false
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? 3500, 1000), 10_000)
  const gatewayIp = options.gatewayIp
  const customTargets = Array.isArray(options.targets) ? options.targets.slice(0, 12) : []

  // Pick one active HTTP/HTTPS proxy endpoint (if any) for dual-path egress comparison.
  const proxyCandidate =
    options.proxyEndpoint ??
    parseHostPort(
      process.env.HTTPS_PROXY ||
        process.env.https_proxy ||
        process.env.HTTP_PROXY ||
        process.env.http_proxy ||
        "",
    )
  const httpProxy =
    proxyCandidate && (proxyCandidate.protocol === "http" || proxyCandidate.protocol === "https")
      ? proxyCandidate
      : undefined

  const pingArgs =
    process.platform === "win32"
      ? ["-n", "1", "-w", "1500", gatewayIp]
      : process.platform === "darwin"
        ? ["-c", "1", "-W", "1500", gatewayIp]
        : ["-c", "1", "-W", "2", gatewayIp]
  const gatewayProbe = gatewayIp
    ? await runCommand(
        process.platform === "win32" ? "ping" : process.platform === "darwin" ? "/sbin/ping" : "ping",
        pingArgs,
        { timeoutMs: 2500 },
      ).then((finalRes) => {
        const rttMatch = finalRes.stdout.match(/time[=<]\s*([\d.]+)\s*ms/i)
        return {
          gatewayIp,
          reachable: finalRes.ok,
          latencyMs: rttMatch ? Number(rttMatch[1]) : undefined,
        }
      })
    : undefined

  const customResults = await Promise.all(customTargets.map((t) => probeTarget(t, { timeoutMs })))

  if (!includeExternal) {
    return {
      gateway: gatewayProbe,
      externalSkipped: true,
      customTargets: customResults,
    }
  }

  const [extranetProbes, egressDirectV4, egressDirectV6, egressProxyV4] = await Promise.all([
    Promise.all(DEFAULT_EXTRANET_TARGETS.map((t) => probeTarget(t, { timeoutMs }))),
    detectEgress(EGRESS_V4_ENDPOINTS, { timeoutMs, family: 4 }),
    detectEgress(EGRESS_V6_ENDPOINTS, { timeoutMs: Math.min(timeoutMs, 2500), family: 6 }),
    httpProxy ? detectEgress(EGRESS_V4_ENDPOINTS, { timeoutMs, proxyEndpoint: httpProxy }) : Promise.resolve(undefined),
  ])

  const sslInspectionDetected = [...extranetProbes, ...customResults].some((p) => p.tls?.suspectedSslInspection)
  const fakeIpResolutionDetected = [...extranetProbes, ...customResults].some((p) => p.dns?.hasFakeIp)

  return {
    gateway: gatewayProbe,
    egress: {
      directIpv4: egressDirectV4,
      directIpv6: egressDirectV6,
      ...(egressProxyV4
        ? {
            proxyIpv4: egressProxyV4,
            proxyEndpoint: `${httpProxy.host}:${httpProxy.port}`,
            proxyChangesEgress:
              egressDirectV4.ok && egressProxyV4.ok ? egressDirectV4.ip !== egressProxyV4.ip : undefined,
          }
        : {}),
    },
    extranetProbes,
    customTargets: customResults,
    signals: {
      ipv4InternetReachable: extranetProbes.some((p) => p.ok) || egressDirectV4.ok,
      ipv6InternetReachable: egressDirectV6.ok,
      chinaMainlandReachable: extranetProbes.find((p) => p.region === "china")?.ok ?? false,
      globalInternetReachable: extranetProbes.filter((p) => p.region === "global").some((p) => p.ok),
      sslInspectionDetected,
      fakeIpResolutionDetected,
    },
  }
}
