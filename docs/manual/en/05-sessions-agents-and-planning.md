[Manual Home](../README.md) | [简体中文版](../zh/05-sessions-agents-and-planning.md) | [← Previous: Terminal UI & Daily Workflows](04-terminal-and-daily-workflow.md) | [Next: Autonomous Features →](06-autonomous-features.md)

# Chapter 5: Sessions, Built-in Agents & Plan Mode

## 5.1 How Sessions Work

Every conversation in Apexo is a **durable Session** stored locally in SQLite. That means:
- You can close the Desktop App, close your terminal, or reboot your computer—your conversation history is still there when you come back.
- You can open the same project in the Desktop App or Terminal UI (TUI) and pick up the exact same session.

### Essential Session Actions

| Goal | Desktop App | TUI / Slash Command |
| --- | --- | --- |
| **Start fresh** | Click `+` (`Cmd/Ctrl+T`) | `/new` (or `Ctrl+X N`) |
| **Resume an old session** | Home (`Cmd/Ctrl+B`) → click session | `/resume` (or `/resume <id or title>`, or `Ctrl+X L`) |
| **Rename session** | Double-click tab title | `/rename <new title>` (or `/title`) |
| **Undo last turn & file edits** | Type `/undo` (restore from Revert dock) | `/undo` (or `/rewind`, `Ctrl+X U`) |
| **Redo undone turn** | Type `/redo` | `/redo` (`Ctrl+X R`) |
| **Jump back or branch off** | `/timeline` or `/fork` | `/timeline` (`Ctrl+X G`) → Revert / Copy / Fork, or `/fork` |
| **Free up context space** | `/compact` | `/compact` (or `/summarize`, `Ctrl+X C`) |
| **Copy latest AI reply** | Copy button or `/copy` | `/copy` (or `/copy 2 out.md` for 2nd-latest to new file) |
| **Export full conversation** | **File → Export Session...** or `/export` | `/export` (`Ctrl+X X`) or `/export notes.md` |
| **Move session to another folder / worktree** | `/move` | `/move` (`Ctrl+M` new copy, `Ctrl+D` delete copy) |
| **Delete current session** | `/delete` | `/delete` (asks for confirmation first) |

> [!TIP]
> **Using `/fork` to compare approaches:**
> To explore two design ideas from the same conversation context, run `/fork`. Apexo branches a new session from any earlier message so both paths stay independent.

**Pinning favorite sessions:** In the TUI session list (`/resume`), press **`Ctrl+F`** to pin important sessions so you can jump straight to them anytime with `Ctrl+X 1` through `Ctrl+X 9`.

---

## 5.2 Steer vs. Queue: Talking While Apexo Is Still Working

What if Apexo is halfway through a multi-step task and you think of something else? Apexo gives you **two clear choices**—and never silently drops your message:

```mermaid
flowchart TD
    Busy["Apexo is busy working on Step 2..."] --> Choice{"How do you send your new message?"}
    Choice -->|"Steer (Default: Enter)"| Steer["Delivered at the next safe turn boundary\nAdjusts current work immediately!"]
    Choice -->|"Queue (Alt+Enter in TUI / Queue in Desktop)"| Queue["Waits politely in the QUEUED strip\nRuns automatically after Apexo finishes!"]
```

- **Steer (Default — `Enter`):** Use this when you want to **correct or guide** the current task (*"Actually, use Tailwind CSS instead of plain CSS"*). Apexo reads your steering message at the very next safe pause between tool steps.
- **Queue (`Alt+Enter` in TUI; click **Queue** in Desktop Follow-up Dock):** Use this when you want to **line up the next task** without interrupting what Apexo is doing right now (*"Once you finish that, write a README for it"*).
  - In TUI, press **`Alt+Up`** on an empty prompt to pull the latest queued message back for editing.
  - In Desktop, expand the **Follow-up Dock** above the composer to **Send now** (promote to Steer), **Queue**, or **Edit**.
- **Interrupt (`Esc` twice in TUI, or Stop button in Desktop):** Stops the active run immediately and **pauses** any queued messages (`PAUSED` badge) so nothing fires by surprise.

---

## 5.3 Managing Multiple Sessions: The Agent Dashboard (`Ctrl+\`)

Running several tasks at once (for example, refactoring in one session while debugging in another)?

Press **`Ctrl+\`** (or type **`/dashboard`** / `/sessions`) in the TUI or Desktop to open the live **Agent Dashboard**:

- Groups all your active sessions by status: **Awaiting input** (needs your permission or answer!), **Working**, and **Idle**.
- **Live Peek Panel:** Highlight any session with `Up`/`Down` to preview what it is currently doing without leaving your screen.
- **Act Directly from the Dashboard:**
  - Press **`1`–`9`** to answer a pending permission or question prompt right inside the dashboard!
  - Type a **quick reply** or dispatch a brand-new session (`Ctrl+S`).
  - Filter with `Ctrl+/` using plain text, `a:<agent>`, `s:<state>`, or `#tag`.
  - Pin (`Ctrl+T`), stop (`Ctrl+X`), or press `Ctrl+X` twice on an idle session to delete it.

---

## 5.4 Meet Apexo's Built-in Agents

Think of **Agents** as specialized roles with different tool permissions. You can switch your main agent anytime with **`Tab`** (TUI), **`Cmd/Ctrl+.`** (Desktop), or **`/agents`**.

### Primary Agents (You talk to these directly)

| Agent | Role | Can edit files? | Best used for |
| --- | --- | --- | --- |
| **`build`** *(Default)* | Full-power coding & project assistant | **Yes** (with permissions) | Everyday coding, fixing bugs, creating files, running tests, and building features |
| **`plan`** | Read-only architect & planner | **No** *(only writes plan files under `.apexo/plans/*.md`)* | Exploring an unfamiliar project, brainstorming designs, and reviewing a step-by-step plan before changing code |

### Subagents (Helper specialists called automatically or via `@`)

| Subagent | Role | Best used for |
| --- | --- | --- |
| **`explore`** | Fast, strictly read-only codebase researcher | Answering *"Where is login handled?"* or *"How does billing work?"* without cluttering your main chat or risking edits |
| **`general`** | General-purpose helper for multi-step parallel work | Running independent subtasks, background tasks, and scheduled `/loop` checks |

*(Apexo also uses three hidden internal helper agents behind the scenes—`title` to name your session, `compaction` to summarize long histories, and `summary` to summarize changes.)*

> [!TIP]
> **Quick Mode Cycling in TUI:** Press **`Shift+Tab`** to cycle smoothly through **Normal (`build`) → Plan (`plan`) → Auto-review (`/auto`) → Always-approve (`/always-approve`) → Normal**.

---

## 5.5 Plan Mode

For larger or unfamiliar changes, Plan Mode locks Apexo to read-only inspection so it can explore the project, clarify requirements, and write a Markdown plan under `.apexo/plans/` before touching any code.

### How to Use Plan Mode Step by Step

1. **Enter Plan Mode:**
   - Type `/plan` (or `/plan Add a dark-mode toggle to the settings page`), **or** press `Tab` to switch the agent badge from `build` to `plan`.
2. **Describe your goal:**
   - Apexo inspects your project, may pop up a **Question Dock** to ask about your preferences, and writes a structured plan.
3. **Review the plan anytime:**
   - Type `/view-plan` (or `/show-plan`) to inspect the saved plan file.
   - Ask for changes (*"Keep it simpler—skip database changes for now"*).
4. **Approve and execute:**
   - When you're happy, Apexo calls `plan_exit` and presents a **Plan approval** prompt:
     - Click **Approve** → Apexo switches back to `build` and implements the approved plan step by step!
     - Click **Keep planning** → stay in read-only Plan Mode to refine further.

---

[Manual Home](../README.md) | [简体中文版](../zh/05-sessions-agents-and-planning.md) | [← Previous: Terminal UI & Daily Workflows](04-terminal-and-daily-workflow.md) | [Next: Chapter 6 — Autonomous Features →](06-autonomous-features.md)
