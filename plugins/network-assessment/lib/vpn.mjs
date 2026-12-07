import { runCommand } from "./exec.mjs"
import { classifyIp, isFakeIp, isIntranetTarget, isTunnelInterfaceName, redactCommandLine } from "./redact.mjs"

export const VPN_SIGNATURES = [
  { id: "securelink", name: "SecureLink (亿格云)", category: "enterprise-ztna", pattern: /\bSecureLink(?:_Client|_Core|_Agent|_DP)?\b/i },
  { id: "feilian", name: "Feilian / Corplink (飞连)", category: "enterprise-ztna", pattern: /\b(?:corplink|feilian)\b/i },
  { id: "sangfor-atrust", name: "Sangfor aTrust (深信服零信任)", category: "enterprise-ztna", pattern: /\baTrust(?:Agent|Tray|Daemon)?\b/i },
  { id: "sangfor-easyconnect", name: "Sangfor EasyConnect (深信服)", category: "enterprise-vpn", pattern: /\b(?:EasyConnect|EasyMonitor|ECAgt|SangforUD)\b/i },
  { id: "tencent-ioa", name: "Tencent iOA", category: "enterprise-ztna", pattern: /\b(?:iOA|ioa_daemon|ioa_proxy)\b/i },
  { id: "alilang", name: "AliLang (阿里郎)", category: "enterprise-ztna", pattern: /\balilang\b/i },
  { id: "anylink", name: "AnyLink / Seal VPN", category: "enterprise-vpn", pattern: /\b(?:anylink|sealvpn|openconnect)\b/i },
  { id: "cisco-anyconnect", name: "Cisco AnyConnect / Secure Client", category: "enterprise-vpn", pattern: /\b(?:vpnagentd|csc_vpnagent|cisco.*anyconnect)\b/i },
  { id: "globalprotect", name: "Palo Alto GlobalProtect", category: "enterprise-vpn", pattern: /\b(?:PanGPS|PanGPA|GlobalProtect)\b/i },
  { id: "forticlient", name: "FortiClient VPN", category: "enterprise-vpn", pattern: /\b(?:FortiClient|FortiTray|fctservplus|sslvpnd)\b/i },
  { id: "ivanti-pulse", name: "Ivanti / Pulse Secure", category: "enterprise-vpn", pattern: /\b(?:dsAccessService|PulseTray|pulsesvc)\b/i },
  { id: "zscaler", name: "Zscaler Client Connector", category: "enterprise-ztna", pattern: /\b(?:ZscalerTunnel|ZscalerService|ZSTunnel)\b/i },
  { id: "netskope", name: "Netskope Client", category: "enterprise-ztna", pattern: /\b(?:stAgentSvc|Netskope)\b/i },
  { id: "twingate", name: "Twingate", category: "enterprise-ztna", pattern: /\btwingate\b/i },
  { id: "tailscale", name: "Tailscale", category: "mesh-vpn", pattern: /\b(?:tailscaled|Tailscale)\b/i },
  { id: "wireguard", name: "WireGuard", category: "vpn", pattern: /\b(?:wireguard-go|WireGuardNetworkExtension|wg-quick)\b/i },
  { id: "openvpn", name: "OpenVPN", category: "vpn", pattern: /\b(?:openvpn|ovpnagent|Tunnelblick)\b/i },
  { id: "cloudflare-warp", name: "Cloudflare WARP", category: "vpn", pattern: /\b(?:warp-svc|Cloudflare\s*WARP|CloudflareWARP)\b/i },
  { id: "zerotier", name: "ZeroTier", category: "mesh-vpn", pattern: /\bzerotier-one\b/i },
  { id: "nebula", name: "Nebula Mesh", category: "mesh-vpn", pattern: /\bnebula\b/i },
  { id: "mullvad", name: "Mullvad VPN", category: "consumer-vpn", pattern: /\bmullvad-daemon\b/i },
  { id: "protonvpn", name: "Proton VPN", category: "consumer-vpn", pattern: /\bProtonVPN\b/i },
  { id: "clash-verge", name: "Clash Verge Rev", category: "proxy-tun", pattern: /clash-verge(?:-service|-rev)?/i },
  { id: "clash-mihomo", name: "Clash / Mihomo", category: "proxy-tun", pattern: /\b(?:mihomo|clash-meta|clashx|flclash|stash)\b/i },
  { id: "sing-box", name: "sing-box / SFM", category: "proxy-tun", pattern: /\b(?:sing-box|sfavt|SFM)\b/i },
  { id: "surge", name: "Surge", category: "proxy-tun", pattern: /\bSurge(?:Helper)?\b/ },
  { id: "v2ray-xray", name: "V2Ray / Xray", category: "proxy-tun", pattern: /\b(?:v2ray|xray|v2rayN|v2rayU|nekoray|hiddify)\b/i },
  { id: "shadowsocks", name: "Shadowsocks / Shadowrocket / Outline", category: "proxy-tun", pattern: /\b(?:ss-local|sslocal|shadowsocks|shadowrocket|OutlineClient)\b/i },
  { id: "proxifier", name: "Proxifier", category: "proxy-tun", pattern: /\bProxifier\b/i },
]

const SECURITY_AGENT_SIGNATURES = [
  { id: "kaspersky", name: "Kaspersky Endpoint Security", pattern: /\b(?:kavd|kav_agent|klnagent)\b/i },
  { id: "crowdstrike", name: "CrowdStrike Falcon", pattern: /\bfalcond\b/i },
  { id: "sentinelone", name: "SentinelOne", pattern: /\bsentinelone\b/i },
  { id: "jamf", name: "Jamf MDM", pattern: /\bJamfDaemon\b/i },
]

export function parseScutilNcList(text) {
  const services = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith("Available network")) continue
    const match = line.match(
      /^(\*)?\s*\(([^)]+)\)\s+([0-9A-Fa-f-]+)\s+(\S+)\s+(?:\(([^)]+)\)\s+)?"([^"]+)"(?:\s+\[([^\]]+)\])?/,
    )
    if (!match) continue
    const statusRaw = match[2].trim()
    services.push({
      enabled: match[1] === "*",
      status: statusRaw,
      connected: statusRaw.toLowerCase() === "connected",
      uuid: match[3],
      type: match[4],
      subtype: match[5] ?? undefined,
      name: match[6],
      tags: match[7] ?? undefined,
    })
  }
  return services
}

export function parseScutilNcStatus(text) {
  const lines = text.split(/\r?\n/)
  const state = lines[0]?.trim() || "Unknown"
  const details = {}
  for (const raw of lines.slice(1)) {
    const kv = raw.match(/^\s*([A-Za-z0-9_.-]+)\s*:\s*(.+)$/)
    if (!kv) continue
    const key = kv[1]
    const value = kv[2].trim()
    if (["ConnectTime", "Status", "ServerAddress", "RemoteAddress", "InterfaceName", "AssignedIP", "DomainName"].includes(key)) {
      details[key] = value
    }
  }
  return { state, details }
}

export function parseNmcliActiveVpns(text) {
  const services = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const [name, type, state, device] = line.split(":")
    if (!type || !/(vpn|wireguard|tun)/i.test(type)) continue
    services.push({
      enabled: true,
      status: state || "activated",
      connected: (state || "").toLowerCase() === "activated",
      type,
      name,
      device: device || undefined,
    })
  }
  return services
}

export function parseProcessList(text) {
  const processes = []
  for (const raw of text.split(/\r?\n/)) {
    const match = raw.trim().match(/^(\d+)\s+(.+)$/)
    if (!match) continue
    processes.push({ pid: Number(match[1]), command: match[2].trim() })
  }
  return processes
}

export function detectClientsFromProcesses(processes) {
  const matched = new Map()
  const sshTunnels = []
  const securityAgents = new Map()

  for (const proc of processes) {
    for (const sig of VPN_SIGNATURES) {
      if (!sig.pattern.test(proc.command)) continue
      const existing = matched.get(sig.id) ?? {
        id: sig.id,
        name: sig.name,
        category: sig.category,
        pids: [],
        processNames: [],
        helperOnly: true,
      }
      existing.pids.push(proc.pid)
      const exePath = proc.command.split(/\s+/)[0] ?? ""
      const exeName = exePath.split("/").at(-1) ?? exePath
      const matchToken = proc.command.match(sig.pattern)?.[0]
      const displayName = /^(?:sh|bash|zsh|dash|Electron|chrome_crashpad_handler)$/i.test(exeName)
        ? matchToken || exeName
        : exeName
      if (displayName && !existing.processNames.includes(displayName)) existing.processNames.push(displayName)
      if (!/(service|helper|updater|crashpad|renderer|gpu)/i.test(exeName) && !/^(?:sh|bash|zsh)$/i.test(exeName)) {
        existing.helperOnly = false
      }
      matched.set(sig.id, existing)
    }

    for (const sig of SECURITY_AGENT_SIGNATURES) {
      if (!sig.pattern.test(proc.command)) continue
      if (!securityAgents.has(sig.id)) {
        securityAgents.set(sig.id, { id: sig.id, name: sig.name, pids: [proc.pid] })
      } else {
        securityAgents.get(sig.id).pids.push(proc.pid)
      }
    }

    if (/(?:^|\/)ssh\b/.test(proc.command) && /\s-(?:[A-Za-z]*[DLRw])\b/.test(proc.command)) {
      const modes = []
      if (/\s-[A-Za-z]*D\b/.test(proc.command)) modes.push("dynamic-socks")
      if (/\s-[A-Za-z]*L\b/.test(proc.command)) modes.push("local-forward")
      if (/\s-[A-Za-z]*R\b/.test(proc.command)) modes.push("remote-forward")
      if (/\s-[A-Za-z]*w\b/.test(proc.command)) modes.push("tun-vpn")
      sshTunnels.push({
        pid: proc.pid,
        modes,
        command: redactCommandLine(proc.command).slice(0, 180),
      })
    }
  }

  return {
    clients: Array.from(matched.values()),
    sshTunnels,
    securityAgents: Array.from(securityAgents.values()),
  }
}

export function analyzeTunnelInterfaces(interfaces, routes) {
  const activeTunnels = []
  const idleSystemTunnels = []

  for (const iface of interfaces) {
    if (!isTunnelInterfaceName(iface.name)) continue
    const ifaceRoutes = routes.filter(
      (route) =>
        route.interface === iface.name &&
        !route.flags.includes("I") &&
        !route.gateway.startsWith("fe80:") &&
        !route.destination.startsWith("fe80:") &&
        !route.destination.startsWith("ff0") &&
        !route.destination.startsWith("224."),
    )
    const ipv4 = iface.addresses.filter((a) => a.family === "IPv4").map((a) => a.address)
    const ipv6NonLinkLocal = iface.addresses
      .filter((a) => a.family === "IPv6" && a.scope !== "link-local" && a.scope !== "loopback")
      .map((a) => a.address)
    const peerIps = (iface.peers ?? []).map((p) => p.peer)
    const localPeerIps = (iface.peers ?? []).map((p) => p.local)
    const effectiveIpv4 = Array.from(new Set([...ipv4, ...localPeerIps]))

    const hasRoutableTraffic = effectiveIpv4.length > 0 || ipv6NonLinkLocal.length > 0 || ifaceRoutes.length > 0
    if (!hasRoutableTraffic) {
      idleSystemTunnels.push({
        name: iface.name,
        mtu: iface.mtu,
        reason: "link-local-only (likely macOS/OS system tunnel, no routable IP or routes)",
      })
      continue
    }

    const hasDefaultRoute = ifaceRoutes.some(
      (r) => r.destination === "default" || r.destination === "0.0.0.0/0" || r.destination === "::/0",
    )
    const hasSplitFull =
      ifaceRoutes.some((r) => r.destination === "0.0.0.0/1") &&
      ifaceRoutes.some((r) => r.destination === "128.0.0.0/1")
    const hasFakeIp =
      effectiveIpv4.some((ip) => isFakeIp(ip)) ||
      peerIps.some((ip) => isFakeIp(ip)) ||
      ifaceRoutes.some((r) => isFakeIp(r.destination))
    const isTailscaleRange = effectiveIpv4.some((ip) => classifyIp(ip) === "cgnat-tailscale")

    const intranetRouteList = ifaceRoutes.filter((r) => isIntranetTarget(r.destination))
    const publicRouteList = ifaceRoutes.filter(
      (r) =>
        !isIntranetTarget(r.destination) &&
        !isFakeIp(r.destination) &&
        r.destination !== "default" &&
        r.destination !== "0.0.0.0/0" &&
        r.destination !== "::/0" &&
        r.destination !== "0.0.0.0/1" &&
        r.destination !== "128.0.0.0/1",
    )

    const tunnelMode = hasFakeIp
      ? hasDefaultRoute || hasSplitFull
        ? "fake-ip-full-tun"
        : "fake-ip-proxy-tun"
      : hasDefaultRoute || hasSplitFull
        ? "full-tunnel"
        : "split-tunnel"

    activeTunnels.push({
      interface: iface.name,
      mtu: iface.mtu,
      ipv4: effectiveIpv4,
      ipv6: ipv6NonLinkLocal,
      peers: iface.peers,
      mode: tunnelMode,
      isFullTunnel: hasDefaultRoute || hasSplitFull,
      isFakeIp: hasFakeIp,
      isTailscaleCgnat: isTailscaleRange,
      routeCount: ifaceRoutes.length,
      intranetRouteCount: intranetRouteList.length,
      publicRouteCount: publicRouteList.length,
      sampleIntranetRoutes: intranetRouteList.slice(0, 12).map((r) => r.destination),
      samplePublicRoutes: publicRouteList.slice(0, 12).map((r) => r.destination),
    })
  }

  return { activeTunnels, idleSystemTunnels }
}

async function probeTailscale(timeoutMs) {
  const res = await runCommand("tailscale", ["status", "--json"], { timeoutMs })
  if (!res.ok || !res.stdout.trim()) return undefined
  try {
    const data = JSON.parse(res.stdout)
    return {
      backendState: data.BackendState,
      tailnet: data.MagicDNSSuffix || data.CurrentTailnet?.Name,
      selfIps: data.Self?.TailscaleIPs ?? [],
      exitNodeActive: Boolean(data.ExitNodeStatus?.Online),
      exitNodeId: data.ExitNodeStatus?.ID,
      peerCount: data.Peer ? Object.keys(data.Peer).length : 0,
    }
  } catch {
    return undefined
  }
}

async function probeWarp(timeoutMs) {
  const res = await runCommand("warp-cli", ["status"], { timeoutMs })
  if (!res.ok || !res.stdout.trim()) return undefined
  const statusLine = res.stdout.split(/\r?\n/).find((line) => /status/i.test(line)) ?? res.stdout.trim()
  return { raw: statusLine.trim() }
}

async function probeWireGuard(timeoutMs) {
  const res = await runCommand("wg", ["show", "interfaces"], { timeoutMs })
  if (!res.ok) return undefined
  const ifaces = res.stdout.trim().split(/\s+/).filter(Boolean)
  return ifaces.length ? { interfaces: ifaces } : undefined
}

export async function inspectVpn(localData, options = {}) {
  const platform = process.platform
  const timeoutMs = options.timeoutMs ?? 4000

  const [osVpnResult, psResult] = await Promise.all([
    platform === "darwin"
      ? runCommand("/usr/sbin/scutil", ["--nc", "list"], { timeoutMs })
      : platform === "linux"
        ? runCommand("nmcli", ["-t", "-f", "NAME,TYPE,STATE,DEVICE", "con", "show", "--active"], { timeoutMs })
        : runCommand("rasdial", [], { timeoutMs }),
    platform === "win32"
      ? runCommand("tasklist", ["/FO", "CSV", "/NH"], { timeoutMs })
      : runCommand("/bin/ps", ["-eo", "pid=,args="], { timeoutMs }),
  ])

  const osVpnServices =
    platform === "darwin" && osVpnResult.ok
      ? parseScutilNcList(osVpnResult.stdout)
      : platform === "linux" && osVpnResult.ok
        ? parseNmcliActiveVpns(osVpnResult.stdout)
        : []

  // Query detailed status only for connected macOS scutil VPN services.
  if (platform === "darwin") {
    for (const service of osVpnServices) {
      if (!service.connected) continue
      const detail = await runCommand("/usr/sbin/scutil", ["--nc", "status", service.name], { timeoutMs })
      if (detail.ok) service.details = parseScutilNcStatus(detail.stdout)
    }
  }

  const processes = psResult.ok ? parseProcessList(psResult.stdout) : []
  const { clients, sshTunnels, securityAgents } = detectClientsFromProcesses(processes)
  const { activeTunnels, idleSystemTunnels } = analyzeTunnelInterfaces(
    localData.interfaces ?? [],
    localData.rawRoutes ?? [],
  )

  // Conditionally query vendor CLIs only when their daemon or interface hints are present.
  const hasTailscale =
    clients.some((c) => c.id === "tailscale") || activeTunnels.some((t) => t.isTailscaleCgnat)
  const hasWarp = clients.some((c) => c.id === "cloudflare-warp")
  const hasWg =
    clients.some((c) => c.id === "wireguard") || activeTunnels.some((t) => /^wg\d+/i.test(t.interface))

  const [tailscale, warp, wireguard] = await Promise.all([
    hasTailscale ? probeTailscale(timeoutMs) : Promise.resolve(undefined),
    hasWarp ? probeWarp(timeoutMs) : Promise.resolve(undefined),
    hasWg ? probeWireGuard(timeoutMs) : Promise.resolve(undefined),
  ])

  // Correlate detected clients with active tunnel state so Ops/Dev see clearly what is CONNECTED vs IDLE.
  const connectedOsServices = osVpnServices.filter((s) => s.connected)
  const inactiveOsServices = osVpnServices.filter((s) => !s.connected)

  const classifiedClients = clients.map((client) => {
    const matchedOsService = osVpnServices.find(
      (s) =>
        s.name.toLowerCase().includes(client.id) ||
        (s.subtype && s.subtype.toLowerCase().includes(client.id)) ||
        (client.id === "sing-box" && s.subtype?.includes("sfavt")),
    )
    const likelyActive =
      (matchedOsService?.connected ?? false) ||
      (!client.helperOnly &&
        (client.category === "enterprise-ztna" ||
          client.category === "enterprise-vpn" ||
          client.category === "vpn" ||
          client.category === "mesh-vpn") &&
        activeTunnels.length > 0) ||
      (client.category === "proxy-tun" && !client.helperOnly && activeTunnels.some((t) => t.isFakeIp)) ||
      (client.id === "tailscale" && tailscale?.backendState === "Running")

    const state = likelyActive
      ? "active"
      : client.helperOnly
        ? "background-helper-only"
        : "running-no-active-tunnel"

    return {
      ...client,
      state,
      matchedOsService: matchedOsService ? { name: matchedOsService.name, status: matchedOsService.status } : undefined,
    }
  })

  const vpnActive =
    activeTunnels.length > 0 ||
    connectedOsServices.length > 0 ||
    tailscale?.backendState === "Running" ||
    sshTunnels.length > 0

  const summaryMode = !vpnActive
    ? "none"
    : activeTunnels.some((t) => t.isFakeIp)
      ? activeTunnels.length > 1
        ? "multi-tunnel-with-fake-ip"
        : "fake-ip-tun"
      : activeTunnels.some((t) => t.isFullTunnel)
        ? "full-tunnel"
        : activeTunnels.length > 0
          ? "split-tunnel"
          : sshTunnels.length > 0
            ? "ssh-tunnel"
            : "os-vpn-connected"

  return {
    vpnActive,
    summaryMode,
    activeTunnels,
    idleSystemTunnelsCount: idleSystemTunnels.length,
    idleSystemTunnels,
    osVpnServices: {
      connected: connectedOsServices,
      inactive: inactiveOsServices,
    },
    detectedClients: classifiedClients,
    sshTunnels,
    securityAgents,
    vendorDetails: {
      ...(tailscale ? { tailscale } : {}),
      ...(warp ? { warp } : {}),
      ...(wireguard ? { wireguard } : {}),
    },
  }
}
