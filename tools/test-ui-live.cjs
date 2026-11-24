// 端到端（按线上方式）：从 127.0.0.1:3080 真的取两个模块 → 按客户端同样的方式 eval → mount → 断言
// 目的：验证"部署后的产物 + 路由"是不是真的能用，而不是只看仓库里的文件。
const http = require('http')
const BASE = process.env.CCV_BASE || 'http://127.0.0.1:3080'

let pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }

function get(url) {
  return new Promise(function (resolve, reject) {
    http.get(url, function (res) {
      let s = ''
      res.setEncoding('utf8')
      res.on('data', function (d) { s += d })
      res.on('end', function () { resolve({ status: res.statusCode, body: s, headers: res.headers }) })
    }).on('error', reject)
  })
}

// ── 最小 DOM 桩（与 test-ui-selfuse 同构）──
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
  this.style = { cssText: '', _v: {}, setProperty: function (k, v) { this._v[k] = v }, getPropertyValue: function (k) { return this._v[k] || '' } }
}
El.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v) }
El.prototype.getAttribute = function (k) { return this.attrs[k] == null ? null : this.attrs[k] }
El.prototype.removeAttribute = function (k) { delete this.attrs[k] }
El.prototype.appendChild = function (c) { c.parentNode = this; this.children.push(c); return c }
El.prototype.removeChild = function (c) { var i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1) }
El.prototype.addEventListener = function (t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn) }
El.prototype.removeEventListener = function () {}
El.prototype.querySelector = function () { return null }
El.prototype.querySelectorAll = function () { return [] }
El.prototype.closest = function () { return null }
El.prototype.focus = function () {}
El.prototype.remove = function () {}
Object.defineProperty(El.prototype, 'textContent', {
  get: function () { return this._text || this.children.map(function (c) { return c.textContent }).join('') },
  set: function (v) { this._text = String(v); this.children.length = 0 }
})
Object.defineProperty(El.prototype, 'innerHTML', { get: function () { return '' }, set: function () { this.children.length = 0 } })

function mkDoc() {
  var doc = {
    createElement: function (t) { return new El(t) },
    createTextNode: function (s) { var e = new El('#text'); e._text = String(s); return e },
    head: new El('head'), body: new El('body'), documentElement: new El('html')
  }
  doc.getElementById = function () { return null }
  return doc
}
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

;(async function () {
  console.log('\n══ UI 话布 · 线上产物端到端（' + BASE + '）══')

  const canvasRes = await get(BASE + '/api/canvas/ui/ui-canvas.js')
  const viewRes = await get(BASE + '/api/canvas/ui/ui-view.js')
  ok(canvasRes.status === 200, 'ui-canvas.js 可下载（HTTP ' + canvasRes.status + '）')
  ok(viewRes.status === 200, 'ui-view.js 可下载（HTTP ' + viewRes.status + '）')

  const cssPart = (viewRes.body.split('ensureCss')[1] || '').split('document.head.appendChild')[0]
  const nOpen = cssPart.split('{').length - 1
  const nClose = cssPart.split('}').length - 1
  ok(nOpen === nClose, '线上 CSS 花括号配平（' + nOpen + ' / ' + nClose + '）')
  ok(viewRes.body.indexOf('v11-22-layout') >= 0, '线上版本戳 = v11-22-layout')
  ok(viewRes.body.indexOf('toggleLayers') >= 0, '线上含表头开关逻辑')

  const doc = mkDoc()
  const win = {
    document: doc,
    addEventListener: function () {}, removeEventListener: function () {},
    clientWidth: 860, getComputedStyle: function () { return {} }
  }
  global.document = doc
  global.window = win

  // 与客户端一致：先执行 ui-canvas.js，再执行 ui-view.js
  new Function('module', 'exports', 'window', canvasRes.body)({ exports: {} }, {}, win)
  win.__ccvUi = (function () { var m = { exports: {} }; new Function('module', 'exports', 'window', canvasRes.body)(m, m.exports, win); return m.exports })()
  const viewMod = { exports: {} }
  new Function('module', 'exports', 'window', viewRes.body)(viewMod, viewMod.exports, win)

  const md = ['# 示例', '', '```ui', JSON.stringify({ screen: 'settings', platform: 'web', size: [400, 900], root: { type: 'col', id: 'root', children: [{ type: 'button', id: 'save', text: '保存' }] } }, null, 2), '```', ''].join('\n')

  function mountAt(width) {
    var host = new El('div')
    host.clientWidth = width
    win.clientWidth = width
    var v = viewMod.exports.mount(host, { docs: [{ id: 'a.md', path: 'a.md', title: 'A', md: md, rev: '1-x' }], onSave: function () {} })
    return { host: host, v: v, root: host.children[0] }
  }

  const narrow = mountAt(600)   // 760 断点下 600 才是窄栏
  ok(!!narrow.root, '窄栏能 mount（线上代码不抛异常）')
  const bL = findBtn(narrow.root, '图层')
  const bP = findBtn(narrow.root, '属性')
  ok(!!bL, '线上窄栏有「图层」入口')
  ok(!!bP, '线上窄栏有「属性」入口')
  const ver = findByClass(narrow.root, 'uiv-ver')
  ok(!!ver && /v11-22-layout/.test(ver.textContent), '版本戳元素可见（' + (ver && ver.textContent) + '）')

  if (bL) bL.listeners.click.forEach(function (f) { f({ stopPropagation: function () {} }) })
  const lay1 = findByClass(narrow.root, 'uiv-layers')
  ok(lay1 && lay1.getAttribute('data-on') === '1', '点「图层」→ 抽屉打开')
  if (bL) bL.listeners.click.forEach(function (f) { f({ stopPropagation: function () {} }) })
  const lay2 = findByClass(narrow.root, 'uiv-layers')
  ok(lay2 && lay2.getAttribute('data-on') === '0', '再点「图层」→ 抽屉关掉（开关）')

  if (bP) bP.listeners.click.forEach(function (f) { f({ stopPropagation: function () {} }) })
  const cmp = findByClass(narrow.root, 'uiv-compose')
  ok(cmp && cmp.getAttribute('data-on') === '1', '点「属性」→ 属性栏出现')
  ok(narrow.root.style.getPropertyValue('--uiv-top') === '40px', '抽屉让开表头（--uiv-top=40px，文档行已删除）')

  // ── 版本守卫（2026-11-22）：浏览器里跑的视图代码版本必须可观测 ──
  ok(win.__ccvUiViewVersion === 'v11-22-rewrite', 'eval 后 window.__ccvUiViewVersion = v11-22-rewrite（实际 ' + win.__ccvUiViewVersion + '）')
  ok(!!(viewMod.exports && viewMod.exports.VIEW_VERSION), 'ui-view 导出 VIEW_VERSION')
  const clientBundle = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'client.js'), 'utf8')
  ok(clientBundle.indexOf('EXPECT_VIEW_VERSION') >= 0, '客户端产物含版本期望常量')
  ok(clientBundle.indexOf('视图代码版本不符') >= 0, '版本不符时会给用户看得见的提示')
  ok(clientBundle.indexOf("'v=' + encodeURIComponent") >= 0, '模块请求带 ?v= 版本参数（防中间层缓存）')
  // 宽栏（860 也属于宽栏）：两栏默认展开；点表头按钮 = 收起
  const wideDefault = mountAt(860)
  ok(findByClass(wideDefault.root, 'uiv-layers').getAttribute('data-on') === '1', '宽栏(860)：图层栏默认展开')
  ok(findByClass(wideDefault.root, 'uiv-compose').getAttribute('data-on') === '1', '宽栏(860)：属性栏默认展开（在右侧）')
  const bw = findBtn(wideDefault.root, '属性')
  if (bw) bw.listeners.click.forEach(function (f) { f({ stopPropagation: function () {} }) })
  ok(findByClass(wideDefault.root, 'uiv-compose').getAttribute('data-on') === '0', '宽栏点「属性」→ 收起')

  const wide = mountAt(1200)
  ok(wide.root.style.getPropertyValue('--uiv-lw') === '200px', '宽栏左列 200px')
  ok(wide.root.style.getPropertyValue('--uiv-rw') === '280px', '宽栏右列 280px')

  console.log('\n  ────────────────────────')
  console.log('    线上端到端：' + pass + ' 通过 / ' + fail + ' 失败')
  process.exit(fail ? 1 : 0)
})().catch(function (e) {
  console.log('  ✗ 端到端执行失败：' + (e && e.message))
  process.exit(1)
})
