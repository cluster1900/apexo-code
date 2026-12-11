[Manual Home](../README.md) | [简体中文版](../zh/06-autonomous-features.md) | [← Previous: Sessions, Agents & Plan Mode](05-sessions-agents-and-planning.md) | [Next: Memory & Project Context →](07-memory-and-project-context.md)

# Chapter 6: Autonomous Features (Goals, Workflows, Code Review, Tasks & Side Questions)

## 6.1 Which Feature Should I Use?

When you move beyond single-turn chat, Apexo provides specialized tools for larger jobs:

| What you want to accomplish | Feature to use |
| --- | --- |
| *"Keep iterating until this whole feature is built AND independently verified to work."* | **Autonomous Goal** (`/goal`) |
| *"Research a complex topic thoroughly across many angles and produce a verified report."* | **Deep Research** (`/deep-research`) |
| *"Run a repeatable multi-step pipeline with parallel subagents and human checkpoints."* | **Workflows** (`/workflow`) |
| *"Audit my uncommitted edits, branch diff, commit, or PR for real bugs without touching any files."* | **Structured Code Review** (`/review`) |
| *"Watch a server/build in the background or check something every 30 minutes."* | **Background Tasks & Loops** (`/tasks`, `/loop`) |
| *"Quick question while Apexo is busy — don't stop or mess up my main conversation!"* | **Side Question** (`/btw`) |

```mermaid
flowchart LR
    Need["What do you need right now?"]
    Need -->|"Quick side Q while busy"| BTW["/btw Side Question"]
    Need -->|"Find bugs in git changes"| Review["/review Code Review"]
    Need -->|"Deep multi-angle research"| Research["/deep-research"]
    Need -->|"Repeat on a timer"| Loop["/loop + /tasks"]
    Need -->|"Keep iterating until verified"| Goal["/goal Autonomous Goal"]
    Need -->|"Custom multi-step script"| WF["/workflow"]
```

---

## 6.2 Autonomous Goals (`/goal`)

Normally, an AI assistant finishes one turn and waits for you to check its work and prompt it again. **Autonomous Goals** turn Apexo into a self-driving loop with **independent skeptical verification**:

1. **Plan & Execute:** Apexo creates a plan and works round by round toward your objective.
2. **Independent Verification Panel:** The worker agent **cannot** declare itself finished! When the worker believes the job is done, an independent panel of verifiers (default **3 independent verifiers**, configurable `1`–`5`) inspects the actual diff, files, and tests.
3. **Strategy Help on Stalls:** If verifications keep failing (default every 5 failed rounds), a strategist role steps in to recommend a new approach. If the same blocker repeats 3 rounds in a row, the Goal pauses cleanly and asks for your help.
4. **Closing Summary:** When verified complete, Apexo writes a concise summary and saves private review artifacts (`plan.md`, `verdict.json`, `details.md`, `changes.patch`).

### How to Use Goals

- **Desktop App:** Click the **Goal** button above the composer, or type `/goal`.
- **TUI & Desktop Slash Commands:**
  ```text
  /goal Fix all failing unit tests in packages/core and keep lint clean
  /goal Build a CSV export button with tests --budget 200000
  /goal status
  /goal pause
  /goal resume
  /goal clear
  ```

> [!IMPORTANT]
> **Built-in safety rails for Goals:**
> - **Token budgets** (`--budget <tokens>`) stop execution cleanly at safe boundaries (an in-flight API call can finish slightly over the exact number) and cannot be bypassed by clicking Resume.
> - **Restart safety:** If Apexo restarts while a Goal is running, the Goal comes back **paused**—it never silently burns paid model calls on restart.
> - Only one active Goal runs per session at a time.

---

## 6.3 Multi-Session Workflows (`/workflow`) & Deep Research (`/deep-research`)

### Deep Research (`/deep-research`)
Need a thorough, evidence-checked report before making a decision (for example, comparing libraries, auditing an architecture, or researching a migration)?

Run:
```text
/deep-research Compare SQLite and PostgreSQL for our local-first sync design
```

Behind the scenes, Apexo runs a built-in multi-session workflow:
1. Breaks your question into focused sub-questions.
2. Launches parallel **read-only** investigator child sessions.
3. Passes their findings through independent **evidence verifiers** (including URL provenance checks).
4. Produces a structured, verified final report—while keeping your main chat tidy!

### Custom Workflows (`/workflow`)
You can also write reusable multi-agent workflow scripts using **Rhai** (a lightweight safe scripting language executed by Apexo's bundled `apexo-workflow-script` helper).

- **Where to save custom workflows:**
  - Project-specific: `.apexo/workflows/<name>.rhai` (takes precedence)
  - Personal / global: `~/.config/apexo/workflows/<name>.rhai`
- **How to run or inspect:**
  - Click **Workflows** in Desktop or run `/workflow` in TUI/Desktop to open the visual Workflow Browser (browse, validate, launch, pause, resume, or stop).
  - Run directly from chat:
    ```text
    /workflow validate release-check
    /workflow run release-check {"target": "v1.4.0"}
    ```
- **Human checkpoints:** Workflows can call `await_user(kind, message)` to pause at a step, wait for your answer, and resume smoothly!

> [!NOTE]
> Workflow child sessions inherit your parent session's permissions, read-only stages strip file-editing tools automatically, and process restarts preserve workflow history without automatically re-running mid-script.

---

## 6.4 Structured Code Review (`/review` & `apexo review`)

Before committing code or merging a Pull Request, let Apexo run a **strictly read-only, grounded code review**:

- Takes a **frozen Git snapshot** of your diff (up to 500 files / 5 MiB) without modifying your Git index or `HEAD`.
- Runs an isolated read-only reviewer that **cannot edit files, run shell commands, or touch the network**—it can only inspect the captured diff and files.
- Ranks real, actionable defects by priority:
  - **`P0`** — Critical (data loss, security vulnerability, crash)
  - **`P1`** — Urgent (clear functional bug, broken behavior)
  - **`P2`** — Normal (edge case, reliability/maintainability issue)
  - **`P3`** — Minor (small improvement)
- Verifies every cited file path and line range against the exact snapshot (and warns you if files on disk changed afterward!).

### How to Run a Code Review

- **Desktop App:** Click the **Code review** pill above the composer (or type `/review`). Pick a target (**Uncommitted changes**, **Compare with base branch**, **Commit**, or **Pull request**), add optional focus notes (e.g. *"Focus on auth and error handling"*), and click **Start review**. Click any finding (`P0`–`P3`) to jump directly to the anchored code lines!
- **TUI:** Type `/review` or `/reviews` to open the Code Review dialog, pick your target, and filter findings by severity.
- **CLI (Great for CI / GitHub Actions!):**
  ```bash
  # Review uncommitted changes locally
  apexo review

  # Compare against main branch and fail CI (exit code 2) if any P0 or P1 bug is found
  apexo review --base main --fail-on P1

  # Review a specific commit or GitHub Pull Request
  apexo review --commit abc1234
  apexo review --pr 214 "Check permission edge cases"

  # Machine-readable JSON output
  apexo review --uncommitted --format json -o review.json
  ```

---

## 6.5 Background Tasks, Subagents, Monitor & Recurring Loops (`/tasks`, `/loop`)

### Viewing & Controlling Everything in `/tasks`
Type **`/tasks`** (or click **Tasks** in Desktop) to see one unified dashboard of:
- **Background Subagent Tasks** (helpers spawned by Apexo via `task` — optionally isolated in their own Git worktree!)
- **Background Shell Processes** (commands started in the background or moved there with **`Ctrl+B`**)
- **Event Monitors** (quiet background watchers that notify Apexo when matching log lines appear without wasting tokens polling)
- **Recurring Schedules** (created with `/loop`)

Inside the TUI `/tasks` dialog:
- `PageUp` / `PageDown` — scroll live output
- `Ctrl+E` — send a follow-up message to a running task
- `Ctrl+W` — wait 10s for output
- `Ctrl+X` — cancel/stop a task or process
- `Ctrl+R` — pause/resume a recurring schedule
- `Ctrl+D` — delete a schedule

### Recurring Tasks with `/loop`
Want Apexo to check something automatically every few minutes or hours (for example, monitoring a build, CI status, or server health)?

```text
/loop 15m Check if the staging deployment finished and summarize any errors
/loop 1h Review new open issues labeled bug
```

- **Intervals:** Supports `s` (seconds), `m` (minutes), `h` (hours), `d` (days), with a minimum interval of **60 seconds**.
- **Built-in guardrails:**
  - Automatically expires after **7 days** so forgotten timers don't run forever.
  - Overlapping ticks while a previous run is still busy are safely skipped.
  - After a process restart, schedules remain **paused** until you explicitly resume them in `/tasks`.
  - Manage or delete anytime via `/tasks`.

> [!NOTE]
> `/loop` is available in native session protocol mode and in the `grok-build` runtime profile.

---

## 6.6 Independent Side Questions (`/btw`)

Have you ever been in the middle of a big coding task—Apexo is halfway through editing 5 files—and you suddenly wonder *"Wait, what does that error code mean?"* or *"Which library did we pick earlier?"*

If you send a normal message, it interrupts or steers the main agent and clutters the conversation. **Use `/btw` instead!**

```text
/btw What does HTTP status 429 mean?
```

Even better—you can include `/btw` **anywhere** in a prompt, or click **Side question** in Desktop:
- Opens an independent side-question dialog that can **see your current conversation** for context.
- **Never interrupts** the main running turn, **never adds** to the main transcript, and **never runs tools** (strictly Q&A).
- Supports attaching screenshots/images too (up to 20 inline images).
- Closing the `/btw` panel leaves the answer streaming in the background; cancelling only stops that side question.

---

[Manual Home](../README.md) | [简体中文版](../zh/06-autonomous-features.md) | [← Previous: Sessions, Agents & Plan Mode](05-sessions-agents-and-planning.md) | [Next: Chapter 7 — Memory & Project Context →](07-memory-and-project-context.md)
