// 把视图的 DOM 树打出来看 —— 不再靠猜"按钮到底在不在、抽屉有没有 display:none"
const fs = require('fs')
const path = require('path')
const WS = path.join(__dirname, '..')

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

var doc = {
  createElement: function (t) { return new El(t) },
  createTextNode: function (s) { var e = new El('#text'); e._text = String(s); return e },
  head: new El('head'), body: new El('body'), documentElement: new El('html')
}
doc.getElementById = function () { return null }
var win = { document: doc, addEventListener: function () {}, removeEventListener: function () {}, clientWidth: 860, getComputedStyle: function () { return {} } }
global.document = doc
global.window = win

var canvasMod = { exports: {} }
new Function('module', 'exports', 'window', fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-canvas.js'), 'utf8'))(canvasMod, canvasMod.exports, win)
win.__ccvUi = canvasMod.exports

var viewMod = { exports: {} }
new Function('module', 'exports', 'window', fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-view.js'), 'utf8'))(viewMod, viewMod.exports, win)

var md = ['# 示例', '', '```ui', JSON.stringify({ screen: 'settings', platform: 'web', size: [400, 900], root: { type: 'col', id: 'root', children: [{ type: 'button', id: 'save', text: '保存' }] } }, null, 2), '```', ''].join('\n')

function mountAt(width) {
  var host = new El('div')
  host.clientWidth = width
  host.clientHeight = 700
  win.clientWidth = width
  var v = viewMod.exports.mount(host, { docs: [{ id: 'a.md', path: 'a.md', title: 'A', md: md, rev: '1-x' }], onSave: function () {} })
  return { host: host, v: v, root: host.children[0] }
}

function dump(node, depth) {
  var pad = '  '.repeat(depth)
  var cls = String(node.className || (node.attrs && node.attrs.class) || '')
  var attrs = []
  Object.keys(node.attrs || {}).forEach(function (k) {
    if (k === 'class' || k === 'style') return
    attrs.push(k + '=' + node.attrs[k])
  })
  var styleKeys = Object.keys((node.style && node.style._v) || {})
  var styleStr = styleKeys.map(function (k) { return k + ':' + node.style._v[k] }).join(' ')
  var text = (node.children.length === 0 ? node._text : '').slice(0, 24)
  console.log(pad + node.tagName.toLowerCase() + (cls ? '.' + cls.replace(/\s+/g, '.') : '') +
    (attrs.length ? ' [' + attrs.join(' ') + ']' : '') +
    (styleStr ? ' {' + styleStr + '}' : '') +
    (text ? ' "' + text + '"' : ''))
  node.children.forEach(function (c) { dump(c, depth + 1) })
}

console.log('\n=== 窄栏 860 的 DOM 树 ===')
var a = mountAt(860)
dump(a.root, 0)

console.log('\n=== 宽栏 1200 的 DOM 树（只看头部前 12 行）===')
var b = mountAt(1200)
var lines = []
var orig = console.log
console.log = function () { lines.push(Array.prototype.join.call(arguments, ' ')) }
dump(b.root, 0)
console.log = orig
console.log(lines.slice(0, 12).join('\n'))

// CLICK TEST：模拟点表头的「图层」「属性」，看抽屉到底开没开
function findBtn(root, label) {
  var stack = [root];
  while (stack.length) {
    var n = stack.pop(); if (!n) continue;
    if (n.tagName === 'BUTTON' && String(n.textContent).trim() === label) return n;
    for (var i = 0; i < (n.children || []).length; i++) stack.push(n.children[i]);
  }
  return null;
}
function findByClass(root, cls) {
  var stack = [root];
  while (stack.length) {
    var n = stack.pop(); if (!n) continue;
    var c = String(n.className || (n.attrs && n.attrs.class) || '');
    if (c.split(/\s+/).indexOf(cls) >= 0) return n;
    for (var i = 0; i < (n.children || []).length; i++) stack.push(n.children[i]);
  }
  return null;
}
var narrow2 = mountAt(860)
var btnL = findBtn(narrow2.root, '图层')
var btnP = findBtn(narrow2.root, '属性')
console.log('')
console.log('  CLICK TEST 图层按钮存在: ' + !!btnL + '  属性按钮存在: ' + !!btnP)
if (btnL && btnL.listeners.click) btnL.listeners.click.forEach(function (f) { f({ stopPropagation: function () {} }) })
var lay = findByClass(narrow2.root, 'uiv-layers')
console.log('  点完图层 → uiv-layers data-on = ' + (lay && lay.getAttribute('data-on')))
if (btnP && btnP.listeners.click) btnP.listeners.click.forEach(function (f) { f({ stopPropagation: function () {} }) })
var cmp = findByClass(narrow2.root, 'uiv-compose')
console.log('  点完属性 → uiv-compose data-on = ' + (cmp && cmp.getAttribute('data-on')))
var ver = findByClass(narrow2.root, 'uiv-ver')
console.log('  版本戳元素: ' + (ver ? ver.textContent : '没有'))
