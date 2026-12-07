# Network Assessment for Apexo

Read-only local network, intranet, extranet, VPN/ZTNA, DNS, and proxy assessment plugin for Dev and Ops engineers.

Zero external runtime dependencies: runs directly with Bun or Node.js (>= 18) on macOS and Linux via the bundled POSIX launchers (`bin/mcp`, `bin/assess`). Windows users can run `node lib/cli.mjs` directly.

## Install from the Plugins Market (Recommended)

`network-assessment` is published in the built-in **Apexo Skills Catalog**, so you can install it directly like any other plugin without manual CLI paths:

- **Desktop**: Open **Plugins** from the sidebar (or `Cmd+K` / `Ctrl+K` → **Plugins**), search for `network-assessment`, click **Install**, confirm trust, and click **Apply to this project**.
- **CLI / TUI**: Run `/plugins` in any Apexo terminal session, search `/` for `network-assessment`, press `i` then `y` to install, and press `l` to apply.

> Advanced / local development only: you can also install directly from a local checkout with `apexo plugins install --source /path/to/plugins/network-assessment --trust`.

## Included components

- **Skill**: `network-assessment:network-assessment` — structured Dev/Ops network and VPN assessment workflow and report format.
- **Slash Command**: `/network-assessment:assess [optional targets...]` — trigger a full assessment directly.
- **MCP Server**: `network-assessment:network` — 5 read-only, credential-redacted tools:
  - `assess_all`: end-to-end local + intranet + VPN + DNS/proxy + extranet + custom targets + automated findings.
  - `inspect_vpn`: active vs idle tunnels, OS VPN profiles, enterprise ZTNA/VPN/proxy clients, full-tunnel vs split-tunnel, Fake-IP TUN, and SSH tunnels.
  - `inspect_local`: interfaces, hardware ports, IPv4/IPv6, gateways, intranet routes, ARP neighbors, and listening sockets.
  - `inspect_dns_proxy`: system DNS, split-DNS, custom `/etc/hosts`, OS system proxy, redacted shell proxy env vars, proxy TCP liveness, and GUI-vs-CLI consistency.
  - `probe_connectivity`: default gateway ping, DNS + OS route interface lookup, domestic & global HTTPS/TLS probes, direct-vs-proxy public egress IPv4/IPv6, SSL-inspection CA detection, and custom targets.
- **Standalone CLI**: `bin/assess` — run outside Apexo or as a fallback (`bin/assess --markdown`, `bin/assess --json`, `--no-external`, `--target <host_or_url>`).

## Usage

After applying the plugin, type `/network-assessment:assess` (optionally followed by internal or external URLs / `host:port` targets), or simply ask Apexo to assess your local network, intranet/extranet, VPN, DNS, or proxy environment.

## Permissions

All five tools are strictly read-only and redact proxy/CLI credentials automatically. Optional explicit permission profiles are provided in:

- `permissions.json` — Native V2 config (`permissions` and `agents`).
- `permissions-v1.json` — V1 / compatibility config (`permission` and `agent`).

Run `bun run build` inside this directory to regenerate both profiles if the tool list changes.
