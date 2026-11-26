# UI 话布 v2 · md 里 ui 块的迁移清单

> 生成物，**不要手改**。由 `node tools/migrate-ui-blocks.cjs` 自动生成于 2026-11-26T22:36:28+08:00。
> 规范见 [UI-V2-DATA.md](UI-V2-DATA.md)「迁移」一节；本文件只描述**这一次扫出来的东西**。
> 本文说的「ui 块」= md 里以「三个反引号 + ui」单独开行、以单独一行三个反引号收尾的代码块。
> （报告里刻意不写三个反引号，免得把自身的表格/标题搞乱。）
> 模式：**--write（已真迁）**
> 工作区：`H:/WPSCloud/OneDrive - 星河游/文档/DSH project/DSH Collab Doc`

## 一、汇总

| 项 | 值 |
| --- | --- |
| 扫描 md 份数（canvas-docs/**/*.md） | 1 |
| 含 ui 块的 md | 1 |
| ui 块总数 | 3 |
| 可解析（能迁） | 2 |
| 坏块（JSON 语法错 / 缺 screen / 缺 root） | 1 |
| 未闭合围栏 | 0 |
| 因未闭合而整篇跳过的 md | 0 |
| 节点树有历史字段/结构问题的块（照迁，但 v2 里改不动） | 2 |
| 上述问题总处数 | 4 |
| 将生成 / 已生成项目 | 1 |
| 将生成 / 已生成页面 | 2 |
| 将从 md 删掉的块 | 2 |

## 二、逐块清单

| 文件 | 块 | 行 | screen | 尺寸 | 平台 | 可解析 | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| UI-话布方案.md | #0 | 31-40 | 登录页 | [390,844] | （继承） | ✓ | ⚠ 节点告警 2 处；缺少 platform（契约 §2 必填；预览按 web 处理） |
| UI-话布方案.md | #1 | 205-209 | — | － | － | ✗ | **坏块**：JSON 解析失败：Expected property name or '}' in JSON at position 83 (line 2 column 16) |
| UI-话布方案.md | #2 | 372-379 | 登录页 | [360,800] | android | ✓ | ⚠ 节点告警 2 处 |

## 三、将生成的项目与页面

| 项目 | 项目尺寸 | 项目平台 | 页面数 | 页面（name@id） |
| --- | --- | --- | --- | --- |
| （临时）方案示例 | [390,844] | web | 2 | 登录页@p-v9kuwoz5, 登录页-2@p-1smjptfo |

- `project.json` 的 `size`/`platform` 取该项目的**第一块**；该块没写就是 `[400,900]` / `web`。
- 页面 `size`/`platform` 为 `null` = 继承项目；`paper` 由块 `theme` 推（`"dark"` → `dark`，其余 `light`）。
- 页面名去重（同项目内重名）：`UI-话布方案.md #2：登录页 → 登录页-2`

## 四、md 的处理

| 文件 | 原行数 | 删块后行数 | 删块 | 保留的坏块 | 换行符 |
| --- | --- | --- | --- | --- | --- |
| UI-话布方案.md | 504 | 484 | 2 | 1 | LF |

删除规则：块连同围栏行整段删掉；块前后多余空行压成**最多一个**空行；其余正文逐字保留。
坏块**不删**（没迁走的东西不能丢）：它们留在 md 里，等人工把它改成合法 JSON 再跑一次。

## 五、坏块清单

- `UI-话布方案.md` #1（第 205-209 行）：JSON 解析失败：Expected property name or '}' in JSON at position 83 (line 2 column 16)

## 六、节点树告警（照迁；不影响打开，影响"在 v2 里编辑"）

这些块会**照原样**迁移（v2 存储的读路径是宽松的，历史字段能打开、能显示），
但它们的字段不在 `FIELDS_BY_TYPE` 白名单里 / 结构有毛病 → 在 v2 里**改不动**，
要编辑得先在 UI 里改/删掉这些字段（或先改 md 再迁）。

### `UI-话布方案.md` #0（screen=登录页，2 处）

- `root.children[1].placeholder`：控件 input 不支持字段 "placeholder"（v2 严格写盘会拒）
- `root.children[2].password`：控件 input 不支持字段 "password"（v2 严格写盘会拒）

### `UI-话布方案.md` #2（screen=登录页，2 处）

- `root.children[3].variants`：控件 button 不支持字段 "variants"（v2 严格写盘会拒）
- `root.children[3].action`：控件 button 不支持字段 "action"（v2 严格写盘会拒）


## 七、--write 会怎么做（执行顺序）

```
1. 备份：把每一份**要改**的 md 整文件复制到
   canvas-docs/.ui-blocks-backup/<YYYYMMDD-HHMMSS>/<相对 canvas-docs 的路径>   ← 保留子目录结构
   （例：canvas-docs/sub/a.md → canvas-docs/.ui-blocks-backup/20261125-211500/sub/a.md）
2. 写项目：ui-projects/<项目名>/project.json + ui-projects/<项目名>/pages/<p-id>.json
3. 校验：每个项目的页面文件数 === 计划页数；每页 JSON 能解析、id/name 对得上；
   每份 md 的可解析块数 === 落到项目里的页数。任一不符 → 删掉本次新建的项目目录并退出（md 不动）
4. 改 md：删掉已迁走的 ui 块（围栏行一起），压接缝空行，其余原样写回（保留原换行符）
5. 打印：建了几个项目 / 几页 / 删了几个块 / 备份路径
```

回滚：`node tools/migrate-ui-blocks.cjs --undo "canvas-docs/.ui-blocks-backup/<时间戳>"`
（先把对应的 `ui-projects/<项目名>/` 删掉，否则下次迁移会因为项目目录已存在而拒绝执行）
