import { formatMarkdownReport, runAssessment } from "./assess.mjs"
import { inspectDnsAndProxy } from "./dns-proxy.mjs"
import { inspectLocal } from "./local.mjs"
import { probeConnectivity } from "./probe.mjs"
import { inspectVpn } from "./vpn.mjs"

function parseArgs(argv) {
  const options = {
    section: "all",
    format: "markdown",
    includeExternal: true,
    includePorts: true,
    targets: [],
    timeoutMs: 4000,
    help: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--help" || arg === "-h") options.help = true
    else if (arg === "--json") options.format = "json"
    else if (arg === "--markdown") options.format = "markdown"
    else if (arg === "--no-external") options.includeExternal = false
    else if (arg === "--no-ports") options.includePorts = false
    else if (arg === "--section" && argv[i + 1]) options.section = argv[++i]
    else if (arg === "--target" && argv[i + 1]) options.targets.push(argv[++i])
    else if (arg === "--timeout" && argv[i + 1]) options.timeoutMs = Number(argv[++i])
  }
  return options
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    process.stdout.write(
      [
        "Usage: assess [--json|--markdown] [--section all|vpn|local|dns-proxy|probe] [--no-external] [--no-ports] [--target <host_or_url>] [--timeout <ms>]",
      ].join("\n") + "\n",
    )
    return
  }

  if (options.section === "local") {
    const local = await inspectLocal({ includePorts: options.includePorts, timeoutMs: options.timeoutMs })
    const { rawRoutes: _rawRoutes, ...compact } = local
    process.stdout.write(JSON.stringify(compact, null, 2) + "\n")
    return
  }

  if (options.section === "vpn") {
    const local = await inspectLocal({ includePorts: false, timeoutMs: options.timeoutMs })
    const vpn = await inspectVpn(local, { timeoutMs: options.timeoutMs })
    process.stdout.write(JSON.stringify(vpn, null, 2) + "\n")
    return
  }

  if (options.section === "dns-proxy") {
    const dnsProxy = await inspectDnsAndProxy({ timeoutMs: options.timeoutMs })
    process.stdout.write(JSON.stringify(dnsProxy, null, 2) + "\n")
    return
  }

  if (options.section === "probe") {
    const local = await inspectLocal({ includePorts: false, timeoutMs: options.timeoutMs })
    const dnsProxy = await inspectDnsAndProxy({ timeoutMs: options.timeoutMs })
    const fallbackProxy = dnsProxy.systemProxy.https ?? dnsProxy.systemProxy.http
    const probe = await probeConnectivity({
      includeExternal: options.includeExternal,
      targets: options.targets,
      gatewayIp: local.primaryDefault?.gateway,
      proxyEndpoint:
        dnsProxy.envProxy.parsedEndpoints[0] ??
        (fallbackProxy ? { protocol: "http", host: fallbackProxy.host, port: fallbackProxy.port } : undefined),
      timeoutMs: options.timeoutMs,
    })
    process.stdout.write(JSON.stringify(probe, null, 2) + "\n")
    return
  }

  const report = await runAssessment({
    includeExternal: options.includeExternal,
    includePorts: options.includePorts,
    targets: options.targets,
    timeoutMs: options.timeoutMs,
  })
  const output = options.format === "json" ? JSON.stringify(report, null, 2) : formatMarkdownReport(report)
  process.stdout.write(output + "\n")
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})
