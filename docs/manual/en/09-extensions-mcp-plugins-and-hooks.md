[Manual Home](../README.md) | [简体中文版](../zh/09-extensions-mcp-plugins-and-hooks.md) | [← Previous: Safety, Permissions & Sandbox](08-safety-permissions-and-sandbox.md) | [Next: Config, CLI & Troubleshooting →](10-configuration-cli-and-troubleshooting.md)

# Chapter 9: Plugins, MCP, Hooks, LSP & Editors

## 9.1 Core Extension Concepts

| Concept | What it provides |
| --- | --- |
| **Plugin** | A bundle packaging skills, slash commands, agents, MCP servers, LSP servers, and hooks into one installable unit |
| **MCP** *(Model Context Protocol)* | Standard interface connecting Apexo to external tools and live data (databases, browsers, Figma, Sentry, GitHub, local utilities) |
| **Hooks** | Local scripts or HTTPS webhooks triggered automatically before/after tool runs, prompts, compaction, or session stop |
| **LSP** *(Language Server Protocol)* | Language server integration giving Apexo real type errors, "go to definition", and "find references" |
| **ACP** *(Agent Client Protocol)* | Protocol allowing editors like **Zed** to integrate with Apexo natively |

---

## 9.2 Plugins Marketplace (`/plugins`)

Apexo includes a built-in **Plugins Storefront** pre-wired to two curated catalogs:
1. **Official (xAI):** `xai-org/plugin-marketplace`
2. **Apexo Skills Catalog:** `cluster1900/apexo-skills`
*(You can also add your own Git repo or local folder as a custom plugin source!)*

### Managing Plugins Visually (Desktop App)
Open **Home → Plugins**, **Settings → Plugins**, Command Palette → **Plugins**, or type `/plugins`:
1. **Discover tab:** Search and browse available plugins (with README previews and localized Chinese descriptions for popular plugins).
2. Click **Install** and review the **Trust confirmation** dialog (downloading alone never runs code until you confirm trust).
3. **Important final step for already-open projects:** Click **Apply to this project** so the newly installed plugin activates cleanly without interrupting running turns.
4. **Installed tab:** Enable, disable, update, or uninstall (with an option to **Keep data**).
5. **Sources tab:** Refresh catalogs or click **Install your own** from any Git URL or local path.

### Managing Plugins in TUI & CLI
- **TUI (`/plugins`):** `r` refresh · `/` search · `i` install · `d` download · `Space` enable/disable · `u` update · `x` uninstall · `l` apply to project.
- **CLI:**
  ```bash
  apexo plugins refresh
  apexo plugins list
  apexo plugins details <plugin-id>
  apexo plugins install <plugin-id> --trust
  apexo plugins enable <plugin-id>
  apexo plugins disable <plugin-id>
  apexo plugins uninstall <plugin-id>
  apexo plugins add-source <git-url-or-local-path>
  ```
- **npm Plugins:** You can also install an npm plugin directly with `apexo plug <npm-package>` (add `-g` for global).

---

## 9.3 First-Party & Built-In Plugins

### 1. `network-assessment` — Read-Only Network, VPN & Proxy Diagnostics
Great when *"my internet works in Chrome, why is my terminal / git / npm failing?"*

- **Strictly read-only** and **automatically redacts** proxy/CLI credentials.
- Runs with zero external dependencies on macOS, Linux, and Windows.
- **How to install:** Install **`network-assessment`** from **Apexo Skills Catalog** in `/plugins` → confirm trust → **Apply to this project**.
- **How to use:**
  - Run the bundled slash command right in chat:
    ```text
    /network-assessment:assess
    /network-assessment:assess api.github.com
    ```
  - Includes 5 specialized tools (`assess_all`, `inspect_vpn`, `inspect_local`, `inspect_dns_proxy`, `probe_connectivity`) that detect split/full VPN tunnels, Fake-IP TUN adapters, `/etc/hosts`, GUI-vs-CLI proxy mismatches, direct-vs-proxy public IP, and corporate SSL-inspection certificates!

### 2. `computer-use` — Local macOS Desktop Automation *(macOS 13+)*
Lets Apexo observe and interact with native macOS desktop applications completely locally (powered by `agent-desktop`, **no cloud account or OAuth required**).

- **Setup checklist (follow every step!):**
  1. Install **`computer-use`** from **Apexo Skills Catalog** in `/plugins` and confirm trust.
  2. **Apply the bundled safety permission profile** (`permissions.json` for Native V2 or `permissions-v1.json` for Desktop/V1) before enabling—this denies dangerous system-wide actions by default and puts safe interactive UI steps on `ask`.
  3. Grant macOS **Accessibility** (for the specific app launching Apexo—your Terminal and Desktop App are separate!) and **Screen Recording** (for screenshots) in **macOS System Settings → Privacy & Security**.
  4. Click **Apply to this project**, load the `computer-use:computer-use` skill, and start by checking `desktop_status` / `desktop_permissions`.

> [!CAUTION]
> **Critical Safety Rules for `computer-use`:**
> - Run **only one desktop automation task at a time**—never run parallel or scheduled `/loop` desktop tasks.
> - **Never use it with passwords, banking apps, or secrets** (typed text can appear in command history and screenshots are sent to your AI provider).
> - Clicking Stop cannot undo a mouse click or keystroke that already happened—watch closely!

### 3. `local-qwen` — Local Qwen 0.8B Edge Accelerator
Built directly into Apexo (covered in [Chapter 2.5](02-providers-and-models.md#local-qwen)). Run `/local-qwen` or `apexo local-qwen status` to offload small-model titles, JSON repair, noisy shell log compression (>4,000 chars), prompt triage, and read-only permission explanations to a tiny local model at zero API cost!

---

## 9.4 MCP Servers (Connecting External Tools & Live Data)

### Adding an MCP Server
- **Desktop App (Recommended):**
  1. Open **Settings (`Cmd/Ctrl+,`) → MCP** (or type `/mcp`).
  2. Click **`+ MCP`**, choose **Local** (command on your computer) or **Remote** (HTTP/SSE URL), fill in the name and command/URL, and save.
  3. Use the inline buttons to **Connect**, **Disconnect**, **Retry**, or **Authenticate** (if the remote server requires OAuth—Apexo opens your browser cleanly with local PKCE verification!).
- **CLI:**
  ```bash
  apexo mcp list
  apexo mcp add my-server -- npx -y @modelcontextprotocol/server-filesystem /path
  apexo mcp add remote-tool --url https://mcp.example.com/mcp
  apexo mcp auth remote-tool
  apexo mcp remove my-server
  ```
- **TUI:** Type `/mcps` (or `/mcp`) to view server status, tool counts, and press `Space` to toggle servers on/off.

### Smart MCP Features You Should Know
- **Attaching MCP Resources (`/resources`):** Click **MCP resources** in Desktop or run `/resources` in TUI to attach documents, tickets, PDFs, or images straight from connected MCP servers into your prompt.
- **Typed Interactive Forms (MCP Elicitation):** When an MCP tool needs extra structured inputs from you mid-task (like dropdowns, checkboxes, or numbers), Apexo pauses and shows a clean **MCP Form Dock**—you fill it in and click **Submit**, **Decline**, or **Cancel** (never enter secrets!).
- **Large Tool Catalogs (`defer_tools` & `codemode`):** If an MCP server exposes dozens of tools, set `"defer_tools": true` on that server in `apexo.jsonc` so Apexo searches and loads tools only on demand (saving huge amounts of context tokens!), or `"codemode": true` to batch tool calls cleanly.

---

## 9.5 Lifecycle Hooks (`/hooks`)

Hooks let advanced users and teams run custom shell scripts (`command`) or HTTPS webhooks (`http`) automatically at up to **15 lifecycle events**:
`SessionStart`, `SessionEnd`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PreCompact`, `PostCompact`, `Stop`, `StopFailure`, `StopCancelled`, `PermissionDenied`, `Notification`, `SubagentStart`, and `SubagentStop`.

Common real-world uses:
- Run a formatter or linter automatically after every file edit (`PostToolUse`).
- Block forbidden tool inputs (`PreToolUse` returning exit code `2` or deny JSON).
- Send a Slack/desktop notification when a long session finishes (`Stop` / `Notification`).

Open **`/hooks`** anytime to inspect active hook sources, events, and matchers, reload hooks mid-session, or manage **Repository Hook Trust** (Chapter 8.5).

---

## 9.6 LSP Code Intelligence

Apexo can connect to standard **Language Servers (LSP)** over stdio (TypeScript, Python, Rust, Go, etc.) so that:
1. Every time Apexo edits a file (`write`, `edit`, `apply_patch`), it automatically receives real compiler/type errors (`<lsp-diagnostics>`) and fixes them immediately!
2. Apexo can run 6 read-only navigation queries (`goToDefinition`, `findReferences`, `hover`, `goToImplementation`, `documentSymbol`, `workspaceSymbol`).

Check active language servers via **`/status`** (TUI) or the top-right **Status** popover → **LSP** tab (Desktop). Configure custom LSP servers or disable LSP under `"lsp"` in `apexo.jsonc` (`"lsp": false` turns it off).

---

## 9.7 Connecting Editors (ACP) & Importing Claude Settings

### Using Apexo Inside Editors Like Zed (`apexo acp`)
Apexo implements the **Agent Client Protocol (ACP)** over stdio:
```bash
apexo acp --cwd /path/to/your/project
```
Configure `apexo acp` in any ACP-compatible editor (such as Zed). When connected to a supported editor, Apexo even detects your currently open file and selected lines (`file.ts#10-20`) automatically!

### Migrating from Claude Code (`/import-claude`)
Already have rules, MCP servers, hooks, or permissions configured in `~/.claude`?
Type **`/import-claude`** in the TUI or Desktop App! Apexo previews every item it finds (**Permissions**, **Environment variables**, **MCP servers**, **Hooks**, and **Rule paths**) with checkboxes so you can selectively import only what you want into your global Apexo configuration.

---

[Manual Home](../README.md) | [简体中文版](../zh/09-extensions-mcp-plugins-and-hooks.md) | [← Previous: Safety, Permissions & Sandbox](08-safety-permissions-and-sandbox.md) | [Next: Chapter 10 — Config, CLI & Troubleshooting →](10-configuration-cli-and-troubleshooting.md)
