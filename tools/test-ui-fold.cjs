// UI 话布 · 视图回归：折叠状态（B-03）/ 选中刷新（B-04）/ 监听清理（B-05）/ 竖条可访问（B-06'）
//
// 为什么要自己写 DOM 桩：ui-view.js 是纯 DOM 视图（不依赖 React），但 mount() 要用
//   document/element/window。用最小桩把「宽度 → data-lfold/--uiv-lw/data-rstrip」和
//   「窗口监听注册/摘除」变成可断言的事实；不引第三方依赖。
//
// 跑法：node tools/test-ui-fold.cjs
var fs = require('fs')
var path = require('path')
var WS = path.join(__dirname, '..')

var pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) { ok(a === b, m + '（实际 ' + JSON.stringify(a) + '）') }

// ── window 监听记录（B-05 用：add 与 remove 必须配对）────────────────
var winListeners = []

// ── 极简 DOM 桩：只做 ui-view.js 真正用到的那部分 ───────────────────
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
  this.checked = false
  this.value = ''
  this.selected = false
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

Object.defineProperty(El.prototype, 'classList', {
  get: function () {
    var self = this
    if (!self._classList) {
      self._classList = {
        add: function () {
          var a = self._classes()
          for (var i = 0; i < arguments.length; i++) {
            if (a.indexOf(arguments[i]) < 0) a.push(arguments[i])
          }
          self._setClasses(a)
        },
        remove: function () {
          var a = self._classes()
          for (var i = 0; i < arguments.length; i++) {
            var j = a.indexOf(arguments[i])
            if (j >= 0) a.splice(j, 1)
          }
          self._setClasses(a)
        },
        contains: function (c) { return self._classes().indexOf(c) >= 0 }
      }
    }
    return self._classList
  }
})
El.prototype._classes = function () {
  var s = this.getAttribute('class') || ''
  return s.split(/\s+/).filter(function (x) { return !!x })
}
El.prototype._setClasses = function (arr) { this.setAttribute('class', arr.join(' ')) }

function selMatch(el, sel) {
  sel = String(sel).trim()
  if (!sel) return false
  if (sel.charAt(0) === '.') {
    var parts = sel.slice(1).split('.')
    for (var i = 0; i < parts.length; i++) {
      if (!el.classList.contains(parts[i])) return false
    }
    return true
  }
  var m = sel.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/)
  if (m) {
    var v = el.getAttribute(m[1])
    return m[2] == null ? v != null : v === m[2]
  }
  if (sel.charAt(0) === '#') return el.getAttribute('id') === sel.slice(1)
  return el.tagName === sel.toUpperCase()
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
    if (selMatch(n, sel)) return n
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
El.prototype.fire = function (t, ev) {
  var arr = (this._listeners[t] || []).slice()
  ev = ev || {}
  for (var i = 0; i < arr.length; i++) arr[i].call(this, ev)
  return ev
}
El.prototype.focus = function () {}
El.prototype.scrollIntoView = function () {}

var docEl = {
  head: new El('head'),
  body: new El('body'),
  createElement: function (t) { return new El(t) },
  getElementById: function (id) {
    var list = docEl.head.children
    for (var i = 0; i < list.length; i++) {
      if (list[i].getAttribute('id') === id) return list[i]
    }
    return null
  }
}

var win = {
  addEventListener: function (t, fn) { winListeners.push({ type: t, fn: fn }) },
  removeEventListener: function (t, fn) {
    for (var i = 0; i < winListeners.length; i++) {
      if (winListeners[i].type === t && winListeners[i].fn === fn) {
        winListeners.splice(i, 1)
        return
      }
    }
  },
  fire: function (t, ev) {
    var copy = winListeners.filter(function (x) { return x.type === t })
    for (var i = 0; i < copy.length; i++) copy[i].fn(ev || {})
  }
}

global.window = win
global.document = docEl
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

// ── 渲染器桩：ui-view 只调用 window.__ccvUi 的纯函数，返回固定一屏 ──
var stub = {
  renderCalls: 0,      // renderScreen 调用计数（B-04 用）
  saves: 0,
  pin: { left: 10, top: 10, w: 100, h: 30 }
}
function stubUI() {
  return {
    TOKEN: { fg: '#111', border: '#ddd', bg: '#fff', accent: '#3b82f6', danger: '#e5484d' },
    LIB: { text: 1, button: 1 },
    scanUiBlocks: function () {
      return [{
        index: 0, startLine: 0, endLine: 8,
        json: JSON.stringify({ screen: 'home' }),
        screen: 'home', error: ''
      }]
    },
    parseSpec: function () {
      return { ok: true, spec: { screen: 'home', platform: 'web', size: [400, 900], root: { type: 'col' } } }
    },
    renderScreen: function () {
      stub.renderCalls++
      return { ok: true, html: '<div data-ui-frame="home"></div>' }
    },
    layerTree: function () {
      return [
        { path: 'home', depth: 0, type: 'col', label: 'home' },
        { path: 'home.t1', depth: 1, type: 'text', label: '标题' }
      ]
    },
    parseScreenList: function () { return [] },
    parseAnnotations: function () { return [] },
    findNode: function (spec, p) {
      return p === 'home.t1' ? { type: 'text', pin: stub.pin } : null
    },
    nodeProps: function () {
      return { ok: true, type: 'text', node: { text: '标题', pin: stub.pin } }
    },
    setProp: function (json, p, key, val) {
      if (key === 'pin' && val && typeof val === 'object') stub.pin = Object.assign({}, val)
      return { ok: true, json: JSON.stringify({ screen: 'home' }) }
    },
    replaceBlockJson: function (md) { return md },
    appendAnnotation: function (md) { return md },
    addNode: function () { return { ok: true, json: '{}' } },
    removeNode: function () { return { ok: true, json: '{}' } },
    exportDocHtml: function () { return '' }
  }
}
win.__ccvUi = stubUI()

// 用 new Function 加载（package.json 是 type:module；与 test-ui-layers 同法）
var src = fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-view.js'), 'utf8')
var mod = { exports: {} }
new Function('module', 'exports', src)(mod, mod.exports)
var V = mod.exports

function makeOpts() {
  return {
    docs: [{ path: 'demo.md', title: '演示', md: '# 演示\n\n```ui\n{"screen":"home"}\n```' }],
    onSave: function (p, md, done) { stub.saves++; if (done) done(null) }
  }
}

// 新建一个指定宽度的面板（clientWidth 就是 ui-view 的 isWide 依据）
function makePanel(width) {
  var el = new El('div')
  el.clientWidth = width
  el.clientHeight = 800
  docEl.body.appendChild(el)
  var view = V.mount(el, makeOpts())
  return { el: el, view: view, root: el.children[0] }
}
function close(p) {
  try { p.view.destroy() } catch (e) { ok(false, 'destroy 抛异常：' + (e && e.message)) }
}
function attr(p, name) { return p.root.getAttribute(name) }
function cssvar(p, name) { return p.root.style.getPropertyValue(name) }
function panelOf(width) { return makePanel(width) }

// 在属性面板里按 pin 字段名找输入框（label > span(name) + input）
function pinInput(compose, key) {
  var labels = compose.querySelectorAll('label')
  for (var i = 0; i < labels.length; i++) {
    var kids = labels[i].children
    if (kids.length >= 2 && kids[0].textContent === key) {
      for (var j = 1; j < kids.length; j++) {
        if (kids[j].tagName === 'INPUT') return kids[j]
      }
    }
  }
  return null
}

console.log('\n══ UI 话布 · 视图回归（B-03/04/05/06）══')

// ── 1) 窄栏（860）：左栏默认收起，留 14px 竖条 ─────────────────────
;(function () {
  var p = panelOf(860)
  eq(attr(p, 'data-lfold'), '1', 'B-03 860px → data-lfold=1（左栏收起）')
  eq(cssvar(p, '--uiv-lw'), '14px', 'B-03 860px → --uiv-lw=14px')
  eq(attr(p, 'data-rfold'), '0', 'B-03 860px → data-rfold=0（右栏本身不算收起）')
  eq(attr(p, 'data-rstrip'), '1', 'B-03 860px → data-rstrip=1（右侧留 14px 竖条入口）')
  var strip = p.root.querySelector('.uiv-strip.l')
  ok(!!strip, 'B-03 窄栏左竖条存在（不是整个消失）')
  ok(!!strip && strip.textContent.indexOf('图层') >= 0, 'B-03 左竖条文字=图层')
  close(p)
})()

// ── 2) 宽栏（1200）：左栏展开，栏宽 200px；860→1200 的 resize 也要跟上 ──
;(function () {
  var p = panelOf(1200)
  eq(attr(p, 'data-lfold'), '0', 'B-03 1200px → data-lfold=0（左栏展开）')
  eq(cssvar(p, '--uiv-lw'), '200px', 'B-03 1200px → --uiv-lw=200px')
  eq(cssvar(p, '--uiv-rw'), '280px', 'B-03 1200px → --uiv-rw=280px')
  eq(attr(p, 'data-rstrip'), '0', 'B-03 宽栏 → 右侧不收窄条')

  var q = panelOf(860)
  q.el.clientWidth = 1200
  win.fire('resize', ev({}))
  eq(attr(q, 'data-lfold'), '0', 'B-03 window resize 860→1200 → 左栏展开')
  eq(cssvar(q, '--uiv-lw'), '200px', 'B-03 window resize 860→1200 → --uiv-lw=200px')
  eq(attr(q, 'data-rstrip'), '0', 'B-03 window resize 860→1200 → data-rstrip=0（窄竖条不残留）')
  close(p)
  close(q)
})()

// ── 3) 手动收起：同档位内保留；跨档位来回 → 回默认 ─────────────────
;(function () {
  var p = panelOf(1200)
  var layerBox = p.root.querySelector('.uiv-layers')
  var foldBtn = layerBox.querySelector('.uiv-fold')
  ok(!!foldBtn, 'B-03 宽栏图层栏头有「收起」按钮')
  foldBtn.fire('click', ev({}))
  eq(attr(p, 'data-lfold'), '1', 'B-03 手动收起左栏 → data-lfold=1')
  eq(cssvar(p, '--uiv-lw'), '14px', 'B-03 手动收起左栏 → --uiv-lw=14px')

  // 同档位（1200→1120）：手动选择不得被抹掉
  p.el.clientWidth = 1120
  win.fire('resize', ev({}))
  eq(attr(p, 'data-lfold'), '1', 'B-03 同档位 resize → 保持手动收起')
  eq(cssvar(p, '--uiv-lw'), '14px', 'B-03 同档位 resize → --uiv-lw 仍 14px')

  // 跨断点下去再回来：清空手动状态 → 回默认
  p.el.clientWidth = 860
  win.fire('resize', ev({}))
  eq(attr(p, 'data-lfold'), '1', 'B-03 降到 860 → 窄栏默认收起')
  p.el.clientWidth = 1200
  win.fire('resize', ev({}))
  eq(attr(p, 'data-lfold'), '0', 'B-03 回到 1200 → 回默认展开（不记忆）')
  eq(cssvar(p, '--uiv-lw'), '200px', 'B-03 回到 1200 → --uiv-lw=200px')
  close(p)
})()

// ── 4) 选中元素（B-04）：pick 必须重绘舞台，且只重绘一次（不递归）──
;(function () {
  var p = panelOf(1200)
  var base = stub.renderCalls
  var rows = p.root.querySelector('.uiv-layers').querySelectorAll('.uiv-lrow')
  ok(rows.length >= 2, 'B-04 图层树有可选行（实际 ' + rows.length + ' 行）')
  rows[1].fire('click', ev({}))
  eq(stub.renderCalls - base, 1, 'B-04 选中后补一次 renderStage（renderScreen 增加 1 次，不是无限重绘）')
  eq(attr(p, 'data-rstrip'), '0', 'B-04 宽栏选中后仍无右侧窄竖条')
  close(p)
})()

// ── 6) 竖条可访问（B-06'）：role/tabindex/title + Enter/Space ───────
;(function () {
  var p = panelOf(860)
  var l = p.root.querySelector('.uiv-strip.l')
  var r = p.root.querySelector('.uiv-strip.r')
  eq(l.getAttribute('role'), 'button', 'B-06 左竖条 role=button')
  eq(l.getAttribute('tabindex'), '0', 'B-06 左竖条 tabindex=0')
  ok(String(l.getAttribute('title') || '').indexOf('点击展开') >= 0, 'B-06 左竖条 title 说明「点击展开」')
  eq(r.getAttribute('role'), 'button', 'B-06 右竖条 role=button')
  eq(r.getAttribute('tabindex'), '0', 'B-06 右竖条 tabindex=0')
  ok(String(r.getAttribute('title') || '').indexOf('点击展开') >= 0, 'B-06 右竖条 title 说明「点击展开」')

  l.fire('keydown', ev({ key: 'Enter' }))
  eq(attr(p, 'data-lfold'), '0', 'B-06 左竖条按 Enter → 展开（data-lfold=0）')
  r.fire('keydown', ev({ key: ' ' }))
  eq(attr(p, 'data-rstrip'), '0', 'B-06 右竖条按 Space → 展开属性栏（data-rstrip=0，竖条让位）')
  close(p)
})()

// ── 7) B-03 ①③：宽度变了但只有渲染路径在跑（resize 事件被合并）──────
//   窄栏手动展开 → 面板拖到宽栏（不派发 resize）→ 点图层行触发重绘
//   要求：这一下重绘必须顺手把 lFold/rFold/--uiv-lw/--uiv-rw/data-rstrip 全部重算
;(function () {
  var p = panelOf(860)
  p.root.querySelector('.uiv-strip.l').fire('click', ev({}))   // 手动展开左栏（窄栏）
  eq(attr(p, 'data-lfold'), '0', 'B-03 窄栏手动展开左栏成功（前置）')
  p.el.clientWidth = 1200                                       // 面板拖宽：只改宽度，不派发事件
  var rows = p.root.querySelector('.uiv-layers').querySelectorAll('.uiv-lrow')
  ok(rows.length >= 2, 'B-03 窄栏展开后图层树可点（实际 ' + rows.length + ' 行）')
  rows[1].fire('click', ev({}))
  eq(attr(p, 'data-lfold'), '0', 'B-03 宽度静默变化后重绘 → 左栏按宽栏默认展开')
  eq(cssvar(p, '--uiv-lw'), '200px', 'B-03 宽度静默变化后重绘 → --uiv-lw 重算为 200px')
  eq(attr(p, 'data-rstrip'), '0', 'B-03 宽度静默变化后重绘 → data-rstrip 重算为 0')
  eq(cssvar(p, '--uiv-rw'), '280px', 'B-03 宽度静默变化后重绘 → --uiv-rw 重算为 280px')
  close(p)
})()

// ── 8) B-04 ②：拖动松手后属性面板里的锚点数字要刷新 ─────────────────
;(function () {
  var p = panelOf(1200)
  var rows = p.root.querySelector('.uiv-layers').querySelectorAll('.uiv-lrow')
  rows[1].fire('click', ev({}))                                  // 选中 home.t1（带 pin）
  var stage = p.root.querySelector('.uiv-stage')
  var card = stage.querySelector('.uiv-card')
  ok(!!card, 'B-04 拖动用例：舞台里有卡片')
  var fake = new El('div')
  fake.setAttribute('data-ui-path', 'home.t1')
  fake.setAttribute('data-ui-free', 'pin')
  fake.style.left = '10px'
  fake.style.top = '10px'
  card.appendChild(fake)

  var compose = p.root.querySelector('.uiv-compose')
  var tabs = compose.querySelectorAll('button')
  var propsTab = null
  for (var i = 0; i < tabs.length; i++) {
    if (tabs[i].textContent === '属性') { propsTab = tabs[i]; break }
  }
  ok(!!propsTab, 'B-04 拖动用例：属性栏有「属性」页签')
  propsTab.fire('click', ev({}))
  var before = pinInput(compose, 'left')
  ok(!!before, 'B-04 拖动前属性面板有 left 输入')
  eq(before && before.value, '10', 'B-04 拖动前 left=10')

  // 模拟：在元素上按下（stage 的 mousedown 监听）→ 拖 +7px → 松手
  stage.fire('mousedown', ev({ button: 0, target: fake, clientX: 100, clientY: 100 }))
  win.fire('mousemove', ev({ clientX: 107, clientY: 100 }))
  win.fire('mouseup', ev({}))
  eq(stub.pin.left, 17, 'B-04 拖动松手写回 pin.left=17')
  var after = pinInput(compose, 'left')
  eq(after && after.value, '17', 'B-04 松手后属性面板锚点数字刷新为 17')
  close(p)
})()

// ── 9) 既有功能冒烟：这次改动不许破坏的入口（保存按钮/Ctrl+S/图层高亮/属性字段）──
;(function () {
  var p = panelOf(1200)
  var hd = p.root.querySelector('.uiv-hd')
  var btns = hd.querySelectorAll('button')
  var saveBtn = null
  for (var i = 0; i < btns.length; i++) {
    if (btns[i].textContent === '保存') { saveBtn = btns[i]; break }
  }
  ok(!!saveBtn, '冒烟 顶部「保存」按钮还在')
  var saves0 = stub.saves
  saveBtn.fire('click', ev({}))
  ok(stub.saves > saves0, '冒烟 点「保存」仍走 onSave')

  saves0 = stub.saves
  win.fire('keydown', ev({ ctrlKey: true, key: 's' }))
  ok(stub.saves > saves0, '冒烟 Ctrl+S 仍触发保存（监听清理不能把它摘早）')

  var layerBox = p.root.querySelector('.uiv-layers')
  var rows = layerBox.querySelectorAll('.uiv-lrow')
  rows[1].fire('click', ev({}))
  ok(layerBox.querySelectorAll('[aria-selected="true"]').length >= 1, '冒烟 图层树点选后选中行仍高亮')

  var compose = p.root.querySelector('.uiv-compose')
  var tabs = compose.querySelectorAll('button')
  var propsTab = null
  for (var j = 0; j < tabs.length; j++) {
    if (tabs[j].textContent === '属性') { propsTab = tabs[j]; break }
  }
  ok(!!propsTab, '冒烟 属性面板页签还在')
  propsTab.fire('click', ev({}))
  var labels = compose.querySelectorAll('label')
  var hasText = false, hasLeft = false
  for (var k = 0; k < labels.length; k++) {
    var first = labels[k].children[0]
    if (first && first.textContent === '文字') hasText = true
    if (first && first.textContent === 'left') hasLeft = true
  }
  ok(hasText, '冒烟 属性面板仍有「文字」字段')
  ok(hasLeft, '冒烟 属性面板仍有 pin 锚点字段')
  close(p)
})()

// ── 5) B-05：destroy 之后 window 监听必须清零（放最后，看配对）──────
;(function () {
  var base = winListeners.length
  var p = panelOf(860)
  var added = winListeners.length - base
  ok(added >= 5, 'B-05 mount 注册 window 监听（实际 ' + added + ' 个）')
  var types = winListeners.slice(base).map(function (x) { return x.type })
  ;['resize', 'keydown', 'mousemove', 'mouseup'].forEach(function (t) {
    ok(types.indexOf(t) >= 0, 'B-05 mount 监听包含 ' + t)
  })
  close(p)
  eq(winListeners.length, base, 'B-05 destroy 后 window 监听清零（残留 ' + (winListeners.length - base) + ' 个）')
})()

console.log('\n  折叠/手柄/监听/竖条：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
