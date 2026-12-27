# UI 话布 · 条件样式 + 控件字段对齐（v7，2026-12-08 定）

> 触发：主人第三份需求单。核心痛点：`when` 只管显隐，不管样式 → "选中项高亮"做不出来，
> 只能复制整组控件，机器人页一个分段控件要 25 个节点。本契约解决"样式跟状态走"。

## 一、条件样式（P0）

**任何允许的样式字段都可以二选一**：静态值 或 **状态映射对象**。
首批支持五个字段：`bg`、`fg`、`color`、`shadow`、`opacity`。

```json
"bg":  "#ffffff",                                          // 静态（现状）
"bg":  { "conn==lan": "#ffffff", "default": "#00000000" }  // 条件映射（新增）
"fg":  { "conn==lan": "#111827", "default": "#6b7280" }
```

规则：
- 对象的键只有两种合法形式：`"<组>==<值>"` 或 `"default"`；其它键 → 400（点名）
- 值类型与对应字段一致（bg/fg/color/shadow 是字符串，opacity 是数字）
- 取值的优先级：当前组状态命中 `<组>==<值>` → 用它；否则用 `"default"`；再否则用**第一个键的值**
- **静态渲染（编辑态 / 导出 / 预览的首帧）用 default（无 default 用第一个键）**，与"选中的是第一个值"一致
- 预览态：`select:` 改变组状态后，**重新计算这些字段并立即套到 DOM 上**（只改行内样式，不改 spec）
- 退出预览：恢复静态渲染

## 二、控件字段对齐（P1）

1. `button` 补齐：`fontSize`、`fontWeight`、`letterSpacing`、`lineHeight`、`writingMode`、`color`
   - `color` 与现有 `fg` 等价（同时存在时 `color` 优先）；`fg` 保留为别名
2. `borderRadius` 作为 `radius` 的**全局别名**（任何支持 radius 的类型；同时存在时 `radius` 优先）
3. `active` 补 `lift`（与 hover 对齐）：`"active": { "bg": "#1f3a4d", "color":"#fff", "lift": 0 }`

## 三、复制节点（P1）

`ui_nodes_add` 增加参数 `from`：`{ project, page, parent?, from: "<节点 id 或路径>" }`
- 把源节点（含整棵子树）**深拷贝**后插入 parent（缺省 root）
- 新节点 id 全部重新生成（整棵树），name 追加「 副本」（超过 40 字截断）
- 源不存在 → `E_NOT_FOUND`；同时给 `nodes` 和 `from` → `E_BAD_ARGS`（二选一）

## 四、文档

在 `docs/UI-V2-FIELDS-V7.md`（即本文件后续追加）或 `docs/UI-V2-DATA.md` 里给一张
**「控件类型 × 支持字段」总表**，并标注 `radius / borderRadius` 这类易错别名。

## 五、验收

```
① 条件样式：3 个按钮 + 3 个卡片
   按钮 bg = { "conn==lan":"#fff", "conn==public":"#fff", "default":"#00000000" } 之类
   预览：初始「局域网」白底；点「公网」→ 白底移到公网按钮，其它透明
   节点总数 = 6（不是 9/25）
② 静态渲染：编辑态/导出用 default（或第一个键）
③ button 能改 fontSize/writingMode；borderRadius 与 radius 等价
④ ui_nodes_add {from:"c1"} → 多一个同构子树，id 全新
⑤ 老 spec（无对象值/无新字段）输出逐字节不变（sha1 守卫）
```

## 六、控件 × 支持字段总表（易错点已标注）

| 控件 | 结构 / 尺寸 | 样式 | 文字 | 交互 / 状态 |
|---|---|---|---|---|
| `col` / `row` | `gap pad align justify wrap flex overflow` | `bg bgGradient radius shadow borderWidth borderColor opacity backdropBlur` | — | `hidden x y w h group value when name` |
| `card` | 同上 | 同上 | — | 同上 |
| `frame`（画板） | `w h pad gap overflow`（w/h **必填**） | `radius bg bgGradient shadow borderWidth borderColor opacity backdropBlur` | — | `name x y hidden group value when` |
| `list` | `items template times gap overflow` | — | — | `hidden x y w h name` |
| `text` | `align` | — | `text role size weight color letterSpacing lineHeight writingMode rotate`（`fontSize`/`fontWeight` 是 `size`/`weight` 的别名，别名优先） | `hidden x y w h group value when on name` |
| `button` | `full disabled` | `bg bgGradient radius shadow borderWidth borderColor opacity backdropBlur` | `text variant fontSize fontWeight letterSpacing lineHeight writingMode`；文字色用 `fg`，**`color` 是它的别名且优先** | 同上 + `on:{click}` |
| `input` | `secure multiline` | — | `label hint value`（**`value` 是输入内容，不参与组值**） | 同上 |
| `badge` | `size` | `bg bgGradient color radius shadow` | `text` | 同上 |
| `image` | `ratio` | `radius fit` | `alt` | 同上 |
| `icon` | `size` | `color` | `name`（**图标名，不是图层名**） | 同上 |
| `divider` | `inset` | `color thickness` | — | 同上 |
| `switch` | — | — | `label`；`on` 是**开关状态（布尔）** | 同上 |

**易错点**
```
· 圆角统一叫 radius；borderRadius 是别名（radius 优先），frame 里写 borderRadius 不再报错
· 按钮文字色：fg（老）与 color（新）都行，同时写以 color 为准
· input 的 value 是输入内容；组值请用 group/value，value 语义在 input 上不参与互斥
· icon 的 name 是图标枚举（user/mail/star…），图层的显示名用节点通用字段 name（二者在 icon 上不共存：
  写了图标名就是图标，图层显示仍走 name —— 若同名的图标与图层名都要，用 name 只为图层显示、图标名放别的字段）
· frame 的 w/h 必填；其它控件 w/h 可选（8–4000）
```

## 七、写条件样式时的常见坑（2026-12-08 实测）

```json
// ✗ 三个按钮共用同一张表 → 选任意值三个都变白（因为表里没有"我是谁"）
{ "bg": { "conn==lan": "#fff", "default": "transparent" } }

// ✓ 每个按钮只把自己的值映成白底；组状态由带 when 的内容卡建立
btnLan.bg    = { "conn==lan":    "#fff", "default": "transparent" }
btnPublic.bg = { "conn==public": "#fff", "default": "transparent" }
btnP2p.bg    = { "conn==p2p":    "#fff", "default": "transparent" }
// 按钮不要带 group/value（v5 规则会把未选中的组员隐藏）→ 组状态由 3 张 when 卡片建立
```
