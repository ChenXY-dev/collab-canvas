// UI 话布 · 多文档合并平铺回归（2026-11-24 · 主人指令「不要文档页，有项目就够了」）
//
// 为什么要有这份测试：视图从「一篇文档 = 一排 chip，画布只画当前篇」改成
//   「一个项目里的所有文档的 ui 块平铺在一张画布上」。
//   一旦写回用错文档，用户看到的是「改 A 却写进 B」——界面上完全看不出来 ✗，
//   所以这里用真实渲染器（lib/ui/ui-canvas.js）跑真 setProp / replaceBlockJsonEx，
//   只用 DOM 桩替代浏览器，逐条钉住：
//     ① 3 张卡按「文档顺序 → 块顺序」排列，卡上有「文档名 · 屏名」标签，chip 行已删除
//     ② 改 A 第 2 页的字段 → 保存回调 path = A.md，A 变、B 不变
//     ③ 改 B 的字段 → 保存回调 path = B.md
//     ④ 撤销一次 → 回滚的是**对应那篇**文档（B 回到原样，A 保留 ② 的改动）
//     ⑤ 图层树顶部出现两个文档分组
//     ⑥ 选中 B 的块时点「＋ 页面」→ 只加到 B，且新页被选中（属性面板显示整屏 page1）
//
// 跑法：node tools/test-ui-merged-docs.cjs
var fs = require('fs')
var path = require('path')
var WS = path.join(__dirname, '..')

var pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) { ok(a === b, m + '（实际 ' + JSON.stringify(a) + '）') }

// ── window 监听记录（ui-view 在 mount 时会注册 mousemove/keydown/...）────────
var winListeners = []

// ── 极简 DOM 桩：只做 ui-view.js 真正用到的那部分（与 test-ui-fold.cjs 同款）──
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
  this.disabled = false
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

// ── 真实渲染器（不用桩：要验的就是「真 setProp / replaceBlockJsonEx 写进哪篇」）──
var canvasSrc = fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-canvas.js'), 'utf8')
var cm = { exports: {} }
new Function('module', 'exports', 'window', canvasSrc)(cm, cm.exports, {})
var U = cm.exports
win.__ccvUi = U

// 加载视图（package.json 是 type:module → 用 new Function）
var viewSrc = fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-view.js'), 'utf8')
var vm = { exports: {} }
new Function('module', 'exports', viewSrc)(vm, vm.exports)
var V = vm.exports

// ── 测试文档：A 两页（main / settings），B 一页（pay）──────────────────
var FENCE = String.fromCharCode(96, 96, 96)
function specOf(screen, text) {
  return {
    screen: screen, platform: 'web', size: [400, 900],
    root: {
      type: 'col', id: 'root', gap: 12, pad: 16,
      children: [
        { type: 'text', id: 'title', text: text, size: 22, weight: 700 },
        { type: 'button', id: 'ok', text: '确定', variant: 'primary', full: true }
      ]
    }
  }
}
function mdOf(specs, tail) {
  var out = ['# 文档', '']
  specs.forEach(function (s) {
    out.push(FENCE + 'ui')
    out.push(JSON.stringify(s, null, 2))
    out.push(FENCE)
    out.push('')
  })
  if (tail) out.push(tail)
  return out.join('\n')
}
var SPEC_A1 = specOf('main', 'A 主页面')
var SPEC_A2 = specOf('settings', 'A 设置页')
var SPEC_B1 = specOf('pay', 'B 支付页')
var MD_A = mdOf([SPEC_A1, SPEC_A2])
var MD_B = mdOf([SPEC_B1])

function countBlocks(md) { return U.scanUiBlocks(md).filter(function (b) { return !b.error }).length }

// 每次保存都记下 (path, md)，断言「写回哪篇」只看这里
var saves = []
function makeOpts(docs) {
  return {
    docs: docs,
    onSave: function (p, md, done) { saves.push({ path: p, md: md }); if (done) done(null) }
  }
}
function lastSave() { return saves.length ? saves[saves.length - 1] : null }

var host = null
function makePanel(width) {
  var el = new El('div')
  el.clientWidth = width
  el.clientHeight = 900
  docEl.body.appendChild(el)
  host = el
  return el
}

// 按图层行的 title 找一行（title 形如「文字 标题（settings.title）」）
function layerRow(root, pathText) {
  var rows = root.querySelector('.uiv-layers').querySelectorAll('.uiv-lrow')
  for (var i = 0; i < rows.length; i++) {
    var t = rows[i].getAttribute('title') || ''
    if (t.indexOf('（' + pathText + '）') >= 0 || t.indexOf('(' + pathText + ')') >= 0) return rows[i]
  }
  return null
}
function clickLayersRow(root, pathText) {
  var row = layerRow(root, pathText)
  if (!row) return false
  row.fire('click', ev({}))
  return true
}
// 表头 .sub（DOM 桩只认简单选择器，不能用 '.uiv-hd .sub' 后代选择器）
function subText(root) {
  var hd = root.querySelector('.uiv-hd')
  var subs = hd ? hd.querySelectorAll('.sub') : []
  return subs.length ? String(subs[0].textContent || '') : ''
}
function findBtn(root, label) {
  var bs = root.querySelectorAll('button')
  for (var i = 0; i < bs.length; i++) {
    if (String(bs[i].textContent || '').trim() === label) return bs[i]
  }
  return null
}
// 属性面板里按字段名找输入框（label > span(名) + input）
function fieldInput(compose, labelText) {
  var labels = compose.querySelectorAll('label')
  for (var i = 0; i < labels.length; i++) {
    var kids = labels[i].children
    if (kids.length >= 2 && String(kids[0].textContent || '').trim() === labelText) {
      for (var j = 1; j < kids.length; j++) {
        if (kids[j].tagName === 'INPUT' || kids[j].tagName === 'TEXTAREA') return kids[j]
      }
    }
  }
  return null
}
function openProps(root) {
  var tab = findBtn(root.querySelector('.uiv-compose'), '属性')
  if (!tab) return false
  tab.fire('click', ev({}))
  return true
}
function editField(root, labelText, value) {
  var inp = fieldInput(root.querySelector('.uiv-compose'), labelText)
  if (!inp) return false
  inp.value = value
  inp.fire('change', ev({}))
  return true
}

console.log('\n══ UI 话布 · 多文档合并平铺（写回必须对文档）══')

// ── ① 3 张卡：顺序 A1 A2 B1；标签含文档名；chip 行已删除 ─────────────
var el0 = makePanel(1200)
var docs0 = [
  { path: 'A.md', title: '文档A', md: MD_A },
  { path: 'B.md', title: '文档B', md: MD_B }
]
var view0 = V.mount(el0, makeOpts(docs0))
var root0 = el0.children[0]
var cards = root0.querySelector('.uiv-stage').querySelectorAll('.uiv-card')
eq(cards.length, 3, '① A(2页)+B(1页) → 画布 3 张卡')
var order = cards.map(function (c) { return c.getAttribute('data-uiv-doc') + ':' + c.getAttribute('data-uiv-block') })
eq(order.join(' '), '0:0 0:1 1:0', '① 卡片顺序 = 文档顺序 → 块顺序（A1 A2 B1）')
var caps = root0.querySelector('.uiv-stage').querySelectorAll('.uiv-cap').map(function (c) { return c.textContent })
eq(caps.length, 3, '① 每张卡都有小标签（2026-11-25 起只显示屏名，不再显示文档名）')
ok(String(caps[0] || '').indexOf('main') >= 0 && String(caps[0] || '').indexOf('文档') < 0, '① 第 1 张标签就是屏名（' + caps[0] + '）')
ok(String(caps[2] || '').indexOf('pay') >= 0 && String(caps[2] || '').indexOf('文档') < 0, '① 第 3 张标签就是屏名（' + caps[2] + '）')
eq(root0.querySelectorAll('.uiv-chip').length, 0, '① 文档 chip 已删除（不再有 .uiv-chip）')
eq(root0.querySelectorAll('.uiv-chips').length, 0, '① chip 行容器 .uiv-chips 已删除')
var hdSub = subText(root0)
ok(hdSub.indexOf('3 个页面') >= 0, '① 表头只报页面数（' + hdSub + '）')
eq(view0.canUndo(), false, '① 首屏没有可撤销的操作')
view0.destroy()

// ── 只有一篇文档：行为几乎一致（2 张卡、无 chip 行），不需要额外点击 ──
;(function () {
  var el1 = makePanel(1200)
  var v1 = V.mount(el1, makeOpts([{ path: 'A.md', title: '文档A', md: MD_A }]))
  var r1 = el1.children[0]
  eq(r1.querySelector('.uiv-stage').querySelectorAll('.uiv-card').length, 2, '①单篇 一篇两页 → 2 张卡')
  eq(r1.querySelectorAll('.uiv-chip').length, 0, '①单篇 也没有 chip 行')
  eq(String(subText(r1)), '2 个页面', '①单篇 表头也只报页面数（不再显示文档名）')
  v1.destroy()
})()

// ── ② 改 A 第 2 页（settings）的字段 → 写回 A.md，B 不变 ──────────────
var el2 = makePanel(1200)
var docs2 = [
  { path: 'A.md', title: '文档A', md: MD_A },
  { path: 'B.md', title: '文档B', md: MD_B }
]
saves = []
var view2 = V.mount(el2, makeOpts(docs2))
var root2 = el2.children[0]
ok(clickLayersRow(root2, 'settings.title'), '② 图层树里能找到 A 第 2 页的 settings.title 行')
ok(openProps(root2), '② 属性面板页签可点')
ok(editField(root2, '文字', 'A改过的标题'), '② 改 settings.title 的「文字」字段')
eq(lastSave() && lastSave().path, 'A.md', '② 保存回调 path = A.md（不能写错文件）')
ok(docs2[0].md.indexOf('A改过的标题') >= 0, '② A.md 内容变了')
eq(docs2[1].md, MD_B, '② B.md 一个字都没动')
eq(countBlocks(docs2[0].md), 2, '② A.md 仍是 2 个 ui 块')

// ── ③ 改 B 的字段 → 写回 B.md ─────────────────────────────────────────
ok(clickLayersRow(root2, 'pay.ok'), '③ 图层树里能找到 B 的 pay.ok 行')
if (findBtn(root2.querySelector('.uiv-compose'), '属性')) openProps(root2)
ok(editField(root2, '文字', 'B改过的按钮'), '③ 改 pay.ok 的「文字」字段')
eq(lastSave() && lastSave().path, 'B.md', '③ 保存回调 path = B.md')
ok(docs2[1].md.indexOf('B改过的按钮') >= 0, '③ B.md 内容变了')
ok(docs2[0].md.indexOf('A改过的标题') >= 0 && docs2[0].md.indexOf('B改过的按钮') < 0,
  '③ A.md 没有混进 B 的改动')

// ── ④ 撤销一次 → 回滚 B（对应文档），A 的改动保留 ─────────────────────
ok(view2.canUndo(), '④ 改动之后可撤销')
view2.undo()
eq(docs2[1].md, MD_B, '④ 撤销一次 → B.md 回到原样')
ok(docs2[0].md.indexOf('A改过的标题') >= 0, '④ 撤销 B 不会顺手把 A 也撤回（A 仍保留改动）')
eq(lastSave() && lastSave().path, 'B.md', '④ 撤销的落盘回调也作用于 B.md')
view2.undo()
eq(docs2[0].md, MD_A, '④ 再撤销一次 → A.md 回到原样')
eq(lastSave() && lastSave().path, 'A.md', '④ 第二次撤销作用于 A.md')

// ── ⑤ 图层树：2026-11-25 起**不再按文档分组**（主人：有项目就够了），页面直接列出来 ──
var lrows = root2.querySelector('.uiv-layers').querySelectorAll('.uiv-lrow')
var ltxt = lrows.map(function (r) { return String(r.textContent || '') }).join('|')
eq(root2.querySelector('.uiv-layers').querySelectorAll('.uiv-lgroup').length, 0, '⑤ 图层树没有文档分组标题（不再暴露文档层）')
ok(ltxt.indexOf('settings') >= 0 && ltxt.indexOf('pay') >= 0, '⑤ 两篇的页面都直接列在图层树里（settings / pay）')
ok(ltxt.indexOf('文档A') < 0 && ltxt.indexOf('文档B') < 0, '⑤ 图层树不再出现文档名')

// ── ⑥ 选中 B 的块时「＋ 页面」→ 只加到 B，且新页被选中 ────────────────
ok(clickLayersRow(root2, 'pay.title'), '⑥ 选中 B 的 pay.title')
var addBtn = null
var hbtns = root2.querySelector('.uiv-hd').querySelectorAll('button')
for (var hi = 0; hi < hbtns.length; hi++) {
  if (String(hbtns[hi].textContent || '').indexOf('＋ 页面') >= 0) { addBtn = hbtns[hi]; break }
}
ok(!!addBtn, '⑥ 表头仍有「＋ 页面」按钮')
if (addBtn) addBtn.fire('click', ev({}))
eq(countBlocks(docs2[1].md), 2, '⑥ B.md 多了一页（2 个块）')
eq(countBlocks(docs2[0].md), 2, '⑥ A.md 没有被加页（仍 2 个块）')
ok(docs2[1].md.indexOf('"screen": "page1"') >= 0, '⑥ 新页屏名是 page1')
var composeTxt = String(root2.querySelector('.uiv-compose').textContent || '')
ok(composeTxt.indexOf('整屏 page1') >= 0, '⑥ 新页被选中（属性面板显示整屏 page1）')
eq(lastSave() && lastSave().path, 'B.md', '⑥ 加页也写回 B.md')

// ── ⑦ 最坏情况：两篇文档有**同名屏 + 同路径**（都叫 settings / settings.title）
//   这时路径本身不再唯一 —— 写回必须靠「行属于哪篇」决定，否则会串改另一篇 ✗
;(function () {
  var before8 = winListeners.length
  var el8 = makePanel(1200)
  var A8 = [{ path: 'A.md', title: '文档A', md: mdOf([specOf('settings', 'A 的设置')]) }]
  var B8 = [{ path: 'B.md', title: '文档B', md: mdOf([specOf('settings', 'B 的设置')]) }]
  var docs8 = [A8[0], B8[0]]
  saves = []
  var v8 = V.mount(el8, makeOpts(docs8))
  var root8 = el8.children[0]
  var rows8 = root8.querySelector('.uiv-layers').querySelectorAll('.uiv-lrow')
  var hits = rows8.filter(function (r) { return String(r.getAttribute('title') || '').indexOf('（settings.title）') >= 0 })
  eq(hits.length, 2, '⑦ 两篇同名屏各有一行 settings.title（路径不唯一）')
  ok(hits.length === 2, '⑦ 前置：能按行定位到两篇各自的 settings.title')
  if (hits.length === 2) {
    hits[1].fire('click', ev({}))          // 点**第二篇**那一行
    ok(openProps(root8), '⑦ 属性面板页签可点')
    ok(editField(root8, '文字', '只改第二篇'), '⑦ 改第二篇的 settings.title')
    eq(lastSave() && lastSave().path, 'B.md', '⑦ 同屏名同路径时按行所属文档写回 B.md（不能写进 A.md）')
    ok(docs8[1].md.indexOf('只改第二篇') >= 0, '⑦ B.md 内容变了')
    ok(docs8[0].md.indexOf('只改第二篇') < 0, '⑦ A.md 没有被串改')
  }
  v8.destroy()
  eq(winListeners.length, before8, '⑦ 同名屏用例 destroy 后 window 监听回到挂载前')
})()

// ── ⑧ 附加：写回后重挂 / destroy 不炸，监听清干净 ─────────────────────
view2.destroy()
eq(winListeners.length, 0, '⑧ destroy 后 window 监听清零')

console.log('\n  ────────────────────────')
console.log('    多文档合并：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
