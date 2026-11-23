#!/usr/bin/env node
// 「项目」宿主侧回归（2026-11-23 · 目录即项目）
//   node tools/test-ui-projects.cjs
//
// 数据模型：canvas-docs/ 下的一级子目录 = 一个项目；根目录 .md 属于「默认项目」(project = '')
//          文档 path 仍是相对 canvas-docs 的路径，既有文件一个都不搬家。
//
// 覆盖（对应任务书 ①–⑤，另加 ⑥ 解耦守卫 / ⑦ 项目内保存）：
//   ① GET  /api/canvas/ui/projects   默认项目排第一；count / hasUi 只算该目录**一层**的 .md
//   ② POST /api/canvas/ui/project    建目录 + 概述.md（1 个能被 scanUiBlocks 解析、能真渲染的 ui 块）
//   ③ 校验    重名 409；空串 / .. / a/b / a\b / 超长 / 非法字符 / 保留名 → 400
//   ④ GET  /api/canvas/ui/docs?project=   过滤正确；不带参数时与旧实现**去掉新增 project 字段后逐字节一致**
//   ⑤ 路径穿越   .. / 绝对路径 / 反斜杠 / a%2Fb → 400
//   ⑥ 解耦守卫   宿主 ui-canvas 代码不得出现文档侧符号（canvases / activeId / doc-canvas…）
//   ⑦ 项目内保存   /save 可选 project；/backups?project= 读该项目的备份；不带 project 行为不变
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const { Readable } = require('stream')

const ROOT = path.join(__dirname, '..')
const HOST_DIR = 'src/features/ui-canvas'

let pass = 0, fail = 0
function ok(c, m) { if (c) { pass++ } else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) { ok(a === b, m + '（实际 ' + JSON.stringify(a) + '，期望 ' + JSON.stringify(b) + '）') }
function section(t) { console.log('\n── ' + t + ' ──') }

// ══════════════════════════════════════════════════════════════════════
// 载入真实宿主功能源码（与 tools/test-ui-save.cjs 同一办法：
//   00-bind + 10-save + 20-projects + 80-http 拼成一个闭包，new Function 执行）
// ══════════════════════════════════════════════════════════════════════
function loadHostFeature(docsPath) {
  const files = ['00-bind.js', '10-save.js', '20-projects.js', '80-http.js']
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
    ' initUiProjectHttp: (typeof initUiProjectHttp === "function" ? initUiProjectHttp : null),' +
    ' uiSaveRev: (typeof uiSaveRev === "function" ? uiSaveRev : null),' +
    ' uiProjectNameError: (typeof uiProjectNameError === "function" ? uiProjectNameError : null),' +
    ' uiProjectList: (typeof uiProjectList === "function" ? uiProjectList : null),' +
    ' uiProjectOverview: (typeof uiProjectOverview === "function" ? uiProjectOverview : null)' +
    ' }'
  // 80-http.js 的整页路由用了 import.meta.url（new Function 里不合法）→ 换成假 URL
  //   本条测试不碰那条路由，替换只影响不被调用的代码。
  const safeSrc = src.replace(/import\.meta\.url/g, JSON.stringify('file:///stub/dist/host.js'))
  const api = new Function('ctx', 'k', 'nodefs', 'path', 'console', safeSrc)(ctx, k, fs, path, console)
  if (api && api.initUiHttp) api.initUiHttp(ctx, fakeWS)
  if (api && api.initUiProjectHttp) api.initUiProjectHttp(ctx, fakeWS)
  return { routes: routes, api: api }
}

function invokeRoute(routes, routePath, url, method, body) {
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
      req = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')])
      req.url = url
      req.method = method || 'POST'
    } else {
      req = { url: url, method: method || 'GET', on: function () {}, destroy: function () {} }
    }
    try {
      Promise.resolve(handler(req, res)).catch(function (e) {
        resolve({ status: 0, error: String(e && e.message), body: '', json: null })
      })
    } catch (e) { resolve({ status: 0, error: String(e && e.message), body: '', json: null }) }
  })
}
function safeJson(s) { try { return JSON.parse(s) } catch (_) { return null } }

// 旧版 /docs 实现的逐字复刻（用来钉住"不带参数时行为不变"）
function legacyRootDocs(dir, withAll, metaOnly, revOf) {
  const names = fs.readdirSync(dir).filter(function (n) { return /\.md$/i.test(n) })
  const out = []
  for (const name of names) {
    try {
      const md = fs.readFileSync(path.join(dir, name), 'utf8')
      const hasUi = md.indexOf('```ui') >= 0
      if (!withAll && !hasUi) continue
      const item = { name: name, title: name.replace(/\.md$/i, ''), rev: revOf(md), hasUi: hasUi }
      if (!metaOnly) item.md = md
      out.push(item)
    } catch (_) {}
  }
  return out
}

function stripProject(d) {
  const o = {}
  Object.keys(d).forEach(function (k) { if (k !== 'project') o[k] = d[k] })
  return o
}

// 载入真实渲染器（只为了证明新建项目的示例块"能渲染"）
function loadUiLib() {
  const mod = { exports: {} }
  const src = fs.readFileSync(path.join(ROOT, 'lib/ui/ui-canvas.js'), 'utf8')
  new Function('module', 'exports', 'window', src)(mod, mod.exports, {})
  return mod.exports
}

// ══════════════════════════════════════════════════════════════════════
async function main() {
  console.log('\n══ UI 话布 · 「项目」宿主侧（目录即项目）══')

  const UI = loadUiLib()
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv-ui-proj-'))
  const docsDir = path.join(base, 'canvas-docs')
  const uiBlock = function (screen, text) {
    return '```ui\n' + JSON.stringify({
      screen: screen, platform: 'web', size: [400, 900],
      root: { type: 'col', children: [{ type: 'text', text: text }] },
    }) + '\n```\n'
  }
  fs.mkdirSync(docsDir, { recursive: true })
  // 默认项目（根目录）
  fs.writeFileSync(path.join(docsDir, 'root-ui.md'), '# 根文档\n\n' + uiBlock('root', '根'), 'utf8')
  fs.writeFileSync(path.join(docsDir, 'root-plain.md'), '# 根目录普通文档\n', 'utf8')
  fs.writeFileSync(path.join(docsDir, '.canvases.json'), '{}', 'utf8')   // 登记表文件不算文档
  fs.writeFileSync(path.join(docsDir, 'notes.txt'), '不是 md\n', 'utf8')
  // 项目 A：两篇（含块）
  fs.mkdirSync(path.join(docsDir, 'proj-a'))
  fs.writeFileSync(path.join(docsDir, 'proj-a', '概述.md'), '# A 概述\n\n' + uiBlock('overview', 'A'), 'utf8')
  fs.writeFileSync(path.join(docsDir, 'proj-a', '需求.md'), '# A 需求\n', 'utf8')
  // 项目 B：一篇（无块）
  fs.mkdirSync(path.join(docsDir, 'proj-b'))
  fs.writeFileSync(path.join(docsDir, 'proj-b', '说明.md'), '# B 说明\n', 'utf8')
  // 基础设施目录：不该出现在项目列表里
  fs.mkdirSync(path.join(docsDir, 'attachments'))
  fs.writeFileSync(path.join(docsDir, 'attachments', 'pic.png'), 'png', 'utf8')
  fs.mkdirSync(path.join(docsDir, '.ui-save-backup'))
  fs.writeFileSync(path.join(docsDir, '.ui-save-backup', 'root-ui.md.20261123T000000000.bak'), '# 旧\n', 'utf8')
  fs.mkdirSync(path.join(docsDir, 'empty-proj'))

  const host = loadHostFeature(docsDir)
  const routes = host.routes
  const api = host.api

  // ── ① 项目列表 ───────────────────────────────────────────────
  section('① GET /api/canvas/ui/projects')
  ok(typeof routes['/api/canvas/ui/projects'] === 'function', '宿主注册了 /api/canvas/ui/projects')
  const list = await invokeRoute(routes, '/api/canvas/ui/projects', '/api/canvas/ui/projects')
  ok(list.status === 200 && list.json && list.json.ok === true, '200 + {ok:true}（HTTP ' + list.status + '）')
  const projects = (list.json && list.json.projects) || []
  eq(JSON.stringify(projects.map(function (p) { return p.name })), JSON.stringify(['', 'proj-a', 'proj-b']),
    '默认项目第一，其后按名字排序；attachments/.ui-save-backup/empty-proj 不算项目')
  const byName = {}
  projects.forEach(function (p) { byName[p.name] = p })
  ok(!!byName[''], '默认项目 name=""')
  eq(byName[''] && byName[''].title, '默认项目', '默认项目标题')
  eq(byName[''] && byName[''].count, 2, '默认项目 count = 根目录 2 篇 .md（.canvases.json/notes.txt 不算）')
  eq(byName[''] && byName[''].hasUi, true, '默认项目 hasUi=true')
  eq(byName['proj-a'] && byName['proj-a'].count, 2, 'proj-a count=2')
  eq(byName['proj-a'] && byName['proj-a'].hasUi, true, 'proj-a hasUi=true')
  eq(byName['proj-a'] && byName['proj-a'].title, 'proj-a', 'proj-a title=目录名')
  eq(byName['proj-b'] && byName['proj-b'].count, 1, 'proj-b count=1')
  eq(byName['proj-b'] && byName['proj-b'].hasUi, false, 'proj-b hasUi=false')
  ok(projects.every(function (p) {
    return JSON.stringify(Object.keys(p)) === JSON.stringify(['name', 'title', 'count', 'hasUi'])
  }), '接口形状固定：{name,title,count,hasUi}')
  const badMethod = await invokeRoute(routes, '/api/canvas/ui/projects', '/api/canvas/ui/projects', 'POST')
  eq(badMethod.status, 405, 'POST /projects → 405')

  // ── ② 新建项目 ───────────────────────────────────────────────
  section('② POST /api/canvas/ui/project')
  ok(typeof routes['/api/canvas/ui/project'] === 'function', '宿主注册了 /api/canvas/ui/project')
  const created = await invokeRoute(routes, '/api/canvas/ui/project', '/api/canvas/ui/project', 'POST', { name: '新项目' })
  ok(created.status === 200 && created.json && created.json.ok === true, '200 + ok（HTTP ' + created.status + '）')
  eq(created.json && created.json.project, '新项目', '响应 project')
  eq(created.json && created.json.doc, '新项目/概述.md', '响应 doc = 项目/概述.md（相对 canvas-docs）')
  const newDir = path.join(docsDir, '新项目')
  ok(fs.existsSync(newDir) && fs.statSync(newDir).isDirectory(), '目录已创建')
  const overview = fs.existsSync(path.join(newDir, '概述.md')) ? fs.readFileSync(path.join(newDir, '概述.md'), 'utf8') : ''
  ok(overview.indexOf('```ui') >= 0, '概述.md 含 ```ui 块')
  ok(overview.indexOf('把需求写在这里，再让 AI 生成 ui 块') >= 0, '概述.md 带「把需求写在这里，再让 AI 生成 ui 块」')
  const blocks = UI.scanUiBlocks(overview)
  eq(blocks.length, 1, 'scanUiBlocks 解析出 1 块')
  eq(blocks.unclosed && blocks.unclosed.length, 0, '没有未闭合块')
  eq(blocks[0] && blocks[0].error, '', '块能 parseSpec 通过（error 为空）')
  eq(blocks[0] && blocks[0].screen, 'overview', '示例屏 screen=overview')
  const parsed = blocks.length ? UI.parseSpec(blocks[0].json) : { ok: false }
  ok(parsed.ok === true, 'parseSpec 通过')
  const rendered = parsed.ok ? UI.renderScreen(parsed.spec) : { ok: false, html: '' }
  ok(rendered.ok === true, 'renderScreen 能渲染')
  ok(!!rendered.html && rendered.html.indexOf('让 AI 生成界面') >= 0, '示例屏含按钮「让 AI 生成界面」')
  ok(!!rendered.html && rendered.html.indexOf('先手改这份概述') >= 0, '示例屏含第二个按钮')
  ok(!!rendered.html && rendered.html.indexOf('把需求写在这里，再让 AI 生成 ui 块。') >= 0, '示例屏含说明文字')
  const listAfterCreate = await invokeRoute(routes, '/api/canvas/ui/projects', '/api/canvas/ui/projects')
  const np = ((listAfterCreate.json && listAfterCreate.json.projects) || []).filter(function (p) { return p.name === '新项目' })[0]
  ok(!!np && np.count === 1 && np.hasUi === true, '新项目出现在列表里（count=1, hasUi=true）')
  const newDocs = await invokeRoute(routes, '/api/canvas/ui/docs', '/api/canvas/ui/docs?project=' + encodeURIComponent('新项目'))
  const ndRow = (newDocs.json && newDocs.json.docs && newDocs.json.docs[0]) || null
  ok(!!ndRow && ndRow.name === '概述.md' && ndRow.project === '新项目', '新项目文档可读（name=概述.md, project=新项目）')

  // ── ③ 校验：重名 / 非法名 ─────────────────────────────────────
  section('③ 校验')
  const dup = await invokeRoute(routes, '/api/canvas/ui/project', '/api/canvas/ui/project', 'POST', { name: '新项目' })
  eq(dup.status, 409, '重名 → 409')
  eq(dup.json && dup.json.ok, false, '重名 ok=false')
  eq(dup.json && dup.json.error, '项目已存在', '重名 error="项目已存在"')
  const invalidNames = ['', '   ', '..', '../x', 'a/b', 'a\\b', '.hidden', 'trail.', 'a:b', 'a?b', 'a*b', 'a<b', 'a>b', 'a|b', 'a"b', 'x'.repeat(61), 'CON']
  for (const bad of invalidNames) {
    const r = await invokeRoute(routes, '/api/canvas/ui/project', '/api/canvas/ui/project', 'POST', { name: bad })
    eq(r.status, 400, '非法名 ' + JSON.stringify(bad) + ' → 400')
    ok(r.json && r.json.ok === false && typeof r.json.error === 'string' && r.json.error.length > 0,
      '非法名 ' + JSON.stringify(bad) + ' 有中文原因')
  }
  const noName = await invokeRoute(routes, '/api/canvas/ui/project', '/api/canvas/ui/project', 'POST', {})
  eq(noName.status, 400, '缺 name → 400')
  const numericName = await invokeRoute(routes, '/api/canvas/ui/project', '/api/canvas/ui/project', 'POST', { name: 123 })
  eq(numericName.status, 400, 'name 不是字符串 → 400')
  ok(!fs.existsSync(path.join(base, 'x')), '非法名没有在 canvas-docs 之外建目录')

  // ── ④ docs 过滤 + 旧行为不变 ──────────────────────────────────
  section('④ GET /api/canvas/ui/docs?project=')
  const noParam = await invokeRoute(routes, '/api/canvas/ui/docs', '/api/canvas/ui/docs')
  const emptyParam = await invokeRoute(routes, '/api/canvas/ui/docs', '/api/canvas/ui/docs?project=')
  const legacy = legacyRootDocs(docsDir, false, false, api.uiSaveRev)
  const noParamRows = (noParam.json && noParam.json.docs) || []
  eq(noParamRows.length, 1, '不带 project：默认只回根目录**含 ui 块**的 md（旧规则）')
  eq(noParamRows[0] && noParamRows[0].name, 'root-ui.md', '不带 project：返回 root-ui.md')
  eq(noParamRows[0] && noParamRows[0].project, '', '不带 project：project=""（默认项目）')
  eq(JSON.stringify(noParamRows.map(stripProject)), JSON.stringify(legacy),
    '不带 project：除新增 project 字段外，其余字段与旧实现逐字段一致')
  eq(emptyParam.body, noParam.body, '?project= 空串 = 默认项目，响应与不带参数逐字节相同')
  const legacyBody = JSON.stringify({ ok: true, docs: legacy })
  eq(noParam.body.replace(/,"project":""/g, ''), legacyBody,
    '把新增的 project 字段去掉后，响应与旧版逐字节一致（新增字段在对象末尾，旧字段一个没动）')
  // 项目过滤
  const allA = await invokeRoute(routes, '/api/canvas/ui/docs', '/api/canvas/ui/docs?project=proj-a&all=1')
  const aNames = ((allA.json && allA.json.docs) || []).map(function (d) { return d.name }).sort()
  eq(JSON.stringify(aNames), JSON.stringify(['概述.md', '需求.md']), '?project=proj-a&all=1 只回该项目一层 md')
  ok(((allA.json && allA.json.docs) || []).every(function (d) { return d.project === 'proj-a' }),
    '项目文档每篇 project=proj-a')
  ok(((allA.json && allA.json.docs) || []).every(function (d) { return d.name.indexOf('/') < 0 }),
    'name 仍是文件名（不含目录），旧客户端的保存链路字段不被污染')
  const defaultA = await invokeRoute(routes, '/api/canvas/ui/docs', '/api/canvas/ui/docs?project=proj-a')
  eq(((defaultA.json && defaultA.json.docs) || []).length, 1, '?project=proj-a 默认只回含 ui 块的（1 篇）')
  const bDefault = await invokeRoute(routes, '/api/canvas/ui/docs', '/api/canvas/ui/docs?project=proj-b')
  eq(((bDefault.json && bDefault.json.docs) || []).length, 0, '?project=proj-b：没有含块文档 → 空列表')
  const bAll = await invokeRoute(routes, '/api/canvas/ui/docs', '/api/canvas/ui/docs?project=proj-b&all=1')
  eq(((bAll.json && bAll.json.docs) || []).length, 1, '?project=proj-b&all=1 → 1 篇')
  const metaA = await invokeRoute(routes, '/api/canvas/ui/docs', '/api/canvas/ui/docs?project=proj-a&all=1&meta=1')
  ok(((metaA.json && metaA.json.docs) || []).every(function (d) { return d.md === undefined }),
    '?project=proj-a&meta=1 不带正文')
  const emptyProject = await invokeRoute(routes, '/api/canvas/ui/docs', '/api/canvas/ui/docs?project=nope')
  ok(emptyProject.status === 200 && emptyProject.json && emptyProject.json.ok === true &&
    Array.isArray(emptyProject.json.docs) && emptyProject.json.docs.length === 0,
    '不存在的项目 → 200 + 空列表（不报错，列表以 /projects 为准）')

  // ── ⑤ 路径穿越 ───────────────────────────────────────────────
  section('⑤ 路径穿越')
  const attacks = [
    '?project=..', '?project=../x', '?project=%2e%2e%2fx', '?project=..%5Cx',
    '?project=C:%5CWindows', '?project=/etc', '?project=%2Fabs', '?project=a%2Fb', '?project=a%5Cb',
  ]
  for (const qs of attacks) {
    const r = await invokeRoute(routes, '/api/canvas/ui/docs', '/api/canvas/ui/docs' + qs)
    eq(r.status, 400, '穿越 ' + qs + ' → 400')
    ok(r.json && r.json.ok === false, '穿越 ' + qs + ' 有 ok=false')
  }

  // ── ⑥ 解耦守卫（宿主侧）─────────────────────────────────────
  section('⑥ 解耦守卫：宿主 ui-canvas 不碰文档侧')
  const hostFiles = fs.readdirSync(path.join(ROOT, HOST_DIR)).filter(function (f) { return f.endsWith('.js') })
  const hostCode = hostFiles.map(function (f) { return fs.readFileSync(path.join(ROOT, HOST_DIR, f), 'utf8') }).join('\n')
  ;['canvases', 'activeId', 'doc-canvas', 'applyWrite', '__ccvDoc', 'renderMarkdown'].forEach(function (sym) {
    ok(hostCode.indexOf(sym) < 0, '宿主 UI 功能不得出现文档侧符号：' + sym)
  })
  const bind = fs.readFileSync(path.join(ROOT, HOST_DIR, '00-bind.js'), 'utf8')
  ok(bind.indexOf('k.paths.docsDir') >= 0 && bind.indexOf('k.http') >= 0,
    '00-bind.js 仍只有两条缝：路径 + HTTP 辅助')
  ok(fs.readdirSync(path.join(ROOT, HOST_DIR)).indexOf('20-projects.js') >= 0,
    '项目逻辑放在独立文件 20-projects.js（不把 80-http.js 撑成巨无霸）')

  // ── ⑦ 项目内保存 / 备份（保存链路对项目文档同样可用）──────────
  section('⑦ 项目内保存 / 备份')
  const saveProj = await invokeRoute(routes, '/api/canvas/ui/save', '/api/canvas/ui/save', 'POST',
    { name: '概述.md', md: '# A 概述 v2\n', project: 'proj-a' })
  ok(saveProj.json && saveProj.json.ok === true, '/save 带 project 成功：' + JSON.stringify(saveProj.json))
  const projOverview = fs.existsSync(path.join(docsDir, 'proj-a', '概述.md'))
    ? fs.readFileSync(path.join(docsDir, 'proj-a', '概述.md'), 'utf8') : ''
  eq(projOverview, '# A 概述 v2\n', '改写的是项目里的文件')
  ok(!fs.existsSync(path.join(docsDir, '概述.md')), '根目录没有生成同名文件（不会静默写错目录）')
  const conflict = await invokeRoute(routes, '/api/canvas/ui/save', '/api/canvas/ui/save', 'POST',
    { name: '概述.md', md: '# 抢写\n', project: 'proj-a', baseRev: 'bogus' })
  eq(conflict.status, 409, '项目内保存同样做冲突检测（baseRev 不符 → 409）')
  const saveOutside = await invokeRoute(routes, '/api/canvas/ui/save', '/api/canvas/ui/save', 'POST',
    { name: 'x.md', md: 'x', project: '../evil' })
  eq(saveOutside.status, 400, '/save 的 project 也校验路径穿越 → 400')
  ok(!fs.existsSync(path.join(base, 'evil')), '穿越没有建出目录')
  const saveNoDir = await invokeRoute(routes, '/api/canvas/ui/save', '/api/canvas/ui/save', 'POST',
    { name: 'x.md', md: 'x', project: 'nope' })
  eq(saveNoDir.status, 404, '/save 指向不存在的项目 → 404')
  const bakProj = await invokeRoute(routes, '/api/canvas/ui/backups', '/api/canvas/ui/backups?project=proj-a')
  const bakProjDoc = ((bakProj.json && bakProj.json.docs) || []).filter(function (d) { return d.name === '概述.md' })[0]
  ok(!!bakProjDoc && Array.isArray(bakProjDoc.backups) && bakProjDoc.backups.length >= 1,
    '?project=proj-a 的备份列表里能看到刚覆盖前的旧内容')
  ok(!!bakProjDoc && bakProjDoc.backups[0].md.indexOf('A 概述') >= 0, '备份正文是覆盖前的内容')
  const bakRoot = await invokeRoute(routes, '/api/canvas/ui/backups', '/api/canvas/ui/backups')
  const bakRootDocs = (bakRoot.json && bakRoot.json.docs) || []
  ok(bakRootDocs.every(function (d) { return d.name !== '概述.md' }),
    '不带 project 的备份列表不含项目里的 概述.md（没被项目备份污染）')
  ok(bakRootDocs.some(function (d) { return d.name === 'root-ui.md' && d.backups.length === 1 }),
    '根目录自己的备份照旧可读')
  const saveRoot = await invokeRoute(routes, '/api/canvas/ui/save', '/api/canvas/ui/save', 'POST',
    { name: 'root-new.md', md: '# 新根文档\n' })
  eq(saveRoot.json && saveRoot.json.ok, true, '不带 project 的 /save 老行为不变')
  eq(fs.existsSync(path.join(docsDir, 'root-new.md')) ? fs.readFileSync(path.join(docsDir, 'root-new.md'), 'utf8') : '',
    '# 新根文档\n', '老调用仍写根目录')

  // 收尾
  try { fs.rmSync(base, { recursive: true, force: true }) } catch (_) {}
  console.log('\n  ────────────────────────')
  console.log('    项目宿主：' + pass + ' 通过 / ' + fail + ' 失败')
  console.log('    通过 ' + pass + ' 项，失败 ' + fail + ' 项')
  process.exit(fail ? 1 : 0)
}

main().catch(function (e) {
  console.error('\n  ✗ 测试崩溃：', e && e.stack || e)
  process.exit(1)
})
