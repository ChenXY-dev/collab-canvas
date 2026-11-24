// UI 话布 · 布局层专项回归（2026-11-22 布局层重写配套）
//
// 验收基准：docs/UI-LAYOUT-SPEC.md（§1 三种状态 / §2 结构 / §3 断点 / §4 验收）
// 2026-11-22 二次修复：断点不再是 CSS @media，改成 JS 按**面板**宽度写 data-wide 属性驱动 ——
//   @media 量的是窗口宽度，DSH 面板 854px / 窗口 1920px 时永远匹配，左右两列被压成 14px 竖缝 ✗
//   所以这里断言的是「属性驱动 + JS 阈值唯一 + CSS 里没有 @media 宽度判断」，不是「只有一段 @media」
// 为什么单独一份：布局层坏过三次（列宽算成 0、CSS 未闭合、元素顺序错、入口挪位置），
//   既有测试只盯着「功能」，盯不住「结构」。这份把结构、显隐、断点、入口变成可断言的事实。
//
// 桩的原则：只实现 ui-view 真正用到的 DOM 部分；渲染器用**真的** lib/ui/ui-canvas.js，
//   这样图层树/属性栏里出现的行都是真实数据（不是伪造的），装不出来的话就是真 bug。
//
// 跑法：node tools/test-ui-layout.cjs
const fs = require('fs')
const path = require('path')
const WS = path.join(__dirname, '..')

let pass = 0, fail = 0
function safe(v) {
  try { return JSON.stringify(v) } catch (_) { return String(v) }
}
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) { ok(a === b, m + '（实际 ' + safe(a) + '）') }

// ── 最小 DOM 桩 ────────────────────────────────────────────
function mkStyle() {
  var props = {}
  return {
    cssText: '',
    setProperty: function (k, v) { props[k] = String(v) },
    getPropertyValue: function (k) { return props[k] == null ? '' : props[k] },
    removeProperty: function (k) { delete props[k] }
  }
}
function El(tag) {
  this.tagName = String(tag || 'div').toUpperCase()
  this.attrs = {}
  this.children = []
  this.parentNode = null
  this._text = ''
  this._html = ''
  this._listeners = {}
  this.style = mkStyle()
  this.clientWidth = 0
  this.clientHeight = 0
  this.offsetWidth = 0
  this.offsetHeight = 0
  this.scrollLeft = 0
  this.scrollTop = 0
  this.value = ''
  this.checked = false
}
El.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v) }
El.prototype.getAttribute = function (k) {
  return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null
}
El.prototype.removeAttribute = function (k) { delete this.attrs[k] }
El.prototype.appendChild = function (c) {
  if (!c) return c
  if (c.parentNode && c.parentNode.children) {
    var i = c.parentNode.children.indexOf(c)
    if (i >= 0) c.parentNode.children.splice(i, 1)
  }
  c.parentNode = this
  this.children.push(c)
  return c
}
El.prototype.removeChild = function (c) {
  var i = this.children.indexOf(c)
  if (i >= 0) { this.children.splice(i, 1); c.parentNode = null }
  return c
}
El.prototype.remove = function () { if (this.parentNode) this.parentNode.removeChild(this) }
El.prototype.addEventListener = function (t, fn) { (this._listeners[t] = this._listeners[t] || []).push(fn) }
El.prototype.removeEventListener = function (t, fn) {
  var a = this._listeners[t]
  if (!a) return
  var i = a.indexOf(fn)
  if (i >= 0) a.splice(i, 1)
}
El.prototype.fire = function (t, ev) {
  var arr = (this._listeners[t] || []).slice()
  ev = ev || {}
  for (var i = 0; i < arr.length; i++) arr[i].call(this, ev)
  return ev
}
El.prototype.focus = function () {}
El.prototype.scrollIntoView = function () {}
El.prototype.closest = function () { return null }
El.prototype.querySelector = function () { return null }
El.prototype.querySelectorAll = function () { return [] }
Object.defineProperty(El.prototype, 'textContent', {
  get: function () {
    if (this._text) return this._text
    if (!this.children.length) return ''
    var s = ''
    for (var i = 0; i < this.children.length; i++) s += this.children[i].textContent
    return s
  },
  set: function (v) {
    this._text = String(v == null ? '' : v)
    if (this._text !== '') this.children = []
  }
})
Object.defineProperty(El.prototype, 'innerHTML', {
  get: function () { return this._html },
  set: function (v) {
    this._html = String(v == null ? '' : v)
    this.children = []
  }
})

var doc = {
  head: new El('head'),
  body: new El('body'),
  documentElement: new El('html'),
  createElement: function (t) { return new El(t) },
  createTextNode: function (s) { var e = new El('#text'); e._text = String(s); return e }
}
doc.getElementById = function (id) {
  var stack = [doc.head, doc.body]
  while (stack.length) {
    var n = stack.pop()
    if (!n) continue
    if (n.attrs && n.attrs.id === id) return n
    for (var i = 0; i < (n.children || []).length; i++) stack.push(n.children[i])
  }
  return null
}

var winListeners = []
var win = {
  document: doc,
  clientWidth: 600,
  addEventListener: function (t, fn) { winListeners.push({ type: t, fn: fn }) },
  removeEventListener: function (t, fn) {
    for (var i = 0; i < winListeners.length; i++) {
      if (winListeners[i].type === t && winListeners[i].fn === fn) { winListeners.splice(i, 1); return }
    }
  },
  fire: function (t, ev) {
    var copy = winListeners.filter(function (x) { return x.type === t })
    for (var i = 0; i < copy.length; i++) copy[i].fn(ev || {})
  },
  getComputedStyle: function () { return {} }
}
global.document = doc
global.window = win
global.navigator = { clipboard: { writeText: function () {} } }

function ev(extra) {
  var e = {
    defaultPrevented: false,
    preventDefault: function () { this.defaultPrevented = true },
    stopPropagation: function () {}
  }
  if (extra) for (var k in extra) e[k] = extra[k]
  return e
}

// ── 加载真实模块（canvas 在 view 之前，确保 ensureCss 在模块加载时就注入样式）──
var canvasMod = { exports: {} }
new Function('module', 'exports', 'window', fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-canvas.js'), 'utf8'))(canvasMod, canvasMod.exports, win)
win.__ccvUi = canvasMod.exports

var viewSrc = fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-view.js'), 'utf8')
var viewMod = { exports: {} }
new Function('module', 'exports', 'window', viewSrc)(viewMod, viewMod.exports, win)
var VIEW = viewMod.exports

var md = [
  '# 布局层回归',
  '',
  '```ui',
  JSON.stringify({
    screen: 'home', platform: 'web', size: [400, 900],
    root: {
      type: 'col', id: 'root', children: [
        { type: 'text', id: 'title', text: '标题' },
        { type: 'row', id: 'r1', children: [{ type: 'button', id: 'ok', text: '确定' }] }
      ]
    }
  }, null, 2),
  '```',
  ''
].join('\n')

// ── 通用小工具 ─────────────────────────────────────────────
function mountAt(width) {
  var host = new El('div')
  host.clientWidth = width
  host.clientHeight = 800
  doc.body.appendChild(host)
  var view = VIEW.mount(host, {
    docs: [{ id: 'a.md', path: 'a.md', title: 'A', md: md, rev: '1-x' }],
    onSave: function () {}
  })
  return { host: host, view: view, root: host.children[0] }
}
function all(root) {
  var out = []
  function walk(n) { out.push(n); (n.children || []).forEach(walk) }
  walk(root)
  return out
}
function classOf(n) { return String((n && (n.attrs.class || n.className)) || '') }
function hasClass(n, cls) { return classOf(n).split(/\s+/).indexOf(cls) >= 0 }
function byClass(root, cls) {
  var list = all(root)
  for (var i = 0; i < list.length; i++) if (hasClass(list[i], cls)) return list[i]
  return null
}
function allByClass(root, cls) {
  return all(root).filter(function (n) { return hasClass(n, cls) })
}
function byTag(root, tag) {
  var list = all(root)
  for (var i = 0; i < list.length; i++) if (list[i].tagName === tag) return list[i]
  return null
}
function btn(root, text) {
  var list = all(root)
  for (var i = 0; i < list.length; i++) {
    if (list[i].tagName === 'BUTTON' && String(list[i].textContent).trim() === text) return list[i]
  }
  return null
}
function click(n) { if (n && n.fire) n.fire('click', ev({})) }
function childClasses(root) {
  return root.children.map(function (c) { return classOf(c).trim() })
}
function hasAncestor(n, ancestor) {
  var p = n.parentNode
  while (p) { if (p === ancestor) return true; p = p.parentNode }
  return false
}
function cssVar(root, k) { return root.style.getPropertyValue(k) }
function foldBtnIn(root, box) {
  var btns = allByClass(box, 'uiv-fold')
  return btns.length ? btns[0] : null
}

// ── 样式文本（ensureCss 在模块加载时已注入；真实 DOM 里 el.id 同时写 attribute）──
var styleEl = null
for (var si = 0; si < doc.head.children.length; si++) {
  var cand = doc.head.children[si]
  if (cand.id === 'ccv-ui-view-style' || cand.getAttribute('id') === 'ccv-ui-view-style') { styleEl = cand; break }
}
var CSS = styleEl ? String(styleEl.textContent) : ''

function braceStats(css) {
  var depth = 0, opens = 0, closes = 0, min = 0
  for (var i = 0; i < css.length; i++) {
    if (css[i] === '{') { opens++; depth++ }
    else if (css[i] === '}') { closes++; depth--; if (depth < min) min = depth }
  }
  return { opens: opens, closes: closes, depth: depth, min: min }
}
function mediaBlocks(css) {
  var out = [], i = 0
  while ((i = css.indexOf('@media', i)) >= 0) {
    var open = css.indexOf('{', i)
    if (open < 0) break
    var d = 0, end = -1
    for (var j = open; j < css.length; j++) {
      if (css[j] === '{') d++
      else if (css[j] === '}') { d--; if (d === 0) { end = j; break } }
    }
    if (end < 0) break
    out.push({ header: css.slice(i, open + 1), body: css.slice(open + 1, end), full: css.slice(i, end + 1) })
    i = end + 1
  }
  return out
}
function ruleBody(css, head) {
  var i = css.indexOf(head)
  if (i < 0) return null
  var open = i + head.length - 1
  var d = 0
  for (var j = open; j < css.length; j++) {
    if (css[j] === '{') d++
    else if (css[j] === '}') { d--; if (d === 0) return css.slice(open + 1, j) }
  }
  return null
}
var B = braceStats(CSS)
var MEDIA = mediaBlocks(CSS)   // 只用来断言「没有 @media 宽度判断」；宽栏已改成 data-wide 属性驱动

console.log('\n══ UI 话布 · 布局层专项回归（docs/UI-LAYOUT-SPEC.md §1/§4）══')

// ── 0) 样式表本身：配平、无 @media 宽度判断、无可见性变量 hack ──────
;(function () {
  ok(!!styleEl, '模块加载后 <style> 已注入 head（id=ccv-ui-view-style）')
  ok(CSS.length > 500, '样式文本非空（实际 ' + CSS.length + ' 字符）')
  eq(B.opens, B.closes, 'CSS 花括号配平（{ 数 == } 数）')
  ok(B.min === 0 && B.depth === 0, 'CSS 层级从不穿底、结尾回到 0（没有未闭合规则）')
  // ★ 2026-11-22 修：断点不许再交给 CSS 的 @media —— 它量的是**窗口**宽度，
  //   而 DSH 的话布面板只有 854px（窗口 1920px）→ 媒体查询永远匹配 ✗
  //   现在：JS 按面板宽度写 data-wide，CSS 只认 [data-wide="1"]
  var WIDTH_MEDIA = MEDIA.filter(function (m) { return /min-width|max-width/.test(m.header) })
  eq(WIDTH_MEDIA.length, 0, 'CSS 里不再有 @media 宽度判断（宽栏改由 data-wide 属性驱动；CSS 共 ' + MEDIA.length + ' 段 @media）')
  ok(CSS.indexOf('min-width:760px') < 0 && CSS.indexOf('max-width:760px') < 0,
    'CSS 里不再出现 760px 阈值字面值（阈值只在 JS）')
  ok(CSS.indexOf('[data-ccv-uiv]{display:grid') < 0,
    '宽栏栅格没有挂在裸 [data-ccv-uiv] 上（挂上去窄栏也会被拉成三栏 ✗）')
  ok(CSS.indexOf('max-height:0') < 0, '没有用 max-height:0 控制显隐（spec §2 禁止）')
  ok(CSS.indexOf('position:fixed') < 0, '没有把属性栏做成浮动框（spec §0.2 禁止）')
  ok(CSS.indexOf('float:') < 0, '没有用 float 布局（不稳定，且不属于这套结构）')

  var hbtn = ruleBody(CSS, '[data-ccv-uiv] .uiv-hbtn{')
  ok(!!hbtn, '有 .uiv-hbtn 规则（表头入口按钮）')
  ok(!!hbtn && hbtn.indexOf('flex:0 0 auto') >= 0, '入口按钮 flex:0 0 auto（不会被挤成 0 宽）')
  ok(!!hbtn && hbtn.indexOf('min-width:42px') >= 0, '入口按钮有 min-width（再窄也占得住）')
  ok(!!hbtn && hbtn.indexOf('display:none') < 0, '入口按钮没有 display:none')
  ok(!!hbtn && hbtn.indexOf('width:0') < 0, '入口按钮没有 width:0')

  var hd = ruleBody(CSS, '[data-ccv-uiv] .uiv-hd{')
  ok(!!hd && hd.indexOf('display:flex') >= 0, '表头是 flex 行（入口在行内）')
  ok(!!hd && hd.indexOf('flex:0 0 auto') >= 0, '表头整行 flex:0 0 auto（窄栏也不被压没）')

  var comp = ruleBody(CSS, '[data-ccv-uiv] .uiv-compose{')
  ok(!!comp && comp.indexOf('position:sticky') >= 0 && comp.indexOf('bottom:0') >= 0,
    '属性栏基底仍是底部一条 position:sticky;bottom:0（位置没被挪走）')
  var lay = ruleBody(CSS, '[data-ccv-uiv] .uiv-layers{')
  ok(!!lay && lay.indexOf('position:absolute') >= 0, '窄栏图层栏是 absolute 左抽屉')
  ok(!!lay && lay.indexOf('bottom:26px') >= 0, '抽屉留出底部待改栏（bottom:26px）')
  var strip = ruleBody(CSS, '[data-ccv-uiv] .uiv-strip{')
  ok(!!strip && strip.indexOf('height:100%') >= 0, '竖条整高（height:100%）')
  ok(!!strip && strip.indexOf('min-width:14px') >= 0, '竖条 14px（不会缩成 0）')
  ok(!!strip && strip.indexOf('cursor:pointer;user-select:none') >= 0, '竖条整条可点')

  eq(ruleBody(CSS, '[data-ccv-uiv] .uiv-layers[data-on="1"]{'), 'display:block', '图层栏显隐走 data-on=1→display:block')
  eq(ruleBody(CSS, '[data-ccv-uiv] .uiv-layers[data-on="0"]{'), 'display:none', '图层栏显隐走 data-on=0→display:none')
  eq(ruleBody(CSS, '[data-ccv-uiv] .uiv-compose[data-on="1"]{'), 'display:block', '属性栏显隐走 data-on=1→display:block')
  eq(ruleBody(CSS, '[data-ccv-uiv] .uiv-compose[data-on="0"]{'), 'display:none', '属性栏显隐走 data-on=0→display:none')
  eq(ruleBody(CSS, '[data-ccv-uiv] .uiv-strip[data-on="1"]{'), 'display:flex', '竖条显隐走 data-on=1→display:flex')
  eq(ruleBody(CSS, '[data-ccv-uiv] .uiv-strip[data-on="0"]{'), 'display:none', '竖条显隐走 data-on=0→display:none')

  var wideRoot = ruleBody(CSS, '[data-ccv-uiv][data-wide="1"]{')
  ok(!!wideRoot && wideRoot.indexOf('display:grid') >= 0,
    '宽栏根规则挂在 [data-ccv-uiv][data-wide="1"] 上（display:grid）')
  ok(!!wideRoot && wideRoot.indexOf('grid-template-areas:"hd hd hd" "chips chips chips" "layers stage compose" "todo todo todo"') >= 0,
    '宽栏栅格区域 = 图层列 | 画布 | 属性列（第 3 列）')
  ok(!!wideRoot && wideRoot.indexOf('var(--uiv-lw') >= 0 && wideRoot.indexOf('var(--uiv-rw') >= 0,
    '宽栏列宽吃 --uiv-lw / --uiv-rw（宽度变量只用于列宽）')
  var wideCmp = ruleBody(CSS, '[data-ccv-uiv][data-wide="1"] .uiv-compose{')
  ok(!!wideCmp && wideCmp.indexOf('grid-area:compose') >= 0, '宽栏属性栏 grid-area:compose')
  var wideLay = ruleBody(CSS, '[data-ccv-uiv][data-wide="1"] .uiv-layers{')
  ok(!!wideLay && wideLay.indexOf('grid-area:layers') >= 0, '宽栏图层栏 grid-area:layers')
  var wideSL = ruleBody(CSS, '[data-ccv-uiv][data-wide="1"] .uiv-strip.l{')
  ok(!!wideSL && wideSL.indexOf('grid-area:layers') >= 0, '宽栏左竖条占图层列')
  var wideSR = ruleBody(CSS, '[data-ccv-uiv][data-wide="1"] .uiv-strip.r{')
  ok(!!wideSR && wideSR.indexOf('grid-area:compose') >= 0, '宽栏右竖条占属性列')

  // JS 侧：阈值常量唯一（CSS 那边已经不写数了，改一处只改这里）
  ok(/var WIDE_MIN = 760\b/.test(viewSrc), 'JS 侧阈值常量 WIDE_MIN = 760（唯一阈值）')
  eq((viewSrc.match(/760/g) || []).length, 1, '源码里 760 只出现一次（阈值唯一，没有第二份数）')
  ok(/clientWidth >= WIDE_MIN/.test(viewSrc), 'isWide() 用 WIDE_MIN 判定（不是另写一个数）')
  ok(/root\.setAttribute\('data-wide', wide \? '1' : '0'\)/.test(viewSrc),
    'syncFold 把宽度档位写进 root 的 data-wide')
  ok(viewSrc.indexOf('ro.observe(el)') >= 0, 'ResizeObserver 观察容器 el（面板拖宽拖窄能重算）')
  ok(viewSrc.indexOf('ro.observe(stage)') < 0, '不再观察 stage 尺寸（它是布局结果，观察会自我触发）')
  ok(/if \(ro\) ro\.disconnect\(\)/.test(viewSrc), 'destroy 里 ro.disconnect()（不泄漏）')

  var stageRule = ruleBody(CSS, '[data-ccv-uiv] .uiv-stage{')
  ok(!!stageRule && stageRule.indexOf('flex:1 1 auto') >= 0, '窄栏画布占满（stage flex:1 1 auto）')
})()

// ── 1) 窄栏 600 · 无选中（spec §1 第一行）────────────────────────
;(function () {
  var A = mountAt(600)
  var r = A.root
  eq(r.getAttribute('data-ccv-uiv'), '1', '窄栏：根节点就位')
  eq(r.getAttribute('data-wide'), '0', '窄栏：data-wide=0（CSS 不切三栏 → 左右不会是 14px 竖缝）')
  eq(childClasses(r).join(' | '),
    'uiv-hd | uiv-chips | uiv-layers | uiv-strip l | uiv-stage | uiv-strip r | uiv-compose | uiv-todo',
    '窄栏：8 块顺序与 spec §2 完全一致')

  var hds = allByClass(r, 'uiv-hbtn')
  eq(hds.length, 3, '窄栏：表头入口按钮齐全（图层/属性/＋页面）')
  ok(hds.map(function (b) { return b.textContent.trim() }).indexOf('图层') >= 0 &&
    hds.map(function (b) { return b.textContent.trim() }).indexOf('属性') >= 0, '入口按钮里含「图层」「属性」（新增的「＋ 页面」不算入口）')
  var hdEl = byClass(r, 'uiv-hd')
  ok(!!hdEl && hds.every(function (b) { return b.parentNode === hdEl }), '两个入口都是表头的直接子元素')
  ok(hdEl.children.indexOf(hds[0]) < hdEl.children.indexOf(hds[1]), '表头顺序：图层按钮在属性按钮之前')
  eq(hdEl.children[0].tagName, 'B', '标题在最前（入口紧跟标题）')

  var lay = byClass(r, 'uiv-layers')
  var cmp = byClass(r, 'uiv-compose')
  var st = byClass(r, 'uiv-stage')
  var strips = allByClass(r, 'uiv-strip')
  eq(lay.getAttribute('data-on'), '0', '窄栏未选中：图层抽屉 data-on=0')
  eq(cmp.getAttribute('data-on'), '0', '窄栏未选中：属性栏 data-on=0')
  eq(strips[0].getAttribute('data-on'), '0', '窄栏：左竖条不显示（spec §2 仅宽栏）')
  eq(strips[1].getAttribute('data-on'), '0', '窄栏：右竖条不显示（spec §2 仅宽栏）')
  eq(r.getAttribute('data-lfold'), '1', '窄栏：data-lfold=1（左栏默认收起）')
  eq(cssVar(r, '--uiv-lw'), '14px', '窄栏：--uiv-lw=14px（兼容既有冒烟断言）')
  eq(r.getAttribute('data-rstrip'), '1', '窄栏：data-rstrip=1（属性栏有入口）')
  eq(cssVar(r, '--uiv-rw'), '14px', '窄栏：--uiv-rw=14px（兼容既有冒烟断言）')
  ok(!!st && st.parentNode === r, '窄栏：画布在根节点下（占满剩余高度）')
  eq(r.children[r.children.length - 1], byClass(r, 'uiv-todo'), '待改栏是最后一块')

  // 点「图层」：抽屉打开；关键证据 —— 窄栏展开时 --uiv-lw 反而是 0px，显隐根本不看列宽
  click(btn(r, '图层'))
  eq(lay.getAttribute('data-on'), '1', '窄栏点「图层」→ 抽屉 data-on=1')
  eq(cssVar(r, '--uiv-lw'), '0px', '窄栏抽屉打开时 --uiv-lw=0px —— 可见性与列宽无关')
  eq(cmp.getAttribute('data-on'), '0', '打开图层不会顺手打开属性栏')
  var lfold = foldBtnIn(r, lay)
  ok(!!lfold && lfold.textContent === '收起', '抽屉栏头有「收起」')
  click(lfold)
  eq(lay.getAttribute('data-on'), '0', '点抽屉「收起」→ 图层 data-on=0')

  // 点「属性」：底部属性栏打开
  click(btn(r, '属性'))
  eq(cmp.getAttribute('data-on'), '1', '窄栏点「属性」→ 属性栏 data-on=1')
  eq(cssVar(r, '--uiv-rw'), '0px', '窄栏属性栏打开时 --uiv-rw=0px —— 位置/显隐不依赖列宽')
  eq(lay.getAttribute('data-on'), '0', '打开属性栏不会顺手打开图层')
  ok(r.children.indexOf(cmp) > r.children.indexOf(st) &&
     r.children.indexOf(cmp) < r.children.indexOf(byClass(r, 'uiv-todo')),
    '属性栏在 DOM 里位于画布之后、待改之前（窄栏=底部一条）')
  var cfold = foldBtnIn(r, cmp)
  ok(!!cfold && cfold.textContent === '收起', '属性栏栏头有「收起」')
  click(cfold)
  eq(cmp.getAttribute('data-on'), '0', '点属性栏「收起」→ data-on=0')
  click(btn(r, '属性'))
  eq(cmp.getAttribute('data-on'), '1', '再点表头「属性」→ 又能打开（入口随时可用）')

  var threw = false
  try { A.view.destroy() } catch (e) { threw = true }
  ok(!threw, '窄栏 destroy 不抛错')
})()

// ── 2) 窄栏 600 · 有选中（spec §1 第二行）─────────────────────────
;(function () {
  var Bm = mountAt(600)
  var r = Bm.root
  var lay = byClass(r, 'uiv-layers')
  var cmp = byClass(r, 'uiv-compose')
  eq(cmp.getAttribute('data-on'), '0', '窄栏有选中前：属性栏关着')
  click(btn(r, '图层'))
  eq(lay.getAttribute('data-on'), '1', '窄栏先开图层抽屉找元素')
  var rows = allByClass(lay, 'uiv-lrow').filter(function (n) { return !!n._listeners.click })
  ok(rows.length >= 1, '抽屉里有可点的图层行（实际 ' + rows.length + ' 行）')
  click(rows[0])
  eq(cmp.getAttribute('data-on'), '1', '选中元素 → 属性栏自动出现在底部')
  var who = byClass(cmp, 'who')
  ok(!!who && String(who.textContent).length > 0, '属性栏显示选中路径（' + (who ? who.textContent : '无') + '）')
  eq(lay.getAttribute('data-on'), '1', '选中不打断图层抽屉（还能继续点别的）')
  var cfold = foldBtnIn(r, cmp)
  ok(!!cfold, '有选中时属性栏有「收起」')
  click(cfold)
  eq(cmp.getAttribute('data-on'), '0', '有选中也能用「收起」关掉属性栏')
  click(btn(r, '属性'))
  eq(cmp.getAttribute('data-on'), '1', '再用表头「属性」打开（spec：仍可用按钮关掉/打开）')
  var threw = false
  try { Bm.view.destroy() } catch (e) { threw = true }
  ok(!threw, '窄栏选中态 destroy 不抛错')
})()

// ── 3) 宽栏 1200 · 三栏 + 两栏可收起（spec §1 第三行）──────────────
;(function () {
  var C = mountAt(1200)
  var r = C.root
  eq(childClasses(r).join(' | '),
    'uiv-hd | uiv-chips | uiv-layers | uiv-strip l | uiv-stage | uiv-strip r | uiv-compose | uiv-todo',
    '宽栏：8 块顺序不变（宽窄只换排版）')
  eq(r.getAttribute('data-wide'), '1', '宽栏：data-wide=1（CSS 切三栏）')
  var lay = byClass(r, 'uiv-layers')
  var cmp = byClass(r, 'uiv-compose')
  var strips = allByClass(r, 'uiv-strip')
  eq(lay.getAttribute('data-on'), '1', '宽栏：图层列默认展开')
  eq(cmp.getAttribute('data-on'), '1', '宽栏：属性列默认展开')
  eq(strips[0].getAttribute('data-on'), '0', '宽栏展开时：左竖条不显示')
  eq(strips[1].getAttribute('data-on'), '0', '宽栏展开时：右竖条不显示')
  eq(r.getAttribute('data-lfold'), '0', '宽栏：data-lfold=0')
  eq(cssVar(r, '--uiv-lw'), '200px', '宽栏：左列 200px')
  eq(cssVar(r, '--uiv-rw'), '280px', '宽栏：右列 280px（属性栏第 3 列）')
  ok(byClass(lay, 'uiv-lrow') != null, '宽栏：图层列有树行')
  ok(!!byClass(cmp, 'uiv-colhd'), '宽栏：属性列有栏头')

  var lfold = foldBtnIn(r, lay)
  ok(!!lfold, '宽栏：图层列栏头有「收起」')
  click(lfold)
  eq(lay.getAttribute('data-on'), '0', '收起图层列 → data-on=0')
  eq(strips[0].getAttribute('data-on'), '1', '收起图层列 → 左竖条出现')
  eq(cssVar(r, '--uiv-lw'), '14px', '收起图层列 → 左列 14px（竖条真占位）')
  eq(cmp.getAttribute('data-on'), '1', '收起左栏不影响属性列')
  click(strips[0])
  eq(lay.getAttribute('data-on'), '1', '点左竖条 → 图层列回来')
  eq(strips[0].getAttribute('data-on'), '0', '点左竖条 → 竖条让位')
  eq(cssVar(r, '--uiv-lw'), '200px', '点左竖条 → 左列恢复 200px')

  var cfold = foldBtnIn(r, cmp)
  ok(!!cfold, '宽栏：属性列栏头有「收起」')
  click(cfold)
  eq(cmp.getAttribute('data-on'), '0', '收起属性列 → data-on=0')
  eq(strips[1].getAttribute('data-on'), '1', '收起属性列 → 右竖条出现')
  eq(cssVar(r, '--uiv-rw'), '14px', '收起属性列 → 右列 14px')
  eq(lay.getAttribute('data-on'), '1', '收起右栏不影响图层列')
  click(strips[1])
  eq(cmp.getAttribute('data-on'), '1', '点右竖条 → 属性列回来')
  eq(strips[1].getAttribute('data-on'), '0', '点右竖条 → 竖条让位')
  eq(cssVar(r, '--uiv-rw'), '280px', '点右竖条 → 右列恢复 280px')

  // 入口不靠竖条：两栏都收起后，表头按钮照样能打开
  click(lfold)
  eq(lay.getAttribute('data-on'), '0', '宽栏：先收起左栏（前置）')
  click(btn(r, '图层'))
  eq(lay.getAttribute('data-on'), '1', '宽栏收起左栏后，表头「图层」按钮依然能打开（不靠竖条）')
  click(cfold)
  eq(cmp.getAttribute('data-on'), '0', '宽栏：先收起右栏（前置）')
  click(btn(r, '属性'))
  eq(cmp.getAttribute('data-on'), '1', '宽栏收起右栏后，表头「属性」按钮依然能打开（不靠竖条）')

  var threw = false
  try { C.view.destroy() } catch (e) { threw = true }
  ok(!threw, '宽栏 destroy 不抛错')
})()

// ── 4) 断点（spec §3）：跨 760px 清手动折叠；同档位保留 ────────────
;(function () {
  var D = mountAt(600)
  var r = D.root
  var lay = byClass(r, 'uiv-layers')
  var cmp = byClass(r, 'uiv-compose')
  var strips = allByClass(r, 'uiv-strip')

  D.host.clientWidth = 1200
  win.fire('resize', ev({}))
  eq(lay.getAttribute('data-on'), '1', '窄→宽：图层列按宽栏默认展开')
  eq(cmp.getAttribute('data-on'), '1', '窄→宽：属性列按宽栏默认展开')
  eq(strips[0].getAttribute('data-on'), '0', '窄→宽：左竖条不残留')
  eq(strips[1].getAttribute('data-on'), '0', '窄→宽：右竖条不残留')
  eq(cssVar(r, '--uiv-lw'), '200px', '窄→宽：列宽变量重算为 200px')
  eq(r.getAttribute('data-wide'), '1', '窄→宽：data-wide 跟着翻成 1（CSS 同步切三栏）')

  D.host.clientWidth = 600
  win.fire('resize', ev({}))
  eq(lay.getAttribute('data-on'), '0', '宽→窄：图层抽屉回默认收起')
  eq(cmp.getAttribute('data-on'), '0', '宽→窄：属性栏不占位（没选中）')
  eq(strips[0].getAttribute('data-on'), '0', '宽→窄：左竖条不显示（仅宽栏）')
  eq(strips[1].getAttribute('data-on'), '0', '宽→窄：右竖条也不显示')
  eq(r.getAttribute('data-lfold'), '1', '宽→窄：data-lfold=1')
  eq(r.getAttribute('data-rstrip'), '1', '宽→窄：data-rstrip=1（入口仍在）')
  eq(r.getAttribute('data-wide'), '0', '宽→窄：data-wide 翻回 0（CSS 回到单列）')

  // 同一档位内：手动收起不能被 resize 抹掉
  D.host.clientWidth = 1200
  win.fire('resize', ev({}))
  click(foldBtnIn(r, lay))
  eq(r.getAttribute('data-lfold'), '1', '宽栏手动收起（前置）')
  D.host.clientWidth = 1120
  win.fire('resize', ev({}))
  eq(r.getAttribute('data-lfold'), '1', '同档位 resize：手动收起保留')
  eq(cssVar(r, '--uiv-lw'), '14px', '同档位 resize：左列仍 14px')
  // 跨档位下去再回来：清手动状态 → 回默认展开
  D.host.clientWidth = 600
  win.fire('resize', ev({}))
  D.host.clientWidth = 1200
  win.fire('resize', ev({}))
  eq(r.getAttribute('data-lfold'), '0', '跨档位来回：回默认展开（不记忆）')
  eq(cssVar(r, '--uiv-lw'), '200px', '跨档位来回：左列 200px')

  // 宽栏两栏都手动收起 → 跨到窄栏：两条竖条都不能冒出来
  click(foldBtnIn(r, lay))
  click(foldBtnIn(r, byClass(r, 'uiv-compose')))
  D.host.clientWidth = 600
  win.fire('resize', ev({}))
  eq(strips[0].getAttribute('data-on'), '0', '跨到窄栏：左竖条不显示')
  eq(strips[1].getAttribute('data-on'), '0', '跨到窄栏：右竖条不显示')
  eq(lay.getAttribute('data-on'), '0', '跨到窄栏：图层抽屉收起')
  eq(cmp.getAttribute('data-on'), '0', '跨到窄栏：属性栏不占位')

  var threw = false
  try { D.view.destroy() } catch (e) { threw = true }
  ok(!threw, '跨断点 destroy 不抛错')
})()

// ── 5) 入口「一定可见」的结构原因（spec §0.1）─────────────────────
//   不是「测它在 DOM 里」就算完，而是逐条钉住：
//   ① 入口是表头直接子元素 ② 不在图层栏/属性栏/竖条里 ③ 用有 flex:0 0 auto 的类
//   ④ 窄栏列宽变量为 0 时照样点得开 ⑤ 宽栏收起两栏后照样点得开
;(function () {
  ;[[600, '窄栏'], [1200, '宽栏']].forEach(function (pair) {
    var M = mountAt(pair[0])
    var r = M.root
    var hb = allByClass(r, 'uiv-hbtn')
    eq(hb.length, 3, pair[1] + '：表头入口按钮始终存在（3 个）')
    ok(hb.every(function (b) { return b.parentNode === byClass(r, 'uiv-hd') }),
      pair[1] + '：入口在表头内（不在图层栏/属性栏里）')
    ok(hb.every(function (b) {
      return !hasAncestor(b, byClass(r, 'uiv-layers')) &&
        !hasAncestor(b, byClass(r, 'uiv-compose')) &&
        !hasAncestor(b, byClass(r, 'uiv-strip'))
    }), pair[1] + '：入口不在抽屉/属性栏/竖条内（不会随它们显隐消失）')
    ok(hb.every(function (b) { return classOf(b) === 'uiv-hbtn' }),
      pair[1] + '：入口用 .uiv-hbtn（就是 flex:0 0 auto 的那条规则）')
    if (pair[0] >= 760) {
      click(foldBtnIn(r, byClass(r, 'uiv-layers')))
      click(foldBtnIn(r, byClass(r, 'uiv-compose')))
      eq(byClass(r, 'uiv-layers').getAttribute('data-on'), '0', pair[1] + '：先收起图层（前置）')
      eq(byClass(r, 'uiv-compose').getAttribute('data-on'), '0', pair[1] + '：先收起属性（前置）')
    }
    click(hb[0])
    eq(byClass(r, 'uiv-layers').getAttribute('data-on'), '1', pair[1] + '：入口「图层」点了真的开')
    click(hb[1])
    eq(byClass(r, 'uiv-compose').getAttribute('data-on'), '1', pair[1] + '：入口「属性」点了真的开')
    try { M.view.destroy() } catch (e) { ok(false, pair[1] + '：destroy 抛错 ' + e.message) }
  })
  // 版本戳：刷新后能确认跑的是哪一版（2026-11-21 排查「没变化」的教训）
  var V = mountAt(1200)
  ok(String(byClass(V.root, 'uiv-ver').textContent).indexOf('v11-22-layout') === 0, '版本戳 = v11-22-layout')
  V.view.destroy()
})()

console.log('\n  ────────────────────────')
console.log('    布局层：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
