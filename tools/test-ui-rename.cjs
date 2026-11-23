#!/usr/bin/env node
// UI 话布 · 重命名（POST /api/canvas/ui/rename）回归（2026-11-23）
//
// 为什么要有这一份：
//   chips 上的文档以前只能看、不能改名 —— 名字打错一次就只能另存新文件，
//   而另存会把「话布文档」那边的登记表（.canvases.json 的 filePath）留在旧文件名上 ✗
//   于是同一篇文档在两侧就变成两篇（新的能看、旧的打不开）—— 比不能改名更糟。
//   所以这里既验「文件真的换名、内容一个字节不变」，也验「登记表跟着指到新路径」。
//
// 覆盖（任务书 ①–⑦）：
//   ① 正常改名：文件真换名、内容不变、返回 rev
//   ② 省略 .md 自动补
//   ③ 目标已存在 409 / from 不存在 404（且都不动源文件）
//   ④ 非法名（.. / a/b / <x> / 空 / 超长 …）400
//   ⑤ 跨项目 400（两个方向）
//   ⑥ 登记表 filePath 同步：混合分隔符也能认出来；activeId/rootOverride/无关记录不动；
//      登记表坏了不影响重命名本身
//   ⑦ 路径穿越 400，且 docsDir 之外一个文件都没多出来
//
// 做法与 tools/test-ui-projects.cjs 一致：把真实宿主源码拼成闭包，喂假 req/res 真调 handler；
//   磁盘用临时 docsDir，不碰真实 canvas-docs。零依赖，只用 node 内置模块。
//
// 用法：node tools/test-ui-rename.cjs
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const { Readable } = require('stream')

const ROOT = path.join(__dirname, '..')
const HOST_DIR = 'src/features/ui-canvas'
const ROUTE = '/api/canvas/ui/rename'

let pass = 0, fail = 0
function ok(c, m, extra) {
  if (c) { pass++; console.log('  ✓ ' + m); return true }
  fail++
  console.log('  ✗ ' + m + (extra ? '（' + String(extra).slice(0, 300) + '）' : ''))
  return false
}
function eq(a, b, m) { return ok(a === b, m + '（实际 ' + JSON.stringify(a) + '，期望 ' + JSON.stringify(b) + '）') }
function section(t) { console.log('\n── ' + t + ' ──') }

/* ══════════════════════════════════════════════════════════════════════
   载入真实宿主功能源码（00-bind + 10-save + 20-projects + 30-rename + 80-http）
   ══════════════════════════════════════════════════════════════════════ */
function loadHostFeature(docsPath) {
  const files = ['00-bind.js', '10-save.js', '20-projects.js', '30-rename.js', '80-http.js']
    .filter(function (f) { return fs.existsSync(path.join(ROOT, HOST_DIR, f)) })
  const routes = {}
  const fakeWS = {
    register: function (def) { routes[def.path] = def.handler; return { dispose: function () {} } },
  }
  const ctx = {
    effect: function (cb) {
      const d = cb()
      return { dispose: function () { try { if (d && d.dispose) d.dispose() } catch (_) {} } }
    },
    get: function () { return null },
  }
  const httpJson = function (res, data) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(data))
  }
  const httpError = function (res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(data))
  }
  const httpReadJson = function (req) {
    return new Promise(function (resolve, reject) {
      const chunks = []
      req.on('data', function (c) { chunks.push(c) })
      req.on('end', function () {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch (e) { reject(e) }
      })
      req.on('error', reject)
    })
  }
  const k = {
    paths: { docsDir: function () { return docsPath } },
    http: { httpJson: httpJson, httpError: httpError, httpReadJson: httpReadJson },
  }
  const src = files.map(function (f) {
    return fs.readFileSync(path.join(ROOT, HOST_DIR, f), 'utf8')
  }).join('\n') + '\n; return {' +
    ' initUiHttp: (typeof initUiHttp === "function" ? initUiHttp : null),' +
    ' initUiRenameHttp: (typeof initUiRenameHttp === "function" ? initUiRenameHttp : null),' +
    ' uiSaveRev: (typeof uiSaveRev === "function" ? uiSaveRev : null)' +
    ' }'
  // 80-http.js 的整页路由用了 import.meta.url（new Function 里不合法）→ 换成假 URL；
  //   本条测试不碰那条路由，替换只影响不被调用的代码。
  const safeSrc = src.replace(/import\.meta\.url/g, JSON.stringify('file:///stub/dist/host.js'))
  const api = new Function('ctx', 'k', 'nodefs', 'path', 'console', safeSrc)(ctx, k, fs, path, console)
  if (api && api.initUiHttp) api.initUiHttp(ctx, fakeWS)
  if (api && api.initUiRenameHttp) api.initUiRenameHttp(ctx, fakeWS)
  return { routes: routes, api: api }
}

// body 传字符串 = 原样发送（用来喂坏 JSON）；传对象 = JSON.stringify
function invokeRoute(routes, routePath, method, body, search) {
  return new Promise(function (resolve) {
    const handler = routes[routePath]
    if (typeof handler !== 'function') { resolve({ status: 0, missing: true, body: '', json: null }); return }
    const res = {
      status: 0,
      body: '',
      writeHead: function (s) { this.status = s },
      end: function (b) {
        this.body = String(b == null ? '' : b)
        resolve({ status: this.status, body: this.body, json: safeJson(this.body) })
      },
    }
    let req
    if (body !== undefined) {
      const raw = typeof body === 'string' ? body : JSON.stringify(body)
      req = Readable.from([Buffer.from(raw, 'utf8')])
      req.url = routePath + (search || '')
      req.method = method || 'POST'
    } else {
      req = { url: routePath + (search || ''), method: method || 'GET', on: function () {}, destroy: function () {} }
    }
    try {
      Promise.resolve(handler(req, res)).catch(function (e) {
        resolve({ status: 0, error: String(e && e.message), body: '', json: null })
      })
    } catch (e) { resolve({ status: 0, error: String(e && e.message), body: '', json: null }) }
  })
}
function safeJson(s) { try { return JSON.parse(s) } catch (_) { return null } }
function keysOf(o) { return o ? JSON.stringify(Object.keys(o)) : 'null' }

// 登记表 filePath 可能混用 / 与 \（历史上两种都写过）→ 比之前统一
function normSep(p) { return String(p == null ? '' : p).replace(/\\/g, '/').replace(/\/+$/, '') }
function filePathIs(rec, expected) { return !!rec && normSep(rec.filePath) === normSep(expected) }

/* ══════════════════════════════════════════════════════════════════════ */
async function main() {
  console.log('\n══ UI 话布 · 重命名（POST ' + ROUTE + '）══')

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv-ui-rename-'))
  const docsDir = path.join(base, 'canvas-docs')
  fs.mkdirSync(docsDir, { recursive: true })
  const bakDir = path.join(docsDir, '.ui-save-backup')
  fs.mkdirSync(bakDir, { recursive: true })
  fs.mkdirSync(path.join(docsDir, 'proj'))
  fs.mkdirSync(path.join(base, 'other'))

  const A_MD = '# Alpha 正文\n\n第一段，改名后必须一个字节都不变。\n'
  fs.writeFileSync(path.join(docsDir, 'alpha.md'), A_MD, 'utf8')
  fs.writeFileSync(path.join(docsDir, 'beta.md'), '# Beta\n', 'utf8')
  fs.writeFileSync(path.join(docsDir, 'gamma.md'), '# Gamma（占位，用来撞 409）\n', 'utf8')
  fs.writeFileSync(path.join(docsDir, 'proj', '概述.md'), '# 项目概述\n', 'utf8')
  fs.writeFileSync(path.join(docsDir, 'proj', '需求.md'), '# 项目需求\n', 'utf8')
  // 旧名备份：改名后必须原样保留（历史不能因为换名被清掉）
  const BAK_TEXT = '# Alpha 更早的版本\n'
  const BAK_FILE = 'alpha.md.20261123T101112123.bak'
  fs.writeFileSync(path.join(bakDir, BAK_FILE), BAK_TEXT, 'utf8')

  // 登记表：故意包含「混合分隔符」「全反斜杠」「filePath 为 null」「docsDir 之外」四种记录
  const regPath = path.join(docsDir, '.canvases.json')
  const regSeed = {
    activeId: 'cv-alpha',
    rootOverride: base,
    canvases: [
      { id: 'cv-alpha', title: 'alpha', type: 'document', filePath: docsDir + '/alpha.md', version: 7 },
      { id: 'cv-beta', title: 'beta', type: 'document', filePath: path.join(docsDir, 'beta.md'), version: 2 },
      { id: 'cv-proj', title: '概述', type: 'document', filePath: path.join(docsDir, 'proj', '概述.md'), version: 3 },
      { id: 'cv-null', title: '没有文件', type: 'document', filePath: null, version: 1 },
      { id: 'cv-out', title: '外部文件', type: 'document', filePath: path.join(base, 'other', 'x.md'), version: 1 },
    ],
  }
  fs.writeFileSync(regPath, JSON.stringify(regSeed, null, 2), 'utf8')

  const host = loadHostFeature(docsDir)
  const routes = host.routes
  const api = host.api

  // ── 路由存在 ────────────────────────────────────────────────
  ok(typeof routes[ROUTE] === 'function', '宿主注册了 ' + ROUTE)
  if (typeof routes[ROUTE] !== 'function') {
    console.log('\n  ✗ 路由不存在，后续断言无意义（先跑红：实现 30-rename.js 并注册）')
    console.log('\n  ────────────────────────')
    console.log('    重命名：' + pass + ' 通过 / ' + fail + ' 失败')
    console.log('    通过 ' + pass + ' 项，失败 ' + fail + ' 项')
    try { fs.rmSync(base, { recursive: true, force: true }) } catch (_) {}
    process.exit(1)
  }

  // ── ① 正常改名 ──────────────────────────────────────────────
  section('① 正常改名：文件真换名、内容不变、返回 rev')
  const r1 = await invokeRoute(routes, ROUTE, 'POST', { from: 'alpha.md', to: '改好的名字.md' })
  eq(r1.status, 200, 'HTTP 200')
  eq(keysOf(r1.json), JSON.stringify(['ok', 'from', 'to', 'path', 'rev']), '成功响应形状固定 {ok,from,to,path,rev}')
  eq(r1.json && r1.json.ok, true, 'ok=true')
  eq(r1.json && r1.json.from, 'alpha.md', '响应 from')
  eq(r1.json && r1.json.to, '改好的名字.md', '响应 to')
  eq(r1.json && r1.json.path, '改好的名字.md', '响应 path = to（相对 canvas-docs）')
  const renamedPath = path.join(docsDir, '改好的名字.md')
  ok(fs.existsSync(renamedPath), '新文件名真的出现在磁盘上')
  eq(fs.existsSync(path.join(docsDir, 'alpha.md')), false, '旧文件名已经不在了')
  eq(fs.existsSync(renamedPath) ? fs.readFileSync(renamedPath, 'utf8') : null, A_MD, '内容一个字节都没变')
  eq(r1.json && r1.json.rev, api.uiSaveRev(A_MD), 'rev = 新内容指纹（uiSaveRev，与客户端同算法）')
  ok(fs.existsSync(path.join(bakDir, BAK_FILE)) && fs.readFileSync(path.join(bakDir, BAK_FILE), 'utf8') === BAK_TEXT,
    '.ui-save-backup 里的旧名备份原样保留（历史不动）')
  // 改名后再读列表，rev/标题都对得上（客户端 chips 刷新要用）
  const list1 = await invokeRoute(routes, '/api/canvas/ui/docs', 'GET', undefined, '?all=1')
  const row1 = ((list1.json && list1.json.docs) || []).filter(function (d) { return d.name === '改好的名字.md' })[0]
  ok(!!row1 && row1.title === '改好的名字' && row1.rev === r1.json.rev,
    '列表里新名字 + 标题 + rev 一致（chips 刷新不会读到旧指纹）', JSON.stringify(row1))

  // ── ② 省略 .md 自动补 ───────────────────────────────────────
  section('② 省略 to 的 .md 后缀：自动补')
  const r2 = await invokeRoute(routes, ROUTE, 'POST', { from: 'beta.md', to: 'beta-新名' })
  eq(r2.status, 200, 'HTTP 200')
  eq(r2.json && r2.json.to, 'beta-新名.md', '响应 to 自动补成 .md')
  eq(r2.json && r2.json.from, 'beta.md', '响应 from 原样')
  ok(fs.existsSync(path.join(docsDir, 'beta-新名.md')), 'beta-新名.md 真被建出来')
  eq(fs.existsSync(path.join(docsDir, 'beta.md')), false, '旧 beta.md 不在了')
  eq(fs.existsSync(path.join(docsDir, 'beta-新名.md')) ? fs.readFileSync(path.join(docsDir, 'beta-新名.md'), 'utf8') : null,
    '# Beta\n', '内容不变')

  // ── ③ 409 / 404 ─────────────────────────────────────────────
  section('③ 目标已存在 409；from 不存在 404')
  const r3 = await invokeRoute(routes, ROUTE, 'POST', { from: '改好的名字.md', to: 'gamma.md' })
  eq(r3.status, 409, '目标已存在 → 409')
  eq(keysOf(r3.json), JSON.stringify(['ok', 'error']), '409 响应形状 {ok,error}')
  eq(r3.json && r3.json.ok, false, '409 ok=false')
  eq(r3.json && r3.json.error, '同名文档已存在', '409 error="同名文档已存在"')
  ok(fs.existsSync(path.join(docsDir, '改好的名字.md')) && fs.existsSync(path.join(docsDir, 'gamma.md')),
    '409 后源文件和目标文件都还在（谁也没被覆盖）')
  if (fs.existsSync(path.join(docsDir, '改好的名字.md'))) {
    eq(fs.readFileSync(path.join(docsDir, '改好的名字.md'), 'utf8'), A_MD, '409 后源文件内容也没动')
  }
  const r4 = await invokeRoute(routes, ROUTE, 'POST', { from: '根本没有这个.md', to: 'x.md' })
  eq(r4.status, 404, 'from 不存在 → 404')
  eq(r4.json && r4.json.error, '文档不存在', '404 error="文档不存在"')
  eq(fs.existsSync(path.join(docsDir, 'x.md')), false, '404 不会凭空建出目标文件')

  // ── ④ 非法名 ────────────────────────────────────────────────
  section('④ 非法名 → 400（且源文件原地不动）')
  const badNames = [
    '', '   ', '..', '../x', 'a/b', '<x>', 'x>y', 'x:y', 'x"y', 'x|y', 'x?y', 'x*y',
    '.hidden', '结尾是点.', 'x.md.', 'x\\y', 'x'.repeat(121), 'CON', 'a\u0001b',
  ]
  for (const bad of badNames) {
    const r = await invokeRoute(routes, ROUTE, 'POST', { from: 'gamma.md', to: bad })
    eq(r.status, 400, '非法名 ' + JSON.stringify(bad.length > 20 ? bad.slice(0, 12) + '…' : bad) + ' → 400')
    ok(r.json && r.json.ok === false && typeof r.json.error === 'string' && r.json.error.length > 0,
      '非法名 400 带中文原因：' + JSON.stringify(bad.slice(0, 20)))
  }
  ok(fs.existsSync(path.join(docsDir, 'gamma.md')), '一串非法请求之后 gamma.md 还在原地')
  const noFrom = await invokeRoute(routes, ROUTE, 'POST', { to: 'x.md' })
  eq(noFrom.status, 400, '缺 from → 400')
  const noTo = await invokeRoute(routes, ROUTE, 'POST', { from: 'gamma.md' })
  eq(noTo.status, 400, '缺 to → 400')
  const numFrom = await invokeRoute(routes, ROUTE, 'POST', { from: 123, to: 'x.md' })
  eq(numFrom.status, 400, 'from 不是字符串 → 400')
  const numTo = await invokeRoute(routes, ROUTE, 'POST', { from: 'gamma.md', to: 123 })
  eq(numTo.status, 400, 'to 不是字符串 → 400')
  const badJson = await invokeRoute(routes, ROUTE, 'POST', '{ this is not json')
  eq(badJson.status, 400, '请求体不是合法 JSON → 400')
  const badMethod = await invokeRoute(routes, ROUTE, 'GET')
  eq(badMethod.status, 405, 'GET → 405（只收 POST）')
  eq(fs.existsSync(path.join(docsDir, 'gamma.md')), true, '校验失败全程没有动过磁盘上的源文件')

  // ── ⑤ 跨项目 ────────────────────────────────────────────────
  section('⑤ 跨项目移动 → 400')
  const cross1 = await invokeRoute(routes, ROUTE, 'POST', { from: 'gamma.md', to: 'proj/gamma.md' })
  eq(cross1.status, 400, '根目录 → 项目：400')
  eq(cross1.json && cross1.json.error, '不支持跨项目移动', '根目录 → 项目：error="不支持跨项目移动"')
  const cross2 = await invokeRoute(routes, ROUTE, 'POST', { from: 'proj/需求.md', to: '需求.md' })
  eq(cross2.status, 400, '项目 → 根目录：400')
  eq(fs.existsSync(path.join(docsDir, 'proj', '需求.md')), true, '项目 → 根目录失败后源文件还在')

  // ── ⑥ 登记表同步 ────────────────────────────────────────────
  section('⑥ 登记表 filePath 同步（失败不影响重命名本身）')
  let reg = null
  try { reg = JSON.parse(fs.readFileSync(regPath, 'utf8')) } catch (_) { reg = null }
  const rec = function (id) { return ((reg && reg.canvases) || []).filter(function (x) { return x.id === id })[0] }
  ok(filePathIs(rec('cv-alpha'), path.join(docsDir, '改好的名字.md')),
    '混合分隔符的记录已指到新路径：' + JSON.stringify(rec('cv-alpha') && rec('cv-alpha').filePath))
  ok(filePathIs(rec('cv-beta'), path.join(docsDir, 'beta-新名.md')),
    '全反斜杠的记录也认得出并指到新路径：' + JSON.stringify(rec('cv-beta') && rec('cv-beta').filePath))
  ok(fs.existsSync(path.join(docsDir, '改好的名字.md')), '登记表里的新 filePath 在磁盘上真的存在')
  ok(fs.existsSync(path.join(docsDir, 'beta-新名.md')), '第二个新 filePath 也真的存在')
  eq(rec('cv-null') && rec('cv-null').filePath, null, 'filePath 为 null 的记录不动')
  ok(filePathIs(rec('cv-out'), path.join(base, 'other', 'x.md')), 'docsDir 之外的记录不动（不许顺手改别人）')
  eq(reg && reg.activeId, 'cv-alpha', 'activeId 原样保留')
  eq(reg && reg.rootOverride, base, 'rootOverride 原样保留')
  eq(((reg && reg.canvases) || []).length, 5, '登记表条数不变（只改路径，不增删记录）')

  // 项目内改名也同步
  const r6 = await invokeRoute(routes, ROUTE, 'POST', { from: 'proj/概述.md', to: 'proj/新概述.md' })
  eq(r6.status, 200, '项目内改名 200')
  eq(r6.json && r6.json.from, 'proj/概述.md', '项目内改名 from 带项目前缀')
  eq(r6.json && r6.json.to, 'proj/新概述.md', '项目内改名 to 带项目前缀')
  ok(fs.existsSync(path.join(docsDir, 'proj', '新概述.md')), '项目目录里的新文件存在')
  eq(fs.existsSync(path.join(docsDir, 'proj', '概述.md')), false, '项目目录里的旧文件已换名')
  try { reg = JSON.parse(fs.readFileSync(regPath, 'utf8')) } catch (_) { reg = null }
  ok(filePathIs(rec('cv-proj'), path.join(docsDir, 'proj', '新概述.md')),
    '项目文档的登记记录也指到新路径：' + JSON.stringify(rec('cv-proj') && rec('cv-proj').filePath))
  eq(r6.json && r6.json.rev, api.uiSaveRev('# 项目概述\n'), '项目内改名的 rev 正确')

  // 登记表坏了：重命名照做，登记表一个字节都不动，只记日志
  const broken = '{ 这不是 JSON'
  fs.writeFileSync(regPath, broken, 'utf8')
  const r6b = await invokeRoute(routes, ROUTE, 'POST', { from: 'proj/需求.md', to: 'proj/需求-新.md' })
  eq(r6b.status, 200, '登记表坏了也不影响重命名（200）')
  ok(fs.existsSync(path.join(docsDir, 'proj', '需求-新.md')), '登记表坏了，文件照样换成新名')
  eq(fs.readFileSync(regPath, 'utf8'), broken, '登记表坏文件保持原样（没有被半截写坏）')

  // ── ⑦ 路径穿越 ──────────────────────────────────────────────
  section('⑦ 路径穿越 → 400，且 docsDir 之外没多出文件')
  const attacks = [
    { from: '../outside.md', to: 'x.md' },
    { from: 'proj/../../outside.md', to: 'x.md' },
    { from: 'C:/Windows/x.md', to: 'x.md' },
    { from: 'C:\\Windows\\x.md', to: 'x.md' },
    { from: '/etc/x.md', to: 'x.md' },
    { from: 'proj/..', to: 'x.md' },
    { from: 'gamma.md', to: '../evil.md' },
    { from: 'gamma.md', to: 'proj/../../evil.md' },
    { from: 'gamma.md', to: 'C:/evil.md' },
  ]
  for (const at of attacks) {
    const r = await invokeRoute(routes, ROUTE, 'POST', at)
    eq(r.status, 400, '穿越 ' + JSON.stringify(at.from) + ' → ' + JSON.stringify(at.to) + ' → 400')
    ok(r.json && r.json.ok === false, '穿越 400 有 ok=false')
  }
  eq(fs.existsSync(path.join(base, 'outside.md')), false, 'docsDir 外没有生成 outside.md')
  eq(fs.existsSync(path.join(base, 'evil.md')), false, 'docsDir 外没有生成 evil.md')
  ok(fs.existsSync(path.join(docsDir, 'gamma.md')), 'gamma.md 仍在原处（穿越请求没把它搬走）')

  // ── 收尾 ────────────────────────────────────────────────────
  try { fs.rmSync(base, { recursive: true, force: true }) } catch (_) {}
  console.log('\n  ────────────────────────')
  console.log('    重命名：' + pass + ' 通过 / ' + fail + ' 失败')
  console.log('    通过 ' + pass + ' 项，失败 ' + fail + ' 项')
  process.exit(fail ? 1 : 0)
}

main().catch(function (e) {
  console.error('\n  ✗ 测试崩溃：', e && (e.stack || e))
  process.exit(1)
})
