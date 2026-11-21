#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════
// 独立复核脚本 · UI 话布「布局层」
//
// 定位：**不信任实现者自述/不信任既有测试**的第三方验收。
//   与 tools/dump-tree.cjs、tools/test-ui-selfuse.cjs 不同，这里：
//     1) 只按 docs/UI-LAYOUT-SPEC.md 的铁律与三种用户状态写断言；
//     2) 入口按钮必须按「.uiv-hd 内的 .uiv-hbtn」定位（不按文字全局找，
//        避免误点到缩放条里的同名「图层」按钮）；
//     3) CSS 花括号只数**样式字面量**，不像自用冒烟那样把 `function ensureCss() {`
//        的那个 `{` 也算进去 —— 否则一个多余的 `}` 会把函数括号抵消掉，假绿；
//     4) 断点跨档、收起/展开、竖条可点都用最小 DOM 桩真的跑一遍视图；
//     5) 受保护函数（renderProps/保存/拖动数学）与基线提交逐字节比对。
//
// 用法：node tools/review-ui-layout.cjs [基线提交]
//   基线默认 a133b18（布局重写前的提交）。只读仓库，不写任何文件。
// 退出码：全过 0；有失败 1。
// ═══════════════════════════════════════════════════════════════════════
'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const VIEW_PATH = path.join(ROOT, 'lib', 'ui', 'ui-view.js')
const CANVAS_PATH = path.join(ROOT, 'lib', 'ui', 'ui-canvas.js')
const BASE = process.argv[2] || 'a133b18'

let pass = 0
let fail = 0
const failures = []
const runtimeErrors = []

function ok(cond, msg, detail) {
  if (cond) {
    pass++
    console.log('  ✓ ' + msg)
  } else {
    fail++
    const line = msg + (detail ? '｜' + detail : '')
    failures.push(line)
    console.log('  ✗ ' + msg + (detail ? '  [' + detail + ']' : ''))
  }
}
function eq(actual, expected, msg) {
  ok(actual === expected, msg, '实际=' + JSON.stringify(actual) + ' 期望=' + JSON.stringify(expected))
}
function info(msg) { console.log('  · ' + msg) }
function skip(msg) { console.log('  ⚠ 跳过：' + msg) }
function section(title) { console.log('\n── ' + title + ' ──') }

// ═══════════════════════════════════════════════════════════════════════
// 0. 读取源码
// ═══════════════════════════════════════════════════════════════════════
console.log('══ 独立复核 · UI 话布布局层（tools/review-ui-layout.cjs）══')
if (!fs.existsSync(VIEW_PATH)) {
  console.log('  ✗ 找不到 ' + VIEW_PATH)
  process.exit(1)
}
const rawBuf = fs.readFileSync(VIEW_PATH)
const src = rawBuf.toString('utf8')
const srcSha = crypto.createHash('sha256').update(rawBuf).digest('hex').slice(0, 16)
// 唯一断点常量（如果有）：布局层允许 JS/CSS 共用它，先把值取出来用于解析 CSS 字面量
const WIDE_CONST = (function () {
  const m = /var\s+WIDE_MIN\s*=\s*(\d+)/.exec(src)
  return m ? m[1] : null
})()
console.log('  文件：' + path.relative(ROOT, VIEW_PATH) + '（' + rawBuf.length + ' bytes，' +
  src.split('\n').length + ' 行，sha256:' + srcSha + '）')
console.log('  基线：' + BASE + '（仅用于受保护函数比对）')

// ═══════════════════════════════════════════════════════════════════════
// 1. 最小 DOM 桩（独立实现，只满足视图真正用到的 API）
// ═══════════════════════════════════════════════════════════════════════
function makeStyle() {
  return {
    cssText: '',
    _v: Object.create(null),
    setProperty: function (k, v) { this._v[String(k)] = String(v) },
    getPropertyValue: function (k) { return this._v[String(k)] || '' }
  }
}
function El(tag) {
  this.tagName = String(tag).toUpperCase()
  this.children = []
  this.parentNode = null
  this.attrs = Object.create(null)
  this.id = ''
  this.className = ''
  this._text = ''
  this.listeners = Object.create(null)
  this.style = makeStyle()
  this.clientWidth = 800
  this.clientHeight = 600
  this.offsetWidth = 200
  this.offsetHeight = 40
  this.scrollLeft = 0
  this.scrollTop = 0
  this.value = ''
}
El.prototype.setAttribute = function (k, v) { this.attrs[String(k)] = String(v) }
El.prototype.getAttribute = function (k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null }
El.prototype.removeAttribute = function (k) { delete this.attrs[k] }
El.prototype.appendChild = function (c) { if (!c) return c; c.parentNode = this; this.children.push(c); return c }
El.prototype.removeChild = function (c) { const i = this.children.indexOf(c); if (i >= 0) { this.children.splice(i, 1); c.parentNode = null } }
El.prototype.remove = function () { if (this.parentNode) this.parentNode.removeChild(this) }
El.prototype.addEventListener = function (t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn) }
El.prototype.removeEventListener = function (t, fn) {
  const a = this.listeners[t] || []
  const i = a.indexOf(fn)
  if (i >= 0) a.splice(i, 1)
}
El.prototype.querySelector = function () { return null }
El.prototype.querySelectorAll = function () { return [] }
El.prototype.closest = function () { return null }
El.prototype.focus = function () {}
El.prototype.scrollIntoView = function () {}
El.prototype.click = function () {}
Object.defineProperty(El.prototype, 'textContent', {
  get: function () {
    if (this.children.length) return this.children.map(function (n) { return n.textContent }).join('')
    return this._text
  },
  set: function (v) { this._text = String(v); this.children.length = 0 }
})
Object.defineProperty(El.prototype, 'innerHTML', {
  get: function () { return '' },
  set: function () { this._text = ''; this.children.length = 0 }
})

const doc = {
  createElement: function (t) { return new El(t) },
  createTextNode: function (s) { const e = new El('#text'); e._text = String(s); return e },
  head: new El('head'),
  body: new El('body'),
  documentElement: new El('html')
}
doc.body.style = makeStyle()
doc.getElementById = function (id) {
  const stack = [doc.head, doc.body]
  while (stack.length) {
    const n = stack.pop()
    if (!n) continue
    if (n.id === id || (n.attrs && n.attrs.id === id)) return n
    for (let i = (n.children || []).length - 1; i >= 0; i--) stack.push(n.children[i])
  }
  return null
}

const win = {
  document: doc,
  _listeners: Object.create(null),
  clientWidth: 860,
  addEventListener: function (t, fn) { (this._listeners[t] = this._listeners[t] || []).push(fn) },
  removeEventListener: function (t, fn) {
    const a = this._listeners[t] || []
    const i = a.indexOf(fn)
    if (i >= 0) a.splice(i, 1)
  },
  getComputedStyle: function () { return {} },
  dispatch: function (t, ev) {
    const a = (this._listeners[t] || []).slice()
    a.forEach(function (fn) {
      try { fn(ev || {}) } catch (e) { runtimeErrors.push('window.' + t + ' 监听抛错：' + e.message) }
    })
    return a.length
  }
}
global.document = doc
global.window = win

// 加载真实源码（与生产同一份文件）
const canvasMod = { exports: {} }
new Function('module', 'exports', 'window', fs.readFileSync(CANVAS_PATH, 'utf8'))(canvasMod, canvasMod.exports, win)
win.__ccvUi = canvasMod.exports
const viewMod = { exports: {} }
new Function('module', 'exports', 'window', fs.readFileSync(VIEW_PATH, 'utf8'))(viewMod, viewMod.exports, win)
const VIEW = viewMod.exports

// ═══════════════════════════════════════════════════════════════════════
// 2. 通用工具
// ═══════════════════════════════════════════════════════════════════════
function classesOf(n) {
  const c = (n && n.attrs && n.attrs.class) || (n && n.className) || ''
  return String(c).split(/\s+/).filter(Boolean)
}
function hasClass(n, cls) { return classesOf(n).indexOf(cls) >= 0 }
function walk(root) {
  const out = []
  const stack = [root]
  while (stack.length) {
    const n = stack.pop()
    if (!n) continue
    out.push(n)
    for (let i = (n.children || []).length - 1; i >= 0; i--) stack.push(n.children[i])
  }
  return out
}
function byClass(root, cls) {
  return walk(root).filter(function (n) { return hasClass(n, cls) })[0] || null
}
function allByClass(root, cls) {
  return walk(root).filter(function (n) { return hasClass(n, cls) })
}
function textOf(n) { return n ? String(n.textContent) : '' }
function attrOf(n, k) { return n ? n.getAttribute(k) : null }
function fire(el, type) {
  if (!el) return false
  const ls = (el.listeners && el.listeners[type]) || []
  if (!ls.length) return false
  ls.slice().forEach(function (fn) {
    try {
      fn({ target: el, currentTarget: el, stopPropagation: function () {}, preventDefault: function () {} })
    } catch (e) {
      runtimeErrors.push('点击「' + (textOf(el).trim() || el.tagName) + '」抛错：' + e.message)
    }
  })
  return true
}

const MD = [
  '# 示例',
  '',
  '```ui',
  JSON.stringify({
    screen: 'settings',
    platform: 'web',
    size: [400, 900],
    root: {
      type: 'col', id: 'root',
      children: [{ type: 'button', id: 'save', text: '保存' }]
    }
  }, null, 2),
  '```',
  ''
].join('\n')

const activeMounts = []
function mountAt(width) {
  const host = new El('div')
  host.clientWidth = width
  host.clientHeight = 700
  win.clientWidth = width
  const view = VIEW.mount(host, {
    docs: [{ id: 'a.md', path: 'a.md', title: 'A', md: MD, rev: '1-x' }],
    onSave: function () {}
  })
  const m = { host: host, view: view, root: host.children[0], width: width }
  activeMounts.push(m)
  return m
}
function newMount(width) {
  const m = mountAt(width)
  ok(!!m.root, '宽度 ' + width + 'px 能 mount 出视图根节点')
  return m
}
function setWidth(m, width) {
  m.host.clientWidth = width
  m.width = width
  const n = win.dispatch('resize', {})
  ok(n > 0, '宽度切到 ' + width + 'px 后触发 resize 监听（' + n + ' 个）')
}
function dropMounts() {
  activeMounts.forEach(function (m) { try { m.view.destroy() } catch (_) {} })
  activeMounts.length = 0
}
function header(m) { return byClass(m.root, 'uiv-hd') }
function headerButtons(m) {
  const hd = header(m)
  if (!hd) return []
  return hd.children.filter(function (n) { return n.tagName === 'BUTTON' && hasClass(n, 'uiv-hbtn') })
}
function layersBox(m) { return byClass(m.root, 'uiv-layers') }
function composeBox(m) { return byClass(m.root, 'uiv-compose') }
function strip(m, side) {
  return walk(m.root).filter(function (n) { return hasClass(n, 'uiv-strip') && hasClass(n, side) })[0] || null
}
function foldButton(box) {
  return walk(box).filter(function (n) { return hasClass(n, 'uiv-fold') })[0] || null
}
function clickHeader(m, label) {
  const b = headerButtons(m).filter(function (n) { return textOf(n).trim() === label })[0]
  return b ? fire(b, 'click') : false
}
function selectFirstLayerRow(m) {
  // 用户视角：先点表头「图层」打开抽屉，再点抽屉里的第一条元素
  clickHeader(m, '图层')
  const box = layersBox(m)
  const rows = walk(box).filter(function (n) {
    return hasClass(n, 'uiv-lrow') && (n.listeners.click || []).length > 0
  })
  if (!rows.length) return null
  fire(rows[0], 'click')
  return rows[0]
}

// ═══════════════════════════════════════════════════════════════════════
// 3. CSS 字面量提取与结构分析（只数样式文本，不数 JS 函数括号）
// ═══════════════════════════════════════════════════════════════════════
function extractCss(source) {
  const a = source.indexOf('el.textContent = [')
  const b = source.indexOf("].join('')", a)
  if (a < 0 || b < 0) return null
  const block = source.slice(a, b)
  const startLine = source.slice(0, a).split('\n').length
  const lines = []
  block.split(/\r?\n/).forEach(function (raw, i) {
    const t = raw.trim()
    if (t.charAt(0) !== "'") return
    const q2 = t.lastIndexOf("'")
    if (q2 <= 0) return
    let content = t.slice(1, q2)
    // 允许 CSS 里用 '…' + WIDE_MIN + '…' 拼唯一断点：把常量解析成字面值再分析
    content = content.replace(/' \+\s*([A-Za-z_$][\w$]*)\s*\+\s*'/g, function (all, name) {
      const def = new RegExp('var\\s+' + name + '\\s*=\\s*(\\d+)').exec(source)
      return def ? def[1] : all
    })
    lines.push({ text: content, line: startLine + i })
  })
  return lines
}

function analyzeCss(lines) {
  const css = lines.map(function (l) { return l.text }).join('\n')
  const res = {
    css: css,
    open: 0, close: 0,
    depth: 0, minDepth: 0,
    errors: [],
    orphans: [],
    media: [],
    baseRanges: []
  }
  let depth = 0
  lines.forEach(function (l, idx) {
    const line = l.text
    const o = (line.match(/\{/g) || []).length
    const c = (line.match(/\}/g) || []).length
    res.open += o
    res.close += c
    const trimmed = line.trim()
    // 块外孤立声明：该行开始时深度为 0，却长得像「属性: 值」
    if (depth === 0 && /^[a-z-]+\s*:/.test(trimmed)) {
      res.orphans.push({ line: l.line, text: trimmed.slice(0, 90) })
    }
    depth += o - c
    if (depth < res.minDepth) res.minDepth = depth
    if (depth < 0) {
      res.errors.push('第 ' + l.line + ' 行出现多余的 }（块深度变成负数）')
      depth = 0
    }
  })
  res.depth = depth
  if (res.depth !== 0) res.errors.push('CSS 字面量结束时块深度 = ' + res.depth + '（花括号不配平）')

  // @media 配对 + 断点值
  const re = /@media\s*\(([^)]*)\)\s*\{/g
  let m
  while ((m = re.exec(res.css))) {
    const query = m[1].replace(/\s+/g, ' ').trim()
    let before = 0
    for (let i = 0; i < m.index; i++) {
      if (res.css[i] === '{') before++
      else if (res.css[i] === '}') { if (before > 0) before-- }
    }
    let d = 0
    let closeAt = -1
    for (let i = m.index + m[0].length - 1; i < res.css.length; i++) {
      if (res.css[i] === '{') d++
      else if (res.css[i] === '}') {
        d--
        if (d === 0) { closeAt = i; break }
      }
    }
    if (closeAt < 0) res.errors.push('@media (' + query + ') 没有配对的 }')
    if (before !== 0) res.errors.push('@media (' + query + ') 不在最外层（深度 ' + before + '）')
    res.media.push({ query: query, start: m.index, openEnd: m.index + m[0].length - 1, close: closeAt })
  }
  res.media.forEach(function (b) { res.baseRanges.push([b.start, b.close < 0 ? res.css.length : b.close]) })
  return res
}

function stripRanges(text, ranges) {
  const arr = text.split('')
  ranges.forEach(function (r) {
    for (let i = r[0]; i <= r[1] && i < arr.length; i++) {
      if (arr[i] !== '\n') arr[i] = ' '
    }
  })
  return arr.join('')
}
function parseRules(text) {
  const out = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  let m
  while ((m = re.exec(text))) {
    out.push({
      sel: m[1].trim().replace(/\s+/g, ' '),
      decls: m[2].replace(/\s+/g, ' ').trim(),
      raw: m[0]
    })
  }
  return out
}
function declsOf(rules, sel) {
  return rules.filter(function (r) { return r.sel === sel }).map(function (r) { return r.decls }).join(';')
}
function rulesMatching(rules, re) {
  return rules.filter(function (r) { return re.test(r.sel) })
}

// ═══════════════════════════════════════════════════════════════════════
// 4. 源码结构：CSS 字面量
// ═══════════════════════════════════════════════════════════════════════
section('铁律 3 · CSS 必须闭合（只数样式字面量）')
const cssLines = extractCss(src)
if (!cssLines || cssLines.length < 20) {
  ok(false, '能从 ensureCss 里提取出 CSS 字面量', cssLines ? ('行数=' + cssLines.length) : '未找到 el.textContent = [ ... ].join(\'\')')
} else {
  info('CSS 字面量：' + cssLines.length + ' 行，源码第 ' + cssLines[0].line + '–' +
    cssLines[cssLines.length - 1].line + ' 行')
  const css = analyzeCss(cssLines)
  eq(css.open, css.close, 'CSS 字面量花括号配平（{ ' + css.open + ' / } ' + css.close + '）')
  eq(css.depth, 0, 'CSS 块深度最终归零')
  ok(css.minDepth === 0, 'CSS 解析过程中没有多余的 }（深度从不小于 0）', '最小深度=' + css.minDepth)
  ok(css.orphans.length === 0, '没有「块外孤立声明」',
    css.orphans.map(function (o) { return '第 ' + o.line + ' 行 ' + o.text }).join('；'))
  ok(css.errors.length === 0, '@media/花括号结构无错误', css.errors.join('；'))
  eq(css.media.length > 0, true, 'CSS 里有 @media 块（' + css.media.length + ' 个）')
  const queries = css.media.map(function (b) { return b.query })
  const uniqueQueries = queries.filter(function (q, i) { return queries.indexOf(q) === i })
  eq(uniqueQueries.length, 1, '断点唯一（' + JSON.stringify(uniqueQueries) + '）')
  eq(uniqueQueries[0], 'min-width:1000px', '@media 断点就是 1000px')
  const mediaBodies = css.media.map(function (b) {
    return b.close < 0 ? '' : css.css.slice(b.openEnd + 1, b.close)
  })
  const mediaRules = [].concat.apply([], mediaBodies.map(parseRules))
  const baseCss = stripRanges(css.css, css.baseRanges)
  const baseRules = parseRules(baseCss)

  // 显隐只走 data-on
  ok(/\.uiv-layers\[data-on="0"\]\s*\{[^}]*display\s*:\s*none/.test(css.css),
    '图层栏用 [data-on="0"]{display:none} 隐藏')
  ok(/\.uiv-compose\[data-on="1"\]\s*\{[^}]*display\s*:\s*block/.test(css.css),
    '属性栏用 [data-on="1"]{display:block} 显示')
  ok(!/max-height\s*:\s*0\b/.test(css.css), '没有再用 max-height:0 控制可见性')
  const varDeclLines = css.css.split('\n').filter(function (l) { return l.indexOf('--uiv-') >= 0 })
  ok(varDeclLines.every(function (l) { return /grid-template-columns/.test(l) }),
    '--uiv-* 变量只用于宽栏列宽（grid-template-columns）',
    varDeclLines.filter(function (l) { return !/grid-template-columns/.test(l) }).join(' | '))

  // ── 铁律 1 ──
  section('铁律 1 · 入口必须与列宽无关（表头 flex 行里的按钮）')
  ok(/display\s*:\s*flex/.test(declsOf(baseRules, '[data-ccv-uiv] .uiv-hd')),
    '表头 .uiv-hd 是 flex 行')
  ok(/flex\s*:\s*0 0 auto/.test(declsOf(baseRules, '[data-ccv-uiv] .uiv-hbtn')),
    '表头按钮 .uiv-hbtn 是 flex:0 0 auto（不会被挤成 0 宽）')
  const hbtnRules = rulesMatching(baseRules.concat(mediaRules), /\.uiv-hbtn\b/)
  ok(!hbtnRules.some(function (r) {
    return /display\s*:\s*none|visibility\s*:\s*hidden|width\s*:\s*0(px)?(\s|;|$)/.test(r.decls)
  }), '没有任何规则把 .uiv-hbtn 隐藏/压成 0 宽',
    hbtnRules.filter(function (r) {
      return /display\s*:\s*none|visibility\s*:\s*hidden|width\s*:\s*0(px)?(\s|;|$)/.test(r.decls)
    }).map(function (r) { return r.sel + '{' + r.decls + '}' }).join(' | '))

  // ── 铁律 2 ──
  section('铁律 2 · 属性栏位置不许变（宽栏右侧第 3 列 / 窄栏底部一条）')
  const baseCompose = declsOf(baseRules, '[data-ccv-uiv] .uiv-compose')
  ok(/position\s*:\s*sticky/.test(baseCompose) && /bottom\s*:\s*0/.test(baseCompose),
    '窄栏属性栏仍是底部一条（position:sticky;bottom:0）',
    baseCompose.slice(0, 120))
  ok(!/position\s*:\s*(absolute|fixed)/.test(baseCompose), '窄栏属性栏不是绝对定位浮层')
  const mediaCompose = declsOf(mediaRules, '[data-ccv-uiv] .uiv-compose')
  ok(/grid-area\s*:\s*compose/.test(mediaCompose), '宽栏属性栏是网格第 3 列（grid-area:compose）')
  const mediaRoot = declsOf(mediaRules, '[data-ccv-uiv]')
  ok(/grid-template-areas\s*:[^;]*"layers stage compose"/.test(mediaRoot),
    '宽栏列顺序为 layers / stage / compose')
  const composeAll = rulesMatching(baseRules.concat(mediaRules), /\.uiv-compose\b/)
  ok(!composeAll.some(function (r) { return /position\s*:\s*(absolute|fixed)/.test(r.decls) }),
    '属性栏在所有断点都不是绝对/固定定位（没有改成浮动框/弹窗/右下角）',
    composeAll.filter(function (r) { return /position\s*:\s*(absolute|fixed)/.test(r.decls) })
      .map(function (r) { return r.sel + '{' + r.decls + '}' }).join(' | '))
  ok(!composeAll.some(function (r) { return /(^|;)\s*right\s*:/.test(r.decls) }),
    '属性栏没有被 right: 挪到右边浮层')

  // ── 规格 §2/§3 结构 ──
  section('规格 §2 · 结构（窄栏抽屉 / 宽栏三栏 / 竖条只在宽栏）')
  const baseLayers = declsOf(baseRules, '[data-ccv-uiv] .uiv-layers')
  ok(/position\s*:\s*absolute/.test(baseLayers), '窄栏图层栏是 absolute 左抽屉',
    baseLayers.slice(0, 120))
  const mediaLayers = declsOf(mediaRules, '[data-ccv-uiv] .uiv-layers')
  ok(/grid-area\s*:\s*layers/.test(mediaLayers), '宽栏图层栏回到第 1 列（grid-area:layers）')
  const stripRules = rulesMatching(baseRules.concat(mediaRules), /\.uiv-strip\b/)
  const stripShow = stripRules.filter(function (r) { return /display\s*:\s*flex/.test(r.decls) })
  ok(stripShow.length > 0 && stripShow.every(function (r) { return /\[data-on="1"\]/.test(r.sel) }),
    '竖条显示由 [data-on="1"] 控制（不是无条件显示）',
    stripShow.map(function (r) { return r.sel + '{' + r.decls + '}' }).join(' | '))
  ok(stripRules.every(function (r) { return !/position\s*:\s*(absolute|fixed)/.test(r.decls) }),
    '竖条不是绝对定位浮层')
  ok(/min-width\s*:\s*14px|width\s*:\s*14px/.test(declsOf(baseRules, '[data-ccv-uiv] .uiv-strip')),
    '竖条宽度按 14px 设计（width/min-width:14px）')
  ok(mediaRules.some(function (r) {
    return /\.uiv-strip\.l/.test(r.sel) && /grid-area\s*:\s*layers/.test(r.decls)
  }), '宽栏左竖条占图层列（grid-area:layers）')
  ok(mediaRules.some(function (r) {
    return /\.uiv-strip\.r/.test(r.sel) && /grid-area\s*:\s*compose/.test(r.decls)
  }), '宽栏右竖条占属性列（grid-area:compose）')
}

// ═══════════════════════════════════════════════════════════════════════
// 5. 源码静态检查：断点一致性 / 顺序依赖 / CRLF / 受保护函数
// ═══════════════════════════════════════════════════════════════════════
section('规格 §3 · 断点一致性（JS isWide ↔ CSS @media）')
const isWideLine = (/function\s+isWide\s*\(\)\s*\{([^\n]*)\}/.exec(src) || [])[1] || ''
ok(isWideLine.length > 0, '能找到 isWide() 实现', isWideLine.slice(0, 110))
const thresholdM = /clientWidth\s*>=\s*(WIDE_MIN|\d+)/.exec(isWideLine)
const jsThreshold = thresholdM ? (thresholdM[1] === 'WIDE_MIN' ? WIDE_CONST : thresholdM[1]) : null
eq(jsThreshold, '1000', 'JS isWide 阈值解析为 1000')
if (WIDE_CONST) {
  eq(WIDE_CONST, '1000', '唯一断点常量 WIDE_MIN = 1000')
  ok(src.indexOf("@media (min-width:' + WIDE_MIN + 'px){") >= 0,
    'CSS @media 与 JS 共用同一个 WIDE_MIN（单一事实来源，改一处两边一起变）')
}

section('铁律 4 · 不依赖元素顺序 / 不先 append 后定义')
const layoutDefs = [
  ['var hbtnLayers =', 'hd.appendChild(hbtnLayers)'],
  ['var hbtnProps =', 'hd.appendChild(hbtnProps)'],
  ['var compose =', 'root.appendChild(compose)'],
  ['var layerBox =', 'root.appendChild(layerBox)'],
  ['var stage =', 'root.appendChild(stage)'],
  ['var leftStrip =', 'root.appendChild(leftStrip)'],
  ['var rightStrip =', 'root.appendChild(rightStrip)'],
  ['var hd =', 'root.appendChild(hd)']
]
const orderBad = []
layoutDefs.forEach(function (pair) {
  const d = src.indexOf(pair[0])
  const u = src.indexOf(pair[1])
  if (d < 0 || u < 0 || d > u) orderBad.push(pair[0].replace('var ', '') + ' 定义@' + d + ' 使用@' + u)
})
eq(orderBad.length, 0, '8 个布局元素都先定义后 append', orderBad.join('；'))

const varDecls = Object.create(null)
let mm
const varRe = /var\s+([A-Za-z_$][\w$]*)\s*=/g
while ((mm = varRe.exec(src))) { if (!(mm[1] in varDecls)) varDecls[mm[1]] = mm.index }
const appendBad = []
const appRe = /\.appendChild\(\s*([A-Za-z_$][\w$]*)\s*\)/g
while ((mm = appRe.exec(src))) {
  const name = mm[1]
  if (name in varDecls && varDecls[name] > mm.index) appendBad.push(name + ' @' + mm.index + ' < 定义 @' + varDecls[name])
}
eq(appendBad.length, 0, '没有先 appendChild 后 var 定义', appendBad.join('；'))
ok(!/\.children\s*\[/.test(src), '视图代码不靠 children[n] 下标依赖元素顺序')

section('铁律 5 · CRLF')
const crlf = (src.match(/\r\n/g) || []).length
const totalLines = src.split('\n').length - 1
const bareLf = totalLines - crlf
eq(bareLf, 0, '没有裸 LF（全部 ' + crlf + ' 行使用 CRLF）')

section('规格 §5 · 不许动的部分（与基线 ' + BASE + ' 比对）')
function git(args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
  } catch (e) { return null }
}
function extractByIndent(source, name) {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const openRe = new RegExp('^    (?:function\\s+' + name + '\\s*\\(|var\\s+' + name + '\\s*=\\s*function\\b)')
  const start = lines.findIndex(function (l) { return openRe.test(l) })
  if (start < 0) return null
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i] === '    }') return lines.slice(start, i + 1).join('\n')
  }
  return null
}
const baseSrc = git(['show', BASE + ':lib/ui/ui-view.js'])
if (!baseSrc) {
  skip('取不到基线提交 ' + BASE + ' 的 ui-view.js（可能被 amend/清理），受保护函数比对跳过')
} else {
  const protectedFns = ['renderProps', 'setMd', 'replaceBlockSafe', 'setSaveState', 'forceSave', 'onKeySave', 'onDragMove', 'onDragUp', 'applyPin']
  protectedFns.forEach(function (name) {
    const a = extractByIndent(baseSrc, name)
    const b = extractByIndent(src, name)
    if (!a || !b) return ok(false, '受保护函数 ' + name + ' 在基线/当前版本里存在', '基线=' + !!a + ' 当前=' + !!b)
    ok(a === b, '受保护函数 ' + name + ' 与基线逐字节一致')
  })
  const changed = git(['diff', '--name-only', BASE, '--', 'lib/ui/ui-canvas.js', 'lib/client.js'])
  eq((changed || '').trim(), '', '渲染器/客户端文件未被改动（ui-canvas.js、client.js）')
}

// ═══════════════════════════════════════════════════════════════════════
// 6. 用户视角 · 三种状态
// ═══════════════════════════════════════════════════════════════════════
const CSS = cssLines ? analyzeCss(cssLines) : null

section('状态 1 · 窄栏 860（无选中）')
try {
  const m = newMount(860)
  const hd = header(m)
  ok(!!hd, '表头 .uiv-hd 存在')
  const btns = headerButtons(m)
  eq(btns.length, 2, '表头恰好两个 .uiv-hbtn 按钮')
  eq(btns.map(function (b) { return textOf(b).trim() }).join('|'), '图层|属性', '按钮文字与顺序为「图层」「属性」')
  ok(btns.every(function (b) { return b.parentNode === hd }), '两个按钮是表头 flex 行的直接子元素')
  const hdOrder = hd.children.map(function (n) {
    if (n.tagName === 'BUTTON' && hasClass(n, 'uiv-hbtn')) return textOf(n).trim()
    if (hasClass(n, 'uiv-zoom')) return 'zoom'
    if (n.tagName === 'B') return 'title'
    if (hasClass(n, 'sub')) return 'sub'
    if (hasClass(n, 'uiv-ver')) return 'ver'
    return n.tagName.toLowerCase()
  })
  eq(hdOrder.slice(0, 3).join('|'), 'title|图层|属性', '表头顺序：标题 + 图层/属性按钮…')

  const rootChildren = m.root.children.map(function (n) { return classesOf(n).join('.') })
  eq(rootChildren.length, 8, '根节点 8 个布局子元素（hd/chips/layers/strip/stage/strip/compose/todo）')
  info('根子元素顺序：' + rootChildren.join(' → '))
  const expected = ['uiv-hd', 'uiv-chips', 'uiv-layers', 'uiv-strip.l', 'uiv-stage', 'uiv-strip.r', 'uiv-compose', 'uiv-todo']
  eq(rootChildren.join('|'), expected.join('|'), '根子元素顺序与规格 §2 一致')
  const dupLayerEntry = walk(hd).filter(function (n) {
    return n.tagName === 'BUTTON' && textOf(n).trim() === '图层'
  })
  info('表头区域名为「图层」的按钮共 ' + dupLayerEntry.length + ' 个' +
    (dupLayerEntry.length > 1 ? '（缩放条里还有一个同名入口，属重复入口）' : ''))
  const layerHidden = attrOf(layersBox(m), 'data-on')
  ok(layerHidden !== '1', '窄栏默认图层抽屉关闭（data-on 不是 1）', 'data-on=' + JSON.stringify(layerHidden))
  const composeHidden = attrOf(composeBox(m), 'data-on')
  ok(composeHidden !== '1', '窄栏未选中时属性栏不占位（data-on 不是 1）', 'data-on=' + JSON.stringify(composeHidden))
  const narrowLStrip = strip(m, 'l')
  const narrowRStrip = strip(m, 'r')
  ok(!!narrowLStrip && attrOf(narrowLStrip, 'data-on') !== '1',
    '窄栏不显示左竖条（竖条仅宽栏，spec §2）', 'data-on=' + (narrowLStrip ? attrOf(narrowLStrip, 'data-on') : '无元素'))
  ok(!!narrowRStrip && attrOf(narrowRStrip, 'data-on') !== '1',
    '窄栏不显示右竖条（入口只靠表头按钮）', 'data-on=' + (narrowRStrip ? attrOf(narrowRStrip, 'data-on') : '无元素'))

  ok(fire(headerButtons(m)[0], 'click'), '点表头「图层」按钮')
  eq(attrOf(layersBox(m), 'data-on'), '1', '点「图层」后 .uiv-layers 的 data-on 变 1')
  ok(allByClass(layersBox(m), 'uiv-lrow').length > 0, '抽屉打开后能看到图层条目')
  const layerFold = foldButton(layersBox(m))
  ok(!!layerFold, '图层抽屉栏头有「收起」按钮')
  if (layerFold) {
    fire(layerFold, 'click')
    eq(attrOf(layersBox(m), 'data-on'), '0', '点抽屉「收起」可关掉图层栏')
  }

  ok(fire(headerButtons(m)[1], 'click'), '点表头「属性」按钮')
  eq(attrOf(composeBox(m), 'data-on'), '1', '点「属性」后 .uiv-compose 的 data-on 变 1')
  ok(walk(composeBox(m)).some(function (n) { return /先在预览里点一个元素/.test(textOf(n)) }),
    '未选中时打开属性栏有「先选元素」的提示（不是一片空白）')
  const fold = foldButton(composeBox(m))
  ok(!!fold, '属性栏栏头有「收起」按钮')
  if (fold) {
    fire(fold, 'click')
    const foldedState = attrOf(composeBox(m), 'data-on')
    ok(foldedState !== '1', '点「收起」后属性栏让位（data-on 不是 1）', 'data-on=' + JSON.stringify(foldedState))
    fire(headerButtons(m)[1], 'click')
    eq(attrOf(composeBox(m), 'data-on'), '1', '表头「属性」可再次打开')
  }

  // 入口与列宽无关的运行时侧证：把两个列宽变量压成 0，按钮照样能用
  const m2 = newMount(320)
  const b2 = headerButtons(m2)
  eq(b2.length, 2, '320px 极窄栏仍有两个表头按钮')
  m2.root.style.setProperty('--uiv-lw', '0px')
  m2.root.style.setProperty('--uiv-rw', '0px')
  fire(b2[0], 'click')
  eq(attrOf(layersBox(m2), 'data-on'), '1', '两列宽压成 0px 后「图层」按钮仍能打开抽屉（入口不依赖列宽）')
} catch (e) {
  ok(false, '窄栏无选中状态执行异常', e.message)
} finally { dropMounts() }

section('状态 2 · 窄栏 860（有选中）')
try {
  const m = newMount(860)
  const row = selectFirstLayerRow(m)
  ok(!!row, '能从图层栏点中一个元素')
  const compose = composeBox(m)
  eq(attrOf(compose, 'data-on'), '1', '窄栏选中元素后属性栏自动出现在底部（没有手点「属性」）')
  const who = walk(compose).filter(function (n) { return hasClass(n, 'who') })[0]
  ok(!!who && textOf(who).trim().length > 0, '属性栏显示选中的元素路径：' + (who ? textOf(who).trim() : '（无）'))
  const who1 = who ? textOf(who) : ''
  eq(attrOf(layersBox(m), 'data-on'), '1', '选中元素后图层抽屉保持打开')
  const fold = foldButton(compose)
  ok(!!fold, '选中态属性栏有「收起」')
  if (fold) {
    fire(fold, 'click')
    const folded2 = attrOf(compose, 'data-on')
    ok(folded2 !== '1', '选中态点「收起」可关掉底部属性栏', 'data-on=' + JSON.stringify(folded2))
    fire(headerButtons(m)[1], 'click')
    eq(attrOf(compose, 'data-on'), '1', '表头「属性」可重新打开')
    const who2 = walk(compose).filter(function (n) { return hasClass(n, 'who') })[0]
    eq(who2 ? textOf(who2) : null, who1, '重新打开后仍是同一个选中元素（选中态没丢）')
  }
  const layerFold2 = foldButton(layersBox(m))
  ok(!!layerFold2, '选中态图层抽屉栏头有「收起」')
  if (layerFold2) {
    fire(layerFold2, 'click')
    eq(attrOf(layersBox(m), 'data-on'), '0', '选中态下点抽屉「收起」可关掉图层栏')
    eq(attrOf(compose, 'data-on'), '1', '关掉图层栏不影响已选中的属性栏')
  }
} catch (e) {
  ok(false, '窄栏有选中状态执行异常', e.message)
} finally { dropMounts() }

section('状态 3 · 宽栏 1200（三栏 / 两栏可收起 / 14px 竖条）')
try {
  const m = newMount(1200)
  const root = m.root
  eq(attrOf(root, 'data-lfold'), '0', '宽栏默认左栏展开')
  eq(attrOf(root, 'data-rfold'), '0', '宽栏默认右栏展开')
  eq(root.style.getPropertyValue('--uiv-lw'), '200px', '宽栏左列宽 200px')
  eq(root.style.getPropertyValue('--uiv-rw'), '280px', '宽栏右列宽 280px')
  eq(attrOf(layersBox(m), 'data-on'), '1', '宽栏图层栏常显')
  eq(attrOf(composeBox(m), 'data-on'), '1', '宽栏属性栏常显')
  ok(!!foldButton(layersBox(m)), '宽栏图层栏头有「收起」')
  ok(!!foldButton(composeBox(m)), '宽栏属性栏头有「收起」')
  ok(attrOf(strip(m, 'l'), 'data-on') !== '1', '宽栏展开时左竖条不显示')
  ok(attrOf(strip(m, 'r'), 'data-on') !== '1', '宽栏展开时右竖条不显示')

  // 情况 A：左栏收起 → 14px 竖条 → 点竖条展开
  fire(foldButton(layersBox(m)), 'click')
  eq(attrOf(root, 'data-lfold'), '1', '左栏收起后 data-lfold="1"')
  eq(root.style.getPropertyValue('--uiv-lw'), '14px', '左栏收起后列宽变 14px')
  eq(attrOf(layersBox(m), 'data-on'), '0', '左栏收起后图层栏让位')
  const sl = strip(m, 'l')
  ok(!!sl, '左栏收起后渲染出 .uiv-strip.l')
  eq(attrOf(sl, 'data-on'), '1', '左栏收起后左竖条 data-on="1"（真能看见）')
  ok(sl && (sl.listeners.click || []).length > 0, '左竖条可点击')
  fire(sl, 'click')
  eq(attrOf(root, 'data-lfold'), '0', '点左竖条后左栏展开')
  eq(root.style.getPropertyValue('--uiv-lw'), '200px', '展开后列宽回到 200px')
  eq(attrOf(layersBox(m), 'data-on'), '1', '展开后图层栏恢复显示')
  ok(attrOf(sl, 'data-on') !== '1', '展开后左竖条隐藏')

  // 情况 B：右栏收起 → 14px 竖条 → 点竖条展开
  fire(foldButton(composeBox(m)), 'click')
  eq(attrOf(root, 'data-rfold'), '1', '右栏收起后 data-rfold="1"')
  eq(root.style.getPropertyValue('--uiv-rw'), '14px', '右栏收起后列宽变 14px')
  eq(attrOf(root, 'data-rstrip'), '1', '右栏收起后 data-rstrip="1"')
  ok(attrOf(composeBox(m), 'data-on') !== '1', '右栏收起后属性栏让位')
  const sr = strip(m, 'r')
  ok(!!sr, '右栏收起后渲染出 .uiv-strip.r')
  eq(attrOf(sr, 'data-on'), '1', '右栏收起后右竖条 data-on="1"（真能看见）')
  ok(sr && (sr.listeners.click || []).length > 0, '右竖条可点击')
  fire(sr, 'click')
  eq(attrOf(root, 'data-rfold'), '0', '点右竖条后右栏展开')
  eq(root.style.getPropertyValue('--uiv-rw'), '280px', '展开后列宽回到 280px')
  eq(attrOf(composeBox(m), 'data-on'), '1', '展开后属性栏恢复显示')
  ok(attrOf(sr, 'data-on') !== '1', '展开后右竖条隐藏')

  // 情况 C：左右同时收起 → 两根 14px 竖条 → 分别点开
  const m2 = newMount(1200)
  fire(foldButton(layersBox(m2)), 'click')
  fire(foldButton(composeBox(m2)), 'click')
  eq(attrOf(m2.root, 'data-lfold') + '/' + attrOf(m2.root, 'data-rfold'), '1/1', '左右栏可同时收起')
  eq(m2.root.style.getPropertyValue('--uiv-lw') + '/' + m2.root.style.getPropertyValue('--uiv-rw'),
    '14px/14px', '同时收起时两根竖条都占 14px')
  ok(!!strip(m2, 'l') && !!strip(m2, 'r'), '同时收起时两根竖条都在')
  eq(attrOf(strip(m2, 'l'), 'data-on') + '/' + attrOf(strip(m2, 'r'), 'data-on'), '1/1',
    '同时收起时两根竖条都显示')
  fire(strip(m2, 'l'), 'click')
  fire(strip(m2, 'r'), 'click')
  eq(m2.root.style.getPropertyValue('--uiv-lw') + '/' + m2.root.style.getPropertyValue('--uiv-rw'),
    '200px/280px', '点两根竖条后左右栏都恢复展开')

  // 断点边界 1000 必须与 CSS 一致：>=1000 就是宽栏
  const mEdge = newMount(1000)
  eq(attrOf(mEdge.root, 'data-lfold'), '0', '1000px 边界按宽栏处理（左栏默认展开）')
  const mEdge2 = newMount(999)
  eq(attrOf(mEdge2.root, 'data-lfold'), '1', '999px 按窄栏处理（左栏默认收起）')
} catch (e) {
  ok(false, '宽栏状态执行异常', e.message)
} finally { dropMounts() }

section('规格 §3 · 跨断点回到默认收起状态')
try {
  const m = newMount(1200)
  fire(foldButton(layersBox(m)), 'click')
  fire(foldButton(composeBox(m)), 'click')
  eq(attrOf(m.root, 'data-lfold') + '/' + attrOf(m.root, 'data-rfold'), '1/1', '先手动收起左右两栏')
  setWidth(m, 860)
  eq(attrOf(m.root, 'data-lfold'), '1', '跨到窄栏：左栏默认收起')
  eq(attrOf(m.root, 'data-rfold'), '0', '跨到窄栏：手动折叠被清空（右栏回默认）')
  eq(m.root.style.getPropertyValue('--uiv-lw'), '14px', '跨到窄栏：左列 14px')
  eq(attrOf(m.root, 'data-rstrip'), '1', '跨到窄栏且无选中：右侧留入口')
  ok(attrOf(layersBox(m), 'data-on') !== '1', '跨到窄栏：图层抽屉不占位')
  setWidth(m, 1200)
  eq(attrOf(m.root, 'data-lfold'), '0', '跨回宽栏：左栏默认展开')
  eq(attrOf(m.root, 'data-rfold'), '0', '跨回宽栏：右栏默认展开')
  eq(m.root.style.getPropertyValue('--uiv-lw') + '/' + m.root.style.getPropertyValue('--uiv-rw'),
    '200px/280px', '跨回宽栏：列宽回到 200/280')
  eq(attrOf(m.root, 'data-rstrip'), '0', '跨回宽栏：不再需要额外入口竖条')

  const m2 = newMount(860)
  fire(headerButtons(m2)[0], 'click')
  eq(attrOf(m2.root, 'data-lfold'), '0', '窄栏手动打开抽屉')
  setWidth(m2, 1200)
  eq(attrOf(m2.root, 'data-lfold'), '0', '跨到宽栏后左栏是展开（默认，不是残留状态）')
} catch (e) {
  ok(false, '跨断点执行异常', e.message)
} finally { dropMounts() }

// ═══════════════════════════════════════════════════════════════════════
// 7. 汇总
// ═══════════════════════════════════════════════════════════════════════
section('运行时异常')
eq(runtimeErrors.length, 0, '点击/布局过程中没有未捕获异常', runtimeErrors.slice(0, 4).join('；'))

section('复核汇总')
console.log('  通过 ' + pass + ' 项，失败 ' + fail + ' 项')
if (failures.length) {
  console.log('\n  失败清单：')
  failures.forEach(function (f, i) { console.log('    ' + (i + 1) + '. ' + f) })
  console.log('\n  结论：不通过（有阻塞项，见上）')
} else {
  console.log('\n  结论：全部通过')
}
process.exit(fail ? 1 : 0)
