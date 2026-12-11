[Manual Home](../README.md) | [简体中文版](../zh/07-memory-and-project-context.md) | [← Previous: Autonomous Features](06-autonomous-features.md) | [Next: Safety, Permissions & Sandbox →](08-safety-permissions-and-sandbox.md)

# Chapter 7: Persistent Memory & Project Context (`AGENTS.md` and `.apexo/`)

## 7.1 Context Window

An AI model's **Context Window** is its active working memory for the current conversation:
- Every message you type, every file Apexo reads, and every command output takes space in the context window.
- When a conversation gets crowded with old logs and unrelated tangents, responses get slower, cost more, and can lose focus.

### Keeping Context Clean
1. **Check desk usage anytime:** Type `/context` (TUI) or click the circular **View context usage** ring (Desktop) to see exactly how much space System prompts, User messages, Assistant replies, and Tool outputs are taking.
2. **Tidy the desk mid-conversation:** Run **`/compact`** (or `Ctrl+X C`). Apexo summarizes older turns into a clean brief and frees up room while keeping your work moving!
3. **Start a fresh session for a brand-new task:** Run `/new` (`Cmd/Ctrl+T`) when switching to an unrelated feature.
4. *(For models with selectable window sizes)* Use `/context-window 256k` (or `500k`, `2M`) to adjust the session's active context limit.

---

## 7.2 Teaching Apexo Your Rules with `AGENTS.md`

Tired of repeating *"Always use TypeScript"*, *"Run `bun test` after edits"*, or *"Write comments in simple English"* in every new conversation?

Put those instructions in a plain Markdown file called **`AGENTS.md`**! Apexo reads it **automatically** every time you start a session.

### Quick Auto-Setup: `/init` or `apexo init`
- **From your terminal:** Run `apexo init` inside your project folder. Apexo detects your stack (JS/TS, Python, Rust, Go) and generates a starter `AGENTS.md` plus `.apexo/sandbox.toml`!
  - Use `apexo init --agents-only` to create only `AGENTS.md`.
- **Inside chat (Desktop / TUI):** Type **`/init`** for an AI-guided setup that inspects your repo and drafts a tailored `AGENTS.md` with you.

### Where Apexo Automatically Looks for Instructions
| Scope | File locations Apexo loads automatically |
| --- | --- |
| **Global (all your projects)** | `~/.config/apexo/AGENTS.md` or `~/.config/apexo/GROK.md` *(and in compatibility mode, `~/.grok/GROK.md` or `~/.claude/CLAUDE.md`)* |
| **Current Project** | `AGENTS.md` or `GROK.md` in your folder and parent folders up to the Git root *(compatibility mode also checks `CLAUDE.md`)* |
| **Rule Files (`.cursor/rules`)** | `.cursor/rules/**/*.{mdc,md}` — rules with `alwaysApply: true` load globally; path-globbed rules inject automatically whenever Apexo reads a matching file! |
| **Extra Custom Instructions** | Add `"instructions": ["docs/style.md", "https://..."]` in `apexo.jsonc` |

### Example `AGENTS.md`

```markdown
# Project Rules

- This is a personal recipe website built with plain HTML, CSS, and JavaScript.
- Keep code simple and well-commented.
- Before installing any new package, ask first.
- After editing files, summarize what changed in 3 short bullet points.
```

---

## 7.3 Persistent Memory Across Sessions (`/memory`)

`AGENTS.md` is great for rules **you write by hand**. **Persistent Memory** lets Apexo remember preferences, architecture decisions, and project facts **across different conversations**—and consolidate them over time!

Memory is split cleanly into two scopes:
- **Global memory:** Facts about *you* that apply everywhere (e.g., *"I prefer concise answers and dark-theme screenshots"*).
- **Workspace memory:** Facts specific to *this project* (e.g., *"The staging API runs on port 4100 and requires VPN"*).

> [!IMPORTANT]
> **Memory is opt-in (off by default)** so nothing is recorded without your choice.

### How to Enable Persistent Memory
Apexo supports two memory backends—enable **one** in `~/.config/apexo/apexo.jsonc` (or project `apexo.jsonc`):

- **Option A — Memory V2 *(Recommended for Native V2 sessions)*:** Structured inbox observations, curated topic files, `MEMORY.md` summary, and background observation capture:
  ```jsonc
  {
    "memory_v2": {
      "enabled": true,
    },
  }
  ```
- **Option B — Legacy Markdown Memory:** Markdown note files with FTS5 keyword search (or optional hybrid vector + BM25 search):
  ```jsonc
  {
    "memory": {
      "enabled": true,
    },
  }
  ```
- You can also toggle memory per terminal run with `--memory` or `--no-memory` (or `GROK_MEMORY=1|0`).

### Everyday Memory Commands

| Command | What it does |
| --- | --- |
| **`/memory`** (`/mem`) | Opens the Memory Browser to inspect, search, toggle, review, forget, or check memory health (`h` in TUI). *(In Desktop, also available from the **Memory** pill when active.)* |
| **`/remember <fact>`** | Explicitly saves a note to memory (e.g., `/remember Always run prettier before committing`). *(In `grok-build` compatibility mode opens the review dialog; in Native V2 mode use `/memory`.)* |
| **`/flush`** | Extracts durable facts and decisions from the current conversation into memory immediately. |
| **`/dream`** | Consolidates, deduplicates, and organizes accumulated notes into clean topic summaries. |
| **`apexo memory status`** | CLI command to inspect Memory V2 health (`--global`, `--all`, `--json`). |
| **`apexo memory clear`** | CLI command to wipe saved memory (`--workspace`, `--global`, `--all`, `--backend legacy\|v2`). |

> [!NOTE]
> In the default Desktop Apexo runtime profile, V1 memory management UI stays hidden unless using native mode or switching **Settings → General → Local runtime profile** to **Grok Build**.

---

## 7.4 Project References (`@ref`)

Working with an external library or a second repository you want Apexo to look up frequently—without getting asked for external-directory permission every single time?

Add a **`references`** section to your `apexo.jsonc`:

```jsonc
{
  "references": {
    "design-system": "/Users/you/projects/design-system",
    "effect": "Effect-TS/effect",
  },
}
```

Now whenever you type **`@design-system`** or **`@effect`** in the composer, it shows up in `@` autocomplete and is automatically allowed past the `external_directory` prompt!

---

## 7.5 Customizing Apexo with `.apexo/` (Commands, Agents & Skills)

Every project can have a `.apexo/` folder (and you also have a personal global `~/.config/apexo/` folder) where you can drop simple Markdown files to teach Apexo your own workflows—**no programming required!**

| Folder (Project or Global `~/.config/apexo/`) | What it creates |
| --- | --- |
| `.apexo/commands/<name>.md` | Your own **`/<name>` slash command**! |
| `.apexo/agents/<name>.md` | Your own **custom Agent** (with custom prompt, model, and permissions)! |
| `.apexo/skills/<name>/SKILL.md` | A reusable **Skill** loaded on demand via `/skills` or `/<name>`! |
| `.apexo/themes/<name>.json` | Your own custom TUI color theme! |
| `.apexo/workflows/<name>.rhai` | Custom multi-agent workflow scripts (Chapter 6)! |
| `.apexo/plugins/*.ts` or `*.js` | Local runtime plugins! |
| `.apexo/plans/*.md` | Saved Plan Mode plans (Chapter 5)! |
| `.apexo/sandbox.toml` | Custom sandbox rules (Chapter 8)! |

### Example 1: Create a Custom `/explain-diff` Slash Command
Save this file as `.apexo/commands/explain-diff.md`:

```markdown
---
description: Explain current git changes clearly
---
Run `git diff` and explain every change clearly.
Highlight any risks or missing tests. Extra focus: $ARGUMENTS
```

Restart Apexo, type **`/explain-diff`**, and it appears in `/` autocomplete. (`$ARGUMENTS` inserts whatever you type after the command; `$1`, `$2`, … insert individual words.)

### Example 2: Create a Custom Agent with a Wizard
To generate an agent without writing YAML frontmatter by hand, run:

```bash
apexo agent create
```

Apexo prompts you for the role (for example, *"a focused Python code reviewer"*), primary vs. subagent mode, and allowed tools, then creates the `.md` file automatically.

### Example 3: Skills (`/skills`)
A **Skill** is a Markdown instruction booklet (`SKILL.md`) plus optional helper files that Apexo loads only when needed (keeping your everyday context window light).
- Browse all loaded skills with **`/skills`** (includes the built-in **`customize-apexo`** skill that helps Apexo edit your own `apexo.jsonc` safely!).
- Apexo also automatically discovers skills stored in `~/.claude/skills/*/SKILL.md` and `~/.agents/skills/*/SKILL.md` (disable with `APEXO_DISABLE_EXTERNAL_SKILLS=1` if you prefer).

---

[Manual Home](../README.md) | [简体中文版](../zh/07-memory-and-project-context.md) | [← Previous: Autonomous Features](06-autonomous-features.md) | [Next: Chapter 8 — Safety, Permissions & Sandbox →](08-safety-permissions-and-sandbox.md)
