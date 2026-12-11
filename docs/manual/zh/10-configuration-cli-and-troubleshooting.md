[手册主页](../README.zh.md) | [English Version](../en/10-configuration-cli-and-troubleshooting.md) | [← 上一章：插件、MCP、钩子与编辑器集成](09-extensions-mcp-plugins-and-hooks.md)

# 第 10 章：配置、命令速查、排错与术语表

## 10.1 配置文件说明

日常使用 Apexo **完全不需要手写配置文件**——桌面端设置和斜杠命令已经覆盖绝大多数选项。当你希望做深度定制或给团队共享项目配置时，Apexo 读取的是带注释友好的 JSON/JSONC 文件：

| 文件 | 存放位置 | 用途 |
| --- | --- | --- |
| **全局配置** | `~/.config/apexo/apexo.jsonc` *（或 `apexo.json`）* | 个人默认模型、提供商、权限、MCP、记忆等 |
| **全局终端配置** | `~/.config/apexo/tui.json` *（或 `tui.jsonc`）* | 终端主题、快捷键、鼠标、滚动速度、差异样式 |
| **项目配置** | `./apexo.jsonc` 或 `./.apexo/apexo.jsonc` | 仅对当前项目生效，优先级高于全局（适合提交进 Git 与团队共享） |
| **数据 / 状态 / 缓存** | `~/.local/share/apexo`、`~/.local/state/apexo`、`~/.cache/apexo` | 历史会话、本地凭据、输入历史、缓存 |

> [!TIP]
> **直接让 Apexo 自己帮你改配置！**
> Apexo 内置了 **`customize-apexo`** 技能，直接对它说：“加载 `customize-apexo` 技能，安全地帮我在配置里加上本地 Ollama 模型”即可！
> 修改配置文件后，记得**重启 Apexo**（或重新打开项目）使新配置生效。

### 可直接复制的 `~/.config/apexo/apexo.jsonc` 入门模板

```jsonc
{
  "$schema": "https://raw.githubusercontent.com/cluster1900/apexo-code/main/schemas/config.json",
  "model": "google/gemini-2.5-pro",
  "theme": "grove",
  "permission": {
    "bash": {
      "*": "ask",
      "git status*": "allow",
      "git diff*": "allow",
    },
  },
}
```

### 可直接复制的 `~/.config/apexo/tui.json` 入门模板

```jsonc
{
  "$schema": "https://raw.githubusercontent.com/cluster1900/apexo-code/main/schemas/tui.json",
  "theme": "grove",
  "diff_style": "auto",
  "mouse": true,
  "leader_timeout": 2000,
}
```

> [!NOTE]
> 切勿把真实 API Key 硬编码进要提交到 Git 的配置文件中！请写成 `"{env:MY_API_KEY}"` 引用环境变量（注意：不支持 Shell 风格的 `${MY_API_KEY}`）。

---

## 10.2 常用命令行工作流

### 一次性非交互执行（`apexo run`）
适合写进脚本或顺手问一句立刻退出：

```bash
apexo run "把 src/ 里的所有 TODO 注释整理成待办清单"
apexo run -f logs/error.txt --image screenshot.png "帮我排查这个报错"
apexo run --format json --max-turns 10 --max-budget-usd 0.50 "修正 README 里的错别字"
```

### 同时让 AI 试多种方案并择优合并（`--attempts` + `apexo apply`）
拿不准哪种实现最优雅？让 Apexo 在独立 Git Worktree 里**并行尝试 3 份方案**，挑最满意的一份应用回来：

```bash
apexo run --attempts 3 "重构结账价格计算模块，让代码更简洁易读"
# 预览或把第 2 份方案应用回当前目录：
apexo apply 2 --check
apexo apply 2 --cleanup
```

### 一条命令拉取 GitHub PR 并开聊（`apexo pr`）
```bash
apexo pr 214    # 调用 gh CLI 检出 PR #214 到 pr/214 分支并立即启动 Apexo
```

---

## 10.3 常用 CLI 命令速查表

| 命令 | 通俗用途 |
| --- | --- |
| `apexo [项目路径]` | 启动交互式终端界面（`-c` 继续上次、`-m` 指定模型、`--mini` 极简模式、`--sandbox` 沙盒、`--auto` 智能审查） |
| `apexo run [提示词..]` | 一次性非交互执行（支持 `-f` 附文件、`--image` 附图片、`--attempts` 并行尝试、`--format json`） |
| `apexo review [说明..]` | 只读 AI 代码审查（`--uncommitted`、`--base`、`--commit`、`--pr`、`--fail-on P0\|P1\|P2\|P3`） |
| `apexo apply [目标]` | 将并行 `--attempts` 产物或 `.patch` 补丁应用到当前工作目录 |
| `apexo pr <编号>` | 检出指定 GitHub PR 并打开 Apexo |
| `apexo auth` *（别名 `apexo providers`）* | `list` / `login` / `logout` 管理 AI 提供商凭据 |
| `apexo models [提供商]` | 列出全部可用 `提供商/模型` ID（`--refresh` 刷新目录、`--verbose` 查看价格与元信息） |
| `apexo local-qwen [操作]` | 管理本地 Qwen 0.8B 加速器（`status`、`install`、`endpoint`、`enable`、`disable`、`remove`） |
| `apexo init [目录]` | 自动识别技术栈并生成 `AGENTS.md` 与 `.apexo/sandbox.toml` |
| `apexo doctor` | 环境健康体检（`git`、`ripgrep`、沙盒、配置、提供商、MCP）或用 `--check-command` 演练权限拦截 |
| `apexo sandbox -- <命令>` | 在原生操作系统沙盒内运行任意命令（`--profile`、`--allow-domain`） |
| `apexo mcp` | `list`、`add`、`remove`、`auth`、`logout`、`debug` 管理外部 MCP 工具 |
| `apexo acp` | 供 Zed 等支持 ACP 协议的代码编辑器直接接入 |
| `apexo session` | `list`、`fork <id>`、`delete <id>` 管理会话 |
| `apexo export [id] [文件]` / `apexo import <文件>` | 导出会话为 JSON 或 Markdown（`-c` 复制到剪贴板、`--sanitize` 脱敏），或导入 JSON |
| `apexo stats` / `apexo usage <id>` / `apexo trace <id>` | 查看汇总花费统计（`--days`）、单会话/单轮 JSON 用量，或导出本地 `.tar.gz` 诊断轨迹 |
| `apexo agent` | `list` 查看智能体，或 `create` 交互式向导创建自定义智能体 |
| `apexo memory` | `status` 与 `clear` 管理已保存持久记忆 |
| `apexo plugins` *（及 `apexo plug`）* | 浏览、安装（`--trust`）、启停、更新、校验或卸载插件与插件源 |
| `apexo completion [bash\|zsh]` | 生成终端自动补全脚本（`apexo completion zsh >> ~/.zshrc`） |
| `apexo uninstall` | 清理 Apexo 数据/缓存/配置（支持 `--dry-run` 预演、`--keep-config`、`--keep-data`） |

---

## 10.4 斜杠命令速查表（TUI 与桌面端）

<a id="slash-command-quick-reference"></a>

| 分类 | 命令列表 |
| --- | --- |
| **提供商与模型** | `/connect`（`/login`）、`/logout`、`/models`（`/m`）、`/effort`、`/variants`、`/agents`、`/plan`、`/view-plan`、`/local-qwen`（`/qwen`） |
| **会话与历史** | `/new`（`/clear`）、`/resume`（`/continue`）、`/dashboard`（`/sessions`）、`/rename`（`/title`）、`/delete`、`/timeline`、`/fork`、`/undo`（`/rewind`）、`/redo`、`/compact`（`/summarize`）、`/history`、`/move` |
| **自动化与工具** | `/goal`、`/workflow`、`/deep-research`、`/review`（`/reviews`）、`/btw`、`/tasks`、`/loop`、`/init` |
| **记忆与安全** | `/memory`（`/mem`）、`/remember`、`/flush`、`/dream`、`/sandbox`、`/hooks`、`/auto`、`/always-approve` |
| **扩展与生态** | `/mcps`（`/mcp`）、`/resources`、`/plugins`（`/marketplace`）、`/skills`、`/import-claude` |
| **检查与导出** | `/copy`、`/export`、`/trace`、`/usage`（`/cost`）、`/context`、`/context-window`、`/diff`、`/status`（`/session-info`）、`/debug`、`/doctor` |
| **显示与帮助** | `/themes`、`/settings`、`/multiline`（`/ml`）、`/vim-mode`、`/compact-mode`、`/thinking`、`/timestamps`、`/editor`（`/edit-prompt`）、`/minimal`、`/fullscreen`、`/docs`、`/tutorial`、`/release-notes`、`/help`、`/exit` |

---

## 10.5 常用环境变量

| 环境变量 | 作用 |
| --- | --- |
| `XAI_API_KEY`、`GOOGLE_GENERATIVE_AI_API_KEY`、`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`DEEPSEEK_API_KEY` | 通过环境变量直接提供各家模型 API Key |
| `APEXO_CONFIG` / `APEXO_CONFIG_CONTENT` / `APEXO_CONFIG_DIR` | 指定额外配置文件路径、内联 JSON 配置或覆盖全局配置目录 |
| `APEXO_DISABLE_PROJECT_CONFIG=1` | **急救开关：** 跳过写坏的项目 `apexo.json`，仅用全局配置安全启动 |
| `APEXO_PURE=1` | 纯净模式启动，不加载任何外部插件（等同于 `--pure`） |
| `GROK_MEMORY=1` 或 `0` | 临时开启或强制关闭本次运行的持久记忆 |
| `EDITOR` / `VISUAL` | 指定 `/editor`（`Ctrl+X E`）调用的外部文本编辑器 |
| `APEXO_LOG_LEVEL` 与 `APEXO_PRINT_LOGS=1` | 向终端输出 `DEBUG`/`INFO`/`WARN`/`ERROR` 级别日志用于排查问题 |

---

## 10.6 常见问题与排错（FAQ）

### Q1：安装完 CLI 后，终端提示 `command not found: apexo` 怎么办？
1. **彻底关掉**当前终端窗口再新开一个，让新的 `PATH` 生效。
2. 用 npm 安装的，跑 `npm prefix -g`，确认 `<输出路径>/bin`（macOS/Linux）或 `<输出路径>`（Windows）已在系统 `PATH` 里。
3. 用一键脚本安装的，把 `export PATH="$HOME/.apexo/bin:$PATH"` 加到 `~/.zshrc` 或 `~/.bashrc`。
4. 排查当前系统识别到哪个程序：macOS/Linux 跑 `command -v apexo`，Windows PowerShell 跑 `Get-Command apexo -All`。

### Q2：macOS 或 Windows 首次打开桌面端弹出安全拦截提示怎么办？
当前 macOS 安装包使用临时签名（未公证），Windows 安装包没有商业发布者证书。确认文件下载自官方 GitHub Releases（建议同步核对 `SHA256SUMS`）后：
- **macOS：** 打开 **系统设置 → 隐私与安全性**，滑到底部点击 **仍要打开**。
- **Windows：** 在 SmartScreen 提示框点击 **更多信息 → 仍要运行**。

### Q3：改完 `apexo.jsonc` 之后打不开或报配置错误了怎么办？
用健康检查命令定位具体哪一行写错，或用急救开关跳过项目配置先启动：
```bash
apexo doctor
APEXO_DISABLE_PROJECT_CONFIG=1 apexo
```

### Q4：看不到可用模型，或者遇到 `401` / `403` / 额度不足报错？
- 跑 `apexo auth list`（或在桌面端打开 **设置 → 提供商**）确认凭据已连接。
- 跑 `apexo models --refresh` 刷新最新模型目录。
- 使用 **Google Antigravity** 时，在终端运行 `agy models` 检查本机 `agy` 登录是否有效且仍有配额。
- 使用 **OpenAI** 时请注意：Apexo 需要标准 **OpenAI API Key**（`sk-...`），不支持消费级 ChatGPT 账号 OAuth 登录。

### Q5：遇到 Bug 怎么收集日志反馈给开发者？
- **桌面端：** 点击菜单 **Apexo → 导出日志...**（macOS）或 **帮助 → 导出日志...**（Windows/Linux），自动在 `~/Downloads/apexo-debug-<时间戳>.zip` 生成脱敏诊断包。
- **命令行 / 终端：** 运行 `apexo doctor` 或 `apexo trace <会话ID> --sanitize` 生成本地脱敏追踪包。
- 欢迎到 **[github.com/cluster1900/apexo-code/issues](https://github.com/cluster1900/apexo-code/issues)** 提交问题与建议！

---

## 10.7 术语表

<a id="beginner-glossary"></a>

本手册中出现的常见技术术语简明解释：

- **智能体（Agent）：** 不仅能聊天，还能自己调用工具（读文件、改代码、跑命令）循环完成任务的 AI 助手。
- **API Key：** AI 服务商发给你的一串专属“钥匙密码”（如 `sk-...`），让本地软件可以直接连接它们的模型。
- **分支（Git Branch）：** 代码项目的一条平行副本，方便你尝试新功能而不影响主线代码。
- **CLI（命令行界面）：** 在黑框终端里敲文字命令操作软件的方式（例如 `apexo run "..."`）。
- **上下文窗口（Context Window）：** AI 在当前对话里的“办公桌大小”（工作记忆容量），单位叫 **Token**。
- **差异对比（Diff）：** 清晰标出文件新增了哪些行（绿色 `+`）、删掉了哪些行（红色 `-`）的对比视图。
- **Git / 仓库（Repository）：** 记录项目每次修改历史的“时光机”工具，初始化后任何改动都能查看和撤回。
- **钩子（Hook）：** 挂在特定时机（如改文件前/后、对话结束时）自动触发的小脚本或网络回调。
- **JSON / JSONC：** 常见的结构化配置文件格式（`{"键": "值"}`），JSONC 额外支持写 `//` 人类注释。
- **本地模型（Local Model）：** 直接跑在你自己电脑显卡/CPU 上的 AI 模型（如 Ollama、LM Studio、`llama-server`），无需联网、不花 API 费。
- **LSP（语言服务器协议）：** 给 AI 提供类似代码编辑器“红线报错、跳转定义、找引用”能力的语言分析服务。
- **MCP（模型上下文协议）：** 把数据库、浏览器、Figma、在线 API 等外部工具统一接进 AI 的通用标准接口。
- **模型（Model）：** 具体负责思考和回答的 AI 型号（如 `gemini-2.5-pro`、`grok-4.7`）。
- **OAuth 登录：** 直接在浏览器里用账号点击授权登录（如 Google Antigravity 或 xAI SuperGrok），不用手动复制 API Key。
- **PATH：** 操作系统用来寻找命令程序的文件夹清单；把 `apexo` 所在目录加入 PATH，就能在任意位置敲 `apexo`。
- **权限（Permission）：** AI 动文件或跑命令前向你发出的“我可以这么做吗？”确认机制。
- **规划模式（Plan Mode）：** 锁死只读、先帮你设计分步方案、等你点批准后再动代码的防翻车模式。
- **提示词（Prompt）：** 你发给 AI 的每一句指令或需求描述。
- **提供商（Provider）：** 提供 AI 模型服务的平台或厂商（Google、xAI、OpenAI、Anthropic、DeepSeek 或自建本地服务）。
- **纠偏（Steer）vs. 排队（Queue）：** AI 正在干活时你发的新消息——**纠偏**立刻调整当前方向，**排队**等干完再接力执行。
- **沙盒（Sandbox）：** 操作系统内核级安全围栏（macOS `seatbelt` / Linux `bwrap`），物理限制命令能写哪些目录及能否联网。
- **会话（Session）：** 一段自动保存在本地、随时可以恢复继续的完整对话及变更记录。
- **终端 / Shell：** 电脑里用来输入文字命令的窗口（macOS 的“终端”、Windows 的 PowerShell、Linux 的 Bash/Zsh）。
- **技能（Skill）：** 写满专业步骤的按需 Markdown 说明书（`SKILL.md`），让 AI 在需要时瞬间学会某类专门任务。
- **斜杠命令（Slash Command）：** 在聊天输入框以 `/` 开头的快捷指令（如 `/models`、`/undo`、`/goal`、`/themes`）。
- **子智能体（Subagent）：** 主智能体派出去并行查代码（`explore`）或做后台任务（`general`）的小帮手，不会把主聊天弄乱。
- **Token：** AI 计费和衡量上下文长度的最小文字单位（约 1 个英文短词或 1–2 个汉字）。
- **TUI（终端图形界面）：** 画在终端窗口里的可交互可视化界面（直接运行 `apexo` 打开的就是它）。
- **工作区副本（Git Worktree）：** 同一个 Git 仓库挂载出的独立实验文件夹，方便隔离测试新想法而不弄脏主目录。

---

<p align="center">
  <b>Apexo 功能使用手册到此结束</b><br>
  <a href="../README.zh.md">← 返回手册主页</a> | <a href="../../../README.zh.md">返回项目 README</a> | <a href="../en/10-configuration-cli-and-troubleshooting.md">English Version</a>
</p>
