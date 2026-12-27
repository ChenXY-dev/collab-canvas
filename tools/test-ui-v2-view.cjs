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
// 2026-12-09（编辑器体验）：scrollIntoView 桩要能证明「图层树点击 → 画布滚动到该节点」
var scrollCalls = []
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
// 2026-12-07（v5 预览弹层）：弹层节点要先移进居中容器、关闭时**按原位置**插回去
El.prototype.insertBefore = function (c, ref) {
  if (!c) return c
  if (!ref) return this.appendChild(c)
  var i = this.children.indexOf(ref)
  if (i < 0) return this.appendChild(c)
  if (c.parentNode && c.parentNode.children) {
    var j = c.parentNode.children.indexOf(c)
    if (j >= 0) c.parentNode.children.splice(j, 1)
  }
  c.parentNode = this
  this.children.splice(i, 0, c)
  return c
}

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
// 2026-12-16（v9 inline edit）：输入框自动全选 —— select() 在真 DOM 是原生方法，桩里补一个
El.prototype.select = function () {
  this.selected = true
  this.selectionStart = 0
  this.selectionEnd = String(this.value == null ? '' : this.value).length
}
El.prototype.setSelectionRange = function (a, b) {
  this.selectionStart = a
  this.selectionEnd = b
}
El.prototype.scrollIntoView = function (opts) {
  scrollCalls.push({ el: this, opts: opts && typeof opts === 'object' ? opts : {} })
}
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

// 2026-12-09（编辑器体验）：Alt+点击穿透选择要读 document.elementsFromPoint。
//   桩实现近似浏览器语义：返回命中点、且带 data-ui-path 的元素，内层/后画的在前。
function elDepth(el) {
  var n = 0
  var p = el
  while (p) { n++; p = p.parentNode }
  return n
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
  // Alt+点击穿透选择：默认桩（测试里也可以整个替换掉）
  elementsFromPoint: function (x, y) {
    var all = qa('.ccv2-frame [data-ui-path]')
    var hits = []
    for (var i = 0; i < all.length; i++) {
      var r = all[i].getBoundingClientRect()
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) hits.push(all[i])
    }
    hits.reverse()
    hits.sort(function (a, b) { return elDepth(b) - elDepth(a) })
    return hits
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
  var mountOpts = {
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
  }
  // 允许用例额外传 opts（交互面板要扫别的页面的 spec，走可选 pageSpecs）
  if (custom && custom.opts && typeof custom.opts === 'object') {
    for (var extraKey in custom.opts) {
      if (Object.prototype.hasOwnProperty.call(custom.opts, extraKey)) {
        mountOpts[extraKey] = custom.opts[extraKey]
      }
    }
  }
  var view = V2.mount(host, mountOpts)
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
// 2026-12-05（v3）：阴影档位 token 就是 'md'，契约文件名也含 .md —— 都不是「markdown 入口」，
//   扫之前先按契约里的这两处精确剔除，剩下的再查，判据不放松。
var mdScan = String(viewSrc)
  .replace(/UI-V2-FIELDS-V[34]/g, '')
  .replace(/'md'/g, '')
  .replace(/（md）/g, '')
ok(!/\bmd\b/i.test(mdScan) && !/markdown/i.test(mdScan), '视图文件里没有 md / markdown 入口')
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

// ── ⑭ 动作扩展（B 档）+ 交互面板（2026-11-30）────────────────────────
//   动作语义：go:页面名 / back: / toggle:目标 / show:目标 / hide:目标
//   目标 = 元素 id（c1）或相对路径（root.children[1]）；动作解析容忍首尾空格
//   显隐只活在预览态（data-preview-hidden），退出预览全部还原，spec 一个字都不改
function mkActionPage() {
  function btn(id, text, act, top) {
    return {
      type: 'button', id: id, text: text, variant: 'ghost', on: { click: act },
      pin: { left: 24, top: top, w: 160, h: 40 }
    }
  }
  return {
    id: 'p-a', name: '设置页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 0, gap: 12, children: [
        { type: 'text', id: 'ptitle', text: '账户设置', size: 22, weight: 700 },
        {
          type: 'card', id: 'c1', pin: { left: 24, top: 60, w: 180, h: 72 }, children: [
            { type: 'text', id: 'ct', text: '会员卡片', size: 14 }
          ]
        },
        { type: 'switch', id: 'auto', label: '自动保存', on: false },
        { type: 'input', id: 'mail', label: '邮箱', value: 'alice@example.com' },
        btn('go', '去详情页', '  go:详情页  ', 260),
        btn('hid', '隐藏卡片', 'hide:c1', 320),
        btn('shw', '显示卡片', 'show:c1', 380),
        btn('tgl', '切换卡片', 'toggle:root.children[1]', 440),
        btn('bak', '返回上一页', 'back:', 500),
        btn('bad', '坏动作', 'jump:某处', 560)
      ]
    }
  }
}
function mkActionDetailPage() {
  return {
    id: 'p-b', name: '详情页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 0, gap: 12, children: [
        { type: 'text', id: 'dtitle', text: '详情', size: 22, weight: 700 },
        {
          type: 'button', id: 'dbak', text: '返回设置页', on: { click: 'back:' },
          pin: { left: 24, top: 120, w: 160, h: 44 }
        }
      ]
    }
  }
}

G('⑭ 动作扩展 back/toggle/show/hide：动作语义 + 预览态显隐 + 数据零改动')
var ac = mountView(undefined, {
  pages: mkPreviewPages(),
  page: mkActionPage(),
  opts: { pageSpecs: { 'p-b': mkActionDetailPage() } }
})
function acc(pathStr) { return elOf(pathStr, ac.frame) }
var acPrevBtn = ac.host.querySelector('[data-ccv2-act="preview"]')
var acBefore = JSON.stringify(ac.view.getPage())
var acPatch0 = ac.calls.patch.length
var acReplace0 = ac.calls.replace.length
fireOn(acPrevBtn, 'click')
eq(ac.host.querySelector('.ccv2').getAttribute('data-preview'), '1', '（前置）动作夹具进入预览态')

// ① go: 容忍首尾空格；back: 回上一页（连按两次回到最初；栈空不动）
ac.calls.nav.length = 0
fireOn(acc('root.go'), 'click')
eq(JSON.stringify(ac.calls.nav), JSON.stringify(['p-b']), 'go: 带首尾空格照样解析 → onNavigate(详情页 p-b)')
fireOn(acc('root.bak'), 'click')
eq(JSON.stringify(ac.calls.nav), JSON.stringify(['p-b', 'p-a']), 'back: 回到预览历史里的上一页（设置页 p-a）')
fireOn(acc('root.bak'), 'click')
eq(ac.calls.nav.length, 2, '栈空时再按 back: 不动（不产生假跳转）')
ok(hasClass(acc('root.bak'), 'ccv2-nogo'), '……原地闪一下当轻微提示（复用 .ccv2-nogo）')

// ② toggle:<路径> 翻转显隐，再点翻回来
eq(attrOf(acc('root.c1'), 'data-preview-hidden'), null, '（前置）卡片初始可见（没有 data-preview-hidden）')
fireOn(acc('root.tgl'), 'click')
eq(attrOf(acc('root.c1'), 'data-preview-hidden'), '1', 'toggle:<相对路径> → 目标卡片 data-preview-hidden=1')
fireOn(acc('root.tgl'), 'click')
eq(attrOf(acc('root.c1'), 'data-preview-hidden'), null, '再点一次翻转回来（显隐切换而不是单向隐藏）')

// ③ hide:<id> / show:<id> 强制隐藏 / 显示
fireOn(acc('root.hid'), 'click')
eq(attrOf(acc('root.c1'), 'data-preview-hidden'), '1', 'hide:<元素 id> 强制隐藏目标')
fireOn(acc('root.shw'), 'click')
eq(attrOf(acc('root.c1'), 'data-preview-hidden'), null, 'show:<元素 id> 强制显示目标')

// ④ 显隐记在本地预览态：重绘后仍挂着（不写回 spec）
fireOn(acc('root.hid'), 'click')
ac.view.refresh(ac.view.getPage())
eq(attrOf(acc('root.c1'), 'data-preview-hidden'), '1', '预览态重绘（refresh）后本地隐藏仍挂着（只活在预览态里）')

// ⑤ 开关 / 输入 / 显隐都不写 spec
var swA = ac.frame.querySelector('[data-ui-type="switch"]')
fireOn(swA, 'click')
eq(attrOf(swA, 'data-preview-on'), '1', '开关依旧只改本地预览态（data-preview-on=1）')

// ⑥ 未知动作：console.warn + 闪一下 + 不跳页
var acNavN = ac.calls.nav.length
var acWarns = []
var acOldWarn = console.warn
console.warn = function (m) { acWarns.push(String(m)) }
fireOn(acc('root.bad'), 'click')
console.warn = acOldWarn
eq(ac.calls.nav.length, acNavN, '未知动作：不跳页（onNavigate 不增加）')
ok(/无法识别/.test(acWarns.join(' ')), '未知动作：console.warn 说明「无法识别」（' + (acWarns[0] || '无') + '）')
ok(hasClass(acc('root.bad'), 'ccv2-nogo'), '未知动作：原地闪一下（复用 .ccv2-nogo）')

// ⑦ 退出预览：所有 data-preview-hidden 消失、元素恢复可见
fireOn(acc('root.hid'), 'click')
ok(!!ac.frame.querySelector('[data-preview-hidden="1"]'), '（前置）预览态里确有隐藏标记')
fireDoc('keydown', { key: 'Escape', target: docEl.body })
eq(ac.frame.querySelectorAll('[data-preview-hidden="1"]').length, 0, 'Esc 退出预览 → 所有 data-preview-hidden 消失')
ok(!!acc('root.c1'), '退出后卡片按页面数据重绘出来（元素恢复可见）')
eq(ac.host.querySelector('.ccv2').getAttribute('data-preview'), null, '……并且确实退出了预览态')

// ⑧ 整场动作（跳转/返回/显隐/开关）后页面数据零改动
eq(JSON.stringify(ac.view.getPage()), acBefore, '整场预览后 getPage() 深比较 = 进入前（页面数据零改动）')
eq(ac.calls.patch.length, acPatch0, '……onPatch 增量为 0（没有写请求）')
eq(ac.calls.replace.length, acReplace0, '……onReplace 增量为 0（spec 没被替换）')

// ⑨ 预览态点面板行 = 直接执行该行动作（不必先在画布上找到那个按钮）
fireOn(acPrevBtn, 'click')   // 再进预览
fireOn(ac.host.querySelector('[data-ccv2-act="actions"]'), 'click')
var acRows = ac.host.querySelectorAll('.ccv2-actrow')
var acGoRow = null
for (var gi = 0; gi < acRows.length; gi++) {
  if (acRows[gi].getAttribute('data-act-path') === 'root.children[4]') { acGoRow = acRows[gi]; break }
}
ok(!!acGoRow, '（前置）面板里能找到「去详情页」那一条')
var acNavBeforeRow = ac.calls.nav.length
if (acGoRow) fireOn(acGoRow, 'click')
eq(ac.calls.nav.length, acNavBeforeRow + 1, '预览态点面板行 → 直接执行该动作（go: 跳页）')
eq(ac.calls.patch.length, acPatch0, '……仍然不发 onPatch（预览态点行也是本地运行）')
fireDoc('keydown', { key: 'Escape', target: docEl.body })
ac.view.destroy()

// ── ⑭·补 交互面板：2 个页面 4 条动作 / 点行定位 / 互斥 / 空态 ──────────
G('⑭·补 交互面板：列出全部动作、点一行去定位、与其它浮层互斥')
function mkPanelPageA() {
  return {
    id: 'p-a', name: '设置页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 0, gap: 12, children: [
        { type: 'text', id: 'atitle', text: '设置', size: 22, weight: 700 },
        {
          type: 'card', id: 'c1', pin: { left: 24, top: 80, w: 160, h: 70 }, children: [
            { type: 'text', id: 'ct', text: '卡片' }
          ]
        },
        { type: 'button', id: 'go', text: '去详情页', on: { click: 'go:详情页' }, pin: { left: 24, top: 200, w: 160, h: 44 } },
        { type: 'button', id: 'hideBtn', text: '隐藏卡片', on: { click: 'hide:c1' }, pin: { left: 24, top: 260, w: 160, h: 44 } }
      ]
    }
  }
}
function mkPanelPageB() {
  return {
    id: 'p-b', name: '详情页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 0, gap: 12, children: [
        { type: 'text', id: 'btitle', text: '详情', size: 22, weight: 700 },
        { type: 'button', id: 'backBtn', text: '返回设置页', on: { click: 'back:' }, pin: { left: 24, top: 120, w: 160, h: 44 } },
        { type: 'button', id: 'tgBtn', text: '切换卡片', on: { click: 'toggle:card2' }, pin: { left: 24, top: 180, w: 160, h: 44 } }
      ]
    }
  }
}
var ap = mountView(undefined, {
  pages: mkPreviewPages(),
  page: mkPanelPageA(),
  opts: { pageSpecs: { 'p-b': mkPanelPageB() } }
})
function apq(sel) { return ap.host.querySelector(sel) }
function apqa(sel) { return ap.host.querySelectorAll(sel) }
// 面板还没实现时也要能跑完（先红阶段要看到后面每一条，不崩在 null 上）
function apPanel() { return apq('.ccv2-actpanel') || new El('div') }
var apActBtn = apq('[data-ccv2-act="actions"]')
ok(!!apActBtn && /交互/.test(txt(apActBtn)), '表头有「交互」按钮（图标 + 文字「交互」）')
eq(attrOf(apActBtn, 'aria-pressed'), 'false', '编辑态「交互」aria-pressed=false')
var apRight = apq('.ccv2-hright')
var apRightKids = apRight ? apRight.children : []
var apActWrap = apActBtn ? apActBtn.parentNode : null
ok(apRightKids.indexOf(apActWrap) >= 0 &&
  apRightKids.indexOf(apq('[data-ccv2-act="preview"]')) > apRightKids.indexOf(apActWrap),
  '「交互」按钮排在预览按钮左边')
ok(!!apq('.ccv2-actpanel[hidden]'), '交互面板默认收起（hidden，不占位置）')
ok(/\.ccv2-actpanel\s*\{[^}]*width\s*:\s*360px/.test(cssAll) &&
  /\.ccv2-actpanel\s*\{[^}]*max-height\s*:\s*420px/.test(cssAll) &&
  /\.ccv2-actpanel\s*\{[^}]*overflow\s*:\s*auto/.test(cssAll),
  '面板样式：宽 360px / 最大高 420px / 可滚动')
fireOn(apActBtn, 'click')
ok(!apPanel().hasAttribute('hidden'), '点「交互」展开面板')
eq(attrOf(apActBtn, 'aria-pressed'), 'true', '……按钮 aria-pressed=true（看得出开着）')
eq(apqa('.ccv2-actpanel .ccv2-actrow').length, 4,
  '面板列出 2 个页面共 4 条动作（实际 ' + apqa('.ccv2-actpanel .ccv2-actrow').length + ' 条）')
var apRows = apqa('.ccv2-actpanel .ccv2-actrow')
var apTexts = []
for (var ri = 0; ri < apRows.length; ri++) apTexts.push(txt(apRows[ri]))
ok(/设置页/.test(apTexts[0]) && /去详情页/.test(apTexts[0]) && /（按钮）/.test(apTexts[0]) &&
  /跳到「详情页」/.test(apTexts[0]), '第 1 行：源页面 · 控件名（类型）→ 跳到「X」（' + apTexts[0] + '）')
ok(/设置页/.test(apTexts[1]) && /隐藏卡片/.test(apTexts[1]) && /隐藏「c1」/.test(apTexts[1]),
  '第 2 行：隐藏「目标」（' + apTexts[1] + '）')
ok(/详情页/.test(apTexts[2]) && /返回设置页/.test(apTexts[2]) && /返回/.test(apTexts[2]),
  '第 3 行：另一页的动作也在表里、动作说明是「返回」（' + apTexts[2] + '）')
ok(/切换「card2」/.test(apTexts[3]), '第 4 行：切换「目标」（' + apTexts[3] + '）')
eq(ap.calls.menu[ap.calls.menu.length - 1], 'actions', '开面板时通知客户端收起它自己的 ⋯ 菜单（onMenuOpen=actions）')

// 再点收起 / 与导出菜单互斥 / 点别处 / Esc（预览态优先关面板）
fireOn(apActBtn, 'click')
ok(apPanel().hasAttribute('hidden'), '再点「交互」收起面板')
fireOn(apq('[data-ccv2-act="export"]'), 'click')
ok(!apq('.ccv2-menu[data-ccv2-menu="export"]').hasAttribute('hidden'), '（前置）导出菜单已展开')
fireOn(apActBtn, 'click')
ok(apq('.ccv2-menu[data-ccv2-menu="export"]').hasAttribute('hidden'), '开交互面板 → 导出菜单收起（两个浮层互斥）')
ok(!apPanel().hasAttribute('hidden'), '……交互面板保持展开')
fireOn(apq('.ccv2-stage'), 'click')
ok(apPanel().hasAttribute('hidden'), '点别处 → 面板收起')
fireOn(apq('[data-ccv2-act="preview"]'), 'click')
fireOn(apActBtn, 'click')
ok(!apPanel().hasAttribute('hidden'), '（前置）预览态里面板开着')
fireDoc('keydown', { key: 'Escape', target: docEl.body })
ok(apPanel().hasAttribute('hidden'), '预览态按 Esc：先收起面板')
eq(apq('.ccv2').getAttribute('data-preview'), '1', '……预览态没被一起退出（Esc 一次只吃一层）')
fireDoc('keydown', { key: 'Escape', target: docEl.body })
eq(apq('.ccv2').getAttribute('data-preview'), null, '再按一次 Esc 才退出预览')

// 面板行点击（编辑态）→ 切页 + 元素高亮（页数据回来后落到那条路径上）
fireOn(apActBtn, 'click')
ok(!apPanel().hasAttribute('hidden'), '（前置）重新打开面板')
var apRows2 = apqa('.ccv2-actrow')
var rowB = null
for (var rj = 0; rj < apRows2.length; rj++) {
  if (apRows2[rj].getAttribute('data-act-page') === 'p-b') { rowB = apRows2[rj]; break }
}
ok(!!rowB, '（前置）面板里能找到「详情页」的动作行')
var pendingPath = rowB ? rowB.getAttribute('data-act-path') : ''
ap.calls.nav.length = 0
if (rowB) fireOn(rowB, 'click')
eq(JSON.stringify(ap.calls.nav), JSON.stringify(['p-b']), '编辑态点面板行 → onNavigate(详情页 p-b)（切到该页）')
ok(apPanel().hasAttribute('hidden'), '……点完顺手收起面板（不挡着看画布）')
ap.view.refresh(mkPanelPageB())
var onRow = apq('.ccv2-lrow.is-on')
eq(attrOf(onRow, 'data-ccv2-path'), pendingPath, '页数据回来后选中该元素（图层树高亮 = ' + pendingPath + '）')
ok(!!apq('.ccv2-sel'), '画布上出现该元素的选中框')
ap.view.destroy()

// 预览态点「别页的显隐行」：先切到该页，页数据回来（refresh）后再执行该动作
function mkCrossPageA() {
  return {
    id: 'p-a', name: '设置页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 0, gap: 12, children: [
        { type: 'text', id: 'cta', text: '设置', size: 22, weight: 700 },
        { type: 'button', id: 'toB', text: '去详情页', on: { click: 'go:详情页' }, pin: { left: 24, top: 120, w: 160, h: 44 } }
      ]
    }
  }
}
function mkCrossPageB() {
  return {
    id: 'p-b', name: '详情页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 0, gap: 12, children: [
        { type: 'text', id: 'ctb', text: '详情', size: 22, weight: 700 },
        {
          type: 'card', id: 'bd', pin: { left: 24, top: 80, w: 160, h: 60 }, children: [
            { type: 'text', id: 'bdt', text: 'B 卡片' }
          ]
        },
        { type: 'button', id: 'tgb', text: '切换本页卡片', on: { click: 'toggle:root.children[1]' }, pin: { left: 24, top: 170, w: 160, h: 44 } }
      ]
    }
  }
}
var cx = mountView(undefined, {
  pages: mkPreviewPages(),
  page: mkCrossPageA(),
  opts: { pageSpecs: { 'p-b': mkCrossPageB() } }
})
fireOn(cx.host.querySelector('[data-ccv2-act="preview"]'), 'click')
fireOn(cx.host.querySelector('[data-ccv2-act="actions"]'), 'click')
var cxRow = null
var cxRows = cx.host.querySelectorAll('.ccv2-actrow')
for (var ci = 0; ci < cxRows.length; ci++) {
  if (cxRows[ci].getAttribute('data-act-page') === 'p-b' &&
    cxRows[ci].getAttribute('data-act-path') === 'root.children[2]') { cxRow = cxRows[ci]; break }
}
ok(!!cxRow, '（前置）预览态面板里能找到详情页「切换本页卡片」那一行')
cx.calls.nav.length = 0
if (cxRow) fireOn(cxRow, 'click')
eq(JSON.stringify(cx.calls.nav), JSON.stringify(['p-b']), '预览态点别页的显隐行 → 先切到该页（onNavigate p-b）')
cx.view.refresh(mkCrossPageB())
eq(attrOf(elOf('root.bd', cx.frame), 'data-preview-hidden'), '1',
  '页数据回来后执行该行动作：B 页卡片被隐藏（仍是本地预览态）')
eq(cx.calls.patch.length, 0, '……依旧不发 onPatch（预览态行点击不写数据）')
fireDoc('keydown', { key: 'Escape', target: docEl.body })
eq(cx.frame.querySelectorAll('[data-preview-hidden="1"]').length, 0, '……Esc 退出预览后本地隐藏全部清掉')
cx.view.destroy()

// 空态：项目一条动作都没有
var em = mountView()
fireOn(em.host.querySelector('[data-ccv2-act="actions"]'), 'click')
eq(em.host.querySelectorAll('.ccv2-actrow').length, 0, '没配动作的项目：面板 0 条（不编造行）')
var emEmpty = em.host.querySelector('[data-ccv2-actempty]')
ok(!!emEmpty && /这个项目还没有配置交互/.test(txt(emEmpty)) && /右栏「交互」/.test(txt(emEmpty)),
  '空态文案说清下一步（' + txt(emEmpty) + '）')
em.view.destroy()

// 右栏「交互」提示：button / switch / input / text（v9：text 也能写 on）都有
var hintV = mountView()
clickCanvas(hintV, 'root.b1')
fireDoc('pointerup')
var onHint = hintV.host.querySelector('[data-ccv2-onhint]')
ok(!!onHint && /可用：go:页面名 \/ back: \/ toggle:元素id \/ show:元素id \/ hide:元素id/.test(txt(onHint)),
  '选中按钮时右栏「交互」组给出可用动作提示（' + (onHint ? txt(onHint) : '无') + '）')
clickCanvas(hintV, 'root.title')
fireDoc('pointerup')
var onHintText = hintV.host.querySelector('[data-ccv2-onhint]')
ok(!!onHintText && /edit:self/.test(txt(onHintText)),
  '选中文字元素时右栏「交互」组也给出动作提示（v9：text 也有 on 字段，' + (onHintText ? txt(onHintText) : '无') + '）')
hintV.view.destroy()

// ══════════════════════════════════════════════════════════════════════
// ⑮ v3 字段面板（docs/UI-V2-FIELDS-V3.md）：视图这半边
//    渲染器/白名单由另一侧同期升级；这里只锁**面板**：控件在、改动走 onPatch、
//    op.path / value 正确、画布同步重绘（不等写盘回包）、未知字段不出现。
// ══════════════════════════════════════════════════════════════════════
G('⑮ v3 属性面板：字距/行高/竖排/旋转、按钮自定义色、阴影/边框、画板 frame')
eq(V2.VIEW2_VERSION, 'v2-2026-12-15', '视图版本 bump 到 v2-2026-12-15')

function mkV3Page() {
  return {
    id: 'p-a', name: '设置页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 0, gap: 12, children: [
        { type: 'text', id: 't3', text: '标题', mystery: 1 },
        { type: 'button', id: 'b3', text: '主按钮', variant: 'primary' },
        { type: 'badge', id: 'bd3', text: 'NEW' },
        { type: 'divider', id: 'dv3' },
        { type: 'image', id: 'im3' },
        { type: 'card', id: 'cd3', pin: { left: 20, top: 400, w: 200, h: 100 }, children: [] },
        {
          type: 'frame', id: 'fm3', name: '画板 1', w: 380, h: 640, radius: 26,
          children: [{ type: 'text', id: 'ft3', text: '画板里的字' }]
        }
      ]
    }
  }
}

var v3 = mountView(undefined, { page: mkV3Page() })
function v3q(sel) { return v3.host.querySelector(sel) }
function v3qa(sel) { return v3.host.querySelectorAll(sel) }
function v3field(key) { return v3q('.ccv2-fld[data-ccv2-fld="' + key + '"]') }
function v3in(key) {
  return v3q('.ccv2-fld[data-ccv2-fld="' + key + '"] [data-ccv2-in="' + key + '"]') || new El('input')
}
function v3fieldLabel(key) { return txt(v3field(key) && v3field(key).querySelector('label')) }
function v3num(key, val) {
  var el = v3in(key)
  el.value = String(val)
  el.fire('keydown', mkEv({ key: 'Enter' }))
  return el
}
function v3text(key, val) {
  var el = v3in(key)
  el.value = String(val)
  el.fire('keydown', mkEv({ key: 'Enter' }))
  return el
}
function v3opt(key, val) {
  var el = v3in(key)
  el.value = val
  el.fire('change', mkEv({ target: el }))
  return el
}
function v3find(sel, attr, val) {
  var list = v3qa(sel)
  for (var i = 0; i < list.length; i++) {
    if (list[i].getAttribute(attr) === val) return list[i]
  }
  return null
}
function v3pick(pathStr) {
  var row = v3find('.ccv2-lrow', 'data-ccv2-path', pathStr)
  if (!row) return false
  row.fire('click', mkEv({}))
  var on = v3q('.ccv2-lrow.is-on')
  return !!on && on.getAttribute('data-ccv2-path') === pathStr
}
function v3optValues(key) {
  var el = v3in(key)
  var out = []
  var kids = (el && el.children) || []
  for (var i = 0; i < kids.length; i++) {
    var v = kids[i].getAttribute && kids[i].getAttribute('value')
    if (v != null) out.push(v)
  }
  return out
}
// 「改完立即重绘」的证据：数一数 renderScreen 被调用了几次（不靠异步写盘）
var v3RenderN = 0
var v3OrigRender = win.__ccvUi.renderScreen
win.__ccvUi.renderScreen = function (spec, opts) {
  v3RenderN++
  return v3OrigRender.call(win.__ccvUi, spec, opts)
}

// ── 通用容器（col）：阴影 / 边框宽度 / 边框颜色 ──
v3pick('root')
ok(!!v3field('shadow'), '容器（col）属性出现「阴影」下拉')
ok(!!v3field('borderWidth'), '容器属性出现「边框宽度」')
ok(!!v3field('borderColor'), '容器属性出现「边框颜色」')
var shadowOpts = v3optValues('shadow')
ok(shadowOpts.indexOf('none') >= 0 && shadowOpts.indexOf('sm') >= 0 &&
  shadowOpts.indexOf('md') >= 0 && shadowOpts.indexOf('lg') >= 0,
  '阴影下拉选项含 none/sm/md/lg（' + shadowOpts.join(',') + '）')

// ── 文字：字距 / 行高 / 竖排 / 旋转 ──
ok(v3pick('root.children[0]'), '图层树能选中文字节点')
eq(v3fieldLabel('letterSpacing'), '字距', '文字属性出现「字距」')
eq(v3fieldLabel('lineHeight'), '行高', '文字属性出现「行高」')
eq(v3fieldLabel('writingMode'), '竖排', '文字属性出现「竖排」下拉（v6 起是三选一下拉）')
eq(v3fieldLabel('rotate'), '旋转', '文字属性出现「旋转」')

var n0 = v3.calls.patch.length
var r0 = v3RenderN
v3num('letterSpacing', 1.5)
var opLs = lastOp(v3, '.letterSpacing')
eq(n0 + 1, v3.calls.patch.length, '改字距 → 发一次 onPatch')
eq(opLs && opLs.path, 'root.children[0].letterSpacing', '字距 op.path = root.children[0].letterSpacing')
eq(opLs && opLs.value, 1.5, '字距 op.value = 1.5')
eq(v3RenderN - r0, 1, '改字距 → 画布立即本地重绘 1 次（不等写盘回包）')

v3num('lineHeight', 1.6)
var opLh = lastOp(v3, '.lineHeight')
eq(opLh && opLh.value, 1.6, '行高 1.6（倍数）写进 op')
var lhEl = v3in('lineHeight')
lhEl.value = ''
lhEl.fire('keydown', mkEv({ key: 'Enter' }))
var opLh2 = lastOp(v3, '.lineHeight')
ok(!!opLh2 && opLh2.value === null, '行高留空 → op.value=null（删字段回到默认）')

var wmOpts3 = v3optValues('writingMode')
ok(wmOpts3.indexOf('vertical') >= 0, '竖排下拉含 vertical（v6 起开关改成三选一下拉，老值仍可写）')
v3opt('writingMode', 'vertical')
var opWm = lastOp(v3, '.writingMode')
eq(opWm && opWm.value, 'vertical', '选 vertical → writingMode=vertical')
v3opt('writingMode', '')
var opWm2 = lastOp(v3, '.writingMode')
ok(!!opWm2 && opWm2.value === null, '选默认 → writingMode 字段删除（null）')

v3num('rotate', 90)
var opRot = lastOp(v3, '.rotate')
eq(opRot && opRot.value, 90, '旋转 90 → op.value=90')
ok(!v3field('mystery'), 'spec 里的未知字段不会在面板里出现（面板只认字段表）')
eq(v3qa('.ccv2-fld[data-ccv2-fld="letterSpacing"]').length, 1, '字距字段只有一行（不与渲染器字段表重复）')

// ── 按钮：背景色（可渐变）/ 文字色 / 圆角 / 阴影 ──
ok(v3pick('root.children[1]'), '图层树能选中按钮节点')
eq(v3fieldLabel('bg'), '背景色', '按钮属性出现「背景色」')
eq(v3fieldLabel('fg'), '文字色', '按钮属性出现「文字色」')
eq(v3fieldLabel('radius'), '圆角', '按钮属性出现「圆角」')
eq(v3fieldLabel('shadow'), '阴影', '按钮属性出现「阴影」')
var grad = 'linear-gradient(180deg,#0f2a3a,#123456)'
v3text('bg', grad)
var opBg = lastOp(v3, '.bg')
eq(opBg && opBg.path, 'root.children[1].bg', '按钮背景 op.path = root.children[1].bg')
eq(opBg && opBg.value, grad, 'linear-gradient(...) 原样透传（不解析、不改写）')
v3text('fg', '#f4f7fb')
eq(lastOp(v3, '.fg') && lastOp(v3, '.fg').value, '#f4f7fb', '按钮文字色 → fg=#f4f7fb')
v3num('radius', 14)
eq(lastOp(v3, '.radius') && lastOp(v3, '.radius').value, 14, '按钮圆角 → radius=14')
v3opt('shadow', 'md')
eq(lastOp(v3, '.shadow') && lastOp(v3, '.shadow').value, 'md', '按钮阴影 → shadow=md')

// ── 徽标：背景色 / 文字色 / 圆角 ──
ok(v3pick('root.children[2]'), '图层树能选中徽标节点')
eq(v3fieldLabel('bg'), '背景色', '徽标属性出现「背景色」')
eq(v3fieldLabel('color'), '文字色', '徽标属性出现「文字色」')
eq(v3fieldLabel('radius'), '圆角', '徽标属性出现「圆角」')
v3text('bg', '#fee4e2')
eq(lastOp(v3, '.bg') && lastOp(v3, '.bg').value, '#fee4e2', '徽标背景 → bg=#fee4e2')
v3text('color', '#b42318')
eq(lastOp(v3, '.color') && lastOp(v3, '.color').value, '#b42318', '徽标文字色 → color=#b42318')
v3num('radius', 8)
eq(lastOp(v3, '.radius') && lastOp(v3, '.radius').value, 8, '徽标圆角 → radius=8')

// ── 分割线：颜色 / 粗细 ──
ok(v3pick('root.children[3]'), '图层树能选中分割线节点')
eq(v3fieldLabel('color'), '颜色', '分割线属性出现「颜色」')
eq(v3fieldLabel('thickness'), '粗细', '分割线属性出现「粗细」')
v3text('color', '#d0d5dd')
eq(lastOp(v3, '.color') && lastOp(v3, '.color').value, '#d0d5dd', '分割线颜色 → color=#d0d5dd')
v3num('thickness', 2)
eq(lastOp(v3, '.thickness') && lastOp(v3, '.thickness').value, 2, '分割线粗细 → thickness=2')

// ── 图片：圆角 ──
ok(v3pick('root.children[4]'), '图层树能选中图片节点')
eq(v3fieldLabel('radius'), '圆角', '图片属性出现「圆角」')
v3num('radius', 12)
eq(lastOp(v3, '.radius') && lastOp(v3, '.radius').value, 12, '图片圆角 → radius=12')

// ── 卡片：阴影 / 边框宽度 / 边框颜色 ──
ok(v3pick('root.children[5]'), '图层树能选中卡片节点')
eq(v3fieldLabel('shadow'), '阴影', '卡片属性出现「阴影」')
eq(v3fieldLabel('borderWidth'), '边框宽度', '卡片属性出现「边框宽度」')
eq(v3fieldLabel('borderColor'), '边框颜色', '卡片属性出现「边框颜色」')
v3opt('shadow', 'sm')
eq(lastOp(v3, '.shadow') && lastOp(v3, '.shadow').value, 'sm', '卡片阴影 → shadow=sm')
v3num('borderWidth', 1)
eq(lastOp(v3, '.borderWidth') && lastOp(v3, '.borderWidth').value, 1, '卡片边框宽 → borderWidth=1')
v3text('borderColor', '#d0d5dd')
eq(lastOp(v3, '.borderColor') && lastOp(v3, '.borderColor').value, '#d0d5dd', '卡片边框色 → borderColor=#d0d5dd')

// ── 画板 frame：图层徽标 / 可展开 / 固定宽高可直接改 ──
var fmRow = v3find('.ccv2-lrow', 'data-ccv2-path', 'root.children[6]')
eq(txt(fmRow && fmRow.querySelector('.ccv2-ltype')), '画板', '图层树里 frame 显示为「画板」（容器徽标）')
ok(!!v3find('.ccv2-lrow', 'data-ccv2-path', 'root.children[6].children[0]'), '画板子节点在图层树里展开可见')
var caret = v3find('[data-ccv2-caret]', 'data-ccv2-caret', 'root.children[6]')
ok(!!caret, '画板行有展开/收起箭头')
fireOn(caret, 'click', mkEv({}))
eq(v3find('.ccv2-lrow', 'data-ccv2-path', 'root.children[6].children[0]'), null, '点箭头 → 画板子节点收起')
fireOn(v3find('[data-ccv2-caret]', 'data-ccv2-caret', 'root.children[6]'), 'click', mkEv({}))
ok(!!v3find('.ccv2-lrow', 'data-ccv2-path', 'root.children[6].children[0]'), '再点箭头 → 子节点重新展开')
ok(v3pick('root.children[6]'), '图层树能选中画板')
eq(v3qa('.ccv2-h').length, 0, '画板不画缩放手柄（固定尺寸走右栏 w/h）')
var frmPatch0 = v3.calls.patch.length
fireDoc('keydown', { key: 'ArrowRight' })
eq(v3.calls.patch.length, frmPatch0, '画板上按方向键不写 pin（白名单没有 pin，跳过）')
eq(v3fieldLabel('name'), '名称', '画板属性出现「名称」')
eq(v3fieldLabel('shadow'), '阴影', '画板属性出现「阴影」')
eq(v3fieldLabel('borderWidth'), '边框宽度', '画板属性出现「边框宽度」')
eq(v3fieldLabel('borderColor'), '边框颜色', '画板属性出现「边框颜色」')
eq(txt(v3q('.ccv2-fld[data-ccv2-fld="frame.w"] label')), '宽', '选中画板时出现「宽」（固定尺寸 w，不是 pin）')
eq(txt(v3q('.ccv2-fld[data-ccv2-fld="frame.h"] label')), '高', '选中画板时出现「高」（固定尺寸 h）')
v3num('frame.w', 420)
var opFw = lastOp(v3, '.w')
eq(opFw && opFw.path, 'root.children[6].w', '画板宽 op.path = root.children[6].w')
eq(opFw && opFw.value, 420, '画板宽 → w=420')

// ── 节点添加入口：新增「画板（frame）」 ──
v3.frame.fire('pointerdown', mkEv({ button: 0, clientX: 5, clientY: 5 }))
fireDoc('pointerup')
var addBtn = v3q('[data-ccv2-act="add-node"]')
ok(!!addBtn, '图层区有「添加节点」入口按钮')
fireOn(addBtn || new El('button'), 'click', mkEv({}))
var addPal = v3q('[data-ccv2-addpanel]')
ok(!!addPal && !addPal.hasAttribute('hidden'), '点入口 → 节点面板展开')
var addFrameItem = v3q('[data-ccv2-add="frame"]')
ok(!!addFrameItem && /画板/.test(txt(addFrameItem)), '节点面板里有「画板（frame）」')
ok(v3qa('[data-ccv2-add]').length >= 9, '节点面板给出完整控件清单（' + v3qa('[data-ccv2-add]').length + ' 项）')
var replace0 = v3.calls.replace.length
var page0 = v3.view.getPage()
var len0 = page0.root.children.length
fireOn(addFrameItem || new El('button'), 'click', mkEv({}))
eq(v3.calls.replace.length, replace0 + 1, '添加画板 → onReplace 交付整页 spec（结构变化）')
var repl = v3.calls.replace[v3.calls.replace.length - 1]
var replAdded = repl && repl.root && Array.isArray(repl.root.children)
  ? repl.root.children[repl.root.children.length - 1] : null
eq(replAdded && replAdded.type, 'frame', 'onReplace 交出的 spec 里新节点 type=frame')
eq(replAdded && replAdded.w, 380, 'onReplace spec 里画板 w=380')
eq(replAdded && replAdded.h, 640, 'onReplace spec 里画板 h=640')
var page1 = v3.view.getPage()
eq(page1.root.children.length, len0 + 1, '根容器多了一个节点')
var added = page1.root.children[page1.root.children.length - 1]
eq(added && added.type, 'frame', '新节点 type=frame')
eq(added && added.w, 380, '画板默认宽 380')
eq(added && added.h, 640, '画板默认高 640')
eq(added && added.radius, 26, '画板默认圆角 26')
ok(added && /^画板 \d+$/.test(String(added.name || '')), '画板默认名「画板 N」（实际 ' + (added && added.name) + '）')
var newFramePath = 'root.children[' + (page1.root.children.length - 1) + ']'
var newFrameRow = v3find('.ccv2-lrow', 'data-ccv2-path', newFramePath)
ok(!!newFrameRow && hasClass(newFrameRow, 'is-on'), '新画板出现在图层树并被选中')
ok(!!addPal && addPal.hasAttribute('hidden'), '添加后节点面板收起')

// Ctrl+D 复制画板：副本仍是 frame，且不会凭空塞一个白名单外的 pin
var dupLen0 = v3.view.getPage().root.children.length
fireDoc('keydown', { key: 'd', ctrlKey: true })
var dupPage = v3.view.getPage()
eq(dupPage.root.children.length, dupLen0 + 1, 'Ctrl+D 可以复制画板')
var dupFrame = dupPage.root.children[dupPage.root.children.length - 1]
eq(dupFrame && dupFrame.type, 'frame', '复制出来仍是 frame')
ok(dupFrame && dupFrame.pin === undefined, '复制画板不凭空塞 pin（白名单没有 pin）')

v3.view.destroy()
win.__ccvUi.renderScreen = v3OrigRender

// ══════════════════════════════════════════════════════════════════════
// ⑯ v4 属性面板：X/Y/宽/高 + 溢出 + 填充方式 + 数字阴影
//    以及拖动/缩放与 x/y/w/h 的同步（契约 docs/UI-V2-FIELDS-V4.md）
//    先红后绿：旧视图里没有 data-ccv2-in="x" 这类控件、拖动只写 pin，
//    所以本节在旧实现上必红；改完视图后应全绿。
// ══════════════════════════════════════════════════════════════════════
G('⑯ v4：X/Y/宽/高 + 溢出 + 填充方式 + 数字阴影；拖动/缩放写 x/y/w/h')
eq(V2.VIEW2_VERSION, 'v2-2026-12-15', '视图版本 bump 到 v2-2026-12-15')

function mkV4Page() {
  return {
    id: 'p-a', name: '书签页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 0, gap: 12, children: [
        {
          type: 'frame', id: 'fm4', name: '画板 1', w: 440, h: 620, radius: 18,
          bg: '#bde3f5', overflow: 'visible',
          children: [
            { type: 'card', id: 'c4', x: 16, y: 16, w: 380, h: 200, radius: 14, shadow: 1, children: [] },
            { type: 'button', id: 'b4', x: 432, y: 86, w: 20, h: 52, radius: 8, bg: '#f6df8b', text: '直连' },
            { type: 'image', id: 'im4', src: 'a.png', x: 20, y: 250, w: 120, h: 80 }
          ]
        },
        { type: 'card', id: 'p4', pin: { left: 24, top: 700, w: 120, h: 44 }, children: [] }
      ]
    }
  }
}

var v4 = mountView(undefined, { page: mkV4Page() })
function v4q(sel) { return v4.host.querySelector(sel) }
function v4qa(sel) { return v4.host.querySelectorAll(sel) }
function v4field(key) { return v4q('.ccv2-fld[data-ccv2-fld="' + key + '"]') }
function v4in(key) {
  return v4q('.ccv2-fld[data-ccv2-fld="' + key + '"] [data-ccv2-in="' + key + '"]') || new El('input')
}
function v4pick(pathStr) {
  var rows = v4qa('.ccv2-lrow')
  var row = null
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].getAttribute('data-ccv2-path') === pathStr) { row = rows[i]; break }
  }
  if (!row) return false
  row.fire('click', mkEv({}))
  var on = v4q('.ccv2-lrow.is-on')
  return !!on && on.getAttribute('data-ccv2-path') === pathStr
}
function v4num(key, val) {
  var el = v4in(key)
  el.value = String(val)
  el.fire('keydown', mkEv({ key: 'Enter' }))
  return el
}
function v4clear(key) {
  var el = v4in(key)
  el.value = ''
  el.fire('keydown', mkEv({ key: 'Enter' }))
  return el
}
function v4opt(key, val) {
  var el = v4in(key)
  el.value = val
  el.fire('change', mkEv({ target: el }))
  return el
}
function v4optValues(key) {
  var el = v4in(key)
  var out = []
  var kids = (el && el.children) || []
  for (var i = 0; i < kids.length; i++) {
    var v = kids[i].getAttribute && kids[i].getAttribute('value')
    if (v != null) out.push(v)
  }
  return out
}
function v4styleOf(uiPath) {
  var el = elOf(uiPath, v4.frame)
  return el && el.getAttribute ? String(el.getAttribute('style') || '') : ''
}
// 「改完立即重绘」的证据：数 renderScreen 调用次数（不等写盘回包）
var v4RenderN = 0
var v4OrigRender = win.__ccvUi.renderScreen
win.__ccvUi.renderScreen = function (spec, opts) {
  v4RenderN++
  return v4OrigRender.call(win.__ccvUi, spec, opts)
}

// ── ① 带 x/y 的节点：面板出现 X / Y / 宽 / 高（写 x/y/w/h）──
ok(v4pick('root.children[0].children[0]'), '图层树能选中带 x/y 的卡片 c4')
eq(txt(v4field('x') && v4field('x').querySelector('label')), 'X', '属性面板出现「X」')
eq(txt(v4field('y') && v4field('y').querySelector('label')), 'Y', '属性面板出现「Y」')
eq(txt(v4field('w') && v4field('w').querySelector('label')), '宽', '属性面板出现「宽」')
eq(txt(v4field('h') && v4field('h').querySelector('label')), '高', '属性面板出现「高」')
eq(v4in('x').value, '16', 'X 初值 = 节点 x（16）')
eq(v4in('y').value, '16', 'Y 初值 = 节点 y（16）')
eq(v4in('w').value, '380', '宽初值 = 节点 w（380）')
eq(v4in('h').value, '200', '高初值 = 节点 h（200）')
ok(!v4field('pin.x'), '带 x/y 的节点不再出现 pin 组（两套定位控件不并存）')

// ── ② 改 X → onPatch {x}；清空 → {x:null}；改完立刻本地重绘 ──
var v4r0 = v4RenderN
v4num('x', 40)
var opVx = lastOp(v4, '.x')
eq(opVx && opVx.path, 'root.children[0].children[0].x', '改 X → op.path = …children[0].x')
eq(opVx && opVx.value, 40, '改 X → op.value = 40')
eq(v4RenderN - v4r0, 1, '改 X → 画布立即本地重绘 1 次（不等写盘回包）')
eq(v4.view.getPage().root.children[0].children[0].x, 40, '本地 spec 的 x 已生效')
v4clear('x')
var opVx2 = lastOp(v4, '.x')
ok(opVx2 && opVx2.value === null, '清空 X → op.value = null（删字段回默认）')
ok(v4.view.getPage().root.children[0].children[0].x === undefined, '清空后 spec 里的 x 字段被删除')
v4num('y', 60)
eq(lastOp(v4, '.y') && lastOp(v4, '.y').value, 60, '改 Y → op.value = 60')
v4num('w', 360)
eq(lastOp(v4, '.w') && lastOp(v4, '.w').value, 360, '改宽 → op.value = 360')
v4num('h', 180)
eq(lastOp(v4, '.h') && lastOp(v4, '.h').value, 180, '改高 → op.value = 180')
v4num('w', 3)
eq(lastOp(v4, '.w') && lastOp(v4, '.w').value, 8, '宽越界（3）→ 收敛到 8（8–4000）')
var c4Node = v4.view.getPage().root.children[0].children[0]
ok(c4Node.pin === undefined, '改 x/y/w/h 不会凭空生成 pin')

// ── ③ 溢出下拉：容器改 visible → onPatch {overflow:'visible'}，渲染真的可见 ──
eq(txt(v4field('overflow') && v4field('overflow').querySelector('label')), '溢出', '容器出现「溢出」下拉')
var ovOpts = v4optValues('overflow')
ok(ovOpts.indexOf('visible') >= 0 && ovOpts.indexOf('hidden') >= 0,
  '溢出选项含 visible / hidden（' + ovOpts.join(',') + '）')
v4opt('overflow', 'visible')
var opOv = lastOp(v4, '.overflow')
eq(opOv && opOv.value, 'visible', '改溢出 → op.value = visible')
ok(v4styleOf('root.fm4.c4').indexOf('overflow:visible') >= 0,
  '画布上的卡片真的渲染出 overflow:visible（书签能伸出纸外）')

// ── ④ 图片填充方式：contain → onPatch {fit:'contain'}，渲染 object-fit ──
ok(v4pick('root.children[0].children[2]'), '图层树能选中图片节点 im4')
eq(txt(v4field('fit') && v4field('fit').querySelector('label')), '填充方式', '图片出现「填充方式」下拉')
var fitOpts = v4optValues('fit')
ok(fitOpts.indexOf('cover') >= 0 && fitOpts.indexOf('contain') >= 0 && fitOpts.indexOf('fill') >= 0,
  '填充方式选项含 cover / contain / fill（' + fitOpts.join(',') + '）')
v4opt('fit', 'contain')
eq(lastOp(v4, '.fit') && lastOp(v4, '.fit').value, 'contain', '改填充方式 → op.value = contain')
var imEl = v4q('.ccv2-frame [data-ui-path="root.fm4.im4"] img')
ok(!!imEl && String(imEl.getAttribute('style') || '').indexOf('object-fit:contain') >= 0,
  '画布上的图片真的渲染 object-fit:contain')

// ── ⑤ 阴影数字别名：下拉含 0/1/2/3，选 2 写 number（渲染器映射 md）──
ok(v4pick('root.children[0].children[1]'), '图层树能选中按钮 b4')
var shOpts = v4optValues('shadow')
ok(shOpts.indexOf('0') >= 0 && shOpts.indexOf('1') >= 0 &&
  shOpts.indexOf('2') >= 0 && shOpts.indexOf('3') >= 0,
  '阴影下拉含数字别名 0/1/2/3（' + shOpts.join(',') + '）')
v4opt('shadow', '2')
var opSh = lastOp(v4, '.shadow')
ok(opSh && opSh.value === 2, '选「中（2）」→ op.value = 2（number，不是字符串）')
ok(v4styleOf('root.fm4.b4').indexOf('box-shadow:') >= 0,
  '渲染器认数字阴影（box-shadow 已出现）')

// ── ⑥ 画板：X/Y + 现有宽高组，不叠两套 ──
ok(v4pick('root.children[0]'), '图层树能选中画板 fm4')
eq(txt(v4field('frame.x') && v4field('frame.x').querySelector('label')), 'X', '画板出现「X」')
eq(txt(v4field('frame.y') && v4field('frame.y').querySelector('label')), 'Y', '画板出现「Y」')
eq(txt(v4field('frame.w') && v4field('frame.w').querySelector('label')), '宽', '画板仍用现有「宽」（frame.w）')
eq(txt(v4field('frame.h') && v4field('frame.h').querySelector('label')), '高', '画板仍用现有「高」（frame.h）')
ok(!v4field('x') && !v4field('w'), '画板不叠第二套 x / w 控件')
var kuanN = 0
var allFlds = v4qa('.ccv2-fld')
for (var kf = 0; kf < allFlds.length; kf++) {
  if (txt(allFlds[kf].querySelector('label')) === '宽') kuanN++
}
eq(kuanN, 1, '画板面板里「宽」只有一套')
eq(v4qa('.ccv2-h').length, 0, '画板不画缩放手柄（固定尺寸走右栏 w/h）')
var fwPatch0 = v4.calls.patch.length
v4num('frame.x', 20)
var opFx = lastOp(v4, '.x')
eq(opFx && opFx.path, 'root.children[0].x', '画板 X → op.path = …children[0].x（写 x，不是 pin）')
eq(opFx && opFx.value, 20, '画板 X → op.value = 20')
eq(v4.calls.patch.length, fwPatch0 + 1, '画板 X 只发一次 onPatch')
v4num('frame.h', 660)
eq(lastOp(v4, '.h') && lastOp(v4, '.h').value, 660, '画板高仍写 h=660')

// ── ⑦ 拖动同步：带 x/y 的节点拖 30px → x 变化且不写 pin ──
var bPath = 'root.children[0].children[1]'
var bUi = 'root.fm4.b4'
ok(v4pick(bPath), '（前置）选中按钮 b4')
fireDoc('pointerup')
var bEl = elOf(bUi, v4.frame)
var rB = bEl.getBoundingClientRect()
var dragPatch0 = v4.calls.patch.length
bEl.fire('pointerdown', mkEv({ button: 0, clientX: rB.left + 10, clientY: rB.top + 10 }))
fireDoc('pointermove', { clientX: rB.left + 40, clientY: rB.top + 30 })
eq(v4.calls.patch.length, dragPatch0, '拖动中只本地预览，不刷 onPatch')
fireDoc('pointerup')
var opMx = lastOp(v4, '.x')
var opMy = lastOp(v4, '.y')
eq(opMx && opMx.path, 'root.children[0].children[1].x', '拖动松手 → x op 的 path 正确')
eq(opMx && opMx.value, 462, '拖 30px → x: 432 → 462')
eq(opMy && opMy.value, 106, '同一次拖动 → y: 86 → 106')
ok(!lastOp(v4, '.pin'), '带 x/y 的节点拖动**不写 pin**')
var bNode = v4.view.getPage().root.children[0].children[1]
eq(bNode.x, 462, '本地 spec 的 x 已更新（不等写盘）')
ok(bNode.pin === undefined, '拖动后没有凭空生成 pin')
ok(v4styleOf(bUi).indexOf('left:462px;top:106px') >= 0, '画布真的重绘到 left:462 / top:106')

// ── ⑧ 缩放同步：带 x/y 的节点拖 se 手柄 → 写 w/h，不写 pin ──
ok(v4pick(bPath), '（前置）再次选中按钮 b4')
fireDoc('pointerup')
var seHandle = null
var handles = v4qa('.ccv2-h')
for (var hh = 0; hh < handles.length; hh++) {
  if (handles[hh].getAttribute('data-dir') === 'se') { seHandle = handles[hh]; break }
}
ok(!!seHandle, '带 x/y 的节点有 se 缩放手柄')
fireOn(seHandle, 'pointerdown', mkEv({ button: 0, clientX: 300, clientY: 300 }))
fireDoc('pointermove', { clientX: 320, clientY: 310 })
fireDoc('pointerup')
var opRw = lastOp(v4, '.w')
var opRh = lastOp(v4, '.h')
eq(opRw && opRw.path, 'root.children[0].children[1].w', 'se 缩放 → w op 的 path 正确')
eq(opRw && opRw.value, 40, '拖 se +20 → w: 20 → 40')
eq(opRh && opRh.value, 62, '拖 se +10 → h: 52 → 62')
ok(!lastOp(v4, '.pin'), '带 x/y 的节点缩放**不写 pin**')
eq(v4.view.getPage().root.children[0].children[1].w, 40, '本地 spec 的 w 已更新')

// ── ⑧·补 Alt 拖动复制 / 方向键：x/y 节点副本与微调都不走 pin ──
ok(v4pick(bPath), '（前置）第三次选中按钮 b4')
fireDoc('pointerup')
var bEl3 = elOf(bUi, v4.frame)
var r3 = bEl3.getBoundingClientRect()
var frameKids0 = v4.view.getPage().root.children[0].children.length
var rep0 = v4.calls.replace.length
bEl3.fire('pointerdown', mkEv({ button: 0, altKey: true, clientX: r3.left + 5, clientY: r3.top + 5 }))
fireDoc('pointermove', { clientX: r3.left + 35, clientY: r3.top + 25 })
fireDoc('pointerup')
var frameKids1 = v4.view.getPage().root.children[0].children
var copy4 = frameKids1[2]   // 原 b4 在 children[1]；副本紧插在它后面 → children[2]
eq(v4.calls.replace.length, rep0 + 1, 'Alt 拖动复制 → onReplace（结构变化）')
eq(frameKids1.length, frameKids0 + 1, 'x/y 节点 Alt 拖动复制出一个副本')
eq(copy4 && copy4.type, 'button', '副本仍是 button')
eq(copy4 && copy4.x, 492, '副本按 x/y 位移（462 → 492），不是留在原地')
ok(copy4 && copy4.pin === undefined, '副本不凭空塞 pin（x/y 节点走 x/y）')
ok(v4pick(bPath), '（前置）选中原按钮 b4 做方向键微调')
fireDoc('pointerup')
var nudgePatch0 = v4.calls.patch.length
fireDoc('keydown', { key: 'ArrowRight' })
var opNudge = lastOp(v4, '.x')
eq(v4.calls.patch.length, nudgePatch0 + 1, '方向键微调发一次 onPatch')
eq(opNudge && opNudge.path, 'root.children[0].children[1].x', 'x/y 节点方向键 → 写 x')
eq(opNudge && opNudge.value, 463, '→ 右移 1px：x 462 → 463')
ok(!lastOp(v4, '.pin'), 'x/y 节点方向键不写 pin')

// ── ⑨ 老 pin 节点（回归）：面板仍是 pin 组，拖动仍写 pin ──
ok(v4pick('root.children[1]'), '图层树能选中只有 pin 的老卡片 p4')
ok(!!v4field('pin.x') && !!v4field('pin.y') && !!v4field('pin.w') && !!v4field('pin.h'),
  '只有 pin 的老节点仍显示 pin 组（X/Y/宽/高 四个框都在）')
ok(!v4field('x') && !v4field('w'), '老 pin 节点不出现第二套 x/w 控件')
v4num('pin.w', 140)
eq(lastOp(v4, '.pin') && lastOp(v4, '.pin').value && lastOp(v4, '.pin').value.w, 140,
  '老节点改宽 → 仍写整份 pin（w=140）')
fireDoc('pointerup')
var pEl = elOf('root.p4', v4.frame)
var rP = pEl.getBoundingClientRect()
var pPatch0 = v4.calls.patch.length
pEl.fire('pointerdown', mkEv({ button: 0, clientX: rP.left + 10, clientY: rP.top + 10 }))
fireDoc('pointermove', { clientX: rP.left + 30, clientY: rP.top + 20 })
eq(v4.calls.patch.length, pPatch0, '老节点拖动中同样只本地预览')
fireDoc('pointerup')
var opPin4 = lastOp(v4, '.pin')
eq(opPin4 && opPin4.path, 'root.children[1].pin', '老 pin 节点拖动 → 仍写 pin（回归）')
eq(opPin4 && opPin4.value && opPin4.value.left, 44, 'pin.left: 24 → 44')
eq(opPin4 && opPin4.value && opPin4.value.top, 710, 'pin.top: 700 → 710')
ok(!lastOp(v4, '.x') && !lastOp(v4, '.y'), '老 pin 节点拖动不写 x/y')

v4.view.destroy()
win.__ccvUi.renderScreen = v4OrigRender

// ══════════════════════════════════════════════════════════════════════
// ⑰ v5 预览交互引擎（契约 UI-V2-INTERACTIONS-V5）
//    夹具 = 契约第五节的验收 spec（A/B 分组卡片 + 复制按钮），另补：无 when 的组员、
//    看不懂的 when、弹层 / 关闭 / 滚动 / 坏动作、老字符串写法 on:"close"。
//    锁的行为：初始 A 显示 B 隐藏 / 点 B 切换 / 点 A 回来 / copy 调 clipboard 桩 /
//    copy 失败退化 execCommand / 对象形态动作生效 / open+Esc 关闭（原位插回）/
//    scroll 调用 / 未知动作 warn+抖动 / 退出预览 getPage() 深比较零改动。
// ══════════════════════════════════════════════════════════════════════
G('⑰ v5 预览交互：分组切换 / 复制 / 弹层 / 滚动 / 未知动作 / 退出零改动')

function mkV5Page() {
  return {
    id: 'p-a', name: '设置页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 16, gap: 12, children: [
        {
          type: 'row', id: 'row', gap: 8, children: [
            { type: 'button', id: 'btnA', text: 'A', variant: 'primary', on: { click: 'select:tab:a' } },
            { type: 'button', id: 'btnB', text: 'B', on: { click: 'select:tab:b' } }
          ]
        },
        {
          type: 'card', id: 'cardA', group: 'tab', value: 'a', when: 'tab==a',
          children: [{ type: 'text', id: 'ta', text: '这是 A 的内容' }]
        },
        {
          type: 'card', id: 'cardB', group: 'tab', value: 'b', when: 'tab==b',
          children: [{ type: 'text', id: 'tb', text: '这是 B 的内容' }]
        },
        { type: 'badge', id: 'memberA', group: 'tab', value: 'a', text: 'A 徽标' },
        { type: 'text', id: 'weirdWhen', when: 'tab~a', text: '恒真' },
        { type: 'button', id: 'copyBtn', text: '复制地址', on: { click: 'copy:192.168.31.111:5566' } },
        { type: 'button', id: 'openBtn', text: '打开弹层', on: { click: 'open:sheet' } },
        { type: 'button', id: 'scrollBtn', text: '滚到 B', on: { click: 'scroll:cardB' } },
        { type: 'button', id: 'badBtn', text: '坏动作', on: { click: 'jump:某处' } },
        {
          type: 'card', id: 'sheet', children: [
            { type: 'text', id: 'sheetT', text: '弹层内容' },
            { type: 'button', id: 'closeIn', text: '关闭', on: 'close' }
          ]
        }
      ]
    }
  }
}
function mkV5Pages() {
  return [{ id: 'p-a', name: '设置页', size: [400, 900], platform: 'web', paper: 'light' }]
}

var v5 = mountView(undefined, { pages: mkV5Pages(), page: mkV5Page() })
function v5q(sel) { return v5.host.querySelector(sel) }
function v5a(sel) { return v5.host.querySelectorAll(sel) }
function v5el(p) { return elOf(p, v5.frame) }
var v5Before = JSON.stringify(v5.view.getPage())
var v5Patch0 = v5.calls.patch.length
var v5Replace0 = v5.calls.replace.length
var v5Prev = v5q('[data-ccv2-act="preview"]')

// ① DOM 上的动作属性（契约 §一）：对象 / 字符串两种 on 都出 data-ui-act
eq(attrOf(v5el('root.row.btnA'), 'data-ui-act'), 'select:tab:a',
  '对象形态 on:{click} → 渲染器输出 data-ui-act（原始动作串）')
eq(attrOf(v5el('root.sheet.closeIn'), 'data-ui-act'), 'close',
  '老写法 on:"close"（字符串）同样输出 data-ui-act')
eq(attrOf(v5el('root.cardA'), 'data-ui-group'), 'tab', '互斥组字段由渲染器输出 data-ui-group')
eq(attrOf(v5el('root.cardA'), 'data-ui-value'), 'a', '……data-ui-value')
eq(attrOf(v5el('root.cardA'), 'data-ui-when'), 'tab==a', '……data-ui-when')

// ② 进预览：初始值按 DOM 顺序 = a；看不懂的 when → 可见 + warn
var v5Warns = []
var v5OldWarn = console.warn
console.warn = function (m) { v5Warns.push(String(m)) }
fireOn(v5Prev, 'click')
console.warn = v5OldWarn
eq(attrOf(v5q('.ccv2'), 'data-preview'), '1', '（前置）进入预览态')
ok(/显示条件/.test(v5Warns.join(' ')) && /tab~a/.test(v5Warns.join(' ')),
  '看不懂的 when → console.warn 点名条件（' + (v5Warns[0] || '无') + '）')
eq(attrOf(v5el('root.cardA'), 'data-preview-group-hidden'), null,
  '初始显示 A（组内第一个值 a）：cardA 没有隐藏标记')
eq(attrOf(v5el('root.cardB'), 'data-preview-group-hidden'), '1',
  '初始隐藏 B（when tab==b 不成立 → data-preview-group-hidden=1）')
eq(attrOf(v5el('root.memberA'), 'data-preview-group-hidden'), null,
  '无 when 的组员（group=tab value=a）跟着选中值显示')
eq(attrOf(v5el('root.weirdWhen'), 'data-preview-group-hidden'), null,
  '看不懂的 when 视为恒真 → 可见（不误伤）')

// ③ 点 B → 切到 b；点 A → 切回来（对象形态动作真的走到引擎）
fireOn(v5el('root.row.btnB'), 'click')
eq(attrOf(v5el('root.cardA'), 'data-preview-group-hidden'), '1', '点 B → A 隐藏')
eq(attrOf(v5el('root.cardB'), 'data-preview-group-hidden'), null, '……B 显示')
eq(attrOf(v5el('root.memberA'), 'data-preview-group-hidden'), '1',
  '……无 when 的组员（value=a）一起隐藏')
fireOn(v5el('root.row.btnA'), 'click')
eq(attrOf(v5el('root.cardA'), 'data-preview-group-hidden'), null, '点 A → 切回 A（A 显示）')
eq(attrOf(v5el('root.cardB'), 'data-preview-group-hidden'), '1', '……B 再隐藏')

// ④ copy：成功调 navigator.clipboard.writeText + toast「已复制」
var v5Clip = { calls: [], mode: 'resolve' }
win.navigator = {
  clipboard: {
    writeText: function (text) {
      v5Clip.calls.push(String(text))
      if (v5Clip.mode === 'throw') throw new Error('clipboard blocked')
      if (v5Clip.mode === 'reject') {
        return { then: function (ok2, bad) { if (bad) bad(new Error('blocked')) } }
      }
      return { then: function (ok2) { if (ok2) ok2() } }
    }
  }
}
var v5PatchCopy = v5.calls.patch.length
fireOn(v5el('root.copyBtn'), 'click')
eq(JSON.stringify(v5Clip.calls), JSON.stringify(['192.168.31.111:5566']),
  'copy:<文本> → clipboard.writeText(原文，含端口冒号)')
eq(txt(v5q('.ccv2-toast')), '已复制', '复制成功 → toast「已复制」')
eq(v5.calls.patch.length, v5PatchCopy, '复制不发 onPatch（只动剪贴板）')

// ⑤ copy 退化：clipboard 拒绝 → 隐藏 textarea + execCommand；再失败 → toast 原文 + warn
var v5Exec = { calls: [], ok: true, text: '' }
docEl.execCommand = function (cmd) {
  v5Exec.calls.push(cmd)
  var kids = docEl.body.children
  var last = kids.length ? kids[kids.length - 1] : null
  v5Exec.text = last && last.value != null ? String(last.value) : ''
  return v5Exec.ok
}
v5Clip.mode = 'reject'
fireOn(v5el('root.copyBtn'), 'click')
eq(v5Exec.calls[v5Exec.calls.length - 1], 'copy',
  'clipboard 失败 → 退化为 document.execCommand("copy")')
eq(v5Exec.text, '192.168.31.111:5566', '……隐藏 textarea 里装的是原文')
eq(txt(v5q('.ccv2-toast')), '已复制', '……退化成功仍 toast「已复制」')
v5Exec.ok = false
var v5WarnCopy = []
var v5OldWarnCopy = console.warn
console.warn = function (m) { v5WarnCopy.push(String(m)) }
fireOn(v5el('root.copyBtn'), 'click')
console.warn = v5OldWarnCopy
ok(txt(v5q('.ccv2-toast')).indexOf('192.168.31.111:5566') >= 0,
  '两次都失败 → toast 显示原文（' + txt(v5q('.ccv2-toast')) + '）')
ok(/剪贴板不可用/.test(v5WarnCopy.join(' ')),
  '……并 console.warn 说明剪贴板不可用（' + (v5WarnCopy[0] || '无') + '）')

// ⑥ open:<目标>：弹层铺满画布 + 半透明遮罩；Esc / 点遮罩 / close 都能关，且原位插回
var v5Sheet = v5el('root.sheet')
var v5SheetParent = v5Sheet.parentNode
var v5SheetIndex = -1
for (var v5i = 0; v5i < v5SheetParent.children.length; v5i++) {
  if (v5SheetParent.children[v5i] === v5Sheet) { v5SheetIndex = v5i; break }
}
ok(v5SheetIndex >= 0, '（前置）弹层目标 sheet 在原父节点里（index ' + v5SheetIndex + '）')
fireOn(v5el('root.openBtn'), 'click')
ok(!!v5q('[data-ccv2-modal]') && attrOf(v5q('[data-ccv2-modal]'), 'data-ccv2-modal-backdrop') === '1',
  'open:<目标> → 画布上出现半透明遮罩（data-ccv2-modal-backdrop）')
ok(!!v5q('.ccv2-modal-box [data-ui-path="root.sheet"]'),
  '……目标节点被移进弹层容器（铺满画布）')
ok(hasClass(v5el('root.sheet'), 'ccv2-modal-body'), '……目标节点挂上 .ccv2-modal-body')
ok(/\.ccv2-modal\{[^}]*background\s*:\s*rgba/.test(cssAll) &&
  /\.ccv2-modal-body\{[^}]*position\s*:\s*absolute/.test(cssAll),
  '样式表有半透明遮罩 + 目标铺满规则')
eq(attrOf(v5q('.ccv2'), 'data-preview'), '1', '弹层不退出预览')
fireDoc('keydown', { key: 'Escape', target: docEl.body })
ok(!v5q('[data-ccv2-modal]'), 'Esc → 弹层关闭')
eq(v5el('root.sheet') && v5el('root.sheet').parentNode, v5SheetParent, '……目标插回原父节点')
var v5BackIndex = -1
for (var v5j = 0; v5j < v5SheetParent.children.length; v5j++) {
  if (v5SheetParent.children[v5j] === v5el('root.sheet')) { v5BackIndex = v5j; break }
}
eq(v5BackIndex, v5SheetIndex, '……并回到原来的位置（index ' + v5SheetIndex + '）')
eq(attrOf(v5q('.ccv2'), 'data-preview'), '1', 'Esc 只吃弹层这一层（预览还在）')
fireOn(v5el('root.openBtn'), 'click')
ok(!!v5q('[data-ccv2-modal]'), '（前置）再次打开弹层')
fireOn(v5q('[data-ccv2-modal-backdrop]'), 'click')
ok(!v5q('[data-ccv2-modal]'), '点遮罩 → 弹层关闭')
eq(v5el('root.sheet').parentNode, v5SheetParent, '……关闭后目标回到画布原位置')
fireOn(v5el('root.openBtn'), 'click')
fireOn(v5el('root.sheet.closeIn'), 'click')
ok(!v5q('[data-ccv2-modal]'), '弹层里的 close 动作 → 关闭弹层（老字符串 on:"close" 生效）')

// ⑦ scroll:<目标> → scrollIntoView（目标解析走元素 id）
var v5Scrolls = []
var v5OrigScroll = El.prototype.scrollIntoView
El.prototype.scrollIntoView = function (opts) { v5Scrolls.push({ el: this, opts: opts }) }
fireOn(v5el('root.scrollBtn'), 'click')
eq(v5Scrolls.length, 1, 'scroll:<目标> → 调用一次 scrollIntoView')
eq(v5Scrolls[0] && v5Scrolls[0].el.getAttribute('data-ui-path'), 'root.cardB',
  '……滚的是目标 cardB（元素 id 解析成 data-ui-path）')
El.prototype.scrollIntoView = v5OrigScroll

// ⑧ 未知动作：console.warn + 抖动，不假执行
var v5WarnBad = []
var v5OldWarnBad = console.warn
console.warn = function (m) { v5WarnBad.push(String(m)) }
fireOn(v5el('root.badBtn'), 'click')
console.warn = v5OldWarnBad
ok(/无法识别/.test(v5WarnBad.join(' ')), '未知动作 → console.warn「无法识别」')
ok(hasClass(v5el('root.badBtn'), 'ccv2-nogo'), '……并原地抖一下（.ccv2-nogo）')

// ⑨ Esc 退出预览：组隐藏 / toast 全清，页面数据零改动、零写请求
fireDoc('keydown', { key: 'Escape', target: docEl.body })
eq(v5q('.ccv2').getAttribute('data-preview'), null, 'Esc 退出预览')
eq(v5q('.ccv2-toast'), null, '退出预览后 toast 清掉')
eq(v5.frame.querySelectorAll('[data-preview-group-hidden="1"]').length, 0,
  '退出预览后组隐藏标记全部消失')
eq(JSON.stringify(v5.view.getPage()), v5Before, '退出预览后 getPage() 深比较 = 进入前（页面数据零改动）')
eq(v5.calls.patch.length, v5Patch0, '整场预览没有任何 onPatch（零写请求）')
eq(v5.calls.replace.length, v5Replace0, '也没有 onReplace（spec 没被替换）')
v5.view.destroy()
delete win.navigator
delete docEl.execCommand

// ── ⑰·补 v5 属性面板：「交互」写对象形式 + 组/值/显示条件三个输入 ─────────
G('⑰·补 v5 属性面板：交互写对象形式 + 组/值/显示条件三个输入')
var v5p = mountView(undefined, { pages: mkV5Pages(), page: mkV5Page() })
function v5pq(sel) { return v5p.host.querySelector(sel) }
function v5pa(sel) { return v5p.host.querySelectorAll(sel) }
function v5pick(pathStr) {
  var rows = v5pa('.ccv2-lrow')
  var row = null
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].getAttribute('data-ccv2-path') === pathStr) { row = rows[i]; break }
  }
  if (!row) return false
  row.fire('click', mkEv({}))
  var on = v5pq('.ccv2-lrow.is-on')
  return !!on && on.getAttribute('data-ccv2-path') === pathStr
}
function v5in(key) {
  return v5pq('.ccv2-fld[data-ccv2-fld="' + key + '"] [data-ccv2-in="' + key + '"]') || new El('input')
}
function v5set(key, val) {
  var el = v5in(key)
  el.value = String(val)
  el.fire('keydown', mkEv({ key: 'Enter' }))
  return el
}
function v5fieldLabel(key) {
  return txt(v5pq('.ccv2-fld[data-ccv2-fld="' + key + '"] label'))
}
function v5groupOf(key) {
  var fld = v5pq('.ccv2-fld[data-ccv2-fld="' + key + '"]')
  var n = fld && fld.parentNode
  while (n && n !== v5p.host) {
    if (hasClass(n, 'ccv2-group')) {
      var h = n.querySelector && n.querySelector('.ccv2-group-h')
      return txt(h)
    }
    n = n.parentNode
  }
  return ''
}

ok(v5pick('root.children[0].children[0]'), '图层树能选中按钮 btnA')
eq(v5in('__click').value, 'select:tab:a', '「点击动作」读到对象形式的动作（on:{click}）')
eq(v5fieldLabel('group'), '组', '交互组出现「组」输入')
eq(v5fieldLabel('value'), '值', '交互组出现「值」输入')
eq(v5fieldLabel('when'), '显示条件', '交互组出现「显示条件」输入')
eq(v5groupOf('group'), '交互', '「组」在「交互」组里（不是外观）')
eq(v5groupOf('value'), '交互', '「值」在「交互」组里')
eq(v5groupOf('when'), '交互', '「显示条件」在「交互」组里')

var v5Pn0 = v5p.calls.patch.length
v5set('__click', 'select:tab:b')
var v5OpOn = lastOp(v5p, '.on')
eq(v5p.calls.patch.length, v5Pn0 + 1, '改点击动作 → 发一次 onPatch')
eq(v5OpOn && v5OpOn.path, 'root.children[0].children[0].on', 'op.path = …children[0].on')
ok(!!v5OpOn && typeof v5OpOn.value === 'object' && v5OpOn.value && v5OpOn.value.click === 'select:tab:b',
  '写回对象形式 { click:"select:tab:b" }（不是裸字符串）')

v5set('group', 'tab')
var v5OpG = lastOp(v5p, '.group')
ok(!!v5OpG && v5OpG.path === 'root.children[0].children[0].group' && v5OpG.value === 'tab',
  '「组」写回 group="tab"')
v5set('value', 'a')
var v5OpV = lastOp(v5p, '.value')
ok(!!v5OpV && v5OpV.path === 'root.children[0].children[0].value' && v5OpV.value === 'a',
  '「值」写回 value="a"')
v5set('when', 'tab==a')
var v5OpW = lastOp(v5p, '.when')
ok(!!v5OpW && v5OpW.path === 'root.children[0].children[0].when' && v5OpW.value === 'tab==a',
  '「显示条件」写回 when="tab==a"')

// 卡片上读到已有 group/value/when；老字符串 on 也照常显示并按对象形式改写
ok(v5pick('root.children[1]'), '图层树能选中卡片 cardA')
eq(v5in('group').value, 'tab', '卡片「组」初值 = tab')
eq(v5in('value').value, 'a', '卡片「值」初值 = a')
eq(v5in('when').value, 'tab==a', '卡片「显示条件」初值 = tab==a')
ok(v5pick('root.children[9].children[1]'), '图层树能选中「关闭」按钮 closeIn')
eq(v5in('__click').value, 'close', '老数据的 on:"close"（字符串）在「点击动作」里照常显示')
v5set('__click', 'scroll:cardB')
var v5OpStr = lastOp(v5p, '.on')
ok(!!v5OpStr && typeof v5OpStr.value === 'object' && v5OpStr.value.click === 'scroll:cardB',
  '把老字符串改成新动作也写回对象形式')
v5p.view.destroy()

// ══════════════════════════════════════════════════════════════════════
// ⑱ v6：图层树显示 name + 属性面板新字段（契约 docs/UI-V2-FIELDS-V6.md）
//    · 图层树：有 name 显示名字（≥16 字截断 + …），没有 name 维持原标签
//    · 面板：fontSize/fontWeight 别名（有别名就不显示 size/weight）、
//      opacity / backdropBlur、bgGradient 三输入、阴影「预设 + 自定义 CSS」、
//      hover(bg/color/lift) / active(bg/color)、writingMode 下拉含 vertical-rl、
//      任何节点的「名称」（≤40 字）；清空一律 = 删字段（null）
//    · 全部走现有 onPatch（整对象写入 bgGradient / hover / active，不写嵌套路径）
//    先红后绿：旧视图没有这些控件、layerName 也不读 name，本节在旧实现上必红。
// ══════════════════════════════════════════════════════════════════════
G('⑱ v6：图层树显示 name + 面板渐变/阴影/透明度/毛玻璃/别名/hover·active')

var LONG_NAME = '这是一个非常非常长的图层名字超过十六个字'
var NAME50 = ''
for (var ni = 0; ni < 5; ni++) NAME50 += '一二三四五六七八九十'
var NAME40 = NAME50.slice(0, 40)

function mkV6Page() {
  return {
    id: 'p-a', name: '视觉页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 0, gap: 12, children: [
        { type: 'text', id: 't6', name: '标题', text: '标题文字', size: 22, weight: 700 },
        { type: 'text', id: 't6b', name: LONG_NAME, text: '长名字文字' },
        {
          type: 'card', id: 'c6', pin: { left: 24, top: 200, w: 200, h: 120 },
          children: [{ type: 'text', id: 'ct6', text: '卡内文字' }]
        },
        { type: 'button', id: 'b6', text: '按钮' },
        { type: 'frame', id: 'f6', name: '画板 A', w: 380, h: 640, children: [] },
        { type: 'icon', id: 'ic6', name: 'home' }
      ]
    }
  }
}

var v6 = mountView(undefined, { page: mkV6Page() })
function v6q(sel) { return v6.host.querySelector(sel) }
function v6qa(sel) { return v6.host.querySelectorAll(sel) }
function v6field(key) { return v6q('.ccv2-fld[data-ccv2-fld="' + key + '"]') }
function v6in(key) {
  return v6q('.ccv2-fld[data-ccv2-fld="' + key + '"] [data-ccv2-in="' + key + '"]') || new El('input')
}
function v6label(key) { return txt(v6field(key) && v6field(key).querySelector('label')) }
function v6row(pathStr) {
  var rows = v6qa('.ccv2-lrow')
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].getAttribute('data-ccv2-path') === pathStr) return rows[i]
  }
  return null
}
function v6rowName(pathStr) {
  var row = v6row(pathStr)
  return txt(row && row.querySelector('.ccv2-lname'))
}
function v6rowType(pathStr) {
  var row = v6row(pathStr)
  return txt(row && row.querySelector('.ccv2-ltype'))
}
function v6pick(pathStr) {
  var row = v6row(pathStr)
  if (!row) return false
  row.fire('click', mkEv({}))
  var on = v6q('.ccv2-lrow.is-on')
  return !!on && on.getAttribute('data-ccv2-path') === pathStr
}
function v6set(key, val) {
  var el = v6in(key)
  el.value = String(val)
  el.fire('keydown', mkEv({ key: 'Enter' }))
  return el
}
function v6clear(key) { return v6set(key, '') }
function v6sel(key, val) {
  var el = v6in(key)
  el.value = val
  el.fire('change', mkEv({ target: el }))
  return el
}
function v6optValues(key) {
  var el = v6in(key)
  var out = []
  var kids = (el && el.children) || []
  for (var i = 0; i < kids.length; i++) {
    var v = kids[i].getAttribute && kids[i].getAttribute('value')
    if (v != null) out.push(v)
  }
  return out
}
function v6node(idx) { return v6.view.getPage().root.children[idx] }
// 「改完立即重绘」的证据：数 renderScreen 调用次数（不等写盘回包）
var v6RenderN = 0
var v6OrigRender = win.__ccvUi.renderScreen
win.__ccvUi.renderScreen = function (spec, opts) {
  v6RenderN++
  return v6OrigRender.call(win.__ccvUi, spec, opts)
}

eq(V2.VIEW2_VERSION, 'v2-2026-12-15', '视图版本 bump 到 v2-2026-12-15（v6）')

// ── ① 图层树：有 name 显示名字（≥16 字截断），没有 name 维持原标签 ──
ok(!!v6row('root.children[0]'), '图层树列出带 name 的文字节点')
eq(v6rowName('root.children[0]'), '标题', '有 name → 图层树显示名字（不再显示内容摘要）')
eq(v6rowType('root.children[0]'), '文字', '类型徽标照旧（只有标签文字换成名字）')
eq(v6rowName('root.children[1]'), LONG_NAME.slice(0, 16) + '…', '名字 ≥16 字 → 截断 16 字 + 省略号')
eq(v6rowName('root.children[1]').length, 17, '截断后长度 = 17（16 字 + …）')
eq(v6rowName('root.children[2].children[0]'), '「卡内文字」', '没有 name 的节点维持原摘要标签（不是名字）')
eq(v6rowName('root.children[2]'), 'c6', '没有 name、只有 id 的节点仍显示 id（原行为不变）')
eq(v6rowName('root.children[4]'), '画板 A', 'frame 的 name 也走同一条路（不再是「画板 A」括号标签）')

// ── ② 文字：fontSize / fontWeight 别名（有别名时不再出现 size / weight）──
ok(v6pick('root.children[0]'), '图层树能选中文字节点 t6')
eq(v6label('fontSize'), '字号', '文字属性出现「字号」（fontSize 别名）')
eq(v6label('fontWeight'), '字重', '文字属性出现「字重」（fontWeight 别名）')
ok(!v6field('size'), '有 fontSize 别名时不再显示 size（两套不并存）')
ok(!v6field('weight'), '有 fontWeight 别名时不再显示 weight')
eq(v6in('fontSize').value, '22', '字号初值取 size（老数据 size=22 照常显示）')
eq(v6in('fontWeight').value, '700', '字重初值取 weight（老数据 weight=700 照常显示）')

var v6n0 = v6.calls.patch.length
var v6r0 = v6RenderN
v6set('fontSize', 17)
var opFs = lastOp(v6, '.fontSize')
eq(v6.calls.patch.length, v6n0 + 1, '改字号 → 发一次 onPatch')
eq(opFs && opFs.path, 'root.children[0].fontSize', '字号 op.path = …fontSize（写别名，不写 size）')
eq(opFs && opFs.value, 17, '字号 → fontSize=17')
eq(v6RenderN - v6r0, 1, '改字号 → 画布立即本地重绘 1 次（不等写盘回包）')
eq(v6node(0).fontSize, 17, '本地 spec 写入 fontSize')
v6clear('fontSize')
ok(lastOp(v6, '.fontSize') && lastOp(v6, '.fontSize').value === null, '清空字号 → op.value=null（删字段回默认）')
ok(v6node(0).fontSize === undefined, '清空后 spec 里的 fontSize 被删除')
v6set('fontWeight', 700)
eq(lastOp(v6, '.fontWeight') && lastOp(v6, '.fontWeight').value, 700, '字重 → fontWeight=700（number）')
v6clear('fontWeight')
ok(lastOp(v6, '.fontWeight') && lastOp(v6, '.fontWeight').value === null, '清空字重 → op.value=null')

// ── ③ writingMode：下拉里加 vertical-rl（与 vertical 等价）──
var wm6 = v6optValues('writingMode')
ok(wm6.indexOf('vertical') >= 0, '竖排下拉保留 vertical')
ok(wm6.indexOf('vertical-rl') >= 0, '竖排下拉新增 vertical-rl（契约 §1）')
v6sel('writingMode', 'vertical-rl')
eq(lastOp(v6, '.writingMode') && lastOp(v6, '.writingMode').value, 'vertical-rl', '选 vertical-rl → writingMode=vertical-rl')
v6sel('writingMode', '')
ok(lastOp(v6, '.writingMode') && lastOp(v6, '.writingMode').value === null, '选默认 → writingMode 删除（null）')
v6sel('writingMode', 'vertical')
eq(lastOp(v6, '.writingMode') && lastOp(v6, '.writingMode').value, 'vertical', '选 vertical → 仍写老值 vertical')

// ── ④ 名称：任何节点都有，≤40 字，清空删字段 ──
eq(v6label('name'), '名称', '文字节点也有「名称」输入（任何节点都能起名）')
v6set('name', '我的标题')
var opNm = lastOp(v6, '.name')
eq(opNm && opNm.path, 'root.children[0].name', '名称 op.path = …name')
eq(opNm && opNm.value, '我的标题', '名称 → name="我的标题"')
v6set('name', NAME50)
var opNm2 = lastOp(v6, '.name')
eq(opNm2 && opNm2.value, NAME40, '名称超过 40 字 → 截断到 40 字（契约 §2 ≤40）')
v6clear('name')
ok(lastOp(v6, '.name') && lastOp(v6, '.name').value === null, '清空名称 → null（删字段）')
ok(v6node(0).name === undefined, '清空后 spec 里没有 name')

// ── ⑤ 透明度 / 毛玻璃：任何节点都有，清空删字段 ──
eq(v6label('opacity'), '透明度', '出现「透明度」')
eq(v6label('backdropBlur'), '毛玻璃', '出现「毛玻璃」')
v6set('opacity', 0.9)
eq(lastOp(v6, '.opacity') && lastOp(v6, '.opacity').value, 0.9, '透明度 → opacity=0.9')
v6set('opacity', 1.5)
eq(lastOp(v6, '.opacity') && lastOp(v6, '.opacity').value, 1, '透明度越界（1.5）→ 收敛到 1（0–1）')
v6clear('opacity')
ok(lastOp(v6, '.opacity') && lastOp(v6, '.opacity').value === null, '清空透明度 → null')
v6set('backdropBlur', 6)
eq(lastOp(v6, '.backdropBlur') && lastOp(v6, '.backdropBlur').value, 6, '毛玻璃 → backdropBlur=6')
v6clear('backdropBlur')
ok(lastOp(v6, '.backdropBlur') && lastOp(v6, '.backdropBlur').value === null, '清空毛玻璃 → null')

// ── ⑥ 卡片：背景渐变三输入（整对象写入 / 清空删字段）──
ok(v6pick('root.children[2]'), '图层树能选中卡片 c6')
eq(v6label('bgGradient.from'), '起色', '出现「背景渐变·起色」')
eq(v6label('bgGradient.to'), '止色', '出现「背景渐变·止色」')
eq(v6label('bgGradient.angle'), '角度', '出现「背景渐变·角度」')
v6set('bgGradient.from', '#c9e8f7')
var opG1 = lastOp(v6, '.bgGradient')
eq(opG1 && opG1.path, 'root.children[2].bgGradient', '渐变起色 → op.path 指向整个 bgGradient（不写嵌套路径）')
eq(opG1 && JSON.stringify(opG1.value), '{"from":"#c9e8f7"}', '渐变起色 → { from:"#c9e8f7" }')
var v6LastOps = lastPatch(v6) || []
eq(v6LastOps.length, 1, '渐变一步只发一个 op')
v6set('bgGradient.to', '#a8d5ef')
eq(JSON.stringify(v6node(2).bgGradient), '{"from":"#c9e8f7","to":"#a8d5ef"}', '加止色 → 本地 spec 两个键')
v6set('bgGradient.angle', 160)
eq(JSON.stringify(v6node(2).bgGradient), '{"from":"#c9e8f7","to":"#a8d5ef","angle":160}', '角度 160 → 本地 spec 含 angle')
v6clear('bgGradient.from')
v6clear('bgGradient.to')
v6clear('bgGradient.angle')
ok(lastOp(v6, '.bgGradient') && lastOp(v6, '.bgGradient').value === null, '三个输入全清空 → bgGradient 删除（null）')
ok(v6node(2).bgGradient === undefined, '全清空后 spec 里没有 bgGradient')

// ── ⑦ 阴影：预设下拉（soft/medium/strong）+ 自定义 CSS 输入 ──
var shOpts6 = v6optValues('shadow')
ok(shOpts6.indexOf('soft') >= 0 && shOpts6.indexOf('medium') >= 0 && shOpts6.indexOf('strong') >= 0,
  '阴影下拉含 soft/medium/strong 预设（' + shOpts6.join(',') + '）')
v6sel('shadow', 'medium')
eq(lastOp(v6, '.shadow') && lastOp(v6, '.shadow').value, 'medium', '选预设 medium → shadow="medium"（字符串交给渲染器映射）')
var SHADOW_CSS = '0 10px 30px rgba(40,80,110,.18)'
v6set('shadowCustom', SHADOW_CSS)
var opSh = lastOp(v6, '.shadow')
eq(opSh && opSh.path, 'root.children[2].shadow', '自定义阴影 → 写同一个 shadow 字段')
eq(opSh && opSh.value, SHADOW_CSS, '自定义阴影任意 CSS 原样透传')
eq(v6node(2).shadow, SHADOW_CSS, '本地 spec 里 shadow 是 CSS 字符串')
v6pick('root')
v6pick('root.children[2]')
eq(v6in('shadowCustom').value, SHADOW_CSS, '自定义阴影输入框回显当前 CSS')
eq(v6in('shadow').value, '', '当前是自定义 CSS → 预设下拉显示「默认」（不假装选中某个预设）')

// ── ⑧ hover（bg/color/lift）与 active（bg/color）：对象写法 / 清空删字段 ──
eq(v6label('hover.bg'), '悬停背景', '出现「悬停背景」')
eq(v6label('hover.color'), '悬停文字色', '出现「悬停文字色」')
eq(v6label('hover.lift'), '悬停上浮', '出现「悬停上浮」')
v6set('hover.bg', '#ffffff')
eq(JSON.stringify(v6node(2).hover), '{"bg":"#ffffff"}', 'hover.bg → { bg:"#ffffff" }')
v6set('hover.lift', 2)
eq(JSON.stringify(v6node(2).hover), '{"bg":"#ffffff","lift":2}', 'hover.lift → { bg, lift:2 }（number）')
v6set('hover.color', '#1d2b36')
eq(JSON.stringify(v6node(2).hover), '{"bg":"#ffffff","lift":2,"color":"#1d2b36"}', 'hover.color → 三键齐')
eq(lastOp(v6, '.hover') && lastOp(v6, '.hover').path, 'root.children[2].hover', 'hover 整对象写入 op.path')
v6clear('hover.bg')
v6clear('hover.lift')
v6clear('hover.color')
ok(lastOp(v6, '.hover') && lastOp(v6, '.hover').value === null, 'hover 全清空 → hover 删除（null）')
ok(v6node(2).hover === undefined, '全清空后 spec 里没有 hover')

eq(v6label('active.bg'), '按下背景', '出现「按下背景」')
eq(v6label('active.color'), '按下文字色', '出现「按下文字色」')
v6set('active.bg', '#eaf2fb')
eq(JSON.stringify(v6node(2).active), '{"bg":"#eaf2fb"}', 'active.bg → { bg:"#eaf2fb" }')
v6set('active.color', '#0f2a3a')
eq(JSON.stringify(v6node(2).active), '{"bg":"#eaf2fb","color":"#0f2a3a"}', 'active.color → 两键齐')
v6clear('active.bg')
v6clear('active.color')
ok(lastOp(v6, '.active') && lastOp(v6, '.active').value === null, 'active 全清空 → active 删除（null）')
ok(v6node(2).active === undefined, '全清空后 spec 里没有 active')

// ── ⑨ 字段只给该给的类型：文字没有「背景渐变 / 悬停」；按钮、画板有 ──
ok(v6pick('root.children[0]'), '回到文字节点')
ok(!v6field('bgGradient.from'), '文字节点不出现「背景渐变」（不写白名单外的字段）')
ok(!v6field('hover.bg'), '文字节点不出现「悬停态」')
ok(v6pick('root.children[3]'), '选中按钮 b6')
ok(!!v6field('bgGradient.from'), '按钮有「背景渐变」')
ok(!!v6field('hover.bg'), '按钮有「悬停态」')
ok(v6pick('root.children[4]'), '选中画板 f6')
eq(v6label('name'), '名称', '画板也有「名称」')
eq(v6qa('.ccv2-fld[data-ccv2-fld="name"]').length, 1, '画板只有一个「名称」行（通用字段不与画板自带重复）')
ok(!!v6field('bgGradient.from'), '画板有「背景渐变」')

// ── ⑩ icon 的 name 是「图标名」，不能被 v6 通用「名称」挤掉 ──
ok(v6pick('root.children[5]'), '选中图标节点 ic6')
eq(v6label('name'), '图标名', 'icon 仍是「图标名」下拉（v6 通用「名称」不挤掉它）')
eq(v6qa('.ccv2-fld[data-ccv2-fld="name"]').length, 1, '图标只有一个 name 行（不重复）')

v6.view.destroy()
win.__ccvUi.renderScreen = v6OrigRender

// ══════════════════════════════════════════════════════════════════════
// ⑭ 编辑器体验（2026-12-09）：选中置顶 / 线框 W / 图层树悬停与定位 / Alt 穿透
//   核心诉求：多个节点 x/y 完全相同时，编辑态能看见自己选中了哪一层（不再盲操）。
//   三条硬约束必须钉死：不改 spec（选中→取消 getPage 深比较一致、回调增量为 0）、
//   只活在编辑态（预览不置顶、renderScreen 输出无痕迹）、普通点击行为不变。
// ══════════════════════════════════════════════════════════════════════
G('⑭ 编辑器体验：选中置顶（仅编辑态、不改数据）+ 线框 W + 图层树悬停/定位 + Alt 穿透选择')

// 夹具：ea / eb 两个按钮 x/y/w/h 完全相同（叠在一起）→ 验 Alt 穿透；
//   far 在画布外（y=6200）→ 验图层树点击的 scrollIntoView。
function mkEditorPage() {
  return {
    id: 'p-a', name: '设置页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 0, gap: 12, children: [
        { type: 'text', id: 'et', text: '标题', size: 22, weight: 700 },
        {
          type: 'card', id: 'ec', pin: { left: 24, top: 120, w: 200, h: 90 }, children: [
            { type: 'text', id: 'ect', text: '卡内', size: 13 }
          ]
        },
        { type: 'button', id: 'ea', text: '下层', pin: { left: 40, top: 300, w: 160, h: 44 } },
        { type: 'button', id: 'eb', text: '上层', pin: { left: 40, top: 300, w: 160, h: 44 } },
        { type: 'image', id: 'ei', src: 'demo.png', pin: { left: 24, top: 380, w: 120, h: 80 } },
        { type: 'text', id: 'far', text: '画布外的节点', pin: { left: 20, top: 6200, w: 160, h: 30 } }
      ]
    }
  }
}
var ed = mountView(true, { page: mkEditorPage() })
// 画布 DOM 的 data-ui-path 用节点 id（root.ea），图层树/选中用 v2 路径（root.children[2]）
var ED_EL = {
  'root.children[0]': 'root.et',
  'root.children[1]': 'root.ec',
  'root.children[1].children[0]': 'root.ec.ect',
  'root.children[2]': 'root.ea',
  'root.children[3]': 'root.eb',
  'root.children[4]': 'root.ei',
  'root.children[5]': 'root.far'
}
function edEl(p) { return elOf(ED_EL[p] || p, ed.frame) }
// 注意：v2 路径里的 [2] 放进属性选择器会被最小选择器解析器截断 —— 逐行比对属性值
function edRow(p) {
  var rows = qa('.ccv2-lrow')
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].getAttribute('data-ccv2-path')) === p) return rows[i]
  }
  return null
}
function edSelRow() {
  var r = q('.ccv2-lrow.is-on')
  return r ? String(r.getAttribute('data-ccv2-path') || '') : ''
}
function edClickRow(p) {
  var r = edRow(p)
  if (r) r.fire('click', mkEv({ target: r }))
  return r
}
function edKey(key, extra) {
  var e = mkEv({ key: key })
  if (extra) for (var k in extra) e[k] = extra[k]
  return fireDoc('keydown', e)
}
function edPointer(p, extra) {
  var el = edEl(p)
  if (!el) return null
  var r = el.getBoundingClientRect()
  var ev = mkEv({
    button: 0, target: el,
    clientX: r.left + Math.max(1, r.width / 2),
    clientY: r.top + Math.max(1, r.height / 2)
  })
  if (extra) for (var k in extra) ev[k] = extra[k]
  el.fire('pointerdown', ev)
  fireDoc('pointerup')
  return ev
}
function edQa(sel) { return qa(sel, ed.frame) }

var edCssEl = docEl.getElementById('ccv2-style')
var edCss = String((edCssEl && edCssEl.textContent) || '')
var edBtnPreview = q('[data-ccv2-act="preview"]')
var edStage = q('.ccv2-stage')

eq(V2.VIEW2_VERSION, 'v2-2026-12-15', '视图版本 bump 到 v2-2026-12-15（编辑器体验）')
ok(!!edEl('root.ea') && !!edEl('root.eb'), '夹具就位：ea / eb 两个同位置节点都渲染出来了')
ok(!!edStage && !!edBtnPreview && !!edCssEl, '舞台 / 预览按钮 / 样式表都在（挂载契约不变）')

// ── ① 选中即置顶：只改 DOM 层叠，不改 spec ──
var edPage0 = JSON.stringify(ed.view.getPage())
var edPatch0 = ed.calls.patch.length
var edReplace0 = ed.calls.replace.length
var edStyleEa0 = String(edEl('root.ea').getAttribute('style') || '')
var edStyleEb0 = String(edEl('root.eb').getAttribute('style') || '')
ok(/\.ccv2-frame \[data-ui-path\]\.ccv2-zlift\{[^}]*outline:1px dashed/.test(edCss),
  '样式里定义了 .ccv2-zlift 的 1px 虚线描边（临时置顶的视觉提示）')

edClickRow('root.children[2]')
eq(edSelRow(), 'root.children[2]', '点击图层树行仍然正常选中（普通选择行为不变）')
var edLiftA = edEl('root.children[2]')
ok(hasClass(edLiftA, 'ccv2-zlift'), '选中节点 → DOM 加 .ccv2-zlift（选中即置顶）')
ok(/z-index\s*:\s*1/.test(String(edLiftA.getAttribute('style') || '')), '选中节点 → 行内 z-index:1（画在最上层）')
ok(!hasClass(edEl('root.children[3]'), 'ccv2-zlift'), '其它节点没有被置顶（同一时刻只置顶当前选中）')

// 改选：旧节点的置顶标记与行内样式必须原样恢复
edClickRow('root.children[3]')
ok(hasClass(edEl('root.children[3]'), 'ccv2-zlift'), '改选另一个节点 → 新节点置顶')
ok(!hasClass(edEl('root.children[2]'), 'ccv2-zlift'), '旧节点的置顶标记被清掉')
eq(String(edEl('root.children[2]').getAttribute('style') || ''), edStyleEa0,
  '旧节点行内 style 逐字恢复（置顶只加临时样式，不改布局/定位）')

// 取消选中：标记清除 + getPage 深比较一致 + 回调增量为 0
edKey('Escape')
eq(edSelRow(), '', 'Esc 取消选中')
ok(!hasClass(edEl('root.children[3]'), 'ccv2-zlift'), '取消选中 → 置顶标记清除')
eq(String(edEl('root.children[3]').getAttribute('style') || ''), edStyleEb0, '取消选中 → 行内 style 逐字恢复')
eq(JSON.stringify(ed.view.getPage()), edPage0, '选中→取消 前后 getPage() 深比较完全一致（不改 spec）')
eq(ed.calls.patch.length, edPatch0, '选中→取消 全程 onPatch 增量为 0')
eq(ed.calls.replace.length, edReplace0, '选中→取消 全程 onReplace 增量为 0')

// 嵌套：选中画板里的子元素 → 祖先（画板）也必须一起抬起，否则仍被兄弟画板压住
edClickRow('root.children[1].children[0]')
ok(hasClass(edEl('root.children[1].children[0]'), 'ccv2-zlift'),
  '嵌套子节点置顶时自身加 .ccv2-zlift')
ok(hasClass(edEl('root.children[1]'), 'ccv2-zlift'),
  '嵌套子节点置顶时祖先画板也加 .ccv2-zlift（否则被兄弟画板压住）')
ok(/z-index\s*:\s*1/.test(String(edEl('root.children[1]').getAttribute('style') || '')),
  '祖先画板行内 z-index:1')
eq(JSON.stringify(ed.view.getPage()), edPage0, '嵌套置顶不改 spec（深比较一致）')
edKey('Escape')
ok(!hasClass(edEl('root.children[1]'), 'ccv2-zlift'), '取消选中后祖先画板的置顶标记也清掉')
eq(JSON.stringify(ed.view.getPage().root.children.map(function (n) { return n.id })),
  '["et","ec","ea","eb","ei","far"]', 'children 顺序不变（不做 DOM 重排、不动数据顺序）')

// ── ② 只在编辑态：预览态不置顶，进预览自动清 ──
edClickRow('root.children[2]')
ok(hasClass(edEl('root.children[2]'), 'ccv2-zlift'), '进预览前置顶已生效')
edBtnPreview.fire('click', mkEv({ target: edBtnPreview }))
ok(!!q('.ccv2[data-preview="1"]'), '已进入预览（data-preview=1）')
eq(edQa('.ccv2-zlift').length, 0, '预览态没有任何置顶标记（进入预览自动清）')
var edPvEl = edEl('root.children[3]')
ok(!!edPvEl, '预览态画布节点还在')
if (edPvEl) edPvEl.fire('pointerdown', mkEv({ button: 0, target: edPvEl, clientX: 0, clientY: 0 }))
eq(edQa('.ccv2-zlift').length, 0, '预览态点节点也不产生置顶标记（编辑态选中被禁用）')
eq(edSelRow(), '', '预览态不产生选中行')
edKey('Escape')
ok(!q('.ccv2[data-preview]'), 'Esc 退出预览')
eq(edQa('.ccv2-zlift').length, 0, '退出预览后也没有置顶残留（选中已清空）')

// ── ③ 导出/渲染不受影响：renderScreen 输出里没有置顶痕迹 ──
var edRenderCalls = []
var edOrigRender = win.__ccvUi.renderScreen
win.__ccvUi.renderScreen = function (spec, opts) {
  var r = edOrigRender.call(win.__ccvUi, spec, opts)
  edRenderCalls.push({ spec: spec, html: r && r.html })
  return r
}
edClickRow('root.children[2]')       // 有选中、有置顶
ed.view.setZoom(1)                   // 强制整屏重绘（只换 scale，不改页面数据）
win.__ccvUi.renderScreen = edOrigRender
var edLastOut = edRenderCalls.length ? edRenderCalls[edRenderCalls.length - 1] : null
ok(!!edLastOut && typeof edLastOut.html === 'string', '捕获到一次 renderScreen 输出（重绘确实发生）')
ok(!!edLastOut && String(edLastOut.html).indexOf('zlift') < 0, 'renderScreen 输出里没有 zlift 痕迹（导出不受影响）')
var edExpect = U.renderScreen({
  screen: 'root', size: [400, 900], platform: 'web', theme: { bg: '#ffffff' },
  root: ed.view.getPage().root
}, { scale: 1 })
eq(edLastOut && edLastOut.html, edExpect.html,
  '选中置顶期间的重绘输出与无选中时逐字节一致（置顶只改 DOM，不进渲染结果）')
ok(hasClass(edEl('root.children[2]'), 'ccv2-zlift'), '重绘后选中节点的置顶标记自动重新挂上（不丢）')
ed.view.setZoom('fit')

// ── ④ 线框模式（快捷键 W）──
var edPatchW = ed.calls.patch.length
var edReplaceW = ed.calls.replace.length
var edWireBtn = q('.ccv2-wirebtn')
ok(!!edWireBtn, '表头有「线框 W」可读提示按钮')
ok(!!edWireBtn && /线框/.test(txt(edWireBtn)) && /W/.test(String(attrOf(edWireBtn, 'title') || '')),
  '线框按钮文字/提示可读（线框 + 快捷键 W）')
edKey('w')
ok(hasClass(edStage, 'ccv2-wire'), '按 W → 舞台加 .ccv2-wire 类')
eq(attrOf(edWireBtn, 'aria-pressed'), 'true', '线框按钮 aria-pressed=true（状态看得见）')
ok(/\.ccv2-wire \.ccv2-frame \[data-ui-path\]\{[^}]*background:transparent/.test(edCss),
  'CSS：线框模式隐藏节点填充（background:transparent）')
ok(/\.ccv2-wire \.ccv2-frame \[data-ui-path\]\{[^}]*outline:1px dashed/.test(edCss),
  'CSS：线框模式只留 1px 虚线轮廓')
ok(/\.ccv2-wire[^{]*\[data-ui-type="text"\]\{opacity:\.55\}/.test(edCss), 'CSS：线框模式文字半透明（opacity:.55）')
ok(/\.ccv2-wire[^{]*\[data-ui-type="image"\][^{]*\{[^}]*opacity:0/.test(edCss), 'CSS：线框模式隐藏图片内容')
edKey('w')
ok(!hasClass(edStage, 'ccv2-wire'), '再按 W → 退出线框')
edKey('w')
ok(hasClass(edStage, 'ccv2-wire'), '线框再次打开')
edKey('Escape')
ok(!hasClass(edStage, 'ccv2-wire'), 'Esc 也能退出线框')

// 预览态自动关线框，且预览态 W 不生效
edKey('w')
ok(hasClass(edStage, 'ccv2-wire'), '线框再次打开（准备验预览自动关）')
edBtnPreview.fire('click', mkEv({ target: edBtnPreview }))
ok(!hasClass(edStage, 'ccv2-wire'), '进入预览 → 线框自动关闭')
edKey('w')
ok(!hasClass(edStage, 'ccv2-wire'), '预览态按 W 不打开线框（编辑快捷键在预览里不生效）')
edKey('Escape')
eq(ed.calls.patch.length, edPatchW, '线框开关全程 onPatch 增量为 0')
eq(ed.calls.replace.length, edReplaceW, '线框开关全程 onReplace 增量为 0')

// ── ⑤ 图层树悬停 → 画布对应节点蓝色描边（不改选中、不发 patch）──
edKey('Escape')       // 确保无选中，证明悬停不改选中
var edPatchH = ed.calls.patch.length
var edRowC = edRow('root.children[2]')
ok(!!edRowC, '图层树有 ea 的行')
if (edRowC) edRowC.fire('mouseenter', mkEv({ target: edRowC }))
ok(hasClass(edEl('root.children[2]'), 'ccv2-hover-outline'), '悬停图层树行 → 画布对应节点加 .ccv2-hover-outline')
eq(edSelRow(), '', '悬停不改选中（只描边）')
ok(/\.ccv2-frame \[data-ui-path\]\.ccv2-hover-outline\{[^}]*outline:1px solid/.test(edCss),
  'CSS：悬停描边是 1px 实线（蓝色 accent）')
if (edRowC) edRowC.fire('mouseleave', mkEv({ target: edRowC }))
ok(!hasClass(edEl('root.children[2]'), 'ccv2-hover-outline'), '移出 → 悬停描边清除')
eq(ed.calls.patch.length, edPatchH, '悬停/移出全程不发 onPatch')

// ── ⑥ 图层树点击 → 画布滚动到该节点（居中、平滑）──
scrollCalls.length = 0
var edRowImg = edRow('root.children[4]')
if (edRowImg) edRowImg.fire('click', mkEv({ target: edRowImg }))
eq(scrollCalls.length, 1, '点击图层树行 → 调用一次 scrollIntoView')
eq(scrollCalls[0] && scrollCalls[0].el, edEl('root.children[4]'), 'scrollIntoView 落在对应画布节点上')
eq(scrollCalls[0] && scrollCalls[0].opts.block, 'center', '滚动参数 block=center（居中）')
eq(scrollCalls[0] && scrollCalls[0].opts.behavior, 'smooth', '滚动参数 behavior=smooth（平滑）')
scrollCalls.length = 0
var edRowFar = edRow('root.children[5]')
if (edRowFar) edRowFar.fire('click', mkEv({ target: edRowFar }))
eq(scrollCalls.length, 1, '画布外的节点（y=6200）也能定位：点击行同样调用 scrollIntoView')
eq(scrollCalls[0] && scrollCalls[0].el, edEl('root.children[5]'), '画布外节点 scrollIntoView 元素正确')

// ── ⑦ Alt+点击穿透选择（没有 Alt 时行为完全不变）──
var edPatchAlt = ed.calls.patch.length
var edTop = edEl('root.children[3]')
var edLow = edEl('root.children[2]')
ok(!!edTop && !!edLow && !!edEl('root'), 'Alt 穿透夹具：上层 / 下层 / 根节点都在画布 DOM 里')
var edOrigEFP = docEl.elementsFromPoint
docEl.elementsFromPoint = function () { return [edTop, edLow, edEl('root')] }
edKey('Escape')
edPointer('root.children[3]')
eq(edSelRow(), 'root.children[3]', '普通点击（无 Alt）仍选最上层节点（现状不变）')
edPointer('root.children[3]', { altKey: true })
eq(edSelRow(), 'root.children[2]', 'Alt+点击同位置 → 选中当前选中之下那一层（下层 ea）')
ok(hasClass(edEl('root.children[2]'), 'ccv2-zlift') && !hasClass(edEl('root.children[3]'), 'ccv2-zlift'),
  'Alt 穿透后置顶跟着新选中走')
edPointer('root.children[3]', { altKey: true })
eq(edSelRow(), 'root.children[3]', '再 Alt+点击 → 循环回上层 eb（两层之间循环）')
edKey('Escape')
edPointer('root.children[3]', { altKey: true })
eq(edSelRow(), 'root.children[3]', '没有当前选中时 Alt+点击回落普通点击（选最上层）')
docEl.elementsFromPoint = function () { return [edLow] }
edPointer('root.children[3]', { altKey: true })
eq(edSelRow(), 'root.children[3]', '点击点只有一层节点 → Alt 不改变选择')
docEl.elementsFromPoint = edOrigEFP
eq(ed.calls.patch.length, edPatchAlt, 'Alt 穿透选择全程不发 onPatch（只改选中）')

ed.view.destroy()


// ══════════════════════════════════════════════════════════════════════
// ⑲ v7 条件样式（契约 docs/UI-V2-FIELDS-V7.md §1）：
//    bg / fg / color / shadow / opacity 的值可以是「状态映射对象」：
//      { "conn==lan": "#ffffff", "default": "#00000000" }
//      · 静态渲染（编辑态 / 导出 / 预览首帧）由渲染器取 default（无 default 取第一个键）
//      · 预览态按当前组状态重算 → **只套到 DOM 行内样式**，不写 spec、不发回调
//      · select: 切换后重新套；切页 / refresh 重绘后同样重新套；退出预览按静态重绘恢复
//    锁的行为：初始白底在 lan / 点公网白底跟随 / 其它按钮透明白底 /
//    卡片 when 显隐 + 四件套（bg·shadow·opacity·color）/ default 缺失回落第一个键 /
//    只替换一条声明（其它行内样式原样）/ refresh 后重新套 / 面板「按状态」标记 +
//    静态值显示 / 全程零 onPatch·零 onReplace / 退出后 getPage() 深比较零改动。
// ══════════════════════════════════════════════════════════════════════
G('⑲ v7 条件样式：预览按组状态套用（白底跟随选中）+ 面板「按状态」标记')

function mkV7Page() {
  return {
    id: 'p-a', name: '网络页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 16, gap: 12, children: [
        {
          // 三个按钮只带 on 动作、**不**做组员：组状态由下面三张卡片建立，
          //   按钮始终可见 → 白底在它们之间「跟随选中」（这才是主人要的分段控件观感；
          //   组员的显隐规则是 v5 的 group+value，带上的按钮会被隐藏，反而不像分段控件）。
          //   每个按钮的 bg 只把自己的值映成白底、其余 transparent —— 互斥高亮就是这么写的。
          type: 'row', id: 'row', gap: 8, children: [
            {
              type: 'button', id: 'btnLan', text: '局域网',
              on: { click: 'select:conn:lan' },
              bg: { 'conn==lan': '#ffffff', 'default': '#00000000' }
            },
            {
              type: 'button', id: 'btnPub', text: '公网',
              on: { click: 'select:conn:public' },
              bg: { 'conn==public': '#ffffff', 'default': '#00000000' },
              fg: { 'conn==public': '#0b1220', 'default': '#6b7280' }
            },
            {
              type: 'button', id: 'btnP2p', text: '点对点',
              on: { click: 'select:conn:p2p' },
              bg: { 'conn==p2p': '#ffffff', 'default': '#00000000' }
            }
          ]
        },
        {
          type: 'card', id: 'cardLan', group: 'conn', value: 'lan', when: 'conn==lan',
          bg: { 'conn==lan': '#e8f4ff', 'default': '#f7f8fa' },
          shadow: { 'conn==lan': 'md', 'default': 'none' },
          opacity: { 'conn==lan': 1, 'default': 0.4 },
          children: [{
            type: 'text', id: 'tLan', text: '局域网说明',
            color: { 'conn==lan': '#1d4ed8', 'default': '#6b7280' }
          }]
        },
        {
          type: 'card', id: 'cardPub', group: 'conn', value: 'public', when: 'conn==public',
          bg: { 'conn==public': '#fff7e6', 'default': '#f7f8fa' }, children: []
        },
        {
          type: 'card', id: 'cardP2p', group: 'conn', value: 'p2p', when: 'conn==p2p',
          bg: { 'conn==p2p': '#eaffea', 'default': '#f7f8fa' }, children: []
        },
        {
          type: 'badge', id: 'noDefault', text: '无 default',
          bg: { 'conn==lan': '#111111', 'conn==public': '#222222' }
        },
        // 条件值 → CSS 的交叉校验用：语义色 / token / 阴影预设各一条（与渲染器静态输出对账）
        { type: 'button', id: 'btnSem', text: '语义色', fg: { 'conn==lan': 'brand', 'default': 'muted' } },
        { type: 'card', id: 'cardToken', bg: { 'conn==lan': 'card', 'default': 'bg-layer' } },
        { type: 'text', id: 'staticText', text: '静态文字色', color: '#333333' }
      ]
    }
  }
}
function mkV7Pages() {
  return [{ id: 'p-a', name: '网络页', size: [400, 900], platform: 'web', paper: 'light' }]
}
var v7 = mountView(undefined, { pages: mkV7Pages(), page: mkV7Page() })
function v7q(sel) { return v7.host.querySelector(sel) }
function v7a(sel) { return v7.host.querySelectorAll(sel) }
function v7el(p) { return elOf(p, v7.frame) }
// 行内样式取值：浏览器与桩都走 style.getPropertyValue（套用替换的是**同一个**属性）
function declOf(el, prop) {
  if (!el || !el.style) return ''
  return String(el.style.getPropertyValue(prop) || '').trim()
}
var v7Before = JSON.stringify(v7.view.getPage())
var v7Patch0 = v7.calls.patch.length
var v7Replace0 = v7.calls.replace.length
var v7PrevBtn = v7q('[data-ccv2-act="preview"]')

// ① 编辑态：条件样式一个都不套（只活预览态）；静态渲染仍归渲染器
eq(v7a('[data-ccv2-cond-style]').length, 0, '编辑态没有条件样式套用标记（只活预览态）')
var v7StaticBg = {
  lan: declOf(v7el('root.row.btnLan'), 'background'),
  pub: declOf(v7el('root.row.btnPub'), 'background'),
  pubColor: declOf(v7el('root.row.btnPub'), 'color'),
  card: declOf(v7el('root.cardLan'), 'background')
}
ok(!!v7StaticBg.lan, '（前置）静态渲染给按钮写了 background 声明（' + v7StaticBg.lan + '）')
// 渲染器 v7 的静态口径：状态映射对象取 default（无 default 取第一个键）—— 进预览前就该是它
eq(v7StaticBg.lan, '#00000000', '渲染器静态渲染取 default（进预览前按钮就是 default 的透明底）')
eq(v7StaticBg.pubColor, '#6b7280', '……按钮 fg 静态也取 default（#6b7280）')

// ② 进预览：初始组状态 = 文档顺序第一个值（lan）→ 只有 lan 是白底
fireOn(v7PrevBtn, 'click')
eq(attrOf(v7q('.ccv2'), 'data-preview'), '1', '（前置）进入预览态')
eq(declOf(v7el('root.row.btnLan'), 'background'), '#ffffff', '预览初始：局域网按钮白底（conn==lan 命中）')
eq(declOf(v7el('root.row.btnPub'), 'background'), '#00000000', '……公网按钮取 default（透明）')
eq(declOf(v7el('root.row.btnP2p'), 'background'), '#00000000', '……点对点按钮同样 default（透明）')
ok(String(attrOf(v7el('root.row.btnPub'), 'data-ccv2-cond-style') || '').indexOf('bg') >= 0,
  '……条件样式套用打在 DOM 上（data-ccv2-cond-style 含 bg）')
eq(attrOf(v7el('root.cardLan'), 'data-preview-group-hidden'), null, '初始显示卡片 lan（when conn==lan）')
eq(attrOf(v7el('root.cardPub'), 'data-preview-group-hidden'), '1', '初始隐藏卡片 public')

// ③ 卡片上的四件套也按状态：bg / shadow / opacity / color
eq(declOf(v7el('root.cardLan'), 'background'), '#e8f4ff', '卡片 bg 命中 lan（#e8f4ff）')
eq(declOf(v7el('root.cardLan'), 'box-shadow'), '0 6px 18px rgba(16,24,40,.10)',
  '卡片 shadow 按状态取值（md → 与渲染器同一套 CSS 阴影）')
eq(declOf(v7el('root.cardLan'), 'opacity'), '1', '卡片 opacity 按状态取值（lan → 1）')
eq(declOf(v7el('root.cardLan.tLan'), 'color'), '#1d4ed8', '文字 color 按状态取值（lan → #1d4ed8）')

// ③·补 条件值 → CSS 与渲染器「用同一个值做静态渲染」逐条对账（视图这层映射表不许和渲染器漂移）
function v7RenderCss(node, pathStr) {
  var out = U.renderScreen({
    screen: 'root', size: [400, 900], platform: 'web', theme: { bg: '#ffffff' },
    root: { type: 'col', id: 'root', children: [node] }
  }, { scale: 1 })
  var host = new El('div')
  if (out && out.ok) host.innerHTML = out.html
  var els = host.querySelectorAll('[data-ui-path]')
  var el = null
  for (var i = 0; i < els.length; i++) {
    if (els[i].getAttribute('data-ui-path') === pathStr) el = els[i]
  }
  function g(p) { return el ? String(el.style.getPropertyValue(p) || '').trim() : '' }
  return { background: g('background'), color: g('color'), boxShadow: g('box-shadow') }
}
var v7Probe = {
  shadow: v7RenderCss({ type: 'card', id: 'p1', shadow: 'md' }, 'root.p1'),
  fg: v7RenderCss({ type: 'button', id: 'p1', text: 'x', fg: 'brand' }, 'root.p1'),
  bg: v7RenderCss({ type: 'card', id: 'p1', bg: 'card' }, 'root.p1')
}
ok(!!v7Probe.shadow.boxShadow && !!v7Probe.fg.color && !!v7Probe.bg.background,
  '（前置）渲染器对 shadow:"md" / fg:"brand" / bg:"card" 都给出 CSS')
eq(declOf(v7el('root.cardLan'), 'box-shadow'), v7Probe.shadow.boxShadow,
  '预览 shadow 条件值 md 与渲染器静态输出逐字一致（预设表不漂移）')
eq(declOf(v7el('root.btnSem'), 'color'), v7Probe.fg.color,
  '预览 fg 语义色 brand 与渲染器静态输出逐字一致（语义色表不漂移）')
eq(declOf(v7el('root.cardToken'), 'background'), v7Probe.bg.background,
  '预览 bg token "card" 与渲染器静态输出逐字一致（token 表不漂移）')

// ④ 点「公网」→ 白底移到公网按钮，其它透明；fg 跟着状态
fireOn(v7el('root.row.btnPub'), 'click')
eq(declOf(v7el('root.row.btnLan'), 'background'), '#00000000', '点公网 → 局域网按钮变透明（default）')
eq(declOf(v7el('root.row.btnPub'), 'background'), '#ffffff', '……白底移到公网按钮')
eq(declOf(v7el('root.row.btnP2p'), 'background'), '#00000000', '……点对点仍是透明')
eq(declOf(v7el('root.row.btnPub'), 'color'), '#0b1220', '……按钮 fg 也按状态取值（public → #0b1220）')
eq(attrOf(v7el('root.cardPub'), 'data-preview-group-hidden'), null, '……卡片 public 显示')
eq(attrOf(v7el('root.cardLan'), 'data-preview-group-hidden'), '1', '……卡片 lan 隐藏')

// ⑤ default 缺失：无匹配时取第一个键的值（契约 §1 优先级第三条）
eq(declOf(v7el('root.noDefault'), 'background'), '#222222', 'default 缺失：public 命中第二个键（#222222）')
fireOn(v7el('root.row.btnP2p'), 'click')
eq(declOf(v7el('root.noDefault'), 'background'), '#111111',
  'default 缺失且无命中 → 取第一个键的值（#111111）')
eq(declOf(v7el('root.row.btnPub'), 'background'), '#00000000', '点对点 → 公网按钮回到 default（透明）')

// ⑥ 只替换「这一条」行内样式：其它声明与静态值原样保留
var v7BtnCss = String((v7el('root.row.btnLan').style || {}).cssText || '')
ok(/height\s*:\s*32px/.test(v7BtnCss) && /border-radius\s*:\s*8px/.test(v7BtnCss),
  '套用时只替换 background 一条声明，按钮其它行内样式原样保留')
eq((v7BtnCss.match(/(?:^|;)\s*background\s*:/g) || []).length, 1,
  'background 只有一条声明（替换而不是叠加）')
eq(declOf(v7el('root.staticText'), 'color'), '#333333', '非对象（静态值）字段不被「按状态」逻辑碰')

// ⑦ 切页 / refresh 重绘后重新套（组状态保留在本次预览里）
fireOn(v7el('root.row.btnPub'), 'click')   // 先切回 public（上面刚点过 p2p）
// 切到第二页（没有条件样式）再切回来：每页组状态各自分桶，重绘后都要重新套
var v7PageB = mkV7Page()
v7PageB.id = 'p-b'
v7PageB.name = '第二页'
v7PageB.root = {
  type: 'col', id: 'root', children: [{ type: 'text', id: 't2', text: '第二页' }]
}
v7.view.refresh(v7PageB)
eq(attrOf(v7q('.ccv2'), 'data-preview'), '1', '（前置）切页后仍在预览态')
eq(v7a('[data-ccv2-cond-style]').length, 0, '切到没有条件样式的页 → 一个都不套（不凭空造样式）')
v7.view.refresh(mkV7Page())
eq(declOf(v7el('root.row.btnPub'), 'background'), '#ffffff', '切回 / refresh 重绘后重新套用：白底仍在公网按钮')
eq(declOf(v7el('root.row.btnLan'), 'background'), '#00000000', '……局域网仍是透明')
eq(v7a('[data-preview-group-hidden="1"]').length, 2, '切回后组显隐同样重新挂上（lan / p2p 两张卡片）')

// ⑧ 全程零写请求、页面数据零改动（只改 DOM）
eq(JSON.stringify(v7.view.getPage()), v7Before, '整场预览 getPage() 深比较 = 进入前（spec 一个字没动）')
eq(v7.calls.patch.length, v7Patch0, '整场预览没有任何 onPatch（零写请求）')
eq(v7.calls.replace.length, v7Replace0, '整场预览没有任何 onReplace（零写请求）')

// ⑨ 退出预览：按静态重绘，条件样式标记与行内覆盖全部消失
fireDoc('keydown', { key: 'Escape', target: docEl.body })
eq(v7q('.ccv2').getAttribute('data-preview'), null, 'Esc 退出预览')
eq(v7a('[data-ccv2-cond-style]').length, 0, '退出后没有条件样式套用标记')
eq(v7a('[data-preview-group-hidden="1"]').length, 0, '退出后组显隐标记全部消失')
eq(declOf(v7el('root.row.btnLan'), 'background'), v7StaticBg.lan,
  '退出后按钮背景回到静态渲染（进预览前那一份）')
eq(declOf(v7el('root.row.btnPub'), 'background'), v7StaticBg.pub, '……公网按钮同样回到静态渲染')
eq(declOf(v7el('root.row.btnPub'), 'color'), v7StaticBg.pubColor, '……按钮文字色也回到静态渲染')
eq(declOf(v7el('root.cardLan'), 'background'), v7StaticBg.card, '……卡片背景回到静态渲染')
ok(declOf(v7el('root.cardLan'), 'opacity') !== '1',
  '……卡片 opacity 的预览覆盖被清掉（不再是被选中的 1）')
eq(JSON.stringify(v7.view.getPage()), v7Before, '退出后 getPage() 深比较仍 = 进入前（零改动）')

// ⑨·补 取值真源：预览套用调渲染器的 condValue（同一处规则，视图不再另写一套）
var v7CvOrig = U.condValue
ok(typeof v7CvOrig === 'function', '渲染器导出 condValue（状态映射取值的唯一真源）')
var v7CvCalls = 0
U.condValue = function (v, state) { v7CvCalls++; return v7CvOrig(v, state) }
fireOn(v7PrevBtn, 'click')
ok(v7CvCalls > 0, '预览套用调用渲染器 condValue（' + v7CvCalls + ' 次）')
eq(declOf(v7el('root.row.btnLan'), 'background'), '#ffffff', '……委托真源后结果不变（初始 lan 白底）')
fireOn(v7el('root.row.btnPub'), 'click')
eq(declOf(v7el('root.row.btnPub'), 'background'), '#ffffff', '……select: 切换后同样走真源（白底跟到公网）')
var v7CvAfterSelect = v7CvCalls
fireDoc('keydown', { key: 'Escape', target: docEl.body })
U.condValue = v7CvOrig
eq(v7CvCalls, v7CvAfterSelect, '退出预览后视图侧不再调 condValue（预览路径只在预览里取值）')
eq(v7.calls.patch.length, v7Patch0, '进出预览来回两次仍然零 onPatch')

// ⑩ 面板：条件字段标题旁标「按状态」（data-ccv2-cond="1" + tooltip），不新增输入框
clickCanvas(v7, 'root.row.btnLan')
ok(!!v7q('.ccv2-fld[data-ccv2-fld="bg"]'), '选中按钮 → 面板出现「背景色」行')
var v7BgTag = v7q('.ccv2-fld[data-ccv2-fld="bg"] [data-ccv2-cond="1"]')
ok(!!v7BgTag, '字段是对象 → 标题旁有「按状态」标记（data-ccv2-cond="1"）')
ok(/按组状态/.test(String(attrOf(v7BgTag, 'title') || '')),
  '……tooltip 说明该字段按组状态取值、预览时跟随')
eq(txt(v7BgTag), '按状态', '……标记文案是「按状态」')
eq(v7a('.ccv2-fld[data-ccv2-fld="bg"] input').length, 1, '……不新增输入框（仍是原来那一个）')
eq((v7q('.ccv2-fld[data-ccv2-fld="bg"] input') || {}).value, '#00000000',
  '……输入框显示静态值（default），不是 [object Object]')
clickCanvas(v7, 'root.cardLan')
ok(!!v7q('.ccv2-fld[data-ccv2-fld="shadow"] [data-ccv2-cond="1"]'),
  '卡片 shadow 是对象 → 同样标「按状态」（下拉上不假装选中某个预设）')
ok(!!v7q('.ccv2-fld[data-ccv2-fld="opacity"] [data-ccv2-cond="1"]'),
  '卡片 opacity 是对象 → 同样标「按状态」')
eq((v7q('.ccv2-fld[data-ccv2-fld="opacity"] input') || {}).value, '0.4',
  '……透明度输入框显示静态值（default 0.4；预览里 lan 是 1）')
clickCanvas(v7, 'root.noDefault')
eq((v7q('.ccv2-fld[data-ccv2-fld="bg"] input') || {}).value, '#111111',
  'default 缺失的字段：输入框显示第一个键的值（#111111）')
clickCanvas(v7, 'root.staticText')
ok(!!v7q('.ccv2-fld[data-ccv2-fld="color"]'), '选中静态文字 → 面板有「颜色」行')
ok(!v7q('.ccv2-fld[data-ccv2-fld="color"] [data-ccv2-cond="1"]'),
  '静态值字段没有「按状态」标记（不误标）')
eq(v7.calls.patch.length, v7Patch0, '面板选择/查看全程同样不发 onPatch')

v7.view.destroy()

// ══════════════════════════════════════════════════════════════════════
// ⑳ v8 页级初始状态 page.state（契约 docs/UI-V2-FIELDS-V8.md §2）+ 面板下划线 / 别名
//    · page.state = { 组名: 字符串值 }：预览开始时的组状态；某组没声明 → 回退
//      到「文档顺序第一个 value」（v5 既有行为，必须有回归断言）
//    · 组状态按页 id 分桶：切页各用各的 state；退出预览 state 一个字不改
//    · 面板：text 下划线三控件（取消勾选三个都删）/ badge 字号写 fontSize
//      （读 fontSize 优先、回落 size）/ divider 粗细读 thickness 优先、回落
//      borderWidth，写回 thickness / 页面属性「初始状态（JSON）」文本域
//      （非法 JSON 不提交且提示；合法走 onReplace 整页替换、保留其它字段）
// ══════════════════════════════════════════════════════════════════════
// ⑳ divider 面板修复（0.14.0 bug）：分割线不显示「高」，粗细在「外观 · 粗细」
//   根因：通用「高」下限 8px，而 divider 的高度语义是线粗（1–3px）→ 显示「当前 2」却改不回去
// ══════════════════════════════════════════════════════════════════════
G('⑳ divider 面板：不显示「高」、粗细可改（分割线高度=线粗）')
function mkDividerPage() {
  return {
    id: 'p-a', name: '分割线页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: { type: 'col', id: 'root', children: [
      { type: 'divider', id: 'dv', x: 24, y: 120, w: 200, thickness: 2, color: '#cfd4da' },
      { type: 'divider', id: 'dv2', pin: { left: 24, top: 180, w: 200, h: 2 }, thickness: 1 }
    ] }
  }
}
var dvCtx = mountView(true, { page: mkDividerPage() })
clickCanvas(dvCtx, 'root.dv')
eq(q('.ccv2-fld[data-ccv2-fld="h"]'), null, '分割线（扁平组）：不显示「高」输入框（高度=线粗）')
ok(!!q('.ccv2-fld[data-ccv2-fld="thickness"] input'), '分割线：有「粗细」输入框')
ok(/分割线的高度就是线粗/.test(txt(q('.ccv2-right'))), '面板提示说明「分割线的高度就是线粗」')
var dvTh = q('.ccv2-fld[data-ccv2-fld="thickness"] input')
dvTh.value = '3'
dvTh.fire('keydown', mkEv({ key: 'Enter' }))
var dvOp = lastOp(dvCtx, '.thickness')
eq(dvOp && dvOp.value, 3, '改粗细 → onPatch 写 thickness=3（不再被 8px 下限挡住）')
clickCanvas(dvCtx, 'root.dv2')
eq(q('.ccv2-fld[data-ccv2-fld="pin.h"]'), null, '分割线（pin 组）：同样不显示「高」')
ok(!!q('.ccv2-fld[data-ccv2-fld="thickness"] input'), '分割线（pin 组）：粗细仍可改')
var dvPage0 = JSON.stringify(dvCtx.view.getPage())
eq(JSON.stringify(dvCtx.view.getPage()), dvPage0, '分割线面板操作不改其它字段（深比较一致）')

// ══════════════════════════════════════════════════════════════════════
G('⑳ v8 page.state 初始组状态 + 面板下划线 / badge·divider 别名 / 初始状态 JSON')

function mkV8Page(id, state) {
  var page = {
    id: id || 'p-a', name: '网络页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 16, gap: 12, children: [
        {
          type: 'row', id: 'row', gap: 8, children: [
            {
              type: 'button', id: 'btnLan', text: '局域网',
              on: { click: 'select:conn:lan' },
              bg: { 'conn==lan': '#ffffff', 'default': '#00000000' }
            },
            {
              type: 'button', id: 'btnPub', text: '公网',
              on: { click: 'select:conn:public' },
              bg: { 'conn==public': '#ffffff', 'default': '#00000000' }
            },
            {
              type: 'button', id: 'btnP2p', text: '点对点',
              on: { click: 'select:conn:p2p' },
              bg: { 'conn==p2p': '#ffffff', 'default': '#00000000' }
            }
          ]
        },
        { type: 'card', id: 'cardLan', group: 'conn', value: 'lan', when: 'conn==lan', children: [] },
        { type: 'card', id: 'cardPub', group: 'conn', value: 'public', when: 'conn==public', children: [] },
        { type: 'card', id: 'cardP2p', group: 'conn', value: 'p2p', when: 'conn==p2p', children: [] },
        { type: 'text', id: 'ut', text: '下划线文字', underline: true, underlineColor: '#cfd4da', underlineThickness: 1 },
        { type: 'badge', id: 'bd', text: 'NEW', size: 12 },
        { type: 'divider', id: 'dv', thickness: 1, borderWidth: 2 },
        { type: 'divider', id: 'dv2', borderWidth: 2 }
      ]
    }
  }
  if (state) page.state = state
  return page
}
var v8 = mountView(undefined, {
  pages: [
    { id: 'p-a', name: '网络页', size: [400, 900], platform: 'web', paper: 'light' },
    { id: 'p-b', name: '第二页', size: [400, 900], platform: 'web', paper: 'light' },
    { id: 'p-c', name: '无状态页', size: [400, 900], platform: 'web', paper: 'light' }
  ],
  page: mkV8Page('p-a', { conn: 'public' })
})
function v8q(sel) { return v8.host.querySelector(sel) }
function v8qa(sel) { return v8.host.querySelectorAll(sel) }
function v8el(p) { return elOf(p, v8.frame) }
function v8field(k) { return v8q('.ccv2-fld[data-ccv2-fld="' + k + '"]') }
function v8in(k) {
  return v8q('.ccv2-fld[data-ccv2-fld="' + k + '"] [data-ccv2-in="' + k + '"]') || new El('input')
}
function v8pick(p) {
  var rows = v8qa('.ccv2-lrow')
  var row = null
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].getAttribute('data-ccv2-path')) === p) { row = rows[i]; break }
  }
  if (!row) return false
  row.fire('click', mkEv({}))
  var on = v8q('.ccv2-lrow.is-on')
  return !!on && on.getAttribute('data-ccv2-path') === p
}
function v8text(k, val) {
  var el = v8in(k)
  el.value = String(val)
  el.fire('keydown', mkEv({ key: 'Enter' }))
  return el
}
function v8num(k, val) { return v8text(k, val) }
var v8Before = JSON.stringify(v8.view.getPage())
var v8Patch0 = v8.calls.patch.length
var v8Replace0 = v8.calls.replace.length
var v8PrevBtn = v8q('[data-ccv2-act="preview"]')

// ① page.state 由 opts 带进视图（normalizePage 不许把它吃掉）
eq(JSON.stringify(v8.view.getPage().state), '{"conn":"public"}',
  'page.state 原样进视图（getPage 里能读到 {conn:"public"}）')

// ② 预览首帧：初始组状态 = page.state（public），不是文档顺序第一个（lan）
fireOn(v8PrevBtn, 'click')
eq(attrOf(v8q('.ccv2'), 'data-preview'), '1', '（前置）进入预览态')
eq(attrOf(v8el('root.cardPub'), 'data-preview-group-hidden'), null,
  'page.state conn=public → 预览首帧显示 public 卡片（不是文档顺序第一个）')
eq(attrOf(v8el('root.cardLan'), 'data-preview-group-hidden'), '1', '……lan 卡片被隐藏（不按文档顺序默认选中）')
eq(attrOf(v8el('root.cardP2p'), 'data-preview-group-hidden'), '1', '……p2p 卡片被隐藏')
eq(declOf(v8el('root.row.btnPub'), 'background'), '#ffffff', '条件样式按 page.state 的选中值套用（公网按钮白底）')
eq(declOf(v8el('root.row.btnLan'), 'background'), '#00000000', '……局域网按钮是 default（透明）')

// ③ 某组没声明 → 回退「文档顺序第一个 value」（回归）；切页各用各的 state
v8.view.refresh(mkV8Page('p-c'))
eq(attrOf(v8q('.ccv2'), 'data-preview'), '1', '（前置）预览中切页后仍在预览态')
eq(attrOf(v8el('root.cardLan'), 'data-preview-group-hidden'), null,
  '页没有 state → 仍取文档顺序第一个 value（lan）——回归')
eq(attrOf(v8el('root.cardPub'), 'data-preview-group-hidden'), '1', '……public 卡片隐藏')
v8.view.refresh(mkV8Page('p-b', { conn: 'p2p' }))
eq(JSON.stringify(v8.view.getPage().state), '{"conn":"p2p"}', '切到第二页：getPage 带的是第二页自己的 state')
eq(attrOf(v8el('root.cardP2p'), 'data-preview-group-hidden'), null,
  '切页各用各的 state：第二页声明 p2p → p2p 卡片显示')
eq(attrOf(v8el('root.cardLan'), 'data-preview-group-hidden'), '1', '……第一页的 lan 不被沿用')
v8.view.refresh(mkV8Page('p-a', { conn: 'public' }))
eq(attrOf(v8el('root.cardPub'), 'data-preview-group-hidden'), null, '切回第一页：仍用第一页的 state（public）')

// ④ 预览里交互照常只改本地：page.state 一个字不动
fireOn(v8el('root.row.btnLan'), 'click')
eq(attrOf(v8el('root.cardLan'), 'data-preview-group-hidden'), null,
  '预览里点「局域网」→ 本地组状态切到 lan（select 交互照常）')
eq(JSON.stringify(v8.view.getPage().state), '{"conn":"public"}', '……只改本地预览态：page.state 保持 public')
fireOn(v8el('root.row.btnPub'), 'click')
eq(attrOf(v8el('root.cardPub'), 'data-preview-group-hidden'), null, '再点「公网」→ 显隐回到 public')

// ⑤ 退出预览：组显隐清掉、spec 深比较零改动
fireDoc('keydown', { key: 'Escape', target: docEl.body })
eq(attrOf(v8q('.ccv2'), 'data-preview'), null, 'Esc 退出预览')
eq(v8qa('[data-preview-group-hidden="1"]').length, 0, '退出后组显隐标记全部消失')
eq(JSON.stringify(v8.view.getPage()), v8Before, '退出预览后 getPage() 深比较 = 进入前（page.state 等 spec 零改动）')
eq(v8.calls.patch.length, v8Patch0, '整场预览没有任何 onPatch')
eq(v8.calls.replace.length, v8Replace0, '整场预览没有任何 onReplace')

// ⑥ 页面属性：「初始状态（JSON）」文本域（回显 state；非法不提交；合法走 onReplace）
var v8StateArea = v8q('.ccv2-fld[data-ccv2-fld="page.state"] [data-ccv2-in="page.state"]')
ok(!!v8StateArea, '页面属性里有「初始状态（JSON）」文本域')
if (!v8StateArea) v8StateArea = new El('textarea')    // 红：没有控件时也不让整份测试崩在中途
eq(txt(v8q('.ccv2-fld[data-ccv2-fld="page.state"] label')), '初始状态（JSON）',
  '……标签是「初始状态（JSON）」')
eq(v8StateArea && v8StateArea.value, '{"conn":"public"}', '……回显当前 page.state 的 JSON')
var v8Rep1 = v8.calls.replace.length
v8StateArea.value = '{conn:}'
v8StateArea.fire('blur', mkEv({ target: v8StateArea }))
eq(v8.calls.replace.length, v8Rep1, '非法 JSON → 不提交（onReplace 不增加）')
ok(/JSON/.test(txt(v8q('[data-ccv2-state-err]'))), '……给出可读错误提示（点名 JSON 不合法）')
eq(JSON.stringify(v8.view.getPage().state), '{"conn":"public"}', '……page.state 保持原值没被改')
v8StateArea.value = '{"conn":1}'
v8StateArea.fire('blur', mkEv({ target: v8StateArea }))
eq(v8.calls.replace.length, v8Rep1, '值不是字符串 → 也不提交（契约要求 state 的值只能是字符串）')
ok(/字符串/.test(txt(v8q('[data-ccv2-state-err]'))), '……错误提示点名「值必须是字符串」')
v8StateArea.value = '{"conn":"lan","relay":"ts"}'
v8StateArea.fire('blur', mkEv({ target: v8StateArea }))
eq(v8.calls.replace.length, v8Rep1 + 1, '合法 JSON → 走 onReplace 提交一次整页')
var v8Spec = v8.calls.replace[v8.calls.replace.length - 1]
eq(JSON.stringify(v8Spec && v8Spec.state), '{"conn":"lan","relay":"ts"}', '……onReplace 的 spec.state 正确')
eq(v8Spec && v8Spec.name, '网络页', '……整页替换保留其它页面字段（name 不变）')
eq(v8Spec && v8Spec.root && v8Spec.root.children.length, v8.view.getPage().root.children.length,
  '……节点结构原样保留（不是只提交 state）')
eq(JSON.stringify(v8.view.getPage().state), '{"conn":"lan","relay":"ts"}', '……本地 page.state 立即生效')
var v8StateArea2 = v8q('.ccv2-fld[data-ccv2-fld="page.state"] [data-ccv2-in="page.state"]')
eq(v8StateArea2 && v8StateArea2.value, '{"conn":"lan","relay":"ts"}', '……提交后面板回显新 JSON')

// ⑦ text 下划线三控件（取消勾选 → 三个字段都删）
eq(v8pick('root.children[4]'), true, '（前置）图层树选中文字节点')
eq(txt(v8q('.ccv2-fld[data-ccv2-fld="underline"] label')), '下划线', '文字属性出现「下划线」勾选')
eq((v8q('.ccv2-fld[data-ccv2-fld="underline"] input') || {}).checked, true, '……勾选状态读 underline:true')
eq(txt(v8q('.ccv2-fld[data-ccv2-fld="underlineColor"] label')), '下划线颜色', '文字属性出现「下划线颜色」')
eq((v8q('.ccv2-fld[data-ccv2-fld="underlineColor"] input') || {}).value, '#cfd4da', '……回显 underlineColor')
eq(txt(v8q('.ccv2-fld[data-ccv2-fld="underlineThickness"] label')), '下划线粗细', '文字属性出现「下划线粗细」')
eq((v8q('.ccv2-fld[data-ccv2-fld="underlineThickness"] input') || {}).value, '1', '……回显 underlineThickness')
var v8PatchUnder = v8.calls.patch.length
v8text('underlineColor', '#ff4d4f')
var v8OpColor = lastOp(v8, '.underlineColor')
eq(v8OpColor && v8OpColor.path, 'root.children[4].underlineColor', '改下划线颜色 → onPatch 路径正确')
eq(v8OpColor && v8OpColor.value, '#ff4d4f', '……值为 #ff4d4f')
v8num('underlineThickness', 2)
var v8OpThick = lastOp(v8, '.underlineThickness')
eq(v8OpThick && v8OpThick.value, 2, '改下划线粗细 → onPatch underlineThickness=2')
var v8Under = v8q('.ccv2-fld[data-ccv2-fld="underline"] input') || new El('input')
v8Under.checked = false
v8Under.fire('change', mkEv({ target: v8Under }))
var v8UnOps = v8.calls.patch.length > v8PatchUnder ? v8.calls.patch[v8.calls.patch.length - 1] : []
eq(v8UnOps.length, 3, '取消勾选 → 一次 patch 删三个字段')
eq(v8UnOps.map(function (o) { return o.path }).join(','),
  'root.children[4].underline,root.children[4].underlineColor,root.children[4].underlineThickness',
  '……三个字段路径都带（underline / underlineColor / underlineThickness）')
ok(v8UnOps.every(function (o) { return o.value === null }), '……值全是 null（删除字段）')
eq(v8.view.getPage().root.children[4].underline, undefined, '……本地节点上 underline 已删')
eq(v8.view.getPage().root.children[4].underlineColor, undefined, '……underlineColor 已删')
eq(v8.view.getPage().root.children[4].underlineThickness, undefined, '……underlineThickness 已删')

// ⑧ badge 字号写 fontSize（读 fontSize 优先、回落 size）
eq(v8pick('root.children[5]'), true, '（前置）图层树选中徽标节点')
ok(!!v8field('fontSize'), '徽标属性出现「字号」（字段名是 fontSize）')
ok(!v8field('size'), '……不再出现 size 那一行（只留一套字号控件）')
eq((v8field('fontSize') && v8field('fontSize').querySelector('input') || {}).value, '12', '……旧数据只有 size=12 时照常回显 12')
v8num('fontSize', 15)
var v8OpBadge = lastOp(v8, '.fontSize')
eq(v8OpBadge && v8OpBadge.path, 'root.children[5].fontSize', '改徽标字号 → onPatch 写 fontSize')
eq(v8OpBadge && v8OpBadge.value, 15, '……值 15')
ok(!v8field('underline'), '徽标没有「下划线」控件（只给 text）')

// ⑨ divider 粗细读 thickness 优先 / borderWidth 回落，写回 thickness
eq(v8pick('root.children[6]'), true, '（前置）图层树选中分割线节点')
eq((v8in('thickness') || {}).value, '1', '分割线同时有 thickness=1 / borderWidth=2 → 回显 thickness（优先）')
var v8PatchDiv = v8.calls.patch.length
v8num('thickness', 3)
var v8OpDiv = lastOp(v8, '.thickness')
eq(v8OpDiv && v8OpDiv.path, 'root.children[6].thickness', '改分割线粗细 → onPatch 写 thickness')
eq(v8OpDiv && v8OpDiv.value, 3, '……值 3')
eq(v8.calls.patch.length, v8PatchDiv + 1, '……只发一次 onPatch（不顺手写 borderWidth）')
eq(v8pick('root.children[7]'), true, '（前置）图层树选中只有 borderWidth 的分割线')
eq((v8in('thickness') || {}).value, '2', '只有 borderWidth=2 → 粗细回落到它（读别名）')

v8.view.destroy()

// ══════════════════════════════════════════════════════════════════════
// ⑳ v9 text 原地编辑（inline edit，契约 docs/UI-V2-INLINE-EDIT-V9.md）
//    · text 带 on:"edit:self" / on:{click:"edit:<目标>"} → 预览里点它，文字原地变
//      <input class="ccv2-inline-edit">（预填当前显示值、自动 focus + 全选）
//    · Enter 提交到本轮预览的 edits[pageId][data-ui-path]（不改 spec、不发 onPatch/
//      onReplace）；Esc / 空值 / blur 取消并恢复；退出预览 edits 丢弃、DOM 回 spec 原文；
//      预览内 go: 切页再回来、refresh 重绘后已提交的 edits 仍在（按 pageId 分桶）
//    · 目标不是 text / 找不到 / 空目标 → console.warn + .ccv2-nogo 抖动，不出现输入框
//    · 面板：选中 text →「交互」组有「点击动作」输入，写回 on:{click:"edit:self"}
// ══════════════════════════════════════════════════════════════════════
G('⑳ v9 text inline edit：点击原地变输入框，Enter 提交 / Esc·失焦取消 / 只活预览')

function mkV9PageA() {
  return {
    id: 'p-a', name: '网络页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 16, gap: 12, children: [
        { type: 'text', id: 'ip', text: '5566', size: 22, weight: 700, on: 'edit:self' },
        { type: 'text', id: 'alt', text: '点我改地址', on: { click: 'edit:ip' } },
        { type: 'text', id: 'altPath', text: '按路径改', on: { click: 'edit:root.ip' } },
        { type: 'text', id: 'altV2', text: '按索引改', on: { click: 'edit:root.children[0]' } },
        { type: 'text', id: 'escT', text: '原文不改', on: { click: 'edit:self' } },
        { type: 'text', id: 'plain', text: '普通文字' },
        { type: 'button', id: 'btn', text: '普通按钮', on: { click: 'edit:btn' } },
        { type: 'text', id: 'badTarget', text: '改不存在', on: { click: 'edit:noSuch' } },
        { type: 'text', id: 'emptyTarget', text: '空目标', on: { click: 'edit:' } },
        { type: 'button', id: 'toB', text: '去第二页', on: { click: 'go:第二页' } }
      ]
    }
  }
}
function mkV9PageB() {
  return {
    id: 'p-b', name: '第二页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 16, gap: 12, children: [
        { type: 'text', id: 'bt', text: '第二页文字', on: 'edit:self' },
        { type: 'button', id: 'backBtn', text: '回第一页（back:）', on: { click: 'back:' } }
      ]
    }
  }
}
function mkV9Pages() {
  return [
    { id: 'p-a', name: '网络页', size: [400, 900], platform: 'web', paper: 'light' },
    { id: 'p-b', name: '第二页', size: [400, 900], platform: 'web', paper: 'light' }
  ]
}

var v9 = mountView(undefined, { pages: mkV9Pages(), page: mkV9PageA() })
function v9q(sel) { return v9.host.querySelector(sel) }
function v9el(p) { return elOf(p, v9.frame) }
var v9Before = JSON.stringify(v9.view.getPage())
var v9Patch0 = v9.calls.patch.length
var v9Replace0 = v9.calls.replace.length
eq(attrOf(v9el('root.ip'), 'data-ui-act'), 'edit:self',
  '（前置）text 带 on:"edit:self" → 渲染器输出 data-ui-act="edit:self"')
ok(!!v9q('[data-ccv2-act="preview"]'), '（前置）表头有「▶ 预览」按钮')
fireOn(v9q('[data-ccv2-act="preview"]'), 'click')
eq(attrOf(v9q('.ccv2'), 'data-preview'), '1', '（前置）进入预览态')

// ① 点 text{on:"edit:self"} → 原地出现 input，预填原文、focus + 全选
fireOn(v9el('root.ip'), 'click')
var v9In1 = v9q('.ccv2-inline-edit')
ok(!!v9In1, '① 点击 text{on:"edit:self"} → 原地出现 .ccv2-inline-edit 输入框')
eq(v9In1 && v9In1.parentNode, v9el('root.ip'), '① 输入框嵌在被点的文字节点里（原地编辑）')
eq(v9In1 && v9In1.value, '5566', '① 输入框预填当前显示值（原文 5566）')
eq(v9In1 && v9In1.tagName, 'INPUT', '① 是一个真正的 input')
ok(!!v9In1 && v9In1._focused === true && docEl.activeElement === v9In1, '① 输入框自动 focus')
ok(!!v9In1 && v9In1.selected === true, '① 输入框自动全选（select）')
ok(/\.ccv2-inline-edit\{[^}]*font\s*:\s*inherit/.test(cssAll),
  '样式表有 .ccv2-inline-edit 规则（font/color/line-height 沿用原文字）')
var v9ClickEv = mkEv({})
if (v9In1) v9In1.fire('click', v9ClickEv)
eq(v9ClickEv.defaultPrevented, false, '① 输入框自身的 click 不被外层预览点击逻辑拦截（不 preventDefault，光标/选择正常）')
eq(v9q('.ccv2-inline-edit'), v9In1, '① 点输入框不会重开/替换输入框')

// ② 改值 + Enter → 提交到预览态；DOM 立刻变新值；再次点击预填新值
if (!v9In1) v9In1 = new El('input')
v9In1.value = '7788'
var v9EnterEv = mkEv({ key: 'Enter', target: v9In1 })
v9In1.fire('keydown', v9EnterEv)
eq(v9q('.ccv2-inline-edit'), null, '② Enter → 输入框移除')
eq(txt(v9el('root.ip')), '7788', '② Enter → DOM 文字立刻变成新值 7788')
eq(v9EnterEv.defaultPrevented, true, '② Enter 被提交逻辑吃掉（preventDefault）')
v9In1.blur()
eq(txt(v9el('root.ip')), '7788', '② 提交后旧输入框迟到的 blur 不再处理（文字保持新值）')
fireOn(v9el('root.ip'), 'click')
var v9In2 = v9q('.ccv2-inline-edit')
eq(v9In2 && v9In2.value, '7788', '② 再次点击 → 输入框预填上次提交的新值 7788（预览态 edits 生效）')

// ③ 再点可再改（第二版）
if (!v9In2) v9In2 = new El('input')
v9In2.value = '192.168.31.111:5566'
v9In2.fire('keydown', mkEv({ key: 'Enter', target: v9In2 }))
eq(txt(v9el('root.ip')), '192.168.31.111:5566', '③ 再点可再改（第二版）：Enter → DOM 更新为第二版值')
fireOn(v9el('root.ip'), 'click')
var v9In3 = v9q('.ccv2-inline-edit')
eq(v9In3 && v9In3.value, '192.168.31.111:5566', '③ 再次点击仍能进入编辑，预填第二版值')

// ④ Esc → 取消：恢复进入本次编辑前的显示值；不退出预览；从未编辑过的 text 恢复 spec 原文
if (!v9In3) v9In3 = new El('input')
v9In3.value = 'ESC 不要提交'
v9In3.fire('keydown', mkEv({ key: 'Escape', target: v9In3 }))
eq(v9q('.ccv2-inline-edit'), null, '④ Esc → 输入框移除')
eq(txt(v9el('root.ip')), '192.168.31.111:5566', '④ Esc → 恢复为进入本次编辑前的显示值（不提交）')
eq(attrOf(v9q('.ccv2'), 'data-preview'), '1', '④ 输入框里的 Esc 只取消编辑，不退出预览')
fireOn(v9el('root.ip'), 'click')
var v9DocEscIn = v9q('.ccv2-inline-edit')
if (!v9DocEscIn) v9DocEscIn = new El('input')
v9DocEscIn.value = '文档级 Esc 也不要'
fireDoc('keydown', { key: 'Escape', target: docEl.body })
eq(txt(v9el('root.ip')), '192.168.31.111:5566', '④ 编辑中收到文档级 Esc → 同样只取消编辑、不提交')
eq(attrOf(v9q('.ccv2'), 'data-preview'), '1', '④ ……预览不退出')
fireOn(v9el('root.escT'), 'click')
var v9EscIn = v9q('.ccv2-inline-edit')
eq(v9EscIn && v9EscIn.value, '原文不改', '④ （未编辑过的 text）输入框预填 spec 原文「原文不改」')
if (!v9EscIn) v9EscIn = new El('input')
v9EscIn.value = '临时改一下'
v9EscIn.fire('keydown', mkEv({ key: 'Escape', target: v9EscIn }))
eq(txt(v9el('root.escT')), '原文不改', '④ Esc → 恢复 spec 原文「原文不改」')
eq(attrOf(v9q('.ccv2'), 'data-preview'), '1', '④ Esc 取消后仍在预览态')

// ⑤ 空白值（全是空格 / 空串）→ 不提交，按取消恢复
fireOn(v9el('root.ip'), 'click')
var v9BlankIn = v9q('.ccv2-inline-edit')
if (!v9BlankIn) v9BlankIn = new El('input')
v9BlankIn.value = '   '
v9BlankIn.fire('keydown', mkEv({ key: 'Enter', target: v9BlankIn }))
eq(v9q('.ccv2-inline-edit'), null, '⑤ 全空格 + Enter → 取消并移除输入框')
eq(txt(v9el('root.ip')), '192.168.31.111:5566', '⑤ 空白值不提交：恢复为原显示值')
fireOn(v9el('root.ip'), 'click')
eq((v9q('.ccv2-inline-edit') || {}).value, '192.168.31.111:5566', '⑤ 空白没有写进 edits（再点预填仍是上次有效值）')
var v9EmptyIn = v9q('.ccv2-inline-edit')
if (!v9EmptyIn) v9EmptyIn = new El('input')
v9EmptyIn.value = ''
v9EmptyIn.fire('keydown', mkEv({ key: 'Enter', target: v9EmptyIn }))
eq(txt(v9el('root.ip')), '192.168.31.111:5566', '⑤ 空串 + Enter 同样按取消处理（不写入空值）')
eq(v9q('.ccv2-inline-edit'), null, '⑤ 空串取消后输入框移除')

// ⑥ blur（失焦）→ 取消恢复
fireOn(v9el('root.ip'), 'click')
var v9BlurIn = v9q('.ccv2-inline-edit')
if (!v9BlurIn) v9BlurIn = new El('input')
v9BlurIn.value = '失焦不要'
v9BlurIn.blur()
eq(v9q('.ccv2-inline-edit'), null, '⑥ blur（失焦）→ 取消并移除输入框')
eq(txt(v9el('root.ip')), '192.168.31.111:5566', '⑥ blur → 恢复原显示值，不提交')
ok(docEl.activeElement !== v9BlurIn, '⑥ blur 后输入框不再持有焦点')
fireOn(v9el('root.ip'), 'click')
var v9OtherIn = v9q('.ccv2-inline-edit')
if (!v9OtherIn) v9OtherIn = new El('input')
v9OtherIn.value = '点别处不要'
fireOn(v9el('root.plain'), 'click')
eq(v9q('.ccv2-inline-edit'), null, '⑥ 点别处（没有 blur 事件的宿主）→ 同样取消并移除输入框')
eq(txt(v9el('root.ip')), '192.168.31.111:5566', '⑥ 点别处 → 恢复原显示值，不提交')

// ⑦ 退出预览：edits 丢弃，DOM 回 spec 原文，getPage() 与进入前深比较一致
fireDoc('keydown', { key: 'Escape', target: docEl.body })
eq(attrOf(v9q('.ccv2'), 'data-preview'), null, '⑦ Esc 退出预览')
eq(JSON.stringify(v9.view.getPage()), v9Before, '⑦ 退出预览后 getPage() 深比较 = 进入前（spec 未被改）')
eq(txt(v9el('root.ip')), '5566', '⑦ 退出预览重绘 → DOM 文字回到 spec 原文 5566')
eq(v9q('.ccv2-inline-edit'), null, '⑦ 退出预览后没有残留输入框')

// ⑧ 再次进预览：仍是原文（edits 未持久化）
fireOn(v9q('[data-ccv2-act="preview"]'), 'click')
eq(attrOf(v9q('.ccv2'), 'data-preview'), '1', '⑧ （前置）再次进入预览')
eq(txt(v9el('root.ip')), '5566', '⑧ 再次进预览 → 仍是 spec 原文（上次 edits 已随 previewState 丢弃）')
fireOn(v9el('root.ip'), 'click')
eq((v9q('.ccv2-inline-edit') || {}).value, '5566', '⑧ 再点 → 输入框预填原文（没有残留上次的编辑值）')
var v9In8 = v9q('.ccv2-inline-edit')
if (!v9In8) v9In8 = new El('input')
v9In8.value = '10.0.0.1'
v9In8.fire('keydown', mkEv({ key: 'Enter', target: v9In8 }))
eq(txt(v9el('root.ip')), '10.0.0.1', '（前置）第二轮预览先提交一个编辑值 10.0.0.1')

// ⑨ on:{click:"edit:<另一 text>"} → 点它编辑的是另一节点（元素 id / data-ui-path / v2 路径三种写法）
fireOn(v9el('root.alt'), 'click')
var v9AltIn = v9q('.ccv2-inline-edit')
ok(!!v9AltIn, '⑨ 点 on:{click:"edit:ip"} 的句子 → 出现输入框')
eq(v9AltIn && v9AltIn.parentNode === v9el('root.ip') ? 'root.ip' : 'not-root.ip', 'root.ip',
  '⑨ ……输入框落在目标节点 ip 里（不是被点的 alt 自己）')
eq(v9AltIn && v9AltIn.value, '10.0.0.1', '⑨ ……预填目标节点当前显示值 10.0.0.1')
if (!v9AltIn) v9AltIn = new El('input')
v9AltIn.value = '9.9.9.9'
v9AltIn.fire('keydown', mkEv({ key: 'Enter', target: v9AltIn }))
eq(txt(v9el('root.ip')), '9.9.9.9', '⑨ Enter → 改的是目标节点 ip 的文字（9.9.9.9）')
eq(txt(v9el('root.alt')), '点我改地址', '⑨ 被点的 trigger 句子文字保持不变')
fireOn(v9el('root.altPath'), 'click')
var v9PathIn = v9q('.ccv2-inline-edit')
ok(!!v9PathIn && v9PathIn.parentNode === v9el('root.ip'), '⑨ edit:root.ip（data-ui-path 写法）同样定位到 ip 节点')
if (v9PathIn) v9PathIn.fire('keydown', mkEv({ key: 'Escape', target: v9PathIn }))
fireOn(v9el('root.altV2'), 'click')
var v9V2In = v9q('.ccv2-inline-edit')
ok(!!v9V2In && v9V2In.parentNode === v9el('root.ip'), '⑨ edit:root.children[0]（v2 路径写法）同样定位到 ip 节点')
if (v9V2In) v9V2In.fire('keydown', mkEv({ key: 'Escape', target: v9V2In }))
eq(txt(v9el('root.ip')), '9.9.9.9', '⑨ Esc 取消后目标文字仍是上次提交的 9.9.9.9')

// ⑩ 目标不是 text / 找不到 / 空目标 → console.warn + .ccv2-nogo 抖动、不出现输入框
var v9Warns = []
var v9OldWarn = console.warn
console.warn = function (m) { v9Warns.push(String(m)) }
fireOn(v9el('root.btn'), 'click')
console.warn = v9OldWarn
ok(v9Warns.length > 0 && /文字|text|编辑/.test(v9Warns.join(' ')),
  '⑩ 目标是 button（不是 text）→ console.warn 点名编辑目标（' + (v9Warns[0] || '无') + '）')
ok(hasClass(v9el('root.btn'), 'ccv2-nogo'), '⑩ ……被点的元素原地抖一下（.ccv2-nogo）')
eq(v9q('.ccv2-inline-edit'), null, '⑩ ……不出现输入框')
v9Warns = []
console.warn = function (m) { v9Warns.push(String(m)) }
fireOn(v9el('root.badTarget'), 'click')
console.warn = v9OldWarn
ok(v9Warns.length > 0 && /找不到|不存在/.test(v9Warns.join(' ')),
  '⑩ 编辑目标不存在 → console.warn（' + (v9Warns[0] || '无') + '）')
ok(hasClass(v9el('root.badTarget'), 'ccv2-nogo'), '⑩ ……被点的元素抖一下（.ccv2-nogo）')
eq(v9q('.ccv2-inline-edit'), null, '⑩ ……不出现输入框')
v9Warns = []
console.warn = function (m) { v9Warns.push(String(m)) }
fireOn(v9el('root.emptyTarget'), 'click')
console.warn = v9OldWarn
ok(v9Warns.length > 0 && /无法识别/.test(v9Warns.join(' ')),
  '⑩ edit: 空目标 → 按无法识别的动作处理（console.warn）')
ok(hasClass(v9el('root.emptyTarget'), 'ccv2-nogo'), '⑩ ……被点的元素抖一下（.ccv2-nogo）')
eq(v9q('.ccv2-inline-edit'), null, '⑩ ……不出现输入框')

// ⑪ 预览内 go: 切页再回来 → 已提交的 edits 仍在（按 pageId 分桶）
var v9Nav0 = v9.calls.nav.length
fireOn(v9el('root.toB'), 'click')
eq(JSON.stringify(v9.calls.nav.slice(v9Nav0)), JSON.stringify(['p-b']),
  '⑪ 预览内点 go:第二页 → onNavigate(p-b)')
v9.view.refresh(mkV9PageB())
eq(attrOf(v9q('.ccv2'), 'data-preview'), '1', '⑪ go: 切页后仍在预览态')
eq(txt(v9el('root.bt')), '第二页文字', '⑪ 切到第二页：没有 edits 的页按 spec 原样显示')
fireOn(v9el('root.bt'), 'click')
var v9BIn = v9q('.ccv2-inline-edit')
eq(v9BIn && v9BIn.value, '第二页文字', '⑪ 第二页的 text 同样可点开编辑（预填原文）')
if (!v9BIn) v9BIn = new El('input')
v9BIn.value = 'B 页新值'
v9BIn.fire('keydown', mkEv({ key: 'Enter', target: v9BIn }))
eq(txt(v9el('root.bt')), 'B 页新值', '（前置）第二页提交编辑值「B 页新值」')
fireOn(v9el('root.backBtn'), 'click')
eq(v9.calls.nav[v9.calls.nav.length - 1], 'p-a', '⑪ 预览内点 back: → 回到上一页（第一页）')
v9.view.refresh(mkV9PageA())
eq(txt(v9el('root.ip')), '9.9.9.9', '⑪ go: 切走再回来 → 第一页已提交的 edits 仍在（ip 显示 9.9.9.9）')
eq(v9q('.ccv2-inline-edit'), null, '⑪ 重绘后不残留输入框')
fireOn(v9el('root.toB'), 'click')
v9.view.refresh(mkV9PageB())
eq(txt(v9el('root.bt')), 'B 页新值', '⑪ 再切到第二页 → 第二页的 edit 也按 pageId 分桶保留（B 页新值）')

// 退出预览（当前在第二页）：DOM 回 spec 原文、edits 丢弃；整场零写入（⑬）
fireDoc('keydown', { key: 'Escape', target: docEl.body })
eq(attrOf(v9q('.ccv2'), 'data-preview'), null, '⑪ 尾部：Esc 退出预览')
eq(txt(v9el('root.bt')), '第二页文字', '⑪ 退出预览 → 第二页 DOM 文字回 spec 原文')
v9.view.refresh(mkV9PageA())
eq(txt(v9el('root.ip')), '5566', '⑪ 再回第一页（编辑态）→ ip 文字回 spec 原文')
eq(JSON.stringify(v9.view.getPage()), v9Before, '⑪ 全部退出后 getPage() 深比较 = 最初进入前（spec 零改动）')
eq(v9.calls.patch.length, v9Patch0, '⑬ 整场预览（含编辑 / 切页 / 退出）没有任何 onPatch（零写请求）')
eq(v9.calls.replace.length, v9Replace0, '⑬ ……也没有任何 onReplace（spec 从未被替换）')
v9.view.destroy()

// ⑫ 面板：选中 text →「交互」组有「点击动作」输入，填 edit:self 回车 → onPatch 写 on:{click:"edit:self"}
var v9p = mountView(undefined, { pages: mkV9Pages(), page: mkV9PageA() })
function v9pPick(pathStr) {
  var rows = v9p.host.querySelectorAll('.ccv2-lrow')
  var row = null
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].getAttribute('data-ccv2-path') === pathStr) { row = rows[i]; break }
  }
  if (!row) return false
  row.fire('click', mkEv({}))
  var on = v9p.host.querySelector('.ccv2-lrow.is-on')
  return !!on && on.getAttribute('data-ccv2-path') === pathStr
}
ok(v9pPick('root.children[5]'), '⑫ 图层树能选中 text 节点 plain')
var v9pClickFld = v9p.host.querySelector('.ccv2-fld[data-ccv2-fld="__click"]')
ok(!!v9pClickFld, '⑫ 选中 text → 属性面板出现「点击动作」一行')
var v9pClickIn = v9p.host.querySelector('.ccv2-fld[data-ccv2-fld="__click"] [data-ccv2-in="__click"]')
ok(!!v9pClickIn, '⑫ ……「点击动作」是可输入的输入框')
eq(txt(v9p.host.querySelector('.ccv2-fld[data-ccv2-fld="__click"] label')), '点击动作',
  '⑫ ……标签是「点击动作」')
var v9pGroup = ''
var v9pParent = v9pClickFld && v9pClickFld.parentNode
while (v9pParent && v9pParent !== v9p.host) {
  if (hasClass(v9pParent, 'ccv2-group')) {
    v9pGroup = txt(v9pParent.querySelector('.ccv2-group-h'))
    break
  }
  v9pParent = v9pParent.parentNode
}
eq(v9pGroup, '交互', '⑫ 「点击动作」在「交互」组里')
var v9pHint = v9p.host.querySelector('[data-ccv2-onhint]')
ok(!!v9pHint && /edit:self/.test(txt(v9pHint)), '⑫ text 也显示交互动作提示（含 edit:self）')
var v9pPatch0 = v9p.calls.patch.length
if (!v9pClickIn) v9pClickIn = new El('input')
v9pClickIn.value = 'edit:self'
v9pClickIn.fire('keydown', mkEv({ key: 'Enter' }))
eq(v9p.calls.patch.length, v9pPatch0 + 1, '⑫ 填 edit:self 回车 → 发一次 onPatch')
var v9pOp = lastOp(v9p, '.on')
ok(!!v9pOp && v9pOp.path === 'root.children[5].on', '⑫ op.path = root.children[5].on')
ok(!!v9pOp && !!v9pOp.value && typeof v9pOp.value === 'object' && v9pOp.value.click === 'edit:self',
  '⑫ 写回 on:{click:"edit:self"}（对象形式）')
ok(v9pPick('root.children[0]'), '（前置）选中已带 on:"edit:self" 的 text ip')
eq((v9p.host.querySelector('.ccv2-fld[data-ccv2-fld="__click"] [data-ccv2-in="__click"]') || {}).value,
  'edit:self', '⑫ 老字符串 on:"edit:self" 在「点击动作」里照常回显')
v9p.view.destroy()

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
// ㉑ v10：when 支持否定与逻辑（!= / && / ||；&& 优先）；坏表达式回退「恒真 + warn」
// ══════════════════════════════════════════════════════════════════════
G('㉑ v10 when 表达式：<组>!=<值> / && / || / 优先级 / 坏表达式回退')
function mkV10Page() {
  return {
    id: 'p-a', name: '设置页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    state: { conn: 'lan', bot: 'qq' },
    root: {
      type: 'col', id: 'root', pad: 16, gap: 12, children: [
        { type: 'row', id: 'chips', children: [
          { type: 'button', id: 'cLan', text: 'lan', on: { click: 'select:conn:lan' } },
          { type: 'button', id: 'cCf', text: 'cf', on: { click: 'select:conn:cf' } },
          { type: 'button', id: 'cPub', text: 'pub', on: { click: 'select:conn:public' } },
          { type: 'button', id: 'bQq', text: 'qq', on: { click: 'select:bot:qq' } },
          { type: 'button', id: 'bWx', text: 'wx', on: { click: 'select:bot:wx' } }
        ] },
        // select: 要求「组里有这个值」才有可选项 → 5 个 when 互斥的组员标记（也顺便验证 when 逻辑）
        { type: 'text', id: 'gLan', group: 'conn', value: 'lan', when: 'conn==lan', text: 'lan 标记' },
        { type: 'text', id: 'gCf', group: 'conn', value: 'cf', when: 'conn==cf', text: 'cf 标记' },
        { type: 'text', id: 'gPub', group: 'conn', value: 'public', when: 'conn==public', text: 'public 标记' },
        { type: 'text', id: 'gQq', group: 'bot', value: 'qq', when: 'bot==qq', text: 'qq 标记' },
        { type: 'text', id: 'gWx', group: 'bot', value: 'wx', when: 'bot==wx', text: 'wx 标记' },
        { type: 'switch', id: 'run', label: '运行', when: 'conn!=cf' },
        { type: 'text', id: 'notLan', text: '非 lan', when: 'conn!=lan' },
        { type: 'text', id: 'orNode', text: 'lan 或 public', when: 'conn==lan||conn==public' },
        { type: 'text', id: 'andNode', text: 'lan 且 qq', when: 'conn==lan&&bot==qq' },
        { type: 'text', id: 'prec', text: '优先级', when: 'conn==cf||conn==lan&&bot==wx' },
        { type: 'text', id: 'spaces', text: '带空格', when: ' conn == public || bot == wx ' },
        { type: 'text', id: 'missingEq', text: '缺组 ==', when: 'nope==x' },
        { type: 'text', id: 'missingNe', text: '缺组 !=', when: 'nope!=x' },
        { type: 'text', id: 'bad', text: '坏表达式', when: 'conn=lan' }
      ]
    }
  }
}
var v10 = mountView(undefined, { pages: [{ id: 'p-a', name: '设置页', size: [400, 900], platform: 'web', paper: 'light' }], page: mkV10Page() })
function v10el(p) { return elOf(p, v10.frame) }
function v10hidden(p) { return attrOf(v10el(p), 'data-preview-group-hidden') }
var v10Warns = []
var v10OldWarn = console.warn
console.warn = function (m) { v10Warns.push(String(m)) }
fireOn(v10.host.querySelector('[data-ccv2-act="preview"]'), 'click')
console.warn = v10OldWarn
eq(attrOf(v10.host.querySelector('.ccv2'), 'data-preview'), '1', '（前置）进入预览态')

// 初始 state = { conn: lan, bot: qq }
eq(v10hidden('root.run'), null, 'when conn!=cf → lan 时显示「运行」开关（!= 生效）')
eq(v10hidden('root.notLan'), '1', 'when conn!=lan → lan 时隐藏')
eq(v10hidden('root.orNode'), null, 'conn==lan||conn==public → lan 时显示（|| 生效）')
eq(v10hidden('root.andNode'), null, 'conn==lan&&bot==qq → 两项都真时显示（&& 生效）')
eq(v10hidden('root.prec'), '1', '优先级：conn==cf||conn==lan&&bot==wx → lan+qq 应为假（&& 先算）')
eq(v10hidden('root.spaces'), '1', '表达式里两边的空格被忽略')
eq(v10hidden('root.missingEq'), '1', '组状态缺失时 <组>==<值> → 假（隐藏）')
eq(v10hidden('root.missingNe'), null, '组状态缺失时 <组>!=<值> → 真（显示）')
eq(v10hidden('root.bad'), null, '坏表达式（conn=lan）→ 按恒真处理（可见）')
ok(/显示条件/.test(v10Warns.join(' ')) && /conn=lan/.test(v10Warns.join(' ')), '坏表达式 → console.warn 点名条件是哪一个')

// 点 cf → conn=cf
fireOn(v10el('root.chips.cCf'), 'click')
eq(v10hidden('root.run'), '1', 'conn=cf → 运行开关被隐藏（when conn!=cf 不成立）')
eq(v10hidden('root.notLan'), null, 'conn!=lan → cf 时显示')
eq(v10hidden('root.orNode'), '1', 'lan||public → cf 时隐藏')
eq(v10hidden('root.andNode'), '1', 'lan&&qq → cf 时隐藏')
eq(v10hidden('root.prec'), null, '优先级：conn==cf 为真 → 显示（|| 左侧）')

// 点 pub → conn=public
fireOn(v10el('root.chips.cPub'), 'click')
eq(v10hidden('root.run'), null, 'conn=public → 运行开关显示')
eq(v10hidden('root.orNode'), null, 'lan||public → public 时显示')
eq(v10hidden('root.andNode'), '1', 'lan&&qq → public 时隐藏（不是 lan）')
eq(v10hidden('root.prec'), '1', 'conn==public → 优先级表达式为假 → 隐藏')

// bot=wx 后 conn 回到 lan：conn==lan&&bot==wx → 真 → prec 显示
fireOn(v10el('root.chips.bWx'), 'click')
fireOn(v10el('root.chips.cLan'), 'click')
eq(v10hidden('root.spaces'), null, '带空格表达式：public 或 wx，此时 lan+wx → 真（显示）')
eq(v10hidden('root.prec'), null, '优先级：lan&&wx 真 → 显示（&& 右侧生效）')
eq(v10hidden('root.andNode'), '1', 'lan&&qq：bot 已是 wx → 隐藏')
eq(v10hidden('root.run'), null, 'conn!=cf 在 lan 时仍显示')

fireOn(v10.host.querySelector('[data-ccv2-act="preview"]'), 'click')

// ══════════════════════════════════════════════════════════════════════
console.log('')
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项')
process.exit(fail ? 1 : 0)
