# UI 话布 · 字段扩展 v3（2026-12-05 定）

> 目的：让设计稿从「线框感」提升到「成品感」。本文件是 **渲染器 / 宿主白名单 / 视图属性面板** 三方共同的契约，
> 任何一方偏离都算 bug。零对应实测参照：`docs/review/S-01-palm-approx.png`（现状）vs 主人给的 掌鲸 截图（目标）。

## 一、通用（col / row / card / frame 都能用）

| 字段 | 类型 | 取值 | 说明 |
|---|---|---|---|
| `shadow` | string | `none` / `sm` / `md` / `lg` | 柔和投影；`md` ≈ `0 6px 18px rgba(16,24,40,.10)` |
| `bg` | string | 颜色 / 渐变 | 已有；允许 `linear-gradient(...)`（渲染器原样透传） |
| `radius` | number | px | 已有 |
| `borderWidth` | number | px | 新增；0 = 无边框 |
| `borderColor` | string | 颜色 | 新增；缺省用主题边框色 |

## 二、控件

| 类型 | 新字段 | 说明 |
|---|---|---|
| `button` | `bg` `fg` `radius` `shadow` `borderWidth` `borderColor` | `bg` 覆盖 variant 的主色（可渐变、可 `#0f2a3a` 这种墨蓝）；`fg` 覆盖文字色 |
| `badge` | `bg` `color` `radius` | 徽标着色（状态点可用 `●` 字符 + color） |
| `divider` | `color` `thickness` | 分割线颜色/粗细（默认 1px 主题色） |
| `image` | `radius` | 图片圆角 |
| `text` | `letterSpacing` `lineHeight` `writingMode` `rotate` | 见下 |
| `icon` | `color` `size`（已有）+ 图标集扩到 **59 个** | 见第四节 |

text 细节：

| 字段 | 类型 | 说明 |
|---|---|---|
| `letterSpacing` | number | px；负值可以 |
| `lineHeight` | number | 倍数（1.4）或 px（20）——数字 < 4 视为倍数 |
| `writingMode` | `'vertical'` | 竖排（`writing-mode:vertical-rl`），右侧「直连/中继/机器人」那种 |
| `rotate` | number | 角度（deg），`-90`/`90` 常用；与 pin 一起可做角标 |

## 三、新节点类型：`frame`（画板）

用于**一页里并排摆多块独立画板**（截图那种三块并排）。

```json
{ "type": "frame", "id": "f1", "name": "局域网",
  "w": 380, "h": 640, "radius": 26, "bg": "linear-gradient(180deg,#ddf2f7,#cbe6ef)",
  "shadow": "lg", "pad": 20, "gap": 12, "overflow": "hidden",
  "children": [ ... ] }
```

- 固定尺寸（`w`/`h` 必填，8–4000），超出部分裁剪（`overflow:hidden`）
- 可嵌套其它节点（含 frame 套 frame，深度受全局 20 层限制）
- 白名单字段：`name w h radius bg shadow pad gap overflow borderWidth borderColor`
- 统计节点数时 frame 算 1 个（与 card 一致）

## 四、图标集（59 个，名字固定）

```
已有 20：user mail lock search plus check close arrow-left arrow-right home list
        settings bell heart star more edit trash download image
新增 39：copy qrcode refresh power link link-off wifi wifi-off globe shield server
        cloud database terminal code calendar clock play pause stop microphone
        camera upload share filter sort grid layers eye eye-off info alert help
        chevron-left chevron-right chevron-up chevron-down menu dots-vertical
```
（未知名字 → 渲染成小方块占位，不崩）

## 五、兼容与校验

- 全部新增字段都是**可选**；老 spec 一个字节不改，渲染结果不变
- 白名单收在 `src/features/ui-canvas/40-store.js` 的 `UI_STORE_FIELDS_BY_TYPE` + `UI_STORE_FIELD_KIND`，
  新增枚举（shadow / writingMode / overflow）必须同步进 `UI_STORE_ENUMS`（若当前实现是分散校验，就加在对应分支）
- 渲染器 `lib/ui/ui-canvas.js` 只认白名单字段（历史约定），未知字段忽略
- 每个新字段都必须有测试：渲染器输出 HTML 含对应 CSS；store 校验对非法值报 400 级错误
