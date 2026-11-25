// UI 话布 · 重绘上下文专项回归（P1-2 / P1-1 / P1-5）
//
// 为什么要有这一份：点选/改字段整块重绘 → 画布 scrollTop 2699→0、选中框 50ms 后消失、
//   改完字段焦点落到 BODY、不按回车换字段第一次点击被吃掉（B/A 报告实测）；
//   宽栏表头「图层」点了像素级 0 变化、窄栏选中后点「属性」把属性栏关掉并粘住 rFold。
//   这里用最小 DOM 桩 + **真实**渲染器挂载真实视图，逐条钉住修复后的行为。
//
// 跑法：node tools/test-ui-paint.cjs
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

// ── 最小 DOM 桩（同 test-ui-undo；innerHTML 清空时把滚动位置夹回 0）────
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
    this.scrollTop = 0       // 浏览器换内容后滚动位置被夹回 0 —— 红测试靠这条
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

// ── 真实渲染器 + 真实视图 ───────────────────────────────────────────
var canvasMod = { exports: {} }
new Function('module', 'exports', 'window',
  fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-canvas.js'), 'utf8'))(canvasMod, canvasMod.exports, win)
var U = win.__ccvUi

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
        { type: 'button', id: 'b1', text: '保存设置', variant: 'primary' }
      ]
    }
  }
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
  var saves = { n: 0 }
  var view = V.mount(host, {
    docs: docs,
    onSave: function (p, nextMd, done) { saves.n++; if (done) done(null) }
  })
  return { host: host, view: view, root: host.children[0], docs: docs, saves: saves }
}
function close(p) {
  try { p.view.destroy() } catch (e) { ok(false, 'destroy 抛异常：' + (e && e.message)) }
}
function layerBox(p) { return p.root.querySelector('.uiv-layers') }
function compose(p) { return p.root.querySelector('.uiv-compose') }
function stage(p) { return p.root.querySelector('.uiv-stage') }
function hd(p) { return p.root.querySelector('.uiv-hd') }
function anyButtonIn(box, label) {
  if (!box) return null
  var bs = box.querySelectorAll('button')
  for (var i = 0; i < bs.length; i++) {
    if (String(bs[i].textContent).trim() === label) return bs[i]
  }
  return null
}
function openLayers(p) {
  if (layerBox(p).getAttribute('data-on') !== '1') {
    var b = anyButtonIn(hd(p), '图层')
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
// 从画布点选（不是从图层树）：走 card 的 click 监听，fromLayer=false
function canvasPick(p, target) {
  var card = stage(p).querySelector('.uiv-card')
  if (!card) return false
  var el = card.querySelector('[data-ui-path="' + target + '"]')
  if (!el) return false
  card.fire('click', ev({ target: el }))
  return true
}
function openPropsTab(p) {
  var c = compose(p)
  var bs = c.querySelectorAll('button')
  for (var i = 0; i < bs.length; i++) {
    if (String(bs[i].textContent).trim() === '属性') { bs[i].fire('click', ev({})); return true }
  }
  return false
}
function field(p, key) { return compose(p).querySelector('[data-key="' + key + '"]') }
function textOf(p) {
  var blocks = U.scanUiBlocks(p.docs[0].md)
  var ps = U.parseSpec(blocks[0].json)
  var n = ps.ok ? U.findNode(ps.spec, 'settings.h') : null
  return n ? n.text : null
}

console.log('\n══ UI 话布 · 重绘上下文专项回归（P1-2/P1-1/P1-5）══')

// ── 1) 重绘不丢滚动位置；renderStage 末尾补 markPickClass ─────────────
;(function () {
  var p = panel(1200, mdOf(baseSpec()))
  var st = stage(p)
  st.scrollTop = 2699
  st.scrollLeft = 19
  ok(canvasPick(p, 'settings.h'), '画布点选 settings.h')
  eq(st.scrollTop, 2699, '点选重绘后画布 scrollTop 仍 2699（不再跳回 0）')
  eq(st.scrollLeft, 19, '点选重绘后画布 scrollLeft 仍 19')
  eq(st.querySelectorAll('.uiv-pick').length, 1, '点选后选中框存在（.uiv-pick=1）')

  openPropsTab(p)
  var inp = field(p, 'text')
  ok(!!inp, '改字段前：文字输入框带 data-key=text')
  if (inp) {
    inp.value = '新标题'
    inp.fire('change', ev({}))
    eq(textOf(p), '新标题', '改字段生效（前置）')
    eq(st.scrollTop, 2699, '改字段重绘后 scrollTop 仍不变')
    eq(st.querySelectorAll('.uiv-pick').length, 1,
      '改字段重绘后选中框仍在（renderStage 末尾补了 markPickClass）')
  }
  close(p)
})()

// ── 2) 属性面板重建后焦点还给同名输入框 ─────────────────────────────
;(function () {
  var p = panel(1200, mdOf(baseSpec()))
  ok(canvasPick(p, 'settings.h'), '焦点：画布点选 settings.h')
  openPropsTab(p)
  var ti = field(p, 'text')
  ok(!!ti, '焦点：属性面板有文字输入框')
  if (!ti) { close(p); return }
  ti.focus()
  ti.value = '新标题'
  ti.fire('change', ev({}))
  var ti2 = field(p, 'text')
  ok(!!ti2, '焦点：重绘后文字输入框还在')
  eq(docEl.activeElement, ti2, '改字段后焦点还给同名输入框（不再落到 BODY）')
  eq(ti2 && ti2.value, '新标题', '还回焦点的输入框显示新值')
  close(p)
})()

// ── 3) 输入框失焦即提交（不必按回车）────────────────────────────────
;(function () {
  var p = panel(1200, mdOf(baseSpec()))
  ok(canvasPick(p, 'settings.h'), '失焦：画布点选 settings.h')
  openPropsTab(p)
  var ti = field(p, 'text')
  ok(!!ti, '失焦：属性面板有文字输入框')
  if (!ti) { close(p); return }
  ti.focus()
  ti.value = '失焦提交'
  ti.fire('blur', ev({}))          // 只失焦，不派发 change（真实浏览器里点别处也会先 blur）
  eq(textOf(p), '失焦提交', '输入框失焦即提交（不用按回车）')
  ok(p.saves.n > 0, '失焦提交同样写盘')
  close(p)
})()

// ── 4) 不按回车直接点下一个字段：第一次点击就聚焦（不再点两次）──────
;(function () {
  var p = panel(1200, mdOf(baseSpec()))
  ok(canvasPick(p, 'settings.h'), '两次点击：画布点选 settings.h')
  openPropsTab(p)
  var ti = field(p, 'text')
  var size = field(p, 'size')
  ok(!!ti && !!size, '两次点击：文字 / 字号两个输入框都在')
  if (!ti || !size) { close(p); return }
  ti.focus()
  ti.value = '一次点击'
  // 真实浏览器顺序：在新输入框上 mousedown → 旧输入框 blur/change → 属性栏重建
  compose(p).fire('mousedown', ev({ target: size }))
  ti.fire('change', ev({}))
  var size2 = field(p, 'size')
  eq(textOf(p), '一次点击', '第一次点击已提交上一处')
  eq(docEl.activeElement, size2, '第一次点击就聚焦到新字段（不再点两次）')
  close(p)
})()

// ── 5) 宽栏：表头「图层」按钮真的收起/展开 + aria-pressed ────────────
;(function () {
  var p = panel(1200, mdOf(baseSpec()))
  var lay = layerBox(p)
  var b = anyButtonIn(hd(p), '图层')
  ok(!!b, '宽栏：表头有「图层」按钮')
  eq(lay.getAttribute('data-on'), '1', '宽栏：图层列默认展开')
  eq(b && b.getAttribute('aria-pressed'), 'true', '宽栏：展开时 aria-pressed=true')
  if (!b) { close(p); return }
  b.fire('click', ev({}))
  eq(lay.getAttribute('data-on'), '0', '宽栏点「图层」→ 图层列真的收起（不再 0 变化）')
  eq(p.root.style.getPropertyValue('--uiv-lw'), '14px', '收起后左列变 14px 竖条')
  eq(p.root.querySelector('.uiv-strip.l').getAttribute('data-on'), '1', '收起后左竖条出现')
  eq(b.getAttribute('aria-pressed'), 'false', '收起后 aria-pressed=false')
  b.fire('click', ev({}))
  eq(lay.getAttribute('data-on'), '1', '再点「图层」→ 图层列回来')
  eq(p.root.style.getPropertyValue('--uiv-lw'), '200px', '展开后左列恢复 200px')
  eq(b.getAttribute('aria-pressed'), 'true', '展开后 aria-pressed=true')
  close(p)
})()

// ── 6) 窄栏选中后点「属性」不得关闭；rFold 在选中变化时复位 ─────────
;(function () {
  var p = panel(600, mdOf(baseSpec()))
  ok(pickPath(p, 'settings.h'), '窄栏：能选中 settings.h')
  var cmp = compose(p)
  eq(cmp.getAttribute('data-on'), '1', '窄栏：选中后属性栏自动出现')
  var b = anyButtonIn(hd(p), '属性')
  ok(!!b, '窄栏：表头有「属性」按钮')
  eq(b && b.getAttribute('aria-pressed'), 'true', '窄栏：属性栏可见时 aria-pressed=true')
  if (!b) { close(p); return }
  b.fire('click', ev({}))
  eq(cmp.getAttribute('data-on'), '1', '选中态下点「属性」→ 属性栏保持可见（不当成关闭）')
  ok(!!field(p, 'text'), '点「属性」把页签切到属性（可直接改字段）')

  ok(pickPath(p, 'settings.b1'), '窄栏：换选 settings.b1')
  eq(cmp.getAttribute('data-on'), '1', '换选另一个元素 → 属性栏仍自动可见（rFold 已复位）')
  close(p)
})()

// ── 7) 错误条置顶：坏 JSON + 未闭合块，中文 + 行号 + 可点跳转 ─────────
;(function () {
  var md = [
    '# 坏文档',
    '',
    '```ui',
    '{oops',
    '```',
    '',
    '```ui',
    '{"screen":"y","root":{"type":"col"}}',
    ''
  ].join('\n')
  var p = panel(1200, md)
  var bar = stage(p).querySelector('[data-uiv-docerrors]')
  ok(!!bar, '坏块文档 → 画布顶部出现错误条')
  if (!bar) { close(p); return }
  eq(stage(p).children[0], bar, '错误条是画布第一块（表头下方，默认视图就能看见）')
  var txt = String(bar.textContent)
  ok(txt.indexOf('第 1 个 ui 块') >= 0, '坏 JSON：文案含「第 1 个 ui 块」（实际 ' + txt + '）')
  ok(txt.indexOf('第 3 行') >= 0, '坏 JSON：文案含「第 3 行」（不再出现"文档"字样）')
ok(txt.indexOf('文档') < 0, '错误条不再出现"文档"字样（界面只有项目/页面两层）')
  ok(txt.indexOf('未闭合') >= 0, '未闭合块：被 scanUiBlocks.unclosed 接上了（实际 ' + txt + '）')
  ok(txt.indexOf('第 7 行') >= 0, '未闭合块：文案含「第 7 行」')
  var src = fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-view.js'), 'utf8')
  ok(src.indexOf('.uiv-errbar{position:sticky') >= 0, '错误条 CSS 用 position:sticky 置顶')

  var rows = bar.querySelectorAll('.e')
  ok(rows.length >= 2, '错误条每个坏块一行（实际 ' + rows.length + ' 行）')
  var jump = null
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].textContent).indexOf('第 7 行') >= 0) {
      jump = anyButtonIn(rows[i], '跳到该处')
    }
  }
  ok(!!jump, '未闭合块那一行有可点的「跳到该处」')
  if (jump) jump.fire('click', ev({}))
  var jumps = dispatched.filter(function (x) { return x.type === 'ccv-ui-jump' })
  ok(jumps.length > 0, '点「跳到该处」→ 派发 ccv-ui-jump 事件（宿主可接编辑器）')
  eq(jumps.length ? jumps[jumps.length - 1].detail.line : null, 7, '跳转事件带文档行号 7')
  close(p)
})()

console.log('\n  重绘上下文：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
