#!/usr/bin/env node
// 话布文档 · 「删除文档」（2026-11-30 主人：「话布文档缺少删除文档的功能」）
//   node tools/test-doc-delete.cjs
//
// 语义（任务书 task-37，安全第一，不硬删）：
//   · docsDir 内的文件   → 移到 canvas-docs/.trash/<YYYYMMDD-HHmmss>/<原相对路径>，**不删**
//   · 外部导入的文件     → **只注销登记，绝不删原文件**（响应 fileKept:true）
//   · 注销要一起做干净   → canvases / 所有 .sessions/*.json 的 ids / activeId / persistMeta
//   · 幂等               → 再删同一个 id = 404（已不存在）
//
// 被测对象（加载**真实源码**，不照抄实现 —— 与 tools/test-doc-import.cjs 同一办法）：
//   src/features/doc-canvas/05-mutations.js    deleteCanvasDoc（移回收站 + 注销）
//   src/features/doc-canvas/09-http.js         POST /api/canvas/delete（路由）
//   src/features/doc-canvas/11-canvas-extras.js 旧的不安全删除路由必须已移除
//   src/client/features/doc-canvas.js          客户端交互（悬停 ✕ / 就地确认 / 刷新清单）
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')
const { Readable } = require('stream')

const ROOT = path.join(__dirname, '..')
const HOST_DIR = 'src/features/doc-canvas'
const ROUTE = '/api/canvas/delete'
const CLIENT = 'src/client/features/doc-canvas.js'

let pass = 0
let fail = 0
function ok(c, m) { if (c) { pass++ } else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) {
  ok(a === b, m + '（实际 ' + JSON.stringify(a) + '，期望 ' + JSON.stringify(b) + '）')
}
function section(t) { console.log('\n── ' + t + ' ──') }
function json(s) { try { return JSON.parse(s) } catch (_) { return null } }
function enc(s) { return encodeURIComponent(s) }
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

// 把真实宿主源码拼成一个闭包跑（与 test-doc-import.cjs 完全同一套路）
function loadHostFeature(docsPath, baseDir) {
  const need = ['00-bind.js', '03-state.js', '04-persistence.js', '05-mutations.js', '09-http.js']
  const missing = need.filter(function (f) { return !fs.existsSync(path.join(ROOT, HOST_DIR, f)) })
  if (missing.length) throw new Error('缺少源文件：' + missing.join(', '))

  const routes = {}
  // 假 webServer 与真实现同语义：重复 exact 路由直接 throw（dsh-host-webserver register()）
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
    // 真宿主里是 timer 服务的防抖；这里用一个最小实现（测试不依赖它的时序）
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
  // 假的 fs 服务：resolve 原样返回，读/写真落盘（临时目录）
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
  autoRegisterLooseDocs: typeof autoRegisterLooseDocs === 'function' ? autoRegisterLooseDocs : null,
  canvasFileIsExternal: typeof canvasFileIsExternal === 'function' ? canvasFileIsExternal : null,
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

// ══════════════════════════════════════════════════════════════════════
async function main() {
  console.log('\n══ 话布文档 · 删除文档（移回收站 + 注销；外部文件只注销不删）══')

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv-doc-delete-'))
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

    // ── A 装配 ────────────────────────────────────────────────────────
    section('A 装配（路由 / 函数 / 只收 POST）')
    ok(!!api.deleteCanvasDoc, 'A1 05-mutations.js 暴露了 deleteCanvasDoc')
    ok(typeof routes[ROUTE] === 'function', 'A2 注册了 POST ' + ROUTE)
    ok(typeof routes['/api/canvas/list'] === 'function' && typeof routes['/api/canvas/read'] === 'function',
      'A3 既有 exact 路由没被撞掉（list/read 都在）')
    const g0 = await get(routes, ROUTE)
    eq(g0.status, 405, 'A4 GET ' + ROUTE + ' → 405（只收 POST）')

    // ── B docsDir 内的文档：文件进 .trash，登记/会话/activeId 全清 ──────
    section('B ① docsDir 内的文档 → 移到 .trash/<ts>/，登记与会话一起清')
    const noteA = path.join(docsDir, '笔记A.md')
    fs.writeFileSync(noteA, '# 笔记A\n\n正文一字不差\n', 'utf8')
    const bytesA = fs.readFileSync(noteA)
    const noteOther = path.join(docsDir, '其他.md')
    fs.writeFileSync(noteOther, '# 其他\n', 'utf8')
    api.canvases.set('cv-a', {
      id: 'cv-a', title: '笔记A', type: 'document', content: '# 笔记A\n\n正文一字不差\n',
      version: 3, filePath: noteA.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 100,
    })
    api.canvases.set('cv-other', {
      id: 'cv-other', title: '其他', type: 'document', content: '# 其他\n',
      version: 1, filePath: noteOther, history: [], redoStack: [], dirty: false, updatedAt: 50,
    })
    writeSession(docsDir, 'session-a', { activeId: 'cv-a', ids: ['cv-a', 'cv-other'] })
    writeSession(docsDir, 'session-b', { activeId: 'cv-a', ids: ['cv-a'] })
    api.setActiveId('cv-a')

    const rB = await post(routes, ROUTE, { id: 'cv-a' })
    eq(rB.status, 200, 'B1 200')
    ok(!!(rB.json && rB.json.ok === true), 'B2 ok:true')
    eq(rB.json && rB.json.id, 'cv-a', 'B3 回显 id')
    eq(rB.json && rB.json.title, '笔记A', 'B4 回显 title')
    eq(rB.json && rB.json.fileKept, undefined, 'B5 内部文件没有 fileKept（不是"保留原文件"路径）')
    const moved = (rB.json && rB.json.movedTo) || ''
    ok(/^\.trash\/\d{8}-\d{6}\/笔记A\.md$/.test(moved),
      'B6 movedTo = .trash/<YYYYMMDD-HHmmss>/<原相对路径>（实际 ' + JSON.stringify(moved) + '）')
    eq(fs.existsSync(noteA), false, 'B7 原位置的文件已经不在了（移走，不是复制残留）')
    const trashFile = moved ? path.join(docsDir, moved) : ''
    ok(!!trashFile && fs.existsSync(trashFile), 'B8 回收站里确实有这份文件')
    eq(trashFile ? fs.readFileSync(trashFile).toString('utf8') : '', bytesA.toString('utf8'),
      'B9 回收站里的内容与删除前**逐字节一致**')
    eq(api.canvases.has('cv-a'), false, 'B10 内存登记表里没有了')
    eq(metaHas(docsDir, 'cv-a'), false, 'B11 落盘的 .canvases.json 里也没有了')
    const sa = readSession(docsDir, 'session-a')
    eq(JSON.stringify(sa && sa.ids), JSON.stringify(['cv-other']), 'B12 会话 A 的 ids 里已移除')
    eq(sa && sa.activeId, 'cv-other', 'B13 会话 A 的 activeId 自动换成本组下一篇')
    const sb = readSession(docsDir, 'session-b')
    eq(JSON.stringify(sb && sb.ids), '[]', 'B14 只有这一篇的会话 B：ids 清空（组保留为空组）')
    eq(sb && sb.activeId, null, 'B15 会话 B 的 activeId → null')
    eq(api.getActiveId(), 'cv-other', 'B16 宿主 activeId 换成同会话另一篇（不是随便挑）')
    eq((readMeta(docsDir) || {}).activeId, 'cv-other', 'B17 meta 里落盘的 activeId 也换了')

    // B18：删除前把未落盘的内存内容补进文件 → 回收站里是"用户看到的那一版"
    section('B2 未落盘改动：先补写再移动（回收站里不能是旧版本）')
    const noteDirty = path.join(docsDir, '未落盘.md')
    fs.writeFileSync(noteDirty, '旧版本\n', 'utf8')
    api.canvases.set('cv-dirty', {
      id: 'cv-dirty', title: '未落盘', type: 'document', content: '内存里的新版本\n',
      version: 9, filePath: noteDirty, history: [], redoStack: [], dirty: true, updatedAt: 10,
    })
    const rB2 = await post(routes, ROUTE, { id: 'cv-dirty' })
    eq(rB2.status, 200, 'B18 200')
    const movedDirty = (rB2.json && rB2.json.movedTo) || ''
    const trashDirty = movedDirty ? path.join(docsDir, movedDirty) : ''
    eq(trashDirty ? fs.readFileSync(trashDirty, 'utf8') : '', '内存里的新版本\n',
      'B19 回收站里保存的是内存里的最新内容（先落盘再移动）')

    // B20/B21：删除要**持久**——回收站里的 .md 不能被「重启自动补登记」复活
    //   （autoRegisterLooseDocs 只扫 docsDir 根下的 .md；.trash 是目录且以 . 开头 → 跳过）
    section('B3 不会在重启后「复活」（自动补登记不碰 .trash）')
    let addedLoose = -1
    try { addedLoose = await api.autoRegisterLooseDocs() } catch (e) { addedLoose = -2 }
    ok(addedLoose >= 0, 'B20 自动补登记能跑（返回值 ' + addedLoose + '）')
    eq(api.canvases.has('cv-a'), false, 'B21 补登记之后 cv-a 没有复活')
    eq(api.canvases.has('cv-dirty'), false, 'B22 补登记之后 cv-dirty 也没有复活')
    ok(!Array.from(api.canvases.values()).some(function (x) {
      return x && x.filePath && String(x.filePath).replace(/\\/g, '/').indexOf('/.trash/') >= 0
    }), 'B23 回收站里的文件不会被登记成画布（没有指向 .trash 的记录）')

    // ── C 外部文件：只注销登记，绝不删原文件 ──────────────────────────
    section('C ② 外部导入的文件 → 只注销登记，fileKept:true，原文件仍在')
    const ext = path.join(outside, '剑三乐器音域实测.md')
    fs.writeFileSync(ext, '# 外部文档\n\n这片文件不是话布的\n', 'utf8')
    const bytesExt = fs.readFileSync(ext)
    api.canvases.set('cv-ext', {
      id: 'cv-ext', title: '剑三乐器音域实测', type: 'document', content: '# 外部文档\n',
      version: 5, filePath: ext.replace(/\\/g, '/'), history: [], redoStack: [], dirty: false, updatedAt: 20,
    })
    writeSession(docsDir, 'session-c', { activeId: 'cv-ext', ids: ['cv-ext'] })
    const rC = await post(routes, ROUTE, { id: 'cv-ext' })
    eq(rC.status, 200, 'C1 200')
    eq(rC.json && rC.json.ok, true, 'C2 ok:true')
    eq(rC.json && rC.json.fileKept, true, 'C3 fileKept:true（明确告诉客户端原文件没动）')
    eq(rC.json && rC.json.movedTo, undefined, 'C4 没有 movedTo（没往回收站搬）')
    eq(fs.existsSync(ext), true, 'C5 ★ 外部原文件**仍在**')
    eq(fs.readFileSync(ext).toString('utf8'), bytesExt.toString('utf8'), 'C6 ★ 外部原文件内容逐字节不变')
    eq(api.canvases.has('cv-ext'), false, 'C7 登记表里已注销')
    eq(metaHas(docsDir, 'cv-ext'), false, 'C8 落盘 meta 里也已注销')
    const sc = readSession(docsDir, 'session-c')
    eq(JSON.stringify(sc && sc.ids), '[]', 'C9 会话清单里也移除了')
    eq(sc && sc.activeId, null, 'C10 activeId → null')
    eq(fs.existsSync(path.join(docsDir, '.trash', '20260101-000000', '剑三乐器音域实测.md')), false,
      'C11 外部文件绝不能被伪装成"进回收站"（哪都没搬）')

    // ── D activeId 命中被删文档、且没有同组下一篇 → null ──────────────
    section('D ③ activeId 命中被删文档：同组没有别的 → null')
    api.canvases.set('cv-solo', {
      id: 'cv-solo', title: '孤单的一篇', type: 'document', content: '',
      version: 1, filePath: null, history: [], redoStack: [], dirty: false, updatedAt: 5,
    })
    writeSession(docsDir, 'session-d', { activeId: 'cv-solo', ids: ['cv-solo'] })
    api.setActiveId('cv-solo')
    const rD = await post(routes, ROUTE, { id: 'cv-solo' })
    eq(rD.status, 200, 'D1 200（没有文件也允许删：只注销）')
    eq(api.getActiveId(), null, 'D2 activeId → null（同组没有别的文档）')
    eq((readMeta(docsDir) || {}).activeId, null, 'D3 meta 里的 activeId 也为 null')

    // ── E ④ 幂等 / 参数校验 ───────────────────────────────────────────
    section('E ④ 再删 → 404；缺 id / 非字符串 → 400')
    const rE1 = await post(routes, ROUTE, { id: 'cv-a' })
    eq(rE1.status, 404, 'E1 再删同一个 id → 404')
    ok(!!(rE1.json && typeof rE1.json.error === 'string' && rE1.json.error.length > 0), 'E2 404 有可读原因')
    const rE2 = await post(routes, ROUTE, {})
    eq(rE2.status, 400, 'E3 缺 id → 400')
    const rE3 = await post(routes, ROUTE, { id: 123 })
    eq(rE3.status, 400, 'E4 id 非字符串 → 400')
    const rE4 = await post(routes, ROUTE, { id: '   ' })
    eq(rE4.status, 400, 'E5 空白 id → 400')
    const rE5 = await post(routes, ROUTE, { id: 'cv-没这篇' })
    eq(rE5.status, 404, 'E6 不存在的 id → 404')

    // ── F 删除后清单里不再出现 ────────────────────────────────────────
    section('F ⑤ list?scope=groups 里不再出现；external 标记正确')
    const noteKeep = path.join(docsDir, '留下的.md')
    fs.writeFileSync(noteKeep, '# 留下\n', 'utf8')
    api.canvases.set('cv-keep', {
      id: 'cv-keep', title: '留下的', type: 'document', content: '# 留下\n',
      version: 1, filePath: noteKeep, history: [], redoStack: [], dirty: false, updatedAt: 30,
    })
    const ext2 = path.join(outside, '外部-清单.md')
    fs.writeFileSync(ext2, '# 外部清单\n', 'utf8')
    api.canvases.set('cv-ext2', {
      id: 'cv-ext2', title: '外部-清单', type: 'document', content: '# 外部清单\n',
      version: 1, filePath: ext2, history: [], redoStack: [], dirty: false, updatedAt: 25,
    })
    writeSession(docsDir, 'session-f', { activeId: 'cv-keep', ids: ['cv-keep'] })
    const gl = await get(routes, '/api/canvas/list', 'scope=groups')
    eq(gl.status, 200, 'F1 list?scope=groups 200')
    const allIds = []
    ;((gl.json && gl.json.groups) || []).forEach(function (g) {
      (g.ids || []).forEach(function (id) { allIds.push(id) })
    })
    ok(allIds.indexOf('cv-a') < 0 && allIds.indexOf('cv-ext') < 0 && allIds.indexOf('cv-solo') < 0,
      'F2 删除的 id 不在任何会话组里')
    const rows = (gl.json && gl.json.canvases) || []
    ok(!rows.some(function (c) { return c && (c.id === 'cv-a' || c.id === 'cv-ext') }), 'F3 全量清单 canvases 里也没有了')
    const rowKeep = rows.filter(function (c) { return c && c.id === 'cv-keep' })[0] || {}
    const rowExt = rows.filter(function (c) { return c && c.id === 'cv-ext2' })[0] || {}
    eq(rowKeep.external, false, 'F4 内部文档 external:false')
    eq(rowExt.external, true, 'F5 外部导入的文档 external:true（客户端据此说清"不删原文件"）')

    // ── G 客户端交互接线 ─────────────────────────────────────────────
    section('G 客户端：悬停 ✕ / 就地确认（无 window.confirm）/ 清缓存立刻消失')
    const cli = fs.readFileSync(path.join(ROOT, CLIENT), 'utf8')
    ok(/fetch\('\/api\/canvas\/delete'/.test(cli), 'G1 调 POST /api/canvas/delete')
    ok(/method:\s*'POST'/.test(cli), 'G2 请求方法 POST')
    ok(/JSON\.stringify\(\{ id: c\.id \}\)/.test(cli), 'G3 请求体 { id: c.id }')
    ok(cli.indexOf("'data-ccv-doc-delete'") >= 0, 'G4 文档行有稳定的 ✕ 钩子（data-ccv-doc-delete）')
    ok(cli.indexOf("'data-ccv-doc-delete-ok'") >= 0, 'G5 确认条里有「删除」')
    ok(cli.indexOf("'data-ccv-doc-delete-cancel'") >= 0, 'G6 确认条里有「取消」')
    ok(cli.indexOf("'data-ccv-doc-delete-error'") >= 0, 'G7 失败时就地红字（data-ccv-doc-delete-error）')
    eq(cli.indexOf('window.confirm('), -1, 'G8 不用 window.confirm(...)（就地确认条）')
    eq(/[^A-Za-z0-9_$]confirm\s*\(/.test(cli), false, 'G8b 全文件没有 confirm( 调用（注释里提到不算）')
    ok(/canvas-docs\/\.trash\//.test(cli), 'G9 确认文案写明文件会移到 canvas-docs/.trash/')
    ok(/不会删除原文件/.test(cli), 'G10 外部文件分支写清「不会删除原文件」')
    ok(/ccvGroupsCache\s*=\s*\{\s*at:\s*0/.test(cli), 'G11 成功后清清单缓存（ccvGroupsCache 归零）')
    // ★ 2026-11-30 task-39：主人要求口径改「回收」（文件只是移进回收站，不是真删）→
    //   成功轻提示同步改成「已回收《标题》」。这里只跟文案，断言条数不变。
    ok(/已回收《/.test(cli), 'G12 提示「已回收《标题》」（口径：回收不是删除）')
    ok(/opacity:\s*hv\s*\?\s*1\s*:\s*0/.test(cli), 'G13 ✕ 只在悬停时出现（opacity 跟随 hv）')
    ok(/ccvLastOpenedDoc/.test(cli), 'G14 记住最近打开的文档（删它时给提示）')
    ok(/ccvNextDocInGroup/.test(cli), 'G15 能找同组下一篇（删的是当前打开的那篇时自动打开）')
    ok(/draftDrop\(c\.id\)/.test(cli), 'G16 删除后清掉这篇的本地草稿')
    ok(/onDeleted/.test(cli) && /ccvDropDoc/.test(cli), 'G17 成功后把该 id 从当前数据里摘掉（立刻消失）')

    // ── H 宿主守卫：旧的不安全删除路由必须已移除 ──────────────────────
    section('H 守卫：旧路由（无人引用时 unlink 原文件）不许留着')
    const extras = fs.readFileSync(path.join(ROOT, HOST_DIR, '11-canvas-extras.js'), 'utf8')
    eq(extras.indexOf("'/api/canvas/delete'"), -1, 'H1 11-canvas-extras.js 不再注册 /api/canvas/delete（否则 duplicate route）')
    eq(extras.indexOf('fileDeleted'), -1, 'H2 旧的 fileDeleted 语义已移除')
    eq(extras.indexOf('unlinkSync(c.filePath)'), -1, 'H3 旧路由的硬删（unlink 画布文件）已移除')
    const guard05 = fs.readFileSync(path.join(ROOT, HOST_DIR, '05-mutations.js'), 'utf8')
    ok(/function deleteCanvasDoc/.test(guard05), 'H4 deleteCanvasDoc 在 05-mutations.js')
    ok(/renameSync\(absFile, dest\)/.test(guard05), 'H5 内部文件是 rename 进回收站（不是先删）')
    ok(/canvasFileIsExternal/.test(guard05), 'H6 外部文件走"只注销"分支')
    const guard09 = fs.readFileSync(path.join(ROOT, HOST_DIR, '09-http.js'), 'utf8')
    ok(/path: '\/api\/canvas\/delete'/.test(guard09), 'H7 09-http.js 注册删除路由')
    ok(/deleteCanvasDoc\(body && body\.id\)/.test(guard09), 'H8 路由调用共享删除函数（不复制一套逻辑）')

    // ── I 真 HTTP 冒烟（真服务器 + 真请求；临时目录）──────────────────
    section('I 真 HTTP 冒烟：内部文件进回收站 / 外部文件原样保留')
    http1 = await startRealHttp(routes)
    const noteIn = path.join(docsDir, '冒烟-内部.md')
    fs.writeFileSync(noteIn, '# 冒烟内部\n', 'utf8')
    api.canvases.set('cv-smoke-in', {
      id: 'cv-smoke-in', title: '冒烟-内部', type: 'document', content: '# 冒烟内部\n',
      version: 1, filePath: noteIn, history: [], redoStack: [], dirty: false, updatedAt: 1,
    })
    const extIn = path.join(outside, '冒烟-外部.md')
    fs.writeFileSync(extIn, '# 冒烟外部\n', 'utf8')
    const bytesExtIn = fs.readFileSync(extIn)
    api.canvases.set('cv-smoke-ext', {
      id: 'cv-smoke-ext', title: '冒烟-外部', type: 'document', content: '# 冒烟外部\n',
      version: 1, filePath: extIn, history: [], redoStack: [], dirty: false, updatedAt: 1,
    })
    const hIn = await realRequest(http1.port, 'POST', ROUTE, { id: 'cv-smoke-in' })
    console.log('  [真 HTTP] POST /api/canvas/delete {"id":"cv-smoke-in"} → ' + hIn.status + ' ' + hIn.body)
    eq(hIn.status, 200, 'I1 真 HTTP 内部文档 200')
    eq(hIn.json && hIn.json.ok, true, 'I2 真 HTTP 内部文档 ok:true')
    ok(/^\.trash\/\d{8}-\d{6}\/冒烟-内部\.md$/.test((hIn.json && hIn.json.movedTo) || ''),
      'I3 真 HTTP 返回的 movedTo 指向 .trash/<时间戳>/')
    ok(!!(hIn.json && typeof hIn.json.movedTo === 'string' && /^\.trash\//.test(hIn.json.movedTo))
      && fs.existsSync(path.join(docsDir, hIn.json.movedTo)), 'I4 真 HTTP 之后回收站文件真实存在')
    const hExt = await realRequest(http1.port, 'POST', ROUTE, { id: 'cv-smoke-ext' })
    console.log('  [真 HTTP] POST /api/canvas/delete {"id":"cv-smoke-ext"} → ' + hExt.status + ' ' + hExt.body)
    eq(hExt.status, 200, 'I5 真 HTTP 外部文档 200')
    eq(hExt.json && hExt.json.fileKept, true, 'I6 真 HTTP 外部文档 fileKept:true')
    eq(fs.existsSync(extIn), true, 'I7 ★ 真 HTTP 之后外部原文件仍在')
    eq(fs.readFileSync(extIn).toString('utf8'), bytesExtIn.toString('utf8'), 'I8 ★ 真 HTTP 之后外部原文件内容不变')
    const hList = await realRequest(http1.port, 'GET', '/api/canvas/list?scope=groups')
    const hIds = []
    ;((hList.json && hList.json.groups) || []).forEach(function (g) {
      (g.ids || []).forEach(function (id) { hIds.push(id) })
    })
    ok(hIds.indexOf('cv-smoke-in') < 0 && hIds.indexOf('cv-smoke-ext') < 0,
      'I9 真 HTTP 清单里两条都已消失')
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
