[手册主页](../README.zh.md) | [English Version](../en/07-memory-and-project-context.md) | [← 上一章：进阶自动化功能](06-autonomous-features.md) | [下一章：安全、权限与原生沙盒 →](08-safety-permissions-and-sandbox.md)

# 第 7 章：持久记忆与项目规则（`AGENTS.md` 与 `.apexo/`）

## 7.1 上下文窗口（Context Window）

可以把 AI 模型的 **上下文窗口** 理解为一次对话的“工作内存”：
- 你发的每句话、Apexo 读过的文件、终端输出的日志，都会占用上下文窗口。
- 窗口满载后，模型响应会变慢、费用上升，注意力也会分散。

### 保持上下文整洁的常用做法
1. **随时查看桌面占了多少：** 终端输入 `/context`，或桌面端点击输入框旁的圆形 **查看上下文用量** 进度环，一眼看清系统提示、你的消息、AI 回复和工具输出各占多少。
2. **聊太长了就压缩整理：** 输入 **`/compact`**（或 `Ctrl+X C`），Apexo 会把早先的对话精炼成一份清晰摘要，腾出大量空间又能无缝接着干活！
3. **换全新任务就开新会话：** 准备做另一件不相关的事时，直接 `/new`（`Cmd/Ctrl+T`）开一张干净的新桌子。
4. *（如果当前模型支持多档窗口上限）* 可用 `/context-window 256k`（或 `500k`、`2M`）手动调整当前会话窗口大小。

---

## 7.2 使用 `AGENTS.md` 设定项目规则

是不是烦透了每次新开对话都要重复叮嘱：“请用简体中文回复”“每次改完代码帮我跑一下测试”“注释写清楚一点”？

把这些要求写进一个叫 **`AGENTS.md`** 的普通文本文件里！以后每次打开项目，Apexo 都会**自动先读一遍**！

### 一键自动生成：`apexo init` 或 `/init`
- **终端一键生成：** 在项目目录运行 `apexo init`，Apexo 会自动识别项目语言（JS/TS、Python、Rust、Go），为你生成开箱即用的 `AGENTS.md` 和 `.apexo/sandbox.toml`！
  - 只想生成 `AGENTS.md` 可跑 `apexo init --agents-only`。
- **对话里引导生成：** 在桌面端或 TUI 输入 **`/init`**，由 AI 扫描项目并一步步陪你定制专属 `AGENTS.md`。

### Apexo 会自动读取哪些规则文件？
| 生效范围 | 自动加载的文件位置 |
| --- | --- |
| **全局（对你所有项目生效）** | `~/.config/apexo/AGENTS.md` 或 `~/.config/apexo/GROK.md` *（兼容模式也支持 `~/.grok/GROK.md` 与 `~/.claude/CLAUDE.md`）* |
| **当前项目** | 当前目录及向上直到 Git 根目录的 `AGENTS.md` 或 `GROK.md` *（兼容模式也读取 `CLAUDE.md`）* |
| **细粒度规则（`.cursor/rules`）** | `.cursor/rules/**/*.{mdc,md}` —— 标记 `alwaysApply: true` 的全局生效；带路径匹配的会在 Apexo 读取对应文件时自动按需注入！ |
| **额外指定文件/网址** | 在 `apexo.jsonc` 中配置 `"instructions": ["docs/style.md", "https://..."]` |

### `AGENTS.md` 示例

```markdown
# 项目约定

- 请使用简体中文交流。
- 这是一个使用纯 HTML、CSS、JavaScript 编写的个人记账网页，代码保持简洁并附带中文注释。
- 安装任何新的第三方依赖前，请先征求确认。
- 每次修改完文件后，用 3 条要点说明改了哪些位置。
```

---

## 7.3 跨会话持久记忆（`/memory`）

`AGENTS.md` 适合放手动维护的项目规范；而 **持久记忆（Memory）** 能让 Apexo 跨不同会话记住你的个人偏好、架构决策与项目背景，并定期整理归纳。

记忆清晰分成两个层级：
- **全局记忆（Global）：** 关于“你”的通用习惯（比如“我习惯简洁结论+深色截图”）。
- **工作区记忆（Workspace）：** 只属于“当前项目”的背景知识（比如“测试接口跑在 4100 端口，需要连公司内网”）。

> [!IMPORTANT]
> **记忆功能默认关闭（Opt-in）**，未经你同意绝不会悄悄记录任何内容。

### 如何开启持久记忆
Apexo 提供两套记忆后端，在 `~/.config/apexo/apexo.jsonc`（或项目 `apexo.jsonc`）里开启**其中一套**即可：

- **方案 A —— Memory V2 *（原生 V2 会话推荐）*：** 结构化观察收件箱、分类主题笔记、自动生成 `MEMORY.md` 索引以及后台观察提取：
  ```jsonc
  {
    "memory_v2": {
      "enabled": true,
    },
  }
  ```
- **方案 B —— 传统 Markdown 记忆（Legacy）：** 本地 Markdown 笔记 + SQLite FTS5 全文检索（还支持可选向量+BM25 混合语义检索）：
  ```jsonc
  {
    "memory": {
      "enabled": true,
    },
  }
  ```
- 终端启动时也可以用 `--memory` / `--no-memory`（或环境变量 `GROK_MEMORY=1|0`）临时开关。

### 日常记忆命令速览

| 命令 | 作用 |
| --- | --- |
| **`/memory`**（`/mem`） | 打开记忆浏览器，查看、搜索、开关、审阅、遗忘记忆或检查健康状态（TUI 里按 `h`）。 |
| **`/remember <内容>`** | 手动记下一条信息（如 `/remember 提交代码前必须先跑 prettier`）。*（在 `grok-build` 兼容模式会打开确认窗；原生 V2 模式直接通过 `/memory` 管理。）* |
| **`/flush`** | 立即把当前对话里值得长期保留的事实与结论沉淀进记忆库。 |
| **`/dream`** | 整理、去重并合并零散的记忆笔记，生成更干净的主题摘要。 |
| **`apexo memory status`** | 命令行查看 Memory V2 状态（`--global`、`--all`、`--json`）。 |
| **`apexo memory clear`** | 命令行清空记忆（`--workspace`、`--global`、`--all`、`--backend legacy\|v2`）。 |

> [!NOTE]
> 在桌面端默认 **Apexo** 运行配置下，V1 记忆管理界面默认隐藏；使用原生模式或在 **设置 → 通用 → 本地运行配置** 切换到 **Grok Build** 后可见。

---

## 7.4 外部项目引用（`@ref`）

开发时经常要参考另一个项目或开源库代码，但又不想每次都被弹窗问“是否允许访问项目外目录”？

在 `apexo.jsonc` 里加一段 **`references`**：

```jsonc
{
  "references": {
    "design-system": "/Users/you/projects/design-system",
    "effect": "Effect-TS/effect",
  },
}
```

配置好重启后，输入框里直接打 **`@design-system`** 或 **`@effect`** 就能补全，而且自动放行外部目录权限提示！

---

## 7.5 用 `.apexo/` 自定义命令、智能体与技能

每个项目下的 `.apexo/`（以及你个人的全局 `~/.config/apexo/`）就像一个神奇的扩展文件夹——只要往里面放普通的 Markdown 文件，就能定制属于你自己的命令、智能体和技能！

| 文件夹位置（项目或 `~/.config/apexo/`） | 能定制什么 |
| --- | --- |
| `.apexo/commands/<名称>.md` | 你的专属 **`/<名称>` 斜杠命令**！ |
| `.apexo/agents/<名称>.md` | 你的专属 **自定义智能体**（独立提示词、指定模型与权限）！ |
| `.apexo/skills/<名称>/SKILL.md` | 按需加载的 **技能（Skill）**（通过 `/skills` 或 `/<名称>` 调用）！ |
| `.apexo/themes/<名称>.json` | 自定义 TUI 配色主题！ |
| `.apexo/workflows/<名称>.rhai` | 自定义多智能体工作流脚本（第 6 章）！ |
| `.apexo/plugins/*.ts` 或 `*.js` | 本地运行时插件！ |
| `.apexo/plans/*.md` | 规划模式保存的方案文件（第 5 章）！ |
| `.apexo/sandbox.toml` | 项目自定义沙盒规则（第 8 章）！ |

### 示例 1：创建自定义斜杠命令 `/explain-diff`
新建 `.apexo/commands/explain-diff.md`：

```markdown
---
description: 解释当前 Git 改动
---
请运行 `git diff`，用简体中文逐条解释改动内容，
并指出潜在风险或漏掉的测试。额外关注点：$ARGUMENTS
```

重启 Apexo 后，在输入框打 **`/explain-diff`** 就会直接出现在补全列表里！（`$ARGUMENTS` 会自动替换成你跟在命令后面写的文字，`$1`、`$2` 对应第 1、2 个词。）

### 示例 2：用向导创建自定义智能体
不想手写格式？在终端运行一条互动向导命令：

```bash
apexo agent create
```

跟着提示描述你想要的角色（例如“Python 代码审查助手”），选好工具权限，Apexo 就会自动帮你把 `.md` 文件生成好。

### 示例 3：按需加载技能（`/skills`）
**技能（Skill）** 是一本按需翻阅的 Markdown 操作手册（`SKILL.md`），平时不占上下文空间，需要时再加载。
- 输入 **`/skills`** 查看所有可用技能（自带一个超实用的 **`customize-apexo`** 内置技能，能教 Apexo 安全地帮你修改 `apexo.jsonc` 配置！）。
- Apexo 还会自动发现 `~/.claude/skills/*/SKILL.md` 和 `~/.agents/skills/*/SKILL.md` 里的技能（如不需要可设环境变量 `APEXO_DISABLE_EXTERNAL_SKILLS=1`）。

---

[手册主页](../README.zh.md) | [English Version](../en/07-memory-and-project-context.md) | [← 上一章：进阶自动化功能](06-autonomous-features.md) | [下一章：第 8 章 — 安全、权限与原生沙盒 →](08-safety-permissions-and-sandbox.md)
