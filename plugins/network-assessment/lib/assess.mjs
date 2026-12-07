import { inspectDnsAndProxy } from "./dns-proxy.mjs"
import { inspectLocal } from "./local.mjs"
import { probeConnectivity } from "./probe.mjs"
import { inspectVpn } from "./vpn.mjs"

export function buildFindings({ local, vpn, dnsProxy, connectivity }) {
  const findings = []

  if (!local.primaryDefault?.gateway) {
    findings.push({
      severity: "error",
      category: "routing",
      title: "No active IPv4 default gateway detected",
      evidence: `defaultIpv4 routes: ${local.routes.defaultIpv4.length}`,
      recommendation: "Check physical/Wi-Fi link status, DHCP lease, or VPN full-tunnel gateway assignment.",
    })
  }

  if (connectivity?.gateway && !connectivity.gateway.reachable) {
    findings.push({
      severity: "warn",
      category: "intranet",
      title: `Default gateway ${connectivity.gateway.gatewayIp} did not reply to ICMP ping`,
      evidence: "ICMP echo timed out or blocked (note: some corporate gateways disable ICMP).",
      recommendation: "Verify LAN connectivity via ARP table and TCP probes to internal hosts.",
    })
  }

  if (vpn.activeTunnels.length > 1) {
    findings.push({
      severity: "warn",
      category: "vpn",
      title: `Multiple active tunnel interfaces detected (${vpn.activeTunnels.map((t) => t.interface).join(", ")})`,
      evidence: vpn.activeTunnels.map((t) => `${t.interface}:${t.mode}(${t.routeCount} routes)`).join("; "),
      recommendation: "Verify there is no routing or DNS conflict between overlapping VPN/TUN clients.",
    })
  }

  if (vpn.activeTunnels.some((t) => t.isFakeIp) && vpn.detectedClients.some((c) => c.category === "enterprise-ztna" || c.category === "enterprise-vpn")) {
    findings.push({
      severity: "warn",
      category: "vpn",
      title: "Fake-IP proxy TUN active alongside enterprise VPN/ZTNA client",
      evidence: "198.18.0.0/15 Fake-IP routing combined with corporate VPN processes may hijack internal domain resolution.",
      recommendation: "Add corporate internal domains to the proxy Fake-IP filter/direct rules or disable TUN mode when using enterprise VPN.",
    })
  }

  if (vpn.osVpnServices.inactive.some((s) => s.status.toLowerCase() === "invalid")) {
    const names = vpn.osVpnServices.inactive.filter((s) => s.status.toLowerCase() === "invalid").map((s) => s.name)
    findings.push({
      severity: "info",
      category: "vpn",
      title: `Stale/Invalid OS VPN configuration(s) present: ${names.join(", ")}`,
      evidence: "macOS NetworkExtension profile is marked Invalid (likely uninstalled or disabled proxy/VPN app).",
      recommendation: "Clean up obsolete VPN profiles in System Settings > VPN if no longer used.",
    })
  }

  if (dnsProxy.consistency.unreachableProxies.length > 0) {
    findings.push({
      severity: "error",
      category: "proxy",
      title: "Configured proxy endpoint is unreachable",
      evidence: dnsProxy.consistency.unreachableProxies.map((p) => `${p.host}:${p.port} (${p.error})`).join(", "),
      recommendation: "Start the local proxy client or clear stale HTTP_PROXY/HTTPS_PROXY and OS system proxy settings.",
    })
  }

  if (dnsProxy.consistency.systemProxyWithoutEnvProxy) {
    findings.push({
      severity: "warn",
      category: "proxy",
      title: "OS system proxy is enabled, but shell HTTP_PROXY/HTTPS_PROXY env vars are unset",
      evidence: "GUI browsers use the system proxy, while CLI tools (git, curl, bun, npm, docker, Python) may bypass it.",
      recommendation: "Export HTTP_PROXY/HTTPS_PROXY/NO_PROXY in your shell when CLI tools need the same proxy path, or use TUN mode.",
    })
  }

  if (dnsProxy.consistency.envProxyWithoutSystemProxy) {
    findings.push({
      severity: "info",
      category: "proxy",
      title: "Shell proxy env vars are set, while OS system proxy is disabled",
      evidence: `Active shell proxy endpoints: ${dnsProxy.envProxy.parsedEndpoints.map((e) => e.url).join(", ")}`,
      recommendation: "Remember that GUI apps and terminals will take different egress paths.",
    })
  }

  if (dnsProxy.consistency.missingLocalNoProxy) {
    findings.push({
      severity: "warn",
      category: "proxy",
      title: "Proxy env vars active without localhost/127.0.0.1 in NO_PROXY",
      evidence: `NO_PROXY entries: ${dnsProxy.envProxy.noProxyEntries.join(",") || "(empty)"}`,
      recommendation: "Set NO_PROXY=localhost,127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16 plus internal corporate domains.",
    })
  }

  if (dnsProxy.dns.hasLocalDnsForwarder) {
    findings.push({
      severity: "info",
      category: "dns",
      title: `Local DNS forwarder/proxy active (${dnsProxy.dns.primaryNameservers.join(", ")})`,
      evidence: "DNS queries are intercepted locally by a VPN/ZTNA/proxy DNS agent (common with SecureLink, Clash, Sing-Box, systemd-resolved).",
      recommendation: "When debugging internal vs public DNS resolution, compare system lookup against an upstream resolver.",
    })
  }

  if (dnsProxy.tlsEnv.tlsVerifyDisabled) {
    findings.push({
      severity: "error",
      category: "security",
      title: "TLS certificate verification is disabled via NODE_TLS_REJECT_UNAUTHORIZED=0",
      evidence: "Environment disables TLS verification globally for Node/Bun processes.",
      recommendation: "Unset NODE_TLS_REJECT_UNAUTHORIZED and trust the corporate root CA via NODE_EXTRA_CA_CERTS instead.",
    })
  }

  if (connectivity?.signals?.fakeIpResolutionDetected) {
    const fakeProbes = [...(connectivity.extranetProbes ?? []), ...(connectivity.customTargets ?? [])].filter(
      (p) => p.dns?.hasFakeIp,
    )
    const viaPhysical = fakeProbes.filter((p) => p.route && !p.route.viaTunnel)
    if (viaPhysical.length > 0 && !vpn.activeTunnels.some((t) => t.isFakeIp)) {
      const iface = viaPhysical[0].route.interface
      findings.push({
        severity: "info",
        category: "dns",
        title: `Upstream transparent Fake-IP gateway detected on ${iface}`,
        evidence: `${viaPhysical.map((p) => `${p.label} -> ${p.dns.addresses[0]?.address}`).join("; ")} routed via ${iface}${local.primaryDefault?.gateway ? ` (${local.primaryDefault.gateway})` : ""}`,
        recommendation:
          "Global traffic is transparently proxied by an upstream LAN router/gateway (Fake-IP 198.18.0.0/15); account for this when diagnosing DNS, egress IP, or TLS routing.",
      })
    }
  }

  if (connectivity?.signals?.sslInspectionDetected) {
    findings.push({
      severity: "warn",
      category: "tls",
      title: "Corporate SSL inspection / MITM proxy certificate detected on HTTPS probe",
      evidence: "At least one HTTPS endpoint presented a non-standard/inspection CA issuer.",
      recommendation: "Ensure dev runtimes (Node/Bun/Python/Java/Git/Docker) trust the corporate root CA via NODE_EXTRA_CA_CERTS / SSL_CERT_FILE.",
    })
  }

  if (connectivity?.signals?.chinaMainlandReachable && !connectivity?.signals?.globalInternetReachable) {
    findings.push({
      severity: "warn",
      category: "extranet",
      title: "China mainland endpoints reachable, but global developer/AI endpoints failed",
      evidence: "Baidu/domestic check succeeded while GitHub/OpenAI probes failed on direct path.",
      recommendation: "Verify international egress gateway, corporate proxy settings, or VPN split-tunnel rules for developer registries and AI endpoints.",
    })
  }

  if (connectivity?.customTargets) {
    const failed = connectivity.customTargets.filter((t) => !t.ok)
    if (failed.length > 0) {
      findings.push({
        severity: "warn",
        category: "targets",
        title: `${failed.length} custom probe target(s) failed`,
        evidence: failed.map((t) => `${t.target}: ${t.error || t.dns?.error || "unreachable"}`).join("; "),
        recommendation: "Check VPN split-tunnel routes, internal DNS search domains, firewall rules, and proxy bypass rules for these targets.",
      })
    }
  }

  return findings
}

export function formatMarkdownReport(report) {
  const lines = []
  const { host, primaryDefault, interfaces, routes } = report.local
  const { vpn, dnsProxy, connectivity, findings } = report

  lines.push(`# Local Network & VPN Assessment Report`)
  lines.push(``)
  lines.push(`- **Host**: \`${host.hostname}\` (${host.platform} ${host.release}, ${host.arch})`)
  lines.push(`- **Timestamp**: ${report.timestamp}`)
  lines.push(
    `- **Primary Default Gateway**: ${
      primaryDefault?.gateway ? `\`${primaryDefault.gateway}\` via \`${primaryDefault.interface}\`` : "None detected"
    }`,
  )
  lines.push(`- **VPN Status**: ${vpn.vpnActive ? `Active (\`${vpn.summaryMode}\`)` : "Not active"}`)
  lines.push(
    `- **Proxy Status**: System=${dnsProxy.systemProxy.enabled ? "ON" : "OFF"}, Shell Env=${dnsProxy.envProxy.enabled ? "ON" : "OFF"}`,
  )
  if (connectivity && !connectivity.externalSkipped) {
    const v4 = connectivity.egress?.directIpv4
    const v6 = connectivity.egress?.directIpv6
    lines.push(
      `- **Direct Egress IPv4**: ${
        v4?.ok ? `\`${v4.ip}\`${v4.org ? ` (${v4.org}${v4.country ? `, ${v4.country}` : ""})` : ""}` : "Unavailable"
      }`,
    )
    lines.push(`- **Direct Egress IPv6**: ${v6?.ok ? `\`${v6.ip}\`` : "Unavailable"}`)
    if (connectivity.egress?.proxyIpv4) {
      const p4 = connectivity.egress.proxyIpv4
      lines.push(
        `- **Proxy Egress IPv4** (\`${connectivity.egress.proxyEndpoint}\`): ${
          p4.ok ? `\`${p4.ip}\`${p4.org ? ` (${p4.org})` : ""}` : `Failed (${p4.error})`
        }`,
      )
    }
  }

  lines.push(``, `## 1. VPN & Tunnel Analysis`)
  if (vpn.activeTunnels.length > 0) {
    lines.push(`| Interface | Mode | Local IP(s) | Peer / Gateway | MTU | Routes (Intranet / Public) |`)
    lines.push(`| --- | --- | --- | --- | --- | --- |`)
    for (const tunnel of vpn.activeTunnels) {
      const peers = tunnel.peers?.map((p) => p.peer).join(", ") || "-"
      lines.push(
        `| \`${tunnel.interface}\` | \`${tunnel.mode}\` | ${tunnel.ipv4.concat(tunnel.ipv6).join(", ") || "-"} | ${peers} | ${tunnel.mtu ?? "-"} | ${tunnel.routeCount} (${tunnel.intranetRouteCount} / ${tunnel.publicRouteCount}) |`,
      )
    }
  } else {
    lines.push(`No active VPN/tunnel interfaces with routable traffic detected.`)
  }
  if (vpn.detectedClients.length > 0) {
    lines.push(``, `**Detected VPN / ZTNA / Proxy Clients:**`)
    for (const client of vpn.detectedClients) {
      lines.push(
        `- **${client.name}** (\`${client.category}\`, state: \`${client.state}\`) — processes: ${client.processNames.join(", ")}`,
      )
    }
  }
  if (vpn.osVpnServices.connected.length > 0 || vpn.osVpnServices.inactive.length > 0) {
    lines.push(``, `**OS VPN Profiles:**`)
    for (const s of [...vpn.osVpnServices.connected, ...vpn.osVpnServices.inactive]) {
      lines.push(`- \`${s.name}\` (${s.type}${s.subtype ? ` / ${s.subtype}` : ""}) — status: **${s.status}**`)
    }
  }
  if (vpn.idleSystemTunnelsCount > 0) {
    lines.push(
      ``,
      `> Note: ${vpn.idleSystemTunnelsCount} link-local-only OS tunnel interface(s) (${vpn.idleSystemTunnels.map((t) => t.name).join(", ")}) were filtered out as idle system tunnels.`,
    )
  }

  lines.push(``, `## 2. Local & Intranet Environment`)
  const activeIfaces = interfaces.filter((i) => i.hasRoutableIpv4 || i.hasRoutableIpv6)
  if (activeIfaces.length > 0) {
    lines.push(`| Interface | Role / Port | IPv4 | IPv6 | MTU |`)
    lines.push(`| --- | --- | --- | --- | --- |`)
    for (const iface of activeIfaces) {
      const v4 = iface.addresses.filter((a) => a.family === "IPv4").map((a) => a.cidr || a.address).join(", ") || "-"
      const v6 =
        iface.addresses
          .filter((a) => a.family === "IPv6" && a.scope !== "link-local")
          .map((a) => a.cidr || a.address)
          .join(", ") || "-"
      lines.push(
        `| \`${iface.name}\` | ${iface.hardwarePort || iface.role} | ${v4} | ${v6} | ${iface.mtu ?? "-"} |`,
      )
    }
  }
  lines.push(
    ``,
    `- **Routes**: ${routes.totalRoutes} total (${routes.intranetRoutesCount} intranet/RFC1918, ${routes.tunnelRouteCount} tunnel, ${routes.fakeIpRoutes.length} Fake-IP)`,
  )
  lines.push(`- **ARP Neighbors**: ${report.local.arp.total} resolved`)
  if (!report.local.listeners.skipped) {
    lines.push(
      `- **Listening Sockets**: ${report.local.listeners.total} total (${report.local.listeners.exposedCount} non-loopback, ${report.local.listeners.proxyPortCandidates.length} common proxy port candidates)`,
    )
  }

  lines.push(``, `## 3. DNS & Proxy Configuration`)
  lines.push(`- **Primary Nameservers**: ${dnsProxy.dns.primaryNameservers.join(", ") || "None"}`)
  if (dnsProxy.dns.searchDomains.length > 0) {
    lines.push(`- **Search Domains**: ${dnsProxy.dns.searchDomains.join(", ")}`)
  }
  if (dnsProxy.dns.splitDnsDomains.length > 0) {
    lines.push(
      `- **Split-DNS Rules**: ${dnsProxy.dns.splitDnsDomains.map((d) => `${d.domain} -> ${d.nameservers.join(",")}`).join("; ")}`,
    )
  }
  lines.push(`- **Custom \`/etc/hosts\` Entries**: ${dnsProxy.hosts.customEntryCount}`)
  lines.push(
    `- **Shell Proxy / TLS Env**: ${
      Object.keys(dnsProxy.envProxy.variables).length > 0
        ? Object.entries(dnsProxy.envProxy.variables)
            .map(([k, v]) => `\`${k}=${v}\``)
            .join(", ")
        : "None set"
    }`,
  )

  if (connectivity) {
    const allProbes = [...(connectivity.extranetProbes ?? []), ...(connectivity.customTargets ?? [])]
    if (allProbes.length > 0) {
      lines.push(
        ``,
        connectivity.externalSkipped ? `## 4. Custom Target Connectivity` : `## 4. Extranet & Target Connectivity`,
      )
      lines.push(`| Target | Status | Latency | Route / Interface | DNS / TLS Notes |`)
      lines.push(`| --- | --- | --- | --- | --- |`)
      for (const probe of allProbes) {
        const status = probe.ok ? `OK (${probe.statusCode ?? "TCP"})` : `FAIL (${probe.error || probe.dns?.error || "error"})`
        const routeInfo = probe.route
          ? `\`${probe.route.interface}\`${probe.route.viaTunnel ? " (VPN/TUN)" : ""}`
          : "-"
        const firstIp = probe.dns?.addresses?.[0]?.address
        const notes = [
          probe.dns?.hasFakeIp ? `${firstIp} (Fake-IP)` : firstIp,
          probe.tls?.issuerO || probe.tls?.issuerCN,
          probe.tls?.suspectedSslInspection ? "SSL-Inspection!" : undefined,
        ]
          .filter(Boolean)
          .join(" · ")
        lines.push(`| ${probe.label} | ${status} | ${probe.latencyMs ?? "-"}ms | ${routeInfo} | ${notes || "-"} |`)
      }
    }
  }

  lines.push(``, `## 5. Findings & Recommendations`)
  if (findings.length === 0) {
    lines.push(`No configuration conflicts or critical network anomalies detected.`)
  } else {
    for (const item of findings) {
      lines.push(`- **[${item.severity.toUpperCase()}] (${item.category}) ${item.title}**`)
      lines.push(`  - Evidence: ${item.evidence}`)
      lines.push(`  - Recommendation: ${item.recommendation}`)
    }
  }

  return lines.join("\n")
}

export async function runAssessment(options = {}) {
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? 4000, 1000), 10_000)
  const local = await inspectLocal({
    includePorts: options.includePorts !== false,
    timeoutMs,
  })
  const [vpn, dnsProxy] = await Promise.all([
    inspectVpn(local, { timeoutMs }),
    inspectDnsAndProxy({ timeoutMs }),
  ])

  const fallbackProxy = dnsProxy.systemProxy.https ?? dnsProxy.systemProxy.http
  const connectivity = await probeConnectivity({
    includeExternal: options.includeExternal !== false,
    targets: options.targets ?? [],
    gatewayIp: local.primaryDefault?.gateway,
    proxyEndpoint:
      dnsProxy.envProxy.parsedEndpoints[0] ??
      (fallbackProxy ? { protocol: "http", host: fallbackProxy.host, port: fallbackProxy.port } : undefined),
    timeoutMs,
  })

  // Omit full rawRoutes from final serialized payload to keep tool output compact for LLMs.
  const { rawRoutes: _rawRoutes, ...compactLocal } = local
  const report = {
    timestamp: new Date().toISOString(),
    local: compactLocal,
    vpn,
    dnsProxy,
    connectivity,
    findings: [],
  }
  report.findings = buildFindings(report)
  return report
}
