# 更新日志

本文件按版本倒序记录。版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.7.1] - 2026-12-27 · GitHub 正式版

> 0.6.1 之后的所有改动合并为这一版（本地迭代 0.7.0 → 0.17.1 从未单独发布，逐条明细见文末）。

### DSH 兼容（0.3 / 0.4 破坏性更新）

- **DSH 0.3**：system prompt section 的标识字段 `id`/`title` → `name`
  （P0：否则每一轮 prompt 装配抛 `Cannot read properties of undefined (reading 'length')`）
- **DSH 0.3**：加 `engines.dsh >=0.3.0-rc.1`；`dsh.client.inject` 去掉已删除的 `dsh-client-runtime`，
  改用真实存在的 ui-slots / ui-conversation / ui-sidebar-right / ui-session
- **DSH 0.3**：cordis 4.2 移除 `ctx.root` → 两个全局钩子改用 `ctx[Symbol.for('cordis.root')]`
- **DSH 0.4**：timer 服务键 `timer` → `std:timer`（构建脚本的 inject 常量）
- 新增 `tools/check-dsh03-compat.cjs`（跨插件 0.3 自检）与 `.release/DSH-0.3-迁移说明.md`

### UI 话布（v3 → v10）

- **v3 视觉**：shadow / border / 渐变 / 圆角 / 字距行高 / 竖排旋转 / `frame` 画板 / 图标 59
- **v4**：`x`/`y`/`w`/`h` 绝对定位、`overflow: visible`、语义色、`image.fit`
- **v5 预览交互**：`group`/`value`/`when` 同页切换，`select:` / `copy:` / `toggle:` / `show:` / `hide:` / `open:`/`close` / `scroll:`
- **v6**：`bgGradient`、毛玻璃 `backdropBlur`、`opacity`、`hover`/`active`、节点 `name`、`E_SHRINK` 写盘防丢
- **v7 条件样式**（状态映射对象）、`borderRadius` 别名、`ui_nodes_add {from}` 克隆
- **v8**：文字下划线、`page.state` 页级初始状态、badge/divider 字段别名
- **v9**：text 点击原地编辑（`edit:self` / `edit:<目标>`）
- **v10**：`when` 否定与逻辑（`!=`、`&&`、`||`，`&&` 优先）
- **编辑器体验**：选中置顶（沿祖先链）、线框模式 `W`、图层树悬停/定位、Alt 穿透、1.5s 自动刷新
- 属性面板同步支持上述全部字段

### 工具与数据安全

- UI 工具 10 → 15（项目/页面 改名·删除·复制），再加 `ui_help` 自查工具 → 共 16 个
- **P0 数据丢失修复**：写盘 `baseRev` 绑定视图内容版本（`specRev`）
- 分割线面板不再显示「高」（高度即线粗，改「外观 · 粗细」）

### 其它

- README 补「UI 话布（设计稿）」整节
- 发版脚本：baseline 取「上次 tag 与 origin/main 中更新者」；重启延迟 180 秒（不打断那一轮回复）

---

### 本地迭代明细（0.7.0 → 0.17.1，未单独发布）

### 本地 0.17.1 — 2026-12-27

### Fixed — DSH 0.4：timer 服务键改名 `timer` → `std:timer`（插件差点整只不激活）

- DSH 0.4（cordis 4.2 起把官方服务移入 `std` 命名空间）：`timer` 服务键现在是 `std:timer`，
  `ctx.timer` 移除；**仍在 `inject` 里写 `timer` 的插件不再激活**
- 我们 `dist/host.js` 头部是 `export const inject = ["timer","tools","fs","webServer","systemPrompt"]` →
  改为 `["std:timer", ...]`（`tools` / `fs` / `webServer` / `systemPrompt` 不变）
- `ctx.debounce` 等 mixin helper 的名字不变（`ctx.std.timer` 下的混入仍在），实测启动日志全绿
- 改的是构建脚本的 `INJECT` 常量（`tools/build.cjs`），重建 `dist/host.js`；不是手改产物

### Verified

- DSH 0.4.0-rc.1 下：`list_plugins` → collab-canvas enabled / active；控制台 4 条注册日志全绿；
  `canvas_list` 正常；`/api/canvas/ui/v2/ping` 200；客户端模块在 boot manifest 里
- 测试 34 份 / 6,636 断言全绿

### 本地 0.17.0 — 2026-12-19

UI 话布 **v10：`when` 支持否定与逻辑**（契约 `docs/UI-V2-WHEN-LOGIC-V10.md`）。

### Added — `when` 表达式

- `<组>!=<值>`（否定）、`&&`（与）、`||`（或）；**`&&` 优先于 `||`**；两侧空格忽略
- 组状态缺失时：`==` 为假、`!=` 为真
- 坏表达式仍「恒真 + `console.warn`」（老行为不变）
- 仍只在预览态生效（编辑态全显示，退出还原）

### Changed — 文档与自查

- `ui_help`（宿主 `50-tools.js`）与 `docs/UI-CHEATSHEET.md` 的 `when` 说明同步
- 旧「看不懂 when」的测试夹具 `tab!=a` → `tab~a`（`!=` 现在是合法运算符）
- 实拍：`docs/review/FF-01-when-lan.png`（lan 时开关在）/ `FF-02-when-cf.png`（cf 时开关没了）

### Verified

- 测试 34 份 / **6,636 断言**全绿（基线 6,612，+24）
- `test-ui-tools` 1392/0；解耦 59/0；build host+client 通过
- 视图 + 宿主都改：**需要重启宿主**；视图版本 → `v2-2026-12-15`

### 本地 0.16.0 — 2026-12-16

UI 话布 **v9：text 点击原地编辑（inline edit）**（契约 `docs/UI-V2-INLINE-EDIT-V9.md`）。

### Added — `edit:self` / `edit:<目标>` 动作

- `text` 可挂 `on`（沿用通用字段，渲染器输出 `data-ui-act`）；新动作 `edit:self` / `edit:<目标>`
- 预览态：点带 `edit` 的 `text` → 原地变 `.ccv2-inline-edit` 输入框（预填并全选）
  - `Enter` 提交 → 值存内存 `edits[pageId][path]`，**不改 spec**
  - `Esc` / 点空白 / 失焦 → 取消并恢复原文
  - 退出预览 → 丢弃，重绘回原文；预览内切页再回来，编辑值仍在
- 目标不是 `text` 或找不到 → warn + 抖动
- 属性面板「交互 → 点击动作」可写 `edit:self`
- **没做**跨节点联动（例如二维码 URL 不跟随）；只更新被编辑节点在预览里的显示值

### Verified

- 测试 34 份 / **6,612 断言**全绿（基线 6,511）
- 先红后绿：视图 867 通过 / 41 失败 → 912 / 0
- 纯视图/客户端改动：**不需要重启宿主**，刷新页面即可
- 视图版本 → `v2-2026-12-14`；实拍 `docs/review/EE-01/02/03-*.png`（改前 / 输入框 / 回车后）

### 本地 0.15.5 — 2026-12-13

### Fixed — cordis 4.2 移除了 `ctx.root`，两个全局钩子注册失败

- 现象（0.3 重启后的宿主控制台）：
  `[collab-canvas] turn end flush 注册失败: cannot get property "root" without inject`
  `[collab-canvas] scratch splice register failed: cannot get property "root" without inject`
- 根因：DSH 0.3 底层 cordis 升到 4.2，Context 上的 `root` 属性被移除，根上下文改挂符号键
  `ctx[Context.root]`（= `Symbol.for('cordis.root')`）；直接读 `ctx.root` 会被代理层抛错
- 受影响：每轮结束落盘（退回 1.5 秒防抖）、编辑区拼接（「问 AI 改一小段」收尾全哑）
- 修法：两处各加 `ccvRootCtx(c)` helper —— 先试 `Symbol.for('cordis.root')`，再兜底旧版 `c.root`（都包 try）
- 同时把这条加进 `tools/check-dsh03-compat.cjs` 的「已移除 API」清单，并改成按行扫描、跳过注释与字符串
- 重启后宿主控制台：`turn-end flush registered` / `scratch splice registered on ctx.root` ✓

### 本地 0.15.4 — 2026-12-13

DSH 0.3 迁移收尾：声明补齐 + 跨插件排查工具 + 迁移说明。

### Fixed — 插件声明与 0.3 对齐

- **`dsh.client.inject` 去掉 `@deepseek-ai/dsh-client-runtime`**（0.3 已删除该包，本机 `node_modules/@deepseek-ai` 下不存在、也无任何包再引用），
  改为真实存在的四个：`dsh-client-ui-slots`（`ctx.slots`）、`dsh-client-ui-conversation`、
  `dsh-client-ui-sidebar-right`（`ctx.sidebarRight` / `sidebarRightTabs`）、`dsh-client-ui-session`（`ctx.sessions`）
- 新增 `engines.dsh: ">=0.3.0-rc.1"`（0.2.1-alpha.3 起，插件的兼容性检查优先读 `engines.dsh`）
- `peerDependencies['@deepseek-ai/dsh-tools']`：`>=0.2.2-rc.0` → `>=0.3.0-rc.1`

### Added — 跨插件排查工具 `tools/check-dsh03-compat.cjs`

对**任意** DSH 插件目录做静态自检（只读）：

```bash
node tools/check-dsh03-compat.cjs "<插件目录>" [更多目录...]
```

四类检查：① prompt `section`/`context` 是否用 `name`；② `dsh.client.inject` 里的包是否还存在；
③ 0.3 已移除的 API（`sidebarRight.openTab` / `forgeChanges.kinds.panel` / `ctx.menus` / 子智能体 footer slot）；
④ `engines.dsh` / peer 版本区间是否覆盖当前版本（支持 `>=` `<` `^` `~` 与 `||` 多分支）。

用真实被拒的 `ds-harness-remote@0.6.9` 验证过：工具的判定与 DSH `list_bundles` 的
`error: incompatible-version` **完全一致**（四个 `<0.3.0-0` 分支全判红）。

### Added — `.release/DSH-0.3-迁移说明.md`

给话布以外的插件（`ds-harness-remote` / `dsh-web-remote` / `@godchen520/dsh-web-search-bing` / `dshmarket`）的迁移交接：
本次 0.3 的破坏点（prompt section 改名、版本声明、客户端包消失、`ctx.web` provider 选择规则、
patch config 整体替换）、本机实测状态表、逐个插件的修改方向、诊断手册与验收清单。

### Verified

- 测试 34 份 / 6,524 断言全绿
- `check-dsh03-compat.cjs .` 对本插件：0 处需要修

### 本地 0.15.3 — 2026-12-13

### Fixed — **DSH 0.3 破坏性更新后插件全面报错（P0）**

- 现象：DSH 升到 `0.3.0-rc.1` 后，一打开就「本轮运行失败」：
  `TypeError: Cannot read properties of undefined (reading 'length')`
- 根因：DSH 0.3 的 system prompt section 用 **`name`** 作唯一标识
  （`dsh-system-prompt` 的 `assertDistinctSections` 会读 `section.name.length`），
  而我们还是 0.2.x 的写法 `{ id, title, order, text }` → `name` 是 `undefined` →
  **每一轮 prompt 装配必抛**，于是每个回合都失败
- 修法：改用 `name: 'collab-canvas-usage'`（`id` / `title` 在 0.3 已无意义，去掉）
- 新增守卫 `tools/test-prompt-section.cjs`：把 `08-prompt.js` 在假 `ctx` 里真跑一遍，
  抓住注册对象后按 DSH 0.3 的规则检查（`name` 是非空字符串、带 `collab-canvas` 前缀、
  `order` 有限、`text` 非空），并断言源码不再用 `id`/`title`
  - 反证：把 `name` 改回 `id` → 守卫 6 条红；恢复 → 全绿

### Verified

- 测试 **34 份 / 6,524 断言**全绿（新增 1 份守卫 13 条）
- `node tools/build.cjs` 产物里已是 `name: 'collab-canvas-usage'`
- 部署后 `verify-all` 通过
- 端到端：`dsh headless` 能走到调用模型（此前卡在 prompt 装配）——
  本次因账户额度不足停在 `QUOTA: Insufficient Balance`，但**不再出现装配错误**

### 本地 0.15.2 — 2026-12-11

### Fixed — **P0 数据丢失**：面板保存会把 AI 刚加的节点覆盖掉

- 现象：AI 用 `ui_nodes_add` 加节点后，用户在面板改同页**任意字段**，AI 那个节点消失
- 根因（**不是宿主的锅**）：宿主 `/page/replace` 的 `baseRev` 校验是对的；错在客户端把
  「最新已知 rev」当 `baseRev` —— watch 轮询先调 `/pages` 更新了 rev、随后才拉内容，
  这个窗口里用户触发整页替换 → 用**新 rev 发旧 spec** → 宿主放行 → 覆盖 AI 新节点
- 修法：
  - 新增 `specRev`（= 视图当前内容来自哪个 rev），写请求的 `baseRev` **一律用它**
  - `/pages` 清单的 rev 不再影响 `specRev`
  - 409 时拉最新页重绘，并提示「页面已被 AI 修改，已刷新；你的这次改动未写入，请重做一次」
- 纯客户端改动：不需要重启宿主，刷新页面即可；视图版本不变（`v2-2026-12-13`）

### Verified

- 测试 33 份 / **6,511 断言**全绿（基线 6,508，+3）
- 先红后绿：回退客户端源码 → 202 通过 / 2 失败（红的两条正是丢数据路径）；应用修复 → 204 / 0
- 回滚：`git revert 36dbdf0`

### 本地 0.15.1 — 2026-12-10

### Fixed — 选中 `divider` 时「高」改不回去

- 现象（0.14.0）：选中分割线 → 右侧「位置与尺寸 → 高」显示「固定高 8–4000（当前 2）」，
  但输入框下限是 8，用户**改不回去**
- 根因：`divider` 的高度语义就是**线粗**（渲染器只读 `thickness`，默认 1px），
  而「高」输入框套用了通用节点的下限 8px
- 修法：
  - 分割线（扁平组与 `pin` 组）**不再显示「高」**
  - 面板提示「分割线的高度就是线粗，请改『外观 · 粗细』（1–40px）」
  - 粗细输入框照旧读写 `thickness`（v8 已支持 `borderWidth` 别名）
  - **数据层不动**：已有 `h` 字段不删、不报错

### Verified

- 测试 33 份 / **6,508 断言**全绿（基线 6,501，+7）
- 先红后绿：回退视图 → 821 通过 / 3 失败（三条「高」断言全红）；恢复 → 824 / 0
- 纯视图/客户端改动：**不需要重启宿主**，发版后刷新页面即可
- 视图版本 → `v2-2026-12-13`（换号击穿缓存）

### 本地 0.15.0 — 2026-12-10

**`ui_help`：让任何会话自己想查就能查清 UI 话布**（主人原话：「我不说，别的会话就不知道 UI 话布的一些功能」）。

### Added — `ui_help` 工具

```js
ui_help({ topic?: 'all' | 'fields' | 'actions' | 'state' | 'errors' })   // 缺省 all
```

| topic | 内容 |
|---|---|
| `fields` | 控件 × 支持字段表（14 类）+ 别名标注（`fontSize`/`size`、`borderWidth`/`thickness`、`borderRadius`/`radius`、`color`/`fg`、`textDecoration`/`underline`）+ 枚举 + `w`/`h` 范围 + `name` 上限 |
| `actions` | `go:` `back:` `select:组:值` `copy:文本` `toggle/show/hide:目标` `open:目标` `close` `scroll:目标` + `on` 两种写法 + 「仅预览态生效」 |
| `state` | `group` / `value` / `when`（`<组>==<值>`）+ 页级 `page.state` + 条件样式 `{ "conn==lan": …, "default": … }` |
| `errors` | `E_SHRINK`（`force:true`）/ `E_BAD_SPEC` / `E_BAD_ARGS` / `E_BAD_FIELD` / `E_NOT_FOUND` / `E_EXISTS` / `E_CONFLICT` |

- 返回紧凑 Markdown（`all` 约 2,941 字符 / 4,042 字节，硬上限 4,096）
- **防漂移**：字段表由宿主真实白名单（`UI_STORE_FIELDS_BY_TYPE` / `UI_STORE_UNIVERSAL` /
  `UI_STORE_FIELD_KIND`）**生成**，不是手抄；测试把生成结果反解回真实表逐行比对
  （14 类逐行字段集合、控件类型集合、抽查 text/badge/divider/frame/button）
  → 以后加字段只改白名单，帮助自动跟着变

### Changed — 16 个工具描述统一加一句

```
字段/动作拿不准时先调 ui_help（不用猜）
```

15 个既有 `ui_*` 工具 + `ui_help` 自己，逐个断言 → 任何装了本插件的会话在**工具列表里**就看到入口。

### Added — 文档

- `docs/UI-CHEATSHEET.md`：与 `ui_help(all)` **逐字符相同**（测试归一化后相等），注明「以 `ui_help` 输出为准」
- 注意：`docs/` **不随 npm 包发布**（`files` 只有 `dist` / `lib` / `cordis.patch.yml`），
  CHEATSHEET 是仓库自用；面向用户的能力入口是**工具描述 + `ui_help`**

### Verified

- 测试 33 份 / **6,501 断言**全绿（基线 6,326，+175）
- 纯宿主侧改动：`lib/client.js` 未变、视图版本不换（刷新页面即可，宿主需重启加载新工具）

### 本地 0.14.0 — 2026-12-09

UI 话布 **v8：文字下划线 + 页级初始状态 + 字段别名**。

### Added — 文字下划线

```json
{ "type":"text", "text":"DSH Palm · 掌鲸", "fontSize":18, "fontWeight":700,
  "underline": true, "underlineColor": "#cfd4da", "underlineThickness": 2 }
```

- `textDecoration: "underline"` 也认（与 CSS 同名，**优先于** `underline`）
- 取消勾选 `underline` → 三个字段一起删
- 只对 `text` 生效；其它类型写 → 400 并点名
- 实拍：`docs/review/DD-01-v8-state-underline.png`

### Added — `page.state`（页级初始状态）

```json
{ "id":"p1-connect", "name":"直连", "state": { "conn":"public" } }
```

- 预览首帧**直接用声明值**（不再依赖"按文档顺序推第一个 value"）
- 没声明的组 → 回退「文档顺序第一个 `value`」
- 面板：页面属性里新增「初始状态（JSON）」，非法 JSON 给可读错误且不提交
- 校验：值必须字符串、≤50 组、键/值 ≤40 字、非字符串 400 点名
- `ui_page_write` 也认 `page.state`（白名单已补，AI 可直接写）

### Added — 字段别名对齐

| 类型 | 优先 | 别名 |
|---|---|---|
| `badge` | `fontSize` | `size` |
| `divider` | `thickness` | `borderWidth` |
| 全类型 | `radius` | `borderRadius` |
| `button` | `color` | `fg` |

### Verified

- 测试 33 份 / **6,326 断言**全绿（基线 6,106，+220）
- 初始状态复核：0.13.0 的推导版按主人场景（画板内三张 `group=conn` 卡、x/y 相同）
  首帧**只显示第一张**（实拍 `docs/review/CC-01-init-013.png`）；仍未生效的常见原因：
  只写了 `when` 而没写 `group`+`value`（没有组员可推导）→ 本次可直接用 `page.state` 显式声明
- 视图版本 → `v2-2026-12-12`

### 本地 0.13.0 — 2026-12-08

UI 话布 **v7：条件样式 + 控件字段对齐 + 节点克隆**（契约 `docs/UI-V2-FIELDS-V7.md`）。

### Added — 条件样式（解决"每个状态都要单独放一套节点"的节点数爆炸）

五个字段接受两种值 —— 静态值，或**状态映射对象**：

```json
"bg": "#ffffff",
"bg": { "conn==lan": "#ffffff", "default": "#00000000" },
"fg": { "conn==lan": "#111827", "default": "#6b7280" }
```

- 键只允许 `<组>==<值>` 或 `default`；非法键 400 并点名
- 静态渲染（编辑态 / 导出 / 首帧）取 `default`（没有则取第一个键）
- 预览态：`select:` 后重新取值套到行内样式，**只改 DOM、不改 spec**；退出预览恢复
- 覆盖字段：`bg` `fg` `color` `shadow` `opacity`
- 实拍：`docs/review/BB-01-cond-lan.png` → `BB-02-cond-public.png`
  （节点数 3 按钮 + 3 卡片 = 6，不是 9 或 25）

### Added — 控件字段对齐

- `button` 新增 `fontSize` `fontWeight` `letterSpacing` `lineHeight` `writingMode` `color`
  （`color` 与 `fg` 等价，`color` 优先）
- `borderRadius` 成为 `radius` 的**全局别名**（`radius` 优先）→ `frame` 里写 `borderRadius` 不再报错
- `active.lift` 与 `hover.lift` 对齐

### Added — 复制节点（`ui_nodes_add { from }`）

```json
{ "project":"x", "page":"p1", "parent":"root", "from":"root.children[0]" }
```

- 深拷贝整棵子树、id 全换、`name` 追加「 副本」（≤40 截断）；`nodes` 与 `from` 二选一

### Added — 文档

- `docs/UI-V2-FIELDS-V7.md`：**控件 × 支持字段总表** + 易错点（`radius`/`borderRadius`、
  `fg`/`color`、`input.value`、`icon.name`）+ 条件样式写法示例

### Verified

- 测试 33 份 / **6,104 断言**全绿（基线 5,747，+357）
  （canvas 444 · fields 848 · store 827 · tools 1,217 · view 751）
- 先红后绿：canvas 43→0、fields 46→0、store 37→0、tools 34→0、view 29→0
- **老 spec sha1 不变**：`6c26b675…`（6185）/ `e58fa810…`（541）
- 视图 ↔ 渲染器口径对账：预览行内 CSS 与 `renderScreen` 静态渲染逐字一致（新增 12 条断言）
- 视图版本 → `v2-2026-12-11`

### 本地 0.12.1 — 2026-12-06

### Fixed — 选中置顶只抬了选中节点自己（子元素仍被画板压住）

- 主人原话：「我点画板所有子元素都能看到，但我点子元素，就还是被压在下面，子元素和画板都压在下面」
- 根因：`applyZlift()` 只给**选中节点自己**加 `z-index: 1`；子元素活在父画板的**层叠上下文**里，
  父画板仍被后面的兄弟画板压着 → 子元素再怎么加 z-index 也抬不出父画板的层级
- 修法：沿 `data-ui-path` **祖先链逐级抬起**（选中节点 → 父画板 → 再往上的容器）
  - 只给静态定位的元素补 `position: relative`（绝对定位/容器已有 position 的不动）
  - 取消选中：按保存的原始 `style` **逐字恢复**（含祖先）
  - 仍然**只改 DOM**：不改 spec、不改 `children` 顺序、预览/导出零痕迹
- 实拍：`docs/review/Z-01-zlift-nested-before.png`（修前）/ `Z-02-zlift-nested-after.png`（修后）
- 视图版本 → `v2-2026-12-10`（换版本号让浏览器**一定**重新拉新视图，避开缓存）

### Verified

- 测试 33 份 / **5,747 断言**全绿（基线 5,742，+5）

### 本地 0.12.0 — 2026-12-06

UI 话布 **编辑器体验五项**（只改视图与客户端，宿主无需重启）。

### Added — 选中即置顶

- 选中节点 → **只改 DOM 层叠**（`z-index`，必要时 `position: relative`），临时画在最上层
- 取消选中 → 按保存的原始 `style` **逐字恢复**
- 三条硬约束都有断言钉死：
  1. **不改 spec**：选中→取消前后 `getPage()` 深比较一致、`children` 顺序不变、`x`/`y` 不变、
     `onPatch`/`onReplace` 增量为 0
  2. **只在编辑态**：预览态无置顶标记；`renderScreen` 输出与无选中时**逐字节一致**
  3. **视觉提示**：置顶节点带 1px 虚线描边（`.ccv2-zlift`）
- 实拍：`docs/review/Y-01-zlift.png`

### Added — 线框模式（按 `W`）

- 舞台加 `.ccv2-wire`：所有节点只画 1px 虚线轮廓，隐藏填充/渐变/阴影/毛玻璃，图片透明、文字半透明
- 表头有「线框 W」按钮（`aria-pressed` 反映状态）；再按 `W` 或 `Esc` 退出；进预览自动关
- 实拍：`docs/review/Y-02-wire.png`

### Added — 图层树联动

- 悬停图层行 → 画布对应节点加 `.ccv2-hover-outline`（不选中、不发 patch）
- 点击行（同时选中）→ `scrollIntoView({block:'center', behavior:'smooth'})`，`y` 很大的节点也能定位

### Added — Alt + 点击穿透选择

- 普通点击行为不变（选最上层）
- `Alt`+点击：用 `elementsFromPoint` 取该点所有 `[data-ui-path]`，选中**当前选中之下**那一层（循环）

### Verified

- 测试 33 份 / **5,742 断言**全绿（基线 5,676，+66）
- 先红后绿：视图 649/30 失败 → 679/0；客户端 2 红 → 0；screen 1 红 → 0
- 视图版本 → `v2-2026-12-09`

### 本地 0.11.0 — 2026-12-05

UI 话布 **v6：视觉细化 + 节点命名 + 写盘防丢**（契约 `docs/UI-V2-FIELDS-V6.md`）。

### Added — 视觉字段

| 字段 | 效果 |
|---|---|
| `bgGradient: {from,to,angle}` | 直接出 `linear-gradient(...)`；与 `bg` 并存时渐变优先 |
| `shadow` | 除 none/sm/md/lg/0-3 外，新增**任意 CSS 字符串**与预设 `soft`/`medium`/`strong` |
| `opacity` | 0–1 整体透明度 |
| `backdropBlur` | 毛玻璃：`backdrop-filter: blur(Npx)`（配半透明 `bg`） |
| `fontSize` / `fontWeight` | `text` 的别名（与 `size`/`weight` 等价，别名优先） |
| `writingMode: 'vertical-rl'` | 与 `vertical` 等价（竖排书签不用再靠换行硬凑） |
| `hover: {bg,color,lift}` / `active: {bg,color}` | 渲染器输出 data 属性 + 内联变量 + **一份**共享 `<style>`（`:hover` / `:active` 规则） |

### Added — 节点命名

- 任何节点可写 `name`（≤40 字；`frame` 沿用 80 字）
- 图层树优先显示 `name`（≥16 字截断），没有 `name` 时维持原类型标签

### Added — 写盘防丢（`ui_page_write`）

- 新 spec 的节点数 **少于**磁盘旧页 → 返回 `E_SHRINK`（**不落盘**），错误里写明「旧 X → 新 Y」
- 确认覆盖传 `force: true`；新增/持平不受影响
- `ui_nodes_add` / `ui_node_update` 不受影响

### Added — 属性面板

- 图层树显示 `name`
- 面板新增：字号/字重别名、名称、透明度、毛玻璃、背景渐变（三输入）、阴影（预设+自定义）、
  悬停态（三项）、按下态（两项）、竖排下拉加 `vertical-rl`
- 视图版本 → `v2-2026-12-08`

### Verified

- 测试 33 份 / **5,676 断言**全绿（基线 5,293，+383）
- 实拍：`docs/review/W-01-initial-state.png`（初始只显示「局域网」一张）、
  `W-02`（点「公网」后）、`X-01*`（v6 视觉效果）

### 说明

- 0.10.1 已修的三个问题（初始状态互斥、新建页后列表不刷新、toggle/open/scroll）在小版本里，
  升级后刷新页面即可复测

### 本地 0.10.1 — 2026-12-05

**面板自动刷新**：AI 改稿后不用再刷新整个 DSH（主人原话：「AI 改了 UI，我要看就要刷新整个 DSH，这不合理」）。

### Added — `GET /api/canvas/ui/v2/watch`

- 返回三种指纹（全部是 `statSync` 的 `mtimeMs:size`，**不读 pages 内容**）：
  `projectRev`（项目）/ `pagesRev`（页面列表）/ `pageRev`（当前页），外加 `order` / `ids`
- 纯只读：调用前后目录内所有文件的 size+mtime 一致；不产生 `.tmp` / `.backup`
- 缺 `project` → 400；项目不存在 → 404；页不存在 → `pageRev: null`（200）

### Added — 客户端轮询与刷新策略

- 面板**可见时**每 1.5 秒轮询；失败静默跳过；连续失败 3 次退到 5 秒，恢复后回 1.5 秒
- `pageRev` 变 → `view.refresh(spec)`：**保留缩放/滚动/当前页**，不重建视图、不弹确认框
- `pagesRev` / `order` 变 → 重拉页面列表（当前页还在就保缩放；被删则落到第一页）
- `projectRev` 变 → 重拉项目信息（尺寸/平台）再重拉页面列表
- **编辑中不覆盖**：写队列忙或输入框聚焦时记 `watchPending`，空闲后补刷，并 toast「已同步 AI 的改动」
- 自己写盘的"回声"：写成功后置 ignore 标记，下一次 `pageRev` 只更新基线、不白刷
- 页面隐藏 → 停表；恢复可见 → 立即拉一次再继续；卸载/切项目 → 清定时器与 visibilitychange 监听

### Verified

- 测试 33 份 / **5,293 断言**全绿（基线 5,218，+75）
- 新增：`test-ui-v2-store` +38（watch 接口 / 只读 / 三种指纹变化）、`test-ui-v2-client` +37
  （轮询 / 刷新 / busy 不覆盖 / 可见性 / 定时器不泄漏）

### 本地 0.10.0 — 2026-12-05

UI 话布 **v5：预览态交互引擎** —— 同页切换、复制、弹层、滚动（契约 `docs/UI-V2-INTERACTIONS-V5.md`）。

### Added — 动作（只在预览态生效，退出还原，不写 spec）

| 动作 | 说明 |
|---|---|
| `select:<组>:<值>` | **同页互斥切换**（P0）：同组的组员按值切换显示 |
| `copy:<文本>` | 复制到剪贴板（P1）：成功 toast「已复制」；被拒则退化 `execCommand`；仍失败 → toast 原文 + warn |
| `open:<目标>` / `close` | 弹层（P2）：铺满画布 + 半透明遮罩；Esc 或点遮罩关闭；关闭时原位插回 |
| `scroll:<目标>` | 滚动到目标（P2） |
| `go:` / `back:` / `toggle:` / `show:` / `hide:` | 原有动作，`on` 两种写法下都可用 |

### Added — 分组字段（P0）

- 节点新字段 `group` / `value` / `when`（任何类型都能当组员）
- 预览开始时按文档顺序取每组第一个值作为初始选中
- `when` 只认 `<组>==<值>`；不认识 → 保持可见 + `console.warn`（每条件只 warn 一次）
- 组员没有 `when` 时按「当前选中值 == 自己的 `value`」判定
- 显隐只加 DOM 属性 `data-preview-group-hidden`，退出预览整屏重绘还原

### Added — `on` 两种写法

```json
"on": "go:设置页"                    // 老写法（字符串）
"on": { "click": "select:tab:b" }    // 新写法（对象）
```

- 数据层：字符串与对象都接受；对象只认 `click`（其它键 400），`click` 必须是字符串
- 渲染器：`go:` 仍发 `data-go`（历史行为不变）；其它动作发 `data-ui-act`；
  带分组字段的节点发 `data-ui-group` / `data-ui-value` / `data-ui-when`

### Added — 属性面板

- 「交互」组新增「组 / 值 / 显示条件」三个输入
- 点击动作输入框：老字符串照常显示，**写回一律对象形式** `{click:"…"}`

### Verified

- 测试 33 份 / **5,218 断言**全绿（基线 5,027，+191）
- 老 spec 零影响：只有字符串 `on` 的老数据行为不变（`data-go` 照发）

### 本地 0.9.1 — 2026-12-05

两个真 bug（根因都已实测确认）。

### Fixed — 工具参数：字符串 JSON

- DSH 的 `type: 'json'` 参数允许模型把 JSON 当**字符串**传，0.9.0 的实现只认对象 →
  `ui_page_write` 收到字符串 spec 直接报 `E_BAD_ARGS`（写不进去）。
- 修：新增 `uiToolParseJson()`（对象原样 / 字符串 `JSON.parse` / 非法返回 undefined），
  用于 `ui_page_write.spec`、`ui_node_update.patch`、`ui_nodes_add.nodes`。
- 非法字符串仍报 `E_BAD_ARGS`，但错误信息说清是「是字符串但不是合法 JSON」。

### Fixed — 渲染器被浏览器缓存成旧版（表现为"x/y 不生效"）

- 现象：0.9.0 的绝对定位在某台机器上不生效；实测部署副本与仓库渲染器**逐字节一致**，
  用仓库渲染器渲染同一 spec 是**正确**的 → 不是渲染层的问题。
- 根因：客户端加载视图模块时带 `?v=<版本>`，但加载**渲染器**时没带 →
  老浏览器一直用缓存里的旧 renderer，`Cache-Control: no-cache` 挡不住 fetch 的内存缓存。
- 修：渲染器 URL 也带同一版本号（`?v=v2-2026-12-06`）。

### Verified

- 测试 33 份 / **5,027 断言**全绿（基线 4,975，+52）
- 真 tools 复现记录：spec 传对象 / 传字符串 / 传非法串 / patch 传字符串 / nodes 传字符串 五种路径
- 诊断图：`docs/review/U-01-frame-diag.png`（同一 spec 用仓库渲染器渲染，书签正确伸出纸外）

### 本地 0.9.0 — 2026-12-05

UI 话布 **v4：扁平绝对定位 + 溢出** —— 解决"元素摆不到指定位置、书签伸不出纸外"（契约 `docs/UI-V2-FIELDS-V4.md`）。

### Added — P0 绝对定位（硬阻塞）

- 任何节点支持 `x` / `y` / `w` / `h`（number）：有 `x` 或 `y` → `position:absolute; left/top`
- `x`/`y` 与老 `pin` 并存时 **`x`/`y` 优先**；老数据只有 `pin` → 行为逐字节不变
- 容器统一 `position:relative`（`list` 仅在模板项带 `x`/`y` 时补，保证老输出不变）

### Added — P0 溢出

- `overflow: 'visible' | 'hidden'`，可写在 `col` / `row` / `card` / `frame` / `list`
- `frame` 默认 `hidden`（画板要裁），其它容器默认 `visible` → 徽标/书签可以伸出纸外

### Added — 对齐书写方式

- `shadow` 接受数字 `0/1/2/3` → `none/sm/md/lg`（字符串仍然有效）
- **语义色**：`ink` / `secondary` / `muted` / `brand` / `danger` / `success` / `warning`
  （用于 `text.color`、`badge.color`、`button.fg`；不认识的字符串仍原样当 CSS）
- 任意节点可写 `w` / `h`（8–4000）固定宽高
- `image.fit`：`cover` / `contain` / `fill`（默认 `cover`）

### Added — 属性面板

- 所有节点新增 X / Y / 宽 / 高 四个输入（清空 = 删字段）
- 容器加「溢出」下拉；图片加「填充方式」；阴影下拉含 0–3
- **拖动/缩放同步**：节点带 `x`/`y`/`w`/`h` 时拖拽写 `x`/`y`、缩放写 `w`/`h`；
  只有 `pin` 的老节点仍写 `pin`（有回归测试）
- 视图版本 → `v2-2026-12-06`

### Verified

- 测试 33 份 / **4,975 断言**全绿（基线 4,622，+353）
- 老 spec 零影响：只有 `pin` 的老数据输出逐字节不变

### 本地 0.8.0 — 2026-12-05

UI 话布的 AI 工具补齐：**10 → 15 个**，把"面板能点、AI 不能做"的那几个操作补上。

### Added — 5 个新工具

| 工具 | 作用 |
|---|---|
| `ui_project_rename` | 重命名项目（目录与 `project.json` 同步；重名 409 / 非法名 400 / 不存在 404） |
| `ui_project_delete` | 删除项目 —— **不硬删**：整目录移到 `ui-projects/.trash/<名>.<时间戳>/` |
| `ui_page_rename` | 重命名页面 |
| `ui_page_delete` | 删除页面（从 `order` 移除、文件进 `.trash`） |
| `ui_page_duplicate` | 复制页面（新 id、默认「原名 副本」、**紧插原页后面**、深拷贝） |

### Changed — 宿主结构

- `40-store.js` 里 5 段路由的内联逻辑抽成**共享函数**（工具与 HTTP 路由走同一套实现，
  避免"面板能做、AI 做不了"或两边行为不一致）
- 工具仍然全部复用存储层的校验与原子写（字段白名单 / 深度 / 节点数 / `.backup`）

### Verified

- 测试 33 份 / **4,622 断言**全绿（基线 4,251，+371）
- 老能力零回归：10 个原有工具与 HTTP 路由的断言全部保留

### 本地 0.7.0 — 2026-12-04

UI 话布 **v3 能力升级**：把"做不出高保真设计"的那批视觉能力补齐（契约见 `docs/UI-V2-FIELDS-V3.md`）。

### Added — 渲染器与字段白名单

- 通用：`shadow`（none/sm/md/lg）、`borderWidth`、`borderColor`
- 按钮：`bg`（`#hex` 与 `linear-gradient` 原样支持）、`fg`、`radius`、`shadow`、边框
- 徽标：`bg` / `color` / `radius`；分割线：`color` / `thickness`；图片：`radius`
- 文字：`letterSpacing`、`lineHeight`（<4 视为倍数）、`writingMode: 'vertical'`（竖排）、`rotate`
- **新节点类型 `frame`（画板）**：固定 `w`/`h`、`overflow: hidden`、可嵌套 → 一页里并排多块画板
- **图标 20 → 59**（未知名字渲染为占位小方块，不崩）
- 新枚举统一进 `UI_STORE_ENUMS` 单一真源；`frame` 的 `w`/`h` 必填且 8–4000

### Added — 属性面板

- 上述每个字段在右栏都有对应控件；容器可加阴影/边框；画板有独立尺寸分组
- 左栏「图层」标题旁新增「＋」：12 种节点（含「画板（frame）」，默认 380×640）
- 视图版本 → `v2-2026-12-05`（客户端常量与三处测试期望同步）

### Verified

- **老 spec 不受影响**：同一份老 spec 在旧/新渲染器下输出逐字节相同（sha1 `6c26b675…`，6185 字符）
- 测试 33 份 / **4,248 断言**全绿（基线 3,657，+591）；
  其中 test-ui-canvas 203、test-ui-fields 593、test-ui-v2-store 449、test-ui-v2-view 371
- 先红后绿：test-ui-canvas 106/97 失败 → 203/0；test-ui-fields 451/110 → 593/0；
  test-ui-v2-store 361/88 → 449/0；test-ui-v2-view 299/64 → 371/0

### 说明

- 新增契约文档 `docs/UI-V2-FIELDS-V3.md`；效果对比图 `docs/review/S-01-palm-approx.png`（升级前）
  与 `S-02-palm-v3.png`（升级后，同一张设计）

## [0.6.1] - 2026-12-04

修一个 P0：**UI 话布所有"写节点"的工具全灭**（`E_IO: Cannot add property id, object is not extensible`）。

### Fixed

- **根因**：DSH 工具层传给 `execute` 的 `args` 是深冻结的（`Object.freeze`）；
  校验层会给缺 id 的节点**就地补 `id`** → 对冻结对象赋值抛 `TypeError` → 被包成 `E_IO`。
  读操作不补字段所以一直正常 → 表面症状是"只能读、只能建空页"。
- **修法**：`50-tools.js` 新增 `uiToolClone()`（JSON 深拷贝），
  三处写入口（`ui_page_write` 的 `spec`、`ui_nodes_add` 的 `nodes`、`ui_node_update` 的 `patch`）
  先深拷贝再进校验层。
- **没有改 `40-store.js` 的校验语义**：HTTP 面板那条路传的是可写对象，动它反而增加风险。
- 行为变化只有一处：工具写入时用副本，因此"补出来的 id"会真正落盘（修复前根本不落盘）。

测试：`test-ui-tools` 新增 H 组 38 条（真 `Object.freeze` 入参）→ 653 通过；
全量 33 份 / 3,657 断言全绿（基线 3,619，+38）。回滚：`git revert dc77e9f`。


## [0.6.0] - 2026-12-02

主题：**UI 话布接入模型可见工具** —— 别的会话里的 AI 可以直接生成/修改设计稿。

### Added — 10 个 `ui_*` 工具（AI 可调用）

| 工具 | 作用 |
|---|---|
| `ui_projects` | 列全部项目（尺寸/平台/页面数/页面名） |
| `ui_project_create` | 建项目（默认 400×900 / web） |
| `ui_page_create` | 建页面（追加到末尾） |
| `ui_pages` | 列页面（id / 名字 / 尺寸 / 平台 / 节点数 / rev） |
| `ui_page_read` | 读整页 spec + version + rev（页面可传 id 或名字） |
| `ui_page_write` | 整页替换（字段白名单 / 深度 / 节点数校验 + `.backup` + 原子写；版本不符 → `E_CONFLICT`） |
| `ui_nodes_add` | 往容器 `children` 追加节点（缺 id 自动生成） |
| `ui_node_update` | 按路径改一个节点的字段 |
| `ui_node_remove` | 按路径删节点（拒删 root / 越界） |
| `ui_export` | 导出 json / html，返回文件绝对路径 |

- 全部复用 v2 存储层的校验与写入（`40-store` 的校验、`10-save` 的 rev/原子写/备份），没有另写一套
- 错误统一 `{ ok:false, error:{ code, message } }`：`E_BAD_ARGS / E_NOT_FOUND / E_EXISTS / E_CONFLICT / E_BAD_SPEC / E_BAD_FIELD / E_IO / E_STORE`
- 工具名 `ui_` 前缀，与文档侧的 `canvas_*` 不重名；解耦守卫 59 条仍全绿
- 注册带 try/catch 隔离：工具注册失败不影响原有 HTTP 路由

### Changed — 发版工具

- 预检区分「已跟踪改动」（必须提交）与「未跟踪新文件」（只提示，不阻塞发版）
- `--check` 增加 squash 预览（只读）

### Fixed

- **部署副本曾长期偏旧**：profile 里的 `dist/host.js` 是 125,604 字符的旧包（连 11-30 的回收站都没有），
  而仓库产物是 228,506 字符 —— 说明中途有过"没重建就 deploy"或 profile 被 npm 安装覆盖。
  本次发版严格按「重建 → 部署 → verify-all 校验 → 重启」顺序执行。


## [0.5.0] - 2026-12-01

自 0.4.0 以来 **117 个提交**。主题是 **UI 话布重做成 v2（JSON 数据 + 项目→页面两级）**，
并把「话布文档」的删除/回收站补齐；两个功能在这一版彻底解耦成两套独立代码。

### Added — UI 话布 v2（全新数据与界面）

- **数据模型换成 JSON**：`<workspace>/ui-projects/<项目>/project.json` + `pages/<id>.json`，
  带 `.backup/`（保留 5 份）与 `.trash/`；不再用 markdown 存 UI
- **两级结构：项目 → 页面**（左栏项目选择器 + 页面列表 + 图层树）
- **右栏属性面板**：未选中元素时是「页面属性」（名称 / 宽高（留空=继承项目）/ 平台 / 纸面 / 备注）
- **项目操作**：重命名、删除（进回收站）、新建；**页面操作**：复制（紧插原页后）、改名、删除
- **顶栏收成一排**：项目选择器进表头，导出/撤销/重做图标化，保存状态变成小圆点，缩放收进下拉
- **预览模式**：点「▶ 预览」即可试交互，Esc 退出，页面数据零改动
- **交互动作**：`go:` 跳页、`back:` 返回、`toggle:` / `show:` / `hide:` 显隐（目标可写元素 id 或路径）
- **交互面板**：一开就列出全项目的动作，点行可定位/执行
- 导出 JSON / 导出 HTML 保留

### Added — 话布文档

- **删除文档**：行内 ✕ → 就地确认条（「回收《X》？文件会移到 canvas-docs/.trash/」）
- **回收站**：删除的文件进 `canvas-docs/.trash/<批次>/`（带 manifest），可**恢复**（回到原会话组）、
  **永久删除**、**清空**；外部导入的文件只注销登记、**绝不删原文件**
- **任意 md 自动收编**：在查看器里打开任何目录的 `.md` → 自动登记进话布文档（落在「未归属」）
- **未登记 md 自动补登记**：启动时扫 `canvas-docs/`，把没登记过的 md 补进清单

### Changed — 架构

- **UI 话布 与 话布文档 彻底解耦**：两套宿主功能目录 + 两套客户端零件 + 各自的端点/数据目录；
  新增解耦守卫 59 条（跨侧符号、写盘目录、端点命名空间、模块清单、共享壳挂钩白名单）
- **删除 v1（markdown 那套 UI 话布）**：`ui-view.js`、`ui-page.html`、v1 路由与 21 份 v1 专属测试
- 内核只保留「路径 + HTTP」两条缝；UI 侧不再绑定 `docsDir`

### Added — 协作与发版（仓库内工具）

- `AGENTS.md`：多会话协作约定（分工、发版纪律、技术红线）
- `.release/`：发版协议、交接单模板与范例、发版记录
- `tools/release.cjs`：一条命令发版（预检 → 全量测试 → 构建 → 部署 → 校验 → 打 tag → 记录 → 归档交接单）
- `tools/release-request.cjs`：开发会话一条命令写交接单
- `tools/audit-decouple.cjs`：解耦审计（10 个维度）

### Fixed

- 部署清单漏 `lib/ui/ui-view2.js` 导致面板 500
- 项目名/页名校验、页面复制顺序、回收站同名恢复冲突等一批缺陷
- 话布文档清单「只有几个会话的文档」：补回丢失的 4 条登记 + 自动补登记未登记的 md

### 升级提示

- 数据目录已变更：UI 话布数据在 `ui-projects/`（不再是 canvas-docs 里的 md）
- 旧的 UI markdown 文档仍留在 `canvas-docs/`，但不再被 UI 话布读取（v1 已下线）

## [0.4.0] - 2026-11-01

这是自 0.3.1 以来**积累 143 个提交**的一次大版本。主题是**把查看器重构成可维护的结构**，
同时补上大量编辑体验与缺陷修复。

### Added — 文档目录

- **文档目录**（左目录 + 右正文）
- 目录样式照豆包大纲；宽≥高时**常驻停靠**，否则**左侧浮层**
- 目录收起时，**鼠标移到左侧留白就悬浮弹出**，移出即收起
- **手机竖屏默认收起**（窄屏不占地方），并补上触屏的点击关闭（触屏没有 `mouseleave`）

### Added — 查找 / 替换

- **Ctrl+F 查找 / 替换**，用浏览器原生 API 做**真高亮**（一个字符都不改 DOM 结构）
- 查找加了按钮（此前 Ctrl+F 弹的是浏览器搜索），计数与可见位置对齐

### Added — 表格

- **表格工具条**（加行 / 加列 / 删行 / 删列 / 删表格）
- **列宽可拖**（存进文件，用 markdown 注释标记）、**行高可拖**（双击恢复自动）
- **单元格对齐**（左 / 中 / 右）—— 用 markdown 自带的对齐语法
- 插入表格改成**网格选择器** + Tab 在单元格间跳

### Added — 右侧栏「话布」清单

- 话布标签页改成**两级**：功能选页（照抄官方「开始」页的卡片视觉）+ 文档清单
- 清单**按会话分组**：当前会话置顶展开，其余收起；分组显示**真实会话名**
- **拖动自由改分组**
- 清单改成**预取 + 20 秒缓存**（换会话不再等那 10 秒）

### Changed — 查看器重构（本版的主要工程量）

把两个巨型函数拆成了可测的结构：

| 目标 | 之前 | 之后 |
|---|---|---|
| `BodyInner` | **713 行** | **435 行**（拆出 7 个自定义 hook） |
| `apply()` | **967 行** | **284 行** |

- 抽出**可测的纯逻辑共享层** `lib/ccv-logic.js`
- 主机端 HTTP 辅助去重 + 新增「结构纪律」守卫
- 新增 **3 条守卫**：结构纪律 / 体积纪律 / hook 抽取进度（`BodyInner` 内 hook 调用**只许降不许增**）

### Changed — 编辑体验

- **撤销 / 重做**：服务端优先 + 原生兜底；撤销前不再落盘（落盘会清空服务端重做栈）
- **自动保存**：落盘从「停手 5 秒」放宽到 **20 秒**，且**人在编辑区不写**
- 保存频率 1.5 秒 → 5 秒 + 离开页面立刻存
- **输入法（拼音）组合期间一律不当编辑**，不打断
- 编辑区快捷键（Ctrl+B/I/K/、Ctrl+S、Tab 缩进）
- 划词栏（格式 / 链接 / 问 AI）从老画布面板全部搬完
- 高亮块改成【浮层色块】，并补上查看器里的样式

### Fixed — 事故级缺陷

这几条都是**会导致数据丢失或界面不可用**的：

| 症状 | 根因 |
|---|---|
| **话布把 DSH 卡死** | 光标偏移在每次 `selectionchange` 上做全文遍历 |
| **输入法期间无限自我重排 → 页面崩掉 → 拼音全丢** | 组合事件与重排互相触发 |
| **文档变空白** | 客户端把空内容写进了文档（现加三道闸 + 撤销判据改成 dirty） |
| **「保存失败：服务端无响应」** | 真相是**版本冲突**被兜底话盖住了 |
| **永久版本冲突死锁** | 别处改过之后版本号没跟着刷新 |
| **会话重启丢内容** | `restore` 曾拿旧文件覆盖新内存 |
| **高亮块看起来像普通段落** | 查看器里没有对应样式 |

### Fixed — 编辑区地基（闪 / 丢焦点 / 丢输入）

这一类问题反复出现，最后是**换地基**解决的：

- 渲染源从 props 改成**缓冲**（成熟软件的模型）
- **编辑区元素活在 React 之外**（`P2a`）：React 只留零尺寸占位符
- 自己的保存回声不再被当成「外部改动」
- 输入法 / 焦点 / 撤销栈的竞态逐条修掉

### Fixed — 其它

- 分组乱掉（同一篇文档挂在多个组 / 去重依赖文件时间戳 / 同名组）
- `/会话列表` 一次列 92 个、一堆「无标题」→ 过滤空壳 + 创建时间倒序
- 表格行高不一致、「删了表格又给我恢复」、拖行高列宽卡顿
- 左内距在目录开合后消失（改成固定值）
- 独立标签页里「这份文件不是话布，存不了」

### Tests

`npm test` → **14 份测试 / 769 个断言 / 0 失败**（约 19 秒）

新增：

- **查看器冒烟测试**（能真的渲染正文，不是只检查文本）—— 拆 `BodyInner` 之前必须先有这个门禁
- 客户端冒烟测试（扩展到二级页）
- 纯逻辑层单测（`ccv-logic` / `doc-model` / `selref` / `splice` / `undo` 等）

> 冒烟测试上线当天就抓到一个真 bug（`prev` 未定义），
> 以及一次把标签页搞坏的改动 —— 都是以前只能靠手工发现的。
