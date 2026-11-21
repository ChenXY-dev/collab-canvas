// UI 话布 · 视图回归 2：属性面板字段（B-11）+ 结构化写回错误可见（B-14）
//
// 为什么用最小 DOM 桩：ui-view.js 是纯 DOM 视图，mount() 需要 document/element/window；
//   用桩把「选中某控件 → 属性面板出现哪些字段」「改一个值 → setProp/replaceBlockJsonEx
//   收到什么」「写回失败 → 界面上有没有可见错误」变成可断言的事实；不引第三方依赖。
//
// 桩的分工：
//   · 本文件的 stubUI() 只负责「渲染器接口」，白名单**故意**模拟真实 EDITABLE 的缺口
//     （nodeProps 不回 label/src/ratio/alt/items/template/inset）→ 逼着视图从节点真值兜底读 ✓
//   · 真实 ui-canvas.js 的白名单不在这里断言（那是渲染侧的事，见 tools/test-ui-contract.cjs）；
//     本文件锁的是视图侧的字段展示与写回管道。
//
// 跑法：node tools/test-ui-props2.cjs
var fs = require('fs')
var path = require('path')
var WS = path.join(__dirname, '..')

var pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) { ok(a === b, m + '（实际 ' + JSON.stringify(a) + '）') }

// ── 极简 DOM 桩（与 test-ui-fold.cjs 同一套做法）────────────────────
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

var winListeners = []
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

// ── 文档里的测试节点（六种控件各一个，字段与契约 §3 一致）──────────
var HOME = {
  screen: 'home',
  platform: 'web',
  size: [400, 900],
  root: {
    type: 'col', gap: 8,
    children: [
      { type: 'switch', id: 'sw', label: '通知', on: true },
      { type: 'image', id: 'img', src: 'cover.png', ratio: 1.6, alt: '封面' },
      { type: 'list', id: 'ls', items: 3, template: { type: 'text', text: '{{name}}' } },
      { type: 'badge', id: 'bd', text: 'NEW', size: 10 },
      { type: 'avatar', id: 'av', src: 'me.png', size: 20 },
      { type: 'divider', id: 'dv', inset: 4 }
    ]
  }
}

// 真实 EDITABLE 当前的缺口（B-11 依赖的字段大多还没进白名单）
//   这里**故意**让 nodeProps 只回这些 → 面板若只信 nodeProps，输入框会是空的 ✗
var SIM_EDITABLE = {
  text: 1, size: 1, weight: 1, role: 1, color: 1, align: 1, variant: 1,
  full: 1, disabled: 1, hidden: 1, radius: 1, pad: 1, gap: 1, bg: 1,
  justify: 1, on: 1, secure: 1, pin: 1
}

var stub = {
  spec: JSON.parse(JSON.stringify(HOME)),
  json: JSON.stringify(HOME, null, 2),
  setCalls: [],
  blockCalls: [],
  oldEntryCalls: 0,
  failCount: 0,
  failError: '块序号越界：3',
  failSetKey: '',
  failSetError: '',
  saves: 0,
  savedMd: ''
}

function findStubNode(spec, uiPath) {
  var segs = String(uiPath || '').split('.').filter(Boolean)
  if (!segs.length || segs[0] !== 'home') return null
  var node = spec.root
  for (var i = 1; i < segs.length; i++) {
    var kids = node.children || []
    var hit = null
    for (var k = 0; k < kids.length; k++) {
      if (kids[k].id === segs[i]) { hit = kids[k]; break }
    }
    if (!hit) return null
    node = hit
  }
  return node
}

var LAYER_ROWS = [
  { path: 'home', depth: 0, type: 'col', label: '整屏' },
  { path: 'home.sw', depth: 1, type: 'switch', label: 'home.sw' },
  { path: 'home.img', depth: 1, type: 'image', label: 'home.img' },
  { path: 'home.ls', depth: 1, type: 'list', label: 'home.ls' },
  { path: 'home.bd', depth: 1, type: 'badge', label: 'home.bd' },
  { path: 'home.av', depth: 1, type: 'avatar', label: 'home.av' },
  { path: 'home.dv', depth: 1, type: 'divider', label: 'home.dv' }
]

function stubUI() {
  return {
    TOKEN: { fg: '#111', border: '#ddd', bg: '#fff', accent: '#3b82f6', danger: '#e5484d' },
    LIB: { text: 1 },
    scanUiBlocks: function () {
      return [{
        index: 0, startLine: 0, endLine: 4,
        json: stub.json, screen: 'home', error: ''
      }]
    },
    parseSpec: function (text) {
      try { return { ok: true, spec: JSON.parse(text) } } catch (e) { return { ok: false, error: 'JSON 解析失败' } }
    },
    renderScreen: function () { return { ok: true, html: '<div data-ui-frame="home"></div>' } },
    layerTree: function () { return LAYER_ROWS.slice() },
    parseScreenList: function () { return [] },
    parseAnnotations: function () { return [] },
    findNode: function (spec, p) { return findStubNode(spec, p) },
    nodeProps: function (jsonText, p) {
      var spec
      try { spec = JSON.parse(jsonText) } catch (e) { return { ok: false, error: '坏 JSON' } }
      var n = findStubNode(spec, p)
      if (!n) return { ok: false, error: '找不到元素：' + p }
      var out = {}
      Object.keys(SIM_EDITABLE).forEach(function (k) { if (n[k] !== undefined) out[k] = n[k] })
      return { ok: true, type: n.type, node: out }
    },
    setProp: function (jsonText, p, key, val) {
      stub.setCalls.push({ path: p, key: key, val: val })
      if (stub.failSetKey && stub.failSetKey === key) {
        var err = stub.failSetError || ('这个属性不支持在这里改：' + key)
        stub.failSetKey = ''
        return { ok: false, error: err }
      }
      var spec
      try { spec = JSON.parse(jsonText) } catch (e) { return { ok: false, error: '坏 JSON' } }
      var n = findStubNode(spec, p)
      if (!n) return { ok: false, error: '找不到元素：' + p }
      if (val === '' || val === null || val === undefined || val === '__unset__') delete n[key]
      else n[key] = val
      return { ok: true, json: JSON.stringify(spec, null, 2) }
    },
    replaceBlockJsonEx: function (md, bi, json) {
      stub.blockCalls.push({ md: md, bi: bi, json: json })
      if (stub.failCount > 0) {
        stub.failCount--
        return { ok: false, error: stub.failError, md: md }
      }
      // 模拟"只换块体"：成功时块 JSON 成为新状态（视图用 setMd 把它当整篇 md）
      stub.json = json
      return { ok: true, md: json, index: bi, startLine: 0, endLine: 4 }
    },
    replaceBlockJson: function (md) { stub.oldEntryCalls++; return md },
    appendAnnotation: function (md) { return md },
    addNode: function () { return { ok: true, json: JSON.stringify(stub.spec, null, 2) } },
    removeNode: function (jsonText, p) {
      var spec
      try { spec = JSON.parse(jsonText) } catch (e) { return { ok: false, error: '坏 JSON' } }
      var n = findStubNode(spec, p)
      if (!n) return { ok: false, error: '找不到元素：' + p }
      var parent = findStubNode(spec, String(p).split('.').slice(0, -1).join('.'))
      if (!parent || !parent.children) return { ok: false, error: '父容器没有子元素' }
      var at = parent.children.indexOf(n)
      if (at >= 0) parent.children.splice(at, 1)
      return { ok: true, json: JSON.stringify(spec, null, 2) }
    },
    exportDocHtml: function () { return '' }
  }
}
win.__ccvUi = stubUI()

// 用 new Function 加载（package.json 是 type:module；与 test-ui-fold 同法）
var src = fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-view.js'), 'utf8')
var mod = { exports: {} }
new Function('module', 'exports', src)(mod, mod.exports)
var V = mod.exports

function makeOpts() {
  return {
    docs: [{ path: 'demo.md', title: '演示', md: '# 演示\n\n```ui\n' + stub.json + '\n```' }],
    onSave: function (p, md, done) { stub.saves++; stub.savedMd = md; if (done) done(null) }
  }
}

function makePanel() {
  var el = new El('div')
  el.clientWidth = 1200          // 宽栏：三栏布局、图层常开、属性栏常开（便于断言）
  el.clientHeight = 800
  docEl.body.appendChild(el)
  return { el: el, view: V.mount(el, makeOpts()), root: el.children[0] }
}
function close(p) {
  try { p.view.destroy() } catch (e) { ok(false, 'destroy 抛异常：' + (e && e.message)) }
}

// 点图层树里路径为 path 的那一行（stub 的 label 就是完整路径）
function pickLayer(p, target) {
  var rows = p.root.querySelector('.uiv-layers').querySelectorAll('.uiv-lrow')
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].textContent.indexOf(target) >= 0) {
      rows[i].fire('click', ev({}))
      return true
    }
  }
  return false
}
// 切到「属性」页签
function openProps(p) {
  var compose = p.root.querySelector('.uiv-compose')
  var btns = compose.querySelectorAll('button')
  for (var i = 0; i < btns.length; i++) {
    if (btns[i].textContent === '属性') { btns[i].fire('click', ev({})); return true }
  }
  return false
}
function composeOf(p) { return p.root.querySelector('.uiv-compose') }
// 属性面板里所有字段的 label 文案（label 的第一个子元素是字段名）
function fieldLabels(compose) {
  var out = []
  var labels = compose.querySelectorAll('label')
  for (var i = 0; i < labels.length; i++) {
    if (labels[i].children.length) out.push(labels[i].children[0].textContent)
  }
  return out
}
// 按字段名找输入控件（input / textarea / select）
function controlOf(compose, labelText) {
  var labels = compose.querySelectorAll('label')
  for (var i = 0; i < labels.length; i++) {
    if (!labels[i].children.length) continue
    if (labels[i].children[0].textContent !== labelText) continue
    for (var j = 1; j < labels[i].children.length; j++) {
      var tag = labels[i].children[j].tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return labels[i].children[j]
    }
  }
  return null
}
function selectType(p, target) {
  var picked = pickLayer(p, target)
  var opened = picked && openProps(p)
  return { picked: picked, opened: opened, compose: composeOf(p) }
}

console.log('\n══ UI 话布 · 属性字段（B-11）与结构化错误（B-14）══')

// ── 1) B-11：六种控件选中后，属性面板必须有契约字段 ────────────────
;(function () {
  var p = makePanel()
  var cases = [
    { path: 'home.sw', type: 'switch', labels: ['文字', '开关'] },
    { path: 'home.img', type: 'image', labels: ['图片地址', '宽高比', '替代文字'] },
    { path: 'home.ls', type: 'list', labels: ['数量', '模板 JSON'] },
    { path: 'home.bd', type: 'badge', labels: ['文字', '字号'] },
    { path: 'home.av', type: 'avatar', labels: ['图片地址', '字号'] },
    { path: 'home.dv', type: 'divider', labels: ['缩进'] }
  ]
  cases.forEach(function (c) {
    var r = selectType(p, c.path)
    ok(r.picked, 'B-11 能选中 ' + c.path)
    ok(r.opened, 'B-11 ' + c.type + ' 能打开属性页')
    var labels = fieldLabels(r.compose)
    c.labels.forEach(function (want) {
      ok(labels.indexOf(want) >= 0,
        'B-11 ' + c.type + ' 有字段「' + want + '」（实际：' + labels.join('/') + '）')
    })
  })

  // 显示值必须取节点真值：nodeProps（模拟真实白名单）没有 label，也要显示"通知"
  var r2 = selectType(p, 'home.sw')
  var swText = controlOf(r2.compose, '文字')
  eq(swText && swText.value, '通知', 'B-11 switch.label 显示节点真值（不只依赖 nodeProps）')
  var swOn = controlOf(r2.compose, '开关')
  ok(!!swOn && swOn.checked === true, 'B-11 switch.on 复选框按当前状态勾上')

  var r3 = selectType(p, 'home.img')
  eq((controlOf(r3.compose, '宽高比') || {}).value, '1.6', 'B-11 image.ratio 初值 1.6')
  eq((controlOf(r3.compose, '图片地址') || {}).value, 'cover.png', 'B-11 image.src 初值')
  var r4 = selectType(p, 'home.ls')
  eq((controlOf(r4.compose, '数量') || {}).value, '3', 'B-11 list.items 数量初值 3')
  var ta0 = controlOf(r4.compose, '模板 JSON')
  ok(!!ta0 && ta0.tagName === 'TEXTAREA', 'B-11 list.template 是 JSON 文本域（textarea）')
  ok(!!ta0 && String(ta0.value).indexOf('"type"') >= 0, 'B-11 list.template 初值是格式化 JSON')
  close(p)
})()

// ── 2) B-11：改 image.ratio → setProp → 写回块 JSON 里 ratio 变化 ─────
;(function () {
  var p = makePanel()
  var r = selectType(p, 'home.img')
  var inp = controlOf(r.compose, '宽高比')
  ok(!!inp, 'B-11 image 面板有宽高比输入框')
  if (!inp) { close(p); return }
  var setN = stub.setCalls.length
  var blockN = stub.blockCalls.length
  inp.value = '2.4'
  inp.fire('change', ev({}))
  var call = stub.setCalls[stub.setCalls.length - 1]
  ok(stub.setCalls.length > setN, '改宽高比 → 调用 setProp（写回统一走 apply）')
  eq(call && call.key, 'ratio', 'setProp 收到 ratio')
  eq(call && call.val, 2.4, 'ratio 是数字 2.4（不是字符串）')
  var block = stub.blockCalls[stub.blockCalls.length - 1]
  ok(stub.blockCalls.length > blockN, '改宽高比 → 走 replaceBlockJsonEx 写回')
  ok(!!block && block.json.indexOf('"ratio": 2.4') >= 0, '写回的块 JSON 里 ratio=2.4')
  ok(stub.saves > 0, '写回后触发存盘（setMd → onSave）')
  eq(p.root.querySelector('[data-uiv-error]'), null, '成功写回没有错误条')
  close(p)
})()

// ── 3) B-11：list.template 非法 JSON → 不写回 + 红字提示 ────────────
;(function () {
  var p = makePanel()
  var r = selectType(p, 'home.ls')
  var ta = controlOf(r.compose, '模板 JSON')
  ok(!!ta, 'B-11 list 面板有模板 JSON 文本域')
  if (!ta) { close(p); return }
  var setN = stub.setCalls.length
  var blockN = stub.blockCalls.length
  var saveN = stub.saves
  ta.value = '{"type": "text",'          // 非法 JSON（缺右花括号）
  ta.fire('change', ev({}))
  eq(stub.setCalls.length, setN, 'B-11 非法 JSON → 不调用 setProp（不写回）')
  eq(stub.blockCalls.length, blockN, 'B-11 非法 JSON → 不写回块')
  eq(stub.saves, saveN, 'B-11 非法 JSON → 不触发存盘')
  var hint = p.root.querySelector('[data-uiv-field-error="template"]')
  ok(!!hint && /JSON/.test(hint.textContent),
    'B-11 非法 JSON → 出现红字提示（实际：' + (hint ? hint.textContent : '无') + '）')

  // 合法 JSON → 正常写回，提示消失
  ta.value = '{"type":"text","text":"{{name}}"}'
  ta.fire('change', ev({}))
  var last = stub.setCalls[stub.setCalls.length - 1]
  eq(last && last.key, 'template', 'B-11 合法模板 → setProp(template)')
  ok(!!last && last.val && last.val.type === 'text', '合法模板 → 传的是 JSON.parse 后的对象')
  ok(stub.blockCalls.length > blockN, '合法模板 → 写回块')
  close(p)
})()

// ── 4) B-14：replaceBlockJsonEx 失败 → 可见错误；下次成功 → 消失 ────
;(function () {
  var p = makePanel()
  var r = selectType(p, 'home.img')
  stub.failCount = 1
  stub.failError = '块序号越界：3'
  var inp = controlOf(r.compose, '宽高比')
  ok(!!inp, 'B-14 失败注入用例：属性面板有宽高比输入框')
  if (!inp) { close(p); return }
  inp.value = '2'
  inp.fire('change', ev({}))
  var bar = p.root.querySelector('[data-uiv-error]')
  ok(!!bar, 'B-14 replaceBlockJsonEx 失败 → 视图出现可见错误条（不再静默）')
  ok(!!bar && bar.textContent.indexOf('块序号越界：3') >= 0,
    'B-14 错误条内容取结构化 error（实际：' + (bar ? bar.textContent : '无') + '）')
  eq(bar && bar.getAttribute('role'), 'alert', 'B-14 错误条 role=alert（可被读屏发现）')

  // 下一次写回成功 → 清掉上次错误
  var compose = composeOf(p)
  var inp2 = controlOf(compose, '宽高比')
  inp2.value = '2.2'
  inp2.fire('change', ev({}))
  eq(p.root.querySelector('[data-uiv-error]'), null, 'B-14 下一次写回成功 → 错误条消失')

  // 组件库 / 删除也走同一入口：删除失败同样要可见
  stub.failCount = 1
  compose = composeOf(p)
  var delBtn = null
  var btns = compose.querySelectorAll('button')
  for (var i = 0; i < btns.length; i++) {
    if (btns[i].textContent === '删除这个元素') { delBtn = btns[i]; break }
  }
  ok(!!delBtn, 'B-14 删除按钮存在（抽查另一个替换点）')
  if (delBtn) {
    delBtn.fire('click', ev({}))
    ok(!!p.root.querySelector('[data-uiv-error]'), 'B-14 删除元素写回失败 → 同样出现错误条')
  }
  close(p)
})()

// ── 5) B-14 兼容：渲染器没有 replaceBlockJsonEx 时回退老入口，不误报 ──
;(function () {
  var p = makePanel()
  var r = selectType(p, 'home.sw')
  var U = win.__ccvUi                 // 真正被 ui-view 使用的渲染器接口对象
  var savedEx = U.replaceBlockJsonEx
  U.replaceBlockJsonEx = undefined    // 模拟老渲染器（没有结构化入口）
  var oldN = stub.oldEntryCalls
  var inp = controlOf(r.compose, '文字')
  ok(!!inp, 'B-14 兼容用例：属性面板有文字输入框')
  if (!inp) { U.replaceBlockJsonEx = savedEx; close(p); return }
  inp.value = '告警'
  inp.fire('change', ev({}))
  ok(stub.oldEntryCalls > oldN, 'B-14 无 replaceBlockJsonEx → 回退 replaceBlockJson（兼容老渲染器）')
  eq(p.root.querySelector('[data-uiv-error]'), null, 'B-14 回退路径不误报错误')
  U.replaceBlockJsonEx = savedEx
  close(p)
})()

// ── 6) B-11/B-14：setProp 被白名单拒绝时也要看得见（不再只 console.warn）──
;(function () {
  var p = makePanel()
  var r = selectType(p, 'home.dv')
  stub.failSetKey = 'inset'
  stub.failSetError = '这个属性不支持在这里改：inset'
  var inp = controlOf(r.compose, '缩进')
  ok(!!inp, 'B-14 白名单用例：属性面板有缩进输入框')
  if (!inp) { close(p); return }
  inp.value = '12'
  inp.fire('change', ev({}))
  var bar = p.root.querySelector('[data-uiv-error]')
  ok(!!bar && bar.textContent.indexOf('不支持在这里改') >= 0,
    'B-14 setProp 白名单失败 → 视图给出可见错误（实际：' + (bar ? bar.textContent : '无') + '）')
  close(p)
})()

console.log('\n  属性字段/结构化错误：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
