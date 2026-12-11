[Manual Home](../README.md) | [简体中文版](../zh/04-terminal-and-daily-workflow.md) | [← Previous: Desktop App Guide](03-desktop-and-web-guide.md) | [Next: Sessions, Agents & Plan Mode →](05-sessions-agents-and-planning.md)

# Chapter 4: Terminal UI (TUI) & Everyday Workflows

## 4.1 Starting the Terminal UI

Move into any project folder and run `apexo`:

```bash
cd my-project
apexo
```

Useful launch flags you will love right away:

```bash
apexo -c                       # Continue your most recent session in this folder
apexo -m google/gemini-2.5-pro # Start directly with a specific model
apexo --mini                   # Start in lightweight inline minimal mode
apexo --sandbox workspace      # Start with OS-level write confinement (Chapter 8)
apexo /path/to/another-project # Open a different folder without running cd first
```

### Understanding the TUI Screen
- **Main Area:** The live conversation timeline showing your prompts, AI explanations, collapsible thinking summaries (`/thinking`), tool actions (files read/edited, commands run), and file diffs.
- **Right Sidebar (`Ctrl+X` then `B`):** Appears automatically when your terminal is wider than 120 columns. Shows **Context usage**, **MCP servers**, **LSP status**, **Todos**, and **Modified files**.
- **Prompt Box (Bottom):** Displays your current **Agent** (e.g. `build` or `plan`), **Model**, **Reasoning effort**, and **Permission mode**.
- **Command Palette (`Ctrl+P`):** Forget a shortcut or slash command? Press **`Ctrl+P`** anytime and search by plain English word (e.g. type `theme`, `export`, `undo`, or `stash`).

> [!TIP]
> **Built-in Interactive Tour:** Type `/tutorial` (or `/tour`) inside Apexo to walk through an 8-topic built-in onboarding guide right inside your terminal!

---

## 4.2 Composer Features in the TUI

### 1. Pointing to Exact Files & Line Ranges (`@`)
Type `@` anywhere in your prompt to open the fuzzy popup picker:
- **Files & Folders:** Type `@app` to find `src/app.ts`. Press `Tab` on a folder to drill inside (`@src/`), or `Enter` to attach the folder itself.
- **Exact Line Ranges:** Add `#start-end` to point at specific lines, e.g.:
  > `Explain why @src/server/auth.ts#42-88 might reject valid tokens`
- **Subagents:** Mention `@explore` or `@general` to delegate a focused lookup.
- **MCP Resources & Project References:** Configured references and connected MCP resources appear in the exact same `@` list.

### 2. Running Shell Commands Directly (`!`)
Need to check `git status` or run `npm test` without leaving Apexo?
1. On an empty prompt, press **`!`** — the prompt marker switches from `>` to `!` (**Shell mode**).
2. Type any shell command (e.g. `git status` or `ls -la`) and press `Enter`.
3. Its output appears right inside your session so the AI can immediately see it too!
4. Press `Esc` (or `Backspace` on an empty `!` line) to switch back to normal chat mode.

### 3. Slash Commands & `Tab` Autocomplete (`/`)
Type `/` at the start of the line to filter every available command:
- Press **`Enter`** to run zero-argument commands right away (like `/themes` or `/status`).
- Press **`Tab`** to **fill in the command without submitting**, so you can type arguments cleanly (for example, type `/go`, press `Tab` → `/goal `, then type your objective).

### 4. Pasting Screenshots, Files, PDFs & Long Text
- **Clipboard images:** Press `Ctrl+V` to paste a screenshot directly into your terminal prompt (it shows as `[Image 1]`).
- **Local file paths:** Paste (or drag from Finder/Terminal) a path to an image (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.avif`), `.pdf`, or `.svg`—Apexo automatically attaches it as `[Image N]`, `[PDF N]`, or `[SVG: name]`!
- **Smart paste summaries:** Pasting 3+ lines or >150 characters collapses neatly into a `[Pasted ~12 lines]` badge so your input box stays readable (the full text is sent when you submit).
- **Edit in your favorite text editor:** Typing a huge prompt? Press `Ctrl+X` then `E` (or run `/editor`) to edit your draft in `$VISUAL` / `$EDITOR`!

### 5. Prompt History & Stash
- **History (`Up` / `Down`):** Apexo saves your last **50 prompts** across sessions. Press `Up` at the beginning of the prompt to recall earlier prompts. Or type `/history` to fuzzy-search every prompt from the current session.
- **Draft safety:** Clearing a long draft (`>= 20` chars) with `Ctrl+C` automatically saves it to history so you don't lose your typing.
- **Prompt Stash:** Halfway through writing a prompt when an urgent question comes up? Press `Ctrl+P` → **Stash prompt** to park it safely (up to 50 stashed drafts), then **Stash pop** or **Stash list** later!

---

## 4.3 Display & Typing Modes

Apexo adapts to how you prefer to work in the terminal:

| Mode | How to toggle | What it changes |
| --- | --- | --- |
| **Fullscreen TUI** *(default)* | `/fullscreen` (from minimal mode) | Full interactive interface with sidebar, dialogs, diff viewer, and dashboard |
| **Minimal Inline Mode** | `apexo --mini` or `/minimal` | Compact streaming footer that keeps normal terminal scrollback; type `/fullscreen` to jump back anytime |
| **Multiline Input** | `/multiline` (`/ml`) | Swaps `Enter` to insert a new line, and `Shift+Enter` / `Alt+Enter` to send *(when off, `Shift+Enter`, `Ctrl+Enter`, or `Ctrl+J` inserts a new line)* |
| **Compact Transcript** | `/compact-mode` | Removes blank vertical gaps between messages so more fits on screen |
| **Vim Scrollback** | `/vim-mode` | Press `Esc` on an empty idle prompt to browse the transcript with `j`/`k`, `Ctrl+D`/`Ctrl+U`, `h`/`l` (prev/next message), `g`/`G` (top/bottom), `y` (copy last reply), `Y` (copy whole transcript), and `i`/`Enter` to return to typing |
| **Thinking & Timestamps** | `/thinking` and `/timestamps` | Expand/collapse AI reasoning blocks (collapsed by default) and show/hide timestamps |
| **Themes (34 built-in + `system`)** | `/themes` (`Ctrl+X` then `T`) | Live-preview 34 built-in themes (`grove` default, `catppuccin`, `dracula`, `gruvbox`, `nord`, `tokyonight`, etc.) plus dynamic `system` (matches your terminal palette). Automatic WCAG contrast checks keep all text readable! |

---

## 4.4 Reviewing Changes Visually with `/diff`

Type **`/diff`** anytime to launch the full-screen interactive **Diff Viewer**:

- Browse modified files in the left file tree and inspect line-by-line changes on the right.
- Essential Diff Viewer keys:
  - `Tab` — switch focus between file tree and diff pane
  - `v` — toggle **Split** (side-by-side) vs **Unified** view
  - `[` / `]` — jump to previous / next changed hunk
  - `p` / `n` — jump to previous / next file
  - `b` — show/hide file tree
  - `d` — switch diff source (Git diff vs session diff)
  - `?` — show all Diff Viewer shortcuts
  - `Esc` or `q` — close and return to chat

---

## 4.5 Essential TUI Shortcuts

Apexo uses **`Ctrl+X`** as a **Leader key** (press `Ctrl+X`, release, then press the second key within 2 seconds).

### Core Shortcuts
| Shortcut | What it does |
| --- | --- |
| `Ctrl+P` | Open **Command Palette** (finds every action!) |
| `Tab` | Switch primary agent (`build` ↔ `plan`) |
| `Shift+Tab` | Cycle mode: **Normal → Plan → Auto-review → Always-approve** |
| `Ctrl+T` | Cycle model thinking effort (`low` / `medium` / `high`) |
| `Esc` *(twice within 5s)* | Safely interrupt Apexo mid-response |
| `Ctrl+Alt+K` | Open live **Which-Key** shortcut cheat sheet right on screen |

### Handy `Ctrl+X` Leader Shortcuts
| Keys | Action | Keys | Action |
| --- | --- | --- | --- |
| `Ctrl+X N` | New session (`/new`) | `Ctrl+X M` | Switch model (`/models`) |
| `Ctrl+X L` | List/resume sessions (`/resume`) | `Ctrl+X A` | Switch agent (`/agents`) |
| `Ctrl+X 1`–`9` | Jump to pinned/recent session 1–9 | `Ctrl+X T` | Switch theme (`/themes`) |
| `Ctrl+X U` | Undo last turn (`/undo`) | `Ctrl+X R` | Redo (`/redo`) |
| `Ctrl+X G` | Jump/fork timeline (`/timeline`) | `Ctrl+X C` | Compact context (`/compact`) |
| `Ctrl+X Y` | Copy last reply | `Ctrl+X X` | Export transcript (`/export`) |
| `Ctrl+X B` | Toggle sidebar | `Ctrl+X S` | Status (MCP/LSP/Plugins) |
| `Ctrl+X E` | Open draft in `$EDITOR` | `Ctrl+X Q` | Exit Apexo |

---

## 4.6 Everyday Examples

### Example 1: Understand an Unfamiliar Codebase
> `Give me a concise tour of this repository: what it does, how the folders are organized, and which 3 files I should read first.`

### Example 2: Fix an Error Message
Paste a screenshot (`Ctrl+V`) or copy-paste the error text and type:
> `I got this error when running the app. Find the root cause, explain why it happened, fix it, and run the tests to verify.`

### Example 3: Plan Before Editing
1. Press `Tab` (or type `/plan`) to enter **Plan Mode**.
2. Ask:
   > `I want to add a search box that filters items by title and tag. Propose a step-by-step plan and list which files you will edit.`
3. Review the plan, ask for adjustments if needed, then approve it—Apexo switches back to `build` and implements it.
4. Run `/diff` to inspect every changed line.

### Example 4: Monitor Usage & Context
- Type `/usage` (or `/cost`) to check how many turns, tokens, and estimated dollars the session has used.
- Type `/context` to see how full the model's working memory is—and type `/compact` if it gets close to full!

---

[Manual Home](../README.md) | [简体中文版](../zh/04-terminal-and-daily-workflow.md) | [← Previous: Desktop App Guide](03-desktop-and-web-guide.md) | [Next: Chapter 5 — Sessions, Agents & Plan Mode →](05-sessions-agents-and-planning.md)
