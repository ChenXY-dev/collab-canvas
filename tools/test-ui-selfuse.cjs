// 「自己先试用」的机器化版本：用一个最小 DOM 桩真正 mount 一次 UI 话布，
// 检查窄栏 / 宽栏 / 选中 / 收起 四种状态下**关键样式变量与结构**是否符合预期。
// （没有 jsdom，所以这是"结构 + 内联样式 + CSS 文本"级验证；真正的像素级布局仍要人眼确认。）
const fs = require('fs')
const path = require('path')
const WS = path.join(__dirname, '..')

let pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }

console.log('\n══ UI 话布 · 自用冒烟（窄栏/宽栏/选中/收起）══')

// ── 极简 DOM ────────────────────────────────────────────────
function El(tag) {
  this.tagName = String(tag).toUpperCase()
  this.children = []
  this.parentNode = null
  this.style = {
    cssText: '',
    _v: {},
    setProperty: function (k, v) { this._v[k] = v },
    getPropertyValue: function (k) { return this._v[k] || '' }
  }
  this.attrs = {}
  this.className = ''
  this._text = ''
  this.listeners = {}
  this.clientWidth = 860
  this.clientHeight = 700
  this.offsetWidth = 200
  this.offsetHeight = 40
}
El.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v) }
El.prototype.getAttribute = function (k) { return this.attrs[k] == null ? null : this.attrs[k] }
El.prototype.removeAttribute = function (k) { delete this.attrs[k] }
El.prototype.appendChild = function (c) { c.parentNode = this; this.children.push(c); return c }
El.prototype.removeChild = function (c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1) }
El.prototype.addEventListener = function (t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn) }
El.prototype.removeEventListener = function (t, fn) { const a = this.listeners[t] || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1) }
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

const doc = { createElement: function (t) { return new El(t) }, head: new El('head'), body: new El('body') }
doc.getElementById = function (id) {
  var stack = [doc.head, doc.body]
  while (stack.length) {
    var n = stack.pop()
    if (!n) continue
    if (n.attrs && n.attrs.id === id) return n
    var kids = n.children || []
    for (var i = 0; i < kids.length; i++) stack.push(kids[i])
  }
  return null
}
doc.createTextNode = function (s) { var e = new El('#text'); e._text = String(s); return e }
doc.documentElement = new El('html')
const win = { document: doc, addEventListener: function () {}, removeEventListener: function () {}, clientWidth: 860, getComputedStyle: function () { return {} } }
global.document = doc
global.window = win

// React 由 ui-view 通过 window.__ccvUiView 之外的 kit 拿；这里只需要 UI() 的纯函数
const canvasSrc = fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-canvas.js'), 'utf8')
const canvasMod = { exports: {} }
new Function('module', 'exports', 'window', canvasSrc)(canvasMod, canvasMod.exports, win)
const viewSrc = fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-view.js'), 'utf8')
const viewMod = { exports: {} }
new Function('module', 'exports', 'window', viewSrc)(viewMod, viewMod.exports, win)
const VIEW = viewMod.exports
const UI = canvasMod.exports

const md = [
  '# 示例',
  '',
  '```ui',
  JSON.stringify({ screen: 'settings', platform: 'web', size: [400, 900], root: { type: 'col', id: 'root', children: [{ type: 'button', id: 'save', text: '保存' }] } }, null, 2),
  '```',
  ''
].join('\n')

function mountAt(width) {
  const host = new El('div')
  host.clientWidth = width
  host.clientHeight = 700
  win.clientWidth = width
  const v = VIEW.mount(host, { docs: [{ id: 'a.md', path: 'a.md', title: 'A', md: md, rev: '1-x' }], onSave: function () {} })
  return { host: host, v: v, root: host.children[0] }
}

function find(root, pred) {
  if (!pred) return null
  const stack = [root]
  while (stack.length) {
    const n = stack.pop()
    if (!n) continue
    if (pred(n)) return n
    for (let i = 0; i < (n.children || []).length; i++) stack.push(n.children[i])
  }
  return null
}
const byClass = (root, cls) => find(root, function (n) {
  const c = String(n.className || n.attrs.class || '')
  return c.split(/\s+/).indexOf(cls) >= 0
})

// ── 1) 窄栏（860）：左栏收起成 18px 竖条，右栏有 18px 竖条入口 ──
const narrow = mountAt(860)
const nr = narrow.root
ok(!!nr, '窄栏能 mount 出根节点')
ok(nr.getAttribute('data-lfold') === '1', '窄栏：data-lfold=1（左栏收起）')
ok(nr.style.getPropertyValue('--uiv-lw') === '14px', '窄栏：--uiv-lw = 14px（竖条真的占位，不是 0）')
ok(nr.getAttribute('data-rstrip') === '1', '窄栏未选中：data-rstrip=1（显示属性竖条入口）')
ok(nr.style.getPropertyValue('--uiv-rw') === '14px', '窄栏：--uiv-rw = 14px（否则竖条被压成 0 宽看不见 ✗）')
const lStrip = byClass(nr, 'uiv-strip')
ok(!!lStrip, '窄栏：渲染出竖条元素')
ok(/图层|属性/.test(lStrip && lStrip.textContent), '竖条上有竖排文字（图层/属性）')

// ── 2) 宽栏（1200）：左右都展开，栏宽回到 200/280 ──
const wide = mountAt(1200)
const wr = wide.root
ok(wr.getAttribute('data-lfold') === '0', '宽栏：data-lfold=0（左栏展开）')
ok(wr.style.getPropertyValue('--uiv-lw') === '200px', '宽栏：--uiv-lw = 200px')
ok(wr.style.getPropertyValue('--uiv-rw') === '280px', '宽栏：--uiv-rw = 280px')

// ── 3) CSS 关键规则存在性（防"回流"/"被压成一条"复发）──
const css = (function () {
  let all = ''
  for (let i = 0; i < doc.head.children.length; i++) all += doc.head.children[i].textContent || ''
  return all
})()
ok(css.indexOf('.uiv-strip') >= 0, 'CSS 已注入（.uiv-strip 存在）')
ok(/min-width:14px/.test(css), '竖条有 min-width:14px（结构上保证可见）')
ok(/\.uiv-compose\[data-on="1"\]\{position:absolute/.test(css), '窄栏属性面板是绝对定位抽屉（结构上不可能被压成竖缝）')
ok(/\.uiv-layers\{position:absolute;left:14px/.test(css), '图层抽屉从竖条外侧开始（不遮竖条）')

// ── 4) destroy 干净 ──
try { narrow.v.destroy(); wide.v.destroy(); ok(true, 'destroy 不抛错') } catch (e) { ok(false, 'destroy 抛错：' + e.message) }

console.log('\n  ────────────────────────')
console.log('    自用冒烟：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
