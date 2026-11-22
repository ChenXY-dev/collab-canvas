// UI 话布 · 撤销栈专项回归（P0-3 / P1-2）
//
// 为什么要有这一份：删除元素一次点击就永久写盘、Ctrl+Z 完全没反应（B 报告 P0）；
//   字段编辑、拖动、增删、注释追加/打勾每一条改动以前都**没有退路**。
//   这里用最小 DOM 桩 + **真实** lib/ui/ui-canvas.js 挂载真实 lib/ui/ui-view.js，
//   逐条断言：改动能撤销、重做、按钮 disabled 正确、选中路径能恢复、50 步上限。
//
// 跑法：node tools/test-ui-undo.cjs
var fs = require('fs')
var path = require('path')
var WS = path.join(__dirname, '..')

var pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }
function show(v) {
  if (v && v.tagName) {
    var k = v.getAttribute && v.getAttribute('data-key')
    return '<' + v.tagName + (k ? ' data-key=' + k : '') + '>'
  }
  try { return JSON.stringify(v) } catch (_) { return String(v) }
}
function eq(a, b, m) { ok(a === b, m + '（实际 ' + show(a) + '）') }

// ── 最小 DOM 桩（与 test-ui-fold 同构，另加 data-key/焦点/滚动记录）────
var winListeners = []
var dispatched = []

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
  this.scrollWidth = 0
  this.scrollHeight = 0
  this.scrollLeft = 0
  this.scrollTop = 0
  this.checked = false
  this.disabled = false
  this.value = ''
  this.selected = false
  this._focused = false
  this._scrolled = false
  this._dropped = false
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

// innerHTML：清空子树 + 模拟浏览器把滚动位置夹回 0（重绘丢 scrollTop 的红测试靠它）
// 同时把渲染器 HTML 里的 data-ui-path 抽成假节点 —— markPickClass 才有的可断言。
Object.defineProperty(El.prototype, 'innerHTML', {
  get: function () { return this._html },
  set: function (v) {
    this._html = String(v == null ? '' : v)
    this.children = []
    this.scrollTop = 0
    this.scrollLeft = 0
    var re = /data-ui-path="([^"]+)"/g
    var m
    while ((m = re.exec(this._html))) {
      var c = new El('div')
      c.setAttribute('data-ui-path', m[1])
      c.parentNode = this
      this.children.push(c)
    }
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
  return String(this.getAttribute('class') || '').split(/\s+/).filter(function (x) { return !!x })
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
El.prototype.fire = function (t, ev2) {
  var arr = (this._listeners[t] || []).slice()
  ev2 = ev2 || {}
  if (!ev2.target) ev2.target = this
  for (var i = 0; i < arr.length; i++) arr[i].call(this, ev2)
  return ev2
}
El.prototype.focus = function () {
  docEl.activeElement = this
  this._focused = true
  var n = this
  while (n) {
    n.fire('focusin', { target: this })
    n = n.parentNode
  }
}
El.prototype.setSelectionRange = function () {}
El.prototype.scrollIntoView = function () { this._scrolled = true }
El.prototype.dispatchEvent = function (e) {
  dispatched.push({ el: this, type: e && e.type, detail: e && e.detail })
  return true
}
El.prototype.getBoundingClientRect = function () {
  return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }
}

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
  }
}

var win = {
  document: docEl,
  addEventListener: function (t, fn) { winListeners.push({ type: t, fn: fn }) },
  removeEventListener: function (t, fn) {
    for (var i = 0; i < winListeners.length; i++) {
      if (winListeners[i].type === t && winListeners[i].fn === fn) {
        winListeners.splice(i, 1)
        return
      }
    }
  },
  fire: function (t, ev2) {
    var copy = winListeners.filter(function (x) { return x.type === t })
    for (var i = 0; i < copy.length; i++) copy[i].fn(ev2 || {})
  }
}

global.window = win
global.document = docEl
global.navigator = { clipboard: { writeText: function () {} } }
global.CustomEvent = function (type, init) {
  this.type = type
  this.detail = init && init.detail
}

function ev(extra) {
  var e = {
    defaultPrevented: false,
    preventDefault: function () { this.defaultPrevented = true },
    stopPropagation: function () {}
  }
  if (extra) for (var k in extra) e[k] = extra[k]
  return e
}

// ── 加载真实渲染器 + 真实视图（视图只调用 window.__ccvUi 的纯函数）──────
var canvasMod = { exports: {} }
new Function('module', 'exports', 'window',
  fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-canvas.js'), 'utf8'))(canvasMod, canvasMod.exports, win)
var U = win.__ccvUi

// 图层行默认只显示类型 + 中文标签，看不见路径；测试里给 label 前缀补上路径，
// 这样「按路径点某一行」是可读的（等价于 test-ui-fold 里 label=path 的桩）。
var realLayerTree = U.layerTree
U.layerTree = function (spec) {
  return realLayerTree(spec).map(function (r) {
    r.label = r.path + ' · ' + r.label
    return r
  })
}

var viewMod = { exports: {} }
new Function('module', 'exports', fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-view.js'), 'utf8'))(viewMod, viewMod.exports)
var V = viewMod.exports

// ── 文档样本 ─────────────────────────────────────────────────────────
function baseSpec() {
  return {
    screen: 'settings', platform: 'web', size: [400, 900],
    root: {
      type: 'col', id: 'root', children: [
        { type: 'text', id: 'h', text: '设置', size: 22 },
        { type: 'row', id: 'r1', children: [
          { type: 'text', id: 't', text: '自动保存' },
          { type: 'switch', id: 'sw', on: true }
        ] },
        { type: 'button', id: 'b1', text: '保存设置', variant: 'primary' },
        { type: 'list', id: 'ls', items: 3, gap: 8, template: { type: 'text', text: '列表项' } }
      ]
    }
  }
}
function pinSpec() {
  var s = baseSpec()
  s.root.children[0].pin = { left: 10, top: 10, w: 100, h: 30 }
  return s
}
function mdOf(spec) {
  return ['# 示例', '', '```ui', JSON.stringify(spec, null, 2), '```', ''].join('\n')
}

function panel(width, md) {
  var host = new El('div')
  host.clientWidth = width
  host.clientHeight = 800
  docEl.body.appendChild(host)
  var docs = [{ id: 'a.md', path: 'a.md', title: 'A 示例', md: md, rev: '1-x' }]
  var saves = { n: 0, md: '' }
  var view = V.mount(host, {
    docs: docs,
    onSave: function (p, nextMd, done) { saves.n++; saves.md = nextMd; if (done) done(null) }
  })
  return { host: host, view: view, root: host.children[0], docs: docs, saves: saves }
}
function close(p) {
  try { p.view.destroy() } catch (e) { ok(false, 'destroy 抛异常：' + (e && e.message)) }
}
function root(p) { return p.root }
function layerBox(p) { return p.root.querySelector('.uiv-layers') }
function compose(p) { return p.root.querySelector('.uiv-compose') }
function stage(p) { return p.root.querySelector('.uiv-stage') }
function hd(p) { return p.root.querySelector('.uiv-hd') }
function buttonIn(box, label) {
  if (!box) return null
  var bs = box.querySelectorAll('button')
  for (var i = 0; i < bs.length; i++) {
    if (String(bs[i].textContent).trim() === label && !bs[i].disabled) return bs[i]
  }
  return null
}
function anyButtonIn(box, label) {
  if (!box) return null
  var bs = box.querySelectorAll('button')
  for (var i = 0; i < bs.length; i++) {
    if (String(bs[i].textContent).trim() === label) return bs[i]
  }
  return null
}
function press(p, label) {
  var b = anyButtonIn(hd(p), label)
  if (b && !b.disabled) { b.fire('click', ev({})); return true }
  return false
}
function openLayers(p) {
  if (layerBox(p).getAttribute('data-on') !== '1') {
    var b = buttonIn(hd(p), '图层')
    if (b) b.fire('click', ev({}))
  }
}
function pickPath(p, target) {
  openLayers(p)
  var rows = layerBox(p).querySelectorAll('.uiv-lrow')
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].textContent).indexOf(target + ' · ') >= 0) {
      rows[i].fire('click', ev({}))
      return true
    }
  }
  return false
}
function openPropsTab(p) {
  var c = compose(p)
  var bs = c.querySelectorAll('button')
  for (var i = 0; i < bs.length; i++) {
    if (String(bs[i].textContent).trim() === '属性') { bs[i].fire('click', ev({})); return true }
  }
  return false
}
function field(p, key) {
  return compose(p).querySelector('[data-key="' + key + '"]')
}
function currentSpec(p) {
  var blocks = U.scanUiBlocks(p.docs[0].md)
  for (var i = 0; i < blocks.length; i++) {
    if (blocks[i].error) continue
    var ps = U.parseSpec(blocks[i].json)
    if (ps.ok) return ps.spec
  }
  return null
}
function node(p, target) {
  var spec = currentSpec(p)
  if (!spec) return null
  try { return U.findNode(spec, target) } catch (e) { return null }
}
function textOf(p) {
  var n = node(p, 'settings.h')
  return n ? n.text : null
}

console.log('\n══ UI 话布 · 撤销栈专项回归（P0-3/P1-2）══')

// ── 1) 字段编辑：撤销 / 重做 / Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z ─────────
;(function () {
  var p = panel(1200, mdOf(baseSpec()))
  ok(pickPath(p, 'settings.h'), '字段：能选中 settings.h')
  openPropsTab(p)
  var inp = field(p, 'text')
  ok(!!inp, '字段：文字输入框带 data-key=text')
  var ub = anyButtonIn(hd(p), '撤销')
  var rb = anyButtonIn(hd(p), '重做')
  ok(!!ub && !!rb, '表头有「撤销 / 重做」两个按钮')
  eq(ub && ub.disabled, true, '还没有改动 → 撤销按钮 disabled')
  eq(rb && rb.disabled, true, '还没有重做步骤 → 重做按钮 disabled')
  if (!inp || !ub || !rb) { close(p); return }

  inp.value = '设置页'
  inp.fire('change', ev({}))
  eq(textOf(p), '设置页', '改文字 → 文档已更新')
  eq(ub && ub.disabled, false, '有可撤销步骤 → 撤销按钮可用')
  eq(rb && rb.disabled, true, '有新改动 → 重做栈被清空')

  ub.fire('click', ev({}))
  eq(textOf(p), '设置', '点「撤销」→ 文字回到上一版')
  var sel = layerBox(p).querySelector('[aria-selected="true"]')
  ok(!!sel && String(sel.textContent).indexOf('settings.h') >= 0,
    '撤销后选中路径恢复为 settings.h（实际 ' + (sel ? sel.textContent : '无') + '）')
  eq(ub && ub.disabled, true, '撤销到栈底 → 撤销按钮 disabled')
  eq(rb && rb.disabled, false, '有重做步骤 → 重做按钮可用')

  rb.fire('click', ev({}))
  eq(textOf(p), '设置页', '点「重做」→ 修改回来')

  win.fire('keydown', ev({ ctrlKey: true, key: 'z' }))
  eq(textOf(p), '设置', 'Ctrl+Z → 撤销')
  win.fire('keydown', ev({ ctrlKey: true, key: 'y' }))
  eq(textOf(p), '设置页', 'Ctrl+Y → 重做')
  win.fire('keydown', ev({ ctrlKey: true, key: 'z' }))
  eq(textOf(p), '设置', 'Ctrl+Z 再撤销')
  win.fire('keydown', ev({ ctrlKey: true, key: 'Z', shiftKey: true }))
  eq(textOf(p), '设置页', 'Ctrl+Shift+Z → 重做')

  var saves0 = p.saves.n
  win.fire('keydown', ev({ ctrlKey: true, key: 'z' }))
  ok(p.saves.n > saves0, '撤销也会写回磁盘（onSave 被再次调用）')
  close(p)
})()

// ── 2) 拖动 / 拉伸（pin 变化）也能撤销 ──────────────────────────────
;(function () {
  var p = panel(1200, mdOf(pinSpec()))
  ok(pickPath(p, 'settings.h'), '拖动：能选中带 pin 的 settings.h')
  var card = stage(p).querySelector('.uiv-card')
  ok(!!card, '拖动：舞台里有卡片')
  if (!card) { close(p); return }
  var fake = new El('div')
  fake.setAttribute('data-ui-path', 'settings.h')
  fake.setAttribute('data-ui-free', 'pin')
  fake.style.left = '10px'
  fake.style.top = '10px'
  card.appendChild(fake)

  stage(p).fire('mousedown', ev({ button: 0, target: fake, clientX: 100, clientY: 100 }))
  win.fire('mousemove', ev({ clientX: 107, clientY: 100 }))
  win.fire('mouseup', ev({}))
  var n = node(p, 'settings.h')
  eq(n && n.pin && n.pin.left, 17, '拖动 7px → pin.left 10→17 且已写回')
  press(p, '撤销')
  n = node(p, 'settings.h')
  eq(n && n.pin && n.pin.left, 10, '撤销拖动 → pin.left 回到 10')
  press(p, '重做')
  n = node(p, 'settings.h')
  eq(n && n.pin && n.pin.left, 17, '重做拖动 → pin.left 又是 17')
  close(p)
})()

// ── 3) 增删节点：组件库加控件 / 删除元素（含 5 秒 toast）──────────────
;(function () {
  var p = panel(1200, mdOf(baseSpec()))
  ok(pickPath(p, 'settings.h'), '增删：能选中 settings.h')
  var c = compose(p)
  var bs = c.querySelectorAll('button')
  var libTab = null
  for (var i = 0; i < bs.length; i++) if (String(bs[i].textContent).trim() === '组件') libTab = bs[i]
  ok(!!libTab, '增删：属性栏有「组件」页签')
  if (libTab) libTab.fire('click', ev({}))
  var addText = null
  bs = compose(p).querySelectorAll('button')
  for (var j = 0; j < bs.length; j++) if (String(bs[j].textContent).trim() === 'text') addText = bs[j]
  ok(!!addText, '增删：组件库有 text 按钮')
  if (addText) {
    var before = currentSpec(p).root.children.length
    addText.fire('click', ev({}))
    eq(currentSpec(p).root.children.length, before + 1, '加控件 → 根容器多一个节点')
    press(p, '撤销')
    eq(currentSpec(p).root.children.length, before, '撤销加控件 → 节点数回到原值')
  }

  // 删除：立即入栈 + 5 秒 toast；两个入口共用 undo()
  ok(pickPath(p, 'settings.h'), '删除：重新选中 settings.h')
  openPropsTab(p)
  var del = anyButtonIn(compose(p), '删除这个元素')
  ok(!!del, '删除：属性栏有删除按钮')
  if (del) del.fire('click', ev({}))
  eq(node(p, 'settings.h'), null, '删除 → 文档里的 settings.h 已移除')
  var toast = stage(p).querySelector('.uiv-toast')
  ok(!!toast, '删除后出现「已删除 · 撤销」提示（5 秒内可点）')
  ok(!!toast && String(toast.textContent).indexOf('已删除') >= 0 &&
    String(toast.textContent).indexOf('撤销') >= 0,
    '提示文案含「已删除」与「撤销」（实际 ' + (toast ? String(toast.textContent) : '无') + '）')
  var undoInToast = toast ? anyButtonIn(toast, '撤销') : null
  ok(!!undoInToast, 'toast 里的「撤销」可点')
  var saves0 = p.saves.n
  if (undoInToast) undoInToast.fire('click', ev({}))
  ok(!!node(p, 'settings.h'), '点 toast「撤销」→ 元素回来')
  eq(stage(p).querySelector('.uiv-toast'), null, '撤销后 toast 消失')
  ok(p.saves.n > saves0, '撤销删除也写回磁盘')

  // 第二个入口：删除后直接 Ctrl+Z
  ok(pickPath(p, 'settings.h'), '删除①：再选中 settings.h')
  openPropsTab(p)
  del = anyButtonIn(compose(p), '删除这个元素')
  if (del) del.fire('click', ev({}))
  eq(node(p, 'settings.h'), null, '再次删除成功（前置）')
  win.fire('keydown', ev({ ctrlKey: true, key: 'z' }))
  ok(!!node(p, 'settings.h'), 'Ctrl+Z 与 toast 复用同一撤销入口 → 元素回来')
  close(p)
})()

// ── 4) 注释追加与打勾都能撤销 ───────────────────────────────────────
;(function () {
  var p = panel(1200, mdOf(baseSpec()))
  ok(pickPath(p, 'settings.h'), '注释：能选中 settings.h')
  var noteInput = compose(p).querySelector('input')
  ok(!!noteInput, '注释：默认页签有输入框')
  if (!noteInput) { close(p); return }
  noteInput.value = '标题太大'
  noteInput.fire('keydown', ev({ key: 'Enter' }))
  var anns = U.parseAnnotations(p.docs[0].md)
  eq(anns.length, 1, '写注释 → 文档出现 1 条待改')
  eq(anns[0] && anns[0].path, 'settings.h', '注释路径 = settings.h')

  press(p, '撤销')
  eq(U.parseAnnotations(p.docs[0].md).length, 0, '撤销注释 → 待改清空')
  press(p, '重做')
  eq(U.parseAnnotations(p.docs[0].md).length, 1, '重做注释 → 待改回来')

  var cb = p.root.querySelector('.uiv-todo').querySelector('input')
  ok(!!cb && cb.tagName === 'INPUT', '待改条目前有可勾的复选框')
  if (cb) {
    cb.checked = true
    cb.fire('change', ev({}))
    eq(U.parseAnnotations(p.docs[0].md)[0].done, true, '打勾 → 文档里的注释变成 [x]')
    press(p, '撤销')
    eq(U.parseAnnotations(p.docs[0].md)[0].done, false, '撤销打勾 → 回到 [ ]')
  }
  close(p)
})()

// ── 5) 整块 JSON 替换（list.template）也能撤销 ──────────────────────
;(function () {
  var p = panel(1200, mdOf(baseSpec()))
  ok(pickPath(p, 'settings.ls'), 'JSON：能选中 settings.ls')
  openPropsTab(p)
  var ta = field(p, 'template')
  ok(!!ta && ta.tagName === 'TEXTAREA', 'JSON：模板 JSON 文本域带 data-key=template')
  if (!ta) { close(p); return }
  ta.value = '{"type":"text","text":"新模板"}'
  ta.fire('change', ev({}))
  var n = node(p, 'settings.ls')
  eq(n && n.template && n.template.text, '新模板', '整块 JSON 替换 → 模板已更新')
  press(p, '撤销')
  n = node(p, 'settings.ls')
  eq(n && n.template && n.template.text, '列表项', '撤销整块 JSON 替换 → 模板回到原值')
  close(p)
})()

// ── 6) 上限 50 步：第 51 步往前撤不回去（更早的改动仍留在文档里）────
;(function () {
  var p = panel(1200, mdOf(baseSpec()))
  ok(pickPath(p, 'settings.h'), '上限：能选中 settings.h')
  openPropsTab(p)
  var i
  for (i = 1; i <= 60; i++) {
    var inp = field(p, 'text')
    if (!inp) break
    inp.value = 'v' + i
    inp.fire('change', ev({}))
  }
  eq(textOf(p), 'v60', '连续改 60 次（前置）')
  var ub = anyButtonIn(hd(p), '撤销')
  var clicked = 0
  for (i = 0; i < 60; i++) {
    if (!ub || ub.disabled) break
    ub.fire('click', ev({}))
    clicked++
  }
  eq(clicked, 50, '撤销栈上限 50 步（实际可撤 ' + clicked + ' 步）')
  eq(textOf(p), 'v10', '撤到底 → 停在 60-50=v10（更早的 10 步不在栈里）')
  eq(ub && ub.disabled, true, '撤到底后撤销按钮 disabled')
  press(p, '重做')
  eq(textOf(p), 'v11', '重做一步 → v11')
  close(p)
})()

console.log('\n  撤销栈：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
