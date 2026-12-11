[手册主页](../README.zh.md) | [English Version](../en/01-getting-started.md) | [下一章：连接 AI 模型 →](02-providers-and-models.md)

# 第 1 章：快速入门

## 1.1 Apexo 是什么

如果你以前用过网页版 AI 聊天（比如在浏览器里问 ChatGPT、Gemini 或 Grok），一定经历过这样的循环：把电脑里的文字或代码复制粘贴到网页 → 把 AI 给的结果再复制回文件 → 运行出错 → 把报错信息再贴回网页……

**Apexo 的目的就是把这些来回复制粘贴全部省掉。**

Apexo 是一个运行在你自己电脑上的**开源编程智能体（Coding Agent）**。它不只是“陪你聊天”，而是在**经过你同意的前提下**，真正帮你动手干活：

- 直接读取你选定文件夹里的文档和代码
- 几秒钟内搜遍成百上千个文件
- 自动创建新文件或精准修改已有文件（还会把改前改后对比展示给你看）
- 帮你执行终端命令（如安装依赖、构建程序、运行测试）
- 复杂任务先出方案、等你批准再动代码
- 改完不满意，一条 `/undo` 立刻撤销

```mermaid
flowchart LR
    You["你（桌面端 Desktop / 终端 TUI）"] <--> Apexo["Apexo 本地运行时（就在你电脑上）"]
    Apexo <--> Files["你的项目文件与本地工具"]
    Apexo <--> AI["你选择的 AI 提供商（Google / xAI / OpenAI / Anthropic / 本地模型）"]
```

### “纯本地运行”意味着什么？

Apexo **没有**官方中转服务器，**没有**二次会员收费，**没有**广告弹窗，也**不强制**绑定任何一家 AI 厂商：

- 软件本身、历史聊天记录、配置、密钥和工具全都在**你自己的电脑上**。
- Apexo 直接连接你选好的模型服务商（你甚至可以连接装在自己电脑上的纯离线本地模型，如 Ollama 或 LM Studio）。

---

## 1.2 桌面端还是终端（TUI）？该怎么选？

Apexo 提供**两种主力使用方式**，背后共用同一套本地引擎、同一份配置和同一份历史会话——你可以随时自由切换！

| 界面 | 最适合谁 | 使用体验 | 需要会用命令行吗？ |
| --- | --- | --- | --- |
| **桌面应用（Desktop App）** *（推荐）* | 习惯图形界面操作的用户（macOS / Windows / Linux） | 独立客户端软件，支持按钮、多标签页、拖放文件/截图、并排对比修改、可视化设置页，原生支持 **62 种语言（含简体中文）** | **不需要** |
| **终端界面（TUI）** | 习惯在终端工作的开发者、键盘流操作，或快速跑一次性任务（`apexo run`） | 纯键盘极速操作（`apexo`），内置斜杠命令、快捷键与全屏差异查看器 | 需要 |

> [!TIP]
> 如果不确定选哪一种，直接安装 **桌面应用** 即可：开箱即用，首次打开会自动创建默认项目目录，不需要任何命令行操作。后续需要时再装终端 CLI 即可。

---

## 1.3 安装 Apexo

### 方式 A：安装桌面应用

桌面应用内置了完整运行时，**不需要**提前装 Node.js、Bun 或 CLI。

1. 用浏览器打开 **[GitHub Releases 最新版本页面](https://github.com/cluster1900/apexo-code/releases/latest)**。
2. 往下翻，点开 **Assets** 附件列表。
3. 下载与你电脑匹配的安装包：

| 你的电脑系统 | 下载文件名 | 安装步骤 |
| --- | --- | --- |
| **macOS（Apple 芯片 M1 / M2 / M3 / M4）** | `apexo-desktop-mac-arm64.dmg`（或 `.zip`） | 双击 `.dmg`，把 **Apexo** 图标拖进 **应用程序（Applications）** 文件夹 |
| **Windows（64 位 / x64）** | `apexo-desktop-win-x64.exe` | 双击 `.exe` 安装程序，按向导点下一步即可 |
| **Linux（Ubuntu / Debian x64）** | `apexo-desktop-linux-amd64.deb` | 运行 `sudo apt install ./apexo-desktop-linux-amd64.deb` |
| **Linux（Fedora / RHEL x64）** | `apexo-desktop-linux-x86_64.rpm` | 运行 `sudo dnf install ./apexo-desktop-linux-x86_64.rpm` |
| **Linux（绿色通用包 x64）** | `apexo-desktop-linux-x86_64.AppImage` | 右键属性勾选“允许作为程序执行”（或 `chmod +x`）后双击打开 |

> [!NOTE]
> **macOS / Windows 首次打开弹出安全警告属于正常现象**
> 目前 macOS 安装包使用临时签名（尚未经过 Apple 公证），Windows 安装包尚未购买商业发布者证书。确认下载自官方 GitHub Releases 页面后：
> - **macOS：** 如果提示“无法打开”或“已阻止”，打开 **系统设置 → 隐私与安全性**，滑到底部找到 Apexo 的提示，点击 **仍要打开**。
> - **Windows：** 如果弹出 SmartScreen 蓝色提示框，点击 **更多信息 → 仍要运行**。
> - 如需更严谨的校验，可下载同页面的 `SHA256SUMS` 文件核对哈希值（详见 [完整安装指南](../../installation.md)）。

**关于桌面端更新：** 桌面应用目前不包含自动更新功能。后续升级时，可从菜单 **帮助 → 检查更新...** 查看新版本，重新下载新版安装包覆盖安装即可（你的历史对话和设置都会完整保留）。

---

### 方式 B：安装终端界面（TUI / CLI）

三选一即可：

#### 方法 1：一键安装脚本（macOS / Linux，无需 Node.js）
打开电脑自带的 **终端（Terminal）**，复制粘贴并回车：

```bash
curl -fsSL https://raw.githubusercontent.com/cluster1900/apexo-code/main/install | bash
```

关掉并重新打开终端窗口，验证是否安装成功：

```bash
apexo --version
```

#### 方法 2：使用 npm 安装（macOS / Linux / Windows 通用）
如果电脑已安装 [Node.js 22 或更新版本](https://nodejs.org/)：

```bash
npm install -g apexo-code
apexo --version
```

> [!WARNING]
> 执行 `npm install -g apexo-code` 时**千万不要**加 `--omit=optional`，因为 Apexo 需要通过 optional 依赖自动匹配你系统的原生二进制文件。

#### 方法 3：手动下载独立压缩包（适合 Windows 无 npm 或离线环境）
在 [GitHub Releases](https://github.com/cluster1900/apexo-code/releases/latest) 下载对应系统的 `apexo-<系统>-<架构>` 压缩包（例如 `apexo-windows-x64.zip` 或 `apexo-darwin-arm64.zip`），解压后把 **`apexo` 和 `apexo-workflow-script` 两个可执行文件放在同一个文件夹**，并将该文件夹加入系统 `PATH`。

更详细的架构判断、PowerShell 命令、`PATH` 配置与源码构建步骤，见 [详细安装指南](../../installation.md)。

---

## 1.4 首次启动指南

### 如果你装的是桌面应用

1. 从“应用程序”（macOS）、“开始菜单”（Windows）或应用启动器打开 **Apexo**。
2. 全新安装第一次启动时，Apexo 会自动在 `~/Documents/Default Project`（文档/Default Project）建好一个练习项目，并直接打开一个**新建会话**页面，打开就能开始用，无需任何手动配置。
3. *（推荐）* 如果界面当前不是中文，立刻切到简体中文：
   - 按 `Cmd+,`（macOS）或 `Ctrl+,`（Windows/Linux）打开 **Settings（设置）**。
   - 在 **General → Preferences → Language（语言）** 中选择 **简体中文**（共支持 **62 种语言**），界面和菜单会立刻切换！
4. 在输入框下方会看到提示卡片 **「连接模型提供商以开始使用」** ——点击 **连接提供商**，然后按 [第 2 章](02-providers-and-models.md) 接好你的第一个 AI 大脑即可。

### 如果你装的是终端界面（TUI）

1. 打开终端，进入一个项目文件夹（或先建一个空文件夹练手）：
   ```bash
   mkdir my-first-apexo && cd my-first-apexo
   ```
2. 登录或配置一个 AI 模型提供商（详细步骤见 [第 2 章](02-providers-and-models.md)）：
   ```bash
   apexo auth login
   ```
3. 启动交互式终端界面：
   ```bash
   apexo
   ```

---

## 1.5 完成你的第一个任务

接好任意一个 AI 模型（[第 2 章](02-providers-and-models.md)）后，可以在练习目录（`Default Project` 或 `my-first-apexo`）中尝试以下操作：

1. 在底部输入框中输入：
   > `帮我创建一个简洁的个人简介网页 index.html，带深色/浅色切换按钮，并简要说明实现了哪些内容。`
2. 按 **回车（Enter）** 发送。
3. 观察执行过程：
   - Apexo 会在当前文件夹中创建 `index.html`。
   - 如果底部弹出 **需要权限（Permission required）** 提示，确认操作无误后点击 **允许一次**（终端界面按 `Enter`）。
4. 用浏览器打开生成的 `index.html` 查看效果。
5. 继续在同一对话中补充要求：
   > `把主题色改成森林绿，再加一个“我最喜欢的书单”板块。`
6. 如需撤销上一次修改，输入 `/undo` 回车即可还原文件。

> [!TIP]
> **两个常用控制操作：**
> - **随时停止：** 桌面端点击 **停止**，终端端快速连按两次 **`Esc`**。
> - **撤销改动：** 输入 **`/undo`** 回退上一轮对话及对应的文件修改。

---

[手册主页](../README.zh.md) | [English Version](../en/01-getting-started.md) | [下一章：第 2 章 — 连接 AI 模型 →](02-providers-and-models.md)
