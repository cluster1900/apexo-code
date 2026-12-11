[Manual Home](../README.md) | [简体中文版](../zh/02-providers-and-models.md) | [← Previous: Getting Started](01-getting-started.md) | [Next: Desktop App Guide →](03-desktop-and-web-guide.md)

# Chapter 2: Connecting AI Models (Providers, Login & Model Selection)

## 2.1 Key Concepts

Four core terms used throughout Apexo:

- **Provider (AI Service Company):** The service supplying the AI—for example Google, xAI, OpenAI, Anthropic, DeepSeek, or a local server like Ollama running on your own PC.
- **Model (The AI Brain):** A specific AI version from a provider—for example `google/gemini-2.5-pro`, `xai/grok-4.7`, `anthropic/claude-sonnet-4-5`, or `openai/gpt-5`. In Apexo, full model IDs are written as `provider/model-name`.
- **API Key vs. OAuth Login:**
  - An **API Key** is a secret password string (like `sk-...` or `AIza...`) you copy from a provider's developer console. You pay the provider directly based on usage (many offer free tiers too).
  - **OAuth / Native Login** lets you sign in with an existing consumer subscription (such as your **Google Antigravity** `agy` login or **xAI SuperGrok / X Premium** account) through your browser—no API key copying required!
- **Reasoning / Thinking Effort (Variant):** Many modern models can "think" longer before answering. Lower effort is faster and cheaper; higher effort (`low`, `medium`, `high`, `xhigh`) solves harder coding and debugging tasks more reliably.

---

## 2.2 Supported Providers at a Glance

| Provider | How you can connect | Environment variable (optional) |
| --- | --- | --- |
| **Google Antigravity** | Native `agy` CLI Google login (auto-detected if already signed in, or click **Antigravity** in Desktop/TUI) | *(uses OS keyring / `agy`)* |
| **xAI (Grok)** | **SuperGrok / X Premium OAuth** (device code in browser) **or** API Key | `XAI_API_KEY` |
| **Google Gemini** | API Key (e.g., from Google AI Studio) | `GOOGLE_GENERATIVE_AI_API_KEY` (or `GEMINI_API_KEY` / `GOOGLE_API_KEY`) |
| **OpenAI** | API Key (`sk-...`) | `OPENAI_API_KEY` |
| **Anthropic (Claude)** | API Key (`sk-ant-...`) | `ANTHROPIC_API_KEY` |
| **DeepSeek** | API Key (auto-discovers DeepSeek models) | `DEEPSEEK_API_KEY` |
| **Custom OpenAI-Compatible** | Visual form in **Settings → Providers → Custom provider** or `apexo.jsonc` (Ollama, LM Studio, MiniMax, Qwen, vLLM, etc.) | Custom `{env:VAR_NAME}` |
| **Local Qwen 0.8B** *(Edge Accelerator)* | `/local-qwen install` or `apexo local-qwen install` | `APEXO_LOCAL_QWEN_ENDPOINT` |

> [!NOTE]
> **Where are my keys stored?**
> Credentials are saved locally on your computer (`~/.local/share/apexo/auth.json` with private `0600` file permissions and/or Apexo's local SQLite credential store). For Google Antigravity, Apexo never copies your refresh token—it references the native `agy` login stored in your OS keyring.

---

## 2.3 Step-by-Step: Connecting Your First Provider

### Where to Open the Provider Menu
- **Desktop App:** Click **Connect provider** on the New Session screen, or open **Settings (`Cmd/Ctrl+,`) → Providers**, or type `/connect`.
- **Terminal UI (TUI):** Type `/connect` (or `/login`) and press `Enter`.
- **Command Line (CLI):** Run `apexo auth login` (or `apexo providers login`).

---

### Path A: Google Antigravity (Reuse Native `agy` Login)

If you use the Antigravity CLI (`agy`), Apexo can connect to your Google Antigravity account directly without creating an API key.

1. Make sure the `agy` CLI is installed ([official installation instructions](https://www.antigravity.google/docs/cli/install/)).
2. **If you are already signed in to `agy`:** Apexo detects your login **automatically** on startup! Just pick an Antigravity model from the model selector.
3. **If you have not signed in yet:**
   - Open **Connect provider** in the **Desktop App** or **TUI** (`/connect`), and choose **Antigravity**.
   - Apexo starts `agy` (in an embedded terminal on Desktop, or temporarily handing over your terminal in local TUI) and opens Google sign-in in your browser.
   - Finish signing in once; Apexo detects the saved login automatically and brings you back to model selection.

> [!IMPORTANT]
> The non-interactive `apexo auth login` CLI command handles OAuth and API keys only (not external `agy` login). To connect Antigravity from a terminal, either run `agy` directly once (Apexo will auto-detect it) or run `/connect` inside the TUI / Desktop App. See the full [Antigravity setup guide](../../antigravity.md) for details.

---

### Path B: xAI Grok (SuperGrok Subscription or API Key)

You can connect xAI in two ways:

#### Method 1: SuperGrok / X Premium Subscription (OAuth Device Code)
This works cleanly on desktops **and** over SSH / remote servers / Docker because it does not need a local browser callback!

- **Desktop / TUI:** Open `/connect` → select **xAI** → choose **SuperGrok Subscription**.
- **CLI:** Run:
  ```bash
  apexo auth login -p xai
  ```
  and pick **SuperGrok Subscription**.
- Apexo displays a **verification URL** and a **short code**.
- Open that URL in any web browser (even on your phone), enter the code, and approve access.
- Apexo automatically finishes login and syncs the token with `~/.grok/auth.json` if you also use Grok CLI.

#### Method 2: xAI API Key
1. Open `/connect` → **xAI** → **Manually enter API Key** (or run `apexo auth login -p xai`).
2. Paste your xAI API key and press `Enter`. Apexo verifies the key live before saving.
3. *(Alternative)* Set `export XAI_API_KEY="your-key"` in your shell profile.

---

### Path C: API Key Providers (Google Gemini, OpenAI, Anthropic, DeepSeek)

1. Get an API key from your chosen provider's console:
   - **Google Gemini:** Google AI Studio → Create API key
   - **OpenAI:** OpenAI Platform → API keys (`sk-...`)
   - **Anthropic (Claude):** Anthropic Console → API keys (`sk-ant-...`)
   - **DeepSeek:** DeepSeek Platform → API keys
2. Open **Settings → Providers** (Desktop), type `/connect` (TUI), or run `apexo auth login` (CLI).
3. Choose the provider, paste your API key, and submit.
   - When connecting via the CLI, Apexo automatically validates the key format and tests it against the provider's `/models` endpoint so typos are caught right away.
4. *(Alternative)* Set the environment variable instead of storing a key:
   ```bash
   export GOOGLE_GENERATIVE_AI_API_KEY="your-key"
   # or OPENAI_API_KEY / ANTHROPIC_API_KEY / DEEPSEEK_API_KEY
   ```

> [!NOTE]
> **OpenAI uses API keys only.** Consumer ChatGPT Plus/Pro OAuth login is not included in Apexo—connect OpenAI using a standard OpenAI Platform API key (`sk-...`).

---

### Path D: Custom / OpenAI-Compatible & Local Models (Ollama, LM Studio, MiniMax, Qwen, vLLM)

Want to use a completely free local model running on your own laptop (like **Ollama** or **LM Studio**), or a third-party service like **MiniMax**, **Qwen**, **OpenRouter**, or **vLLM**?

#### Option 1: Desktop App Form (Recommended)
1. Open **Settings (`Cmd/Ctrl+,`) → Providers** (or click **Custom provider** on the New Session page).
2. Click **Custom provider** and fill in the fields:
   - **Provider ID:** A short lowercase ID like `ollama` or `minimax` (letters, numbers, `-`, `_`).
   - **Name:** Friendly label like `Local Ollama` or `MiniMax`.
   - **Base URL:** The server's OpenAI-compatible URL, for example:
     - Ollama: `http://127.0.0.1:11434/v1`
     - LM Studio: `http://127.0.0.1:1234/v1`
     - MiniMax: `https://api.minimax.cn/v1`
   - **API Key:** Your service's key (for local Ollama/LM Studio, any placeholder like `ollama` works if required).
   - **API Mode:** Leave on `auto` (or choose `chat` for standard `/chat/completions`, or `responses` for OpenAI Responses API).
   - **Models:** Add one or more model IDs (exact name the server expects, e.g. `qwen3:14b` or `MiniMax-M2.7`) and optional reasoning effort levels.
3. Click **Save**. Your custom models appear immediately in the model selector!

#### Config File Way (`~/.config/apexo/apexo.jsonc` or project `apexo.jsonc`)
If you prefer editing a config file (great for CLI/TUI users or sharing with a team):

```jsonc
{
  "$schema": "https://raw.githubusercontent.com/cluster1900/apexo-code/main/schemas/config.json",
  "model": "custom/MiniMax-M2.7",
  "provider": {
    "custom": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Custom OpenAI-Compatible",
      "options": {
        "baseURL": "https://api.minimax.cn/v1",
        "apiKey": "{env:CUSTOM_API_KEY}",
      },
      "models": {
        "MiniMax-M2.7": {
          "name": "MiniMax M2.7",
        },
      },
    },
  },
}
```

Then verify your setup in the terminal:

```bash
apexo models
```

---

## 2.4 Switching Models, Adjusting Thinking Effort & Managing Visibility

### Switching Models Anytime
- **Desktop App:** Click the **model pill** below the composer (or press `Cmd/Ctrl+'`, or type `/models`).
- **TUI:** Type `/models` (or `/m`, or press `Ctrl+X` then `M`).
  - Tip: Press `Ctrl+F` inside the TUI model picker to **Favorite** a model, or press `F2` / `Shift+F2` to quickly cycle through recently used models!
  - Power move: Jump directly by typing `/model google/gemini-2.5-pro high` (switches both model and reasoning effort in one line!).
- **CLI:** Pass `-m provider/model` when launching, e.g. `apexo -m xai/grok-4.7` or `apexo run -m google/gemini-2.5-pro "explain this repo"`.

### Adjusting Reasoning / Thinking Effort
When a model supports multiple thinking tiers (such as `low`, `medium`, `high`, or `xhigh`):
- **Desktop App:** Use the **thinking effort dropdown** next to the model selector, press `Shift+Cmd/Ctrl+D`, or type `/effort`.
- **TUI:** Press `Ctrl+T` to cycle variants, or type `/effort low`, `/effort medium`, `/effort high`, or `/effort xhigh`.
- **CLI:** Pass `--variant low` (or `medium` / `high`).

### Hiding Clutter in the Model Picker
In the Desktop App, open **Settings → Models** to toggle individual models on or off so only the models you actually use appear in your dropdown.

### Disconnecting / Logging Out of a Provider
- **Desktop App:** **Settings → Providers** → click **Disconnect** next to the provider (or type `/logout`).
- **TUI:** Type `/logout` and choose the provider.
- **CLI:** Run `apexo auth logout` (or `apexo auth logout <provider>`).

> [!NOTE]
> Disconnecting **Antigravity** inside Apexo removes Apexo's reference, **not** your `agy` CLI login. If `agy` is still signed in, Apexo may detect it again on next launch unless you add `"antigravity"` to `disabled_providers` in `apexo.jsonc`.

---

## 2.5 Optional: Local Qwen 0.8B Edge Accelerator

<a id="local-qwen"></a>

Apexo includes an optional built-in **Local Qwen 0.8B** accelerator that runs a tiny local model (~610 MB GGUF) on your own computer to handle background housekeeping at **zero cloud token cost**:

1. **Small-model tasks** (such as generating session titles and short summaries)
2. **Schema Heal** (automatically fixes malformed JSON tool arguments before execution)
3. **Log Compression** (summarizes noisy shell outputs longer than 4,000 characters to under 20 lines of key errors—while saving the full raw log to disk)
4. **Effort Triage** (classifies prompt complexity and intent)
5. **Permission Assist** (explains whether a requested command is safe read-only, caution, or destructive)

### How to Set It Up
- **Prerequisite for auto-launch:** Have `llama-server` (from [llama.cpp](https://github.com/ggml-org/llama.cpp)) installed on your `PATH` (for example via `brew install llama.cpp` on macOS)—*or* point Apexo at any running local OpenAI-compatible server (like Ollama or LM Studio).
- **In TUI or Desktop:** Type `/local-qwen` to open the interactive setup menu, or run:
  - `/local-qwen install` — downloads the ~610 MB model and enables the accelerator
  - `/local-qwen endpoint http://127.0.0.1:8080/v1` — connect to an existing local server instead
  - `/local-qwen status` — check download, `llama-server`, and server health
  - `/local-qwen disable` — turn off while keeping the downloaded model
  - `/local-qwen remove --purge` — uninstall and delete cached weights
- **In CLI:** The exact same subcommands work via `apexo local-qwen status|install|endpoint|enable|disable|remove`.

---

[Manual Home](../README.md) | [简体中文版](../zh/02-providers-and-models.md) | [← Previous: Getting Started](01-getting-started.md) | [Next: Chapter 3 — Desktop App Guide →](03-desktop-and-web-guide.md)
