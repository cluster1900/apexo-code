[手册主页](../README.zh.md) | [English Version](../en/08-safety-permissions-and-sandbox.md) | [← 上一章：持久记忆与项目规则](07-memory-and-project-context.md) | [下一章：插件、MCP、钩子与编辑器集成 →](09-extensions-mcp-plugins-and-hooks.md)

# 第 8 章：安全、权限管理、智能审查与原生命令沙盒

## 8.1 双层安全机制

Apexo 通过**两道互不依赖的安全防线**控制 AI 的操作边界：

```mermaid
flowchart LR
    Action["AI 想读写文件或执行终端命令"] --> Layer1["第一道防线：权限系统\n（弹窗问你 / 智能审查 / 按规则放行或拦截）"]
    Layer1 -->|"放行"| Layer2["第二道防线：操作系统命令沙盒\n（macOS Seatbelt / Linux bwrap 内核隔离）"]
    Layer1 -->|"拒绝"| Blocked["直接拦截，安全无副作用！"]
    Layer2 -->|"符合沙盒边界"| Run["在安全范围内执行"]
    Layer2 -->|"试图越界写入或联网"| OSBlock["被操作系统内核强行拦截！"]
```

1. **第一道防线 —— 权限系统（默认始终开启）：** 控制 AI *能不能*执行某个工具（例如读取 `.env` 密钥、访问项目外文件夹、运行终端命令前都会先征求同意）。
2. **第二道防线 —— 原生命令沙盒（按需开启，强烈推荐在陌生项目上用）：** 直接调用操作系统内核级隔离机制（**macOS Seatbelt** 或 **Linux Bubblewrap `bwrap`**），把文件写入和联网能力物理关进“围栏”里！

---

## 8.2 三种权限模式对比

在终端里随时按 **`Shift+Tab`** 循环切换，或输入对应斜杠命令：

| 模式 | 怎么开启 | 行为说明 | 推荐人群 |
| --- | --- | --- | --- |
| **1. 手动询问（Normal）** *（默认）* | 默认即为此模式 | 凡是配置为 `ask` 的敏感操作（如读 `.env`、访问项目外目录、跑命令）都会弹窗等你确认。 | **日常首选**，以及重要/生产项目 |
| **2. 上下文智能审查（Auto-review）** | 输入 `/auto` | 由后端内置的 AI 安全审查器，对照你**最近 5 条真实人工指令**审核单条普通 Shell 命令：明确授权过的安全操作自动单次放行，任何高风险、复杂拼接或含糊命令依然退回给你人工确认！ | 想减少频繁点确认、又想要可靠安全网的日常用户 |
| **3. 始终允许（Always-approve）** | `/always-approve` 或 `Ctrl+O` *（终端）* / **设置 → 自动接受权限** *（桌面）* | 自动批准所有工具权限弹窗，不再停下问你。 | **仅建议**用于一次性测试目录或严格隔离容器中 |

### 为什么智能审查（`/auto`）比盲目“全部放行”安全得多？
- **防提示词注入：** 它**只看**你本人发出的最近 5 条已验证人类指令，绝不采信网页内容、工具输出或 MCP 数据。
- **永不越权：** 最多只给单次批准（`allow_once`），**绝不会**私自保存永久“始终允许”规则。
- **遇疑必拦（Fail-closed）：** 碰到多命令拼接脚本、`sudo`、Shell 包装器、自定义 Git 环境变量、审查超时、或者审查中途 `HEAD` 发生变化，一律自动退回给你手动审批！
- 服务重启后自动恢复为**手动询问**模式；审查流式进行时你也可以随时手动点 **拒绝**。

---

## 8.3 处理权限弹窗与自定义规则

当底部弹出 **需要权限（Permission required）** 卡片时：
- **允许一次（Allow once）：** 只放行这一次。
- **始终允许（Allow always）：** 记住这条规则，以后同类操作不再重复问。
  - 点击 **← 更窄（Narrower）** / **更宽（Wider）→**（或按左右方向键）可以精细调节保存的匹配范围！
- **拒绝（Deny，`Esc`）：** 立刻拦截本次操作，AI 会看到你拒绝了并向你询问替代方案。

### 在 `apexo.jsonc` 里配置永久权限规则
规则按从上到下顺序匹配，**最后匹配到的一条生效**：

```jsonc
{
  "permission": {
    "bash": {
      "*": "ask",
      "git status*": "allow",
      "npm test*": "allow",
      "rm -rf *": "deny",
    },
    "read": {
      "*": "allow",
      "*.env": "deny",
      "*.env.*": "deny",
      "*.env.example": "allow",
    },
  },
}
```

> [!TIP]
> **不真的执行命令，也能提前测试你的权限规则！**
> 在终端运行 `apexo doctor --check-command "git push --force"`，Apexo 会直接告诉你这条命令会被放行、询问还是拦截！

### 内置环境变量脱敏保护
默认开启 `toolset.bash.scrub_env: true`，Apexo 在执行 Shell 子进程时会自动剥离敏感密钥环境变量，避免被意外打印或泄露（如需透传特定变量可在 `toolset.bash.env_allow` 白名单配置）。

---

## 8.4 原生操作系统命令沙盒（`/sandbox` 与 `apexo sandbox`）

下载了一个不熟悉的开源项目，或者想让 AI 跑构建测试但绝不允许它动项目外任何文件或偷偷联网？开启 **原生命令沙盒**！

Apexo 的沙盒同时限制**终端子进程**（macOS `/usr/bin/sandbox-exec` / Linux `bwrap`）以及 **Apexo 自身全部内置工具**（`read`、`write`、`edit`、`apply_patch`、`glob`、`grep`、`webfetch`、`websearch`、`lsp`、`mcp`）。

### 5 款内置沙盒档位（Profile）

| 档位 | 文件读取 | 文件写入 | 网络访问 | 适用场景 |
| --- | --- | --- | --- | --- |
| **`off`** *（默认）* | 正常主机访问 | 正常主机访问 | 正常 | 自己完全信任的日常项目 |
| **`workspace`** | 允许读取主机 | **仅限当前项目文件夹** + 私有临时目录 | **完全断网（`off`）** | 日常写代码最均衡的安全模式 |
| **`read-only`** | 允许读取主机 | **仅限私有临时目录**（项目零修改！） | **完全断网（`off`）** | 安全围观、学习或审计陌生仓库 |
| **`strict`** | 仅限项目目录 + 必要系统运行库 | 仅限私有临时目录（+ 配置允许路径） | **完全断网（`off`）** | 最高级别强隔离 |
| **`devbox`** | 允许读取主机 | 当前项目文件夹 + 私有临时目录 | **不限制** | 需要联网下载依赖（如 `npm install`）的开发任务 |

### 关键控制文件永远写保护！
只要开启任意受限沙盒档位，即便文件就在你的项目里，Apexo 也会**强制禁止写入**以下敏感控制文件（含软链接目标）：
`.git`、`.env`、`.env.*`、`apexo.json`、`apexo.jsonc`、`.apexo/sandbox.toml`、`.grok/sandbox.toml`、`.grok/hooks`、`.claude/settings*.json`、`.cursor/hooks.json`。

### 怎么使用沙盒
- **带沙盒启动会话：**
  ```bash
  apexo --sandbox workspace
  apexo run --sandbox read-only "帮我审计这个仓库有没有安全隐患"
  ```
- **在对话内查看或切换：**
  - 输入 **`/sandbox`**（或桌面端点击 **命令沙盒**）查看系统沙盒支持状态与当前策略。
  - 原生会话模式下输入 **`/sandbox workspace`** 可为**新建会话**设置默认沙盒档位。
  - *（注意：会话一旦启动，当前沙盒策略立即锁定不可降级，防止对话途中被绕过！）*
- **用 `apexo sandbox` 单独给任意命令套沙盒：**
  ```bash
  # 在完全断网、仅允许写当前工作区的环境里跑测试
  apexo sandbox --profile workspace -- npm test

  # 仅放行某一个域名的 HTTPS 请求（通过内置本地域名过滤代理）
  apexo sandbox --profile workspace --allow-domain registry.npmjs.org -- npm install
  ```
- **自定义项目沙盒规则（`.apexo/sandbox.toml`）：** 运行 `apexo init` 会自动生成带 `pkg-install` 和 `ci-verify` 模板的 `.apexo/sandbox.toml`。跨层拒绝规则只能收紧、不能放宽。

---

## 8.5 仓库钩子信任

网上下载的代码仓库里可能包含钩子（Hooks）配置文件（第 9 章），试图在打开项目时自动运行脚本。

**Apexo 的保护机制：**
- **任何项目/仓库级钩子在你主动授权信任前，都不会执行。**
- 需要启用时，打开 **`/hooks`** 面板，审阅后再手动开启该仓库的 **仓库钩子信任（Repository Hook Trust）**。
- 信任严格绑定到当前仓库根目录（不会波及父目录、嵌套子仓库或关联 Worktree），随时可在 `/hooks` 中一键撤销信任。

> [!CAUTION]
> **日常安全建议：**
> 1. 陌生仓库在未审阅钩子脚本前，不要启用其仓库钩子信任；
> 2. 不要把个人密码、银行卡或敏感密钥粘贴进不可信的 MCP 表单或会发给云端模型的截图中；
> 3. 给项目初始化 Git（`git init` 或在桌面端审查栏点 **创建 Git 仓库**），这样每一行修改都有据可查、随时可回退。

---

[手册主页](../README.zh.md) | [English Version](../en/08-safety-permissions-and-sandbox.md) | [← 上一章：持久记忆与项目规则](07-memory-and-project-context.md) | [下一章：第 9 章 — 插件、MCP、钩子与编辑器集成 →](09-extensions-mcp-plugins-and-hooks.md)
