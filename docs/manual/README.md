<p align="center">
  <img src="../assets/apexo-wordmark.png" alt="Apexo" width="320">
</p>
<p align="center">
  <b>Apexo User Manual</b>
</p>
<p align="center">
  <a href="../../README.md">← Back to README</a> |
  <b>English</b> |
  <a href="README.zh.md">简体中文</a>
</p>

---

This manual covers installing Apexo, connecting AI models, everyday Desktop App and Terminal UI (TUI) workflows, autonomous features, permissions, sandboxes, and extensions.

> [!TIP]
> Prefer a graphical interface? Start with the **Apexo Desktop App** — install, launch, click **Connect provider**, and begin working without opening a terminal.

---

## Reading Paths

| Goal | Suggested chapters |
| --- | --- |
| **First-time setup (Desktop App)** | [Chapter 1](en/01-getting-started.md) → [Chapter 2](en/02-providers-and-models.md) → [Chapter 3](en/03-desktop-and-web-guide.md) (see [Glossary](en/10-configuration-cli-and-troubleshooting.md#beginner-glossary) for unfamiliar terms) |
| **Terminal (TUI) workflow** | [Chapter 1](en/01-getting-started.md) → [Chapter 2](en/02-providers-and-models.md) → [Chapter 4](en/04-terminal-and-daily-workflow.md) → [Chapter 5](en/05-sessions-agents-and-planning.md) |
| **Automation & project memory** | [Chapter 6: Autonomous Features](en/06-autonomous-features.md) and [Chapter 7: Memory & `AGENTS.md`](en/07-memory-and-project-context.md) |
| **Security, sandboxing & extensions** | [Chapter 8: Safety, Permissions & Sandbox](en/08-safety-permissions-and-sandbox.md) and [Chapter 9: Plugins, MCP, Hooks & Editors](en/09-extensions-mcp-plugins-and-hooks.md) |
| **Command reference & troubleshooting** | [Chapter 10: Configuration, Reference & Troubleshooting](en/10-configuration-cli-and-troubleshooting.md) |

---

## Table of Contents

### Part I — Getting Started

| Chapter | Topic | Summary |
| --- | --- | --- |
| **[01. Getting Started](en/01-getting-started.md)** | Overview, installation & first launch | How Apexo works locally, choosing Desktop vs. TUI, installing on macOS/Windows/Linux, and running your first task |
| **[02. Connecting AI Models](en/02-providers-and-models.md)** | Providers, login & model selection | Connecting Google Antigravity, xAI Grok, Gemini, OpenAI, Anthropic, DeepSeek, Ollama/custom endpoints, and Local Qwen 0.8B |
| **[03. Desktop App Guide](en/03-desktop-and-web-guide.md)** | Desktop interface walkthrough | Languages & themes, Projects & Sessions, tabs & multiple windows, attachments, interactive docks, diff review, integrated terminal, and WSL |

### Part II — Everyday Workflows

| Chapter | Topic | Summary |
| --- | --- | --- |
| **[04. Terminal UI (TUI) & Everyday Workflows](en/04-terminal-and-daily-workflow.md)** | Terminal interface | Starting `apexo`, `@` file/line mentions, `!` shell mode, `/` Tab completion, display modes, `/diff`, themes, and shortcuts |
| **[05. Sessions, Agents & Plan Mode](en/05-sessions-agents-and-planning.md)** | Sessions & AI roles | Steer vs. Queue, interrupting (`Esc` twice), Undo/Redo/Timeline/Fork/Compact/Export, Agent Dashboard (`Ctrl+\`), built-in agents, and Plan Mode |

### Part III — Automation, Context & Safety

| Chapter | Topic | Summary |
| --- | --- | --- |
| **[06. Autonomous Features](en/06-autonomous-features.md)** | Goals, Workflows, Reviews, Tasks & `/btw` | Using `/goal`, `/workflow`, `/deep-research`, `/review`, `/tasks`, `/loop`, and `/btw` |
| **[07. Memory & Project Context](en/07-memory-and-project-context.md)** | Rules & persistent memory | Context windows, `AGENTS.md` with `/init`, persistent Memory (`/memory`, `/remember`, `/flush`, `/dream`), `@` references, and `.apexo/` customization |
| **[08. Safety, Permissions & Sandbox](en/08-safety-permissions-and-sandbox.md)** | Controls & confinement | Normal Ask vs. Auto-Review (`/auto`) vs. Always-Approve (`Ctrl+O`), approval scopes, OS Command Sandbox (`/sandbox`), and Repository Hook Trust |

### Part IV — Extensions & Reference

| Chapter | Topic | Summary |
| --- | --- | --- |
| **[09. Plugins, MCP, Hooks & Editors](en/09-extensions-mcp-plugins-and-hooks.md)** | Extending Apexo | Plugins Marketplace, Computer Use (macOS), Network Assessment, Local Qwen 0.8B, MCP & forms, Hooks, LSP, ACP, and `/import-claude` |
| **[10. Configuration, Reference & Troubleshooting](en/10-configuration-cli-and-troubleshooting.md)** | Reference, FAQ & Glossary | Starter `apexo.jsonc` & `tui.json`, CLI & slash command tables, environment variables, `apexo doctor`, FAQ, and Glossary |

---

## Quick Cheat Sheet

- **Open Desktop App:** Launch **Apexo** → click **Connect provider** → type your request → press `Enter`.
- **Open Terminal UI (TUI):** Run `apexo` inside any project folder.
- **Open Command Palette:** `Cmd+K` (macOS Desktop), `Ctrl+K` (Windows/Linux Desktop), or `Ctrl+P` (TUI).
- **Point to a file:** Type `@` and pick a file (or drag & drop a file/screenshot into the input box).
- **Run a quick shell command:** Type `!` at the start of the TUI input (or switch to Shell mode in Desktop).
- **Ask a quick side question without interrupting:** Type `/btw your question`.
- **Stop mid-task:** Press `Esc` twice quickly (TUI) or click Stop (Desktop).
- **Undo the last change:** Type `/undo`.
- **Open interactive help anytime:** Type `/tutorial` or `/help` (or press `F1` in Desktop).

---

<p align="center">
  <a href="en/01-getting-started.md">Start with Chapter 1: Getting Started →</a>
</p>
