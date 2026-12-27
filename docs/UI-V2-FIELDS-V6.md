# UI 话布 · 字段扩展 v6：视觉细化 + 写入安全（2026-12-05 定）

> 触发：主人第二份实战需求单。其中「初始状态」「页面列表刷新」已在 0.10.1 修好（v5 + watch），
> 本契约只覆盖**还没做**的：视觉细化（P1）、写盘安全与节点命名（P3）。

## 一、视觉字段（P1）

| 字段 | 类型 | 说明 |
|---|---|---|
| `bgGradient` | object `{ from, to, angle? }` | 背景渐变；与 `bg` 同时存在时**渐变优先**；angle 默认 160，从**上到下**方向 |
| `shadow` | 已有 enum/number，**新增**：任意 CSS 字符串（含 `0 10px 30px rgba(...)`）与预设 `soft`/`medium`/`strong` | soft→`0 6px 18px rgba(16,24,40,.10)`，medium→`0 10px 30px rgba(40,80,110,.18)`，strong→`0 18px 44px rgba(16,24,40,.24)` |
| `opacity` | number 0–1 | 元素整体透明度 |
| `backdropBlur` | number px | `backdrop-filter: blur(Npx)`（配半透明 bg 做毛玻璃） |
| `fontSize` / `fontWeight` | number | text 的**别名**（与 `size`/`weight` 等价；同时存在时以 fontSize/fontWeight 为准） |
| `writingMode` | 新增取值 `vertical-rl` | 与现有 `vertical` 等价（都输出 `writing-mode:vertical-rl`） |
| `hover` | object `{ bg?, color?, lift? }` | 悬停态：bg 换背景、color 换文字色、lift 上浮 px（`transform:translateY(-Npx)`） |
| `active` | object `{ bg?, color? }` | 按下态 |

实现约束：
- 渲染器对 hover/active 输出 `data-ui-hover` / `data-ui-active` 标记 + 内联 CSS 变量（`--ui-hv-bg` 等），
  并在**每次渲染的 HTML 末尾**附一段共享 `<style>`（同一份，不按节点重复）：
  `[data-ui-hover]:hover{background:var(--ui-hv-bg,unset);color:var(--ui-hv-fg,unset);transform:var(--ui-hv-tf,none)}`
- 老 spec（无这些字段）输出逐字节不变（sha1 守卫继续）

## 二、节点命名（P3）

| 字段 | 类型 | 说明 |
|---|---|---|
| `name` | string（≤40 字） | 图层树显示用（frame 的 name 已存在，含义不变）；任何节点都能写 |

- 图层树：有 name 显示 `名字`，否则维持现有类型标签
- 白名单：name 进 UNIVERSAL（任何类型）

## 三、写盘安全（P3）

`ui_page_write` 增加保护：如果新 spec 的节点总数比磁盘旧页**少**，且没有 `force: true`：
```
返回 ok:false, error.code = 'E_SHRINK',
error.message 说明「本次写入会少 N 个节点（旧 X → 新 Y）；确认要覆盖请传 force:true」
data: { oldCount, newCount }
```
- `force: true` 时正常写入
- 新增/持平 → 不受影响（不打扰正常流程）
- 该保护只在 `ui_page_write`（整页替换）；`ui_nodes_add` / `ui_node_update` 不受影响

## 四、验收

```
① 视觉：一个卡片 { bgGradient:{from:"#c9e8f7",to:"#a8d5ef",angle:160}, shadow:"0 10px 30px rgba(40,80,110,.18)", opacity:.9, backdropBlur:6, hover:{bg:"#ffffff",lift:2} }
   → 渲染 HTML 含 linear-gradient(160deg,…)、box-shadow 原样、opacity:.9、backdrop-filter:blur(6px)，
     hover 变量与共享样式表都在
② 文字 { fontSize:17, fontWeight:700, writingMode:"vertical-rl", color:"#1d2b36" }
   → font-size:17px / font-weight:700 / writing-mode:vertical-rl / color:#1d2b36
③ name：节点带 name → 图层树标签显示该名字（视图测试）
④ 写盘安全：旧页 5 个节点写 3 个 → E_SHRINK 且文件未变；force:true → 成功
⑤ 老 spec sha1 不变
```
