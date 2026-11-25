# UI 话布 v2 · 数据格式（唯一真源）

> 2026-11-25 定稿。宿主、迁移脚本、视图、测试都必须按这个来。

## 目录

```
<workspace>/ui-projects/
  <项目名>/                       项目名 = 目录名（校验规则沿用项目名规则）
    project.json
    pages/
      <pageId>.json               一页一个文件
    .backup/<pageId>.<时间戳>.json 每次写盘前的旧版本（保留最近 5 份）
```

## project.json

```json
{
  "version": 2,
  "id": "pj-remoteplugin",
  "name": "远程插件",
  "size": [400, 900],
  "platform": "ios",
  "createdAt": "2026-11-25T20:00:00+08:00",
  "updatedAt": "2026-11-25T20:30:00+08:00",
  "order": ["p-8f3a2", "p-1c9d7"]
}
```

- `size`：[宽, 高]，正整数，8–4000；项目内页面的默认尺寸
- `platform`：`web` | `ios` | `android`
- `order`：页面顺序；不在 order 里的页面排在最后（按 id 字典序）

## pages/<id>.json

```json
{
  "version": 2,
  "id": "p-8f3a2",
  "name": "设置页",
  "size": null,
  "platform": null,
  "paper": "light",
  "notes": ["开关默认开着，和线上一致"],
  "root": {
    "type": "col",
    "id": "root",
    "pad": 20,
    "gap": 12,
    "children": [
      { "type": "text", "id": "t1", "text": "设置", "size": 22, "weight": 700 },
      { "type": "button", "id": "save", "text": "保存设置", "variant": "primary", "full": true }
    ]
  },
  "createdAt": "…",
  "updatedAt": "…"
}
```

- `id`：`p-` + 8 位 base36
- `size`：`null` = 继承项目尺寸；`[w,h]` = 本页覆盖
- `platform`：`null` = 继承项目；否则覆盖
- `paper`：`light` | `dark`（画布纸面底色，不影响控件配色）
- `notes`：字符串数组（待改/说明），顺序即显示顺序
- `root`：节点树，**schema 与 v1 的 ui 块完全一致**（type/id/children + 契约 §3 的字段）

## 节点字段（与 lib/ui/ui-canvas.js 的 FIELDS_BY_TYPE 同源）

```
通用      id, hidden, pin, on
容器 col  gap pad align justify wrap bg radius flex
容器 row  同 col
容器 card 同 col
text      text role size weight color align
button    text variant full disabled on
input     label hint value secure multiline
image     src ratio alt
icon      name size color
divider   inset
switch    label on
badge     text size
avatar    src alt text size
list      items template times gap
```

不在这张表里的字段：写盘时**拒绝**（400 + 指明字段名与控件类型），不再静默忽略。

## 校验（写盘前必过，任一失败即拒，不落半截数据）

```
1. 文件级：version === 2；id/name 合法；size 为 null 或 [int,int]∈[8,4000]
2. 节点级：type ∈ 上表；每个节点有唯一 id（缺则按路径自动生成）；children 只能是数组
3. 字段级：每个字段按控件白名单 + 值类型校验（number/string/boolean/items 数组）
4. 规模：节点数 ≤ 2000，深度 ≤ 20
5. 错误返回：{ ok:false, error:"…", path:"root.children[2].gap" }
```

## 接口（宿主，前缀 /api/canvas/ui/v2）

> 为什么带 `/v2`：v1（md 版）的 `/api/canvas/ui/projects`、`/project` 还在跑，
> 同一 exact 路由重复注册会抛异常 —— v2 单独挂一棵树，新老并存；v1 下线后再决定是否合并。

```
GET  /api/canvas/ui/v2/ping           → { ok:true, version:2 }（客户端探活用）
GET  /api/canvas/ui/v2/projects       → [{ name, size, platform, pages, updatedAt }]
POST /api/canvas/ui/v2/project        → { name, size?, platform? } 建目录 + project.json（不建页面）
POST /api/canvas/ui/v2/pages          → { project } 页面清单（按 order）
POST /api/canvas/ui/v2/page/get       → { project, id } 整页 JSON
POST /api/canvas/ui/v2/page/create    → { project, name?, size? } → 新页（含一个空白 root）
POST /api/canvas/ui/v2/page/patch     → { project, id, ops:[{path,value}], baseRev? } 局部改
POST /api/canvas/ui/v2/page/replace   → { project, id, spec, baseRev? } 整页替换
POST /api/canvas/ui/v2/page/rename    → { project, id, name }
POST /api/canvas/ui/v2/page/delete    → { project, id }
POST /api/canvas/ui/v2/page/reorder   → { project, order:[id…] }
GET  /api/canvas/ui/v2/export?project=<名>&format=json|html[&id=<页>] → 下载体
```

写接口统一：原子写（tmp + rename）、写前把旧文件复制到 `.backup/`（保留 5 份）、成功后返回 `{ ok:true, rev, updatedAt }`。
`rev` = 文件内容的短哈希（沿用 v1 的 uiSaveRev 算法）；`baseRev` 不匹配 → 409（冲突保护）。

## 导出

```
JSON：{ version:2, project:{…}, pages:[{…}, …] }  → ui-<项目名>.json
HTML：把项目所有页面按 order 渲染成一页（每屏一个 section），带简单切换导航 → ui-<项目名>.html
md：不导出
```

## 迁移（一次性）

```
来源：canvas-docs/**/*.md 里所有 ```ui 块
映射：块 JSON（screen/size/platform/theme/notes/root）→ 页面
      name = 块的 screen（重复则 screen-2 / screen-3）
      size = 块 size（缺省用项目尺寸）、platform = 块 platform
      notes = md 里最近的「## 待改」段落里的 "- [ ]" 行（可选，尽力而为）
落盘：ui-projects/<md 文件名或 --project 指定>/pages/*.json
md 处理：先整文件备份到 canvas-docs/.ui-blocks-backup/<ts>/，再从原文件里删掉 ```ui 块（其余保留）
```

干跑（不写盘）输出：文件数、块数、可解析数、坏块清单、将生成的页面清单。
