# collab-canvas（话布）

[![npm version](https://img.shields.io/npm/v/collab-canvas)](https://www.npmjs.com/package/collab-canvas)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![DSH Compatible](https://img.shields.io/badge/DSH-0.2.x-brightgreen)](https://github.com/deepseek-ai/deepseek-harness)

> 面向 DeepSeek Harness（DSH）的**协作画布**插件，两半能力：
> **话布文档** —— 一块人和 AI 共写的 Markdown 文档面；
> **UI 话布** —— 一块 AI 可生成/修改、能点着试交互的**设计稿**（JSON，项目 → 页面）。

## 它解决什么问题

在聊天窗口里，AI 的长内容会刷屏，改一个段落要重发全文，版本也追不回来。

话布把长内容搬到一块**独立画布**上：

- 它在 DSH 界面里以 Markdown 文档的形式存在，你可以**直接编辑**
- AI 通过 9 个 `canvas_*` 工具读写它，而不是把内容贴进对话
- 双方的每次写入都进**撤销历史**，随时可以退回去
- 写入带**版本检查**，AI 不会盲目覆盖你刚改的内容

## 功能

| 功能 | 说明 |
|------|------|
| 📝 **浏览器内编辑** | 在 DSH 的**文档查看器**里直接编辑 `.md`（旧侧边栏画布面板已删 ✓ 能力全在查看器里 ✓）|
| 🤖 **AI 可读写** | 9 个 `canvas_*` 工具，模型直接操作画布 |
| ↩️ **撤销历史** | 每次写入入栈，你和 AI 的改动都可回退（粒度是整篇快照 + 按时间合并 ✓ 分步撤销见"未完成"✓）|
| 🔒 **冲突检测** | `canvas_write` 支持 `baseVersion` 强一致检查，不符返回 `E_CONFLICT` 并给出最新版本 |
| 💾 **文件持久化** | 画布落成普通 `.md` 文件，另有 `.canvases.json` 记录元信息 |
| 🎯 **划词引用** | 选中画布里的文字即弹出划词栏，可把该段引用进对话 |
| 🖱️ **选区编辑区** | 划一段 → 点「问 AI」→ AI **只改这一小段**，拼接回原文，落成**一个**撤销步骤 |
| 🔍 **查找 / 替换** | `Ctrl+F` ✓ 上一处/下一处 ✓ 替换 / 全部替换 ✓（查找**不改内容**就能定位 ✓）|
| 📊 **表格工具** | 插入表格（网格选择器）· Tab 跳格并自动加行 · 列宽/行高拖拽（落盘成注释 ✓ markdown 可读）· 列对齐 |
| 📐 **排版与快捷键** | 标题 / 加粗 / 斜体 / 删除线 / 高亮 / 行内代码 / 代码块 / 引用 / 链接 / 脚注 / 任务列表 / 缩进 · `Ctrl+B/I/K/S` |
| 📁 **存储根可配** | `canvas_configure` 可把画布根目录固定到任意位置（如项目目录） |
| 🎨 **跟随主题** | 界面全部使用 `var(--dsw-*)` 设计 token，换肤自动适配 |

> ⚠️ 2026-10-11 更正：原来的「文档链接 / 拖放」**随画布面板一起删除了** ✗
> （`lib/doclink.js` / `lib/docdrop.js` 已删 ✓ 上表是当前真实能力 ✓）
> 拖放上传 / 粘贴图片**还没接**（上传通道已有 ✓ 见《未完成事项清单》✓）

## AI 工具

| 工具 | 用途 |
|------|------|
| `canvas_list` | 列出全部画布与当前活跃画布 |
| `canvas_create` | 新建一个画布 |
| `canvas_read` | 读取画布内容（`head` 可只取前 N 字符粗看） |
| `canvas_write` | 写入/修改（`replace` / `append` / `prepend`，可选 `baseVersion` 强一致检查） |
| `canvas_save` | 保存到文件（可指定 `filePath`） |
| `canvas_load` | 把已有 Markdown 文件加载为画布 |
| `canvas_locate` | 在文档中精确定位一段原文（多处重复时确认是第几处） |
| `canvas_delete` | 删除画布记录 |
| `canvas_configure` | 固定画布存储根目录 |

## UI 话布（设计稿）

> 同一个插件里的第二半能力：不是文档，而是**设计稿**。数据是 JSON（**项目 → 页面**），
> AI 可以直接生成/修改界面，浏览器里点着就能试交互。

- **结构**：左栏「项目选择器 + 页面列表 + 图层树」，中栏画布，右栏属性面板
- **布局**：任意节点可写绝对定位 `x` / `y` / `w` / `h`；`frame`（画板）可嵌套，一页并排多块画板
- **视觉**：`bg`（纯色 / `linear-gradient` / `bgGradient` 对象）、`fg`、`radius`、`shadow`
  （预设或任意 CSS）、`borderWidth`、`opacity`、`backdropBlur`（毛玻璃）、语义色
  （`ink` / `secondary` / `muted` / `brand` / `danger` / `success` / `warning`）
- **文字**：`fontSize` / `fontWeight`、`letterSpacing`、`lineHeight`、`writingMode: 'vertical-rl'`（竖排）、
  `rotate`、`underline`（含颜色/粗细）
- **交互**：`hover` / `active` 伪态；`group` / `value` / `when` 同页互斥切换；
  动作 `go:` `back:` `select:组:值` `copy:文本` `toggle:` `show:` `hide:` `open:` / `close` `scroll:`
- **条件样式**：`bg` / `fg` / `color` / `shadow` / `opacity` 可写状态映射
  `{"conn==lan":"#ffffff","default":"#00000000"}` → 一套节点跟随组状态变化，不用每个状态复制一套
- **编辑器**：选中即置顶、线框模式（按 `W`）、图层树悬停高亮 / 点击居中、
  `Alt`+点击穿透选择、AI 改稿后 **1.5 秒自动刷新**（不用刷新整个 DSH）
- **预览**：表头「▶ 预览」进入运行态（点按钮跳页/切换、开关可切、输入可打字），`Esc` 退出，
  预览里的一切改动**只改 DOM**，不写回数据

### 16 个 UI 工具（AI 用）

| 类别 | 工具 |
|------|------|
| 项目 | `ui_projects` · `ui_project_create` · `ui_project_rename` · `ui_project_delete` |
| 页面 | `ui_pages` · `ui_page_create` · `ui_page_read` · `ui_page_write` · `ui_page_rename` · `ui_page_delete` · `ui_page_duplicate` |
| 节点 | `ui_nodes_add`（支持 `from` 克隆整棵子树）· `ui_node_update` · `ui_node_remove` |
| 其它 | `ui_export`（json / html）· `ui_help` |

> **先问 `ui_help`**：`ui_help({topic:'all'|'fields'|'actions'|'state'|'errors'})` 返回字段表、
> 动作、状态、错误码。字段表由宿主真实白名单生成，不会和实现漂移。每个 `ui_*` 工具的
> 描述里也写着「拿不准时先调 `ui_help`」。

契约与速查（仓库内，不随 npm 包发布）：
`docs/UI-V2-FIELDS-V7.md`（控件 × 字段总表）· `docs/UI-V2-INTERACTIONS-V5.md`（交互）·
`docs/UI-CHEATSHEET.md`（与 `ui_help` 输出逐字一致）。

## 安装

```bash
# 1. 装进 profile（下面两种来源任选其一）
dsh plugin --profile web add collab-canvas                      # 从 npm 装（推荐）
dsh plugin --profile web add github:ChenXY-dev/collab-canvas     # 从 GitHub 装（跟随最新提交）

# 2. 把 "collab-canvas" 加进 profile package.json 的 dsh.profile.bundles 数组
#    （只加 dependencies 不加 bundles 的话，cordis.patch.yml 不会生效 —— 插件"装了但没启用"）

# 3. 重启
dsh web
```

> **两处都要加**：`dependencies` 负责把包装上，`dsh.profile.bundles` 负责让它的
> `cordis.patch.yml` 进入组合。缺任何一边都会出现"装上了但功能不在"。

> **npm 安装的好处**：不受 npm 对 git 依赖触发的 `allowBuilds` 构建授权步骤影响，且市场能显示下载量。

## 数据存放

**话布文档**（Markdown）：

```
<存储根>/
├── .canvases.json      # 画布元信息（id、标题、关联文件、版本）
├── <标题>.md           # 画布正文，普通 Markdown 文件
├── .sessions/          # 会话级清单（运行时状态）
├── .trash/             # 删除的文档（可恢复 / 永久删除）
└── attachments/        # 画布里粘贴/拖入的图片
```

存储根默认取当前会话工作区；用 `canvas_configure` 可固定到别处，重启后仍生效。

**UI 话布**（JSON，固定在工作区的 `ui-projects/`）：

```
ui-projects/
├── <项目>/project.json            # 项目元信息（尺寸、平台、页面顺序）
├── <项目>/pages/<page-id>.json    # 每页一个 spec 文件
├── <项目>/.backup/                # 每次写入前留 5 份备份
└── .trash/                        # 删除的项目/页面
```

> `canvas-docs/`、`ui-projects/`、`uploads/` 属于**使用中产生的个人内容**，已列入 `.gitignore`，不进本仓库。

## 架构

插件由两半组成，分别跑在两个平面：

| 平面 | 文件 | 职责 |
|------|------|------|
| **Host**（DSH Node 进程） | `dist/host.js` | 注册 9 个 `canvas_*` + 16 个 `ui_*` 工具、HTTP 端点（`/api/canvas/*` 文档侧、`/api/canvas/ui/*` UI 话布侧）、状态与持久化、编辑器脚本 |
| **Client**（浏览器页面） | `lib/client.js` | 注入编辑器 UI、划词栏、右键/长按菜单、UI 话布面板（渲染器 `lib/ui/ui-canvas.js` + 视图 `lib/ui/ui-view2.js`）、与 Host 的 RPC |

- `dist/host.js` 由 `src/features/doc-canvas/*.js` 构建（`node tools/build.js`）
- `lib/client.js` 由 `src/client/editor-panel.js` 同步而来（客户端为保证运行时不引入打包器，采用直接拼装）

设计细节见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) 与 [`docs/DESIGN.md`](docs/DESIGN.md)。

## 开发

```bash
npm run build         # src/features/doc-canvas/*.js  → dist/host.js
npm test              # 回归测试
npm run verify        # 上线前总检（含真跑测试 + 部署一致性 + 文档检查）
npm run deploy        # 一键搬运到 DSH 部署目录（--check 只看差异）
```

**部署目录**默认由 `DSH_HOME` 推导：

```
$DSH_HOME/profiles/web/node_modules/collab-canvas
```

换机器或换 profile 时，用环境变量覆盖：

```bash
CCV_DEPLOY_DIR=/path/to/deployed/collab-canvas npm run deploy
```

**生效方式**（两种别混）：

- 改了 `src/features/doc-canvas/*.js` → 搬运后必须**完全重启 `dsh web`**（刷新页面不够）
- 只改了客户端 → 搬运后**刷新页面**即可

## 兼容性

| DSH 版本 | 状态 |
|---|---|
| **0.2.x（0.2.0-rc.2 实测）** | ✅ 支持 |

本插件从 `@deepseek-ai/dsh-tools` 取 `defineTool`（已声明为 `peerDependencies`），
其余宿主能力（`timer`、`tools`、`fs`、`webServer`、`systemPrompt`）全部通过
cordis 服务注入获取。

## License

[MIT](LICENSE)
