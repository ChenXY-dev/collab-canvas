#!/usr/bin/env node
// 客户端三分 · 验收断言（docs/CLIENT-SPLIT-PLAN.md 第 8 节）
//
// 为什么要有这份测试：
//   客户端拆成「壳 + 两个功能」之后，最危险的失败是**静默的**：
//     · 功能代码被塞进壳里 → 删掉功能时壳编译不过（等于没拆）
//     · 壳还在引用功能符号 → 删掉功能后白屏
//     · 两个功能互相引用 → 删一个另一个跟着挂
//     · 降级构建（少了 UI 话布）装不起来 → "删掉功能仍能启动"只是口号
//   所以这里用静态断言 + 假 window 真装载，把上面四件事都变成"当场红"。
//
// 断言（对应计划第 8 节）：
//   1. 包装唯一：__ModuleLoader__.load( / exports.apply = apply 各恰好 1 次
//   2. 壳不含功能符号：00-core / 10-kit / 20-shell 里没有功能专有标识符
//   3. 功能互不引用：doc-canvas 不碰 UI 话布、ui-canvas-v2 不碰文档符号
//   4. 降级可运行：assemble({exclude:[ui]}) 后 apply 成功、首页只有 1 张卡、views.ui 为 undefined
//   5. hook 数量钉死：CcvFeatureTab 3 个、CcvUiCanvasV2View 4 个，且都在首个 return 之前
'use strict'
const fs = require('fs')
const path = require('path')
const { assemble, PARTS } = require('./lib/client-assemble.cjs')

const ROOT = path.join(__dirname, '..')
let pass = 0
let fail = 0
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); return }
  fail++
  console.log('  ✗ ' + name + (extra ? '\n      ' + extra : ''))
}
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n')
}
function countOf(hay, needle) {
  return hay.split(needle).length - 1
}

/* ══════════════════════════════════════════════════════════════════════
   1. 包装唯一
   ══════════════════════════════════════════════════════════════════════ */
console.log('\n══ 1. 模块包装唯一 ══')
const full = assemble()
ok('零件清单 = 计划里的 5 个', full.parts.length === 5 && full.parts.every(function (p, i) { return p === PARTS[i] }),
  '实际：' + full.parts.join(' → '))
ok('__ModuleLoader__.load( 恰好 1 次', countOf(full.source, '__ModuleLoader__.load(') === 1,
  '出现 ' + countOf(full.source, '__ModuleLoader__.load(') + ' 次')
ok('exports.apply = apply 恰好 1 次', countOf(full.source, 'exports.apply = apply') === 1)
ok('exports.inject = inject 恰好 1 次', countOf(full.source, 'exports.inject = inject') === 1)
PARTS.forEach(function (p) {
  ok(p + ' 里没有模块包装（包装只许在构建器里）', read(p).indexOf('__ModuleLoader__.load') < 0)
})

/* ══════════════════════════════════════════════════════════════════════
   2. 壳不含功能符号
   ══════════════════════════════════════════════════════════════════════ */
console.log('\n══ 2. 壳里不许出现功能符号 ══')
const SHELL_FORBIDDEN = ['CcvUiCanvasV2View', 'docRev', 'htmlToMd', 'mdToHtml', 'draftSet']
;['src/client/00-core.js', 'src/client/10-kit.js', 'src/client/20-shell.js'].forEach(function (rel) {
  const code = read(rel)
  const found = SHELL_FORBIDDEN.filter(function (k) { return code.indexOf(k) >= 0 })
  ok(rel + ' 不含 ' + SHELL_FORBIDDEN.join('/'), found.length === 0, '发现：' + found.join(', '))
})

/* ══════════════════════════════════════════════════════════════════════
   3. 功能互不引用
   ══════════════════════════════════════════════════════════════════════ */
console.log('\n══ 3. 功能互不引用 ══')
const DOC_FORBIDDEN = ['CcvUiCanvasV2View', 'docRev', '/api/canvas/ui']
const UI_FORBIDDEN = ['htmlToMd', 'mdToHtml', 'draftSet', 'ccvOpenDoc', 'CcvRow', 'ccvFetchGroups']
const docCode = read('src/client/features/doc-canvas.js')
const uiCode = read('src/client/features/ui-canvas-v2.js')
const docFound = DOC_FORBIDDEN.filter(function (k) { return docCode.indexOf(k) >= 0 })
ok('doc-canvas 不碰 UI 话布（' + DOC_FORBIDDEN.join('/') + '）', docFound.length === 0, '发现：' + docFound.join(', '))
const uiFound = UI_FORBIDDEN.filter(function (k) { return uiCode.indexOf(k) >= 0 })
ok('ui-canvas-v2 不碰文档符号（' + UI_FORBIDDEN.join('/') + '）', uiFound.length === 0, '发现：' + uiFound.join(', '))

/* ══════════════════════════════════════════════════════════════════════
   4. 降级构建可运行（假 window 真装载）
   ══════════════════════════════════════════════════════════════════════ */
console.log('\n══ 4. 降级构建（去掉 UI 话布）仍能启动 ══')

function makeReact() {
  function C(props) { this.props = props || {}; this.state = {} }
  C.prototype.setState = function () {}
  C.prototype.render = function () { return null }
  const React = {
    createElement: function (type, props) {
      return {
        type: type,
        props: props || {},
        children: Array.prototype.slice.call(arguments, 2),
      }
    },
    useState: function (init) {
      const v = typeof init === 'function' ? init() : init
      return [v, function () {}]
    },
    useEffect: function () {},
    useLayoutEffect: function () {},
    useRef: function (init) { return { current: init } },
    useMemo: function (fn) { return fn() },
    useCallback: function (fn) { return fn },
    useContext: function () { return {} },
    useReducer: function (r, init) { return [init, function () {}] },
    useImperativeHandle: function () {},
    Fragment: 'Fragment',
    Component: C,
  }
  React.default = React
  return React
}

function makeWindow() {
  const el = function () {
    return {
      style: {}, classList: { add() {}, remove() {}, contains() { return false } },
      appendChild() {}, removeChild() {}, remove() {}, setAttribute() {}, getAttribute() { return null },
      addEventListener() {}, removeEventListener() {}, querySelector() { return null },
      querySelectorAll() { return [] }, getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0 } },
      clientWidth: 800, clientHeight: 600, scrollTop: 0, scrollLeft: 0,
      innerHTML: '', textContent: '', children: [], childNodes: [],
      focus() {}, blur() {}, click() {}, cloneNode() { return el() }, contains() { return false },
    }
  }
  const head = { appendChild() {}, removeChild() {}, querySelector() { return null }, querySelectorAll() { return [] } }
  const w = {
    __ccvCtx: null,
    __ccvSessionId: 'session-split-test',
    __ccvLogic: null,
    __ccvKit: {},
    location: { href: 'http://127.0.0.1:3080/', search: '', hash: '' },
    navigator: { userAgent: 'node-split', clipboard: { writeText() { return Promise.resolve() } } },
    document: {
      head: head, body: el(), documentElement: el(),
      createElement() { return el() }, createTextNode() { return el() },
      getElementById() { return null }, querySelector() { return null }, querySelectorAll() { return [] },
      addEventListener() {}, removeEventListener() {},
      execCommand() { return true }, getSelection() { return { rangeCount: 0, removeAllRanges() {}, addRange() {} } },
    },
    addEventListener() {}, removeEventListener() {},
    fetch: function () { return Promise.resolve({ ok: false, status: 0, text: function () { return Promise.resolve('') }, json: function () { return Promise.resolve({}) } }) },
    setTimeout: function () { return 0 },
    clearTimeout() {}, setInterval() { return 0 }, clearInterval() {},
    requestAnimationFrame() { return 0 }, cancelAnimationFrame() {},
    getComputedStyle() { return { paddingLeft: '0px', paddingRight: '0px' } },
    localStorage: { getItem() { return null }, setItem() {}, removeItem() {} },
    matchMedia() { return { matches: false, addEventListener() {} } },
    console: console,
  }
  w.window = w
  return w
}

// 装载一份客户端源码，返回 { mod, win, captured, ctxStub, registered }
function loadClient(source) {
  const win = makeWindow()
  let captured = null
  win.__ModuleLoader__ = { load: function (def) { captured = def } }
  const React = makeReact()
  const fakeRequire = function (name) { return name === 'react' ? React : {} }
  const fn = new Function('window', 'document', 'navigator', 'localStorage', 'fetch',
    'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame',
    'cancelAnimationFrame', 'getComputedStyle', 'console', 'globalThis', source)
  fn(win, win.document, win.navigator, win.localStorage, win.fetch,
    win.setTimeout, win.clearTimeout, win.setInterval, win.clearInterval,
    win.requestAnimationFrame, win.cancelAnimationFrame, win.getComputedStyle, console, win)
  if (!captured) throw new Error('__ModuleLoader__.load 没被调用')

  const registered = []
  const ctxStub = {
    slots: {
      registerTab: function (def, comp) { registered.push({ def: def, component: comp }); return { dispose() {} } },
      register: function (def, comp) { registered.push({ def: def, component: comp }); return { dispose() {} } },
      inject: function (name, cb) { if (typeof cb === 'function') cb(); return { dispose() {} } },
      effect: function (cb) { try { cb({}) } catch (_) {} return { dispose() {} } },
    },
    sessions: {
      list: { getSnapshot: function () { return { byId: { 'session-split-test': { displayTitle: '拆分验收会话' } } } } },
    },
    sidebarRight: { openResource: function () {} },
    logger: { info() {}, warn() {}, error() {} },
    on: function () { return function () {} },
    effect: function (cb) { try { cb({}) } catch (_) {} return { dispose() {} } },
    plugin: function () { return { dispose() {} } },
    tools: { register: function () { return { dispose() {} } } },
    model: { register() {} },
    command: { register() { return { dispose() {} } } },
    lifecycle: { on() { return function () {} } },
  }
  return { mod: captured.factory(fakeRequire), win: win, captured: captured, ctxStub: ctxStub, registered: registered }
}

// 递归收集元素树里所有"首页卡片"（h(CcvEntry, { entry }) 的节点）
//   ⚠️ 假 React 的 createElement 不会执行组件 —— 函数组件要手动展开一次才看得到子元素
function collectCards(node, out, depth) {
  if (!node || typeof node !== 'object' || (depth || 0) > 40) return out
  if (typeof node.type === 'function') {
    try { collectCards(node.type(node.props || {}), out, (depth || 0) + 1) } catch (_) {}
  }
  if (node.props && node.props.entry && typeof node.props.entry === 'object') out.push(node.props.entry)
  const kids = (node.children || []).concat(node.props && node.props.children ? [].concat(node.props.children) : [])
  kids.forEach(function (c) {
    if (Array.isArray(c)) c.forEach(function (x) { collectCards(x, out, (depth || 0) + 1) })
    else collectCards(c, out, (depth || 0) + 1)
  })
  return out
}

// 依次调用树里的函数组件（抓"渲染时才炸"的 undefined 引用）
function renderDeep(node, errors, depth) {
  if (!node || typeof node !== 'object' || (depth || 0) > 40) return
  if (typeof node.type === 'function') {
    try { renderDeep(node.type(node.props || {}), errors, (depth || 0) + 1) } catch (e) { errors.push(e) }
  }
  const kids = (node.children || []).concat(node.props && node.props.children ? [].concat(node.props.children) : [])
  kids.forEach(function (c) {
    if (Array.isArray(c)) c.forEach(function (x) { renderDeep(x, errors, (depth || 0) + 1) })
    else renderDeep(c, errors, (depth || 0) + 1)
  })
}

const downgraded = assemble({ exclude: ['src/client/features/ui-canvas-v2.js'] })
ok('降级产物里没有 UI 话布视图', downgraded.source.indexOf('CcvUiCanvasV2View') < 0)
ok('降级产物仍然只有一个模块包装', countOf(downgraded.source, '__ModuleLoader__.load(') === 1)

const d = loadClient(downgraded.source)
let applyErr = null
try { d.mod.apply(d.ctxStub, {}) } catch (e) { applyErr = e }
ok('降级构建 apply(ctx, {}) 成功', !applyErr, applyErr && applyErr.message)
ok('降级构建注册了标签页', d.registered.length > 0)
ok('__ccvFeatures.views.docs 存在', d.win.__ccvFeatures && typeof d.win.__ccvFeatures.views.docs === 'function')
ok('__ccvFeatures.views.ui 为 undefined（功能确实被排除）',
  d.win.__ccvFeatures && d.win.__ccvFeatures.views.ui === undefined,
  d.win.__ccvFeatures ? ('views: ' + Object.keys(d.win.__ccvFeatures.views).join(',')) : '没有 __ccvFeatures')

const tab = d.registered.find(function (x) { return x && (x.component || x.render) })
const Comp = tab ? (tab.component || tab.render) : null
let homeErr = null
let homeTree = null
try { homeTree = Comp({ sessionId: 'session-split-test', active: true }) } catch (e) { homeErr = e }
ok('降级构建首页渲染不抛错', !homeErr, homeErr && homeErr.message)
const downCards = homeTree ? collectCards(homeTree, [], 0) : []
ok('降级构建首页恰好 1 张卡', downCards.length === 1, '实际 ' + downCards.length + ' 张：' + downCards.map(function (c) { return c.title }).join(','))
ok('唯一那张卡是话布文档', downCards.length === 1 && downCards[0].title === '话布文档')
ok('降级构建首页没有 UI 话布卡', !downCards.some(function (c) { return c.title === 'UI 话布' }))

// 文档视图：给假逻辑层一份分组数据，让 CcvRow 等"渲染时才用到"的组件真的跑一遍
d.win.__ccvLogic = {
  hashStr: function (s) { return String(s) },
  hashKeyMap: function () { return {} },
  sessionFileAddress: function (sid, p) { return 'dsh-resource://file/session/' + sid + '/' + p },
  buildGroups: function (data, curSid, byId, titleOf) {
    return {
      groups: [{
        sid: curSid, key: curSid, matched: true, title: titleOf(curSid),
        items: [{ id: 'c1', title: '验收文档', filePath: '/tmp/验收文档.md' }],
      }],
      total: 1,
    }
  },
}
let docViewErr = null
let docTree = null
try { docTree = d.win.__ccvFeatures.views.docs({ sessionId: 'session-split-test', onHome: function () {} }) } catch (e) { docViewErr = e }
ok('文档视图（views.docs）渲染不抛错', !docViewErr, docViewErr && docViewErr.message)
const deepErrors = []
if (docTree) renderDeep(docTree, deepErrors, 0)
ok('文档视图整棵树调用不抛 undefined', deepErrors.length === 0,
  deepErrors.map(function (e) { return e && e.message }).join(' | '))

// 全量构建：首页应有 2 张卡（顺序 = order 10 / 20）
const fullLoaded = loadClient(full.source)
try { fullLoaded.mod.apply(fullLoaded.ctxStub, {}) } catch (_) {}
const fullTab = fullLoaded.registered.find(function (x) { return x && (x.component || x.render) })
const FullComp = fullTab ? (fullTab.component || fullTab.render) : null
let fullCards = []
try { fullCards = collectCards(FullComp({ sessionId: 'session-split-test', active: true }), [], 0) } catch (_) {}
ok('全量构建首页 2 张卡且顺序正确',
  fullCards.length === 2 && fullCards[0].title === '话布文档' && fullCards[1].title === 'UI 话布',
  fullCards.map(function (c) { return c.title }).join(','))
let uiViewErr = null
try { fullLoaded.win.__ccvFeatures.views.ui({ sessionId: 'session-split-test', onHome: function () {} }) } catch (e) { uiViewErr = e }
ok('UI 话布视图（views.ui）渲染不抛错', !uiViewErr, uiViewErr && uiViewErr.message)

/* ══════════════════════════════════════════════════════════════════════
   5. hook 数量钉死 + 都在首个 return 之前
   ══════════════════════════════════════════════════════════════════════ */
console.log('\n══ 5. hook 数量与位置 ══')

function componentBody(src, decl) {
  const start = src.indexOf(decl)
  if (start < 0) return null
  const open = src.indexOf('{', start)
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') {
      depth--
      if (depth === 0) return src.slice(open, i + 1)
    }
  }
  return null
}
// 函数体顶层（depth===1）的第一个 return 的位置
function firstTopLevelReturn(body) {
  let depth = 0
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (c === '{') { depth++; continue }
    if (c === '}') { depth--; continue }
    if (depth === 1 && body.substr(i, 6) === 'return') {
      const prev = i > 0 ? body[i - 1] : ''
      const next = body[i + 6] || ''
      if (!/[A-Za-z0-9_$]/.test(prev) && !/[A-Za-z0-9_$]/.test(next)) return i
    }
  }
  return -1
}
function hookInfo(body) {
  const hooks = []
  const re = /React\.use[A-Z][A-Za-z]*/g
  let m
  while ((m = re.exec(body))) hooks.push(m.index)
  const ret = firstTopLevelReturn(body)
  return { count: hooks.length, ret: ret, allBefore: ret < 0 || hooks.every(function (i) { return i < ret }) }
}

const shellCode = read('src/client/20-shell.js')
const uiCode2 = read('src/client/features/ui-canvas-v2.js')
const tabBody = componentBody(shellCode, 'function CcvFeatureTab(props) {')
const uiBody = componentBody(uiCode2, 'function CcvUiCanvasV2View() {')
const tabHooks = tabBody ? hookInfo(tabBody) : null
const uiHooks = uiBody ? hookInfo(uiBody) : null
ok('CcvFeatureTab 恰好 3 个 hook', !!tabHooks && tabHooks.count === 3, tabHooks ? ('实际 ' + tabHooks.count) : '找不到组件')
ok('CcvFeatureTab 的 hook 都在首个 return 之前', !!tabHooks && tabHooks.allBefore)
ok('CcvUiCanvasV2View 恰好 4 个 hook', !!uiHooks && uiHooks.count === 4, uiHooks ? ('实际 ' + uiHooks.count) : '找不到组件')
ok('CcvUiCanvasV2View 的 hook 都在首个 return 之前', !!uiHooks && uiHooks.allBefore)

console.log('\n' + '─'.repeat(32))
console.log('  客户端三分验收：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
