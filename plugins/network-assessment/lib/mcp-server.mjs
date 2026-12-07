import { formatMarkdownReport, runAssessment } from "./assess.mjs"
import { inspectDnsAndProxy } from "./dns-proxy.mjs"
import { inspectLocal } from "./local.mjs"
import { probeConnectivity } from "./probe.mjs"
import { inspectVpn } from "./vpn.mjs"

const SERVER_INFO = {
  name: "network-assessment",
  version: "0.1.0",
}

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
  "2024-10-07",
])

export const TOOL_DEFINITIONS = [
  {
    name: "assess_all",
    description:
      "Run a full read-only local network, intranet, VPN/tunnel, DNS, proxy, and external internet assessment for Dev/Ops troubleshooting. Already covers local interfaces/routes/ARP/listeners, VPN, DNS/proxy, gateway/extranet/egress probes, and custom targets in one call.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        include_external: {
          type: "boolean",
          description: "Whether to probe external internet reachability and public egress IP (default true).",
        },
        include_ports: {
          type: "boolean",
          description: "Whether to inspect local listening TCP/UDP ports (default true).",
        },
        targets: {
          type: "array",
          items: { type: "string" },
          maxItems: 12,
          description: "Optional internal or external targets to probe (URL, hostname, or host:port).",
        },
        format: {
          type: "string",
          enum: ["json", "markdown"],
          description: "Output format: structured json (default) or markdown report.",
        },
        timeout_ms: {
          type: "integer",
          minimum: 1000,
          maximum: 10000,
          description: "Per-probe timeout in milliseconds (default 4000).",
        },
      },
    },
  },
  {
    name: "inspect_vpn",
    description:
      "Inspect connected and configured VPNs, enterprise ZTNA/SDP agents, proxy TUN interfaces, full-tunnel vs split-tunnel routing, Fake-IP hijacking, SSH tunnels, and OS VPN profiles (read-only).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        timeout_ms: {
          type: "integer",
          minimum: 1000,
          maximum: 10000,
          description: "Per-command timeout in milliseconds (default 4000).",
        },
      },
    },
  },
  {
    name: "inspect_local",
    description:
      "Inspect local network interfaces (physical, Wi-Fi, virtual, tunnel), IPv4/IPv6 addresses, default gateways, intranet/RFC1918 routes, ARP neighbors, and local listening sockets (read-only).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        include_ports: {
          type: "boolean",
          description: "Whether to include local listening sockets (default true).",
        },
        timeout_ms: {
          type: "integer",
          minimum: 1000,
          maximum: 10000,
          description: "Per-command timeout in milliseconds (default 4000).",
        },
      },
    },
  },
  {
    name: "inspect_dns_proxy",
    description:
      "Inspect system DNS resolvers, split-DNS domains, custom /etc/hosts entries, OS system proxy, credential-redacted shell proxy env vars, proxy TCP liveness, and GUI-vs-CLI proxy consistency (read-only).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        timeout_ms: {
          type: "integer",
          minimum: 1000,
          maximum: 10000,
          description: "Per-check timeout in milliseconds (default 3000).",
        },
      },
    },
  },
  {
    name: "probe_connectivity",
    description:
      "Run read-only connectivity probes against default gateway, China/global extranet endpoints, direct-vs-proxy public egress IPs, TLS certificate issuers (MITM detection), and custom intranet/extranet targets.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        include_external: {
          type: "boolean",
          description: "Whether to run built-in extranet and egress IP probes (default true).",
        },
        targets: {
          type: "array",
          items: { type: "string" },
          maxItems: 12,
          description: "Custom intranet or extranet targets to probe (https://url, hostname, or host:port).",
        },
        timeout_ms: {
          type: "integer",
          minimum: 1000,
          maximum: 10000,
          description: "Per-probe timeout in milliseconds (default 3500).",
        },
      },
    },
  },
]

export async function callTool(name, args = {}) {
  const input = args && typeof args === "object" ? args : {}
  if (name === "assess_all") {
    const report = await runAssessment({
      includeExternal: input.include_external !== false,
      includePorts: input.include_ports !== false,
      targets: Array.isArray(input.targets) ? input.targets : [],
      timeoutMs: typeof input.timeout_ms === "number" ? input.timeout_ms : 4000,
    })
    const text = input.format === "markdown" ? formatMarkdownReport(report) : JSON.stringify(report)
    return { content: [{ type: "text", text }] }
  }
  if (name === "inspect_vpn") {
    const timeoutMs = typeof input.timeout_ms === "number" ? input.timeout_ms : 4000
    const local = await inspectLocal({ includePorts: false, timeoutMs })
    const vpn = await inspectVpn(local, { timeoutMs })
    return { content: [{ type: "text", text: JSON.stringify(vpn) }] }
  }
  if (name === "inspect_local") {
    const local = await inspectLocal({
      includePorts: input.include_ports !== false,
      timeoutMs: typeof input.timeout_ms === "number" ? input.timeout_ms : 4000,
    })
    const { rawRoutes: _rawRoutes, ...compact } = local
    return { content: [{ type: "text", text: JSON.stringify(compact) }] }
  }
  if (name === "inspect_dns_proxy") {
    const dnsProxy = await inspectDnsAndProxy({
      timeoutMs: typeof input.timeout_ms === "number" ? input.timeout_ms : 3000,
    })
    return { content: [{ type: "text", text: JSON.stringify(dnsProxy) }] }
  }
  if (name === "probe_connectivity") {
    const timeoutMs = typeof input.timeout_ms === "number" ? input.timeout_ms : 3500
    const local = await inspectLocal({ includePorts: false, timeoutMs: Math.min(timeoutMs, 3000) })
    const dnsProxy = await inspectDnsAndProxy({ timeoutMs: Math.min(timeoutMs, 2500) })
    const fallbackProxy = dnsProxy.systemProxy.https ?? dnsProxy.systemProxy.http
    const result = await probeConnectivity({
      includeExternal: input.include_external !== false,
      targets: Array.isArray(input.targets) ? input.targets : [],
      gatewayIp: local.primaryDefault?.gateway,
      proxyEndpoint:
        dnsProxy.envProxy.parsedEndpoints[0] ??
        (fallbackProxy ? { protocol: "http", host: fallbackProxy.host, port: fallbackProxy.port } : undefined),
      timeoutMs,
    })
    return { content: [{ type: "text", text: JSON.stringify(result) }] }
  }
  return {
    isError: true,
    content: [{ type: "text", text: `Unknown tool: ${name}` }],
  }
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

async function handleMessage(message) {
  if (!message || typeof message !== "object") return
  const id = message.id
  const method = message.method
  const isNotification = id === undefined || id === null

  if (method === "notifications/initialized" || method === "notifications/cancelled") return

  if (method === "initialize") {
    const requested = message.params?.protocolVersion
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requested) ? requested : "2025-03-26"
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions:
          "Read-only local network, intranet, extranet, VPN, DNS, and proxy assessment tools. All outputs redact proxy/CLI credentials.",
      },
    })
    return
  }

  if (method === "ping") {
    send({ jsonrpc: "2.0", id, result: {} })
    return
  }

  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOL_DEFINITIONS } })
    return
  }

  if (method === "tools/call") {
    const toolName = message.params?.name
    const toolArgs = message.params?.arguments
    try {
      const result = await callTool(toolName, toolArgs)
      send({ jsonrpc: "2.0", id, result })
    } catch (error) {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
        },
      })
    }
    return
  }

  if (!isNotification) {
    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${String(method)}` },
    })
  }
}

export function startStdioServer() {
  let buffer = ""
  process.stdin.setEncoding("utf8")
  process.stdin.on("data", (chunk) => {
    buffer += chunk
    for (;;) {
      const idx = buffer.indexOf("\n")
      if (idx === -1) break
      const line = buffer.slice(0, idx).replace(/\r$/, "").trim()
      buffer = buffer.slice(idx + 1)
      if (!line) continue
      try {
        const parsed = JSON.parse(line)
        void handleMessage(parsed)
      } catch {
        send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })
      }
    }
  })
  process.stdin.on("end", () => process.exit(0))
  process.stdin.resume()
}

if (import.meta.main || (process.argv[1] && process.argv[1].endsWith("mcp-server.mjs"))) {
  startStdioServer()
}
