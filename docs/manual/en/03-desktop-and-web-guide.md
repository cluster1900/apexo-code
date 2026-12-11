[Manual Home](../README.md) | [简体中文版](../zh/03-desktop-and-web-guide.md) | [← Previous: Connecting AI Models](02-providers-and-models.md) | [Next: Terminal UI & Daily Workflows →](04-terminal-and-daily-workflow.md)

# Chapter 3: Desktop App Guide

## 3.1 Workspace Layout

When you open the **Apexo Desktop App**, everything is organized cleanly around a familiar browser-like tabbed workspace:

```
┌─────────────────────────────────────────────────────────────────────────┐
│ [Projects/Sessions] [<] [>]  [ Tab 1 ] [ Tab 2 ] [+]   [Cmd+K] [Status] │  ← Top Titlebar
├───────────────────────────────────────────┬─────────────────────────────┤
│                                           │ [Review] [Files] [Context]  │
│        Conversation Timeline              │                             │
│   (Your messages, AI replies, tool runs,  │   Side-by-Side Diffs,       │  ← Right Side Panel
│    thinking summaries, diffs & previews)  │   Project File Tree, or     │    (Toggleable)
│                                           │   Context Breakdown         │
├───────────────────────────────────────────┤                             │
│  [Interactive Docks: Permissions / Todo]  │                             │
│  [Action Pills: Goal | Memory | Review..] │                             │
│  ┌─────────────────────────────────────┐  ├─────────────────────────────┤
│  │ Type a message, @file, or /command  │  │   Integrated Terminal       │  ← Terminal Panel
│  │ [Attach] [Model] [Effort] [Agent] ▶ │  │   (Toggle with Ctrl+`)      │    (Toggleable)
│  └─────────────────────────────────────┘  └─────────────────────────────┘
└─────────────────────────────────────────────────────────────────────────┘
```

<p align="center">
  <img src="../../assets/apexo-web.png" alt="Apexo Desktop interface" width="760">
</p>

---

## 3.2 Managing Projects, Sessions, Workspaces & Tabs

### Projects and Sessions Home (`Cmd/Ctrl+B`)
Click the top-left **Projects and sessions** grid icon (or press `Cmd/Ctrl+B`) to open the two-column dashboard:

- **Left Column — Projects:**
  - Click **Add project** (`Cmd/Ctrl+O`) to open any folder on your computer.
  - Drag and drop projects to reorder them.
  - Click `...` (or right-click a project) to **New session**, **Edit project** (custom name, custom icon/image, color swatch, and optional workspace startup script), **Reveal in Finder / File Explorer / File Manager**, **Clear notifications**, or **Close** (closed projects stay handy under **Recently closed**).
  - Bottom shortcuts jump straight to **Plugins**, **Settings**, and **Help** (`F1`).
- **Right Column — Sessions:**
  - Search past conversations instantly in the search bar.
  - Filter between **All** and **Archived** conversations.
  - Hover any session to **Archive** or **Unarchive**, or `Cmd/Ctrl+Click` (or middle-click) to open a session in a background tab.

### Opening a Folder & Choosing a Git Workspace
On a **New session** screen, look just below the input box:

1. **Project selector:** Switch which folder this conversation operates on (or click **Add project**).
2. **Workspace selector (`Run session in`):** For Git folders, you can choose:
   - **Local repository (`Local`):** Edit your main folder directly (best for everyday tasks).
   - **New workspace:** Automatically creates an isolated **Git worktree** (a safe parallel copy of your repo on a fresh branch) so you can experiment without touching your main files!
   - **Workspace…:** Reuse an existing isolated workspace.
3. **Open in:** On Desktop, Apexo auto-detects installed apps on your machine (Finder/Explorer, VS Code, Cursor, Zed, Terminal, iTerm2, Ghostty, Warp, Xcode, Android Studio, PowerShell, Sublime Text, etc.) so you can jump straight to your project folder in one click.

### Tabs & Multiple Windows
- **Tabs:** Open as many parallel conversations as you like!
  - `+` or `Cmd/Ctrl+T` / `Cmd/Ctrl+N` opens a new session tab.
  - **Double-click** a tab's title to rename it inline.
  - **Right-click** a tab to Rename, Close tab, Close other tabs, or Close all tabs.
  - `Cmd/Ctrl+W` closes the current tab; `Cmd/Ctrl+Shift+T` reopens a closed tab; `Cmd/Ctrl+1`–`9` jumps directly to tabs 1–9; `Ctrl+Tab` cycles tabs.
- **Multiple Windows (Desktop):** Press `Cmd/Ctrl+Shift+N` (or **File → New Window**) to open independent windows. Each window remembers its own position, size, and tabs across restarts!

---

## 3.3 The Composer

The bottom input box is much smarter than a plain text field:

### 1. Attaching Files, Screenshots & PDFs
- **Drag and drop** any supported file anywhere onto the window, click the **Attach files** button (`Cmd/Ctrl+U`), or **paste a screenshot directly from your clipboard** (`Cmd/Ctrl+V`).
- Supported attachments:
  - **Images:** `PNG`, `JPEG`, `GIF`, `WEBP` (click any thumbnail to inspect it full-size)
  - **Documents:** `PDF`
  - **Code & Text Files:** `.ts`, `.js`, `.py`, `.go`, `.rs`, `.md`, `.json`, `.yaml`, `.csv`, `.log`, and other plain-text files
  - **MCP Resources:** Click the **MCP resources** button (or type `/resources`) to visually browse and attach live data from connected MCP servers.

### 2. Mentioning Files or Agents with `@`
Type `@` in your message to open an instant popup menu of:
- Workspace files and folders (fuzzy-searchable as you type)
- Recently opened files
- Built-in subagents (like `@explore` or `@general`)
- Configured project references and MCP resources

You can also drag a file directly from the right-hand File Tree into the prompt box to insert an `@path` mention.

### 3. Prompt Mode vs. Shell Mode
- **Prompt mode (`Cmd/Ctrl+Shift+E`):** Normal conversation with the AI.
- **Shell mode (`Cmd/Ctrl+Shift+X`):** Run a terminal command directly from the composer and keep its output in the session context.
- If a long command is running, click **Run in background** (`Ctrl+B`) to send it to the background and keep chatting!

### 4. Selectors & Quick Action Pills
- **Model Selector (`Cmd/Ctrl+'`)**: Pick your active AI model.
- **Thinking Effort (`Shift+Cmd/Ctrl+D`)**: Pick `Default` or a model-specific thinking tier (`Low`, `Medium`, `High`, etc.).
- **Agent Selector (`Cmd/Ctrl+.`)**: Switch between agents like `build` and `plan`. *(If hidden, enable **Settings → General → Advanced → Show agent**.)*
- **Action Bar Pills** *(just above the input box, shown when supported)*: One-click buttons for **Goal**, **Memory**, **Code review**, **Side question**, **Workflows**, **Hooks**, **MCP resources**, **Command sandbox**, and **Tasks**.
- **Slash Commands (`/`)**: Type `/` to pick from 50+ built-in commands and dialogs (see [Chapter 10](10-configuration-cli-and-troubleshooting.md#slash-command-quick-reference)).

---

## 3.4 Interactive Docks

Whenever Apexo needs your approval, asks a question, or tracks progress, a clean **Dock** pops up right above the composer:

| Dock | When it appears | What you can do |
| --- | --- | --- |
| **Permission required** | Before Apexo runs a protected action (like a shell command, reading `.env`, or accessing a folder outside your project) | Inspect the exact command/path, adjust scope with **← Narrower** / **Wider →**, then click **Allow once**, **Allow always**, or **Deny** (`Esc`). |
| **Question & Plan approval** | When Apexo asks you to clarify a choice or approve a Plan Mode design | Pick an option (or click **Type your own answer**), move through multi-step tabs (**Back** / **Next** / **Submit**), or click **Approve** / **Keep planning** on a plan. |
| **Follow-up Queue** | When you send extra messages while Apexo is still busy | Expand the tray to click **Send now** (steer immediately), **Queue** (wait until finished), or **Edit** (pull back into composer). |
| **MCP Form** | When an MCP tool needs structured inputs (like a ticket title or checkboxes) | Fill in validated fields and click **Submit**, **Decline**, or **Cancel**. *(Never enter passwords or secrets here!)* |
| **Todo Progress** | When Apexo breaks a task into a step-by-step checklist | Watch live checkmarks and progress (`3 of 6 todos completed`) without cluttering the chat. |
| **Rolled-back Messages** | After you undo/revert messages with `/undo` | Expand the card and click **Restore message** if you change your mind. |

---

## 3.5 Right Side Panel, Code Review & Integrated Terminal

Click the top-right **Toggle review** icon to open the resizable right-hand panel:

1. **Review Tab (Visual Diffs & Inline Comments):**
   - Switch between **Git changes**, **Branch changes**, and **Last turn changes**.
   - Browse changed files in the tree with `+added / -deleted` line counts and switch between **Unified** and **Split** side-by-side diffs.
   - **Inline Comments:** Click or select lines directly inside the diff to leave a comment—it attaches to your next prompt automatically without copying line numbers.
   - Not a Git folder yet? Click **Create Git repository** right inside the Review tab so Apexo can track every edit cleanly.
2. **File Browser & Code Viewer (`+` or `Cmd/Ctrl+P`):**
   - Search and open any file in your project in a preview tab (double-click to pin).
   - Highlight code lines in any open file to attach that exact snippet to your prompt.
3. **Context Tab (Circular Progress Ring Button):**
   - Hover the progress ring near the composer to see **Cost**, **Usage %**, and **Tokens**.
   - Click it to inspect the full **Context Breakdown** bar (System / User / Assistant / Tool), active system prompt, and an **Export session** button.
4. **Structured Code Review Dialog (`/review` or `Code review` pill):**
   - Launch a deep, strictly read-only AI code review on **Uncommitted changes**, **Compare with base branch**, a **Commit**, or a **Pull request**.
   - Filter findings by severity (`P0`–`P3`) and click any finding to jump straight to the exact code lines!
5. **Integrated Terminal (`Ctrl+\`` or top-right Terminal icon):**
   - Opens a real shell right inside Apexo with multiple tabs (`+ New terminal`) and automatic reconnection.

---

## 3.6 Customizing Apexo in Settings (`Cmd/Ctrl+,`)

Open **Settings** from Home, the menu bar, `/settings`, or `Cmd/Ctrl+,`:

### Desktop Section
1. **General:**
   - **Appearance:** Choose **Color scheme** (System / Light / Dark), pick from **38 built-in themes** (`grove` default, `catppuccin`, `dracula`, `github`, `nord`, `tokyonight`, `classic`, etc.), and customize **UI Font**, **Code Font**, and **Terminal Font**.
   - **Preferences:** Pick from **62 UI languages** (including full right-to-left layout for Arabic, Urdu, Persian, and Divehi), toggle **Auto-accept permissions**, pick your **Terminal shell**, toggle **Show reasoning summaries**, and choose whether shell/edit tool blocks start expanded.
   - **Local runtime profile:** Switch between **Apexo** (default) and **Grok Build** profiles (takes effect after restart).
   - **Status line:** Keep hidden, enable built-in info chips (`cwd`, `branch`, `model`, `context`, `cost`, `turn_timer`, `mcp`, `lsp`, `permissions`), or run a custom script.
   - **System notifications & Sound effects:** Enable desktop notifications and choose from **45 built-in sound effects** (with instant hover preview!) separately for **Agent finished**, **Permissions needed**, and **Errors**.
   - **Display & Advanced:** Toggle **Pinch to zoom**, **File tree** drawer, **Navigation controls**, **Command palette**, and **Show agent**.
2. **Shortcuts:** Search and rebind any shortcut across 6 categories (General, Session, Navigation, Model & Agent, Terminal, Prompt) with automatic conflict warnings and one-click **Reset**.

### Providers, Models, MCP & Plugins
3. **Providers:** Connect popular AI providers or add visual **Custom providers** (Chapter 2).
4. **Models:** Toggle which models show up in your composer dropdown.
5. **Plugins:** Browse the visual **Discover / Installed / Sources** marketplace and apply plugins to your project (Chapter 9).
6. **MCP:** Add, edit, authenticate (OAuth), connect, or disconnect **Local** and **Remote** MCP tool servers with a visual form—no JSON editing needed (Chapter 9).

---

## 3.7 Other Desktop Features

- **Windows WSL Support:** On Windows, Apexo can detect WSL, guide one-click WSL or Linux distro setup, and let you work on projects inside Linux directly from the native Windows Desktop App.
- **Zoom Controls:** Press `Cmd/Ctrl++` to zoom in, `Cmd/Ctrl+-` to zoom out, `Cmd/Ctrl+0` to reset to `100%` (supports `20%`–`1000%`), or turn on **Pinch to zoom** in Settings.
- **Deep Links (`apexo://`):** External scripts or bookmarks can launch Apexo directly to a folder or prompt:
  - `apexo://open-project?directory=/path/to/project`
  - `apexo://new-session?directory=/path/to/project&prompt=Explain+this+repo`
- **Built-in Help & Tutorial (`F1`):** Opens clickable guides, interactive tutorial cards, shortcuts jump, and **Check for Updates...**.
- **Export Debug Logs:** From **Apexo → Export Logs...** (macOS), **Help → Export Logs...** (Windows/Linux), or Command Palette (`Cmd/Ctrl+K` → **Export logs**), Apexo bundles redacted logs into `~/Downloads/apexo-debug-<timestamp>.zip` and reveals it in Finder / File Explorer—super handy when reporting a bug!
- **Crash-Safe Drafts:** Unsent messages and pasted images are persisted locally so restarting the app never loses a half-written prompt.

---

[Manual Home](../README.md) | [简体中文版](../zh/03-desktop-and-web-guide.md) | [← Previous: Connecting AI Models](02-providers-and-models.md) | [Next: Chapter 4 — Terminal UI & Daily Workflows →](04-terminal-and-daily-workflow.md)
