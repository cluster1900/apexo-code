import os from "node:os"
import { runCommand } from "./exec.mjs"
import { classifyIp, isFakeIp, isIntranetTarget, isTunnelInterfaceName, normalizeBsdCidr } from "./redact.mjs"

const ROUTE_SAMPLE_LIMIT = 40
const NEIGHBOR_LIMIT = 30
const LISTENER_LIMIT = 40

export function parseMacHardwarePorts(text) {
  const map = new Map()
  let currentPort
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const portMatch = line.match(/^Hardware Port:\s*(.+)$/)
    if (portMatch) {
      currentPort = portMatch[1].trim()
      continue
    }
    const devMatch = line.match(/^Device:\s*(\S+)$/)
    if (devMatch && currentPort) {
      map.set(devMatch[1].trim(), currentPort)
      currentPort = undefined
    }
  }
  return map
}

export function parseIfconfigMetadata(text) {
  const info = new Map()
  let current
  for (const raw of text.split(/\r?\n/)) {
    const header = raw.match(/^([A-Za-z0-9_.:-]+):\s+flags=\d+<([^>]*)>(?:\s+mtu\s+(\d+))?/)
    if (header) {
      current = {
        name: header[1],
        flags: header[2].split(",").filter(Boolean),
        mtu: header[3] ? Number(header[3]) : undefined,
        status: undefined,
        peers: [],
      }
      info.set(current.name, current)
      continue
    }
    if (!current) continue
    const statusMatch = raw.match(/^\s+status:\s*(.+)$/)
    if (statusMatch) {
      current.status = statusMatch[1].trim()
      continue
    }
    const peerMatch = raw.match(/^\s+inet\s+(\d+\.\d+\.\d+\.\d+)\s+-->\s+(\d+\.\d+\.\d+\.\d+)/)
    if (peerMatch) {
      current.peers.push({ local: peerMatch[1], peer: peerMatch[2] })
    }
  }
  return info
}

export function parseMacRoutes(text, family = "ipv4") {
  const routes = []
  let inTable = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith("Destination")) {
      inTable = true
      continue
    }
    if (line.startsWith("Internet:") || line.startsWith("Internet6:") || line.startsWith("Routing tables")) {
      inTable = false
      continue
    }
    if (!inTable) continue
    const cols = line.split(/\s+/)
    if (cols.length < 4) continue
    const destination = family === "ipv4" ? normalizeBsdCidr(cols[0]) : cols[0]
    const gateway = cols[1]
    const flags = cols[2]
    const iface = cols[3]
    if (!destination || !iface) continue
    routes.push({ family, destination, gateway, flags, interface: iface })
  }
  return routes
}

export function parseLinuxRoutes(text, family = "ipv4") {
  const routes = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const cols = line.split(/\s+/)
    const destination = cols[0]
    const viaIdx = cols.indexOf("via")
    const devIdx = cols.indexOf("dev")
    const metricIdx = cols.indexOf("metric")
    const srcIdx = cols.indexOf("src")
    const iface = devIdx !== -1 ? cols[devIdx + 1] : undefined
    if (!destination || !iface) continue
    routes.push({
      family,
      destination,
      gateway: viaIdx !== -1 ? cols[viaIdx + 1] : "link",
      interface: iface,
      metric: metricIdx !== -1 ? Number(cols[metricIdx + 1]) : undefined,
      src: srcIdx !== -1 ? cols[srcIdx + 1] : undefined,
      flags: "",
    })
  }
  return routes
}

export function parseWindowsRoutes(text) {
  const routes = []
  let inV4 = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith("Network Destination")) {
      inV4 = true
      continue
    }
    if (inV4 && (line.startsWith("===") || line.startsWith("Persistent Routes"))) {
      inV4 = false
      continue
    }
    if (!inV4 || !line) continue
    const cols = line.split(/\s+/)
    if (cols.length < 5 || !/^\d+\.\d+\.\d+\.\d+$/.test(cols[0])) continue
    const destination = cols[0] === "0.0.0.0" && cols[1] === "0.0.0.0" ? "default" : `${cols[0]}/${cols[1]}`
    routes.push({
      family: "ipv4",
      destination,
      gateway: cols[2],
      interface: cols[3],
      metric: Number(cols[4]),
      flags: "",
    })
  }
  return routes
}

export function parseArpTable(text) {
  const entries = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    // macOS / BSD: ? (192.168.100.1) at 6a:d7:42:4e:2d:32 on en0 ifscope [ethernet]
    const bsd = line.match(/^(\S+)\s+\(([^)]+)\)\s+at\s+(\S+)\s+on\s+(\S+)/)
    if (bsd) {
      const mac = bsd[3]
      if (mac === "(incomplete)") continue
      entries.push({
        hostname: bsd[1] === "?" ? undefined : bsd[1],
        ip: bsd[2],
        mac,
        interface: bsd[4],
        kind: classifyIp(bsd[2]),
      })
      continue
    }
    // Linux `ip neigh`: 192.168.1.1 dev eth0 lladdr aa:bb:cc:dd:ee:ff REACHABLE
    const linux = line.match(/^(\S+)\s+dev\s+(\S+)\s+lladdr\s+(\S+)\s+(\S+)/)
    if (linux) {
      entries.push({
        ip: linux[1],
        interface: linux[2],
        mac: linux[3],
        state: linux[4],
        kind: classifyIp(linux[1]),
      })
    }
  }
  return entries
}

export function parseListeningPorts(text, platform = process.platform) {
  const listeners = []
  const seen = new Set()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (platform === "darwin") {
      if (line.startsWith("COMMAND")) continue
      const match = line.match(/^(\S+)\s+(\d+)\s+\S+\s+\S+\s+(IPv[46])\s+\S+\s+\S+\s+(TCP|UDP)\s+(\S+)(?:\s+\(LISTEN\))?$/)
      if (!match) continue
      const addr = match[5]
      const lastColon = addr.lastIndexOf(":")
      if (lastColon === -1) continue
      const host = addr.slice(0, lastColon)
      const port = Number(addr.slice(lastColon + 1))
      if (!Number.isInteger(port)) continue
      const key = `${match[4]}:${host}:${port}:${match[1]}`
      if (seen.has(key)) continue
      seen.add(key)
      listeners.push({
        process: match[1],
        pid: Number(match[2]),
        protocol: match[4].toLowerCase(),
        family: match[3],
        address: host,
        port,
        exposure: host === "127.0.0.1" || host === "[::1]" ? "loopback" : "all-or-lan",
      })
      continue
    }
    if (platform === "linux") {
      // ss -tulnp
      if (line.startsWith("Netid") || line.startsWith("State")) continue
      const cols = line.split(/\s+/)
      if (cols.length < 5) continue
      const proto = cols[0].toLowerCase().startsWith("udp") ? "udp" : "tcp"
      const local = cols[4]
      const lastColon = local.lastIndexOf(":")
      if (lastColon === -1) continue
      const host = local.slice(0, lastColon)
      const port = Number(local.slice(lastColon + 1))
      if (!Number.isInteger(port)) continue
      const procMatch = line.match(/users:\(\("([^"]+)",pid=(\d+)/)
      const procName = procMatch ? procMatch[1] : "unknown"
      const key = `${proto}:${host}:${port}:${procName}`
      if (seen.has(key)) continue
      seen.add(key)
      listeners.push({
        process: procName,
        pid: procMatch ? Number(procMatch[2]) : undefined,
        protocol: proto,
        address: host,
        port,
        exposure:
          host === "127.0.0.1" || host === "127.0.0.53" || host === "[::1]" || host.startsWith("127.")
            ? "loopback"
            : "all-or-lan",
      })
    }
  }
  return listeners.sort((a, b) => a.port - b.port)
}

export function classifyInterfaceRole(name, hardwarePort, addresses) {
  if (name === "lo" || name === "lo0" || (addresses.length > 0 && addresses.every((a) => a.internal))) return "loopback"
  if (isTunnelInterfaceName(name)) return "tunnel"
  if (/^(docker\d*|br-[a-z0-9]+|veth[a-z0-9]+|virbr\d+|vmnet\d+|vmenet\d+|bridge\d+|podman\d+|cni\d+|flannel\.\d+|cali[a-z0-9]+|lxcbr\d+|anpi\d+|awdl\d+|llw\d+|ap\d+)$/i.test(name)) {
    return "virtual-or-container"
  }
  if (hardwarePort && /wi-fi|airport|wireless/i.test(hardwarePort)) return "wifi"
  if (hardwarePort && /ethernet|lan|thunderbolt|usb/i.test(hardwarePort)) return "wired"
  if (/^(wlan|wlp|wlo)/i.test(name)) return "wifi"
  if (/^(eth|enp|eno|ens|en\d+)/i.test(name)) return "physical"
  return "other"
}

export function summarizeRoutes(routes) {
  const defaultIpv4 = routes.filter(
    (route) =>
      route.family === "ipv4" &&
      (route.destination === "default" || route.destination === "0.0.0.0/0") &&
      !route.flags.includes("I"),
  )
  const defaultIpv6 = routes.filter(
    (route) =>
      route.family === "ipv6" &&
      (route.destination === "default" || route.destination === "::/0") &&
      !route.flags.includes("I"),
  )
  const splitDefaultV4 = routes.filter(
    (route) =>
      route.family === "ipv4" &&
      (route.destination === "0.0.0.0/1" || route.destination === "128.0.0.0/1"),
  )
  const intranetRoutes = routes.filter(
    (route) =>
      route.family === "ipv4" &&
      isIntranetTarget(route.destination) &&
      !route.flags.includes("W") &&
      !route.flags.includes("H") &&
      route.gateway !== "link",
  )
  const fakeIpRoutes = routes.filter((route) => isFakeIp(route.destination))
  const tunnelRoutes = routes.filter(
    (route) =>
      isTunnelInterfaceName(route.interface) &&
      !route.flags.includes("I") &&
      !route.gateway.startsWith("fe80:") &&
      !route.destination.startsWith("fe80:") &&
      !route.destination.startsWith("ff0") &&
      !route.destination.startsWith("224."),
  )
  const byInterface = {}
  for (const route of routes) {
    if (route.destination.startsWith("fe80:") || route.destination.startsWith("ff0")) continue
    byInterface[route.interface] = (byInterface[route.interface] ?? 0) + 1
  }
  return {
    totalRoutes: routes.length,
    defaultIpv4,
    defaultIpv6,
    splitDefaultV4,
    fakeIpRoutes,
    tunnelRouteCount: tunnelRoutes.length,
    tunnelRoutesSample: tunnelRoutes.slice(0, ROUTE_SAMPLE_LIMIT),
    intranetRoutesCount: intranetRoutes.length,
    intranetRoutesSample: intranetRoutes.slice(0, ROUTE_SAMPLE_LIMIT),
    countsByInterface: byInterface,
  }
}

export async function inspectLocal(options = {}) {
  const platform = process.platform
  const includePorts = options.includePorts !== false
  const timeoutMs = options.timeoutMs ?? 4000

  const [hwResult, ifconfigResult, routeV4Result, routeV6Result, arpResult, listenResult, routeGetResult] =
    await Promise.all([
      platform === "darwin"
        ? runCommand("/usr/sbin/networksetup", ["-listallhardwareports"], { timeoutMs })
        : Promise.resolve({ ok: false, stdout: "" }),
      platform === "darwin"
        ? runCommand("/sbin/ifconfig", ["-a"], { timeoutMs })
        : Promise.resolve({ ok: false, stdout: "" }),
      platform === "darwin"
        ? runCommand("/usr/sbin/netstat", ["-rn", "-f", "inet"], { timeoutMs })
        : platform === "linux"
          ? runCommand("ip", ["-4", "route", "show"], { timeoutMs })
          : runCommand("route", ["print", "-4"], { timeoutMs }),
      platform === "darwin"
        ? runCommand("/usr/sbin/netstat", ["-rn", "-f", "inet6"], { timeoutMs })
        : platform === "linux"
          ? runCommand("ip", ["-6", "route", "show"], { timeoutMs })
          : Promise.resolve({ ok: false, stdout: "" }),
      platform === "darwin"
        ? runCommand("/usr/sbin/arp", ["-an"], { timeoutMs })
        : platform === "linux"
          ? runCommand("ip", ["neigh", "show"], { timeoutMs })
          : runCommand("arp", ["-a"], { timeoutMs }),
      !includePorts
        ? Promise.resolve({ ok: false, stdout: "" })
        : platform === "darwin"
          ? runCommand("/usr/sbin/lsof", ["-nP", "-iTCP", "-sTCP:LISTEN"], { timeoutMs })
          : platform === "linux"
            ? runCommand("ss", ["-tulnp"], { timeoutMs })
            : Promise.resolve({ ok: false, stdout: "" }),
      platform === "darwin"
        ? runCommand("/sbin/route", ["-n", "get", "default"], { timeoutMs })
        : Promise.resolve({ ok: false, stdout: "" }),
    ])

  const hwPorts = hwResult.ok ? parseMacHardwarePorts(hwResult.stdout) : new Map()
  const ifMeta = ifconfigResult.ok ? parseIfconfigMetadata(ifconfigResult.stdout) : new Map()
  const rawIfaces = os.networkInterfaces()

  const interfaces = []
  for (const [name, addrs] of Object.entries(rawIfaces)) {
    const entries = (addrs ?? []).map((entry) => ({
      address: entry.address,
      netmask: entry.netmask,
      cidr: entry.cidr,
      family: entry.family,
      mac: entry.mac,
      internal: entry.internal,
      scope: classifyIp(entry.address),
    }))
    const meta = ifMeta.get(name)
    const hardwarePort = hwPorts.get(name)
    const role = classifyInterfaceRole(name, hardwarePort, entries)
    const hasRoutableIpv4 = entries.some((a) => a.family === "IPv4" && !a.internal && a.scope !== "link-local")
    const hasRoutableIpv6 = entries.some(
      (a) => a.family === "IPv6" && !a.internal && a.scope !== "link-local" && a.scope !== "loopback",
    )
    interfaces.push({
      name,
      role,
      hardwarePort,
      status: meta?.status,
      mtu: meta?.mtu,
      flags: meta?.flags,
      peers: meta?.peers?.length ? meta.peers : undefined,
      hasRoutableIpv4,
      hasRoutableIpv6,
      addresses: entries,
    })
  }

  // Include active point-to-point interfaces reported by ifconfig that os.networkInterfaces() may skip or mark link-local.
  for (const [name, meta] of ifMeta.entries()) {
    if (interfaces.some((item) => item.name === name)) continue
    if (!isTunnelInterfaceName(name) && meta.status !== "active") continue
    interfaces.push({
      name,
      role: classifyInterfaceRole(name, hwPorts.get(name), []),
      hardwarePort: hwPorts.get(name),
      status: meta.status,
      mtu: meta.mtu,
      flags: meta.flags,
      peers: meta.peers.length ? meta.peers : undefined,
      hasRoutableIpv4: meta.peers.length > 0,
      hasRoutableIpv6: false,
      addresses: [],
    })
  }

  const routesV4 =
    platform === "darwin"
      ? parseMacRoutes(routeV4Result.stdout, "ipv4")
      : platform === "linux"
        ? parseLinuxRoutes(routeV4Result.stdout, "ipv4")
        : parseWindowsRoutes(routeV4Result.stdout)
  const routesV6 =
    platform === "darwin"
      ? parseMacRoutes(routeV6Result.stdout, "ipv6")
      : platform === "linux"
        ? parseLinuxRoutes(routeV6Result.stdout, "ipv6")
        : []
  const routes = [...routesV4, ...routesV6]
  const routeSummary = summarizeRoutes(routes)

  let primaryDefault
  if (routeGetResult.ok) {
    const gw = routeGetResult.stdout.match(/gateway:\s*(\S+)/)?.[1]
    const iface = routeGetResult.stdout.match(/interface:\s*(\S+)/)?.[1]
    if (gw || iface) primaryDefault = { gateway: gw, interface: iface }
  }
  if (!primaryDefault && routeSummary.defaultIpv4[0]) {
    primaryDefault = {
      gateway: routeSummary.defaultIpv4[0].gateway,
      interface: routeSummary.defaultIpv4[0].interface,
    }
  }

  const arpAll = arpResult.ok ? parseArpTable(arpResult.stdout) : []
  const listenersAll = listenResult.ok ? parseListeningPorts(listenResult.stdout, platform) : []
  const proxyPortCandidates = listenersAll.filter((item) =>
    [1080, 1081, 1086, 1087, 3128, 6152, 6153, 7890, 7891, 7897, 8080, 8118, 8888, 9050, 9090, 10808, 10809, 20170, 20171].includes(
      item.port,
    ),
  )

  return {
    host: {
      hostname: os.hostname(),
      platform,
      release: os.release(),
      arch: process.arch,
    },
    primaryDefault,
    interfaces: interfaces.sort((a, b) => Number(b.hasRoutableIpv4) - Number(a.hasRoutableIpv4) || a.name.localeCompare(b.name)),
    routes: routeSummary,
    rawRoutes: routes,
    arp: {
      total: arpAll.length,
      gatewayEntry: primaryDefault?.gateway ? arpAll.find((e) => e.ip === primaryDefault.gateway) : undefined,
      sample: arpAll.slice(0, NEIGHBOR_LIMIT),
    },
    listeners: includePorts
      ? {
          total: listenersAll.length,
          proxyPortCandidates,
          exposedCount: listenersAll.filter((item) => item.exposure !== "loopback").length,
          sample: listenersAll.slice(0, LISTENER_LIMIT),
        }
      : { skipped: true },
  }
}
