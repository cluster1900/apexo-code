[手册主页](../README.zh.md) | [English Version](../en/02-providers-and-models.md) | [← 上一章：快速入门](01-getting-started.md) | [下一章：桌面端使用指南 →](03-desktop-and-web-guide.md)

# 第 2 章：连接 AI 模型（提供商、登录与模型切换）

## 2.1 四个核心概念

- **提供商（Provider）：** 给 AI 供电的“服务商”，比如 Google、xAI、OpenAI、Anthropic、DeepSeek，或者运行在你自己电脑上的本地模型软件（如 Ollama）。
- **模型（Model）：** 具体的“AI 大脑型号”，比如 `google/gemini-2.5-pro`、`xai/grok-4.7`、`anthropic/claude-sonnet-4-5`、`openai/gpt-5`。在 Apexo 里统一写成 `提供商/模型名`。
- **API Key vs. OAuth 登录：**
  - **API Key** 是一串专属密钥（例如 `sk-...` 或 `AIza...`），从模型厂商官网控制台复制过来，按实际使用量计费（很多厂商也有免费额度）。
  - **OAuth / 原生登录** 是直接用你的账号在浏览器里授权登录（例如 **Google Antigravity** 或 **xAI SuperGrok / X Premium** 订阅），不用手动复制 API Key！
- **思考强度（Thinking Effort / Variant）：** 很多新一代模型支持在回答前先“深度思考”。强度越低越快越省钱；调高（如 `low`、`medium`、`high`、`xhigh`）处理复杂编程和排查 Bug 的准确率更高。

---

## 2.2 支持的提供商一览表

| 提供商 | 连接方式 | 对应环境变量（可选） |
| --- | --- | --- |
| **Google Antigravity** | 复用本机 `agy` CLI 的 Google 登录（已登录会自动识别，或在界面点 **Antigravity** 触发登录） | *（读取系统钥匙串 / `agy`）* |
| **xAI（Grok）** | **SuperGrok / X Premium 设备码 OAuth 登录**，或 **API Key** | `XAI_API_KEY` |
| **Google Gemini** | API Key（如 Google AI Studio 申请） | `GOOGLE_GENERATIVE_AI_API_KEY`（也支持 `GEMINI_API_KEY` / `GOOGLE_API_KEY`） |
| **OpenAI** | API Key（`sk-...`） | `OPENAI_API_KEY` |
| **Anthropic（Claude）** | API Key（`sk-ant-...`） | `ANTHROPIC_API_KEY` |
| **DeepSeek** | API Key（连接后自动发现 DeepSeek 模型列表） | `DEEPSEEK_API_KEY` |
| **自定义 OpenAI 兼容服务** | 桌面端 **设置 → 提供商 → 自定义提供商** 可视化表单，或写 `apexo.jsonc`（支持 Ollama、LM Studio、MiniMax、Qwen、vLLM 等） | 自定义 `{env:变量名}` |
| **Local Qwen 0.8B** *（本地加速器）* | `/local-qwen install` 或 `apexo local-qwen install` | `APEXO_LOCAL_QWEN_ENDPOINT` |

> [!NOTE]
> **我的密钥安全吗？存在哪里？**
> 所有凭据都只保存在你自己的电脑本地（如 `~/.local/share/apexo/auth.json`，权限 `0600`，以及本地 SQLite 数据库），绝不会上传给任何第三方。接入 Google Antigravity 时，Apexo 甚至不会复制你的刷新令牌，而是直接复用系统钥匙串中 `agy` 原生的登录态。

---

## 2.3 连接提供商

### 从哪里打开连接窗口？
- **桌面端：** 点击新建会话页的 **连接提供商**，或打开 **设置（`Cmd/Ctrl+,`）→ 提供商**，或在输入框打 `/connect`。
- **终端界面（TUI）：** 输入 `/connect`（或 `/login`）并回车。
- **命令行（CLI）：** 运行 `apexo auth login`（别名 `apexo providers login`）。

---

### 路线 A：Google Antigravity（免 API Key，复用 `agy` Google 登录）

如果你安装了 Antigravity CLI（`agy`），可以直接复用你的 Google Antigravity 账号：

1. 先按 [官方安装指南](https://www.antigravity.google/docs/cli/install/) 安装 `agy` CLI。
2. **如果本机 `agy` 已经登录：** 启动 Apexo 时会**自动检测并连接**！直接在模型下拉框里选 Antigravity 下的模型就能用。
3. **如果还没登录：**
   - 在 **桌面应用** 或 **终端 TUI**（`/connect`）中选择 **Antigravity**。
   - Apexo 会自动启动 `agy`（桌面端打开内置终端，本地 TUI 会暂时把终端交给 `agy`）并在浏览器打开 Google 登录页。
   - 登录完成一次后，Apexo 会自动检测到登录态并跳回模型选择界面。

> [!IMPORTANT]
> 命令行 `apexo auth login` 目前仅处理 OAuth 和 API Key（不包含外部 `agy` 登录）。如果你只用终端，先直接运行一次 `agy` 完成登录（Apexo 启动时会自动识别），或在 TUI 里输入 `/connect` 选择 Antigravity。更多细节见 [Antigravity 接入说明](../../antigravity.md)。

---

### 路线 B：xAI Grok（SuperGrok 订阅免密登录，或 API Key）

#### 方式 1：SuperGrok / X Premium 订阅（OAuth 设备码登录）
这种登录方式在本地电脑、SSH 远程服务器和 Docker 里都能顺利使用，不依赖本机回调端口：

- **桌面端 / TUI：** `/connect` → 选择 **xAI** → 选择 **SuperGrok Subscription**。
- **命令行：** 运行 `apexo auth login -p xai`，选择 **SuperGrok Subscription**。
- 屏幕会显示一个**验证网址**和一段**短验证码**。
- 用任意设备（电脑或手机浏览器）打开网址，输入验证码并确认授权。
- Apexo 会自动完成登录，如果本机有 Grok CLI 还会自动同步到 `~/.grok/auth.json`。

#### 方式 2：使用 xAI API Key
1. `/connect` → **xAI** → **Manually enter API Key**（或在命令行跑 `apexo auth login -p xai`）。
2. 粘贴你的 xAI API Key，回车保存（CLI 登录时会在线校验密钥有效性）。
3. *（备选）* 直接在系统环境变量中设置 `export XAI_API_KEY="你的密钥"`。

---

### 路线 C：API Key 类提供商（Google Gemini / OpenAI / Anthropic / DeepSeek）

1. 去对应厂商官网申请一个 API Key：
   - **Google Gemini：** Google AI Studio → 创建 API Key
   - **OpenAI：** OpenAI Platform → API keys（`sk-...` 开头）
   - **Anthropic（Claude）：** Anthropic Console → API keys（`sk-ant-...` 开头）
   - **DeepSeek：** DeepSeek 开放平台 → 创建 API Key
2. 打开 **设置 → 提供商**（桌面端）、输入 `/connect`（TUI）或运行 `apexo auth login`（CLI）。
3. 选择对应厂商，粘贴 API Key 提交即可。CLI 登录时会自动检查格式并在线探测一次 `/models` 接口，手滑贴错会立刻提醒。
4. *（备选）* 也可以直接在终端环境变量中配置：
   ```bash
   export GOOGLE_GENERATIVE_AI_API_KEY="你的密钥"
   # 或者 OPENAI_API_KEY / ANTHROPIC_API_KEY / DEEPSEEK_API_KEY
   ```

> [!NOTE]
> **关于 OpenAI：** 当前版本仅支持 **OpenAI API Key**（`sk-...`），不包含消费级 ChatGPT Plus/Pro 网页账号 OAuth 登录。

---

### 路线 D：自定义 / 本地 OpenAI 兼容模型（Ollama、LM Studio、MiniMax、Qwen、vLLM 等）

想用自己电脑上跑的免费离线模型（**Ollama**、**LM Studio**），或者国内/第三方 OpenAI 兼容接口（**MiniMax**、**通义千问 Qwen**、**OpenRouter**、**vLLM**）？

#### 方式 1：桌面端表单配置（推荐）
1. 打开 **设置（`Cmd/Ctrl+,`）→ 提供商**（或新建会话页点 **自定义提供商**）。
2. 点击 **自定义提供商（Custom provider）**，按提示填写：
   - **Provider ID：** 英文小写标识，比如 `ollama` 或 `minimax`（仅含字母、数字、`-`、`_`）。
   - **名称（Name）：** 界面显示名，比如 `本地 Ollama` 或 `MiniMax`。
   - **Base URL：** 接口地址，例如：
     - Ollama：`http://127.0.0.1:11434/v1`
     - LM Studio：`http://127.0.0.1:1234/v1`
     - MiniMax：`https://api.minimax.cn/v1`
   - **API Key：** 对应服务商的密钥（本地 Ollama/LM Studio 随便填个占位词如 `ollama` 即可）。
   - **API Mode：** 保持 `auto`（也可手动选 `chat` 标准补全接口或 `responses` 接口）。
   - **Models：** 添加一个或多个模型 ID（填写服务端要求的准确模型名，如 `qwen3:14b`、`MiniMax-M2.7`），还可按需配置思考强度档位。
3. 保存后，模型会立刻出现在选择器里！

#### 配置文件方式（编辑 `~/.config/apexo/apexo.jsonc` 或项目 `apexo.jsonc`）
适合命令行用户或团队共享配置：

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

配置完成后在终端跑一条命令确认识别成功：

```bash
apexo models
```

---

## 2.4 切换模型、调节思考强度与管理列表

### 随时切换模型
- **桌面端：** 点击输入框下方的**模型按钮**（或按 `Cmd/Ctrl+'`，或打 `/models`）。
- **终端界面（TUI）：** 输入 `/models`（缩写 `/m`，或按 `Ctrl+X` 再按 `M`）。
  - 小技巧：在模型列表按 `Ctrl+F` 可**收藏**常用模型；平时按 `F2` / `Shift+F2` 可在最近用过的模型之间一键来回切换！
  - 一行直达：直接输入 `/model google/gemini-2.5-pro high` 可同时切换模型和思考强度！
- **命令行启动指定：** `apexo -m xai/grok-4.7` 或 `apexo run -m google/gemini-2.5-pro "解释这个项目"`。

### 调节思考强度（Reasoning Effort）
如果当前模型支持多档思考强度（例如 `low`、`medium`、`high`、`xhigh`）：
- **桌面端：** 点击模型旁边的思考强度下拉菜单，或按 `Shift+Cmd/Ctrl+D`，或输入 `/effort`。
- **终端界面（TUI）：** 按 `Ctrl+T` 循环切换，或输入 `/effort low` / `/effort medium` / `/effort high` / `/effort xhigh`。
- **命令行：** 加上 `--variant low`（或 `medium` / `high`）。

### 精简模型下拉列表
在桌面端打开 **设置 → 模型**，可以逐个开关每个模型，把不需要的型号藏起来，列表更清爽。

### 退出登录 / 断开提供商
- **桌面端：** **设置 → 提供商** → 点击对应提供商旁的断开按钮（或输入 `/logout`）。
- **终端界面：** 输入 `/logout` 选择要移除的提供商。
- **命令行：** 运行 `apexo auth logout`（或 `apexo auth logout <提供商ID>`）。

> [!NOTE]
> 在 Apexo 里断开 **Antigravity** 只会移除 Apexo 的连接记录，**不会**退出你本机的 `agy` 登录态。如果希望彻底停用它，请在 `apexo.jsonc` 中把 `"antigravity"` 加入 `disabled_providers`。

---

## 2.5 可选：内置 Local Qwen 0.8B 边缘加速器

<a id="local-qwen"></a>

Apexo 内置了一个可选的本地小模型加速器 **Local Qwen 0.8B**（默认下载约 610 MB 的本地 GGUF 模型），以 **0 云端 Token 成本** 自动分担 5 项高频杂活：

1. **轻量小模型任务（`smallModel`）：** 自动生成会话标题和简短摘要。
2. **JSON 参数自愈（`schemaHeal`）：** 在工具执行前自动修复格式轻微出错的 JSON 参数。
3. **冗长日志压缩（`logCompress`）：** 当终端命令输出超过 **4,000 字符** 时，自动提炼成 20 行以内的关键报错与失败测试（完整原始日志会自动保存到临时文件并附上路径，不丢信息！）。
4. **复杂度分流（`effortTriage`）：** 自动判断提示词复杂度和意图。
5. **权限风险解读（`permissionAssist`）：** 用一句话帮你解释这条待确认命令是安全只读、需谨慎还是有破坏性。

### 启用方法
- **自动拉起本地服务的前提：** 本机已安装 `llama-server`（来自 [llama.cpp](https://github.com/ggml-org/llama.cpp)，如 macOS 可执行 `brew install llama.cpp`）——**或者**直接指向你已运行的其他本地 OpenAI 兼容服务（如 Ollama / LM Studio）。
- **在 TUI 或桌面端输入 `/local-qwen`** 打开交互菜单，或直接运行子命令：
  - `/local-qwen install` — 自动下载模型并启用
  - `/local-qwen endpoint http://127.0.0.1:8080/v1` — 改连已有的本地模型服务
  - `/local-qwen status` — 检查模型文件、`llama-server` 与服务状态
  - `/local-qwen disable` — 暂时关闭（保留已下载模型）
  - `/local-qwen remove --purge` — 彻底卸载并删除缓存模型文件
- **在命令行中：** 同样支持 `apexo local-qwen status|install|endpoint|enable|disable|remove`。

---

[手册主页](../README.zh.md) | [English Version](../en/02-providers-and-models.md) | [← 上一章：快速入门](01-getting-started.md) | [下一章：第 3 章 — 桌面端使用指南 →](03-desktop-and-web-guide.md)
