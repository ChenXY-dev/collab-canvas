#!/usr/bin/env node
// UI 话布 v2 · 新视图（lib/ui/ui-view2.js）回归
//
// 为什么要有这一份：v2 三栏视图是**新写的**，它的价值全在"手感"——单击选中、
//   Shift 加选、8 向手柄、拖动吸附（参考线 + 距离）、方向键微调、Alt 拖动复制、
//   双击改字、页面增删改排、撤销/重做、深色 token。这些没有任何一份既有测试锁着。
//   不锁住，下一轮改动就很容易退化成"看着能点、点了没反应"。
//
// 手法：最小 DOM 桩 + **真加载** lib/ui/ui-canvas.js 与 lib/ui/ui-view2.js。
//   桩里实现了 getBoundingClientRect（按 style 里的 pin 算），所以拖动/吸附是
//   真的按几何算出来的，不是"假装触发了一下"。
//
// 跑法：node tools/test-ui-v2-view.cjs
'use strict'

var fs = require('fs')
var path = require('path')
var WS = path.join(__dirname, '..')

var pass = 0
var fail = 0
function ok(c, m) {
  if (c) { pass++; console.log('  ✓ ' + m) } else { fail++; console.log('  ✗ ' + m) }
}
function eq(a, b, m) {
  if (a === b) ok(true, m)
  else ok(false, m + '（实际 ' + show(a) + '，期望 ' + show(b) + '）')
}
function show(v) {
  if (v && v.tagName) return '<' + v.tagName + '>'
  try { return JSON.stringify(v) } catch (_) { return String(v) }
}
function G(t) { console.log('\n' + t) }
function hasClass(el, c) {
  return String((el && el.getAttribute && el.getAttribute('class')) || '')
    .split(/\s+/).indexOf(c) >= 0
}

// ══════════════════════════════════════════════════════════════════════
// 一、最小 DOM 桩
//   · innerHTML 会**真的**把渲染器吐的 HTML 解析成树（data-ui-path 才找得到）
//   · getBoundingClientRect 按 style 里的 pin 算（拖动/吸附要有几何）
//   · fire 会向上冒泡，最后落到 document 监听（视图的 pointermove/pointerup 在 document 上）
// ══════════════════════════════════════════════════════════════════════
var docListeners = []
var VOID_TAGS = { img: 1, input: 1, br: 1, hr: 1, option: 1, textarea: 1 }

function Style(el) { this._el = el; this._css = '' }
Object.defineProperty(Style.prototype, 'cssText', {
  get: function () { return this._css },
  set: function (v) {
    this._css = String(v == null ? '' : v)
    this._el.setAttribute('style', this._css)
  }
})
Style.prototype.setProperty = function (k, v) {
  this._css += ';' + k + ':' + v
  this._el.setAttribute('style', this._css)
}
Style.prototype.getPropertyValue = function (k) {
  var m = this._css.match(new RegExp('(?:^|;)\\s*' + k + '\\s*:\\s*([^;]+)'))
  return m ? m[1].trim() : ''
}
Style.prototype.removeProperty = function () {}

function El(tag) {
  this.tagName = String(tag || 'div').toUpperCase()
  this.attrs = {}
  this.children = []
  this.parentNode = null
  this._text = ''
  this._html = ''
  this._listeners = {}
  this.style = new Style(this)
  this.value = ''
  this.checked = false
  this.disabled = false
  this.selected = false
  this._focused = false
  this.clientWidth = 0
  this.clientHeight = 0
  this.scrollLeft = 0
  this.scrollTop = 0
  this._stop = false
}

El.prototype.setAttribute = function (k, v) { this.attrs[String(k)] = String(v) }
El.prototype.getAttribute = function (k) {
  return Object.prototype.hasOwnProperty.call(this.attrs, String(k)) ? this.attrs[String(k)] : null
}
El.prototype.removeAttribute = function (k) { delete this.attrs[String(k)] }
El.prototype.hasAttribute = function (k) {
  return Object.prototype.hasOwnProperty.call(this.attrs, String(k))
}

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

Object.defineProperty(El.prototype, 'textContent', {
  get: function () {
    var s = this._text || ''
    for (var i = 0; i < this.children.length; i++) s += this.children[i].textContent
    return s
  },
  set: function (v) {
    this._text = String(v == null ? '' : v)
    this.children = []
  }
})

function decodeEnt(s) {
  return String(s == null ? '' : s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

function parseAttrs(el, src) {
  var re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*"([^"]*)"|\s*=\s*'([^']*)'|\s*=\s*([^\s"'>]+))?/g
  var m
  while ((m = re.exec(String(src || '')))) {
    var k = m[1].toLowerCase()
    var v = m[2] != null ? m[2] : (m[3] != null ? m[3] : (m[4] != null ? m[4] : ''))
    v = decodeEnt(v)
    if (k === 'style') el.style.cssText = v
    else el.setAttribute(k, v)
  }
}

function parseHtmlInto(host, html) {
  var stack = [host]
  var re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/g
  var m
  while ((m = re.exec(String(html || '')))) {
    if (m[5] != null) {
      if (m[5].trim()) stack[stack.length - 1]._text += decodeEnt(m[5])
      continue
    }
    if (m[1] === '/') {
      if (stack.length > 1) stack.pop()
      continue
    }
    var tag = m[2].toLowerCase()
    var el = new El(tag)
    parseAttrs(el, m[3] || '')
    stack[stack.length - 1].appendChild(el)
    if (!m[4] && !VOID_TAGS[tag]) stack.push(el)
  }
}

Object.defineProperty(El.prototype, 'innerHTML', {
  get: function () { return this._html },
  set: function (v) {
    this._html = String(v == null ? '' : v)
    this.children = []
    this._text = ''
    parseHtmlInto(this, this._html)
  }
})

// 选择器：支持「复合选择器 + 后代组合」（如 .ccv2-pages [data-ccv2-page]、
//   .ccv2-fld[data-ccv2-fld="text"]、style#x）。够这份测试用，不追求完整 CSS。
function matchSimple(el, sel) {
  if (!el || !el.getAttribute) return false
  var tokens = String(sel).match(/\[[^\]]+\]|[.#]?[A-Za-z][\w-]*|\*/g)
  if (!tokens || !tokens.length) return false
  for (var i = 0; i < tokens.length; i++) {
    var t = tokens[i]
    if (t.charAt(0) === '[') {
      var m = t.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/)
      if (!m) return false
      var v = el.getAttribute(m[1])
      if (m[2] == null) { if (v == null) return false }
      else if (v !== m[2]) return false
    } else if (t.charAt(0) === '.') {
      if (!hasClass(el, t.slice(1))) return false
    } else if (t.charAt(0) === '#') {
      if (el.getAttribute('id') !== t.slice(1)) return false
    } else if (t === '*') {
      continue
    } else if (el.tagName !== t.toUpperCase()) {
      return false
    }
  }
  return true
}
function selMatch(el, sel) {
  var parts = String(sel).trim().split(/\s+/).filter(function (x) { return !!x })
  if (!parts.length) return false
  if (!matchSimple(el, parts[parts.length - 1])) return false
  var i = parts.length - 2
  var n = el.parentNode
  while (i >= 0 && n) {
    if (matchSimple(n, parts[i])) i--
    n = n.parentNode
  }
  return i < 0
}

El.prototype.querySelectorAll = function (sel) {
  var out = []
  function walk(node) {
    for (var i = 0; i < node.children.length; i++) {
      var c = node.children[i]
      if (selMatch(c, sel)) out.push(c)
      walk(c)
    }
  }
  walk(this)
  return out
}
El.prototype.querySelector = function (sel) {
  var list = this.querySelectorAll(sel)
  return list.length ? list[0] : null
}
El.prototype.closest = function (sel) {
  var n = this
  while (n) {
    if (n.getAttribute && selMatch(n, sel)) return n
    n = n.parentNode
  }
  return null
}

El.prototype.addEventListener = function (t, fn) {
  ;(this._listeners[t] = this._listeners[t] || []).push(fn)
}
El.prototype.removeEventListener = function (t, fn) {
  var a = this._listeners[t]
  if (!a) return
  var i = a.indexOf(fn)
  if (i >= 0) a.splice(i, 1)
}
El.prototype.fire = function (type, extra) {
  var ev = extra || {}
  if (!ev.target) ev.target = this
  if (!ev.preventDefault) ev.preventDefault = function () { this.defaultPrevented = true }
  if (!ev.stopPropagation) ev.stopPropagation = function () { this._stop = true }
  var node = this
  while (node) {
    var arr = (node._listeners && node._listeners[type]) || []
    var copy = arr.slice()
    for (var i = 0; i < copy.length; i++) {
      copy[i].call(node, ev)
      if (ev._stop) return ev
    }
    node = node.parentNode
  }
  var dl = docListeners.slice()
  for (var j = 0; j < dl.length; j++) {
    if (dl[j].type === type) {
      dl[j].fn(ev)
      if (ev._stop) return ev
    }
  }
  return ev
}
El.prototype.focus = function () {
  docEl.activeElement = this
  this._focused = true
  this.fire('focusin', { target: this })
}
El.prototype.blur = function () {
  if (docEl.activeElement === this) docEl.activeElement = null
  this._focused = false
  this.fire('blur', { target: this })
}
El.prototype.setSelectionRange = function (a, b) {
  this.selectionStart = a
  this.selectionEnd = b
}
El.prototype.scrollIntoView = function () {}
El.prototype.dispatchEvent = function (ev) {
  var list = docListeners.slice()
  for (var i = 0; i < list.length; i++) {
    if (list[i].type === (ev && ev.type)) list[i].fn(ev)
  }
  return true
}

// ── 几何：按 style 里的 pin 算（与渲染器输出一致）─────────────────────
// 一个 style 属性里的同名声明，**后写的赢**（CSS 级联）——所以取最后一次匹配。
// 渲染器就是这么拼的：控件自身样式在前，pin 的定位/尺寸追加在后。
function styleNum(css, key) {
  var re = new RegExp('(?:^|;)\\s*' + key + '\\s*:\\s*(-?[\\d.]+)px', 'g')
  var m = null
  var last = null
  while ((m = re.exec(String(css || '')))) last = m
  return last ? parseFloat(last[1]) : null
}
function stylePad(css) {
  var out = { l: 0, t: 0, r: 0, b: 0 }
  var re = /(?:^|;)\s*padding\s*:\s*([^;]+)/g
  var m = null
  var last = null
  while ((m = re.exec(String(css || '')))) last = m
  if (last) {
    var parts = last[1].trim().split(/\s+/).map(function (x) { var n = parseFloat(x); return isFinite(n) ? n : 0 })
    if (parts.length === 1) out.l = out.t = out.r = out.b = parts[0]
    else if (parts.length === 2) { out.t = out.b = parts[0]; out.l = out.r = parts[1] }
    else if (parts.length === 3) { out.t = parts[0]; out.l = out.r = parts[1]; out.b = parts[2] }
    else { out.t = parts[0]; out.r = parts[1]; out.b = parts[2]; out.l = parts[3] }
  }
  ;['left', 'right', 'top', 'bottom'].forEach(function (k) {
    var re2 = new RegExp('(?:^|;)\\s*padding-' + k + '\\s*:\\s*([\\d.]+)px', 'g')
    var mm = null
    var ml = null
    while ((mm = re2.exec(String(css || '')))) ml = mm
    if (ml) out[k.charAt(0)] = parseFloat(ml[1])
  })
  return out
}
function contentOrigin(parent) {
  if (!parent) return { x: 0, y: 0, w: 0, h: 0 }
  var r = layoutRect(parent)
  var pad = stylePad((parent.getAttribute && parent.getAttribute('style')) || '')
  return {
    x: r.x + pad.l,
    y: r.y + pad.t,
    w: Math.max(0, r.w - pad.l - pad.r),
    h: Math.max(0, r.h - pad.t - pad.b)
  }
}
function layoutRect(el) {
  if (!el || !el.getAttribute) return { x: 0, y: 0, w: 0, h: 0 }
  var css = el.getAttribute('style') || ''
  var w = styleNum(css, 'width')
  var h = styleNum(css, 'height')
  var left = styleNum(css, 'left')
  var top = styleNum(css, 'top')
  if (/position\s*:\s*absolute/.test(css)) {
    var base = contentOrigin(el.parentNode)
    var x = base.x + (left || 0)
    var y = base.y + (top || 0)
    if (/translate\(-50%,\s*-50%\)/.test(css)) { x -= (w || 0) / 2; y -= (h || 0) / 2 }
    else if (/translateX\(-50%\)/.test(css)) x -= (w || 0) / 2
    else if (/translateY\(-50%\)/.test(css)) y -= (h || 0) / 2
    return { x: x, y: y, w: w || 0, h: h || 0 }
  }
  if (el.getAttribute('data-ui-screen')) return { x: 0, y: 0, w: w || 400, h: h || 900 }
  if (el.getAttribute('data-ui-path') === 'root') {
    var sr = layoutRect(el.parentNode)
    return { x: 0, y: 0, w: sr.w || 400, h: sr.h || 900 }
  }
  if (w != null && h != null) return { x: left || 0, y: top || 0, w: w, h: h }
  // 流式：父内容区 + 之前的非定位兄弟高度 + gap
  var origin = contentOrigin(el.parentNode)
  var pcss = el.parentNode ? (el.parentNode.getAttribute('style') || '') : ''
  var gm = pcss.match(/(?:^|;)\s*gap\s*:\s*([\d.]+)px/)
  var gap = gm ? parseFloat(gm[1]) : 0
  var y2 = origin.y
  var sibs = (el.parentNode && el.parentNode.children) || []
  for (var i = 0; i < sibs.length; i++) {
    var s = sibs[i]
    if (s === el) break
    if (!s.getAttribute) continue
    if (/position\s*:\s*absolute/.test(s.getAttribute('style') || '')) continue
    y2 += layoutRect(s).h + gap
  }
  return { x: origin.x, y: y2, w: w != null ? w : origin.w, h: h != null ? h : 32 }
}
El.prototype.getBoundingClientRect = function () {
  var r = layoutRect(this)
  return { left: r.x, top: r.y, width: r.w, height: r.h, right: r.x + r.w, bottom: r.y + r.h }
}

// ── document / window ────────────────────────────────────────────────
var docEl = {
  head: new El('head'),
  body: new El('body'),
  activeElement: null,
  createElement: function (t) { return new El(t) },
  getElementById: function (id) {
    var list = docEl.head.children
    for (var i = 0; i < list.length; i++) {
      if (list[i].getAttribute('id') === id) return list[i]
    }
    return null
  },
  addEventListener: function (t, fn) { docListeners.push({ type: t, fn: fn }) },
  removeEventListener: function (t, fn) {
    for (var i = 0; i < docListeners.length; i++) {
      if (docListeners[i].type === t && docListeners[i].fn === fn) { docListeners.splice(i, 1); return }
    }
  },
  dispatchEvent: function (ev) {
    var list = docListeners.slice()
    for (var i = 0; i < list.length; i++) if (list[i].type === ev.type) list[i].fn(ev)
    return true
  }
}

var winListeners = []
var win = {
  document: docEl,
  addEventListener: function (t, fn) { winListeners.push({ type: t, fn: fn }) },
  removeEventListener: function (t, fn) {
    for (var i = 0; i < winListeners.length; i++) {
      if (winListeners[i].type === t && winListeners[i].fn === fn) { winListeners.splice(i, 1); return }
    }
  }
}

global.window = win
global.document = docEl
try {
  global.navigator = { clipboard: { writeText: function () {} } }
} catch (_) {
  // 新版 Node 的 global.navigator 只有 getter —— 视图不依赖它，忽略即可
}

function mkEv(extra) {
  var e = {
    defaultPrevented: false,
    preventDefault: function () { this.defaultPrevented = true },
    stopPropagation: function () { this._stop = true }
  }
  if (extra) for (var k in extra) e[k] = extra[k]
  return e
}
function fireDoc(type, extra) {
  var ev = mkEv(extra)
  var list = docListeners.slice()
  for (var i = 0; i < list.length; i++) if (list[i].type === type) list[i].fn(ev)
  return ev
}
function q(sel, root) { return (root || docEl.body).querySelector(sel) }
function qa(sel, root) { return (root || docEl.body).querySelectorAll(sel) }

// ══════════════════════════════════════════════════════════════════════
// 二、真加载渲染器 + 真加载新视图（先红：视图还没写）
// ══════════════════════════════════════════════════════════════════════
var VIEW_FILE = path.join(WS, 'lib', 'ui', 'ui-view2.js')
var viewSrc = ''
try {
  viewSrc = fs.readFileSync(VIEW_FILE, 'utf8')
} catch (e) {
  console.log('✗ 读不到 lib/ui/ui-view2.js：' + ((e && e.message) || e))
  console.log('（视图还没写 → 这份回归当前是红的，符合「先红后绿」）')
  process.exit(1)
}

var canvasMod = { exports: {} }
new Function('module', 'exports', 'window',
  fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-canvas.js'), 'utf8'))(canvasMod, canvasMod.exports, win)
var U = win.__ccvUi
ok(!!U && typeof U.renderScreen === 'function', '渲染器已加载（window.__ccvUi.renderScreen 存在）')

var viewMod = { exports: {} }
new Function('module', 'exports', 'window', viewSrc)(viewMod, viewMod.exports, win)
var V2 = win.__ccvUi2

// ══════════════════════════════════════════════════════════════════════
// 三、页面样本 + 挂载器
// ══════════════════════════════════════════════════════════════════════
function mkPageList() {
  return [
    { id: 'p-a', name: '设置页', size: [400, 900], platform: 'web', paper: 'light' },
    { id: 'p-b', name: '详情页', size: null, platform: null, paper: 'light' }
  ]
}
function mkPage() {
  return {
    id: 'p-a', name: '设置页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 0, gap: 12, children: [
        { type: 'text', id: 'title', text: '设置', size: 22, weight: 700 },
        {
          type: 'card', id: 'c1', pin: { left: 24, top: 120, w: 160, h: 80 }, children: [
            { type: 'text', id: 'ct', text: '卡片标题', size: 14 }
          ]
        },
        { type: 'button', id: 'b1', text: '取消', pin: { left: 24, top: 300, w: 160, h: 44 } },
        { type: 'button', id: 'b2', text: '保存设置', pin: { left: 24, top: 240, w: 120, h: 44 } }
      ]
    }
  }
}

function mountView(withBar, custom) {
  var host = new El('div')
  host.clientWidth = 1200
  host.clientHeight = 900
  docEl.body.appendChild(host)
  var calls = {
    patch: [], replace: [], nav: [], create: [], rename: [], del: [],
    reorder: [], export: [], dirty: [], dup: [], menu: [], projSlot: []
  }
  var view = V2.mount(host, {
    project: { name: '远程插件', size: [400, 900], platform: 'web' },
    pages: (custom && custom.pages) || mkPageList(),
    page: (custom && custom.page) || mkPage(),
    // 关键接缝（2026-11-28）：视图在表头最左侧留 .ccv2-projslot，建好后调它，
    //   客户端把自己的项目选择器 DOM 塞进去（这里用假节点证明调用与位置）
    renderProjectBar: withBar === false ? null : function (slotEl) {
      calls.projSlot.push(slotEl)
      var fake = new El('span')
      fake.setAttribute('data-fake-proj', '1')
      fake.textContent = '远程插件'
      slotEl.appendChild(fake)
    },
    callbacks: {
      onMenuOpen: function (kind) { calls.menu.push(kind) },
      onPatch: function (ops) { calls.patch.push(ops) },
      onReplace: function (spec) { calls.replace.push(spec) },
      onNavigate: function (id) { calls.nav.push(id) },
      onCreatePage: function () { calls.create.push(1) },
      onRenamePage: function (id, name) { calls.rename.push([id, name]) },
      onDeletePage: function (id) { calls.del.push(id) },
      onReorderPages: function (ids) { calls.reorder.push(ids) },
      onExport: function (f) { calls.export.push(f) },
      onDirtyChange: function (b) { calls.dirty.push(b) },
      onDuplicatePage: function (id) { calls.dup.push(id) }
    }
  })
  return {
    host: host,
    view: view,
    calls: calls,
    slot: calls.projSlot.length ? calls.projSlot[0] : null,
    root: host.querySelector('.ccv2'),
    frame: host.querySelector('.ccv2-frame')
  }
}

function elOf(pathStr, frame) {
  return (frame || q('.ccv2-frame')).querySelector('[data-ui-path="' + pathStr + '"]')
}

// ── ⑬ 预览模式的夹具：一页里放齐「带 go 的按钮 / 开关 / 输入框 / 不可交互的徽标」
//   第二页名字就叫「详情页」，按钮写 on:{click:'go:详情页'} —— 只有按页面 name
//   找 pageId 才能跳对，锁死"拿名字直接当 id"这类错法。
function mkPreviewPage() {
  return {
    id: 'p-a', name: '设置页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 0, gap: 12, children: [
        { type: 'text', id: 'ptitle', text: '账户设置', size: 22, weight: 700 },
        { type: 'input', id: 'mail', label: '邮箱', value: 'alice@example.com' },
        { type: 'switch', id: 'auto', label: '自动保存', on: false },
        { type: 'badge', id: 'badge', text: 'NEW', pin: { left: 24, top: 360, w: 52, h: 20 } },
        {
          type: 'button', id: 'go', text: '去详情页', variant: 'primary',
          on: { click: 'go:详情页' }, pin: { left: 24, top: 410, w: 160, h: 44 }
        },
        {
          type: 'button', id: 'plain', text: '普通按钮', variant: 'ghost',
          pin: { left: 24, top: 470, w: 160, h: 44 }
        },
        {
          type: 'button', id: 'gone', text: '去不存在页', variant: 'ghost',
          on: { click: 'go:不存在的页' }, pin: { left: 24, top: 530, w: 160, h: 44 }
        },
        { type: 'text', id: 'tip', text: '点上面按钮试试', pin: { left: 24, top: 590, w: 220, h: 24 } }
      ]
    }
  }
}
function mkPreviewPages() {
  return [
    { id: 'p-a', name: '设置页', size: [400, 900], platform: 'web', paper: 'light' },
    { id: 'p-b', name: '详情页', size: null, platform: null, paper: 'light' }
  ]
}

function clickCanvas(ctx, pathStr, extra) {
  var el = elOf(pathStr, ctx.frame)
  if (!el) return null
  var r = el.getBoundingClientRect()
  var ev = mkEv({
    button: 0,
    clientX: r.left + Math.max(1, r.width / 2),
    clientY: r.top + Math.max(1, r.height / 2)
  })
  if (extra) for (var k in extra) ev[k] = extra[k]
  el.fire('pointerdown', ev)
  return ev
}
function lastPatch(ctx) {
  return ctx.calls.patch.length ? ctx.calls.patch[ctx.calls.patch.length - 1] : null
}
function lastOp(ctx, suffix) {
  var ops = lastPatch(ctx) || []
  for (var i = ops.length - 1; i >= 0; i--) {
    if (!suffix || String(ops[i].path).slice(-suffix.length) === suffix) return ops[i]
  }
  return null
}
function pageRow(id) { return q('[data-ccv2-page="' + id + '"]') }
// 安全访问器：断言失败时不该让整份测试崩在 null 上（崩了就看不到后面几组结果）
function safeRow(id) { return pageRow(id) || new El('div') }
function fireOn(el, type, extra) {
  if (el && el.fire) el.fire(type, extra || {})
  return el
}
function txt(el) { return el && el.textContent ? el.textContent : '' }
// 属性安全访问器：元素不存在时返回 null，断言失败也不会让整份测试崩掉
function attrOf(el, name) { return el && el.getAttribute ? el.getAttribute(name) : null }

// ══════════════════════════════════════════════════════════════════════
// 四、13 组断言
// ══════════════════════════════════════════════════════════════════════
var ctx = mountView()

// ── ① mount 之后：一排表头 / 三栏 / 页面列表 / 图层树 / 画布 ─────────
G('① 挂载契约与三栏骨架（顶栏只有一排）')
ok(!!V2 && typeof V2.mount === 'function' && typeof V2.destroy === 'function' &&
  typeof V2.refresh === 'function', 'window.__ccvUi2 暴露 mount / destroy / refresh')
ok(/^v2-\d{4}-\d{2}-\d{2}$/.test(String(V2.VIEW2_VERSION || '')), 'VIEW2_VERSION 形如 v2-YYYY-MM-DD（' + V2.VIEW2_VERSION + '）')
ok(!!ctx.root, 'mount 在容器里建出 .ccv2 根节点')
eq(qa('.ccv2-head').length, 1, '表头只有一排（DOM 里只有一个 .ccv2-head）')
ok(!q('.ccv2-zoombar'), '原来那一整排缩放条已删除（DOM 里没有 .ccv2-zoombar）')
ok(!!q('.ccv2-projslot'), '表头最左侧留出客户端项目栏空槽 .ccv2-projslot')
ok(ctx.calls.projSlot.length === 1, 'renderProjectBar(slotEl) 被调用一次（实际 ' + ctx.calls.projSlot.length + ' 次）')
ok(!!q('.ccv2-projslot [data-fake-proj]'), '槽里装着客户端塞进来的项目选择器节点')
ok(!q('.ccv2-title'), '客户端接管左侧后，视图不再画第二份项目名/页数')
ok(!!q('.ccv2-left') && !!q('.ccv2-center') && !!q('.ccv2-right'), '三栏都在（左 / 中 / 右）')
eq(qa('.ccv2-pages [data-ccv2-page]').length, 2, '左栏页面列表项数 = pages.length')
ok(hasClass(pageRow('p-a'), 'is-active'), '当前页在列表里高亮')
ok(qa('.ccv2-lrow').length >= 6, '图层树列出根 + 全部节点（' + qa('.ccv2-lrow').length + ' 行）')
ok(!!elOf('root.c1', ctx.frame) && !!elOf('root.title', ctx.frame), '画布用 ui-canvas 渲染出了节点（data-ui-path 就位）')
ok(!!q('.ccv2-fld[data-ccv2-fld="page.name"]'), '未选中时右栏显示「页面」属性面板（不是空白态）')
eq(txt(q('.ccv2-save')), '已保存', '保存状态初始为「已保存」')
eq(q('.ccv2-save') && q('.ccv2-save').getAttribute('data-state'), 'saved', '保存圆点初始 data-state=saved')
ok(!!q('.ccv2-save') && !!q('.ccv2-save').querySelector('.ccv2-dot'), '保存状态画成一个小圆点（.ccv2-dot）')
ok(qa('.ccv2-zoom').length === 1, '缩放只剩一个下拉触发按钮（不再铺开 5 个）')
ok(qa('.ccv2-zoommenu .ccv2-zoomit').length === 5, '下拉菜单里有 25/50/100/200/适应宽度 五个选项')
ok(!!q('.ccv2-zoommenu[hidden]') || q('.ccv2-zoommenu').hasAttribute('hidden'), '下拉默认收起（不占位置）')
fireOn(q('[data-zoom-trigger]'), 'click')
ok(!q('.ccv2-zoommenu').hasAttribute('hidden'), '点一下才展开比例清单')
fireOn(q('[data-zoom-trigger]'), 'click')
ok(q('.ccv2-zoommenu').hasAttribute('hidden'), '再点一下收起（Esc/点别处也会收）')

// ── ①·补 图标化按钮：导出 / 撤销 / 重做 + 导出菜单 ────────────────────
G('①·补 图标按钮（导出/撤销/重做）+ 导出菜单（点别处/Esc 收起）')
ctx.calls.menu.length = 0
var expBtn = q('[data-ccv2-act="export"]')
ok(!!expBtn, '导出是图标按钮（data-ccv2-act=export）')
eq(expBtn && expBtn.getAttribute('aria-label'), '导出', '导出按钮有 aria-label=导出')
ok(/导出/.test(String(expBtn && expBtn.getAttribute('title'))), '导出按钮 title 说明用途')
var expMenu = q('[data-ccv2-menu="export"]')
ok(!!expMenu, '导出菜单挂在表头里（不会撑出第二排）')
ok(expMenu && expMenu.hasAttribute('hidden'), '导出菜单默认收起')
fireOn(expBtn, 'click')
ok(expMenu && !expMenu.hasAttribute('hidden'), '点 ⇩ 展开导出菜单')
eq(qa('[data-ccv2-menu="export"] .ccv2-menuit').length, 2, '导出菜单两项（导出 JSON / 导出 HTML）')
eq(JSON.stringify(ctx.calls.menu), JSON.stringify(['export']), '开导出菜单会通知客户端（菜单互斥用）')
fireOn(q('[data-ccv2-act="export-json"]'), 'click')
eq(JSON.stringify(ctx.calls.export), JSON.stringify(['json']), '点「导出 JSON」→ onExport(json)')
ok(expMenu && expMenu.hasAttribute('hidden'), '选完自动收起')
ctx.calls.export.length = 0
fireOn(expBtn, 'click'); fireDoc('click')
ok(expMenu && expMenu.hasAttribute('hidden'), '点别处收起导出菜单')
fireOn(expBtn, 'click'); fireDoc('keydown', { key: 'Escape' })
ok(expMenu && expMenu.hasAttribute('hidden'), 'Esc 收起导出菜单')
fireOn(q('[data-zoom-trigger]'), 'click')
ok(!q('.ccv2-zoommenu').hasAttribute('hidden'), '缩放下拉展开')
fireOn(expBtn, 'click')
ok(q('.ccv2-zoommenu').hasAttribute('hidden'), '开导出菜单时缩放下拉自动收起（两个菜单互斥）')
fireOn(q('[data-zoom-trigger]'), 'click')
ok(expMenu && expMenu.hasAttribute('hidden'), '开缩放下拉时导出菜单自动收起')
fireDoc('click')
var undoBtn = q('[data-ccv2-act="undo"]')
var redoBtn = q('[data-ccv2-act="redo"]')
ok(!!undoBtn && !!redoBtn, '撤销/重做是图标按钮（data-ccv2-act=undo/redo）')
eq(undoBtn && undoBtn.getAttribute('aria-label'), '撤销', '撤销按钮有 aria-label=撤销')
eq(undoBtn && undoBtn.getAttribute('title'), '撤销（Ctrl+Z）', '撤销按钮 title 带快捷键')
eq(redoBtn && redoBtn.getAttribute('aria-label'), '重做', '重做按钮有 aria-label=重做')
eq(undoBtn && undoBtn.disabled, true, '撤销初始 disabled')
eq(redoBtn && redoBtn.disabled, true, '重做初始 disabled')
ok(hasClass(undoBtn, 'ccv2-iconbtn'), '图标按钮用 .ccv2-iconbtn')

// ── ② 页面列表点一下 → onNavigate（再 refresh 换内容）────────────────
G('② 切页：点页面项 → onNavigate；refresh 换页内容')
fireOn(safeRow('p-b').querySelector('.ccv2-page-name'), 'click')
eq(JSON.stringify(ctx.calls.nav), JSON.stringify(['p-b']), 'onNavigate 收到 p-b')
ok(hasClass(pageRow('p-b'), 'is-active') && !hasClass(pageRow('p-a'), 'is-active'), '页面高亮跟着换')
var pageB = mkPage()
pageB.id = 'p-b'
pageB.name = '详情页'
pageB.root = {
  type: 'col', id: 'root', pad: 0, gap: 10, children: [
    { type: 'text', id: 'dh', text: '详情页标题', size: 20 },
    { type: 'divider', id: 'dv' }
  ]
}
ok(ctx.view.refresh(pageB) === true, 'view.refresh(nextPage) 返回 true')
eq(txt(elOf('root.dh', ctx.frame)), '详情页标题', 'refresh 后画布换成新页内容')
eq(qa('.ccv2-lrow').length, 3, '图层树跟着变成新页的 3 行（根 + 2 节点）')
// 回到 p-a 继续后面的用例
ctx.view.refresh(mkPage())
eq(txt(elOf('root.title', ctx.frame)), '设置', 'refresh 回 p-a 后画布恢复')

// ── ③ 选中：单击 / 加选 / 取消 / 手柄 / 尺寸标注 / 属性面板 ───────────
G('③ 选中：选中框 + 8 向手柄 + 尺寸标注 + 属性面板')
clickCanvas(ctx, 'root.title')
eq(qa('.ccv2-sel').length, 1, '单击画布元素 → 出现 1 个选中框')
eq(qa('.ccv2-h').length, 8, '选中框上有 8 个手柄')
var sizeTxt = txt(q('.ccv2-size'))
ok(/^\d+ × \d+$/.test(sizeTxt), '显示尺寸标注（' + sizeTxt + '）')
var fldText = q('.ccv2-fld[data-ccv2-fld="text"]')
ok(!!fldText, '属性面板出现「文字」字段（text 控件的字段表来自 ui-canvas）')
eq(txt(fldText && fldText.querySelector('label')), '文字', '字段名是「文字」')
eq(fldText && fldText.querySelector('input') ? fldText.querySelector('input').value : null,
  '设置', '字段初值 = 节点当前值')
ok(/位置与尺寸/.test(txt(q('.ccv2-right'))), '属性分「位置与尺寸」组')
ok(/外观/.test(txt(q('.ccv2-right'))), '属性分「外观」组')
clickCanvas(ctx, 'root.c1', { shiftKey: true })
eq(qa('.ccv2-sel').length, 2, 'Shift 点第二个元素 → 加选（2 个选中框）')
ctx.frame.fire('pointerdown', mkEv({ button: 0, clientX: 5, clientY: 5 }))
fireDoc('pointerup')
eq(qa('.ccv2-sel').length, 0, '点空白 → 取消选中')

// ── ④ 改属性：回车提交 → onPatch，op.path 正确 ──────────────────────
G('④ 属性面板回车 → onPatch（op.path 精确）')
clickCanvas(ctx, 'root.title')
var inpText = q('.ccv2-fld[data-ccv2-fld="text"] input') || new El('input')
inpText.value = '设置页标题'
inpText.fire('keydown', mkEv({ key: 'Enter' }))
var opText = lastOp(ctx, '.text')
ok(!!opText, 'onPatch 被调用，且带 .text 的 op')
eq(opText && opText.path, 'root.children[0].text', 'op.path = root.children[0].text')
eq(opText && opText.value, '设置页标题', 'op.value = 新文字')
eq(txt(elOf('root.title', ctx.frame)), '设置页标题', '画布真的重绘成新文字')
eq(txt(q('.ccv2-page-name')), '设置页', '页面名没被误改')
ok(ctx.calls.dirty.indexOf(true) >= 0, '第一次改动后 onDirtyChange(true) 被调用')
eq(txt(q('.ccv2-save')), '未保存', '表头切到「未保存」')
eq(q('.ccv2-save').getAttribute('data-state'), 'dirty', '有未保存改动时保存圆点 data-state=dirty（变色）')
ok(/未保存/.test(String(q('.ccv2-save').getAttribute('title'))), '圆点悬停 title 说「未保存」')
var inpW = q('.ccv2-fld[data-ccv2-fld="pin.w"] input') || new El('input')
ok(!!q('.ccv2-fld[data-ccv2-fld="pin.w"] input'), '位置与尺寸里有「宽」字段')
inpW.value = '200'
inpW.fire('keydown', mkEv({ key: 'Enter' }))
var opW = lastOp(ctx, '.pin')
ok(!!opW && opW.value && opW.value.w === 200, '改宽 → onPatch 写整份 pin（w=200）')

// ── ④·补 保存圆点：dirty / saving / error / saved 四种状态 ───────────
G('④·补 保存状态圆点：dirty / saving / error / saved')
var saveDot = q('.ccv2-save')
ok(hasClass(saveDot, 'ccv2-save') && !!saveDot.querySelector('.ccv2-dot'), '保存状态是一个圆点（内含 .ccv2-dot）')
ctx.view.setSaveState('saving')
eq(saveDot.getAttribute('data-state'), 'saving', 'setSaveState(saving) → data-state=saving（保存中）')
ok(/保存中/.test(String(saveDot.getAttribute('title'))), 'title 说「保存中…」')
ctx.view.setSaveState('error')
eq(saveDot.getAttribute('data-state'), 'error', 'setSaveState(error) → data-state=error（失败）')
ok(/失败/.test(String(saveDot.getAttribute('title'))), 'title 说「保存失败」')
ctx.view.setSaveState('saved')
eq(saveDot.getAttribute('data-state'), 'saved', 'setSaveState(saved) → data-state=saved')
eq(txt(saveDot), '已保存', '圆点的可读文字跟着回到「已保存」')
ctx.view.setSaveState('')
eq(saveDot.getAttribute('data-state'), 'dirty', '清掉外部状态后回到视图自己的 dirty')

// ── ④·补 双击改字：Enter 换行 / Esc 结束 / 失焦提交 ──────────────────
G('④·补 双击改字（就地编辑）')
fireOn(elOf('root.title', ctx.frame), 'dblclick')
var ed = q('.ccv2-edit')
ok(!!ed, '双击文字 → 就地编辑框出现')
if (ed) {
  ed.value = '两行'
  ed.fire('keydown', mkEv({ key: 'Enter' }))
  eq(ed.value, '两行\n', 'Enter = 换行（不提交）')
  ed.value = '设置页标题2'
  ed.fire('keydown', mkEv({ key: 'Escape' }))
}
eq(txt(elOf('root.title', ctx.frame)), '设置页标题2', 'Esc 结束 → 文字写回画布')
var opEd = lastOp(ctx, '.text')
eq(opEd && opEd.value, '设置页标题2', '就地编辑也走 onPatch（.text）')
fireDoc('keydown', { key: 'z', ctrlKey: true })
eq(txt(elOf('root.title', ctx.frame)), '设置页标题', '撤销就地编辑后回到上一步文字')

// ── ⑤ 拖动 + 吸附：参考线 .snap + 距离数值 + pin op ──────────────────
G('⑤ 拖动吸附：红色参考线 + 距离 + 松手提交 pin')
clickCanvas(ctx, 'root.b2')
var beforePatch = ctx.calls.patch.length
var b2El = elOf('root.b2', ctx.frame) || new El('div')
var start = b2El.getBoundingClientRect()
var startX = start.left + 20
var startY = start.top + 20
b2El.fire('pointerdown', mkEv({ button: 0, clientX: startX, clientY: startY }))
fireDoc('pointermove', { clientX: startX + 163, clientY: startY + 58 })
var snaps = qa('.ccv2-snap')
ok(snaps.length >= 1, '拖动时出现红色参考线（.' + 'ccv2-snap ×' + snaps.length + '）')
ok(/px|贴合/.test(txt(q('.ccv2-dist'))), '参考线带距离数值（' + (txt(q('.ccv2-dist')) || '无') + '）')
eq(ctx.calls.patch.length, beforePatch, '拖动中只本地预览，不刷 onPatch')
fireDoc('pointerup')
var opPin = lastOp(ctx, '.pin')
eq(opPin && opPin.path, 'root.children[3].pin', '松手 → pin op 的 path 是 root.children[3].pin')
eq(opPin && opPin.value && opPin.value.left, 184, '吸附到兄弟元素右缘：left = 184')
eq(opPin && opPin.value && opPin.value.top, 300, '吸附到兄弟元素上缘：top = 300')
eq(opPin && opPin.value && opPin.value.w, 120, 'pin 保留宽 120')
eq(qa('.ccv2-snap').length, 0, '松手后参考线收起')

// ── ⑤·补 Alt 拖动复制 / Delete 删除 / 8 向手柄缩放 ──────────────────
G('⑤·补 Alt 拖动复制、Delete 删除、8 向手柄缩放')
var b2b = elOf('root.b2', ctx.frame) || new El('div')
var rb2 = b2b.getBoundingClientRect()
var cnt0 = ctx.view.getPage().root.children.length
b2b.fire('pointerdown', mkEv({ button: 0, altKey: true, clientX: rb2.left + 10, clientY: rb2.top + 10 }))
fireDoc('pointermove', { clientX: rb2.left + 50, clientY: rb2.top + 30 })
fireDoc('pointerup')
eq(ctx.calls.replace.length >= 1, true, 'Alt 拖动 → onReplace（结构变化）')
eq(ctx.view.getPage().root.children.length, cnt0 + 1, 'Alt 拖动复制出一个新节点')
fireDoc('keydown', { key: 'Delete' })
eq(ctx.view.getPage().root.children.length, cnt0, 'Delete 删掉复制的节点（同样走 onReplace）')
clickCanvas(ctx, 'root.b1')
var seHandle = null
;(function () {
  var all = qa('.ccv2-h')
  for (var i = 0; i < all.length; i++) {
    if (all[i].getAttribute('data-dir') === 'se') { seHandle = all[i]; break }
  }
})()
ok(!!seHandle, '选中框右下角有 se 手柄')
fireOn(seHandle, 'pointerdown', mkEv({ button: 0, clientX: 300, clientY: 300 }))
fireDoc('pointermove', { clientX: 320, clientY: 310 })
fireDoc('pointerup')
var opRz = lastOp(ctx, '.pin')
eq(opRz && opRz.value && opRz.value.w, 180, '拖 se 手柄 → pin.w 160 → 180')
eq(opRz && opRz.value && opRz.value.h, 54, '拖 se 手柄 → pin.h 44 → 54')
// 回到 b2 收尾（⑥ 的方向键微调要作用在它身上）
clickCanvas(ctx, 'root.b2')
fireDoc('pointerup')

// ── ⑥ 方向键微调 1px / Shift 10px ───────────────────────────────────
G('⑥ 方向键微调：1px / Shift 10px')
fireDoc('keydown', { key: 'ArrowRight' })
var opN1 = lastOp(ctx, '.pin')
eq(opN1 && opN1.value && opN1.value.left, 185, '→ 右移 1px（left 184 → 185）')
fireDoc('keydown', { key: 'ArrowDown', shiftKey: true })
var opN2 = lastOp(ctx, '.pin')
eq(opN2 && opN2.value && opN2.value.top, 310, 'Shift+↓ 下移 10px（top 300 → 310）')
ok(opN2 && opN2.path === 'root.children[3].pin', '微调走的是同一个节点的 pin op')

// ── ⑦ 页面：＋页面 / 重命名 / 删除（二次确认）/ 拖拽排序 / 导出 ─────
G('⑦ 页面操作：＋页面 / 重命名 / 删除二次确认 / 排序 / 导出')
fireOn(q('[data-ccv2-act="new-page"]'), 'click')
eq(ctx.calls.create.length, 1, '＋页面 → onCreatePage 被调用')
fireOn(safeRow('p-b').querySelector('[data-ccv2-act="rename"]'), 'click')
var renInput = q('.ccv2-page-edit') || new El('input')
ok(!!q('.ccv2-page-edit'), '点 ✎ → 页面名变输入框')
renInput.value = '详情页 2'
renInput.fire('keydown', mkEv({ key: 'Enter' }))
eq(JSON.stringify(ctx.calls.rename[0]), JSON.stringify(['p-b', '详情页 2']), '回车 → onRenamePage(p-b, 新名)')
eq(txt(safeRow('p-b').querySelector('.ccv2-page-name')), '详情页 2', '页面列表名字已更新')
fireOn(safeRow('p-b').querySelector('[data-ccv2-act="del"]'), 'click')
ok(!!q('.ccv2-confirm-del'), '点删除 → 先出二次确认')
fireOn(q('.ccv2-confirm-cancel'), 'click')
eq(ctx.calls.del.length, 0, '取消确认 → 不删')
fireOn(safeRow('p-b').querySelector('[data-ccv2-act="del"]'), 'click')
fireOn(q('.ccv2-confirm-del'), 'click')
eq(JSON.stringify(ctx.calls.del), JSON.stringify(['p-b']), '确认后 → onDeletePage(p-b)')
eq(qa('.ccv2-pages [data-ccv2-page]').length, 1, '列表少一页')
ok(!!pageRow('p-a'), '保留下来的页面仍可点（' + qa('.ccv2-pages [data-ccv2-page]').length + ' 项）')
fireOn(q('[data-ccv2-act="export"]'), 'click')
fireOn(q('[data-ccv2-act="export-json"]'), 'click')
fireOn(q('[data-ccv2-act="export"]'), 'click')
fireOn(q('[data-ccv2-act="export-html"]'), 'click')
eq(JSON.stringify(ctx.calls.export), JSON.stringify(['json', 'html']), '导出菜单两项 → onExport(json) / onExport(html)')

// ── ⑧ 撤销 / 重做（Ctrl+Z / Ctrl+Y）────────────────────────────────
G('⑧ 撤销 / 重做：本地操作栈 + Ctrl+Z / Ctrl+Y')
clickCanvas(ctx, 'root.b1')
var inpB1 = q('.ccv2-fld[data-ccv2-fld="text"] input') || new El('input')
inpB1.value = '取消2'
inpB1.fire('keydown', mkEv({ key: 'Enter' }))
eq(txt(elOf('root.b1', ctx.frame)), '取消2', '改 b1 文字 → 画布已更新')
var undoBtn = q('[data-ccv2-act="undo"]')
ok(!!undoBtn && undoBtn.disabled === false, '有改动后撤销按钮可用')
fireDoc('keydown', { key: 'z', ctrlKey: true })
eq(txt(elOf('root.b1', ctx.frame)), '取消', 'Ctrl+Z → 本地 spec 回到上一步（文字变回「取消」）')
ok(ctx.calls.patch.length > 0, '撤销也通过 onPatch 告知客户端（' + ctx.calls.patch.length + ' 次 patch）')
fireDoc('keydown', { key: 'y', ctrlKey: true })
eq(txt(elOf('root.b1', ctx.frame)), '取消2', 'Ctrl+Y → 重做（文字回到「取消2」）')
fireDoc('keydown', { key: 'z', ctrlKey: true })
eq(txt(elOf('root.b1', ctx.frame)), '取消', 'Ctrl+Z 再次撤销（文字回到「取消」）')
fireDoc('keydown', { key: 'z', ctrlKey: true, shiftKey: true })
eq(txt(elOf('root.b1', ctx.frame)), '取消2', 'Ctrl+Shift+Z = 重做（文字回到「取消2」）')

// ── ⑨ 深色主题：真实 DSH token、纸面固定浅色、对比度 ≥ 4.5 ──────────
G('⑨ 深色主题：token 生效 + 纸面固定浅色 + 对比度')
ctx.view.destroy()
eq(docListeners.length, 0, 'destroy 之后 document 监听全摘掉')
eq(ctx.host.children.length, 0, 'destroy 之后容器清空')
docEl.body.setAttribute('data-ds-dark-theme', '')
var dark = mountView()
var darkRoot = dark.root
eq(darkRoot.getAttribute('data-ccv2-dark'), '1', '深色主题下根节点打上 data-ccv2-dark=1')
var styleText = ''
var sheets = docEl.head.querySelectorAll('style')
for (var si = 0; si < sheets.length; si++) styleText += sheets[si].textContent
ok(styleText.indexOf('--dsw-alias-bg-base') >= 0, '样式表用的是真实 DSH token（--dsw-alias-bg-base）')
ok(styleText.indexOf('--dsw-alias-label-primary') >= 0, '样式表用的是真实 DSH token（--dsw-alias-label-primary）')
var darkBg = extractRuleBg(styleText, 'body[data-ds-dark-theme] .ccv2')
ok(!!darkBg, '深色作用域规则存在（body[data-ds-dark-theme] .ccv2）')
ok(lum(darkBg) < 0.2, '深色下根背景不是白色（' + darkBg + '，亮度 ' + lum(darkBg).toFixed(3) + '）')
var paperBg = extractRuleBg(styleText, '.ccv2-paper[data-paper="light"]')
eq(paperBg, '#ffffff', '纸面固定浅色（.ccv2-paper[data-paper=light] 背景 #ffffff）')
ok(/--dsw-alias-label-primary\s*:\s*#1c1f23/.test(styleText), '纸面内部把 token 固定成浅色取值（浅色孤岛）')
var pairs = [
  ['#1c1f23', '#ffffff', '浅色：主文字 / 底'],
  ['#52575e', '#f7f8fa', '浅色：次文字 / 面'],
  ['#f2f4f7', '#15181d', '深色：主文字 / 底'],
  ['#aab2bb', '#1c2026', '深色：次文字 / 面'],
  ['#1c1f23', '#ffffff', '纸面浅色：控件文字 / 纸']
]
var worst = 99
pairs.forEach(function (p) {
  var c = contrast(p[0], p[1])
  if (c < worst) worst = c
  ok(c >= 4.5, p[2] + ' 对比度 ' + c.toFixed(2) + ':1 ≥ 4.5')
})
ok(worst >= 4.5, '全部文字/底色组合最低对比度 ' + worst.toFixed(2) + ':1 ≥ 4.5')

// ── ⑩ 界面语言：没有禁词、没有 md 入口；契约形状稳定 ────────────────
G('⑩ 界面语言与契约形状（无禁词、无 md 入口）')
var banned = String.fromCharCode(0x6587, 0x6863)   // 禁词用码点拼，测试文件自己也不带它
ok(viewSrc.indexOf(banned) < 0, '视图文件里没有禁词「' + banned + '」')
ok(!/\bmd\b/i.test(viewSrc) && !/markdown/i.test(viewSrc), '视图文件里没有 md / markdown 入口')
var uiText = txt(dark.root) + ' ' + txt(q('.ccv2-right'))
ok(uiText.indexOf(banned) < 0, '渲染出来的界面文字也没有禁词')
ok(viewSrc.indexOf('STYLE_ID') > 0 && viewSrc.indexOf('renderScreen') > 0,
  '样式挂载与渲染器复用都在实现里')
ok(/project/.test(viewSrc) && /pages/.test(viewSrc) && /onPatch/.test(viewSrc) && /onReplace/.test(viewSrc),
  '挂载契约里的 project / pages / onPatch / onReplace 都写进了实现')
ok(typeof dark.view.refresh === 'function', '返回的句柄带 refresh（客户端保存回包用）')
ok(typeof dark.view.destroy === 'function', '返回的句柄带 destroy')
ok(typeof dark.view.getPage === 'function', '返回的句柄带 getPage（客户端取当前编辑态）')
dark.view.destroy()
docEl.body.removeAttribute('data-ds-dark-theme')

// ── ⑪ 页面属性面板（无选中时）+ 页面复制（⧉）────────────────────────
G('⑪ 页面属性面板：名称/尺寸/平台/纸面/备注 → onReplace；⧉ → onDuplicatePage')
var extra = mountView()
function xq(sel) { return extra.host.querySelector(sel) }
function xls(sel) { return extra.host.querySelectorAll(sel) }
var xName = xq('.ccv2-fld[data-ccv2-fld="page.name"] input')
ok(!!xName, '没有选中元素时右栏显示「页面」属性（页面名输入框）')
eq(xName ? xName.value : null, '设置页', '页面名初值 = 当前页名')
ok(!!xq('.ccv2-fld[data-ccv2-fld="page.notes"] textarea'), '页面属性里有「备注」多行文本框')
var xW = xq('.ccv2-fld[data-ccv2-fld="page.w"] input')
var xH = xq('.ccv2-fld[data-ccv2-fld="page.h"] input')
ok(!!xW && !!xH && xW.value === '' && xH.value === '', '尺寸初值留空（留空 = 继承项目尺寸）')
if (xName) {
  xName.value = '设置页 改'
  xName.fire('keydown', mkEv({ key: 'Enter' }))
}
var xRep = extra.calls.replace.length ? extra.calls.replace[extra.calls.replace.length - 1] : null
ok(!!xRep && xRep.id === 'p-a' && xRep.name === '设置页 改', '改页面名 → onReplace 交来整页 spec（name 生效）')
eq(extra.calls.rename.length, 0, '页面属性改名走 replace，不再重复走 onRenamePage')
if (xW) {
  xW.value = '420'
  xW.fire('keydown', mkEv({ key: 'Enter' }))
}
xRep = extra.calls.replace.length ? extra.calls.replace[extra.calls.replace.length - 1] : null
eq(xRep && JSON.stringify(xRep.size), JSON.stringify([420, 900]), '改宽 → onReplace spec.size = [420,900]（高仍继承项目 900）')
var xPlatform = xq('.ccv2-fld[data-ccv2-fld="page.platform"] select')
ok(!!xPlatform && xPlatform.value === '', '平台初值为「继承项目」')
if (xPlatform) { xPlatform.value = 'ios'; xPlatform.fire('change') }
xRep = extra.calls.replace.length ? extra.calls.replace[extra.calls.replace.length - 1] : null
eq(xRep && xRep.platform, 'ios', '改平台 → onReplace spec.platform = ios')
var xPaper = xq('.ccv2-fld[data-ccv2-fld="page.paper"] select')
if (xPaper) { xPaper.value = 'dark'; xPaper.fire('change') }
xRep = extra.calls.replace.length ? extra.calls.replace[extra.calls.replace.length - 1] : null
eq(xRep && xRep.paper, 'dark', '改纸面 → onReplace spec.paper = dark')
eq(q('.ccv2-paper').getAttribute('data-paper'), 'dark', '纸面立刻本地生效（不等写盘回包）')
var xNotes = xq('.ccv2-fld[data-ccv2-fld="page.notes"] textarea')
if (xNotes) {
  xNotes.value = '开关默认开着\n和线上一致'
  xNotes.fire('blur')
}
xRep = extra.calls.replace.length ? extra.calls.replace[extra.calls.replace.length - 1] : null
eq(xRep && JSON.stringify(xRep.notes), JSON.stringify(['开关默认开着', '和线上一致']), '改备注 → onReplace spec.notes = 行数组')
ok(!!xq('[data-ccv2-page="p-b"] [data-ccv2-act="dup"]'), '页面行有「⧉」复制按钮')
fireOn(xq('[data-ccv2-page="p-b"] [data-ccv2-act="dup"]'), 'click')
eq(JSON.stringify(extra.calls.dup), JSON.stringify(['p-b']), '点「⧉」→ onDuplicatePage(p-b)')
// 选中元素后右栏回到元素属性；点左栏「页面」标题回到页面属性
clickCanvas(extra, 'root.title')
ok(!!xq('.ccv2-fld[data-ccv2-fld="text"]'), '选中元素 → 右栏显示元素属性')
fireOn(xq('[data-ccv2-sec="pages"]'), 'click')
ok(!!xq('.ccv2-fld[data-ccv2-fld="page.name"]'), '点左栏「页面」标题 → 右栏回到页面属性')
eq(xls('.ccv2-sel').length, 0, '点「页面」标题时顺便取消元素选中')
extra.view.destroy()

// ── ⑫ 没有 renderProjectBar 时回落；响应式断点写在样式里 ─────────────
G('⑫ 无客户端回调时回落项目名 / 900·700 两条响应式断点')
var plain = mountView(false)
ok(plain.calls.projSlot.length === 0, '没给 renderProjectBar 就不调用（不会凭空塞东西）')
eq(txt(plain.host.querySelector('.ccv2-proj')), '远程插件', '没给回调时视图自己显示项目名（回落可用）')
eq(txt(plain.host.querySelector('.ccv2-count')), '2 个页面', '没给回调时视图自己显示页数')
var cssAll = ''
var sheets2 = docEl.head.querySelectorAll('style')
for (var s2 = 0; s2 < sheets2.length; s2++) cssAll += sheets2[s2].textContent
ok(/\.ccv2-head\s*\{[^}]*height\s*:\s*42px/.test(cssAll), '表头高度锁成 42px（比原来三排省高度）')
ok(/@media\s*\(max-width:\s*900px\)/.test(cssAll), '样式里有 900px 断点（页面小字隐藏）')
ok(/\.ccv2-cap\s*\{[^}]*display\s*:\s*none/.test(cssAll), '900px 以下 .ccv2-cap（页面小字）隐藏')
ok(/@media\s*\(max-width:\s*699px\)/.test(cssAll), '样式里有 700px 断点（缩放收成图标）')
ok(/\.ccv2-zoom-label\s*\{[^}]*display\s*:\s*none/.test(cssAll), '<700px 隐藏缩放百分比文字')
ok(/\.ccv2-zoom-ico\s*\{[^}]*display\s*:\s*inline/.test(cssAll), '<700px 显示缩放图标')
ok(!!plain.host.querySelector('.ccv2-zoom-ico') && !!plain.host.querySelector('.ccv2-zoom-label'),
  '缩放按钮里同时有「百分比文字」和「图标」两份（CSS 按宽度切换）')
plain.view.destroy()

// ── ⑬ 预览模式（2026-11-29 · 方案 A）：进运行态 → 跳页 / 切开关 / 打字 / Esc 退出
G('⑬ 预览模式：点「▶ 预览」进运行态；按钮跳页、开关可切、输入可打字；Esc 退出、数据零改动')
var pv = mountView(undefined, { pages: mkPreviewPages(), page: mkPreviewPage() })
function vq(sel) { return pv.host.querySelector(sel) }
function vqa(sel) { return pv.host.querySelectorAll(sel) }
var previewBefore = JSON.stringify(pv.view.getPage())
var patch0 = pv.calls.patch.length
var replace0 = pv.calls.replace.length

// 前置：编辑态能选中（进预览必须把选中清掉）
clickCanvas(pv, 'root.ptitle')
fireDoc('pointerup')
eq(vqa('.ccv2-sel').length, 1, '（前置）编辑态点元素能选中')

// ① 表头按钮 + 进入预览
var prevBtn = vq('[data-ccv2-act="preview"]')
ok(!!prevBtn && hasClass(prevBtn, 'ccv2-previewbtn'), '表头有「▶ 预览」按钮（.ccv2-previewbtn）')
ok(/预览/.test(txt(prevBtn)), '编辑态按钮文案含「预览」')
eq(attrOf(prevBtn, 'aria-pressed'), 'false', '编辑态 aria-pressed=false')
var pvRight = vq('.ccv2-hright')
var pvKids = pvRight ? pvRight.children : []
ok(pvKids.indexOf(prevBtn) >= 0 && pvKids.indexOf(vq('.ccv2-zoomwrap')) > pvKids.indexOf(prevBtn),
  '预览按钮在表头右侧组、缩放下拉左边（靠右且不挤缩放）')

fireOn(prevBtn, 'click')
eq(vq('.ccv2').getAttribute('data-preview'), '1', '点「▶ 预览」→ 根节点 data-preview=1（进入运行态）')
ok(/退出预览/.test(txt(prevBtn)), '预览态按钮文案变「■ 退出预览」')
eq(attrOf(prevBtn, 'aria-pressed'), 'true', '预览态 aria-pressed=true（样式高亮）')
eq(vqa('.ccv2-sel').length, 0, '进入预览清空选中框')
eq(vqa('.ccv2-h').length, 0, '预览态没有 8 向手柄')
ok(!vq('.ccv2-size'), '预览态没有尺寸标注')
var hintTxt = txt(vq('.ccv2-right'))
ok(/预览中/.test(hintTxt), '右栏显示「预览中」提示（不是元素属性）')
ok(/点按钮可跳转/.test(hintTxt) && /开关可切换/.test(hintTxt) &&
  /输入框可打字/.test(hintTxt) && /Esc 退出/.test(hintTxt), '提示说清三种可交互 + Esc 退出')
ok(!vq('.ccv2-fld[data-ccv2-fld="text"]'), '预览态右栏不再显示元素属性字段')
ok(/\.ccv2-previewbtn/.test(cssAll) && /\[data-preview="1"\]/.test(cssAll),
  '样式表里有预览按钮与预览态选择器（data-preview）')

// ② 跳页：data-go="go:详情页" → onNavigate(详情页的 pageId p-b)
var goBtn = vq('[data-go="go:详情页"]')
ok(!!goBtn, '带 on:go 的按钮由渲染器输出 data-go="go:详情页"')
fireOn(goBtn, 'click')
eq(JSON.stringify(pv.calls.nav), JSON.stringify(['p-b']), '预览态点它 → onNavigate(详情页 pageId p-b)')
eq(pv.calls.patch.length, patch0, '跳页不发 onPatch')
ok(hasClass(vq('[data-ccv2-page="p-b"]'), 'is-active'), '左栏高亮跟着切到详情页')

// ③ 开关：视觉状态翻转，且一律不发 onPatch
var sw = vq('[data-ui-type="switch"]')
ok(!!sw, '画布渲染出开关节点')
eq(attrOf(sw, 'aria-checked'), 'false', '开关预览初始 aria-checked=false（on:false）')
var patchSw = pv.calls.patch.length
fireOn(sw, 'click')
eq(attrOf(sw, 'aria-checked'), 'true', '点开关 → aria-checked 翻成 true（视觉状态切换）')
eq(attrOf(sw, 'data-preview-on'), '1', '开关本地预览态 data-preview-on=1')
eq(pv.calls.patch.length, patchSw, '切开关不发 onPatch（只改本地预览态）')
fireOn(sw, 'click')
eq(attrOf(sw, 'aria-checked'), 'false', '再点一下切回 false')

// ④ 点不可交互元素：不产生选中
var patchClick = pv.calls.patch.length
clickCanvas(pv, 'root.tip')
fireDoc('pointerup')
eq(vqa('.ccv2-sel').length, 0, '预览态点画布元素 → 不产生选中框')
ok(/预览中/.test(txt(vq('.ccv2-right'))), '右栏仍是预览提示（不是元素属性）')
eq(pv.calls.patch.length, patchClick, '点元素不发 onPatch')

// ⑤ 输入框：变成可编辑，打字只进本地预览态
var inWrap = vq('[data-ui-type="input"]')
var fld = inWrap && inWrap.children.length ? inWrap.children[inWrap.children.length - 1] : null
eq(fld && fld.getAttribute('contenteditable'), 'true', '预览态输入框变成可编辑（contenteditable=true）')
ok(!!fld && /alice@example\.com/.test(txt(fld)), '输入框显示节点原值')
var patchIn = pv.calls.patch.length
if (fld) {
  fld.textContent = 'bob@example.com'
  fld.fire('input', { target: fld })
}
eq(fld && fld.getAttribute('data-preview-value'), 'bob@example.com', '打字写进本地预览态（data-preview-value）')
eq(pv.calls.patch.length, patchIn, '打字不发 onPatch（不写盘）')

// 编辑快捷键在预览态失效
var rootKids = pv.view.getPage().root.children.length
fireDoc('keydown', { key: 'Delete', target: docEl.body })
eq(pv.view.getPage().root.children.length, rootKids, '预览态按 Delete 不删除元素（编辑快捷键失效）')
eq(pv.calls.patch.length, patchIn, '……也不发 onPatch')

// 目标页找不到：不跳页 + log + 原地闪一下
var navCount = pv.calls.nav.length
var warns = []
var oldWarn = console.warn
console.warn = function (m) { warns.push(String(m)) }
fireOn(vq('[data-go="go:不存在的页"]'), 'click')
console.warn = oldWarn
eq(pv.calls.nav.length, navCount, '目标页找不到 → 不跳页（onNavigate 不增加）')
ok(/找不到目标页面/.test(warns.join(' ')), '目标页找不到时 log 一条说明（' + (warns[0] || '无') + '）')
ok(hasClass(vq('[data-go="go:不存在的页"]'), 'ccv2-nogo'), '目标页找不到时原地闪一下（.ccv2-nogo）')

// ⑥ Esc 退出：标记/文案/选中/本地预览态全部复原
fireDoc('keydown', { key: 'Escape', target: docEl.body })
eq(vq('.ccv2').getAttribute('data-preview'), null, 'Esc → data-preview 消失（回到编辑态）')
ok(/预览/.test(txt(prevBtn)) && !/退出预览/.test(txt(prevBtn)), '按钮文案复原成「▶ 预览」')
eq(attrOf(prevBtn, 'aria-pressed'), 'false', 'aria-pressed 回到 false')
eq(vqa('.ccv2-sel').length, 0, '退出预览后选中清空')
eq(attrOf(vq('[data-ui-type="switch"]'), 'aria-checked'), null, '退出后开关的预览 aria-checked 被重绘清掉')
ok(!vq('[data-ui-type="input"] [contenteditable="true"]'), '退出后输入框不再是 contenteditable')
var backWrap = vq('[data-ui-type="input"]')
eq(backWrap && txt(backWrap.children[backWrap.children.length - 1]), 'alice@example.com',
  '退出后输入框回到页面数据里的原值（bob… 丢弃）')
ok(!/预览中/.test(txt(vq('.ccv2-right'))), '退出后右栏回到页面属性（不再显示预览提示）')

// ⑦ 退出预览后页面数据零改动
eq(JSON.stringify(pv.view.getPage()), previewBefore, '退出预览后 getPage() 深比较 = 进入前（页面数据零改动）')
eq(pv.calls.patch.length, patch0, '整场预览没有任何 onPatch（零写请求）')
eq(pv.calls.replace.length, replace0, '也没有 onReplace（页面 spec 没被替换）')

// 退出后再点元素能正常选中（编辑态恢复）
clickCanvas(pv, 'root.ptitle')
fireDoc('pointerup')
eq(vqa('.ccv2-sel').length, 1, '退出预览后再点元素能正常选中')

// 再点按钮也能退出（不只 Esc）
fireOn(prevBtn, 'click')
eq(vq('.ccv2').getAttribute('data-preview'), '1', '再点「▶ 预览」又进预览')
fireOn(prevBtn, 'click')
eq(vq('.ccv2').getAttribute('data-preview'), null, '预览态再点「■ 退出预览」同样退出（不只 Esc）')
pv.view.destroy()

// ══════════════════════════════════════════════════════════════════════
// 五、小工具：CSS 规则取背景色 / 亮度 / 对比度
// ══════════════════════════════════════════════════════════════════════
function extractRuleBg(css, selector) {
  var i = String(css).indexOf(selector + '{')
  if (i < 0) return ''
  var j = String(css).indexOf('}', i)
  var body = String(css).slice(i + selector.length + 1, j)
  var m = body.match(/background\s*:\s*var\([^,]+,\s*(#[0-9a-fA-F]{3,8})\s*\)/) ||
    body.match(/background\s*:\s*(#[0-9a-fA-F]{3,8})/)
  if (!m) {
    return body.indexOf('background') >= 0 ? '#000000' : ''
  }
  return m[1].toLowerCase()
}
function rgb(hex) {
  var h = String(hex || '').replace('#', '')
  if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2)
  return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0]
}
function lum(hex) {
  var c = rgb(hex).map(function (v) {
    var s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
function contrast(a, b) {
  var la = lum(a)
  var lb = lum(b)
  var hi = Math.max(la, lb)
  var lo = Math.min(la, lb)
  return (hi + 0.05) / (lo + 0.05)
}

// ══════════════════════════════════════════════════════════════════════
console.log('')
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项')
process.exit(fail ? 1 : 0)
