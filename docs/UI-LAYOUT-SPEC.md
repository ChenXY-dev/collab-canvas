# UI 话布 · 布局层重写规格（评审基准）

> 背景：布局/入口这几轮反复出问题（列宽算成 0、CSS 未闭合、元素顺序错、入口挪位置）。
> 结论：**不再小修小补**，把 `lib/ui/ui-view.js` 的"布局层"（表头 / 两栏 / 入口 / 抽屉显隐）整体重写。
> 渲染层（renderScreen / 属性字段 / 注释 / 保存）**不动**，只调用现有函数。

## 0. 铁律（违反即打回）

1. **入口必须与列宽无关**：入口只能是**表头里的按钮**（在 flex 行内、`flex:0 0 auto`）。
   不允许把入口做成"靠某列宽度的竖条"——列宽算错就会消失，这已经发生过两次。
2. **属性栏位置不许变**：宽栏是右侧第 3 列；窄栏是底部一条。禁止把它改成浮动框/弹窗/右下角。
3. **不许出现未闭合的 CSS**：`ensureCss` 里 `{` 与 `}` 必须相等；`@media` 必须成套闭合。
4. **不许依赖"元素顺序"**：任何 `var x = ...` 必须在第一次使用之前；禁止先 append 后定义。
5. 所有新增/修改行使用 CRLF。

## 1. 三种状态必须能用（每条都要有断言）

| 状态 | 期望 |
|---|---|
| 窄栏（<1000px）无选中 | 表头有「图层」「属性」按钮；画布占满；点按钮分别打开左抽屉 / 底部属性栏 |
| 窄栏有选中 | 属性栏**自动**出现在底部（原有行为）；仍可用按钮关掉/打开 |
| 宽栏（≥1000px） | 三栏：图层列 / 画布 / 属性列；两栏栏头各有「收起」；收起后该列变 14px 竖条并可点开 |

## 2. 结构（照抄，不要再发明）

```
root[data-ccv-uiv]
├─ .uiv-hd            ← 标题 + 「图层」「属性」按钮 + 文档名 + 缩放条 + 版本戳
├─ .uiv-chips         ← 文档胶囊
├─ .uiv-layers        ← 图层栏（宽栏=第1列；窄栏=absolute 左抽屉，data-on 控制显示）
├─ .uiv-strip.l       ← 仅宽栏且左栏收起时显示（14px，整高）
├─ .uiv-stage         ← 画布
├─ .uiv-strip.r       ← 仅宽栏且右栏收起时显示
├─ .uiv-compose       ← 属性栏（宽栏=第3列；窄栏=底部一条，data-on 控制显示）
└─ .uiv-todo          ← 底部"待改"汇总
```

显隐一律用 `data-on="0|1"`（JS 控制），CSS 只写 `[data-on="1"]{display:block}` / `[data-on="0"]{display:none}`，
**不要**再用 `max-height:0`、`--uiv-*` 变量去控制可见性（宽度变量只允许用于宽栏列宽）。

## 3. 断点

- 唯一断点：`1000px`。JS `isWide()` 与 CSS `@media (min-width:1000px)` 必须严格一致。
- 跨断点：清空手动折叠状态，回到默认（宽栏都展开；窄栏左栏收起、右栏不占位）。

## 4. 验收（必须贴真实输出）

1. `node --check lib/ui/ui-view.js`
2. `node tools/dump-tree.cjs` —— 打印窄栏/宽栏 DOM 树 + 模拟点击「图层」「属性」的结果
   - 窄栏：`uiv-hbtn` 两个按钮存在；点「图层」后 `.uiv-layers` 的 `data-on` 变 1；点「属性」后 `.uiv-compose` 变 1
   - 宽栏：`.uiv-strip.l` / `.uiv-strip.r` 收起时存在、展开时不在 DOM 里（或 display:none 可断言）
3. `node tools/test-ui-selfuse.cjs`（22 条，必须全绿）
4. `node tools/test-all.cjs`（当前 30 份 / 1,371 断言，必须全绿且不减少）
5. CSS 花括号配平（`ensureCss` 内 `{` 数 == `}` 数）——写进自用冒烟

## 5. 不许动的东西

- `renderScreen`/`renderProps`/`htmlToMd`/`mdToHtml`/注释相关函数、保存与 Ctrl+S、drag/resize 数学
- `lib/ui/ui-canvas.js`（另一个人负责）
- 测试文件（除新增一个 `tools/test-ui-layout.cjs` 作为本次布局层的专项回归）
