[Manual Home](../README.md) | [简体中文版](../zh/10-configuration-cli-and-troubleshooting.md) | [← Previous: Plugins, MCP, Hooks & Editors](09-extensions-mcp-plugins-and-hooks.md)

# Chapter 10: Configuration, Command Reference, Troubleshooting & Glossary

## 10.1 Configuration Files

You **never have to edit a config file by hand** to use Apexo—Desktop Settings and slash commands handle almost everything! When you *do* want custom settings or shared team configs, Apexo reads clean JSON/JSONC files (comments `//` and trailing commas are allowed):

| File | Location | Purpose |
| --- | --- | --- |
| **Global Config** | `~/.config/apexo/apexo.jsonc` *(or `apexo.json`)* | Your personal default model, providers, permissions, MCP servers, memory |
| **Global TUI Config** | `~/.config/apexo/tui.json` *(or `tui.jsonc`)* | Terminal theme, keybinds, mouse, scroll speed, diff style |
| **Project Config** | `./apexo.jsonc` or `./.apexo/apexo.jsonc` | Overrides global config for this project only (great to share via Git!) |
| **App Data / State / Cache** | `~/.local/share/apexo`, `~/.local/state/apexo`, `~/.cache/apexo` | Saved sessions, credentials, history, caches |

> [!TIP]
> **Let Apexo edit its own config for you!**
> Apexo ships with the built-in **`customize-apexo`** skill. Just ask: *"Load the customize-apexo skill and help me add Ollama to my config safely"*!
> Remember to **restart Apexo** (or reopen your project) after editing config files.

### Copy-Paste Starter `~/.config/apexo/apexo.jsonc`

```jsonc
{
  "$schema": "https://raw.githubusercontent.com/cluster1900/apexo-code/main/schemas/config.json",
  "model": "google/gemini-2.5-pro",
  "theme": "grove",
  "permission": {
    "bash": {
      "*": "ask",
      "git status*": "allow",
      "git diff*": "allow",
    },
  },
}
```

### Copy-Paste Starter `~/.config/apexo/tui.json`

```jsonc
{
  "$schema": "https://raw.githubusercontent.com/cluster1900/apexo-code/main/schemas/tui.json",
  "theme": "grove",
  "diff_style": "auto",
  "mouse": true,
  "leader_timeout": 2000,
}
```

> [!NOTE]
> Use `{env:MY_API_KEY}` inside config strings instead of pasting raw secrets into files you might share. Shell syntax like `${MY_API_KEY}` is not expanded.

---

## 10.2 Handy CLI Workflows (Scripts & Parallel Attempts)

### One-Shot Automation (`apexo run`)
Ask Apexo a question or run a task non-interactively and exit when done:

```bash
apexo run "Summarize all TODO comments in src/ as a checklist"
apexo run -f logs/error.txt --image screenshot.png "Diagnose this failure"
apexo run --format json --max-turns 10 --max-budget-usd 0.50 "Fix typo in README"
```

### Parallel Attempts & Picking the Best One (`--attempts` + `apexo apply`)
Not sure which solution will turn out best? Let Apexo try **multiple parallel attempts** in separate Git worktrees, then apply your favorite:

```bash
apexo run --attempts 3 "Refactor the checkout calculator to be cleaner and faster"
# Preview or apply attempt #2 back to your working folder:
apexo apply 2 --check
apexo apply 2 --cleanup
```

### Checking Out a GitHub Pull Request (`apexo pr`)
```bash
apexo pr 214    # Checks out PR #214 via gh CLI into branch pr/214 and opens Apexo
```

---

## 10.3 Everyday CLI Command Reference

| Command | Plain-language purpose |
| --- | --- |
| `apexo [project]` | Launch interactive Terminal UI (`-c` continue, `-m` model, `--mini` minimal mode, `--sandbox` profile, `--auto`) |
| `apexo run [message..]` | Non-interactive single run (great for scripts, CI, `-f` files, `--image`, `--attempts`, `--format json`) |
| `apexo review [prompt..]` | Read-only AI code review (`--uncommitted`, `--base`, `--commit`, `--pr`, `--fail-on P0\|P1\|P2\|P3`) |
| `apexo apply [target]` | Apply a parallel `--attempts` worktree or `.patch` file to your working tree |
| `apexo pr <number>` | Check out a GitHub PR and launch Apexo |
| `apexo auth` *(or `apexo providers`)* | `list`, `login`, `logout` for AI provider credentials |
| `apexo models [provider]` | List all available `provider/model` IDs (`--refresh` updates catalog, `--verbose` shows costs) |
| `apexo local-qwen [action]` | Manage Local Qwen 0.8B edge accelerator (`status`, `install`, `endpoint`, `enable`, `disable`, `remove`) |
| `apexo init [dir]` | Detect project language and scaffold `AGENTS.md` + `.apexo/sandbox.toml` |
| `apexo doctor` | Check environment health (`git`, `ripgrep`, sandbox, config, providers, MCP) or test `--check-command` |
| `apexo sandbox -- <cmd>` | Run any shell command inside Apexo's native OS sandbox (`--profile`, `--allow-domain`) |
| `apexo mcp` | `list`, `add`, `remove`, `auth`, `logout`, `debug` external MCP tool servers |
| `apexo acp` | Run Apexo as an Agent Client Protocol integration for editors like Zed |
| `apexo session` | `list`, `fork <id>`, `delete <id>` |
| `apexo export [id] [file]` / `apexo import <file>` | Export a session as JSON or Markdown (`-c` clipboard, `--sanitize`) or re-import JSON |
| `apexo stats` / `apexo usage <id>` / `apexo trace <id>` | View aggregate stats/cost (`--days`), per-turn JSON usage, or local `.tar.gz` diagnostic trace |
| `apexo agent` | `list` agents or run interactive `create` wizard for a new custom agent |
| `apexo memory` | `status` and `clear` for saved persistent memory |
| `apexo plugins` *(and `apexo plug`)* | Browse, install (`--trust`), enable, disable, update, validate, or uninstall plugins & catalog sources |
| `apexo completion [bash\|zsh]` | Generate shell tab-completion script (`apexo completion zsh >> ~/.zshrc`) |
| `apexo uninstall` | Cleanly remove Apexo data/cache/config (`--dry-run`, `--keep-config`, `--keep-data`) |

---

## 10.4 Slash Command Quick Reference (TUI & Desktop)

<a id="slash-command-quick-reference"></a>

| Category | Commands |
| --- | --- |
| **Providers & Models** | `/connect` (`/login`), `/logout`, `/models` (`/m`), `/effort`, `/variants`, `/agents`, `/plan`, `/view-plan`, `/local-qwen` (`/qwen`) |
| **Sessions & History** | `/new` (`/clear`), `/resume` (`/continue`), `/dashboard` (`/sessions`), `/rename` (`/title`), `/delete`, `/timeline`, `/fork`, `/undo` (`/rewind`), `/redo`, `/compact` (`/summarize`), `/history`, `/move` |
| **Autonomous & Tools** | `/goal`, `/workflow`, `/deep-research`, `/review` (`/reviews`), `/btw`, `/tasks`, `/loop`, `/init` |
| **Memory & Security** | `/memory` (`/mem`), `/remember`, `/flush`, `/dream`, `/sandbox`, `/hooks`, `/auto`, `/always-approve` |
| **Extensions** | `/mcps` (`/mcp`), `/resources`, `/plugins` (`/marketplace`), `/skills`, `/import-claude` |
| **Inspect & Export** | `/copy`, `/export`, `/trace`, `/usage` (`/cost`), `/context`, `/context-window`, `/diff`, `/status` (`/session-info`), `/debug`, `/doctor` |
| **Display & Help** | `/themes`, `/settings`, `/multiline` (`/ml`), `/vim-mode`, `/compact-mode`, `/thinking`, `/timestamps`, `/editor` (`/edit-prompt`), `/minimal`, `/fullscreen`, `/docs`, `/tutorial`, `/release-notes`, `/help`, `/exit` |

---

## 10.5 Useful Environment Variables

| Variable | What it does |
| --- | --- |
| `XAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY` | Supply provider API keys via shell environment |
| `APEXO_CONFIG` / `APEXO_CONFIG_CONTENT` / `APEXO_CONFIG_DIR` | Point to an extra config file, inline JSON, or alternate config directory |
| `APEXO_DISABLE_PROJECT_CONFIG=1` | **Rescue switch:** ignore a broken project `apexo.json` and boot with global config only |
| `APEXO_PURE=1` | Start without loading external plugins (same as `--pure`) |
| `GROK_MEMORY=1` or `0` | Enable or force-disable persistent memory for one run |
| `EDITOR` / `VISUAL` | Choose the external text editor opened by `/editor` (`Ctrl+X E`) |
| `APEXO_LOG_LEVEL` & `APEXO_PRINT_LOGS=1` | Print `DEBUG`/`INFO`/`WARN`/`ERROR` logs to stderr for troubleshooting |

---

## 10.6 Troubleshooting FAQ

### Q1: My terminal says `command not found: apexo` after installing.
1. Close your terminal window completely and open a brand-new one so `PATH` reloads.
2. If you installed via npm, run `npm prefix -g` and make sure `<prefix>/bin` (macOS/Linux) or `<prefix>` (Windows) is in your `PATH`.
3. If you used the install script, add `export PATH="$HOME/.apexo/bin:$PATH"` to `~/.zshrc` or `~/.bashrc`.
4. Check which binary your shell sees with `command -v apexo` (macOS/Linux) or `Get-Command apexo -All` (PowerShell).

### Q2: macOS or Windows blocks the Desktop App on first open.
Current Desktop releases are ad-hoc signed on macOS and unsigned on Windows. After confirming you downloaded from the official GitHub Releases page (and optionally checking `SHA256SUMS`):
- **macOS:** Open **System Settings → Privacy & Security** → click **Open Anyway**.
- **Windows:** Click **More info → Run anyway** on the SmartScreen dialog.

### Q3: I edited `apexo.jsonc` and now Apexo won't start or shows a config error!
Run Apexo temporarily without project config or run the built-in health check:
```bash
apexo doctor
APEXO_DISABLE_PROJECT_CONFIG=1 apexo
```
`apexo doctor` tells you the exact line or schema issue in your config file!

### Q4: No models show up, or I get a `401` / `403` / quota error.
- Run `apexo auth list` (or check **Settings → Providers**) to verify your provider is connected.
- Run `apexo models --refresh` to refresh the model catalog.
- For **Google Antigravity**, run `agy models` in your terminal to confirm your native `agy` login is still active and has quota.
- For **OpenAI**, remember Apexo requires an **OpenAI API key** (`sk-...`), not a ChatGPT consumer login.

### Q5: How do I collect logs when reporting a bug?
- **Desktop App:** Click **Apexo → Export Logs...** (macOS) or **Help → Export Logs...** (Windows/Linux) — creates a redacted zip in `~/Downloads/apexo-debug-<timestamp>.zip`.
- **CLI / TUI:** Run `apexo doctor` and `apexo --print-logs --log-level DEBUG ...`, or export a local session trace with `apexo trace <sessionID> --sanitize`.
- Report issues at **[github.com/cluster1900/apexo-code/issues](https://github.com/cluster1900/apexo-code/issues)**.

---

## 10.7 Glossary

<a id="beginner-glossary"></a>

Concise definitions for common terms used in this manual:

- **Agent:** An AI assistant that can not only talk, but also use tools (read files, edit code, run commands) in a loop to finish a job.
- **API Key:** A private password string issued by an AI company (like Google, OpenAI, Anthropic, or xAI) so apps on your computer can call their models directly.
- **Branch (Git):** A parallel version of your project's files so you can build or test something new without disturbing the main copy.
- **CLI (Command-Line Interface):** Running commands by typing text in a terminal window (like `apexo run "..."`).
- **Context Window:** The AI model's active "working memory" (desk space) for the current conversation, measured in **tokens**.
- **Diff:** A side-by-side or line-by-line view showing exactly what lines were added (green `+`) or removed (red `-`) in a file.
- **Git / Repository (Repo):** A project folder tracked by Git version control so every change has history and can be undone safely.
- **Hook:** A small script or webhook that runs automatically at a specific moment (like right before or after Apexo edits a file).
- **JSON / JSONC:** A structured text format used for settings files (`{"key": "value"}`). JSONC adds support for human comments (`// ...`).
- **Local / Self-Hosted Model:** An AI model running directly on your own computer's hardware (using tools like Ollama, LM Studio, or `llama-server`) with zero internet calls.
- **LSP (Language Server Protocol):** A helper tool that understands a programming language's grammar and types, giving Apexo instant error checks like an IDE.
- **MCP (Model Context Protocol):** A universal standard that plugs external services (databases, browsers, Figma, APIs) into Apexo as tools and attachable resources.
- **Model:** The specific AI engine answering your prompts (for example, `gemini-2.5-pro` or `grok-4.7`).
- **OAuth:** A modern sign-in flow where you log in via your browser (like Google or xAI SuperGrok) instead of manually copying an API key.
- **PATH:** The list of folders your computer checks when you type a command name like `apexo` in the terminal.
- **Permission:** Apexo's confirmation prompt asking whether a specific file read, edit, or shell command is allowed to proceed.
- **Plan Mode:** Apexo's read-only thinking mode where it designs a step-by-step plan and waits for your approval before touching any code.
- **Prompt:** The message or instruction you type to tell Apexo what you want done.
- **Provider:** The company or service hosting the AI model (Google, xAI, OpenAI, Anthropic, DeepSeek, or a custom local server).
- **Queue vs. Steer:** Sending a new message while Apexo is busy — **Steer** adjusts the current work right away; **Queue** waits politely until Apexo finishes first.
- **Sandbox:** An OS-level safety fence (`seatbelt` on macOS, `bwrap` on Linux) that restricts which folders a command can write to and whether it can reach the internet.
- **Session:** One saved, resumable conversation with its full message history, model choice, and file diffs.
- **Shell / Terminal:** The text window on your computer (Terminal on macOS, PowerShell/Terminal on Windows, Bash/Zsh on Linux) where you type commands.
- **Skill:** A focused Markdown instruction guide (`SKILL.md`) that teaches Apexo how to perform a specialized task on demand.
- **Slash Command:** A shortcut command starting with `/` inside the chat box (like `/models`, `/undo`, `/goal`, or `/themes`).
- **Subagent:** A helper AI session spawned by Apexo in the background to research code (`explore`) or run parallel work (`general`) without cluttering your main chat.
- **Token:** A small chunk of text (roughly ¾ of an English word or ~1–2 Chinese characters) used to measure AI context size and usage cost.
- **TUI (Terminal User Interface):** An interactive visual interface drawn inside your terminal window (what opens when you run `apexo`).
- **Worktree (Git Worktree):** A lightweight second working folder linked to the same Git repository so Apexo can experiment on a separate branch without touching your main files.

---

<p align="center">
  <b>End of the Apexo User Manual</b><br>
  <a href="../README.md">← Back to Manual Home</a> | <a href="../../../README.md">Back to Project README</a> | <a href="../zh/10-configuration-cli-and-troubleshooting.md">简体中文版</a>
</p>
