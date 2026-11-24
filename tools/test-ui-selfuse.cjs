// 「自己先试用」的机器化版本 —— UI 话布视图冒烟
//   为什么要有它：2026-11-21 我连续三次把"看得见的样式"改坏（列宽算成 0 → 竖条看不见；
//   CSS 规则没闭合 → 整条被浏览器丢弃），而当时的测试全都绿 ✗
//   这里用最小 DOM 桩**真的 mount 一次视图**，然后断言：
//     ① 窄栏/宽栏的折叠状态与两个 CSS 变量  ② 竖条元素真的存在
//     ③ 源码级样式关键项（整高/底色/可点/抽屉留底）  ④ CSS 花括号配平  ⑤ destroy 不抛错
const fs = require('fs')
const path = require('path')
const WS = path.join(__dirname, '..')

let pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) { ok(a === b, m + '（实际 ' + JSON.stringify(a) + '）') }

// ── 最小 DOM 桩 ────────────────────────────────────────────
function El(tag) {
  this.tagName = String(tag).toUpperCase()
  this.children = []
  this.parentNode = null
  this.attrs = {}
  this.className = ''
  this._text = ''
  this.listeners = {}
  this.clientWidth = 860
  this.clientHeight = 700
  this.offsetWidth = 200
  this.offsetHeight = 40
  this.style = {
    cssText: '',
    _v: {},
    setProperty: function (k, v) { this._v[k] = v },
    getPropertyValue: function (k) { return this._v[k] || '' }
  }
}
El.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v) }
El.prototype.getAttribute = function (k) { return this.attrs[k] == null ? null : this.attrs[k] }
El.prototype.removeAttribute = function (k) { delete this.attrs[k] }
El.prototype.appendChild = function (c) { c.parentNode = this; this.children.push(c); return c }
El.prototype.removeChild = function (c) { var i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1) }
El.prototype.addEventListener = function (t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn) }
El.prototype.removeEventListener = function (t, fn) { var a = this.listeners[t] || []; var i = a.indexOf(fn); if (i >= 0) a.splice(i, 1) }
El.prototype.querySelector = function () { return null }
El.prototype.querySelectorAll = function () { return [] }
El.prototype.closest = function () { return null }
El.prototype.focus = function () {}
El.prototype.remove = function () { if (this.parentNode) this.parentNode.removeChild(this) }
Object.defineProperty(El.prototype, 'textContent', {
  get: function () { return this._text || this.children.map(function (c) { return c.textContent }).join('') },
  set: function (v) { this._text = String(v); this.children.length = 0 }
})
Object.defineProperty(El.prototype, 'innerHTML', {
  get: function () { return '' },
  set: function () { this.children.length = 0 }
})
Object.defineProperty(El.prototype, 'childNodes', { get: function () { return this.children } })

var doc = {
  createElement: function (t) { return new El(t) },
  createTextNode: function (s) { var e = new El('#text'); e._text = String(s); return e },
  head: new El('head'),
  body: new El('body'),
  documentElement: new El('html')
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
var win = {
  document: doc,
  addEventListener: function () {},
  removeEventListener: function () {},
  clientWidth: 860,
  getComputedStyle: function () { return {} }
}
global.document = doc
global.window = win

// ── 加载真实源码 ────────────────────────────────────────────
var canvasMod = { exports: {} }
new Function('module', 'exports', 'window', fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-canvas.js'), 'utf8'))(canvasMod, canvasMod.exports, win)
var viewMod = { exports: {} }
new Function('module', 'exports', 'window', fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-view.js'), 'utf8'))(viewMod, viewMod.exports, win)
var VIEW = viewMod.exports

var md = [
  '# 示例',
  '',
  '```ui',
  JSON.stringify({
    screen: 'settings', platform: 'web', size: [400, 900],
    root: { type: 'col', id: 'root', children: [{ type: 'button', id: 'save', text: '保存' }] }
  }, null, 2),
  '```',
  ''
].join('\n')

function mountAt(width) {
  var host = new El('div')
  host.clientWidth = width
  host.clientHeight = 700
  win.clientWidth = width
  var v = VIEW.mount(host, {
    docs: [{ id: 'a.md', path: 'a.md', title: 'A', md: md, rev: '1-x' }],
    onSave: function () {}
  })
  return { host: host, v: v, root: host.children[0] }
}
function find(root, pred) {
  var stack = [root]
  while (stack.length) {
    var n = stack.pop()
    if (!n) continue
    if (pred(n)) return n
    for (var i = 0; i < (n.children || []).length; i++) stack.push(n.children[i])
  }
  return null
}
function byClass(root, cls) {
  return find(root, function (n) {
    var c = String(n.className || (n.attrs && n.attrs.class) || '')
    return c.split(/\s+/).indexOf(cls) >= 0
  })
}

console.log('\n══ UI 话布 · 自用冒烟（窄栏/宽栏/竖条/抽屉）══')

// ── ① 窄栏 600：左栏收起成 14px 竖条；右栏也要有 14px 竖条入口 ──
var narrow = mountAt(600)
var nr = narrow.root
ok(!!nr, '窄栏能 mount 出根节点')
eq(nr.getAttribute('data-lfold'), '1', '窄栏：data-lfold=1（左栏收起）')
eq(nr.style.getPropertyValue('--uiv-lw'), '14px', '窄栏：--uiv-lw=14px（竖条真的占位，不是 0）')
eq(nr.getAttribute('data-rstrip'), '1', '窄栏未选中：data-rstrip=1（显示属性竖条入口）')
eq(nr.style.getPropertyValue('--uiv-rw'), '14px', '窄栏：--uiv-rw=14px（否则竖条被压成 0 宽 ✗）')

var lStrip = byClass(nr, 'uiv-strip')
ok(!!lStrip, '窄栏：渲染出竖条元素')
ok(!!lStrip && /图层|属性/.test(lStrip.textContent), '竖条上有竖排文字（图层/属性）')

// ── ② 宽栏 1200：左右都展开 ──
var wide = mountAt(1200)
var wr = wide.root
eq(wr.getAttribute('data-lfold'), '0', '宽栏：data-lfold=0（左栏展开）')
eq(wr.style.getPropertyValue('--uiv-lw'), '200px', '宽栏：--uiv-lw=200px')
eq(wr.style.getPropertyValue('--uiv-rw'), '280px', '宽栏：--uiv-rw=280px')

// ── ③ 源码级样式：关键项不能缺（这里坏过两次，且测试当时是绿的 ✗）──
var src = fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-view.js'), 'utf8')
ok(src.indexOf('height:100%') >= 0, '竖条有整高（height:100%）')
ok(src.indexOf('background:var(--dsw-alias-bg-layer-1,#f7f8fa)') >= 0, '竖条有底色（白底白字等于看不到）')
ok(src.indexOf('cursor:pointer;user-select:none') >= 0, '竖条整条可点（手型 + 防选中）')
ok(src.indexOf('bottom:26px') >= 0, '两个抽屉都留出底部待改栏（不压住待改一行）')
ok(src.indexOf('position:absolute;right:14px') < 0, '属性栏位置已还原（不再是右下浮动框）')
ok(src.indexOf('.uiv-compose{position:sticky;bottom:0') >= 0, '属性栏仍是原来的底部/右侧位置（未被挪走）')

// ── ④ CSS 花括号配平（不配平 = 浏览器整条丢弃 = 没样式）──
var cssBlock = (src.split('ensureCss')[1] || '').split('document.head.appendChild')[0]
var nOpen = cssBlock.split('{').length - 1
var nClose = cssBlock.split('}').length - 1
eq(nOpen, nClose, 'ensureCss 里花括号配平')

// ── ⑤ 生命周期 ──
// ── 5) 入口是不是真的能用（点表头按钮 → 抽屉 data-on=1）──
function findBtn(root, label) {
  var stack = [root]
  while (stack.length) {
    var n = stack.pop(); if (!n) continue
    if (n.tagName === 'BUTTON' && String(n.textContent).trim() === label) return n
    for (var i = 0; i < (n.children || []).length; i++) stack.push(n.children[i])
  }
  return null
}
function findByClass(root, cls) {
  var stack = [root]
  while (stack.length) {
    var n = stack.pop(); if (!n) continue
    var c = String(n.className || (n.attrs && n.attrs.class) || '')
    if (c.split(/\s+/).indexOf(cls) >= 0) return n
    for (var i = 0; i < (n.children || []).length; i++) stack.push(n.children[i])
  }
  return null
}
var n3 = mountAt(600)
var bL = findBtn(n3.root, '图层')
var bP = findBtn(n3.root, '属性')
ok(!!bL, '表头有「图层」按钮（入口）')
ok(!!bP, '表头有「属性」按钮（入口）')
if (bL && bL.listeners.click) bL.listeners.click.forEach(function (f) { f({ stopPropagation: function () {} }) })
var lay3 = findByClass(n3.root, 'uiv-layers')
eq(lay3 && lay3.getAttribute('data-on'), '1', '点「图层」→ 图层抽屉打开')
if (bP && bP.listeners.click) bP.listeners.click.forEach(function (f) { f({ stopPropagation: function () {} }) })
var cmp3 = findByClass(n3.root, 'uiv-compose')
eq(cmp3 && cmp3.getAttribute('data-on'), '1', '点「属性」→ 属性栏打开')


// ── 6) 复核意见两条（2026-11-22）：抽屉让开表头 + 表头按钮是开关 ──
// 2026-11-24：文档 chip 行已删除（多文档平铺，不再单独占一行）→ 抽屉让开的只有表头：
//   旧期望 = 表头 40 + 文档行 40 = 80px；新期望 = 表头 40 + 文档行 0（已删）= 40px
eq(n3.root.style.getPropertyValue('--uiv-top'), '40px', '抽屉 top 让开表头（表头 40 + 文档行 0（已删）= 40px）')
ok(src.indexOf('top:var(--uiv-top,0px)') >= 0, '抽屉 CSS 用 --uiv-top 定位（不再盖住表头）')
ok(src.indexOf('function toggleLayers()') >= 0 && src.indexOf('function toggleCompose()') >= 0, '入口动作是开关（open/close/toggle）')
// 再点一次：应关掉（data-on 回 0），而不是只能开
if (bL && bL.listeners.click) bL.listeners.click.forEach(function (f) { f({ stopPropagation: function () {} }) })
var layAfter = findByClass(n3.root, 'uiv-layers')
eq(layAfter && layAfter.getAttribute('data-on'), '0', '再点「图层」→ 抽屉关掉（开关生效）')
if (bL && bL.listeners.click) bL.listeners.click.forEach(function (f) { f({ stopPropagation: function () {} }) })
var layThird = findByClass(n3.root, 'uiv-layers')
eq(layThird && layThird.getAttribute('data-on'), '1', '第三次点「图层」→ 又打开（可反复）')

try { narrow.v.destroy(); wide.v.destroy(); ok(true, 'destroy 不抛错') } catch (e) { ok(false, 'destroy 抛错：' + e.message) }

console.log('\n  ────────────────────────')
console.log('    自用冒烟：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
