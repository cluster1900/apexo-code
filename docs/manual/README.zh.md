<p align="center">
  <img src="../assets/apexo-wordmark.png" alt="Apexo" width="320">
</p>
<p align="center">
  <b>Apexo 功能使用手册</b>
</p>
<p align="center">
  <a href="../../README.zh.md">← 返回 README</a> |
  <a href="README.md">English</a> |
  <b>简体中文</b>
</p>

---

本手册覆盖 Apexo 从安装、连接模型到桌面端（Desktop）与终端界面（TUI）日常操作、自主目标、代码审查、权限沙盒及插件扩展的完整使用方法。

> [!TIP]
> 偏好图形界面可直接从 **Apexo 桌面应用（Desktop App）** 开始：安装打开后点击 **连接提供商** 即可直接使用，界面原生支持 **62 种语言（含简体中文）**，无需打开终端。

---

## 阅读路线

| 目标 | 推荐章节 |
| --- | --- |
| **首次上手（桌面端）** | [第 1 章](zh/01-getting-started.md) → [第 2 章](zh/02-providers-and-models.md) → [第 3 章](zh/03-desktop-and-web-guide.md)（陌生术语可随时查阅 [术语表](zh/10-configuration-cli-and-troubleshooting.md#beginner-glossary)） |
| **终端（TUI）工作流** | [第 1 章](zh/01-getting-started.md) → [第 2 章](zh/02-providers-and-models.md) → [第 4 章](zh/04-terminal-and-daily-workflow.md) → [第 5 章](zh/05-sessions-agents-and-planning.md) |
| **自动化任务与项目记忆** | [第 6 章：自主目标、工作流、审查与后台任务](zh/06-autonomous-features.md) 和 [第 7 章：持久记忆与项目规则](zh/07-memory-and-project-context.md) |
| **安全沙盒与扩展能力** | [第 8 章：安全、权限与原生沙盒](zh/08-safety-permissions-and-sandbox.md) 和 [第 9 章：插件、MCP、钩子与编辑器集成](zh/09-extensions-mcp-plugins-and-hooks.md) |
| **速查命令与排错** | [第 10 章：配置、命令速查、排错与术语表](zh/10-configuration-cli-and-troubleshooting.md) |

---

## 章节目录

### 第一篇：快速入门

| 章节 | 主题 | 内容概要 |
| --- | --- | --- |
| **[01. 快速入门](zh/01-getting-started.md)** | 概览、安装与首次启动 | 本地运行机制、桌面端与终端（TUI）选择、各平台安装与首次任务 |
| **[02. 连接 AI 模型](zh/02-providers-and-models.md)** | 提供商、登录与模型切换 | 接入 Google Antigravity、xAI Grok、Gemini、OpenAI、Anthropic、DeepSeek、Ollama/自定义服务及 Local Qwen 0.8B |
| **[03. 桌面端使用指南](zh/03-desktop-and-web-guide.md)** | 桌面端功能全览 | 语言与主题、项目与会话管理、多标签与多窗口、附件、交互卡片、差异审查、内置终端及 Windows WSL |

### 第二篇：日常工作流

| 章节 | 主题 | 内容概要 |
| --- | --- | --- |
| **[04. 终端界面（TUI）与日常工作流](zh/04-terminal-and-daily-workflow.md)** | 终端界面使用 | 启动 `apexo`、`@` 文件与行号、`!` Shell 模式、`/` 与 `Tab` 补全、显示模式、`/diff` 与快捷键 |
| **[05. 会话管理、内置智能体与规划模式](zh/05-sessions-agents-and-planning.md)** | 会话与角色控制 | 纠偏与排队、中断（连按两次 `Esc`）、撤销/重做/时间线/分叉/压缩/导出、多会话看板（`Ctrl+\`）、内置智能体与 `/plan` |

### 第三篇：自动化、记忆与安全

| 章节 | 主题 | 内容概要 |
| --- | --- | --- |
| **[06. 进阶自动化功能](zh/06-autonomous-features.md)** | 目标、工作流、审查、任务与旁路提问 | 使用 `/goal`、`/workflow`、`/deep-research`、`/review`、`/tasks`、`/loop` 和 `/btw` |
| **[07. 持久记忆与项目规则](zh/07-memory-and-project-context.md)** | 规则与跨会话记忆 | 上下文窗口、用 `/init` 创建 `AGENTS.md`、持久记忆（`/memory`、`/remember`、`/flush`、`/dream`）、`@` 引用与 `.apexo/` 自定义 |
| **[08. 安全、权限与原生沙盒](zh/08-safety-permissions-and-sandbox.md)** | 权限与隔离 | 手动询问 vs 智能审查（`/auto`）vs 始终允许（`Ctrl+O`）、权限范围、原生命令沙盒（`/sandbox`）与仓库钩子信任 |

### 第四篇：扩展与速查

| 章节 | 主题 | 内容概要 |
| --- | --- | --- |
| **[09. 插件、MCP、钩子与编辑器集成](zh/09-extensions-mcp-plugins-and-hooks.md)** | 扩展能力 | 插件商店、官方插件（Network Assessment、Computer Use、Local Qwen）、可视化 MCP 与表单、钩子、LSP、ACP 与 `/import-claude` |
| **[10. 配置、命令速查、排错与术语表](zh/10-configuration-cli-and-troubleshooting.md)** | 工具书与速查 | `apexo.jsonc` / `tui.json` 模板、CLI 与斜杠命令速查表、环境变量、`apexo doctor` 排错与术语表 |

---

## 常用操作速查

- **打开桌面应用：** 启动 **Apexo** → 点击 **连接提供商** → 输入需求 → 按回车发送。
- **打开终端界面（TUI）：** 在任意项目文件夹运行 `apexo`。
- **打开命令面板：** `Cmd+K`（macOS 桌面端）、`Ctrl+K`（Windows/Linux 桌面端）或 `Ctrl+P`（终端 TUI）。
- **指定某个文件：** 在输入框打 `@` 选择文件（或直接把文件/截图拖进窗口）。
- **快速跑一条终端命令：** 在终端界面空输入框开头打 `!`（或在桌面端切换到“终端命令模式”）。
- **不打断主线随时插话提问：** 输入 `/btw 你的问题`。
- **中途喊停 AI：** 桌面端点 **停止**，或终端界面快速连按两次 `Esc`。
- **撤销 AI 刚才的修改：** 输入 `/undo`。
- **随时打开内置教程与帮助：** 输入 `/tutorial` 或 `/help`（桌面端也可按 `F1`）。

---

<p align="center">
  <a href="zh/01-getting-started.md">开始阅读第 1 章：快速入门 →</a>
</p>
