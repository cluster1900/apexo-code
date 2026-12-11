[Manual Home](../README.md) | [简体中文版](../zh/01-getting-started.md) | [Next: Connecting AI Models →](02-providers-and-models.md)

# Chapter 1: Getting Started

## 1.1 What Is Apexo?

If you have ever used a web-based AI chat (like ChatGPT, Gemini, or Grok in a browser), you know the routine: you copy text or code from your computer, paste it into a browser window, copy the AI's answer back, paste it into a file, run a test, copy the error message, and repeat.

**Apexo removes all that copy-and-paste.**

Apexo is an **open-source coding agent** that runs directly on your own computer. Instead of only *talking* about files, Apexo can—**always with your permission**—actually:

- Read files and folders inside the project you choose
- Search across hundreds of files in seconds
- Create new files or edit existing ones cleanly (and show you an exact before-and-after diff)
- Run terminal commands (like installing packages, building apps, or running tests)
- Plan complex tasks before touching a single file
- Undo its own edits if you don't like the result

```mermaid
flowchart LR
    You["You (Desktop App / Terminal TUI)"] <--> Apexo["Apexo Local Runtime (on your computer)"]
    Apexo <--> Files["Your Project Files & Tools"]
    Apexo <--> AI["Your Chosen AI Provider (Google / xAI / OpenAI / Anthropic / Local)"]
```

### Why "100% Local" Matters

Apexo does **not** route your prompts through an Apexo company cloud, charge a middleman subscription, show ads, or lock you into a single AI vendor:

- Everything (the app, conversation history, settings, credentials, and tools) lives **on your own computer**.
- Apexo talks **directly** to whichever AI provider you connect (or even a completely local AI running on your own machine, such as Ollama or LM Studio).

---

## 1.2 Desktop App vs. Terminal UI (TUI): Which Should You Choose?

Apexo gives you **two main ways to work** powered by the exact same local engine. They share the same saved conversations, settings, and capabilities—you can switch between them freely anytime!

| Interface | Best for | How it looks & feels | Requires terminal? |
| --- | --- | --- | --- |
| **Desktop App** *(Recommended)* | Users who prefer a visual interface on macOS, Windows, or Linux | A standalone app with tabs, drag-and-drop file/image attachments, side-by-side diff review, settings pages, and **62 UI languages** | **No** |
| **Terminal UI (TUI)** | Developers who live in the terminal, keyboard-first workflows, or quick scripts (`apexo run`) | Fast keyboard-first terminal interface (`apexo`) with slash commands, shortcuts, and built-in diff viewer | Yes |

> [!TIP]
> If you are unsure which to choose, start with the **Desktop App** — it sets up automatically on first launch and requires no terminal commands. You can install the CLI later whenever you need it.

---

## 1.3 Installing Apexo

### Option A: Install the Desktop App

The Desktop App includes everything it needs built in—you do **not** need to install Node.js, Bun, or the CLI separately.

1. Open the **[GitHub Releases page](https://github.com/cluster1900/apexo-code/releases/latest)** in your browser.
2. Scroll down and expand **Assets**.
3. Download the installer that matches your computer:

| Your computer | File to download | How to install |
| --- | --- | --- |
| **macOS (Apple Silicon — M1 / M2 / M3 / M4)** | `apexo-desktop-mac-arm64.dmg` (or `.zip`) | Double-click the `.dmg`, then drag **Apexo** into **Applications** |
| **Windows (64-bit / x64)** | `apexo-desktop-win-x64.exe` | Double-click the `.exe` installer and follow the prompts |
| **Linux (Ubuntu / Debian x64)** | `apexo-desktop-linux-amd64.deb` | Run `sudo apt install ./apexo-desktop-linux-amd64.deb` |
| **Linux (Fedora / RHEL x64)** | `apexo-desktop-linux-x86_64.rpm` | Run `sudo dnf install ./apexo-desktop-linux-x86_64.rpm` |
| **Linux (Portable x64)** | `apexo-desktop-linux-x86_64.AppImage` | Right-click → Properties → Allow executing (or `chmod +x`), then open |

> [!NOTE]
> **First-time security popups on macOS and Windows are normal.**
> Current macOS Desktop builds use an ad-hoc signature (not Apple notarized), and Windows builds do not yet have a paid publisher certificate.
> - **macOS:** If macOS blocks the app, open **System Settings → Privacy & Security**, scroll down to the Apexo message, and click **Open Anyway** (after verifying you downloaded it from the official GitHub Releases page).
> - **Windows:** If Windows SmartScreen appears, click **More info → Run anyway** after verifying the download source.
> - Want extra peace of mind? You can verify your file's SHA-256 checksum against the `SHA256SUMS` file in the same release (see the [detailed installation guide](../../installation.md)).

**Updating Desktop later:** The Desktop App does not auto-update yet. To upgrade later, check **Help → Check for Updates...** and download/install the newer version from GitHub Releases (your saved sessions and settings are preserved).

---

### Option B: Install the Terminal UI (TUI / CLI)

Choose **one** of these three methods:

#### Method 1: Quick Install Script (macOS & Linux — no Node.js required)
Open your **Terminal** app and paste:

```bash
curl -fsSL https://raw.githubusercontent.com/cluster1900/apexo-code/main/install | bash
```

Close and reopen your terminal, then check that it works:

```bash
apexo --version
```

#### Method 2: Install via npm (macOS, Linux & Windows)
If you have [Node.js 22 or newer](https://nodejs.org/) installed:

```bash
npm install -g apexo-code
apexo --version
```

> [!WARNING]
> Do **not** add `--omit=optional` when running `npm install -g apexo-code` — Apexo uses optional dependencies to download the right binary for your operating system and CPU.

#### Method 3: Standalone Download (No Node.js, works on Windows too)
Download the matching `apexo-<os>-<arch>` archive from [GitHub Releases](https://github.com/cluster1900/apexo-code/releases/latest) (for example, `apexo-windows-x64.zip` or `apexo-darwin-arm64.zip`), extract it, and keep **both** executables (`apexo` and `apexo-workflow-script`) together in the same folder added to your `PATH`.

For full platform tables, PowerShell commands, `PATH` troubleshooting, and building from source, see the [detailed installation guide](../../installation.md).

---

## 1.4 First Launch Walkthrough

### If You Installed the Desktop App

1. Open **Apexo** from Applications (macOS), the Start Menu (Windows), or your Linux app launcher.
2. On a brand-new installation, Apexo automatically creates a starter folder at `~/Documents/Default Project` and opens a ready-to-use **New session** tab—no manual setup needed!
3. *(Optional)* Switch the interface language right away:
   - Press `Cmd+,` (macOS) or `Ctrl+,` (Windows/Linux) to open **Settings**.
   - Under **General → Preferences → Language**, pick from **62 supported languages** (including English, 简体中文, 繁體中文, 日本語, 한국어, Deutsch, Español, Français, and more). Menus update immediately!
4. Below the chat box, you will see **"Connect a model provider to get started"** — click **Connect provider** and follow [Chapter 2](02-providers-and-models.md) to hook up an AI brain.

### If You Installed the Terminal UI (TUI)

1. Open your terminal and move into any folder you want to work in (or create a fresh practice folder):
   ```bash
   mkdir my-first-apexo && cd my-first-apexo
   ```
2. Connect an AI provider (explained step by step in [Chapter 2](02-providers-and-models.md)):
   ```bash
   apexo auth login
   ```
3. Launch the interactive Terminal UI:
   ```bash
   apexo
   ```

---

## 1.5 Your First Task

Once you have connected an AI provider ([Chapter 2](02-providers-and-models.md)), try this quick walkthrough in your starter folder (`Default Project` or `my-first-apexo`):

1. Click into the prompt box and type:
   > `Create a clean personal bio web page in index.html with a dark/light mode toggle button, and briefly explain what you built.`
2. Press **Enter**.
3. Watch Apexo work:
   - Apexo creates `index.html` inside your project folder.
   - If Apexo asks for **Permission**, review the action and click **Allow once** (or press `Enter` in TUI).
4. Open `index.html` in your web browser to inspect the result.
5. Try a follow-up request in the same conversation:
   > `Change the accent color to forest green and add a section for my favorite books.`
6. To revert the last change, type `/undo` and press `Enter`.

> [!TIP]
> **Two key controls:**
> - **Stop mid-task:** Click **Stop** (Desktop) or press `Esc` twice quickly (TUI).
> - **Undo the last change:** Type `/undo`.

---

[Manual Home](../README.md) | [简体中文版](../zh/01-getting-started.md) | [Next: Chapter 2 — Connecting AI Models →](02-providers-and-models.md)
