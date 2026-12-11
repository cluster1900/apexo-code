[Manual Home](../README.md) | [简体中文版](../zh/08-safety-permissions-and-sandbox.md) | [← Previous: Memory & Project Context](07-memory-and-project-context.md) | [Next: Plugins, MCP, Hooks & Editors →](09-extensions-mcp-plugins-and-hooks.md)

# Chapter 8: Safety, Permissions, Auto-Review & Command Sandbox

## 8.1 Two Layers of Safety

Apexo protects your workspace with **two independent safety layers**:

```mermaid
flowchart LR
    Action["AI wants to read/edit a file\nor run a shell command"] --> Layer1["Layer 1: Permission System\n(Asks you, Auto-reviews, or Follows your rules)"]
    Layer1 -->|"Allowed"| Layer2["Layer 2: OS Command Sandbox\n(macOS Seatbelt / Linux bwrap kernel confinement)"]
    Layer1 -->|"Denied"| Blocked["Blocked safely!"]
    Layer2 -->|"Inside allowed rules"| Run["Executes safely"]
    Layer2 -->|"Tries forbidden write/network"| OSBlock["Blocked by OS kernel!"]
```

1. **Layer 1 — Permissions (Always On):** Controls *whether* Apexo is allowed to call a tool (for example, asking before reading `.env` secrets, accessing folders outside your project, or running shell commands).
2. **Layer 2 — Native OS Command Sandbox (Optional, Recommended for Untrusted Repos):** Uses your operating system's own kernel security (**macOS Seatbelt** or **Linux Bubblewrap `bwrap`**) to physically confine writes and network access—even if a command tries to misbehave!

---

## 8.2 The Three Permission Modes

You can switch modes anytime with **`Shift+Tab`** in the TUI, or using slash commands:

| Mode | How to turn on | How it behaves | Best for |
| --- | --- | --- | --- |
| **1. Normal (Manual Ask)** *(Default)* | Default mode | Prompts you whenever a tool rule says `ask` (e.g., `.env` files, external directories, risky commands). | **Recommended default** and sensitive projects |
| **2. Contextual Auto-Review** | `/auto` | A backend AI safety reviewer checks plain single-command shell calls against your **last 5 verified human messages**—auto-approving clearly authorized one-off actions while escalating anything risky, compound, or ambiguous back to you! | Faster everyday work with a real safety net |
| **3. Always-Approve** | `/always-approve` or `Ctrl+O` *(TUI)* / **Auto-accept permissions** *(Desktop Settings)* | Automatically approves tool prompts without pausing. | Throwaway sandboxes or tightly confined containers only |

### Why Contextual Auto-Review (`/auto`) Is Smarter Than Blind Auto-Approve
- It **only** reads verified human instructions (never untrusted web pages, tool outputs, or MCP data—protecting against prompt injection!).
- It **never** creates permanent `"always"` rules—every approval is single-use (`allow_once`).
- It **fails closed** (asks you manually!) on complex/chained shell scripts, `sudo`, shell wrappers, custom Git env vars, timeouts, or if `HEAD` changed mid-review.
- It automatically resets back to **Normal (Manual)** whenever the backend restarts, and you can still click **Deny** manually while a review is in progress.

---

## 8.3 Responding to Permission Prompts & Custom Rules

When the **Permission required** prompt appears:
- **Allow once:** Approve just this one action.
- **Allow always:** Remember this approval for matching future actions.
  - Look for **← Narrower** / **Wider →** (arrow keys or buttons) to pick exactly how narrow or broad the saved pattern should be!
- **Deny (`Esc`):** Block the action completely—Apexo adapts and asks how you'd like to proceed instead.

### Writing Custom Permission Rules in `apexo.jsonc`
You can permanently allow or forbid specific tools or patterns in `apexo.jsonc` (**last matching rule wins**):

```jsonc
{
  "permission": {
    "bash": {
      "*": "ask",
      "git status*": "allow",
      "npm test*": "allow",
      "rm -rf *": "deny",
    },
    "read": {
      "*": "allow",
      "*.env": "deny",
      "*.env.*": "deny",
      "*.env.example": "allow",
    },
  },
}
```

> [!TIP]
> **Test your permission rules safely without running anything!**
> Run `apexo doctor --check-command "git push --force"` in your terminal to see how Apexo classifies that command before ever running it!

### Built-In Environment Variable Scrubbing
By default (`toolset.bash.scrub_env: true`), Apexo strips sensitive secret environment variables from shell tool subprocesses unless explicitly allowed in `toolset.bash.env_allow`.

---

## 8.4 Native OS Command Sandbox (`/sandbox` & `apexo sandbox`)

Want hard operating-system boundaries—especially when working on unfamiliar open-source projects or running untrusted build scripts?

Apexo's sandbox confines **both** shell subprocesses (via macOS `/usr/bin/sandbox-exec` Seatbelt or Linux `bwrap`) **and** Apexo's own built-in tools (`read`, `write`, `edit`, `apply_patch`, `glob`, `grep`, `webfetch`, `websearch`, `lsp`, `mcp`).

### Built-In Sandbox Profiles

| Profile | File Reads | File Writes | Network Access | When to use |
| --- | --- | --- | --- | --- |
| **`off`** *(Default)* | Normal host access | Normal host access | Normal | Everyday trusted personal projects |
| **`workspace`** | Host read access | **Only** inside your project folder + private temp dir | **Blocked (`off`)** | Best all-around safety for coding |
| **`read-only`** | Host read access | Private temp dir **only** (zero project edits!) | **Blocked (`off`)** | Safely exploring or auditing unfamiliar repos |
| **`strict`** | Project folder + essential OS runtime dirs only | Private temp dir (+ configured paths) | **Blocked (`off`)** | Maximum isolation |
| **`devbox`** | Host read access | Project folder + private temp dir | **Unrestricted** | Coding tasks that need package downloads (`npm install`, etc.) |

### Protected Control Files (Always Write-Protected in Confined Profiles!)
Whenever a confined sandbox profile is active, Apexo **always blocks writes** to sensitive control files—even inside your workspace:
`.git`, `.env`, `.env.*`, `apexo.json`, `apexo.jsonc`, `.apexo/sandbox.toml`, `.grok/sandbox.toml`, `.grok/hooks`, `.claude/settings*.json`, and `.cursor/hooks.json` (plus symlink targets!).

### How to Use the Sandbox
- **Launch a sandboxed session:**
  ```bash
  apexo --sandbox workspace
  apexo run --sandbox read-only "Audit this repository for security issues"
  ```
- **Inspect or set for new sessions inside chat:**
  - Type **`/sandbox`** (or click **Command sandbox** in Desktop) to inspect OS sandbox readiness and active policy.
  - Type **`/sandbox workspace`** (in native session mode) to set the sandbox profile for new sessions.
  - *(Note: Once a session starts, its sandbox policy is locked/immutable so nothing inside the session can weaken it!)*
- **Run any standalone command inside Apexo's sandbox:**
  ```bash
  # Run tests with no internet access and writes confined to workspace
  apexo sandbox --profile workspace -- npm test

  # Allow outbound HTTPS to only one specific domain (routed via local domain-filtering proxy)
  apexo sandbox --profile workspace --allow-domain registry.npmjs.org -- npm install
  ```
- **Custom project sandbox profiles (`.apexo/sandbox.toml`):**
  Running `apexo init` scaffolds `.apexo/sandbox.toml` automatically (including ready-made `pkg-install` and `ci-verify` profiles). Deny rules are strictly tighten-only across layers.

---

## 8.5 Repository Hook Trust (Safe Cloning of Untrusted Projects)

A Git repository you download from the internet could include hook configuration files (Chapter 9) designed to run shell commands on events like `SessionStart` or `PreToolUse`.

**Apexo protects you automatically:**
- **Project/repository hooks NEVER execute until you explicitly trust that repository** inside the **`/hooks`** panel!
- Trust applies strictly to that exact repository root (not parent folders, nested repos, or linked worktrees).
- You can revoke trust anytime inside `/hooks` (`t` in TUI), immediately blocking all future hook runs from that repository.

> [!CAUTION]
> **General Safety Guidelines:**
> Never trust repository hooks from unknown repos without reading the hook files first, never paste passwords or API secrets into untrusted MCP forms or screenshots sent to cloud providers, and keep Git initialized (`git init`) so every change is easy to inspect and undo.

---

[Manual Home](../README.md) | [简体中文版](../zh/08-safety-permissions-and-sandbox.md) | [← Previous: Memory & Project Context](07-memory-and-project-context.md) | [Next: Chapter 9 — Plugins, MCP, Hooks & Editors →](09-extensions-mcp-plugins-and-hooks.md)
