import { describe, expect, test } from "bun:test"
import { buildFindings, formatMarkdownReport } from "../lib/assess.mjs"
import { parseEtcHosts, parseResolvConf, parseScutilDns, parseScutilProxy } from "../lib/dns-proxy.mjs"
import {
  classifyInterfaceRole,
  parseArpTable,
  parseIfconfigMetadata,
  parseLinuxRoutes,
  parseListeningPorts,
  parseMacHardwarePorts,
  parseMacRoutes,
  summarizeRoutes,
} from "../lib/local.mjs"
import { normalizeTarget } from "../lib/probe.mjs"
import {
  classifyIp,
  isFakeIp,
  isIntranetTarget,
  normalizeBsdCidr,
  parseHostPort,
  redactCommandLine,
  redactProxyEnv,
  redactUrl,
} from "../lib/redact.mjs"
import {
  analyzeTunnelInterfaces,
  detectClientsFromProcesses,
  parseNmcliActiveVpns,
  parseProcessList,
  parseScutilNcList,
  parseScutilNcStatus,
} from "../lib/vpn.mjs"

describe("redaction and IP classification", () => {
  test("redacts URL credentials and secret query params", () => {
    expect(redactUrl("http://alice:supersecret@proxy.corp.local:8080/pac?token=abc123&mode=auto")).toBe(
      "http://***:***@proxy.corp.local:8080/pac?token=***&mode=auto",
    )
    expect(
      redactUrl("https://api.corp.local/cb?jwt=secretjwt&assertion=samlval&p=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig"),
    ).toBe("https://api.corp.local/cb?jwt=***&assertion=***&p=***")
    expect(redactUrl("https://api.example.com/v1")).toBe("https://api.example.com/v1")
  })

  test("redacts command lines and proxy env maps", () => {
    expect(redactCommandLine("ssh -D 1080 user@bastion --password=topsecret Bearer eyJhbGciOiJIUzI1NiJ9")).toBe(
      "ssh -D 1080 user@bastion --password=*** Bearer ***",
    )
    const redacted = redactProxyEnv({
      HTTPS_PROXY: "http://dev:pass123@127.0.0.1:7890",
      NO_PROXY: "localhost,127.0.0.1,.corp.internal",
      OPENAI_API_KEY: "sk-must-not-appear",
    })
    expect(redacted).toEqual({
      HTTPS_PROXY: "http://***:***@127.0.0.1:7890/",
      NO_PROXY: "localhost,127.0.0.1,.corp.internal",
    })
  })

  test("normalizes BSD shorthand CIDRs and classifies IP ranges", () => {
    expect(normalizeBsdCidr("172.16.28/24")).toBe("172.16.28.0/24")
    expect(normalizeBsdCidr("192.168.100")).toBe("192.168.100.0")
    expect(normalizeBsdCidr("default")).toBe("default")
    expect(classifyIp("10.20.30.40")).toBe("private-rfc1918")
    expect(classifyIp("100.100.1.2")).toBe("cgnat-tailscale")
    expect(classifyIp("198.18.4.244")).toBe("fake-ip-benchmark")
    expect(classifyIp("1.1.1.1")).toBe("public-ipv4")
    expect(classifyIp("fe80::1%en0")).toBe("link-local")
    expect(isFakeIp("198.18/15")).toBe(true)
    expect(isIntranetTarget("172.16.28/24")).toBe(true)
    expect(isIntranetTarget("default")).toBe(false)
    const parsedProxy = parseHostPort("socks5://user:pw@127.0.0.1:7891")
    expect(parsedProxy).toMatchObject({
      protocol: "socks5",
      host: "127.0.0.1",
      port: 7891,
      redacted: "socks5://***:***@127.0.0.1:7891",
    })
    expect(JSON.stringify(parsedProxy)).not.toContain("pw")
    expect(parsedProxy?.proxyAuthorization).toBe(`Basic ${Buffer.from("user:pw").toString("base64")}`)
    expect(classifyInterfaceRole("utun9", undefined, [])).toBe("tunnel")
    expect(classifyInterfaceRole("en0", "Wi-Fi", [])).toBe("wifi")
    expect(classifyInterfaceRole("lo0", undefined, [])).toBe("loopback")
  })
})

describe("local network parsers", () => {
  test("parses macOS hardware ports, ifconfig peers, routes, ARP, and lsof", () => {
    const hw = parseMacHardwarePorts(`
Hardware Port: Wi-Fi
Device: en0
Ethernet Address: aa:bb:cc:dd:ee:ff

Hardware Port: USB 10/100/1000 LAN
Device: en7
`)
    expect(hw.get("en0")).toBe("Wi-Fi")
    expect(hw.get("en7")).toBe("USB 10/100/1000 LAN")

    const meta = parseIfconfigMetadata(`
en0: flags=8863<UP,BROADCAST,SMART,RUNNING> mtu 1500
\tstatus: active
utun4: flags=8051<UP,POINTOPOINT,RUNNING,MULTICAST> mtu 1500
\tinet 172.16.28.180 --> 172.16.28.1 netmask 0xffffff00
`)
    expect(meta.get("en0")).toMatchObject({ mtu: 1500, status: "active" })
    expect(meta.get("utun4")?.peers).toEqual([{ local: "172.16.28.180", peer: "172.16.28.1" }])

    const routesV4 = parseMacRoutes(
      `
Routing tables

Internet:
Destination        Gateway            Flags               Netif Expire
default            192.168.100.1      UGScg                 en0
172.16.28/24       172.16.28.1        UGSc                utun4
18.140.253.51/32   172.16.28.1        UGSc                utun4
`,
      "ipv4",
    )
    const routesV6 = parseMacRoutes(
      `
Internet6:
Destination                             Gateway                         Flags         Netif Expire
default                                 fe80::%utun0                    UGcIg         utun0
`,
      "ipv6",
    )
    const summary = summarizeRoutes([...routesV4, ...routesV6])
    expect(summary.defaultIpv4).toHaveLength(1)
    expect(summary.defaultIpv4[0].gateway).toBe("192.168.100.1")
    expect(summary.defaultIpv6).toHaveLength(0)
    expect(summary.tunnelRouteCount).toBe(2)

    const arp = parseArpTable(`
? (192.168.100.1) at 6a:d7:42:4e:2d:32 on en0 ifscope [ethernet]
? (192.168.100.5) at (incomplete) on en0 ifscope [ethernet]
`)
    expect(arp).toHaveLength(1)
    expect(arp[0]).toMatchObject({ ip: "192.168.100.1", interface: "en0" })

    const listeners = parseListeningPorts(
      `
COMMAND     PID    USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME
mihomo     1234    user   10u  IPv4 0x1234      0t0  TCP 127.0.0.1:7890 (LISTEN)
rapportd   1764    user   11u  IPv4 0x5678      0t0  TCP *:51726 (LISTEN)
`,
      "darwin",
    )
    expect(listeners).toHaveLength(2)
    expect(listeners[0]).toMatchObject({ process: "mihomo", port: 7890, exposure: "loopback" })
    expect(listeners[1]).toMatchObject({ process: "rapportd", port: 51726, exposure: "all-or-lan" })
  })

  test("parses Linux routes and ss listeners", () => {
    const routes = parseLinuxRoutes(
      `
default via 10.0.0.1 dev eth0 proto dhcp metric 100
10.200.0.0/16 via 100.64.0.1 dev tailscale0 metric 50
`,
      "ipv4",
    )
    expect(routes).toHaveLength(2)
    expect(routes[0]).toMatchObject({ destination: "default", gateway: "10.0.0.1", interface: "eth0", metric: 100 })

    const listeners = parseListeningPorts(
      `
Netid State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process
tcp   LISTEN 0      128    127.0.0.1:7890     0.0.0.0:*         users:(("mihomo",pid=900,fd=12))
`,
      "linux",
    )
    expect(listeners).toEqual([
      {
        process: "mihomo",
        pid: 900,
        protocol: "tcp",
        address: "127.0.0.1",
        port: 7890,
        exposure: "loopback",
      },
    ])
  })
})

describe("VPN and tunnel analysis", () => {
  test("parses scutil --nc list/status and nmcli active VPNs", () => {
    const services = parseScutilNcList(`
Available network connection services in the current set (*=enabled):
* (Connected)      11111111-2222-3333-4444-555555555555 IPSec "Corp-IKEv2" [IPSec]
  (Invalid)        C69829C5-EF50-4395-A758-CF4C9BA006B4 VPN (io.nekohasekai.sfavt) "SFM" [VPN:io.nekohasekai.sfavt]
`)
    expect(services).toHaveLength(2)
    expect(services[0]).toMatchObject({ enabled: true, connected: true, name: "Corp-IKEv2" })
    expect(services[1]).toMatchObject({ enabled: false, connected: false, status: "Invalid", name: "SFM" })

    const status = parseScutilNcStatus(`Connected\n  ConnectTime : 1200\n  InterfaceName : utun9\n`)
    expect(status).toEqual({ state: "Connected", details: { ConnectTime: "1200", InterfaceName: "utun9" } })

    const linuxVpns = parseNmcliActiveVpns(`corp-vpn:vpn:activated:tun0\neth0:802-3-ethernet:activated:eth0`)
    expect(linuxVpns).toEqual([
      { enabled: true, status: "activated", connected: true, type: "vpn", name: "corp-vpn", device: "tun0" },
    ])
  })

  test("classifies active tunnels, filters link-local-only macOS utun, and detects VPN clients + SSH tunnels", () => {
    const processes = parseProcessList(`
806 /Library/PrivilegedHelperTools/io.github.clash-verge-rev.clash-verge-rev.service.bundle/Contents/MacOS/clash-verge-service
807 /Applications/SecureLink/SecureLink.app/Contents/MacOS/SecureLink_Client
901 /usr/bin/ssh -N -D 127.0.0.1:1080 dev@bastion.internal --password=secret
`)
    const detected = detectClientsFromProcesses(processes)
    expect(detected.clients.find((c) => c.id === "clash-verge")).toMatchObject({ helperOnly: true })
    expect(detected.clients.find((c) => c.id === "securelink")).toMatchObject({ helperOnly: false })
    expect(detected.sshTunnels).toHaveLength(1)
    expect(detected.sshTunnels[0].modes).toContain("dynamic-socks")
    expect(detected.sshTunnels[0].command).not.toContain("secret")

    const interfaces = [
      {
        name: "utun0",
        mtu: 1500,
        addresses: [{ address: "fe80::1", family: "IPv6", scope: "link-local" }],
      },
      {
        name: "utun4",
        mtu: 1500,
        peers: [{ local: "172.16.28.180", peer: "172.16.28.1" }],
        addresses: [{ address: "172.16.28.180", family: "IPv4", scope: "private-rfc1918" }],
      },
      {
        name: "utun8",
        mtu: 9000,
        addresses: [{ address: "198.18.0.1", family: "IPv4", scope: "fake-ip-benchmark" }],
      },
    ]
    const routes = [
      { family: "ipv6", destination: "default", gateway: "fe80::%utun0", flags: "UGcIg", interface: "utun0" },
      { family: "ipv4", destination: "172.16.28.0/24", gateway: "172.16.28.1", flags: "UGSc", interface: "utun4" },
      { family: "ipv4", destination: "18.140.253.51/32", gateway: "172.16.28.1", flags: "UGSc", interface: "utun4" },
      { family: "ipv4", destination: "198.18.0.0/15", gateway: "198.18.0.1", flags: "UGSc", interface: "utun8" },
    ]
    const tunnels = analyzeTunnelInterfaces(interfaces, routes)
    expect(tunnels.idleSystemTunnels.map((t) => t.name)).toEqual(["utun0"])
    expect(tunnels.activeTunnels.find((t) => t.interface === "utun4")).toMatchObject({
      mode: "split-tunnel",
      isFullTunnel: false,
      intranetRouteCount: 1,
      publicRouteCount: 1,
    })
    expect(tunnels.activeTunnels.find((t) => t.interface === "utun8")).toMatchObject({
      mode: "fake-ip-proxy-tun",
      isFakeIp: true,
    })
  })
})

describe("DNS, proxy, findings, and markdown formatting", () => {
  test("parses scutil --dns, resolv.conf, scutil --proxy, and /etc/hosts", () => {
    const dns = parseScutilDns(`
DNS configuration

resolver #1
  search domain[0] : corp.local
  nameserver[0] : 127.0.0.1
  reach    : 0x00030002 (Reachable)

resolver #2
  domain   : internal.corp
  nameserver[0] : 10.0.0.53
  order    : 10000

resolver #3
  domain   : local
  options  : mdns
  order    : 300000

DNS configuration (for scoped queries)

resolver #1
  nameserver[0] : 192.168.1.1
  if_index : 11 (en0)
`)
    expect(dns.primaryNameservers).toEqual(["127.0.0.1"])
    expect(dns.splitDnsDomains).toEqual([{ domain: "internal.corp", nameservers: ["10.0.0.53"], order: 10000 }])
    expect(dns.mdnsResolverCount).toBe(1)
    expect(dns.scopedResolvers[0].interface).toBe("en0")

    const resolv = parseResolvConf(`# comment\nsearch prod.svc corp.local\nnameserver 10.96.0.10\nnameserver 1.1.1.1\n`)
    expect(resolv.primaryNameservers).toEqual(["10.96.0.10", "1.1.1.1"])
    expect(resolv.searchDomains).toEqual(["prod.svc", "corp.local"])

    const proxy = parseScutilProxy(`
<dictionary> {
  ExceptionsList : <array> {
    0 : *.local
    1 : 169.254/16
  }
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7890
  HTTPSProxy : 127.0.0.1
  ProxyAutoConfigEnable : 1
  ProxyAutoConfigURLString : http://user:pw@proxy.local/auto.pac?token=xyz
}
`)
    expect(proxy.enabled).toBe(true)
    expect(proxy.http).toEqual({ host: "127.0.0.1", port: 7890 })
    expect(proxy.pacUrl).toBe("http://***:***@proxy.local/auto.pac?token=***")
    expect(proxy.exceptions).toEqual(["*.local", "169.254/16"])

    const hosts = parseEtcHosts(`127.0.0.1 localhost\n10.1.2.3 gitlab.internal registry.internal\n`)
    expect(hosts).toEqual({
      customEntryCount: 1,
      sample: [{ ip: "10.1.2.3", hosts: ["gitlab.internal", "registry.internal"] }],
    })
  })

  test("normalizes custom probe targets and synthesizes Dev/Ops findings", () => {
    expect(normalizeTarget("10.0.0.5:5432")).toMatchObject({ kind: "tcp", host: "10.0.0.5", port: 5432 })
    expect(normalizeTarget("https://user:secret@git.corp.local/api?token=1")).toMatchObject({
      kind: "http",
      host: "git.corp.local",
      port: 443,
      raw: "https://***:***@git.corp.local/api?token=***",
    })

    const mockReport = {
      timestamp: "2026-12-07T00:00:00.000Z",
      local: {
        host: { hostname: "dev-mac", platform: "darwin", release: "25.6.0", arch: "arm64" },
        primaryDefault: { gateway: "192.168.100.1", interface: "en0" },
        interfaces: [],
        routes: { totalRoutes: 10, defaultIpv4: [{ gateway: "192.168.100.1" }], intranetRoutesCount: 2, tunnelRouteCount: 1, fakeIpRoutes: [] },
        arp: { total: 2, sample: [] },
        listeners: { skipped: true },
      },
      vpn: {
        vpnActive: true,
        summaryMode: "split-tunnel",
        activeTunnels: [
          { interface: "utun4", mode: "split-tunnel", ipv4: ["172.16.28.180"], ipv6: [], routeCount: 10, intranetRouteCount: 3, publicRouteCount: 7, isFakeIp: false },
        ],
        idleSystemTunnelsCount: 0,
        idleSystemTunnels: [],
        osVpnServices: { connected: [], inactive: [] },
        detectedClients: [],
        sshTunnels: [],
        securityAgents: [],
      },
      dnsProxy: {
        dns: { primaryNameservers: ["127.0.0.1"], searchDomains: ["lan"], splitDnsDomains: [], hasLocalDnsForwarder: true },
        hosts: { customEntryCount: 0, sample: [] },
        systemProxy: { enabled: true, exceptions: [] },
        envProxy: { enabled: false, variables: {}, parsedEndpoints: [], noProxyEntries: [] },
        tlsEnv: { customCaConfigured: false, tlsVerifyDisabled: true },
        consistency: {
          systemProxyWithoutEnvProxy: true,
          envProxyWithoutSystemProxy: false,
          unreachableProxies: [{ host: "127.0.0.1", port: 7890, error: "ECONNREFUSED" }],
          missingLocalNoProxy: false,
        },
      },
      connectivity: {
        externalSkipped: false,
        egress: { directIpv4: { ok: true, ip: "1.2.3.4", org: "AS123 Example" }, directIpv6: { ok: false } },
        extranetProbes: [
          {
            label: "GitHub",
            target: "https://github.com",
            ok: true,
            statusCode: 200,
            latencyMs: 120,
            dns: { hasFakeIp: true, addresses: [{ address: "198.18.0.12" }] },
            route: { interface: "en0", viaTunnel: false },
            tls: { issuerO: "Corp Inspection CA", suspectedSslInspection: true },
          },
        ],
        customTargets: [],
        signals: {
          chinaMainlandReachable: true,
          globalInternetReachable: true,
          sslInspectionDetected: true,
          fakeIpResolutionDetected: true,
        },
      },
      findings: [],
    }
    mockReport.findings = buildFindings(mockReport)
    const titles = mockReport.findings.map((f) => f.title)
    expect(titles.some((t) => t.includes("unreachable"))).toBe(true)
    expect(titles.some((t) => t.includes("NODE_TLS_REJECT_UNAUTHORIZED=0"))).toBe(true)
    expect(titles.some((t) => t.includes("SSL inspection"))).toBe(true)
    expect(titles.some((t) => t.includes("Upstream transparent Fake-IP gateway"))).toBe(true)
    expect(titles.some((t) => t.includes("OS system proxy is enabled"))).toBe(true)

    const markdown = formatMarkdownReport(mockReport)
    expect(markdown).toContain("# Local Network & VPN Assessment Report")
    expect(markdown).toContain("utun4")
    expect(markdown).toContain("SSL-Inspection!")

    const offlineWithTarget = formatMarkdownReport({
      ...mockReport,
      connectivity: {
        externalSkipped: true,
        customTargets: [
          {
            label: "http://127.0.0.1:8080/health",
            target: "http://127.0.0.1:8080/health",
            ok: true,
            statusCode: 200,
            latencyMs: 2,
            dns: { hasFakeIp: false, addresses: [{ address: "127.0.0.1" }] },
            route: { interface: "lo0", viaTunnel: false },
          },
        ],
      },
    })
    expect(offlineWithTarget).toContain("## 4. Custom Target Connectivity")
    expect(offlineWithTarget).toContain("http://127.0.0.1:8080/health")
  })
})
