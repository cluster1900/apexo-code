[手册主页](../README.zh.md) | [English Version](../en/09-extensions-mcp-plugins-and-hooks.md) | [← 上一章：安全、权限与原生沙盒](08-safety-permissions-and-sandbox.md) | [下一章：配置、命令速查、排错与术语表 →](10-configuration-cli-and-troubleshooting.md)

# 第 9 章：插件、MCP、钩子、LSP 与编辑器集成

## 9.1 五个扩展概念

| 概念 | 作用说明 |
| --- | --- |
| **插件（Plugin）** | 将技能、斜杠命令、智能体、MCP、LSP 和钩子打包在一起的扩展包，可一键安装管理 |
| **MCP** *（模型上下文协议）* | 统一协议，用于把数据库、浏览器、Figma、Sentry、GitHub、本地工具等接入 Apexo |
| **钩子（Hooks）** | 在工具调用前后、发送提示词、压缩上下文或对话结束时自动执行的本地脚本或 HTTPS 回调 |
| **LSP** *（语言服务器协议）* | 语言分析服务，为 Apexo 提供编译器级报错检查、跳转定义与查找引用能力 |
| **ACP** *（智能体客户端协议）* | 编辑器接入协议，让 Zed 等支持 ACP 的代码编辑器原生调用 Apexo |

---

## 9.2 插件商店与市场（`/plugins`）

Apexo 内置了开箱即用的**插件商店**，默认接好两个官方/精选源：
1. **Official (xAI)：** `xai-org/plugin-marketplace`
2. **Apexo Skills Catalog：** `cluster1900/apexo-skills`
*（你也可以随时添加团队内部或自己的 Git 仓库 / 本地目录作为自定义来源！）*

### 在桌面端可视化管理插件
进入 **主页 → 插件**、**设置 → 插件**、命令面板搜 **插件**，或直接输入 `/plugins`：
1. **发现（Discover）：** 搜索浏览插件（已为 37+ 热门插件内置中文简介与分类），点击可预览完整 README 说明。
2. 点击安装并确认 **信任弹窗**（仅仅下载到本地不会运行任何代码，确认信任后才允许激活）。
3. **关键最后一步（对已打开的项目）：** 点击 **应用到当前项目（Apply to this project）**，热加载插件生效（若当前有任务在跑会自动等待，避免中途打断）。
4. **已安装（Installed）：** 随时启用、停用、更新或卸载（卸载时可选保留插件数据）。
5. **来源（Sources）：** 刷新目录，或点击 **自行安装（Install your own）** 从任意 Git 网址或本地文件夹安装。

### 在终端 TUI 与 CLI 管理插件
- **TUI（`/plugins`）：** `r` 刷新 · `/` 搜索 · `i` 安装 · `d` 下载 · `Space` 启停 · `u` 更新 · `x` 卸载 · `l` 应用到当前项目。
- **CLI：**
  ```bash
  apexo plugins refresh
  apexo plugins list
  apexo plugins details <插件ID>
  apexo plugins install <插件ID> --trust
  apexo plugins enable <插件ID>
  apexo plugins disable <插件ID>
  apexo plugins uninstall <插件ID>
  apexo plugins add-source <Git地址或本地路径>
  ```
- **npm 插件：** 也可直接用 `apexo plug <npm包名>` 安装并自动写入配置（加 `-g` 全局生效）。

---

## 9.3 官方与内置插件

### 1. `network-assessment` —— 只读网络、VPN 与代理诊断
遇到“浏览器能上网，但终端 / git / npm 连不上”时可用于快速定位网络环境问题。

- **纯只读、零外部依赖**，并且**自动对代理账号密码与敏感参数脱敏**。
- 支持 macOS、Linux、Windows。
- **安装方法：** 在 `/plugins` 的 **Apexo Skills Catalog** 中安装 **`network-assessment`** → 确认信任 → 点击 **应用到当前项目**。
- **使用方法：** 直接在对话里发斜杠命令：
  ```text
  /network-assessment:assess
  /network-assessment:assess api.github.com
  ```
- 内置 5 个诊断工具（`assess_all`、`inspect_vpn`、`inspect_local`、`inspect_dns_proxy`、`probe_connectivity`），能一次性查出 VPN 分流/全局隧道、Fake-IP 虚拟网卡、`/etc/hosts`、图形界面与终端代理不一致、直连与代理出口 IP 以及企业 SSL 抓包证书问题！

### 2. `computer-use` —— 本地 macOS 桌面自动化 *（仅 macOS 13+）*
让 Apexo 在**纯本地**观察并操控 macOS 桌面软件（底层基于固定版本的 `agent-desktop`，**无需注册任何云账号或 OAuth**）。

- **启用检查清单（务必按顺序做完！）：**
  1. 在 `/plugins` 的 **Apexo Skills Catalog** 中安装 **`computer-use`** 并确认信任。
  2. **先应用随插件附带的安全权限配置**（原生 V2 用 `permissions.json`，桌面端/V1 用 `permissions-v1.json`）——默认禁用高危系统操作，只把安全交互步骤设为 `ask`（每次弹窗问你）。
  3. 在 **macOS 系统设置 → 隐私与安全性** 中，为**启动 Apexo 的那个程序**（注意：终端 App 和打包好的 Apexo 桌面端要分别授权！）开启 **辅助功能（Accessibility）** 和 **录屏（Screen Recording）** 权限。
  4. 点击 **应用到当前项目**，加载 `computer-use:computer-use` 技能，先用 `desktop_status` / `desktop_permissions` 检查环境。

> [!CAUTION]
> **使用 `computer-use` 的铁律：**
> - 整台电脑同一时间**只能跑 1 个桌面自动化任务**，绝对不要并行运行或放进 `/loop` 无人值守定时跑！
> - **绝对不要用于输入密码、网银或任何机密信息**（键入内容可能留在记录里，截图也会发给你配置的 AI 提供商）。
> - 点“停止”无法撤回已经点下去的鼠标或快捷键——操作时请盯着屏幕！

### 3. `local-qwen` —— Local Qwen 0.8B 本地边缘加速器
开箱内置（详见 [第 2.5 节](02-providers-and-models.md#local-qwen)）。运行 `/local-qwen` 或 `apexo local-qwen status`，即可用本地 0.6B/0.8B 小模型以零 API 成本承担标题摘要、JSON 修复、超过 4,000 字符的终端冗长日志压缩、复杂度判断与只读权限解释！

---

## 9.4 接入 MCP 工具

### 在桌面端添加 MCP（推荐）
1. 打开 **设置（`Cmd/Ctrl+,`）→ MCP**（或输入 `/mcp`）。
2. 点击 **`+ MCP`**，选择 **Local**（本机命令行启动）或 **Remote**（远程 HTTP/SSE 网址），填好名称与命令/地址后保存。
3. 列表里直接点 **Connect / Disconnect / Retry**，如果远程 MCP 需要 OAuth 登录，点击认证按钮，Apexo 会自动在浏览器走本地安全的 PKCE 授权流程！

### 命令行与终端管理 MCP
```bash
apexo mcp list
apexo mcp add my-server -- npx -y @modelcontextprotocol/server-filesystem /路径
apexo mcp add remote-tool --url https://mcp.example.com/mcp
apexo mcp auth remote-tool
apexo mcp remove my-server
```
终端 TUI 里输入 `/mcps`（或 `/mcp`）即可查看各服务器状态、工具数量，按 `Space` 一键开关。

### 常用 MCP 进阶功能
- **直接附带 MCP 资源（`/resources`）：** 桌面端点击 **MCP 资源** 或终端打 `/resources`，可视化挑选文档、工单、PDF 或图片直接贴进对话！
- **结构化交互表单（MCP Elicitation）：** 某些 MCP 工具执行到一半需要你填表单（文本框、数字、下拉选框、多选框）时，Apexo 会暂停并弹出干净的 **MCP 表单卡片**，填完提交或取消即可（切勿填密码或密钥）。
- **工具太多怕费 Token？（`defer_tools` 与 `codemode`）：** 如果某个 MCP 服务器带了几十个工具，在 `apexo.jsonc` 给该服务器加 `"defer_tools": true`，Apexo 只在真正需要时才按需搜出来加载，大幅省 Token；或开启 `"codemode": true` 用脚本批量组合调用。

---

## 9.5 生命周期钩子（`/hooks`）

钩子支持在最多 **15 个生命周期节点**自动触发本地命令（`command`）或 HTTPS 回调（`http`）：
`SessionStart`、`SessionEnd`、`UserPromptSubmit`、`PreToolUse`、`PostToolUse`、`PostToolUseFailure`、`PreCompact`、`PostCompact`、`Stop`、`StopFailure`、`StopCancelled`、`PermissionDenied`、`Notification`、`SubagentStart`、`SubagentStop`。

常见用法：每次改完文件自动跑代码格式化（`PostToolUse`）、自动拦截特定危险参数（`PreToolUse` 返回退出码 `2`）、长任务跑完发通知（`Stop` / `Notification`）。

输入 **`/hooks`** 随时查看已发现的钩子、事件、匹配器、热重载配置以及管理**仓库钩子信任**（第 8.5 节）。

---

## 9.6 LSP 智能代码诊断

配置或内置启用标准 **LSP 语言服务器**（如 TypeScript、Python、Rust、Go）后：
1. 每次 Apexo 改完文件（`write`、`edit`、`apply_patch`），都会立刻收到真实类型/语法报错（`<lsp-diagnostics>`）并当场修好！
2. Apexo 可以执行 6 种只读代码导航查询（跳转定义、查找引用、悬停类型、跳转实现、文档符号、全局符号）。

在终端输入 **`/status`** 或在桌面端右上角 **状态** 弹窗的 **LSP** 标签页查看当前活跃的语言服务器。可在 `apexo.jsonc` 的 `"lsp"` 中自定义配置或设为 `"lsp": false` 关闭。

---

## 9.7 接入编辑器（ACP）与导入 Claude Code 配置

### 在 Zed 等编辑器里调用 Apexo（`apexo acp`）
Apexo 支持 **Agent Client Protocol（ACP）** 标准协议：
```bash
apexo acp --cwd /你的项目路径
```
在 Zed 等兼容 ACP 的编辑器中配置好后，Apexo 还能自动感知你当前打开的文件和选中的代码行（如 `file.ts#10-20`）！

### 一键导入 Claude Code 设置（`/import-claude`）
如果之前用过 Claude Code，并在 `~/.claude` 里配好了权限、环境变量、MCP、钩子或规则路径：
在终端或桌面端输入 **`/import-claude`**！Apexo 会列出可导入清单并用复选框让你自由勾选，一键平滑迁入全局配置。

---

[手册主页](../README.zh.md) | [English Version](../en/09-extensions-mcp-plugins-and-hooks.md) | [← 上一章：安全、权限与原生沙盒](08-safety-permissions-and-sandbox.md) | [下一章：第 10 章 — 配置、命令速查、排错与术语表 →](10-configuration-cli-and-troubleshooting.md)
