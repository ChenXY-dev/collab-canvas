# UI 话布 · 字段扩展 v4：绝对定位 + 溢出 + 视觉别名（2026-12-05 定）

> 触发：主人用「册子样式」实战演练，发现 book-tab（书签）**伸不出父容器**就画不出来。
> 本契约解决 P0（绝对定位子节点 + overflow visible）、P1 的书写方式（数字阴影 / 语义色）、P2（固定宽高）。
> 契约 v3（docs/UI-V2-FIELDS-V3.md）里的字段继续有效，v4 只做**新增**。

## 一、P0：任何节点都可用扁平绝对定位

| 字段 | 类型 | 说明 |
|---|---|---|
| `x` | number | 相对**父容器左上角**的 left（px）。与 `y` 任一存在即视为绝对定位 |
| `y` | number | 同上，top（px） |
| `w` | number | 固定宽度（px）。缺省 = 内容/流式决定 |
| `h` | number | 固定高度（px） |

规则：
- 节点有 `x` 或 `y` → 渲染为 `position:absolute; left:x; top:y`，**脱离流式布局**（兄弟节点不受影响）
- 父容器（col / row / card / frame / list 的 template）**必须是 `position:relative`**，否则 x/y 会相对页面
- 同时有 `x/y` 与老的 `pin` → **x/y 优先**（pin 保留给老数据，不许删）
- frame 仍然必须有 `w`/`h`；其它类型 w/h 可选
- 越界值：x/y 允许负数（往左/上伸出）；w/h 必须 8–4000

## 二、P0：overflow

| 字段 | 取值 | 默认 |
|---|---|---|
| `overflow` | `visible` / `hidden` | 容器：`visible`；**frame：`hidden`**（画板要裁） |

- `visible` 用于「书签伸出纸外」这类设计
- 可写在 col / row / card / frame / list 上

## 三、P1：阴影数字别名 + 语义色

- `shadow` 允许写数字：`0`→none，`1`→sm，`2`→md，`3`→lg（字符串 none/sm/md/lg 仍有效）
- 语义色（text 的 color、badge 的 color、button 的 fg）除 `#hex`/渐变外，接受：
  `ink`（主文字）`secondary` `muted` `brand` `danger` `success` `warning`
  → 渲染器映射到主题 token（不认识的字符串仍原样当 CSS 颜色，保持兼容）

## 四、P3：image fit

| 字段 | 取值 |
|---|---|
| `fit` | `cover` / `contain` / `fill`（默认 cover） |

## 五、验收 spec（主人给的，必须能画出来）

```json
{
  "type": "frame", "w": 440, "h": 620, "radius": 18, "bg": "#bde3f5",
  "overflow": "visible",
  "children": [
    { "type": "card", "x": 16, "y": 16, "w": 380, "radius": 14, "shadow": 1,
      "children": [ { "type": "text", "text": "192.168.31.111:5566", "role": "h2" } ] },
    { "type": "button", "x": 432, "y": 86, "w": 20, "h": 52, "radius": 8,
      "bg": "#f6df8b", "text": "直连" }
  ]
}
```

要点：button 的 x=432、w=20 → 右半伸到 frame（w=440）之外，必须**可见**（不被裁掉）。

## 六、兼容

- 老 spec（无 x/y/overflow/w/h）→ 渲染结果逐字节不变（沿用 v3 的 sha1 守卫）
- `pin` 语义不变；view 拖拽老节点仍写 pin
- 白名单集中改 `40-store.js`；渲染器 `lib/ui/ui-canvas.js` 只认白名单
