---
name: network-assessment
description: Assess and document local network topology, intranet routes, extranet reachability, active and configured VPN/ZTNA/proxy tunnels, DNS/split-DNS, proxy consistency, and TLS inspection for Dev and Ops troubleshooting. Use when asked to inspect, audit, map, or diagnose local network, intranet/extranet, VPN status, proxy conflicts, DNS issues, or endpoint connectivity.
---

Assess the local machine's complete network environment — **intranet, extranet, VPN/ZTNA tunnels, DNS, proxy, and reachability** — in a strictly **read-only** workflow designed for Ops and Dev engineers. This skill is self-contained; do not read external files under the plugin install directory.

## Tool discovery & execution

Prefer the installed MCP tools from `network-assessment:network`:

- `assess_all` — Complete structured assessment (interfaces, routes, gateways, ARP, listeners, VPN/ZTNA/TUN, DNS/split-DNS, `/etc/hosts`, OS & shell proxy, gateway + extranet + egress probes, custom targets, and automated findings) in **one call**.
- `inspect_vpn` — Focused deep dive on VPN/ZTNA clients, active vs idle OS tunnels (`utun`/`tun`/`wg`), full-tunnel vs split-tunnel routing, Fake-IP TUN takeover (`198.18.0.0/15`), SSH tunnels, and OS VPN profiles.
- `inspect_local` — Interfaces, IPv4/IPv6 addresses, hardware ports, default gateways, RFC1918/intranet routes, ARP neighbors, and listening sockets.
- `inspect_dns_proxy` — System DNS, split-DNS rules, custom `/etc/hosts`, OS system proxy, credential-redacted shell proxy env vars, proxy TCP liveness, and GUI-vs-CLI proxy consistency.
- `probe_connectivity` — Gateway ping, DNS resolution & OS route interface lookup, domestic + global HTTPS/TLS probes, direct-vs-proxy egress IPv4/IPv6 comparison, SSL-inspection CA detection, and custom intranet/extranet target probes.

If tools are deferred in the current session, call `search_tool` with keywords such as `network-assessment assess_all` and invoke the returned name via `use_tool`. If tools are exposed directly, call their displayed names.

**CLI fallback:** If the MCP server is unavailable or disconnected, report the MCP status briefly and run the bundled read-only collector directly via shell:

```sh
"${CLAUDE_PLUGIN_ROOT}/bin/assess" --json
```

Pass `--no-external` for offline/intranet-only environments or `--target <host_or_url>` (repeatable) to probe specific internal or external endpoints.

## Assessment workflow

1. **Avoid redundant calls:** For general network/VPN assessment requests, call `assess_all` **once** (pass `targets` whenever the user names specific intranet services, domains, API gateways, or `host:port` endpoints). Because `assess_all` already returns local, VPN, DNS/proxy, extranet, and custom-target probe data, do **not** call the four sub-tools redundantly afterwards unless the user explicitly asks to probe additional targets or re-check one specific subsystem. For narrow questions (e.g. "only check VPN" or "probe these two endpoints"), call the matching focused tool directly.
2. **Analyze VPN accurately (avoid false positives):**
   - Separate **actively routing VPN/tunnel interfaces** (routable IPv4/IPv6 or non-link-local unicast routes) from **idle link-local-only OS tunnels** (such as macOS system `utun*` interfaces that only have `fe80::` and scoped routes).
   - Separate **actively connected VPN/ZTNA clients** (e.g., SecureLink, Feilian/Corplink, Sangfor aTrust/EasyConnect, Cisco, GlobalProtect, FortiClient, Tailscale, WireGuard, OpenVPN, WARP, ZeroTier, Clash/Mihomo/sing-box/Surge TUN) from **background helper services** (`background-helper-only`, e.g., `clash-verge-service` running while proxy/TUN is off) and **configured/inactive/invalid OS VPN profiles**.
   - State explicitly whether each active tunnel is **Full-Tunnel** (`default` / `0.0.0.0/0` or `0.0.0.0/1` + `128.0.0.0/1`), **Split-Tunnel** (specific intranet CIDRs and/or `/32` host routes), or **Fake-IP Proxy TUN** (`198.18.0.0/15`).
3. **Separate Intranet vs Extranet paths:**
   - **Intranet:** Active physical/Wi-Fi interfaces, IPv4/IPv6 subnets, default gateway + ARP reachability, RFC1918/CGNAT routes, split-DNS / internal search domains, local `127.0.0.1` DNS forwarders, `/etc/hosts` custom overrides, and listening local proxy/service ports.
   - **Extranet:** Direct egress IPv4/IPv6 (and ISP/ASN/country when available), proxy egress IPv4 when a proxy is configured, domestic vs global HTTPS/TLS probe status and latency, route interface used per target (direct NIC vs VPN/TUN), upstream transparent Fake-IP LAN gateway (`198.18.x.x` routed via physical NIC), and suspected corporate SSL-inspection / MITM root CAs.
4. **Cross-check Dev/Ops pitfalls:**
   - OS system proxy enabled while shell `HTTP_PROXY`/`HTTPS_PROXY` are unset (GUI works, CLI fails) — or vice versa.
   - Configured proxy port unreachable/dead.
   - Missing `NO_PROXY` coverage for `localhost`, `127.0.0.1`, RFC1918 CIDRs, or corporate domains.
   - Multiple active tunnels or Fake-IP TUN conflicting with corporate VPN/ZTNA split-DNS.
   - `NODE_TLS_REJECT_UNAUTHORIZED=0` or missing `NODE_EXTRA_CA_CERTS` / `SSL_CERT_FILE` under corporate SSL inspection.

## Report structure

Match the user's language (Chinese or English), quote only observed tool facts, and organize full assessments into six concise sections:

1. **Executive Summary** — Host/OS, uplink & default gateway, VPN status & mode, OS/shell proxy status, direct/proxy egress IPv4/IPv6, and top risk badges.
2. **VPN & Tunnel Deep Dive** — Table of active tunnels (interface, mode, virtual IP, peer/gateway, MTU, route counts), detected clients by state (`active` / `background-helper-only` / `running-no-active-tunnel`), OS VPN profiles, SSH tunnels, and filtered idle OS tunnel count.
3. **Local & Intranet Environment** — Active interfaces table, route counts (default / intranet RFC1918 / tunnel / Fake-IP), gateway ARP/ICMP status, and local listeners (proxy port candidates & non-loopback services).
4. **DNS & Proxy Configuration** — Primary nameservers, local DNS forwarder status, search & split-DNS domains, `/etc/hosts` custom count, OS system proxy, redacted shell proxy & TLS CA env vars, `NO_PROXY`, and proxy TCP liveness.
5. **Extranet & Target Connectivity Matrix** — Direct vs proxy egress comparison plus table of built-in and custom probed endpoints (status/HTTP code, latency, OS route interface, resolved IP / Fake-IP, TLS issuer / SSL-inspection flag).
6. **Findings & Actionable Recommendations (Ops / Dev)** — Grouped by severity (`ERROR` -> `WARN` -> `INFO`) with evidence and concrete read-only/next-step advice.

## Safety & privacy rules

- **Strictly read-only:** Never alter routes, DNS settings, `/etc/hosts`, VPN connections, proxies, firewall rules, or running daemons during an assessment. Provide copy-pasteable commands only as recommendations.
- **Redact secrets:** Never output proxy credentials, API keys, bearer tokens, VPN pre-shared keys, private keys, or sensitive environment variables. Keep credentials redacted in custom URLs.
- **Explain unreachable probes accurately:** Distinguish DNS resolution failure, TCP timeout/refused, TLS certificate error, proxy `CONNECT` failure, and HTTP 4xx/5xx (HTTP 401/403/404 from an API gateway still proves network/TLS reachability).
