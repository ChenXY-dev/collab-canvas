#!/usr/bin/env node
// 话布文档 · 「查看器打开任意 md → 自动收进话布文档」回归（2026-11-28）
//   node tools/test-doc-import.cjs
//
// 主人现场：打开 剑三桌宠\CatMusician研究\06-剑三乐器音域实测.md，
//   标签页上明明写着「话布文档」徽标，清单里却找不到它 ✗
//   —— 清单只认 canvas-docs 里**已登记**的画布，别的目录的 md 打开了也不进清单 ✗
//   预期：打开了就应该能在话布文档里看到 ✓
//
// 被测对象（加载**真实源码**，不照抄实现 —— 与 tools/test-ui-v2-store.cjs 同一办法）：
//   src/features/doc-canvas/05-mutations.js    importCanvasFromPath（登记逻辑 + id 算法）
//   src/features/doc-canvas/09-http.js         POST /api/canvas/import（路由）
//   src/features/doc-canvas/04-persistence.js  autoRegisterLooseDocs（id 算法必须同源）
//   lib/viewer-md.js                           查看器接线（自动尝试 + 可见按钮）
//
// 覆盖：
//   A 装配：/api/canvas/import 注册成功、与既有 exact 路由不重名、只收 POST
//   B ① 未登记的 md → 200 + existed:false + 登记表落盘 + filePath/title/type 正确 + id 稳定
//   C ② 已登记的（含 Windows 反斜杠写法）→ existed:true + 不新增记录
//   D ③ 非 md / 不存在 / 相对路径 / 超大 / 目录 / 空 body → 400，且一条都不登记
//   E ④ import 后 list?scope=groups 能看到它，且**不在任何会话组**（未归属）、activeId 不变
//   F id 算法与 autoRegisterLooseDocs 同源（表达式钉死 + 源码守卫）
//   G 查看器接线守卫（自动只试一次 + 「收进话布文档」按钮 + 成功回写 id）
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const { Readable } = require('stream')

const ROOT = path.join(__dirname, '..')
const HOST_DIR = 'src/features/doc-canvas'
const ROUTE = '/api/canvas/import'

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
// 登记表里指向某个文件的记录条数（用来断言「同一文件不会登记成两条」）
function metaCountForFile(docsPath, filePath) {
  const m = readMeta(docsPath)
  const want = path.resolve(filePath).toLowerCase()
  return ((m && m.canvases) || []).filter(function (c) {
    return c && c.filePath && path.resolve(String(c.filePath)).toLowerCase() === want
  }).length
}

// 把真实宿主源码拼成一个闭包跑（与 test-ui-v2-store.cjs 完全同一套路）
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
  importCanvasFromPath: typeof importCanvasFromPath === 'function' ? importCanvasFromPath : null,
  fileCanvasIdFor: typeof fileCanvasIdFor === 'function' ? fileCanvasIdFor : null,
  canvases: canvases,
  metaPath: typeof metaPath === 'function' ? metaPath : null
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

// ══════════════════════════════════════════════════════════════════════
async function main() {
  console.log('\n══ 话布文档 · 打开任意 md → 自动收进话布文档（POST /api/canvas/import）══')

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv-doc-import-'))
  const docsDir = path.join(base, 'canvas-docs')
  const outside = path.join(base, 'outside')
  fs.mkdirSync(docsDir, { recursive: true })
  fs.mkdirSync(outside, { recursive: true })
  fs.mkdirSync(path.join(base, 'home-fallback', 'canvas-docs'), { recursive: true })

  try {
    const host = loadHostFeature(docsDir, base)
    const routes = host.routes
    const api = host.api

    // ── A 装配 ────────────────────────────────────────────────────────
    section('A 装配（路由注册 / 不重名 / 只收 POST）')
    ok(!!api.initCanvasHttpEndpoints, 'A1 09-http.js 装配成功（initCanvasHttpEndpoints 可调用）')
    ok(typeof routes[ROUTE] === 'function', 'A2 注册了 POST /api/canvas/import')
    ok(typeof routes['/api/canvas/list'] === 'function' && typeof routes['/api/canvas/read'] === 'function',
      'A3 既有 exact 路由没被撞掉（list/read 都在）')
    const gImport = await get(routes, ROUTE)
    eq(gImport.status, 405, 'A4 GET /api/canvas/import → 405（只收 POST）')

    // ── B ① 未登记 → 收进来 ───────────────────────────────────────────
    section('B ① 未登记的 md → 200 + existed:false + 登记表落盘')
    const note1 = path.join(outside, '01-笔记.md')
    fs.writeFileSync(note1, '# 笔记\n\n正文一行\n', 'utf8')
    const bytesBefore = fs.readFileSync(note1)
    const r1 = await post(routes, ROUTE, { path: note1 })
    eq(r1.status, 200, 'B1 200')
    ok(!!(r1.json && r1.json.ok === true), 'B2 ok:true')
    eq(r1.json && r1.json.existed, false, 'B3 existed:false（新收进）')
    ok(/^cv-file-[0-9a-z]{7}$/.test((r1.json && r1.json.id) || ''),
      'B4 id 形状 = cv-file- + 7 位 base36（与 autoRegisterLooseDocs 同一位数）')
    eq(r1.json && r1.json.title, '01-笔记', 'B5 title = 文件名去后缀')
    const id1 = (r1.json && r1.json.id) || ''

    const meta1 = readMeta(docsDir)
    const entry1 = ((meta1 && meta1.canvases) || []).filter(function (c) { return c.id === id1 })[0]
    ok(!!entry1, 'B6 登记表（.canvases.json）里出现了这条')
    eq(entry1 && path.resolve(String(entry1.filePath)), path.resolve(note1), 'B7 filePath 指向真实文件')
    eq(entry1 && entry1.title, '01-笔记', 'B8 登记表里的标题正确')
    eq(entry1 && entry1.type, 'document', 'B9 类型是 document（不是 scratch）')
    eq(entry1 && entry1.version, 1, 'B10 初始版本号 1')
    eq(fs.readFileSync(note1).toString('utf8'), bytesBefore.toString('utf8'), 'B11 原文件内容没被改（只读登记）')

    const rd1 = await get(routes, '/api/canvas/read', 'id=' + enc(id1))
    eq(rd1.status, 200, 'B12 /api/canvas/read 能读到这篇')
    eq(rd1.json && rd1.json.version, 1, 'B13 版本号 1')
    ok(!!(rd1.json && String(rd1.json.content).indexOf('正文一行') >= 0), 'B14 内容就是文件里的')

    const r1b = await post(routes, ROUTE, { path: note1 })
    eq(r1b.status, 200, 'B15 再调一次也是 200（幂等）')
    eq(r1b.json && r1b.json.existed, true, 'B16 第二次 existed:true')
    eq(r1b.json && r1b.json.id, id1, 'B17 id 稳定（同一文件永远同一个 id）')
    eq(metaCountForFile(docsDir, note1), 1, 'B18 登记表里只有一条（没有重复登记）')
    const r1c = await post(routes, ROUTE, { path: note1 + path.sep })
    eq(r1c.status, 200, 'B19 路径尾部多一个分隔符也是同一个文件（不是 400）')
    eq(r1c.json && r1c.json.id, id1, 'B20 尾部带分隔符时回的还是同一个 id')

    // ── C ② 已登记（含 Windows 反斜杠写法）────────────────────────────
    section('C ② 已登记的 → existed:true，不新增记录')
    const note2 = path.join(outside, '02-已登记.md')
    fs.writeFileSync(note2, '# 已登记\n', 'utf8')
    // 同一文件用**另一种斜杠写法**挂在内存里 —— 归一化比对必须认出来
    const weird2 = process.platform === 'win32' ? note2.replace(/\//g, '\\') : note2
    api.canvases.set('cv-manual-1', {
      id: 'cv-manual-1', title: '02-已登记', type: 'document', content: '# 已登记\n',
      version: 3, filePath: weird2, history: [], redoStack: [], dirty: false, updatedAt: 0,
    })
    const sizeBeforeC = api.canvases.size
    const r3 = await post(routes, ROUTE, { path: note2 })
    eq(r3.status, 200, 'C1 200')
    eq(r3.json && r3.json.existed, true, 'C2 existed:true')
    eq(r3.json && r3.json.id, 'cv-manual-1', 'C3 返回**已有**那条的 id（没另起一条）')
    eq(api.canvases.size, sizeBeforeC, 'C4 内存里没新增画布')
    eq(metaCountForFile(docsDir, note2), 0, 'C5 也没往登记表里新写一条')

    // ── D ③ 非法输入 ──────────────────────────────────────────────────
    section('D ③ 非 md / 不存在 / 相对路径 / 超大 / 目录 / 空 body → 400')
    const png = path.join(outside, '03-图片.png')
    fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const bigPath = path.join(outside, '04-超大.md')
    fs.writeFileSync(bigPath, Buffer.alloc(2 * 1024 * 1024 + 1, 0x61))
    const dirAsMd = path.join(outside, '05-目录.md')
    fs.mkdirSync(dirAsMd)
    const sizeBeforeD = api.canvases.size
    const badCases = [
      ['D1 非 md（.png）', { path: png }, /\.md/],
      ['D2 文件不存在', { path: path.join(outside, '没有这篇.md') }, /不存在/],
      ['D3 相对路径', { path: path.join('outside', '01-笔记.md') }, /绝对路径/],
      ['D4 空 body', {}, /path/i],
      ['D5 超过 2MB', { path: bigPath }, /2MB/],
      ['D6 目录当文件', { path: dirAsMd }, /不是文件/],
    ]
    for (const bc of badCases) {
      const r = await post(routes, ROUTE, bc[1])
      eq(r.status, 400, bc[0] + ' → 400')
      ok(!!(r.json && typeof r.json.error === 'string' && bc[2].test(r.json.error)),
        bc[0] + ' 给了可读原因（含 ' + bc[2].source + '）')
    }
    eq(api.canvases.size, sizeBeforeD, 'D7 非法输入一条都没登记')
    eq(metaCountForFile(docsDir, bigPath), 0, 'D8 超大文件没进登记表')

    // ── E ④ 清单里能看到，且落在「未归属」────────────────────────────
    section('E ④ list?scope=groups 能看到它、不在任何会话组、activeId 不变')
    fs.mkdirSync(path.join(docsDir, '.sessions'), { recursive: true })
    api.canvases.set('cv-other', {
      id: 'cv-other', title: '别的文档', type: 'document', content: '# other\n',
      version: 1, filePath: path.join(docsDir, 'other.md'), history: [], redoStack: [], dirty: false, updatedAt: 0,
    })
    fs.writeFileSync(path.join(docsDir, '.sessions', 'session-test.json'),
      JSON.stringify({ activeId: 'cv-other', ids: ['cv-other'] }, null, 2), 'utf8')
    const gl = await get(routes, '/api/canvas/list', 'scope=groups')
    eq(gl.status, 200, 'E1 scope=groups 200')
    const groups = (gl.json && gl.json.groups) || []
    const inGroups = []
    groups.forEach(function (g) { (g.ids || []).forEach(function (id) { inGroups.push(id) }) })
    ok(groups.some(function (g) { return g.sid === 'session-test' }), 'E2 对照组存在（否则 E3 是空断言）')
    ok(inGroups.indexOf(id1) < 0, 'E3 ★ import 进来的这篇**不在任何会话组**（= 客户端「未归属」）')
    eq(gl.json && gl.json.activeId, null, 'E4 activeId 没被 import 改掉')
    const row = ((gl.json && gl.json.canvases) || []).filter(function (c) { return c.id === id1 })[0]
    ok(!!row, 'E5 全量清单 canvases 里有这篇')
    eq(row && path.resolve(String(row.path)), path.resolve(note1), 'E6 返回的 path 正确')
    const ga = await get(routes, '/api/canvas/list', 'scope=all')
    ok(((ga.json && ga.json.canvases) || []).some(function (c) { return c.id === id1 }),
      'E7 scope=all 也能看到（查看器映射表走的就是它）')

    // ── F id 算法与 autoRegisterLooseDocs 同源 ─────────────────────────
    section('F id 算法：与 04-persistence 的 autoRegisterLooseDocs 同源')
    const key1 = path.resolve(note1)
    let h = 5381
    for (let i = 0; i < key1.length; i++) h = (((h << 5) + h + key1.charCodeAt(i)) | 0)
    const expectedId = 'cv-file-' + ('0000000' + (h >>> 0).toString(36)).slice(-7)
    eq(r1.json && r1.json.id, expectedId, 'F1 id = djb2(路径) 的 7 位 base36')
    ok(!!(api.fileCanvasIdFor && api.fileCanvasIdFor(note1).id === expectedId),
      'F2 共享函数 fileCanvasIdFor 与公式一致（登记/导入走同一个）')
    const persistSrc = fs.readFileSync(path.join(ROOT, HOST_DIR, '04-persistence.js'), 'utf8')
    ok(/fileCanvasIdFor\s*\(/.test(persistSrc),
      'F3 autoRegisterLooseDocs 调的是同一个函数（不是复制一份算法 → 不会漂移）')

    // ── G 查看器接线 ──────────────────────────────────────────────────
    section('G 查看器接线（自动只试一次 + 可见按钮 + 成功回写 id）')
    const viewer = fs.readFileSync(path.join(ROOT, 'lib/viewer-md.js'), 'utf8')
    ok(/fetch\('\/api\/canvas\/import'/.test(viewer), 'G1 查看器会调 POST /api/canvas/import')
    ok(/JSON\.stringify\(\{ path: absPath \}\)/.test(viewer), 'G2 请求体是 { path: absPath }')
    ok(/var importTried\s*=/.test(viewer), 'G3 模块级 Map 记住已试过的路径（每次打开只试一次）')
    ok(viewer.indexOf("'data-ccv-viewer-action': 'import'") >= 0, 'G4 工具栏有「收进话布文档」按钮（稳定 hook）')
    ok(viewer.indexOf('收进话布文档') >= 0, 'G5 按钮文案可见')
    // 成功路径必须做两件事：① log 一行「已收进话布文档」② docPatch 回写 id
    const fnAt = viewer.indexOf('function tryImportDoc')
    const fnEnd = fnAt >= 0 ? viewer.indexOf('\n  }', fnAt) : -1
    const fnSrc = (fnAt >= 0 && fnEnd > fnAt) ? viewer.slice(fnAt, fnEnd) : ''
    ok(fnSrc.length > 0, 'G6 能切出 tryImportDoc 的实现（自动导入是独立函数，不是散在渲染里）')
    ok(/已收进话布文档/.test(fnSrc), 'G7 成功时 log 一行「已收进话布文档：<标题>」')
    ok(/docPatch\(absPath, \{ id:/.test(fnSrc), 'G8 成功后把 id 回写 docStore（保存/撤销才能用）')
  } finally {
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
