# 客户端拆分方案（src/client → 壳 + 两个功能）

> 目标：与宿主侧一致 —— 客户端也变成「壳 + 功能子目录」，删掉 UI 话布那段代码后，
> 壳与话布文档仍能正常编译、正常渲染（不白屏、不报 undefined）。
> 本文件是施工说明，执行者照做即可；每步都要跑 `node tools/test-all.cjs` 与 `node tools/verify-all.cjs`。

## 0. 现在的形状（别搞错）

`src/client/editor-panel.js`（约 2196 行 / 134KB）是一个 **DSH 客户端模块**，形状固定：

```js
window.__ModuleLoader__.load({
  id: "collab-canvas",
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" })
    … 全部代码 …
    exports.apply = apply
    exports.inject = inject
    return module.exports
  }
})
```

`tools/deploy.cjs` 把它**原样拷**成 `lib/client.js`（没有构建步骤）。
宿主只认 `def.id` 与 `def.factory(require) → { apply, inject }`（见 `tools/test-client-smoke.cjs`）。

## 1. 目标布局

```
src/client/
├── 00-core.js              壳·公共层：ccvLog、sessionKey、hashStr、ensureStyle、
│                           React 引入、__ccvKit 骨架、功能注册表（ccvRegisterFeature 等）
├── 10-kit.js               壳·通用 UI 件：CcvTabGlyph、CcvEntry、CcvRow 基样式、CcvErrorBoundary、ccvGuideColumn
├── 20-shell.js             壳·标签页：CcvFeatureTab（3 个 hook + 视图查表 + 首页卡片）、CcvCanvasTab、apply、inject
└── features/
    ├── doc-canvas.js       话布文档：htmlToMd/mdToHtml、草稿、编辑区、分组数据层、DocView、文档 CSS
    └── ui-canvas.js        UI 话布：CcvUiCanvasView、docRev、saveDoc/reload/overwrite、冲突提示条、首页卡片元数据
```

拼装顺序**必须**是：`00-core` → `10-kit` → `features/doc-canvas` → `features/ui-canvas` → `20-shell`。
（靠函数声明提升运行，`const` 靠顺序保证初始化；壳在最后，因为它引用功能注册表。）

## 2. 功能协议（壳与功能之间唯一的缝）

在 `00-core.js` 里：

```js
var CCV_FEATURE_VIEWS = {}     // id → React 组件
var CCV_FEATURE_CARDS = []     // { order, view, icon, title, desc }
var CCV_FEATURE_PREFETCH = []
function ccvRegisterFeature(def) {          // 函数声明 → 提升，谁先调用都行
  if (!def || !def.id) { try { ccvLog('功能注册被忽略') } catch (_) {} return }
  if (def.view) CCV_FEATURE_VIEWS[def.id] = def.view
  if (def.card) CCV_FEATURE_CARDS.push(def.card)
  if (typeof def.prefetch === 'function') CCV_FEATURE_PREFETCH.push(def.prefetch)
}
function ccvViewOf(id) { try { return CCV_FEATURE_VIEWS[id] || null } catch (_) { return null } }
function ccvCards() { return CCV_FEATURE_CARDS.slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0) }) }
function ccvPrefetchAll(sid) {
  CCV_FEATURE_PREFETCH.forEach(function (fn) { try { fn(sid) } catch (e) { try { ccvLog('预取失败：' + e.message) } catch (_) {} } })
}
```

每个功能文件末尾自注册：

```js
ccvRegisterFeature({ id: 'ui', view: CcvUiCanvasView, card: { order: 20, view: 'ui', icon: '🎨',
  title: 'UI 话布', desc: 'AI 生成界面 · 点选微调 · 导出 HTML' } })
```

## 3. 壳的标签页（hook 顺序是命门）

```js
function CcvFeatureTab(props) {
  var sessionId = (props && props.sessionId) || ''
  var st = React.useState({ view: 'home' })          // hook 1
  var view = (st[0] && st[0].view) || 'home'
  var setS = st[1]
  var go = function (v) { setS(function (p) { return Object.assign({}, p, { view: v }) }) }

  React.useEffect(function () {                      // hook 2（原来在数据层里，必须上移到这里）
    try { if (sessionId) window.__ccvSessionId = sessionId } catch (_) {}
  }, [sessionId])

  React.useEffect(function () { ccvPrefetchAll(sessionId) }, [sessionId])   // hook 3

  var V = ccvViewOf(view)                            // 与原实现同一位置（在 hook 之后）
  if (V) return h(V, { key: view, sessionId: sessionId, onHome: go })
  return h('div', /* 首页 */ …, ccvCards().map(function (c) {
    return h(CcvEntry, { key: c.view, entry: { icon: c.icon, title: c.title, desc: c.desc,
      onClick: function () { go(c.view) } } })
  }))
}
```

**铁律**：`CcvFeatureTab` 只允许 3 个 hook，且全部在任何 `return` / `if` 之前。
原来数据层的 4 个 hook 里：2 个上移到壳、2 个随 DocView 走（见第 5 节）。

## 4. UI 话布那段（最小、最安全的第一步）

只有这些属于 UI 话布（共约 230 行）：

| 位置（原文件） | 内容 |
|---|---|
| 1115–1123 | 注释块 |
| 1124 | `var docRev = {}` |
| 1129–1338 | `CcvUiCanvasView`（4 个 hook；`saveDoc` / `reloadExternal` / `overwriteNow` / `loadModule` / `onSave` / 冲突提示条都在里面） |
| 1340–1342 | `if (s.view === 'ui') return h(CcvUiCanvasView, …)` ← 改成由 `ccvViewOf(view)` 接管 |
| 1526–1527 | 首页卡片字面量 ← 改成 `ccvCards()` 里的 ui 项 |

它只依赖 4 个外部符号：`React`、`h`、`ccvLog`、`docRev`（自持）。**搬出去零结构风险。**

## 5. 文档功能那段（第二步）

搬走：`ccvDrafts/draftGet/draftSet/draftDrop/draftDropIf`、`ccvLiveVer`、`CCV_DRAFT_KEY`、
`ccvCreateScratch`、`htmlToMd`、`mdToHtml`、分组数据层（`ccvSessionsSnapshot` … `ccvFetchGroups`）、
`moveTo`、`ccvOpenDoc`、`CcvRow` 相关、docs 视图体（1344–1517）、文档侧 CSS（`ccv-hdr2-style`、`ccv-md-style`、`mdCssFor`）。

`DocView` 自持 state：`{ loading, err, data, open, rev }`；原来挂在不卸载的 `CcvFeatureTab` 上的
`open`/`rev` 会随 unmount 丢失 → 把 `open` 提到文档功能的模块级变量（`ccvDocOpenState`）里。

hook 迁移表（照抄）：

| 原 hook | 去处 |
|---|---|
| `useState({view,loading,err,data,open,rev})` | 拆成壳的 `useState({view})` + DocView 的 `useState({loading,err,data,open,rev})` |
| `useEffect(sessionId → __ccvSessionId)` | 壳（hook 2） |
| `useEffect(prefetch)` | 壳（hook 3，走 `ccvPrefetchAll`） |
| `useEffect(fetch,[view,rev])` | DocView（deps 变 `[rev]`） |

## 6. 构建：tools/build-client.cjs + tools/lib/client-assemble.cjs

```js
const PARTS = [
  'src/client/00-core.js',
  'src/client/10-kit.js',
  'src/client/features/doc-canvas.js',
  'src/client/features/ui-canvas.js',
  'src/client/20-shell.js',
]
// 模块包装只出现在**构建器**里（零件文件里不许出现 __ModuleLoader__.load）→ 结构上不可能重复
```

产物写 `lib/client.js`；`tools/deploy.cjs` 原先的"拷贝 src/client → lib/client.js"改为
"mtime 新鲜度检查（产物比零件旧就报错，要求先跑 build-client）"。

**降级构建**（验收用）：`assemble({ exclude: ['src/client/features/ui-canvas.js'] })` →
产物里没有 ui 视图与卡片，但壳 + 文档功能仍能渲染。

## 7. 下游必改（缺一处就是静默失效）

| 文件 | 改什么 |
|---|---|
| `tools/deploy.cjs` | 去掉 client 拷贝；改为检查 `lib/client.js` 是否比 `src/client/**` 新 |
| `tools/test-client-smoke.cjs` | 读 `assemble()` 的结果（而不是读某个单一源文件） |
| `tools/verify-all.cjs` | 所有读 `src/client/editor-panel.js` 的地方改成 `assemble()`；体积预算按零件重设 |
| `docs/*.md` | DEV-GUIDE / ARCHITECTURE 里 `src/client/editor-panel.js` 的路径说明 |

## 8. 验收断言（可直接写成测试）

1. **包装唯一**：`assemble()` 里 `__ModuleLoader__.load(` 恰好 1 次；`exports.apply = apply` 恰好 1 次。
2. **壳不含功能符号**：`00-core/10-kit/20-shell` 里不得出现 `CcvUiCanvasView`、`docRev`、`htmlToMd`、`mdToHtml`、`draftSet`。
3. **功能互不引用**：`features/doc-canvas.js` 不得出现 `CcvUiCanvasView|docRev|/api/canvas/ui`；
   `features/ui-canvas.js` 不得出现 `htmlToMd|mdToHtml|draftSet|ccvOpenDoc|CcvRow|ccvFetchGroups`。
4. **降级可运行**：`assemble({exclude:[ui]})` 后在假 window 里装载 → `apply(ctx,{})` 成功、
   首页渲染出 1 张卡（话布文档）、`__ccvFeatures.views.ui` 为 undefined。
5. **hook 数量钉死**：`CcvFeatureTab` 3 个、`CcvUiCanvasView` 4 个，且都在首个 `return` 之前。
