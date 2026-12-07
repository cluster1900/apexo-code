---
description: Run a comprehensive read-only assessment of local intranet, extranet, VPN/ZTNA tunnels, DNS, and proxy environment for Dev/Ops.
---

Load the `network-assessment:network-assessment` skill and run a complete local network environment assessment.

If the user provided arguments (`$ARGUMENTS`), treat any URLs, hostnames, or `host:port` values as custom probe targets (`targets`), and honor any scope notes (for example, intranet-only / `--no-external` or VPN-only focus).

Use the installed `network-assessment:network` MCP tools (prefer a single `assess_all` call for a full assessment, falling back to `"${CLAUDE_PLUGIN_ROOT}/bin/assess" --json` only if MCP tools are unavailable). Present a clear, well-structured Ops/Dev report covering:
1. Executive summary & health verdict
2. VPN / ZTNA / Proxy-TUN status (active vs idle/configured, full-tunnel vs split-tunnel, routed prefixes, DNS override)
3. Local & intranet topology (interfaces, gateways, RFC1918 routes, ARP, local listeners)
4. DNS, split-DNS, `/etc/hosts`, OS proxy vs shell proxy consistency
5. Extranet & custom target connectivity, egress IPv4/IPv6, route interface, and TLS inspection findings
6. Actionable recommendations for any detected issues
