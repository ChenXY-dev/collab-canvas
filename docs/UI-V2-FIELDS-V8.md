# UI 话布 · v8：下划线 / 页级初始状态 / 字段别名对齐（2026-12-09 定）

> 触发：主人第四份需求单（0.13.0 实测）。
> 说明：**初始状态推导在 0.10.1 起就有**（预览开始按文档顺序取每组第一个 value），
> 0.13.0 复测仍正确。但主人要的是**显式声明**（更可控、不依赖顺序），本契约补 `page.state`。
> 编辑器体验（选中置顶 / 线框 W / 图层树悬停高亮）**0.13.0 已上线**，无需再做。

## 一、文字下划线（P1）

| 字段 | 类型 | 说明 |
|---|---|---|
| `underline` | boolean | `true` → `text-decoration:underline`（最简写法） |
| `textDecoration` | string | 与 CSS 同名；`underline` 是它的别名（二者同时存在以 `textDecoration` 为准） |
| `underlineColor` | string | → `text-decoration-color` |
| `underlineThickness` | number | px → `text-decoration-thickness` |

- 只对 `text`（以及 button 的文字？不：button 不做）生效；其它类型写了 → 400
- 老 spec 不写 → 输出逐字节不变

## 二、页级初始状态（P0）

页面对象新增：
```json
{ "state": { "conn": "lan", "relay": "ts", "bot": "qq" } }
```
- 值只能是字符串；键是组名；最多 50 个，键/值 ≤40 字
- **预览开始时**：先用 `page.state` 作为组状态；某组没有声明 → 回退到「文档顺序第一个 value」（现有行为）
- 退出预览丢弃；不改 spec、不写盘
- 面板：页面属性里加一格「初始状态（JSON）」，编辑后整页 onReplace 提交

## 三、字段命名对齐（P2）

| 现状不一致 | 处理 |
|---|---|
| badge 只有 `size`，text/button 用 `fontSize` | badge 也接受 `fontSize`（`fontSize` 优先，`size` 保留为别名） |
| divider 用 `thickness`，frame 用 `borderWidth` | divider 也接受 `borderWidth`（作为 `thickness` 的别名，`thickness` 优先） |
| frame 只认 `radius`，button 两都认 | `borderRadius` 统一为全类型别名（v7 已做，继续） |
| button 用 `fg`，text 用 `color` | 都接受（v7 已做：`color` 优先、`fg` 别名） |

并在 `docs/UI-V2-FIELDS-V7.md` 的「控件 × 字段总表」里补一列「别名」。

## 四、验收

```
① text { underline:true, underlineColor:"#cfd4da", underlineThickness:1 }
   → HTML/CSS 含 text-decoration:underline; text-decoration-color; text-decoration-thickness
② page.state { "conn":"public" } → 预览首帧显示「公网」那张卡（不再是 lan）
③ 页没有 state 时行为不变（仍取第一个 value）
④ badge { fontSize:15 } 与 size 等价；divider { borderWidth:2 } 与 thickness 等价
⑤ 老 spec 输出逐字节不变
```
