#!/usr/bin/env node
// 话布文档 · 回收站（2026-11-30 主人：「点叉进回收站，回收站里能恢复、永久删除、清空」）
//   node tools/test-doc-trash.cjs
//
// 语义（任务书 task-38）：
//   · 内部文件删除 → 真的移到 canvas-docs/.trash/<批次时间戳>/<原相对路径>，
//                    同批目录里写 manifest.json（回收站据此列出/恢复/永久删除）
//   · 外部文件删除 → 原文件一个字节都不动，只在 .trash/external.json 记墓碑
//   · 恢复         → 沿用原 id 重新登记；同名冲突加「-恢复1」后缀，绝不覆盖
//   · 永久删除     → 内部文件才真删；外部文件只删墓碑，绝不碰原文件
//   · 清空         → 全部批次文件 + 墓碑；缺 confirm:true → 400
//   · 历史批次     → 没有 manifest 的老批次也能列出/恢复（key 确定性合成）
//   · 路径穿越     → manifest 里 ../ 的条目拒绝（400/404），不越界删/移任何文件
//
// 被测对象（加载**真实源码**，不照抄实现 —— 与 tools/test-doc-delete.cjs 同一办法）：
//   src/features/doc-canvas/05-mutations.js   删除时写 manifest/墓碑 + 回收站四条实现
//   src/features/doc-canvas/09-http.js        GET trash / restore / purge / empty 四条路由
//   src/client/features/doc-canvas.js         清单标题栏「🗑 回收站（N）」+ 回收站视图
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')
const { Readable } = require('stream')

const ROOT = path.join(__dirname, '..')
const HOST_DIR = 'src/features/doc-canvas'
const CLIENT = 'src/client/features/doc-canvas.js'

let pass = 0
let fail = 0
function ok(c, m) { if (c) { pass++ } else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) {
  ok(a === b, m + '（实际 ' + JSON.stringify(a) + '，期望 ' + JSON.stringify(b) + '）')
}
function section(t) { console.log('\n── ' + t + ' ──') }
function json(s) { try { return JSON.parse(s) } catch (_) { return null } }
function readTextIf(p) { try { return fs.readFileSync(p, 'utf8') } catch (_) { return '' } }

function readMeta(docsPath) {
  try { return JSON.parse(fs.readFileSync(path.join(docsPath, '.canvases.json'), 'utf8')) } catch (_) { return null }
}
function metaHas(docsPath, id) {
  const m = readMeta(docsPath)
  return ((m && m.canvases) || []).some(function (c) { return c && c.id === id })
}
function readSession(docsPath, key) {
  try { return JSON.parse(fs.readFileSync(path.join(docsPath, '.sessions', key + '.json'), 'utf8')) } catch (_) { return null }
}
function writeSession(docsPath, key, obj) {
  const dir = path.join(docsPath, '.sessions')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, key + '.json'), JSON.stringify(obj, null, 2), 'utf8')
}
function readJsonFile(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch (_) { return null }
}
function manifestPathOf(docsPath, movedTo) {
  const parts = String(movedTo || '').split('/')
  return path.join(docsPath, parts[0], parts[1], 'manifest.json')
}
function batchAbsOf(docsPath, movedTo) {
  const parts = String(movedTo || '').split('/')
  return path.join(docsPath, parts[0], parts[1])
}
function trashFileAbs(docsPath, movedTo) {
  return path.join(docsPath, String(movedTo || '').replace(/\//g, path.sep))
}
function listFilesDeep(dirAbs) {
  const out = []
  let ents = []
  try { ents = fs.readdirSync(dirAbs, { withFileTypes: true }) } catch (_) { return out }
  for (const e of ents) {
    const abs = path.join(dirAbs, e.name)
    if (e.isDirectory()) out.push.apply(out, listFilesDeep(abs))
    else if (e.isFile()) out.push({ abs: abs, rel: path.relative(dirAbs, abs).replace(/\\/g, '/') })
  }
  return out
}
function itemByTitle(items, title) {
  return (items || []).filter(function (x) { return x && x.title === title })[0] || null
}

// 把真实宿主源码拼成一个闭包跑（与 test-doc-delete.cjs 完全同一套路）
function loadHostFeature(docsPath, baseDir) {
  const need = ['00-bind.js', '03-state.js', '04-persistence.js', '05-mutations.js', '09-http.js']
  const missing = need.filter(function (f) { return !fs.existsSync(path.join(ROOT, HOST_DIR, f)) })
  if (missing.length) throw new Error('缺少源文件：' + missing.join(', '))

  const routes = {}
  const fakeWS = {
    register: function (def) {
      if (Object.prototype.hasOwnProperty.call(routes, def.path)) {
        throw new Error('webserver: duplicate ' + def.kind + ' route "' + def.path + '"')
      }
      routes[def.path] = def.handler
      return function () { delete routes[def.path] }
    },
  }
  const ctx = {
    effect: function (cb) {
      const d = cb()
      return {
        dispose: function () {
          try { if (typeof d === 'function') d(); else if (d && d.dispose) d.dispose() } catch (_) {}
        },
      }
    },
    debounce: function (fn) {
      let t = null
      return function () {
        if (t) clearTimeout(t)
        t = setTimeout(function () { t = null; try { fn() } catch (_) {} }, 1500)
      }
    },
    get: function () { return null },
  }
  const joinPath = function (a, b) { return String(a || '.').replace(/[\\/]+$/, '') + '/' + b }
  const baseName = function (p) {
    const s = String(p)
    const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'))
    return i >= 0 ? s.slice(i + 1) : s
  }
  const slugify = function (title) {
    const s = String(title || '').replace(/[\\/:*?"<>|#%]+/g, '').trim().replace(/\s+/g, '-')
    return s || 'untitled'
  }
  const err = function (code, message) { return { ok: false, error: { code: code, message: message } } }
  const httpJson = function (res, data) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(data))
  }
  const httpError = function (res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(data))
  }
  const httpReadBody = function (req) {
    return new Promise(function (resolve, reject) {
      const chunks = []
      req.on('data', function (c) { chunks.push(c) })
      req.on('end', function () { resolve(Buffer.concat(chunks)) })
      req.on('error', reject)
    })
  }
  const httpReadJson = function (req) {
    return httpReadBody(req).then(function (buf) { return JSON.parse(buf.toString('utf8')) })
  }
  const fakeFs = {
    resolve: async function (p) { return String(p) },
    readText: async function (p) { return fs.readFileSync(p, 'utf8') },
    writeText: async function (p, content) { fs.writeFileSync(p, content, 'utf8') },
  }
  const k = {
    fs: fakeFs,
    policy: { workspaceRoot: baseDir },
    utils: { joinPath: joinPath, baseName: baseName, slugify: slugify, err: err },
    http: { httpJson: httpJson, httpError: httpError, httpReadBody: httpReadBody, httpReadJson: httpReadJson },
    paths: {
      docsDir: function () { return docsPath },
      docsDirBase: function () { return baseDir },
      fallbackDocsDir: function () { return path.join(baseDir, 'home-fallback', 'canvas-docs') },
      getRoot: function () { return null },
      setRoot: function () {},
    },
  }

  const src = need.map(function (f) {
    return fs.readFileSync(path.join(ROOT, HOST_DIR, f), 'utf8')
  }).join('\n') + `
; return {
  initCanvasHttpEndpoints: typeof initCanvasHttpEndpoints === 'function' ? initCanvasHttpEndpoints : null,
  deleteCanvasDoc: typeof deleteCanvasDoc === 'function' ? deleteCanvasDoc : null,
  listTrashItems: typeof listTrashItems === 'function' ? listTrashItems : null,
  restoreTrashItem: typeof restoreTrashItem === 'function' ? restoreTrashItem : null,
  purgeTrashItem: typeof purgeTrashItem === 'function' ? purgeTrashItem : null,
  emptyTrash: typeof emptyTrash === 'function' ? emptyTrash : null,
  autoRegisterLooseDocs: typeof autoRegisterLooseDocs === 'function' ? autoRegisterLooseDocs : null,
  fileCanvasIdFor: typeof fileCanvasIdFor === 'function' ? fileCanvasIdFor : null,
  canvases: canvases,
  getActiveId: function () { return activeId },
  setActiveId: function (v) { activeId = v },
}
`
  const api = new Function('ctx', 'k', 'nodefs', 'path', 'console', 'process', 'spawn', 'exec', 'execFile', src)(
    ctx, k, fs, path, console, process,
    function () {}, function () {}, function () {}
  )
  if (!api || !api.initCanvasHttpEndpoints) throw new Error('09-http.js 没有 initCanvasHttpEndpoints')
  api.initCanvasHttpEndpoints(ctx, fakeWS)
  return { routes: routes, api: api }
}

function invokeRoute(routes, routePath, url, method, body) {
  return new Promise(function (resolve) {
    const handler = routes[routePath]
    if (typeof handler !== 'function') {
      resolve({ status: 0, missing: true, body: '', json: null, headers: {} })
      return
    }
    const res = {
      status: 0,
      headers: {},
      body: '',
      writeHead: function (s, h) { this.status = s; this.headers = h || {} },
      end: function (b) {
        this.body = String(b == null ? '' : b)
        resolve({ status: this.status, headers: this.headers, body: this.body, json: json(this.body) })
      },
    }
    let req
    if (body !== undefined) {
      req = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')])
      req.url = url
      req.method = method || 'POST'
      req.headers = {}
    } else {
      req = { url: url, method: method || 'GET', headers: {}, on: function () {}, once: function () {}, destroy: function () {} }
    }
    try {
      Promise.resolve(handler(req, res)).catch(function (e) {
        resolve({ status: 0, error: String(e && e.message), body: '', json: null, headers: {} })
      })
    } catch (e) { resolve({ status: 0, error: String(e && e.message), body: '', json: null, headers: {} }) }
  })
}
function post(routes, routePath, body) { return invokeRoute(routes, routePath, routePath, 'POST', body) }
function get(routes, routePath, query) {
  const url = routePath + (query ? '?' + query : '')
  return invokeRoute(routes, routePath, url, 'GET')
}

// ── 真 HTTP（真 http.createServer + 真请求；不是假 res 对象）──────────────
function startRealHttp(routes) {
  return new Promise(function (resolve, reject) {
    const server = http.createServer(function (req, res) {
      const u = new URL(req.url, 'http://127.0.0.1')
      const h = routes[u.pathname]
      if (typeof h !== 'function') {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: '没有这个路由：' + u.pathname }))
        return
      }
      Promise.resolve().then(function () { return h(req, res) }).catch(function (e) {
        try {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: String((e && e.message) || e) }))
        } catch (_) {}
      })
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', function () {
      resolve({ server: server, port: server.address().port })
    })
  })
}
function realRequest(port, method, urlPath, bodyObj) {
  return new Promise(function (resolve, reject) {
    const payload = bodyObj === undefined ? '' : JSON.stringify(bodyObj)
    const req = http.request({
      host: '127.0.0.1', port: port, method: method, path: urlPath,
      headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
    }, function (res) {
      const chunks = []
      res.on('data', function (c) { chunks.push(c) })
      res.on('end', function () {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve({ status: res.statusCode, body: text, json: json(text) })
      })
    })
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

// ── 假 React / 假 window / 真客户端零件：把 CcvDocsView 真的渲染一次 ──────
//   为什么要有：静态 grep 只能证明"字符串在"，证明不了组件渲染时不炸、
//   回收站视图真的把行/按钮/文案画出来。这里用最终拼装产物（assemble）跑一遍。
function makeFakeReact(override) {
  const React = {
    createElement: function (type, props) {
      return { type: type, props: props || {}, children: Array.prototype.slice.call(arguments, 2) }
    },
    useState: function (init) {
      let v = typeof init === 'function' ? init() : init
      // 只替换 CcvDocsView 那个含 trash 字段的大 state（组件里其它 useState 保持原样）
      if (override && init && typeof init === 'object' && !override.used
        && Object.prototype.hasOwnProperty.call(init, 'trash')) {
        v = Object.assign({}, v, override.values)
        override.used = true
      }
      return [v, function () {}]
    },
    useEffect: function () {}, useLayoutEffect: function () {},
    useRef: function (init) { return { current: init } },
    useMemo: function (fn) { return fn() },
    useCallback: function (fn) { return fn },
    useContext: function () { return {} },
    useReducer: function (r, init) { return [init, function () {}] },
    useImperativeHandle: function () {},
    Fragment: 'Fragment',
    Component: (function () {
      function C(p) { this.props = p || {}; this.state = {} }
      C.prototype.setState = function () {}
      C.prototype.render = function () { return null }
      return C
    })(),
  }
  React.default = React
  return React
}
function makeFakeWindow() {
  const el = function () {
    return {
      style: {}, classList: { add() {}, remove() {}, contains() { return false } },
      appendChild() {}, removeChild() {}, remove() {}, setAttribute() {}, getAttribute() { return null },
      addEventListener() {}, removeEventListener() {}, querySelector() { return null },
      querySelectorAll() { return [] }, getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0 } },
      clientWidth: 800, clientHeight: 600, scrollTop: 0, innerHTML: '', textContent: '', children: [], childNodes: [],
      focus() {}, blur() {}, click() {}, cloneNode() { return el() }, contains() { return false },
    }
  }
  const w = {
    __ccvCtx: null, __ccvSessionId: 'session-trash-test', __ccvLogic: null, __ccvKit: {},
    location: { href: 'http://127.0.0.1:3080/', search: '', hash: '' },
    navigator: { userAgent: 'node-test', clipboard: { writeText() { return Promise.resolve() } } },
    document: {
      head: { appendChild() {}, removeChild() {}, querySelector() { return null }, querySelectorAll() { return [] } },
      body: el(), documentElement: el(), createElement() { return el() }, createTextNode() { return el() },
      getElementById() { return null }, querySelector() { return null }, querySelectorAll() { return [] },
      addEventListener() {}, removeEventListener() {}, execCommand() { return true },
      getSelection() { return { rangeCount: 0, removeAllRanges() {}, addRange() {} } },
    },
    addEventListener() {}, removeEventListener() {},
    fetch: function () { return Promise.resolve({ ok: false, status: 0, text: function () { return Promise.resolve('') } }) },
    setTimeout: function () { return 0 }, clearTimeout() {}, setInterval() { return 0 }, clearInterval() {},
    requestAnimationFrame() { return 0 }, cancelAnimationFrame() {},
    getComputedStyle() { return { paddingLeft: '0px', paddingRight: '0px' } },
    localStorage: { getItem() { return null }, setItem() {}, removeItem() {} },
    matchMedia() { return { matches: false, addEventListener() {} } },
    console: console,
  }
  w.window = w
  return w
}
function renderDocsView(overrideValues) {
  const { assemble } = require('./lib/client-assemble.cjs')
  const win = makeFakeWindow()
  const react = makeFakeReact(overrideValues ? { values: overrideValues, used: false } : null)
  let captured = null
  win.__ModuleLoader__ = { load: function (def) { captured = def } }
  const src = assemble().source
  const fn = new Function('window', 'document', 'navigator', 'localStorage', 'fetch',
    'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame',
    'cancelAnimationFrame', 'getComputedStyle', 'console', 'globalThis', src)
  fn(win, win.document, win.navigator, win.localStorage, win.fetch,
    win.setTimeout, win.clearTimeout, win.setInterval, win.clearInterval,
    win.requestAnimationFrame, win.cancelAnimationFrame, win.getComputedStyle, console, win)
  if (!captured) throw new Error('__ModuleLoader__.load 没被调用')
  const mod = captured.factory(function (name) { return name === 'react' ? react : {} })
  const ctxStub = {
    slots: {
      registerTab: function () { return { dispose() {} } },
      register: function () { return { dispose() {} } },
      inject: function (n, f) { if (typeof f === 'function') f(); return { dispose() {} } },
      effect: function (f) { try { f({}) } catch (_) {} return { dispose() {} } },
    },
    sessions: { list: { getSnapshot: function () { return { byId: { 'session-trash-test': { displayTitle: '测试会话' } } } } } },
    sidebarRight: { openResource() {} },
    logger: { info() {}, warn() {}, error() {} },
    on: function () { return function () {} },
    effect: function (f) { try { f({}) } catch (_) {} return { dispose() {} } },
    plugin: function () { return { dispose() {} } },
    tools: { register: function () { return { dispose() {} } } },
  }
  mod.apply(ctxStub, {})
  const views = (win.__ccvFeatures && win.__ccvFeatures.views) || {}
  if (typeof views.docs !== 'function') throw new Error('功能注册表里没有 docs 视图')
  const tree = views.docs({ sessionId: 'session-trash-test', onHome: function () {} })
  const nodes = []
  ;(function walk(node, depth) {
    if (!node || typeof node !== 'object' || depth > 70) return
    if (Array.isArray(node)) { node.forEach(function (x) { walk(x, depth + 1) }); return }
    nodes.push(node)
    if (typeof node.type === 'function') {
      try { walk(node.type(node.props || {}), depth + 1) } catch (_) {}
    }
    const kids = (node.children || []).concat(node.props && node.props.children ? [].concat(node.props.children) : [])
    kids.forEach(function (c) { walk(c, depth + 1) })
  })(tree, 0)
  const text = nodes.map(function (n) {
    const bag = []
    ;(n.children || []).forEach(function (c) { if (typeof c === 'string') bag.push(c) })
    if (n.props && typeof n.props.children === 'string') bag.push(n.props.children)
    return bag.join(' ')
  }).join(' | ')
  const hasProp = function (k) { return nodes.some(function (n) { return n.props && Object.prototype.hasOwnProperty.call(n.props, k) }) }
  return { nodes: nodes, text: text, hasProp: hasProp }
}

// ══════════════════════════════════════════════════════════════════════
async function main() {
  console.log('\n══ 话布文档 · 回收站（删除进回收站 / 恢复 / 永久删除 / 清空）══')

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv-doc-trash-'))
  const docsDir = path.join(base, 'canvas-docs')
  const outside = path.join(base, 'outside')
  fs.mkdirSync(docsDir, { recursive: true })
  fs.mkdirSync(outside, { recursive: true })
  fs.mkdirSync(path.join(base, 'home-fallback', 'canvas-docs'), { recursive: true })
  let http1 = null

  try {
    const host = loadHostFeature(docsDir, base)
    const routes = host.routes
    const api = host.api
    eq(typeof api.listTrashItems, 'function', 'A0 05-mutations.js 暴露了 listTrashItems')

    // ── A 装配 / 空回收站 / 参数校验 ─────────────────────────────────
    section('A 装配（4 条路由都在）/ 空回收站 / 参数校验')
    ok(typeof routes['/api/canvas/trash'] === 'function', 'A1 注册了 GET /api/canvas/trash')
    ok(typeof routes['/api/canvas/trash/restore'] === 'function', 'A2 注册了 POST /api/canvas/trash/restore')
    ok(typeof routes['/api/canvas/trash/purge'] === 'function', 'A3 注册了 POST /api/canvas/trash/purge')
    ok(typeof routes['/api/canvas/trash/empty'] === 'function', 'A4 注册了 POST /api/canvas/trash/empty')
    ok(typeof routes['/api/canvas/delete'] === 'function', 'A5 既有删除路由没被撞掉')
    const t0 = await get(routes, '/api/canvas/trash')
    eq(t0.status, 200, 'A6 空回收站 GET → 200')
    eq(t0.json && t0.json.ok, true, 'A7 空回收站 ok:true')
    eq(JSON.stringify(t0.json && t0.json.items), '[]', 'A8 空回收站 items 是空数组')
    const pm = await post(routes, '/api/canvas/trash/restore', {})
    eq(pm.status, 400, 'A9 restore 缺 key → 400')
    const pu0 = await post(routes, '/api/canvas/trash/purge', { key: 't-nope' })
    eq(pu0.status, 404, 'A10 purge 未知 key → 404')
    const rs0 = await post(routes, '/api/canvas/trash/restore', { key: 't-nope' })
    eq(rs0.status, 404, 'A11 restore 未知 key → 404')
    const em0 = await post(routes, '/api/canvas/trash/empty', {})
    eq(em0.status, 400, 'A12 empty 缺 confirm → 400')
    const em0b = await post(routes, '/api/canvas/trash/empty', { confirm: false })
    eq(em0b.status, 400, 'A13 empty confirm:false → 400')
    const g0 = await invokeRoute(routes, '/api/canvas/trash', '/api/canvas/trash', 'PUT')
    eq(g0.status, 405, 'A14 GET 路由 PUT → 405')

    // ── B 内部文件删除 → 文件进 .trash，同批 manifest.json ────────────
    section('B ① 内部删除 → .trash/<批次>/ + 同批 manifest.json')
    const noteA = path.join(docsDir, '笔记A.md')
    const contentA = '# 笔记A\n\n正文一字不差 ✓\n'
    fs.writeFileSync(noteA, contentA, 'utf8')
    const bytesA = fs.readFileSync(noteA)
    api.canvases.set('cv-a', {
      id: 'cv-a', title: '笔记A', type: 'document', content: contentA,
      version: 3, filePath: noteA.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 100,
    })
    writeSession(docsDir, 'session-a', { activeId: 'cv-a', ids: ['cv-a'] })
    api.setActiveId('cv-a')

    const rB = await post(routes, '/api/canvas/delete', { id: 'cv-a' })
    eq(rB.status, 200, 'B1 删除 200')
    const movedA = (rB.json && rB.json.movedTo) || ''
    ok(/^\.trash\/\d{8}-\d{6}\/笔记A\.md$/.test(movedA), 'B2 movedTo = .trash/<YYYYMMDD-HHmmss>/笔记A.md（实际 ' + JSON.stringify(movedA) + '）')
    const manA = readJsonFile(manifestPathOf(docsDir, movedA))
    ok(!!manA, 'B3 ★ 同批目录里写了 manifest.json')
    ok(!!(manA && typeof manA.at === 'string' && manA.at.length > 10 && !isNaN(Date.parse(manA.at))),
      'B4 manifest.at 是可按时间解析的删除时间（' + JSON.stringify(manA && manA.at) + '）')
    eq((manA && manA.items && manA.items.length) || 0, 1, 'B5 manifest.items 有 1 条')
    const itA = (manA && manA.items && manA.items[0]) || {}
    ok(/^t-[a-z0-9]{8}$/.test(String(itA.key)), 'B6 key 形如 t-<8位>（实际 ' + JSON.stringify(itA.key) + '）')
    eq(itA.id, 'cv-a', 'B7 manifest 记住原 id（恢复时沿用）')
    eq(itA.title, '笔记A', 'B8 manifest 记住标题')
    eq(itA.kind, 'internal', 'B9 manifest 标记 kind:internal')
    eq(itA.originalRel, '笔记A.md', 'B10 originalRel = 原相对路径')
    eq(itA.fileRel, '笔记A.md', 'B11 fileRel = 在回收站批次里的相对路径')
    eq(itA.size, bytesA.length, 'B12 size = 删除前字节数')
    eq(fs.existsSync(noteA), false, 'B13 原位置已经不在了')
    const trashA = trashFileAbs(docsDir, movedA)
    eq(fs.existsSync(trashA), true, 'B14 回收站里真有这份文件')
    eq(readTextIf(trashA), contentA, 'B15 回收站里内容逐字一致')

    const tl1 = await get(routes, '/api/canvas/trash')
    eq(tl1.status, 200, 'B16 GET trash → 200')
    eq(tl1.json && tl1.json.total, 1, 'B17 回收站列表 1 条')
    const rowA = (tl1.json && tl1.json.items && tl1.json.items[0]) || {}
    eq(rowA.key, itA.key, 'B18 列表 key 与 manifest 一致')
    eq(rowA.kind, 'internal', 'B19 列表 kind:internal')
    eq(rowA.title, '笔记A', 'B20 列表 title 正确')
    eq(rowA.size, bytesA.length, 'B21 列表 size 正确')
    eq(rowA.id, 'cv-a', 'B22 列表带原 id')
    ok(!isNaN(Date.parse(String(rowA.deletedAt || ''))), 'B23 列表 deletedAt 可按时间解析（' + JSON.stringify(rowA.deletedAt) + '）')
    eq(fs.existsSync(path.join(docsDir, '.trash')), true, 'B24 有 .trash 目录')
    eq(api.canvases.has('cv-a'), false, 'B25 删除后登记表里没有了')

    // ── C 恢复：文件回原位、沿用原 id、回收站清空 ─────────────────────
    section('C ② 恢复 → 文件回原位、内容一致、沿用原 id、回收站清空')
    const rc = await post(routes, '/api/canvas/trash/restore', { key: itA.key })
    eq(rc.status, 200, 'C1 恢复 200')
    eq(rc.json && rc.json.ok, true, 'C2 恢复 ok:true')
    eq(rc.json && rc.json.id, 'cv-a', 'C3 ★ 沿用原 id')
    eq(rc.json && rc.json.title, '笔记A', 'C4 返回 title')
    eq(String((rc.json && rc.json.path) || '').replace(/\\/g, '/'), noteA.replace(/\\/g, '/'), 'C5 返回恢复后的路径')
    eq(fs.existsSync(noteA), true, 'C6 文件回到原位置')
    eq(readTextIf(noteA), contentA, 'C7 恢复后内容一致')
    eq(api.canvases.has('cv-a'), true, 'C8 画布重新登记（沿用原 id）')
    eq(metaHas(docsDir, 'cv-a'), true, 'C9 落盘 meta 里也有')
    const tl2 = await get(routes, '/api/canvas/trash')
    eq((tl2.json && tl2.json.total) || 0, 0, 'C10 恢复后回收站清空')
    eq(fs.existsSync(manifestPathOf(docsDir, movedA)), false, 'C11 manifest 条目已移除（空 manifest 文件被删）')
    ok(!fs.existsSync(batchAbsOf(docsDir, movedA)), 'C12 空批次目录被收掉')
    const allC = await get(routes, '/api/canvas/list', 'scope=all')
    ok(((allC.json && allC.json.canvases) || []).some(function (c) { return c && c.id === 'cv-a' }),
      'C13 list?scope=all 里重新出现')
    const rc2 = await post(routes, '/api/canvas/trash/restore', { key: itA.key })
    eq(rc2.status, 404, 'C14 再恢复同一条 → 404（已被恢复）')

    // ── D 恢复遇同名 → -恢复1 后缀，绝不覆盖 ─────────────────────────
    section('D ③ 恢复遇同名 → 「-恢复1」后缀，原同名文件不被覆盖')
    const noteD = path.join(docsDir, '同名.md')
    fs.writeFileSync(noteD, '第一个版本\n', 'utf8')
    api.canvases.set('cv-d', {
      id: 'cv-d', title: '同名', type: 'document', content: '第一个版本\n',
      version: 1, filePath: noteD.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 10,
    })
    const rD0 = await post(routes, '/api/canvas/delete', { id: 'cv-d' })
    const movedD = (rD0.json && rD0.json.movedTo) || ''
    const manD = readJsonFile(manifestPathOf(docsDir, movedD))
    const keyD = (manD && manD.items && manD.items[0] && manD.items[0].key) || ''
    ok(!!keyD, 'D1 拿到同名条目的 key')
    // 期间又出现一个同名的新文件（比如主人刚从别处放进来）
    fs.writeFileSync(noteD, '后来的版本\n', 'utf8')
    const rD = await post(routes, '/api/canvas/trash/restore', { key: keyD })
    eq(rD.status, 200, 'D2 同名恢复 200')
    const restoredD = String((rD.json && rD.json.path) || '')
    ok(/同名-恢复1\.md$/.test(restoredD), 'D3 ★ 恢复成 同名-恢复1.md（实际 ' + JSON.stringify(restoredD) + '）')
    eq(readTextIf(noteD), '后来的版本\n', 'D4 ★ 原同名文件没被覆盖')
    eq(readTextIf(restoredD), '第一个版本\n', 'D5 恢复出来的是删除前那一版')
    eq(rD.json && rD.json.id, 'cv-d', 'D6 仍然沿用原 id')
    eq(api.canvases.get('cv-d') && path.basename(String(api.canvases.get('cv-d').filePath).replace(/\\/g, '/')),
      '同名-恢复1.md', 'D7 登记表里的 filePath 指向恢复后的新名字')

    // ── E 外部文件：墓碑 / 恢复 / 原文件始终不动 ──────────────────────
    section('E ④ 外部文件 → 墓碑一条；恢复重新登记；原文件一个字节都不动')
    const ext = path.join(outside, '剑三乐器音域实测.md')
    fs.writeFileSync(ext, '# 外部文档\n\n这片文件不是话布的\n', 'utf8')
    const bytesExt = fs.readFileSync(ext)
    api.canvases.set('cv-ext', {
      id: 'cv-ext', title: '剑三乐器音域实测', type: 'document', content: '# 外部文档\n',
      version: 5, filePath: ext.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 20,
    })
    const rE = await post(routes, '/api/canvas/delete', { id: 'cv-ext' })
    eq(rE.status, 200, 'E1 外部文件删除 200')
    eq(rE.json && rE.json.fileKept, true, 'E2 fileKept:true')
    eq(rE.json && rE.json.movedTo, undefined, 'E3 没有 movedTo（没搬文件）')
    const extJsonPath = path.join(docsDir, '.trash', 'external.json')
    const extJson = readJsonFile(extJsonPath)
    ok(!!extJson, 'E4 ★ 写了 .trash/external.json 墓碑')
    eq((extJson && extJson.items && extJson.items.length) || 0, 1, 'E5 墓碑 1 条')
    const tombE = (extJson && extJson.items && extJson.items[0]) || {}
    eq(tombE.kind, 'external', 'E6 墓碑 kind:external')
    eq(tombE.id, 'cv-ext', 'E7 墓碑记住原 id')
    eq(String(tombE.absPath || '').replace(/\\/g, '/'), ext.replace(/\\/g, '/'), 'E8 墓碑 absPath 指向原文件')
    eq(fs.existsSync(ext), true, 'E9 ★ 原文件仍在')
    eq(readTextIf(ext), bytesExt.toString('utf8'), 'E10 ★ 原文件内容逐字节不变')
    const tl3 = await get(routes, '/api/canvas/trash')
    const rowE = itemByTitle((tl3.json && tl3.json.items) || [], '剑三乐器音域实测')
    ok(!!rowE, 'E11 回收站列表里能看见外部条目')
    eq(rowE && rowE.kind, 'external', 'E12 列表 kind:external')
    eq(String((rowE && rowE.absPath) || '').replace(/\\/g, '/'), ext.replace(/\\/g, '/'), 'E13 列表带 absPath（确认文案要显示原文件路径）')
    const rE2 = await post(routes, '/api/canvas/trash/restore', { key: tombE.key })
    eq(rE2.status, 200, 'E14 外部条目恢复 200')
    eq(rE2.json && rE2.json.id, 'cv-ext', 'E15 沿用原 id 重新登记')
    eq(api.canvases.has('cv-ext'), true, 'E16 画布重新出现')
    eq(fs.existsSync(ext), true, 'E17 恢复后原文件仍在')
    eq(readTextIf(ext), bytesExt.toString('utf8'), 'E18 恢复后原文件内容仍不变')
    eq((readJsonFile(extJsonPath) || {}).items && readJsonFile(extJsonPath).items.length, 0, 'E19 墓碑已移除')
    const tl4 = await get(routes, '/api/canvas/trash')
    eq((tl4.json && tl4.json.total) || 0, 0, 'E20 回收站清空')

    // E21/E22：原文件被外部删掉后再恢复 → 404 可读原因
    const rE3 = await post(routes, '/api/canvas/delete', { id: 'cv-ext' })
    eq(rE3.status, 200, 'E21 再删一次外部文件')
    const tl5 = await get(routes, '/api/canvas/trash')
    const rowE2 = itemByTitle((tl5.json && tl5.json.items) || [], '剑三乐器音域实测')
    ok(!!rowE2, 'E22 墓碑又出现一条')
    try { fs.rmSync(ext, { force: true }) } catch (_) {}
    const rE4 = await post(routes, '/api/canvas/trash/restore', { key: rowE2 && rowE2.key })
    eq(rE4.status, 404, 'E23 原文件不在后再恢复 → 404')
    ok(!!(rE4.json && typeof rE4.json.error === 'string' && rE4.json.error.indexOf('原文件已不在') >= 0),
      'E24 404 给出可读原因（' + JSON.stringify(rE4.json && rE4.json.error) + '）')
    const rE5 = await post(routes, '/api/canvas/trash/purge', { key: rowE2 && rowE2.key })
    eq(rE5.status, 200, 'E25 永远删这条墓碑 200')
    eq(rE5.json && rE5.json.deletedFile, false, 'E26 外部条目 deletedFile:false（没删任何文件）')

    // E27/E28：外部永久删除只删墓碑，原文件仍在（字节比较）
    const ext2 = path.join(outside, '外部-永久删.md')
    fs.writeFileSync(ext2, '外部-永久删内容\n', 'utf8')
    const bytesExt2 = fs.readFileSync(ext2)
    api.canvases.set('cv-ext2', {
      id: 'cv-ext2', title: '外部-永久删', type: 'document', content: '外部-永久删内容\n',
      version: 1, filePath: ext2.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 21,
    })
    await post(routes, '/api/canvas/delete', { id: 'cv-ext2' })
    const tl6 = await get(routes, '/api/canvas/trash')
    const rowE3 = itemByTitle((tl6.json && tl6.json.items) || [], '外部-永久删')
    ok(!!rowE3, 'E27 拿到外部条目 key')
    const rE6 = await post(routes, '/api/canvas/trash/purge', { key: rowE3 && rowE3.key })
    eq(rE6.status, 200, 'E28 外部永久删除 200')
    eq(rE6.json && rE6.json.deletedFile, false, 'E29 外部永久删除 deletedFile:false')
    eq(fs.existsSync(ext2), true, 'E30 ★ 原文件仍在')
    eq(readTextIf(ext2), bytesExt2.toString('utf8'), 'E31 ★ 原文件内容逐字节不变')

    // ── F 永久删除内部文件：真删，列表空 ─────────────────────────────
    section('F ⑤ 永久删除内部文件 → 文件真的没了、回收站空')
    const noteF = path.join(docsDir, '永久删.md')
    fs.writeFileSync(noteF, '要永久删的内容\n', 'utf8')
    api.canvases.set('cv-f', {
      id: 'cv-f', title: '永久删', type: 'document', content: '要永久删的内容\n',
      version: 1, filePath: noteF.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 30,
    })
    const rF0 = await post(routes, '/api/canvas/delete', { id: 'cv-f' })
    const movedF = (rF0.json && rF0.json.movedTo) || ''
    const trashF = trashFileAbs(docsDir, movedF)
    const tlF = await get(routes, '/api/canvas/trash')
    const rowF = itemByTitle((tlF.json && tlF.json.items) || [], '永久删')
    ok(!!rowF, 'F1 回收站里出现')
    const rF = await post(routes, '/api/canvas/trash/purge', { key: rowF && rowF.key })
    eq(rF.status, 200, 'F2 永久删除 200')
    eq(rF.json && rF.json.deletedFile, true, 'F3 ★ 内部文件 deletedFile:true（真删了）')
    eq(fs.existsSync(trashF), false, 'F4 ★ 回收站里的文件真的没了')
    const tlF2 = await get(routes, '/api/canvas/trash')
    eq((tlF2.json && tlF2.json.total) || 0, 0, 'F5 列表空')
    const rF2 = await post(routes, '/api/canvas/trash/purge', { key: rowF && rowF.key })
    eq(rF2.status, 404, 'F6 再 purge 同一条 → 404')

    // ── G 清空：多条一次清完；缺 confirm → 400 ───────────────────────
    section('G ⑥ 清空：多条一次清完；缺 confirm → 400；外部原文件仍不动')
    const gFiles = ['清空1.md', '清空2.md']
    gFiles.forEach(function (n, i) {
      const abs = path.join(docsDir, n)
      fs.writeFileSync(abs, '清空内容' + i + '\n', 'utf8')
      api.canvases.set('cv-g' + i, {
        id: 'cv-g' + i, title: '清空' + (i + 1), type: 'document', content: '清空内容' + i + '\n',
        version: 1, filePath: abs.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 40 + i,
      })
    })
    const extG = path.join(outside, '清空-外部.md')
    fs.writeFileSync(extG, '清空外部内容\n', 'utf8')
    const bytesExtG = fs.readFileSync(extG)
    api.canvases.set('cv-gext', {
      id: 'cv-gext', title: '清空-外部', type: 'document', content: '清空外部内容\n',
      version: 1, filePath: extG.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 42,
    })
    for (const c of ['cv-g0', 'cv-g1', 'cv-gext']) await post(routes, '/api/canvas/delete', { id: c })
    const tlG = await get(routes, '/api/canvas/trash')
    eq((tlG.json && tlG.json.total) || 0, 3, 'G1 回收站里共 3 条（2 内部 + 1 外部）')
    const gPre = await post(routes, '/api/canvas/trash/empty', { confirm: 'yes' })
    eq(gPre.status, 400, 'G2 confirm 不是布尔 true → 400')
    eq((fs.existsSync(path.join(docsDir, '.trash')) && listFilesDeep(path.join(docsDir, '.trash')).filter(function (x) {
      return /\.md$/i.test(x.rel)
    }).length) > 0, true, 'G3 400 时回收站里的文件还在（没有误清）')
    const gEmpty = await post(routes, '/api/canvas/trash/empty', { confirm: true })
    eq(gEmpty.status, 200, 'G4 清空 200')
    eq(gEmpty.json && gEmpty.json.removed, 3, 'G5 removed = 3（条目数）')
    const tlG2 = await get(routes, '/api/canvas/trash')
    eq((tlG2.json && tlG2.json.total) || 0, 0, 'G6 清空后列表空')
    const leftG = listFilesDeep(path.join(docsDir, '.trash')).filter(function (x) { return /\.md$/i.test(x.rel) })
    eq(leftG.length, 0, 'G7 回收站里不再有任何 .md 文件')
    eq((readJsonFile(path.join(docsDir, '.trash', 'external.json')) || {}).items &&
      readJsonFile(path.join(docsDir, '.trash', 'external.json')).items.length, 0, 'G8 墓碑清空')
    eq(fs.existsSync(extG), true, 'G9 ★ 清空后外部原文件仍在')
    eq(readTextIf(extG), bytesExtG.toString('utf8'), 'G10 ★ 外部原文件内容逐字节不变')

    // ── H 历史批次（无 manifest）也能列出/恢复 ────────────────────────
    section('H ⑦ 历史批次（无 manifest）→ 能列出、能确定性定位、能恢复')
    const legacyBatch = '20260101-000000'
    const legacyDir = path.join(docsDir, '.trash', legacyBatch)
    fs.mkdirSync(path.join(legacyDir, 'sub'), { recursive: true })
    fs.writeFileSync(path.join(legacyDir, '历史.md'), '历史内容\n', 'utf8')
    fs.writeFileSync(path.join(legacyDir, 'sub', '嵌套.md'), '嵌套内容\n', 'utf8')
    const tlH = await get(routes, '/api/canvas/trash')
    eq((tlH.json && tlH.json.total) || 0, 2, 'H1 历史批次列出 2 条')
    const rowHist = itemByTitle((tlH.json && tlH.json.items) || [], '历史')
    const rowNest = itemByTitle((tlH.json && tlH.json.items) || [], '嵌套')
    ok(!!rowHist && !!rowNest, 'H2 文件名合成标题（历史 / 嵌套）')
    eq(rowHist && rowHist.kind, 'internal', 'H3 历史条目 kind:internal')
    ok(!isNaN(Date.parse(String((rowHist && rowHist.deletedAt) || ''))), 'H4 历史条目有从批次名还原的删除时间')
    const tlH2 = await get(routes, '/api/canvas/trash')
    eq((itemByTitle((tlH2.json && tlH2.json.items) || [], '历史') || {}).key, rowHist && rowHist.key,
      'H5 两次列出 key 一致（确定性合成，不是随机）')
    const rh = await post(routes, '/api/canvas/trash/restore', { key: rowHist && rowHist.key })
    eq(rh.status, 200, 'H6 历史条目恢复 200')
    eq(rh.json && rh.json.path && fs.existsSync(rh.json.path), true, 'H7 恢复到原路径且文件存在')
    eq(readTextIf(path.join(docsDir, '历史.md')), '历史内容\n', 'H8 内容一致')
    ok(!!(rh.json && rh.json.id && api.canvases.has(rh.json.id)), 'H9 恢复后登记了画布')
    const rn = await post(routes, '/api/canvas/trash/restore', { key: rowNest && rowNest.key })
    eq(rn.status, 200, 'H10 历史嵌套条目恢复 200')
    eq(String((rn.json && rn.json.path) || '').replace(/\\/g, '/'),
      path.join(docsDir, 'sub', '嵌套.md').replace(/\\/g, '/'), 'H11 嵌套路径也照原样恢复')
    const tlH3 = await get(routes, '/api/canvas/trash')
    eq((tlH3.json && tlH3.json.total) || 0, 0, 'H12 历史批次恢复完 → 回收站空')

    // ── I 路径穿越：manifest 里 ../x 必须拒，且不越界删/移 ─────────────
    section('I ⑧ 路径穿越 → 拒（400/404），不越界删文件')
    const evilDir = path.join(docsDir, '.trash', '20260102-000000')
    fs.mkdirSync(evilDir, { recursive: true })
    const evilOut = path.join(docsDir, '.trash', 'evil.md')      // batch 的上一级
    fs.writeFileSync(evilOut, 'evil 不该被删\n', 'utf8')
    fs.writeFileSync(path.join(evilDir, '真文件.md'), '真文件内容\n', 'utf8')
    fs.writeFileSync(path.join(evilDir, 'manifest.json'), JSON.stringify({
      at: '2026-01-02T00:00:00+08:00',
      items: [
        { key: 't-evilpurge', id: 'cv-evil1', title: '穿越删', kind: 'internal', originalRel: 'evil.md', fileRel: '../evil.md', size: 10, at: '2026-01-02T00:00:00+08:00' },
        { key: 't-evilrestore', id: 'cv-evil2', title: '穿越恢复', kind: 'internal', originalRel: '../外面.md', fileRel: '真文件.md', size: 10, at: '2026-01-02T00:00:00+08:00' },
      ],
    }, null, 2), 'utf8')
    const rEvilP = await post(routes, '/api/canvas/trash/purge', { key: 't-evilpurge' })
    ok(rEvilP.status === 400 || rEvilP.status === 404, 'I1 purge 穿越路径 → 400/404（实际 ' + rEvilP.status + '）')
    eq(fs.existsSync(evilOut), true, 'I2 ★ 批次上一级的 evil.md 没被删')
    const rEvilR = await post(routes, '/api/canvas/trash/restore', { key: 't-evilrestore' })
    ok(rEvilR.status === 400 || rEvilR.status === 404, 'I3 restore 穿越 originalRel → 400/404（实际 ' + rEvilR.status + '）')
    eq(fs.existsSync(path.join(evilDir, '真文件.md')), true, 'I4 ★ 回收站里的文件没被移到越界位置')
    eq(fs.existsSync(path.join(base, '外面.md')), false, 'I5 ★ docsDir 之外没有凭空多出文件')
    const tlI = await get(routes, '/api/canvas/trash')
    ok(((tlI.json && tlI.json.items) || []).some(function (x) { return x && x.key === 't-evilpurge' }),
      'I6 非法条目仍在列表里（拒绝操作，而不是悄悄吃掉记录）')
    // 清掉本节的非法样本，别污染后面真 HTTP 全链路的计数
    try { fs.rmSync(evilDir, { recursive: true, force: true }) } catch (_) {}
    try { fs.rmSync(evilOut, { force: true }) } catch (_) {}

    // ── M ① 删除时记下原会话组（manifest.sess / 外部墓碑.sess）────────
    section('M ① 删除时记下原会话组（manifest.sess / 外部墓碑.sess）')
    const noteM = path.join(docsDir, '分组笔记.md')
    fs.writeFileSync(noteM, '分组笔记内容\n', 'utf8')
    api.canvases.set('cv-sess', {
      id: 'cv-sess', title: '分组笔记', type: 'document', content: '分组笔记内容\n',
      version: 1, filePath: noteM.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 50,
    })
    writeSession(docsDir, 'session-x', { activeId: 'cv-sess', ids: ['cv-sess'] })
    writeSession(docsDir, 'session-y', { activeId: null, ids: ['cv-sess'] })
    const rM = await post(routes, '/api/canvas/delete', { id: 'cv-sess' })
    eq(rM.status, 200, 'M1 删除 200')
    const movedM = (rM.json && rM.json.movedTo) || ''
    const manM = readJsonFile(manifestPathOf(docsDir, movedM))
    const itM = (manM && manM.items && manM.items[0]) || {}
    ok(Array.isArray(itM.sess), 'M2 ★ manifest 条目里有 sess 数组（实际 ' + JSON.stringify(itM.sess) + '）')
    eq(JSON.stringify(itM.sess), JSON.stringify(['session-x', 'session-y']),
      'M3 ★ 记下所有含该 id 的会话键（按文件名排序）')
    eq((readSession(docsDir, 'session-x') || {}).ids.indexOf('cv-sess'), -1, 'M4 删除后 session-x 里已摘掉')
    eq((readSession(docsDir, 'session-y') || {}).ids.indexOf('cv-sess'), -1, 'M5 删除后 session-y 里已摘掉')
    // 外部文件墓碑同样要记 sess（否则恢复后同样掉进未归属）
    const extM = path.join(outside, '分组外部.md')
    fs.writeFileSync(extM, '分组外部内容\n', 'utf8')
    api.canvases.set('cv-sessext', {
      id: 'cv-sessext', title: '分组外部', type: 'document', content: '分组外部内容\n',
      version: 1, filePath: extM.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 51,
    })
    writeSession(docsDir, 'session-extgrp', { activeId: 'cv-sessext', ids: ['cv-sessext'] })
    const rM2 = await post(routes, '/api/canvas/delete', { id: 'cv-sessext' })
    eq(rM2.status, 200, 'M6 外部文件删除 200')
    const tombM = ((readJsonFile(path.join(docsDir, '.trash', 'external.json')) || {}).items || [])[0] || {}
    eq(JSON.stringify(tombM.sess), JSON.stringify(['session-extgrp']), 'M7 ★ 外部墓碑也记 sess')
    eq(fs.existsSync(extM), true, 'M8 外部原文件仍在（记 sess 不影响「不删文件」）')
    // 外部墓碑恢复也要回原分组（与内部文件同一套 sess 逻辑）
    const rM3 = await post(routes, '/api/canvas/trash/restore', { key: tombM.key })
    eq(rM3.status, 200, 'M9 外部条目恢复 200')
    eq(rM3.json && rM3.json.sessRestored, true, 'M10 ★ 外部条目恢复也回到原分组（sessRestored:true）')
    eq((readSession(docsDir, 'session-extgrp') || {}).ids && readSession(docsDir, 'session-extgrp').ids[0],
      'cv-sessext', 'M11 ★ session-extgrp 的 ids 最前面是它')
    eq(fs.existsSync(extM), true, 'M12 恢复后外部原文件仍在')

    // ── N ② 恢复 → 回到原会话组（ids 最前；scope=groups 不在未归属）──
    section('N ② 恢复 → 回到原会话组（ids 最前；scope=groups 不在未归属）')
    const keyM = String(itM.key || '')
    const rN = await post(routes, '/api/canvas/trash/restore', { key: keyM })
    eq(rN.status, 200, 'N1 恢复 200')
    eq(rN.json && rN.json.sessRestored, true, 'N2 ★ 返回 sessRestored:true')
    const sessX = readSession(docsDir, 'session-x') || { ids: [] }
    const sessY = readSession(docsDir, 'session-y') || { ids: [] }
    eq(sessX.ids[0], 'cv-sess', 'N3 ★ session-x 的 ids 最前面就是它')
    eq(sessY.ids[0], 'cv-sess', 'N4 ★ session-y 的 ids 最前面也是它（记了几个组就放回几个）')
    eq(sessX.ids.filter(function (x) { return x === 'cv-sess' }).length, 1, 'N5 同一组里没有重复')
    const groupsN = await get(routes, '/api/canvas/list', 'scope=groups')
    eq(groupsN.status, 200, 'N6 scope=groups 200')
    const gN = (((groupsN.json && groupsN.json.groups) || []).filter(function (g) {
      return (g.ids || []).indexOf('cv-sess') >= 0
    }))[0] || null
    ok(!!gN, 'N7 ★ scope=groups 里回到了某个会话组')
    eq(gN && gN.sid, 'session-x', 'N8 归一后落在真会话组 session-x（既有「一篇只归一个组」规则）')
    const groupedN = new Set()
    ;((groupsN.json && groupsN.json.groups) || []).forEach(function (g) {
      (g.ids || []).forEach(function (id) { groupedN.add(id) })
    })
    eq(groupedN.has('cv-sess'), true, 'N9 组 ids 里确实有它')
    const unattachedN = ((groupsN.json && groupsN.json.canvases) || [])
      .map(function (c) { return c && c.id })
      .filter(function (id) { return id && !groupedN.has(id) })
    eq(unattachedN.indexOf('cv-sess'), -1, 'N10 ★ 不在「未归属」里')

    // ── O ③ 历史条目（manifest 没有 sess）→ 未归属 + sessRestored:false ──
    section('O ③ 历史条目（manifest 无 sess）→ 未归属 + sessRestored:false')
    const histBatchO = '20260103-000000'
    const histDirO = path.join(docsDir, '.trash', histBatchO)
    fs.mkdirSync(histDirO, { recursive: true })
    fs.writeFileSync(path.join(histDirO, '历史无分组.md'), '历史无分组内容\n', 'utf8')
    fs.writeFileSync(path.join(histDirO, 'manifest.json'), JSON.stringify({
      at: '2026-01-03T00:00:00+08:00',
      items: [{
        key: 't-nosess', id: 'cv-nosess', title: '历史无分组', kind: 'internal',
        originalRel: '历史无分组.md', fileRel: '历史无分组.md', size: 24, at: '2026-01-03T00:00:00+08:00',
      }],
    }, null, 2), 'utf8')
    const rO = await post(routes, '/api/canvas/trash/restore', { key: 't-nosess' })
    eq(rO.status, 200, 'O1 历史条目恢复 200')
    eq(rO.json && rO.json.id, 'cv-nosess', 'O2 沿用 manifest 里的原 id')
    eq(rO.json && rO.json.sessRestored, false, 'O3 ★ 没有 sess → sessRestored:false（不猜归属）')
    ok(api.canvases.has('cv-nosess'), 'O4 画布已重新登记')
    const groupsO = await get(routes, '/api/canvas/list', 'scope=groups')
    const groupedO = new Set()
    ;((groupsO.json && groupsO.json.groups) || []).forEach(function (g) {
      (g.ids || []).forEach(function (id) { groupedO.add(id) })
    })
    eq(groupedO.has('cv-nosess'), false, 'O5 ★ 进「未归属」（没有任何组含它）')
    let sessHasO = false
    try {
      fs.readdirSync(path.join(docsDir, '.sessions')).filter(function (f) { return /\.json$/i.test(f) })
        .forEach(function (f) {
          const j = readJsonFile(path.join(docsDir, '.sessions', f))
          if (j && Array.isArray(j.ids) && j.ids.indexOf('cv-nosess') >= 0) sessHasO = true
        })
    } catch (_) {}
    eq(sessHasO, false, 'O6 不猜归属：没有任何会话文件被塞进它')

    // ── P ④ 原会话文件被删 → 恢复不报错、sessRestored:false ─────────
    section('P ④ 原会话文件被删 → 恢复不报错、sessRestored:false')
    const noteP = path.join(docsDir, '会话没了.md')
    fs.writeFileSync(noteP, '会话没了内容\n', 'utf8')
    api.canvases.set('cv-gone', {
      id: 'cv-gone', title: '会话没了', type: 'document', content: '会话没了内容\n',
      version: 1, filePath: noteP.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 52,
    })
    writeSession(docsDir, 'session-gone', { activeId: 'cv-gone', ids: ['cv-gone'] })
    const rP0 = await post(routes, '/api/canvas/delete', { id: 'cv-gone' })
    const manP = readJsonFile(manifestPathOf(docsDir, (rP0.json && rP0.json.movedTo) || ''))
    const itP = (manP && manP.items && manP.items[0]) || {}
    eq(JSON.stringify(itP.sess), JSON.stringify(['session-gone']), 'P1 manifest 记下了 session-gone')
    fs.rmSync(path.join(docsDir, '.sessions', 'session-gone.json'), { force: true })
    const rP = await post(routes, '/api/canvas/trash/restore', { key: itP.key })
    eq(rP.status, 200, 'P2 ★ 会话文件不在也照样恢复 200')
    eq(rP.json && rP.json.sessRestored, false, 'P3 ★ sessRestored:false')
    ok(api.canvases.has('cv-gone'), 'P4 画布重新登记')
    eq(fs.existsSync(path.join(docsDir, '.sessions', 'session-gone.json')), false, 'P5 不凭空重建已删掉的会话文件')

    // ── Q ⑤ 客户端文案：按钮「回收」/ 移到 canvas-docs/.trash/ / 永久删除不变 ──
    section('Q ⑤ 客户端文案：按钮「回收」/ 移到 canvas-docs/.trash/ / 永久删除不变')
    const cliQ = fs.readFileSync(path.join(ROOT, CLIENT), 'utf8')
    ok(/cf\.busy \? '回收中…' : '回收'/.test(cliQ), 'Q1 ★ 确认条按钮文案是「回收」')
    ok(cliQ.indexOf("'回收《'") >= 0, 'Q2 ★ 确认条开头是「回收《标题》」')
    ok(cliQ.indexOf('文件会移到 canvas-docs/.trash/，可在回收站恢复') >= 0,
      'Q3 ★ 内部文件确认文案写明「移到 canvas-docs/.trash/，可在回收站恢复」')
    ok(cliQ.indexOf('这是外部文件：只注销登记，不会删除原文件') >= 0, 'Q4 外部文件确认文案口径不变')
    ok(cliQ.indexOf("title: '移到回收站'") >= 0, 'Q5 ★ 文档行 ✕ 的 tooltip 是「移到回收站」')
    eq(cliQ.indexOf("'删除《' + (c.title || c.id) + '》？文件会移到"), -1, 'Q6 确认条不再写「删除《X》」')
    ok(cliQ.indexOf("'删除中…' : '删除'") < 0, 'Q7 按钮忙碌态不再写「删除中…」')
    ok(cliQ.indexOf('永久删除《') >= 0 && cliQ.indexOf('文件将不能恢复') >= 0,
      'Q8 ★ 永久删除那处文案保持不变')
    ok(cliQ.indexOf('已回收《') >= 0, 'Q9 删除成功的轻提示改成「已回收」')
    ok(cliQ.indexOf('未找回原分组') >= 0, 'Q10 恢复但没找回原分组时有可见提示')

    // ── J 客户端接线（静态检查）──────────────────────────────────────
    section('J 客户端：清单标题栏「🗑 回收站（N）」+ 回收站视图（恢复 / 永久删除 / 清空）')
    const cli = fs.readFileSync(path.join(ROOT, CLIENT), 'utf8')
    ok(/fetch\('\/api\/canvas\/trash'/.test(cli), 'J1 拉回收站列表 → GET /api/canvas/trash')
    ok(/fetch\('\/api\/canvas\/trash\/restore'/.test(cli), 'J2 恢复 → POST /api/canvas/trash/restore')
    ok(/fetch\('\/api\/canvas\/trash\/purge'/.test(cli), 'J3 永久删除 → POST /api/canvas/trash/purge')
    ok(/fetch\('\/api\/canvas\/trash\/empty'/.test(cli), 'J4 清空 → POST /api/canvas/trash/empty')
    ok(cli.indexOf('🗑 回收站（') >= 0, 'J5 标题栏有「🗑 回收站（N）」')
    ok(cli.indexOf('返回清单') >= 0, 'J6 回收站视图有「← 返回清单」')
    ok(cli.indexOf('永久删除') >= 0, 'J7 行内有「永久删除」')
    ok(cli.indexOf('清空回收站') >= 0, 'J8 顶部有「清空回收站」')
    ok(cli.indexOf('回收站是空的') >= 0, 'J9 空态文案「回收站是空的」')
    ok(cli.indexOf('已恢复《') >= 0, 'J10 恢复成功提示「已恢复《X》」')
    ok(cli.indexOf('文件将') >= 0 && cli.indexOf('不能恢复') >= 0, 'J11 内部文件永久删除二次确认写明「不能恢复」')
    ok(cli.indexOf('不会被删') >= 0, 'J12 外部文件永久删除确认写明「原文件不会被删」')
    ok(cli.indexOf('data-ccv-doc-trash-open') >= 0, 'J13 回收站入口有稳定钩子 data-ccv-doc-trash-open')
    ok(cli.indexOf('data-ccv-doc-trash-restore') >= 0, 'J14 恢复按钮有稳定钩子')
    ok(cli.indexOf('data-ccv-doc-trash-purge') >= 0, 'J15 永久删除按钮有稳定钩子')
    ok(cli.indexOf('data-ccv-doc-trash-empty') >= 0, 'J16 清空按钮有稳定钩子')
    ok(cli.indexOf('data-ccv-doc-trash-view') >= 0, 'J17 回收站视图有稳定钩子')
    ok(cli.indexOf("kind === 'external'") >= 0 || cli.indexOf('kind==="external"') >= 0, 'J18 按 kind 区分外部条目')
    ok(cli.indexOf('内部') >= 0 && cli.indexOf('外部') >= 0, 'J19 行内显示来源「内部 / 外部」')
    eq(cli.indexOf('window.confirm('), -1, 'J20 不用 window.confirm（就地确认）')
    ok(/disabled:\s*!s\.trashN/.test(cli), 'J21 回收站为空时入口禁用/灰')
    ok(/trashN/.test(cli), 'J22 用条目数 N 渲染入口')

    // ── J2 真渲染：假 React + 最终拼装产物，把清单页和回收站页各画一次 ──
    section('J2 客户端回收站视图：真渲染（假 React + 最终拼装产物）')
    const listRender = renderDocsView(null)
    ok(listRender.text.indexOf('🗑 回收站（0）') >= 0, 'J23 清单页渲染出「🗑 回收站（0）」')
    ok(listRender.nodes.some(function (n) { return n.props && n.props['data-ccv-doc-trash-open'] && n.props.disabled === true }),
      'J24 0 条时入口 disabled（禁用/灰）')
    const trashRender = renderDocsView({
      trashView: true, trashLoading: false, trashN: 2,
      trash: [
        { key: 't-r1', title: '旧笔记', kind: 'internal', deletedAt: '2026-11-30T10:00:00+08:00', size: 2048, id: 'cv-r1' },
        { key: 't-r2', title: '外部文档', kind: 'external', deletedAt: '2026-11-30T11:00:00+08:00', size: 3090, id: 'cv-r2', absPath: 'H:/x/y.md' },
      ],
    })
    ok(trashRender.text.indexOf('←') >= 0 && trashRender.text.indexOf('回收站') >= 0, 'J25 回收站视图有「←」和标题「回收站」')
    ok(trashRender.text.indexOf('清空回收站') >= 0, 'J26 顶部渲染出「清空回收站」')
    ok(trashRender.text.indexOf('2 项') >= 0, 'J27 顶部显示条目数')
    ok(trashRender.text.indexOf('旧笔记') >= 0 && trashRender.text.indexOf('外部文档') >= 0, 'J28 渲染出两条条目标题')
    ok(trashRender.text.indexOf('内部') >= 0 && trashRender.text.indexOf('外部') >= 0, 'J29 来源标签「内部 / 外部」都渲染出来')
    // 2026-12-01 修：J30 原来把「10:00」写死 —— 那是 +08:00 下的本地时间，
  //   CI 用 UTC 跑就变成 02:00 ✗（不是 bug，是断言假定了时区）。
  //   现在按**同一套本地时间规则**现算期望值：任何时区都成立 ✓
  ;(function () {
    var d0 = new Date('2026-11-30T10:00:00+08:00')
    var p2 = function (n) { return String(n).padStart(2, '0') }
    var expTime = d0.getFullYear() + '-' + p2(d0.getMonth() + 1) + '-' + p2(d0.getDate())
      + ' ' + p2(d0.getHours()) + ':' + p2(d0.getMinutes())
    ok(trashRender.text.indexOf(expTime + ' · 2.0 KB') >= 0,
      'J30 删除时间 + 大小格式化正确（本地时区下应为 ' + expTime + '）')
  })()
    ok(trashRender.text.indexOf('恢复') >= 0 && trashRender.text.indexOf('永久删除') >= 0, 'J31 每行有「恢复」「永久删除」')
    ok(trashRender.hasProp('data-ccv-doc-trash-view'), 'J32 回收站视图有 data-ccv-doc-trash-view')
    ok(trashRender.hasProp('data-ccv-doc-trash-restore'), 'J33 恢复按钮有钩子')
    ok(trashRender.hasProp('data-ccv-doc-trash-purge'), 'J34 永久删除按钮有钩子')
    ok(!trashRender.hasProp('data-ccv-doc-trash-open'), 'J35 回收站视图里不再出现入口按钮（避免重复）')

    // ── K 宿主守卫（实现细节不能悄悄退化）────────────────────────────
    section('K 宿主守卫：删除写 manifest/墓碑、路由薄封装、confirm 强校验')
    const mut = fs.readFileSync(path.join(ROOT, HOST_DIR, '05-mutations.js'), 'utf8')
    ok(/appendTrashManifestItem\(/.test(mut), 'K1 deleteCanvasDoc 里写 manifest')
    ok(/appendExternalTombstone\(/.test(mut), 'K2 外部文件写墓碑')
    ok(/TRASH_EXTERNAL_NAME = 'external\.json'/.test(mut), 'K3 墓碑固定写到 external.json')
    ok(/function listTrashItems/.test(mut) && /function restoreTrashItem/.test(mut) && /function purgeTrashItem/.test(mut) && /function emptyTrash/.test(mut),
      'K4 回收站四个实现函数都在 05-mutations.js')
    ok(/rawConfirm !== true/.test(mut), 'K5 emptyTrash 强校验 confirm === true')
    ok(/isSafeTrashRel/.test(mut) && /resolveInsideAbs/.test(mut), 'K6 有路径穿越校验')
    ok(/trashLegacyKey/.test(mut), 'K7 历史批次 key 确定性合成')
    ok(/uniqueRestoreAbs/.test(mut), 'K8 同名恢复用「-恢复N」唯一化')
    const http09 = fs.readFileSync(path.join(ROOT, HOST_DIR, '09-http.js'), 'utf8')
    ok(/path: '\/api\/canvas\/trash'/.test(http09), 'K9 09-http.js 注册 GET /api/canvas/trash')
    ok(/path: '\/api\/canvas\/trash\/restore'/.test(http09), 'K10 注册 restore')
    ok(/path: '\/api\/canvas\/trash\/purge'/.test(http09), 'K11 注册 purge')
    ok(/path: '\/api\/canvas\/trash\/empty'/.test(http09), 'K12 注册 empty')
    ok(/restoreTrashItem\(body && body\.key\)/.test(http09), 'K13 路由调用共享实现（不复制逻辑）')

    // ── L 真 HTTP 全链路：删除 → trash → 恢复 → 再删 → purge → empty ──
    section('L 真 HTTP 全链路：删除 → GET trash → restore → 再删 → purge → empty')
    http1 = await startRealHttp(routes)
    const smoke = path.join(docsDir, '冒烟-回收站.md')
    fs.writeFileSync(smoke, '# 冒烟\n\n全链路\n', 'utf8')
    api.canvases.set('cv-smoke', {
      id: 'cv-smoke', title: '冒烟-回收站', type: 'document', content: '# 冒烟\n\n全链路\n',
      version: 1, filePath: smoke.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 1,
    })
    const lDel1 = await realRequest(http1.port, 'POST', '/api/canvas/delete', { id: 'cv-smoke' })
    console.log('  [真 HTTP] POST /api/canvas/delete → ' + lDel1.status + ' ' + lDel1.body)
    eq(lDel1.status, 200, 'L1 真 HTTP 删除 200')
    const lTrash1 = await realRequest(http1.port, 'GET', '/api/canvas/trash')
    console.log('  [真 HTTP] GET /api/canvas/trash → ' + lTrash1.status + ' ' + lTrash1.body)
    eq(lTrash1.status, 200, 'L2 真 HTTP GET trash 200')
    eq((lTrash1.json && lTrash1.json.total) || 0, 1, 'L3 真 HTTP 回收站 1 条')
    const lKey1 = (lTrash1.json && lTrash1.json.items && lTrash1.json.items[0] && lTrash1.json.items[0].key) || ''
    const lRestore = await realRequest(http1.port, 'POST', '/api/canvas/trash/restore', { key: lKey1 })
    console.log('  [真 HTTP] POST /api/canvas/trash/restore → ' + lRestore.status + ' ' + lRestore.body)
    eq(lRestore.status, 200, 'L4 真 HTTP 恢复 200')
    eq(lRestore.json && lRestore.json.id, 'cv-smoke', 'L5 真 HTTP 恢复沿用原 id')
    eq(fs.existsSync(smoke), true, 'L6 真 HTTP 恢复后文件回来了')
    const lDel2 = await realRequest(http1.port, 'POST', '/api/canvas/delete', { id: 'cv-smoke' })
    eq(lDel2.status, 200, 'L7 真 HTTP 再删一次 200')
    const lTrash2 = await realRequest(http1.port, 'GET', '/api/canvas/trash')
    const lKey2 = (lTrash2.json && lTrash2.json.items && lTrash2.json.items[0] && lTrash2.json.items[0].key) || ''
    ok(!!lKey2, 'L8 真 HTTP 又拿到一条回收站 key')
    const lPurge = await realRequest(http1.port, 'POST', '/api/canvas/trash/purge', { key: lKey2 })
    console.log('  [真 HTTP] POST /api/canvas/trash/purge → ' + lPurge.status + ' ' + lPurge.body)
    eq(lPurge.status, 200, 'L9 真 HTTP 永久删除 200')
    eq(lPurge.json && lPurge.json.deletedFile, true, 'L10 真 HTTP deletedFile:true')
    const lTrash3 = await realRequest(http1.port, 'GET', '/api/canvas/trash')
    eq((lTrash3.json && lTrash3.json.total) || 0, 0, 'L11 真 HTTP 回收站空')
    // 再放两篇内部 + 一篇外部，全删后一次清空
    const sm2 = path.join(docsDir, '冒烟-清空1.md')
    const sm3 = path.join(docsDir, '冒烟-清空2.md')
    fs.writeFileSync(sm2, '清空1\n', 'utf8')
    fs.writeFileSync(sm3, '清空2\n', 'utf8')
    const smExt = path.join(outside, '冒烟-外部.md')
    fs.writeFileSync(smExt, '冒烟外部内容\n', 'utf8')
    const bytesSmExt = fs.readFileSync(smExt)
    api.canvases.set('cv-sm2', { id: 'cv-sm2', title: '冒烟-清空1', type: 'document', content: '清空1\n', version: 1, filePath: sm2.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 1 })
    api.canvases.set('cv-sm3', { id: 'cv-sm3', title: '冒烟-清空2', type: 'document', content: '清空2\n', version: 1, filePath: sm3.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 1 })
    api.canvases.set('cv-smExt', { id: 'cv-smExt', title: '冒烟-外部', type: 'document', content: '冒烟外部内容\n', version: 1, filePath: smExt.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 1 })
    for (const c of ['cv-sm2', 'cv-sm3', 'cv-smExt']) await realRequest(http1.port, 'POST', '/api/canvas/delete', { id: c })
    const lTrash4 = await realRequest(http1.port, 'GET', '/api/canvas/trash')
    eq((lTrash4.json && lTrash4.json.total) || 0, 3, 'L12 真 HTTP 清空前 3 条')
    const lEmpty = await realRequest(http1.port, 'POST', '/api/canvas/trash/empty', { confirm: true })
    console.log('  [真 HTTP] POST /api/canvas/trash/empty → ' + lEmpty.status + ' ' + lEmpty.body)
    eq(lEmpty.status, 200, 'L13 真 HTTP 清空 200')
    eq(lEmpty.json && lEmpty.json.removed, 3, 'L14 真 HTTP removed:3')
    const lTrash5 = await realRequest(http1.port, 'GET', '/api/canvas/trash')
    eq((lTrash5.json && lTrash5.json.total) || 0, 0, 'L15 真 HTTP 清空后回收站为空')
    eq(fs.existsSync(smExt), true, 'L16 ★ 真 HTTP 清空后外部原文件仍在')
    eq(readTextIf(smExt), bytesSmExt.toString('utf8'), 'L17 ★ 真 HTTP 清空后外部原文件内容不变')
    // ★ task-39：真 HTTP「删除（带会话）→ 恢复 → scope=groups 回到原组」★
    const smSess = path.join(docsDir, '冒烟-分组.md')
    fs.writeFileSync(smSess, '# 冒烟分组\n', 'utf8')
    api.canvases.set('cv-smSess', {
      id: 'cv-smSess', title: '冒烟-分组', type: 'document', content: '# 冒烟分组\n',
      version: 1, filePath: smSess.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 1,
    })
    writeSession(docsDir, 'session-smoke', { activeId: 'cv-smSess', ids: ['cv-smSess'] })
    const lDelS = await realRequest(http1.port, 'POST', '/api/canvas/delete', { id: 'cv-smSess' })
    console.log('  [真 HTTP] 删除（带会话）→ ' + lDelS.status + ' ' + lDelS.body)
    eq(lDelS.status, 200, 'L18 真 HTTP 删除（带会话）200')
    const lTrashS = await realRequest(http1.port, 'GET', '/api/canvas/trash')
    const lRowS = itemByTitle((lTrashS.json && lTrashS.json.items) || [], '冒烟-分组')
    ok(!!lRowS, 'L19 回收站里能找到它')
    const lRestS = await realRequest(http1.port, 'POST', '/api/canvas/trash/restore', { key: lRowS && lRowS.key })
    console.log('  [真 HTTP] 恢复（带会话）→ ' + lRestS.status + ' ' + lRestS.body)
    eq(lRestS.status, 200, 'L20 真 HTTP 恢复 200')
    eq(lRestS.json && lRestS.json.sessRestored, true, 'L21 ★ 真 HTTP 恢复 sessRestored:true')
    const lGroupsS = await realRequest(http1.port, 'GET', '/api/canvas/list?scope=groups')
    const lGroupS = (((lGroupsS.json && lGroupsS.json.groups) || []).filter(function (g) {
      return (g.ids || []).indexOf('cv-smSess') >= 0
    }))[0] || null
    console.log('  [真 HTTP] scope=groups 命中组 → ' + JSON.stringify(lGroupS))
    ok(!!lGroupS, 'L22 ★ 真 HTTP scope=groups 里回到会话组')
    eq(lGroupS && lGroupS.sid, 'session-smoke', 'L23 ★ 回到原组 session-smoke')
    const lGroupedS = new Set()
    ;((lGroupsS.json && lGroupsS.json.groups) || []).forEach(function (g) {
      (g.ids || []).forEach(function (id) { lGroupedS.add(id) })
    })
    eq(lGroupedS.has('cv-smSess'), true, 'L24 在组里（不是未归属）')
  } finally {
    try { if (http1 && http1.server) http1.server.close() } catch (_) {}
    try { fs.rmSync(base, { recursive: true, force: true }) } catch (_) {}
  }

  console.log('\n' + (fail ? '✗ 有失败' : '✓ 全部通过') + '：' + pass + ' 通过 / ' + fail + ' 失败')
  process.exit(fail ? 1 : 0)
}

main().catch(function (e) {
  console.error('\n✗ 测试自身异常：' + (e && e.stack || e))
  console.log('\n✗ 有失败：0 通过 / 1 失败')
  process.exit(1)
})
