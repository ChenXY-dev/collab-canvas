#!/usr/bin/env node
// UI 话布 v2 · 宿主数据层回归（2026-11-25）
//   node tools/test-ui-v2-store.cjs
//
// 规范真源：docs/UI-V2-DATA.md（一项目一目录、一页一 JSON）
// 被测对象：src/features/ui-canvas/40-store.js（schema 校验 + 文件读写 + 路由注册）
//
// 覆盖：
//   A  路由注册：v2 全套 + ping；与 v1 exact 路由**不重名**（假 webServer 会像真的一样 throw）
//   B  建项目：目录 + project.json（不建页面）、默认值、重名 409、非法名/尺寸/平台 400
//   C  建页 / 页面清单 / 取页：空白 root（col + 文字「新页面」+ 按钮）、id 规则、order
//   D  patch：按路径改字段、数值字符串归一、baseRev 冲突 409 且文件不动、非法路径/字段/类型 400
//   E  replace：整页替换、保留原 id/createdAt、spec.id 不符 400、非法 root 不落盘
//   F  rename / delete / reorder：重名 409、删除清 order、重排缺失项排最后
//   G  路径穿越：project / id / export query 的 ../ 绝对路径 反斜杠一律 400，且不建出目录
//   H  备份轮转：.backup/<id>.<ts>.json 第六次删最旧、只留 5 份、文件全是合法 JSON
//   I  原子写：任何操作后都不留 .tmp-* 半截文件；校验失败时目录内容逐字节不变
//   J  导出：json bundle 结构 + 下载头；html 结构（宿主不渲染，交客户端；html=null 占位）
//   K  字段白名单：与 lib/ui/ui-canvas.js 的 FIELDS_BY_TYPE 深比较一致 + 通用 id/hidden/pin/on
//   L  内核/装配：paths.uiProjectsDir、00-bind 的缝、99-boot 调用
//   M  解耦守卫：宿主 UI 功能不得出现文档侧符号；v2 /projects 形状里不得有 v1 的 title/count/hasUi
//   N  真 HTTP 冒烟：临时 http server + 真 handler，建项目→建页→patch→get→export json 全走网络
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('node:http')
const { Readable } = require('stream')

const ROOT = path.join(__dirname, '..')
const HOST_DIR = 'src/features/ui-canvas'
const V2 = '/api/canvas/ui/v2'

let pass = 0
let fail = 0
function ok(c, m) { if (c) { pass++ } else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) {
  ok(a === b, m + '（实际 ' + JSON.stringify(a) + '，期望 ' + JSON.stringify(b) + '）')
}
function section(t) { console.log('\n── ' + t + ' ──') }
function keysOf(o) { return Object.keys(o || {}).sort().join(',') }
function json(s) { try { return JSON.parse(s) } catch (_) { return null } }
function readText(p) { try { return fs.readFileSync(p, 'utf8') } catch (_) { return null } }
function listDir(p) { try { return fs.readdirSync(p).sort() } catch (_) { return [] } }

function loadUiLib() {
  const mod = { exports: {} }
  const src = fs.readFileSync(path.join(ROOT, 'lib/ui/ui-canvas.js'), 'utf8')
  new Function('module', 'exports', 'window', src)(mod, mod.exports, {})
  return mod.exports
}

function loadKernel(base) {
  const src = fs.readFileSync(path.join(ROOT, 'src/core/00-kernel.js'), 'utf8')
  const fakeCtx = { fs: fs, get: function () { return null } }
  const k = new Function('ctx', src)(fakeCtx)
  k.paths.setRoot(base)
  return k
}

// 与 tools/test-ui-projects.cjs 同一办法：把真实宿主源码拼成一个闭包，new Function 执行
function loadHostFeature(docsPath, projectsPath) {
  const need = ['00-bind.js', '10-save.js', '20-projects.js', '40-store.js', '80-http.js']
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
    paths: {
      docsDir: function () { return docsPath },
      uiProjectsDir: function () { return projectsPath },
    },
    http: { httpJson: httpJson, httpError: httpError, httpReadJson: httpReadJson },
  }
  const src = need.map(function (f) {
    return fs.readFileSync(path.join(ROOT, HOST_DIR, f), 'utf8')
  }).join('\n') + `
; return {
  initUiHttp: typeof initUiHttp === 'function' ? initUiHttp : null,
  initUiProjectHttp: typeof initUiProjectHttp === 'function' ? initUiProjectHttp : null,
  initUiStoreHttp: typeof initUiStoreHttp === 'function' ? initUiStoreHttp : null,
  uiSaveRev: typeof uiSaveRev === 'function' ? uiSaveRev : null,
  fields: typeof UI_STORE_FIELDS_BY_TYPE === 'object' ? UI_STORE_FIELDS_BY_TYPE : null,
  universal: typeof UI_STORE_UNIVERSAL === 'object' ? UI_STORE_UNIVERSAL : null,
  validatePage: typeof uiStoreValidatePage === 'function' ? uiStoreValidatePage : null,
  parsePath: typeof uiStoreParsePath === 'function' ? uiStoreParsePath : null,
  pageFile: typeof uiStorePageFile === 'function' ? uiStorePageFile : null
}
`
  const safeSrc = src.replace(/import\.meta\.url/g, JSON.stringify('file:///stub/dist/host.js'))
  const api = new Function('ctx', 'k', 'nodefs', 'path', 'console', 'process', safeSrc)(ctx, k, fs, path, console, process)
  if (!api || !api.initUiStoreHttp) throw new Error('40-store.js 没有导出 initUiStoreHttp')
  api.initUiHttp(ctx, fakeWS)
  api.initUiProjectHttp(ctx, fakeWS)
  api.initUiStoreHttp(ctx, fakeWS)
  return { routes: routes, api: api }
}

function invokeRoute(routes, routePath, url, method, body) {
  return new Promise(function (resolve) {
    const handler = routes[routePath]
    if (typeof handler !== 'function') { resolve({ status: 0, missing: true, body: '', json: null, headers: {} }); return }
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

function post(routes, routePath, body) {
  return invokeRoute(routes, routePath, routePath, 'POST', body)
}
function get(routes, routePath, query) {
  const url = routePath + (query ? '?' + query : '')
  return invokeRoute(routes, routePath, url, 'GET')
}
function enc(s) { return encodeURIComponent(s) }

// ══════════════════════════════════════════════════════════════════════
async function main() {
  console.log('\n══ UI 话布 v2 · 宿主数据层（JSON 项目/页面 + CRUD + 校验 + 导出）══')

  const UI = loadUiLib()
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv-ui-v2-store-'))
  const docsDir = path.join(base, 'canvas-docs')
  const projectsRoot = path.join(base, 'ui-projects')
  fs.mkdirSync(docsDir, { recursive: true })
  fs.mkdirSync(projectsRoot, { recursive: true })
  // v1 的「目录即项目」同时存在：v2 列表不得把它算进来
  fs.mkdirSync(path.join(docsDir, '老项目'))
  fs.writeFileSync(path.join(docsDir, '老项目', '说明.md'), '# v1 项目\n', 'utf8')

  const host = loadHostFeature(docsDir, projectsRoot)
  const routes = host.routes
  const api = host.api
  const pageFileOf = function (project, id) { return path.join(projectsRoot, project, 'pages', id + '.json') }
  const projectFileOf = function (project) { return path.join(projectsRoot, project, 'project.json') }
  const backupDirOf = function (project) { return path.join(projectsRoot, project, '.backup') }

  // ── A 路由注册 / v1 不重名 ──────────────────────────────────────────
  section('A 路由注册（v2 全套 + ping；与 v1 exact 路由不重名）')
  const V2_ROUTES = {
    ping: V2 + '/ping',
    projects: V2 + '/projects',
    project: V2 + '/project',
    pages: V2 + '/pages',
    get: V2 + '/page/get',
    create: V2 + '/page/create',
    patch: V2 + '/page/patch',
    replace: V2 + '/page/replace',
    rename: V2 + '/page/rename',
    delete: V2 + '/page/delete',
    reorder: V2 + '/page/reorder',
    export: V2 + '/export',
  }
  Object.keys(V2_ROUTES).forEach(function (key) {
    ok(typeof routes[V2_ROUTES[key]] === 'function', '注册了 ' + V2_ROUTES[key])
  })
  ok(typeof routes['/api/canvas/ui/projects'] === 'function', 'v1 /api/canvas/ui/projects 照旧注册（没被 v2 顶掉）')
  ok(typeof routes['/api/canvas/ui/project'] === 'function', 'v1 /api/canvas/ui/project 照旧注册')
  ok(typeof routes['/api/canvas/ui/docs'] === 'function', 'v1 /api/canvas/ui/docs 照旧注册')
  const v1List0 = await get(routes, '/api/canvas/ui/projects')
  ok(v1List0.status === 200 && v1List0.json && Array.isArray(v1List0.json.projects), 'v1 /projects 仍按老形状回 {ok,projects}（HTTP ' + v1List0.status + '）')
  ok(v1List0.json && v1List0.json.projects[0] && v1List0.json.projects[0].title === '默认项目',
    'v1 /projects 默认项目 title 照旧（证明 v1 handler 一个字节没变）')

  const ping = await get(routes, V2_ROUTES.ping)
  eq(ping.status, 200, 'GET /v2/ping → 200')
  eq(JSON.stringify(ping.json), JSON.stringify({ ok: true, version: 2 }), 'GET /v2/ping → {ok:true,version:2}')
  const pingPost = await post(routes, V2_ROUTES.ping, {})
  eq(pingPost.status, 405, 'POST /v2/ping → 405')

  // ── K 字段白名单与渲染器同源 ────────────────────────────────────────
  section('K 字段白名单：与 lib/ui/ui-canvas.js 的 FIELDS_BY_TYPE 同源')
  ok(!!api.fields && typeof api.fields === 'object', '40-store.js 暴露字段白名单（供测试比对）')
  eq(JSON.stringify(api.fields), JSON.stringify(UI.FIELDS_BY_TYPE), '字段白名单与 lib/ui/ui-canvas.js 逐控件深比较一致')
  eq(keysOf(api.universal), 'hidden,id,on,pin', '通用字段 = id / hidden / pin / on')
  eq(JSON.stringify(Object.keys(api.fields).sort()),
    JSON.stringify(['avatar', 'badge', 'button', 'card', 'col', 'divider', 'icon', 'image', 'input', 'list', 'row', 'switch', 'text']),
    '控件类型集合与渲染器一致（13 种）')

  // ── L 内核 / 装配 ──────────────────────────────────────────────────
  section('L 内核 / 装配')
  const kernel = loadKernel(base)
  eq(typeof kernel.paths.uiProjectsDir, 'function', 'kernel.paths.uiProjectsDir 存在')
  eq(kernel.paths.uiProjectsDir(), base.replace(/[\\/]+$/, '') + '/ui-projects', 'kernel.paths.uiProjectsDir() = <root>/ui-projects')
  const bindSrc = readText(path.join(ROOT, HOST_DIR, '00-bind.js'))
  ok(bindSrc.indexOf('k.paths.uiProjectsDir') >= 0, '00-bind.js 取出了 uiProjectsDir')
  ok(bindSrc.indexOf('k.paths.docsDir') >= 0 && bindSrc.indexOf('k.http') >= 0, '00-bind.js 仍然只有「路径 + HTTP」两条缝')
  const bootSrc = readText(path.join(ROOT, HOST_DIR, '99-boot.js'))
  ok(bootSrc.indexOf('initUiStoreHttp') >= 0, '99-boot.js 调用了 initUiStoreHttp')
  const kernelSrc = readText(path.join(ROOT, 'src/core/00-kernel.js'))
  ok(/uiProjectsDir\s*:\s*function|uiProjectsDir\s*:/.test(kernelSrc) && kernelSrc.indexOf("'ui-projects'") >= 0,
    'kernel 里 uiProjectsDir 指向 ui-projects')

  // ── B 建项目 ───────────────────────────────────────────────────────
  section('B 建项目：目录 + project.json（不建页面）')
  const created = await post(routes, V2_ROUTES.project, { name: '远程插件', size: [420, 860], platform: 'ios' })
  ok(created.status === 200 && created.json && created.json.ok === true, 'POST /v2/project → 200 ok（HTTP ' + created.status + '）')
  const projPj = json(readText(projectFileOf('远程插件')))
  ok(!!projPj, 'project.json 已落盘且是合法 JSON')
  eq(projPj && projPj.version, 2, 'project.json version = 2')
  eq(projPj && projPj.name, '远程插件', 'project.json name = 目录名')
  ok(/^pj-[0-9a-z]{8}$/.test(projPj && projPj.id), 'project.json id 形如 pj-xxxxxxxx（实际 ' + (projPj && projPj.id) + '）')
  eq(JSON.stringify(projPj && projPj.size), JSON.stringify([420, 860]), 'project.json size = [420,860]')
  eq(projPj && projPj.platform, 'ios', 'project.json platform = ios')
  eq(JSON.stringify(projPj && projPj.order), JSON.stringify([]), 'project.json order = []')
  ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/.test(projPj && projPj.createdAt || ''),
    'createdAt 是带时区的本地时间（实际 ' + (projPj && projPj.createdAt) + '）')
  ok(!!projPj && projPj.createdAt === projPj.updatedAt, '新建时 createdAt = updatedAt')
  eq(JSON.stringify(listDir(path.join(projectsRoot, '远程插件', 'pages'))), JSON.stringify([]), '只建了空 pages/ 目录，没建页面')
  ok(created.json.project && created.json.project.name === '远程插件', '响应带完整 project')
  ok(/^\d+-[0-9a-f]{8}$/.test(created.json && created.json.rev || ''), '写接口按规范回 rev（project.json 的 uiSaveRev）')
  eq(created.json && created.json.updatedAt, projPj && projPj.updatedAt, '写接口按规范回 updatedAt')

  const dupProject = await post(routes, V2_ROUTES.project, { name: '远程插件' })
  eq(dupProject.status, 409, '重名项目 → 409')
  eq(dupProject.json && dupProject.json.ok, false, '重名项目 ok=false')
  eq(dupProject.json && dupProject.json.error, '项目已存在', '重名项目 error="项目已存在"')

  const defaultProject = await post(routes, V2_ROUTES.project, { name: '默认尺寸' })
  eq(defaultProject.status, 200, '不带 size/platform 也能建项目')
  const defPj = json(readText(projectFileOf('默认尺寸')))
  eq(JSON.stringify(defPj && defPj.size), JSON.stringify([400, 900]), '默认 size = [400,900]')
  eq(defPj && defPj.platform, 'web', '默认 platform = web')

  const badProjectNames = ['', '   ', '..', '../x', 'a/b', 'a\\b', '.hidden', 'trail.', 'a:b', 'x'.repeat(61), 'CON']
  for (const bad of badProjectNames) {
    const r = await post(routes, V2_ROUTES.project, { name: bad })
    eq(r.status, 400, '非法项目名 ' + JSON.stringify(bad) + ' → 400')
    ok(r.json && r.json.ok === false && typeof r.json.error === 'string' && r.json.error.length > 0,
      '非法项目名 ' + JSON.stringify(bad) + ' 有中文原因')
  }
  const badSizes = [[7, 900], [4001, 900], [400.5, 900], ['400', 900], [400], { w: 400, h: 900 }, '400x900']
  for (let bi = 0; bi < badSizes.length; bi++) {
    const badSize = badSizes[bi]
    const nm = '尺寸-越界-' + bi
    const r = await post(routes, V2_ROUTES.project, { name: nm, size: badSize })
    eq(r.status, 400, '非法项目 size ' + JSON.stringify(badSize) + ' → 400')
    ok(!fs.existsSync(path.join(projectsRoot, nm)), '非法 size 没建出项目目录')
  }
  const badPlatform = await post(routes, V2_ROUTES.project, { name: '平台错', platform: 'pc' })
  eq(badPlatform.status, 400, 'platform=pc → 400（v2 只认 web/ios/android）')
  ok(!fs.existsSync(path.join(projectsRoot, '平台错')), '非法 platform 没建出项目目录')

  const projects = await get(routes, V2_ROUTES.projects)
  eq(projects.status, 200, 'GET /v2/projects → 200')
  eq(projects.json && projects.json.ok, true, 'GET /v2/projects ok=true')
  const names = (projects.json && projects.json.projects || []).map(function (p) { return p.name })
  eq(JSON.stringify(names), JSON.stringify(['远程插件', '默认尺寸'].sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0 })),
    '项目列表按名字码元序；不含 v1 的 canvas-docs/老项目')
  const remoteRow = (projects.json.projects || []).filter(function (p) { return p.name === '远程插件' })[0]
  eq(keysOf(remoteRow), 'id,name,pages,platform,size,updatedAt', '项目行形状 = {id,name,pages,platform,size,updatedAt}')
  eq(remoteRow && remoteRow.pages, 0, '新项目 pages=0')
  eq(JSON.stringify(remoteRow && remoteRow.size), JSON.stringify([420, 860]), '项目行 size 来自 project.json')
  ok(!('title' in (remoteRow || {})) && !('count' in (remoteRow || {})) && !('hasUi' in (remoteRow || {})),
    'v2 项目行没有 v1 的 title/count/hasUi 字段（防止客户端误用 v1 形状）')

  // ── C 建页 / 页面清单 / 取页 ────────────────────────────────────────
  section('C 建页 / 页面清单 / 取页')
  const c1 = await post(routes, V2_ROUTES.create, { project: '远程插件' })
  ok(c1.status === 200 && c1.json && c1.json.ok === true, 'POST /v2/page/create → 200（HTTP ' + c1.status + '）')
  const p1 = c1.json && c1.json.page
  ok(!!p1, '响应带 page（整页 JSON）')
  ok(/^p-[0-9a-z]{8}$/.test(p1 && p1.id), '页面 id 形如 p- + 8 位 base36（实际 ' + (p1 && p1.id) + '）')
  ok(/^\d+-[0-9a-f]{8}$/.test(c1.json && c1.json.rev), '响应带 rev（形如 <len>-<djb2 8 位>：' + (c1.json && c1.json.rev) + '）')
  eq(p1 && p1.version, 2, '页面 version = 2')
  eq(p1 && p1.name, '页面 1', '默认页面名 = 页面 1')
  eq(p1 && p1.size, null, '页面 size 缺省 = null（继承项目）')
  eq(p1 && p1.platform, null, '页面 platform 缺省 = null（继承项目）')
  eq(p1 && p1.paper, 'light', '页面 paper 缺省 = light')
  eq(JSON.stringify(p1 && p1.notes), JSON.stringify([]), '页面 notes 缺省 = []')
  eq(p1 && p1.root && p1.root.type, 'col', '空白 root 是 col')
  eq(p1 && p1.root && p1.root.id, 'root', 'root.id = root')
  eq(p1 && p1.root && p1.root.children && p1.root.children.length, 2, '空白 root 有 2 个子节点')
  eq(p1 && p1.root.children[0].type, 'text', '子节点 1 = text')
  eq(p1 && p1.root.children[0].text, '新页面', '子节点 1 文字 = 新页面')
  eq(p1 && p1.root.children[1].type, 'button', '子节点 2 = button')
  const nodeIds = []
  ;(function walk(n) { if (!n) return; nodeIds.push(n.id); (n.children || []).forEach(walk) })(p1 && p1.root)
  ok(nodeIds.every(function (id) { return typeof id === 'string' && id.length > 0 }), '空白页所有节点都有 id')
  eq(new Set(nodeIds).size, nodeIds.length, '空白页节点 id 唯一')
  const p1File = pageFileOf('远程插件', p1.id)
  const p1Text = readText(p1File)
  ok(!!p1Text, '页面文件已落盘：pages/' + p1.id + '.json')
  eq(api.uiSaveRev(p1Text), c1.json.rev, 'rev = uiSaveRev(磁盘文本)（沿用 v1 算法）')
  eq(p1 && p1.createdAt, p1 && p1.updatedAt, '新页 createdAt = updatedAt')
  const pjAfterCreate = json(readText(projectFileOf('远程插件')))
  eq(JSON.stringify(pjAfterCreate && pjAfterCreate.order), JSON.stringify([p1.id]), 'project.json order 追加新页 id')
  ok(pjAfterCreate.updatedAt >= projPj.updatedAt, 'project.json updatedAt 随建页更新')

  const c2 = await post(routes, V2_ROUTES.create, { project: '远程插件', name: '设置页', size: [375, 812] })
  eq(c2.status, 200, '带 name/size 建页 → 200')
  const p2 = c2.json && c2.json.page
  eq(p2 && p2.name, '设置页', '自定义页名生效')
  eq(JSON.stringify(p2 && p2.size), JSON.stringify([375, 812]), '自定义页尺寸生效')
  const c3 = await post(routes, V2_ROUTES.create, { project: '远程插件' })
  eq(c3.json && c3.json.page.name, '页面 2', '默认页名跳过已占用的「页面 1」→ 页面 2')
  const p3 = c3.json && c3.json.page
  eq(JSON.stringify(json(readText(projectFileOf('远程插件'))).order), JSON.stringify([p1.id, p2.id, p3.id]), 'order 保持创建顺序')

  const dupPage = await post(routes, V2_ROUTES.create, { project: '远程插件', name: '设置页' })
  eq(dupPage.status, 409, '同项目页面重名 → 409')
  eq(dupPage.json && dupPage.json.error, '页面名称已存在', '重名页 error="页面名称已存在"')
  const badPageSize = await post(routes, V2_ROUTES.create, { project: '远程插件', name: '尺寸怪', size: [7, 900] })
  eq(badPageSize.status, 400, '建页 size 越界 → 400')
  const badPageName = await post(routes, V2_ROUTES.create, { project: '远程插件', name: '' })
  eq(badPageName.status, 400, '建页空 name → 400')

  const list1 = await post(routes, V2_ROUTES.pages, { project: '远程插件' })
  ok(list1.status === 200 && list1.json && list1.json.ok === true, 'POST /v2/pages → 200')
  const pageRows = (list1.json && list1.json.pages) || []
  eq(JSON.stringify(pageRows.map(function (p) { return p.id })), JSON.stringify([p1.id, p2.id, p3.id]), '页面清单按 order 排序')
  eq(keysOf(pageRows[0]), 'id,name,paper,platform,rev,size,updatedAt', '页面清单行形状 = {id,name,size,platform,paper,updatedAt,rev}')
  eq(pageRows[0].rev, c1.json.rev, '清单行 rev 与磁盘一致')

  const got1 = await post(routes, V2_ROUTES.get, { project: '远程插件', id: p1.id })
  eq(got1.status, 200, 'POST /v2/page/get → 200')
  eq(JSON.stringify(got1.json && got1.json.page), JSON.stringify(p1), '取回的整页与建页响应一致')
  eq(got1.json && got1.json.rev, c1.json.rev, '取页响应带当前 rev')
  eq((await post(routes, V2_ROUTES.get, { project: '远程插件', id: 'p-zzzzzzzz' })).status, 404, '取不存在的页 → 404')
  eq((await post(routes, V2_ROUTES.get, { project: '不存在项目', id: p1.id })).status, 404, '取不存在的项目的页 → 404')

  // ── D patch ────────────────────────────────────────────────────────
  section('D patch：按路径改 + baseRev 冲突 + 校验')
  const d1 = await post(routes, V2_ROUTES.patch, {
    project: '远程插件', id: p1.id, ops: [{ path: 'root.children[0].text', value: '新标题' }], baseRev: c1.json.rev,
  })
  ok(d1.status === 200 && d1.json && d1.json.ok === true, 'patch 改 root.children[0].text → 200（HTTP ' + d1.status + '）')
  eq(d1.json && d1.json.page && d1.json.page.root.children[0].text, '新标题', '响应里是新值')
  ok(d1.json && typeof d1.json.rev === 'string' && d1.json.rev !== c1.json.rev, 'rev 变化')
  const p1OnDisk = json(readText(p1File))
  eq(p1OnDisk && p1OnDisk.root.children[0].text, '新标题', '磁盘上的页面确实改了')
  eq(api.uiSaveRev(readText(p1File)), d1.json.rev, 'patch 后 rev = uiSaveRev(磁盘文本)')
  const gotAfterPatch = await post(routes, V2_ROUTES.get, { project: '远程插件', id: p1.id })
  eq(gotAfterPatch.json.page.root.children[0].text, '新标题', 'get 看到新值')

  const textBeforeConflict = readText(p1File)
  const conflict = await post(routes, V2_ROUTES.patch, {
    project: '远程插件', id: p1.id, ops: [{ path: 'root.children[0].text', value: '抢写' }], baseRev: c1.json.rev,
  })
  eq(conflict.status, 409, 'baseRev 过期 → 409')
  eq(conflict.json && conflict.json.ok, false, '冲突 ok=false')
  ok(/已被修改/.test(conflict.json && conflict.json.error || ''), '冲突 error 说明"已被修改"')
  eq(readText(p1File), textBeforeConflict, '冲突时页面文件一个字节都没动')
  eq(api.uiSaveRev(readText(p1File)), d1.json.rev, '冲突后 rev 不变')

  const d2 = await post(routes, V2_ROUTES.patch, {
    project: '远程插件', id: p1.id, ops: [{ path: 'root.gap', value: '16' }, { path: 'root.pad', value: 20 }], baseRev: d1.json.rev,
  })
  eq(d2.status, 200, '带正确 baseRev 的 patch → 200')
  eq(typeof d2.json.page.root.gap, 'number', '数值字符串 "16" 归一成 number')
  eq(d2.json.page.root.gap, 16, 'gap = 16')
  eq(d2.json.page.root.pad, 20, 'pad = 20')

  const textBeforeMiss = readText(p1File)
  const miss = await post(routes, V2_ROUTES.patch, {
    project: '远程插件', id: p1.id, ops: [{ path: 'root.children[9].text', value: 'x' }], baseRev: d2.json.rev,
  })
  eq(miss.status, 400, '路径越界 → 400')
  ok(!!miss.json && typeof miss.json.path === 'string', '路径错误带 path')
  eq(readText(p1File), textBeforeMiss, '路径错误不落盘')

  const notRoot = await post(routes, V2_ROUTES.patch, {
    project: '远程插件', id: p1.id, ops: [{ path: 'children[0].text', value: 'x' }],
  })
  eq(notRoot.status, 400, 'path 不以 root 开头 → 400')

  const badField = await post(routes, V2_ROUTES.patch, {
    project: '远程插件', id: p1.id, ops: [{ path: 'root.children[0].src', value: 'a.png' }],
  })
  eq(badField.status, 400, 'text 节点写 src（白名单外）→ 400')
  eq(badField.json && badField.json.path, 'root.children[0].src', '非法字段 path 指到 root.children[0].src')
  ok(/"src"/.test(badField.json && badField.json.error || '') && /text/.test(badField.json && badField.json.error || ''),
    '非法字段 error 同时点名字段与控件类型')
  eq(readText(p1File), textBeforeMiss, '非法字段不落盘')

  const badType = await post(routes, V2_ROUTES.patch, {
    project: '远程插件', id: p1.id, ops: [{ path: 'root.gap', value: 'abc' }],
  })
  eq(badType.status, 400, 'gap 传非数字 → 400')
  eq(badType.json && badType.json.path, 'root.gap', '类型错误 path = root.gap')
  eq(readText(p1File), textBeforeMiss, '类型错误不落盘')

  const dupId = await post(routes, V2_ROUTES.patch, {
    project: '远程插件', id: p1.id, ops: [{ path: 'root.children[1].id', value: p1.root.children[0].id }],
  })
  eq(dupId.status, 400, '节点 id 改成重复 → 400')
  eq(dupId.json && dupId.json.path, 'root.children[1].id', '重复 id 的 path 指向该节点 id')
  ok(/id/.test(dupId.json && dupId.json.error || ''), '重复 id 的 error 点名 id')
  eq(readText(p1File), textBeforeMiss, '重复 id 不落盘')

  const replaceNode = await post(routes, V2_ROUTES.patch, {
    project: '远程插件', id: p1.id, ops: [{ path: 'root.children[0]', value: { type: 'text', text: '换掉', role: 'h2' } }],
  })
  eq(replaceNode.status, 200, 'patch 直接替换一个子节点 → 200')
  eq(replaceNode.json.page.root.children[0].text, '换掉', '子节点被替换')
  ok(!!replaceNode.json.page.root.children[0].id, '替换后的新节点自动补了 id')

  const badOps = await post(routes, V2_ROUTES.patch, { project: '远程插件', id: p1.id })
  eq(badOps.status, 400, '缺 ops → 400')
  const notArrayOps = await post(routes, V2_ROUTES.patch, { project: '远程插件', id: p1.id, ops: 'x' })
  eq(notArrayOps.status, 400, 'ops 不是数组 → 400')

  // ── E replace ──────────────────────────────────────────────────────
  section('E replace：整页替换')
  const p2Got = await post(routes, V2_ROUTES.get, { project: '远程插件', id: p2.id })
  const p2Rev = p2Got.json.rev
  const replaceBody = {
    project: '远程插件', id: p2.id, baseRev: p2Rev,
    spec: {
      name: '登录页', size: [360, 780], platform: 'android', paper: 'dark', notes: ['开关默认开着'],
      root: { type: 'col', pad: 16, gap: 10, children: [
        { type: 'text', text: '登录', role: 'h1' },
        { type: 'input', label: '手机号', hint: '请输入' },
      ] },
    },
  }
  const replaced = await post(routes, V2_ROUTES.replace, replaceBody)
  ok(replaced.status === 200 && replaced.json && replaced.json.ok === true, 'replace → 200（HTTP ' + replaced.status + '）')
  const p2After = replaced.json.page
  eq(p2After && p2After.id, p2.id, 'replace 后 id 不变（路由给的 id 为准）')
  eq(p2After && p2After.name, '登录页', 'replace 后 name 生效')
  eq(JSON.stringify(p2After && p2After.size), JSON.stringify([360, 780]), 'replace 后 size 生效')
  eq(p2After && p2After.platform, 'android', 'replace 后 platform 生效')
  eq(p2After && p2After.paper, 'dark', 'replace 后 paper 生效')
  eq(JSON.stringify(p2After && p2After.notes), JSON.stringify(['开关默认开着']), 'replace 后 notes 生效')
  eq(p2After && p2After.createdAt, p2 && p2.createdAt, 'replace 保留 createdAt')
  eq(p2After && p2After.root.children.length, 2, 'replace 后 root 子节点数正确')
  ok(p2After.root.children.every(function (n) { return !!n.id }), 'replace 时缺 id 的节点自动生成 id')
  eq(api.uiSaveRev(readText(pageFileOf('远程插件', p2.id))), replaced.json.rev, 'replace 后 rev 与磁盘一致')

  const staleReplace = await post(routes, V2_ROUTES.replace, {
    project: '远程插件', id: p2.id, baseRev: p2Rev, spec: { name: '抢写', root: { type: 'col' } },
  })
  eq(staleReplace.status, 409, 'replace baseRev 过期 → 409')
  const p2Text = readText(pageFileOf('远程插件', p2.id))
  eq(json(p2Text).name, '登录页', '冲突时 replace 文件不动')

  const badReplace = await post(routes, V2_ROUTES.replace, {
    project: '远程插件', id: p2.id, spec: { name: '坏的', root: { type: 'col', children: 'x' } },
  })
  eq(badReplace.status, 400, 'children 不是数组 → 400')
  ok(/children/.test(badReplace.json && badReplace.json.path || ''), 'children 类型错误 path 指向 children')
  eq(readText(pageFileOf('远程插件', p2.id)), p2Text, '非法 replace 不落盘')

  const badFieldReplace = await post(routes, V2_ROUTES.replace, {
    project: '远程插件', id: p2.id, spec: { name: '坏的', root: { type: 'col', children: [{ type: 'text', src: 'x' }] } },
  })
  eq(badFieldReplace.status, 400, 'replace 里 text 写 src → 400')
  eq(badFieldReplace.json && badFieldReplace.json.path, 'root.children[0].src', 'replace 非法字段 path 精确')

  const badIdReplace = await post(routes, V2_ROUTES.replace, {
    project: '远程插件', id: p2.id, spec: { id: 'p-other123', root: { type: 'col' } },
  })
  eq(badIdReplace.status, 400, 'spec.id 与路由 id 不一致 → 400')

  const noNameReplace = await post(routes, V2_ROUTES.replace, {
    project: '远程插件', id: p1.id, spec: { root: { type: 'col', children: [{ type: 'text', text: '保留页名' }] } },
  })
  eq(noNameReplace.status, 200, 'replace 不带 name 也能写')
  eq(noNameReplace.json.page.name, '页面 1', 'replace 不带 name 时保留原页名')

  // ── E2 兼容读取（迁移过来的老页面）──────────────────────────────────
  section('E2 兼容读取：迁移页带历史字段时「能读、写要拒、可整体替换修正」')
  const compat = await post(routes, V2_ROUTES.project, { name: '旧块兼容' })
  eq(compat.status, 200, '建兼容测试项目 → 200')
  const compatId = 'p-compat01'
  const legacyPage = {
    version: 2, id: compatId, name: '登录页', size: null, platform: null, paper: 'light', notes: [],
    root: { type: 'col', children: [
      { type: 'input', placeholder: '用户名', label: '账号' },
      { type: 'button', variants: ['primary'], text: '登录' },
    ] },
    createdAt: '2026-11-25T10:00:00.000+08:00', updatedAt: '2026-11-25T10:00:00.000+08:00',
  }
  fs.writeFileSync(pageFileOf('旧块兼容', compatId), JSON.stringify(legacyPage, null, 2), 'utf8')
  const compatPj = json(readText(projectFileOf('旧块兼容')))
  compatPj.order = [compatId]
  fs.writeFileSync(projectFileOf('旧块兼容'), JSON.stringify(compatPj, null, 2), 'utf8')
  const compatGet = await post(routes, V2_ROUTES.get, { project: '旧块兼容', id: compatId })
  eq(compatGet.status, 200, '带历史字段的迁移页 GET → 200（读宽松，不能打不开）')
  eq(compatGet.json.page.root.children[0].placeholder, '用户名', '读取保留历史字段（不静默丢弃）')
  const compatList = await post(routes, V2_ROUTES.pages, { project: '旧块兼容' })
  eq((compatList.json.pages || []).length, 1, '兼容页出现在页面清单里')
  const compatPatch = await post(routes, V2_ROUTES.patch, {
    project: '旧块兼容', id: compatId, ops: [{ path: 'root.gap', value: 8 }],
  })
  eq(compatPatch.status, 400, '对历史字段页 patch → 400（写盘必须过严格白名单）')
  eq(compatPatch.json && compatPatch.json.path, 'root.children[0].placeholder', '严格校验的 path 精确点到历史字段')
  const compatReplace = await post(routes, V2_ROUTES.replace, {
    project: '旧块兼容', id: compatId, spec: { root: { type: 'col', gap: 8, children: [{ type: 'text', text: '干净页' }] } },
  })
  eq(compatReplace.status, 200, '用干净 spec 整页替换 → 200（给坏页一条修复路）')
  const compatAfter = await post(routes, V2_ROUTES.get, { project: '旧块兼容', id: compatId })
  eq(compatAfter.json.page.root.children[0].placeholder, undefined, '替换后历史字段已清掉')
  const compatPatch2 = await post(routes, V2_ROUTES.patch, {
    project: '旧块兼容', id: compatId, ops: [{ path: 'root.gap', value: 9 }],
  })
  eq(compatPatch2.status, 200, '修正后 patch 正常')
  fs.writeFileSync(pageFileOf('旧块兼容', 'p-broken1'), '{ 不是 JSON', 'utf8')
  const broken = await post(routes, V2_ROUTES.get, { project: '旧块兼容', id: 'p-broken1' })
  eq(broken.status, 500, '坏 JSON 页面文件 → 500（读宽松不等于放行坏数据）')

  // ── F rename / delete / reorder ────────────────────────────────────
  section('F rename / delete / reorder')
  const renamed = await post(routes, V2_ROUTES.rename, { project: '远程插件', id: p3.id, name: '设置' })
  ok(renamed.status === 200 && renamed.json && renamed.json.ok === true, 'rename → 200')
  eq(renamed.json.page && renamed.json.page.name, '设置', 'rename 后 name 生效')
  eq(json(readText(pageFileOf('远程插件', p3.id))).name, '设置', 'rename 落盘')
  const dupRename = await post(routes, V2_ROUTES.rename, { project: '远程插件', id: p3.id, name: '登录页' })
  eq(dupRename.status, 409, 'rename 撞同项目已有页名 → 409')
  eq(dupRename.json && dupRename.json.error, '页面名称已存在', 'rename 重名 error 明确')
  eq((await post(routes, V2_ROUTES.rename, { project: '远程插件', id: p3.id, name: '' })).status, 400, 'rename 空名 → 400')

  const beforeDeleteOrder = json(readText(projectFileOf('远程插件'))).order.slice()
  const deleted = await post(routes, V2_ROUTES.delete, { project: '远程插件', id: p3.id })
  ok(deleted.status === 200 && deleted.json && deleted.json.ok === true, 'delete → 200')
  ok(/^\d+-[0-9a-f]{8}$/.test(deleted.json && deleted.json.rev || ''), 'delete 也回 rev（project.json）')
  ok(typeof (deleted.json && deleted.json.updatedAt) === 'string', 'delete 也回 updatedAt')
  ok(!fs.existsSync(pageFileOf('远程插件', p3.id)), 'delete 后页面文件已删除')
  const afterDeleteOrder = json(readText(projectFileOf('远程插件'))).order
  eq(beforeDeleteOrder.indexOf(p3.id) >= 0 && afterDeleteOrder.indexOf(p3.id) < 0, true, 'delete 后 order 里也移除')
  eq((await post(routes, V2_ROUTES.get, { project: '远程插件', id: p3.id })).status, 404, '删除后 get → 404')
  eq((await post(routes, V2_ROUTES.delete, { project: '远程插件', id: p3.id })).status, 404, '重复 delete → 404')

  const c4 = await post(routes, V2_ROUTES.create, { project: '远程插件' })
  const c5 = await post(routes, V2_ROUTES.create, { project: '远程插件' })
  const p4 = c4.json.page
  const p5 = c5.json.page
  const reorder = await post(routes, V2_ROUTES.reorder, { project: '远程插件', order: [p5.id, p4.id, p1.id, p2.id] })
  eq(reorder.status, 200, 'reorder → 200')
  ok(/^\d+-[0-9a-f]{8}$/.test(reorder.json && reorder.json.rev || ''), 'reorder 也回 rev（project.json）')
  ok(typeof (reorder.json && reorder.json.updatedAt) === 'string', 'reorder 也回 updatedAt')
  eq(JSON.stringify(reorder.json.order), JSON.stringify([p5.id, p4.id, p1.id, p2.id]), 'reorder 返回新顺序')
  const listRe = await post(routes, V2_ROUTES.pages, { project: '远程插件' })
  eq(JSON.stringify(listRe.json.pages.map(function (p) { return p.id })), JSON.stringify([p5.id, p4.id, p1.id, p2.id]),
    '页面清单按新 order 返回')
  eq(JSON.stringify(json(readText(projectFileOf('远程插件'))).order), JSON.stringify([p5.id, p4.id, p1.id, p2.id]),
    'reorder 落盘到 project.json')
  const reorderUnknown = await post(routes, V2_ROUTES.reorder, { project: '远程插件', order: [p5.id, 'p-zzzzzzzz'] })
  eq(reorderUnknown.status, 400, 'reorder 含不存在的 id → 400')
  const reorderDup = await post(routes, V2_ROUTES.reorder, { project: '远程插件', order: [p5.id, p5.id] })
  eq(reorderDup.status, 400, 'reorder 含重复 id → 400')
  const reorderPartial = await post(routes, V2_ROUTES.reorder, { project: '远程插件', order: [p5.id] })
  eq(reorderPartial.status, 200, 'reorder 允许只给部分 id（其余排最后）')
  eq(JSON.stringify(reorderPartial.json.order), JSON.stringify([p5.id, [p1.id, p2.id, p4.id].sort()[0], [p1.id, p2.id, p4.id].sort()[1], [p1.id, p2.id, p4.id].sort()[2]]),
    '未列出的页按 id 字典序排在最后')

  // ── G 路径穿越 ─────────────────────────────────────────────────────
  section('G 路径穿越（project / id / export query）')
  const attacks = ['../evil', '..\\evil', '/abs', 'a/b', 'a\\b', 'C:\\Windows', '.hidden', '..']
  for (const bad of attacks) {
    const r = await post(routes, V2_ROUTES.pages, { project: bad })
    eq(r.status, 400, 'project=' + JSON.stringify(bad) + ' → 400')
  }
  ok(!fs.existsSync(path.join(base, 'evil')) && !fs.existsSync(path.join(projectsRoot, '..', 'evil')), '穿越没有在 ui-projects 之外建出目录')
  const idAttacks = ['../evil', '..', 'p-x/../../evil', 'p-../x', 'p-ABC12345', 'p-abc', 'p-12345678/..', 'p-12 34567']
  for (const bad of idAttacks) {
    const r = await post(routes, V2_ROUTES.get, { project: '远程插件', id: bad })
    eq(r.status, 400, 'id=' + JSON.stringify(bad) + ' → 400')
  }
  eq((await get(routes, V2_ROUTES.export, 'project=' + enc('../evil') + '&format=json')).status, 400, 'export project=../evil → 400')
  eq((await get(routes, V2_ROUTES.export, 'project=' + enc('远程插件') + '&format=json&id=' + enc('../evil'))).status, 400,
    'export id=../evil → 400')

  // ── H 备份轮转 ─────────────────────────────────────────────────────
  section('H 备份轮转：.backup/<id>.<ts>.json 只留最近 5 份')
  const bdir = backupDirOf('远程插件')
  const originalText = readText(p1File)
  let prevRev = (await post(routes, V2_ROUTES.get, { project: '远程插件', id: p1.id })).json.rev
  let lastPrevText = readText(p1File)
  for (let i = 0; i < 6; i++) {
    lastPrevText = readText(p1File)
    const r = await post(routes, V2_ROUTES.patch, {
      project: '远程插件', id: p1.id, ops: [{ path: 'root.gap', value: 10 + i }], baseRev: prevRev,
    })
    eq(r.status, 200, '第 ' + (i + 1) + ' 次 patch（备份轮转）→ 200')
    prevRev = r.json.rev
  }
  const baks = listDir(bdir).filter(function (f) { return f.indexOf(p1.id + '.') === 0 && /\.json$/.test(f) })
  eq(baks.length, 5, '写 6 次后 .backup 里只剩 5 份该页备份（第 6 次删最旧）')
  const bakTexts = baks.map(function (f) { return readText(path.join(bdir, f)) })
  ok(bakTexts.indexOf(originalText) < 0, '最旧那份（建页时的原始内容）已被轮转删掉')
  ok(bakTexts.indexOf(lastPrevText) >= 0, '最新一份备份 = 最后一次写盘前的内容')
  ok(bakTexts.every(function (t) { return !!json(t) && json(t).version === 2 && json(t).id === p1.id }),
    '每份备份都是合法页面 JSON 且 id 正确')
  ok(baks.every(function (f) { return /\.\d{8}T\d{9}(-\d+)?\.json$/.test(f) }), '备份文件名 = <id>.<YYYYMMDDTHHmmssSSS>.json')
  const projBaks = listDir(bdir).filter(function (f) { return f.indexOf('project.') === 0 })
  ok(projBaks.length > 0 && projBaks.length <= 5, 'project.json 覆盖前也有备份（≤5 份）')

  // ── I 原子写 / 无半截文件 ──────────────────────────────────────────
  section('I 原子写：不留 .tmp-* 半截文件')
  function allFiles(dir) {
    const out = []
    ;(function walk(d) {
      for (const name of listDir(d)) {
        const full = path.join(d, name)
        let st = null
        try { st = fs.statSync(full) } catch (_) {}
        if (st && st.isDirectory()) walk(full); else out.push(full)
      }
    })(dir)
    return out
  }
  const allAfter = allFiles(projectsRoot)
  ok(allAfter.every(function (f) { return f.indexOf('.tmp-') < 0 }), '所有写操作后 ui-projects 里没有 .tmp-* 残留')
  const snapshot = allAfter.map(function (f) { return { f: f, text: readText(f) } })
  const invalidOp = await post(routes, V2_ROUTES.patch, {
    project: '远程插件', id: p1.id, ops: [{ path: 'root.children[0].text', value: 123 }], baseRev: prevRev,
  })
  eq(invalidOp.status, 400, 'text 传数字 → 400（值类型校验）')
  eq(invalidOp.json && invalidOp.json.path, 'root.children[0].text', '值类型错误 path 精确到字段')
  const snapshotAfter = allFiles(projectsRoot).map(function (f) { return { f: f, text: readText(f) } })
  eq(JSON.stringify(snapshotAfter), JSON.stringify(snapshot), '校验失败后 ui-projects 里所有文件内容逐字节不变（没有半截落盘）')
  ok(!fs.existsSync(path.join(projectsRoot, '远程插件', 'pages', '.tmp-x.json')), '没有假装成功的 tmp 文件')

  // ── J 导出 ─────────────────────────────────────────────────────────
  section('J 导出：json bundle + 下载头；html 结构（客户端渲染）')
  const exp = await get(routes, V2_ROUTES.export, 'project=' + enc('远程插件') + '&format=json')
  eq(exp.status, 200, 'GET /v2/export?format=json → 200')
  ok(/application\/json/.test(exp.headers && exp.headers['Content-Type'] || ''), 'json 导出 Content-Type = application/json')
  ok(/attachment/.test(exp.headers && exp.headers['Content-Disposition'] || ''), 'json 导出带 Content-Disposition: attachment')
  ok(String(exp.headers && exp.headers['Content-Disposition'] || '').indexOf(encodeURIComponent('ui-远程插件.json')) >= 0,
    '下载文件名 = ui-<项目名>.json（RFC5987 编码）')
  const bundle = json(exp.body)
  ok(!!bundle, 'json 导出体是合法 JSON')
  eq(bundle && bundle.version, 2, 'bundle.version = 2')
  eq(bundle && bundle.project && bundle.project.name, '远程插件', 'bundle.project 是项目元数据')
  ok(Array.isArray(bundle && bundle.pages), 'bundle.pages 是数组')
  const orderNow = json(readText(projectFileOf('远程插件'))).order
  eq(JSON.stringify(bundle.pages.map(function (p) { return p.id })), JSON.stringify(orderNow), 'bundle.pages 按 project.order 排序')
  ok(bundle.pages.every(function (p) { return p.version === 2 && p.root && typeof p.root.type === 'string' }),
    '每页都是完整 v2 页面（含 root）')
  const expOne = await get(routes, V2_ROUTES.export, 'project=' + enc('远程插件') + '&format=json&id=' + enc(p1.id))
  eq(expOne.status, 200, '导出单页 → 200')
  eq(json(expOne.body).pages.length, 1, '导出单页时 pages 只有 1 页')
  eq(json(expOne.body).pages[0].id, p1.id, '导出单页 id 正确')
  eq((await get(routes, V2_ROUTES.export, 'project=' + enc('远程插件') + '&format=md')).status, 400, 'format=md → 400（不导出 md）')
  eq((await get(routes, V2_ROUTES.export, 'format=json')).status, 400, '缺 project → 400')
  eq((await get(routes, V2_ROUTES.export, 'project=' + enc('不存在'))).status, 404, '项目不存在 → 404')
  eq((await post(routes, V2_ROUTES.export, {})).status, 405, 'export 只收 GET')

  const expHtml = await get(routes, V2_ROUTES.export, 'project=' + enc('远程插件') + '&format=html')
  eq(expHtml.status, 200, 'GET /v2/export?format=html → 200')
  ok(/application\/json/.test(expHtml.headers && expHtml.headers['Content-Type'] || ''), 'html 导出先回 JSON（由客户端渲染）')
  const htmlBody = json(expHtml.body)
  eq(htmlBody && htmlBody.ok, true, 'html 导出 ok=true')
  eq(htmlBody && htmlBody.format, 'html', 'html 导出 format=html')
  ok(Array.isArray(htmlBody && htmlBody.pages), 'html 导出 pages 是数组')
  eq(JSON.stringify(htmlBody.pages.map(function (p) { return p.id })), JSON.stringify(orderNow), 'html 导出页顺序 = order')
  ok(htmlBody.pages.every(function (p) {
    return keysOf(p) === 'html,id,name,paper,size,spec' && p.html === null && p.spec && typeof p.spec === 'object'
  }), 'html 导出每页 = {id,name,size,paper,html:null,spec}（宿主不 require 浏览器渲染器，html 占位 null，客户端拿 spec 渲染）')

  // ── M 解耦守卫 ─────────────────────────────────────────────────────
  section('M 解耦守卫：宿主 UI 功能不碰文档侧')
  const hostFiles = fs.readdirSync(path.join(ROOT, HOST_DIR)).filter(function (f) { return f.endsWith('.js') })
  const hostCode = hostFiles.map(function (f) { return readText(path.join(ROOT, HOST_DIR, f)) }).join('\n')
  ;['canvases', 'activeId', 'doc-canvas', 'applyWrite', '__ccvDoc', 'renderMarkdown'].forEach(function (sym) {
    ok(hostCode.indexOf(sym) < 0, '宿主 UI 功能不得出现文档侧符号：' + sym)
  })
  const storeSrc = readText(path.join(ROOT, HOST_DIR, '40-store.js'))
  ok(storeSrc.indexOf('require(') < 0, '40-store.js 不 require 任何东西（bundle 内共享闭包）')
  ok(storeSrc.indexOf('uiProjectsDir') >= 0, '40-store.js 通过 00-bind 的 uiProjectsDir 取存储根')

  // ── N 真 HTTP 冒烟 ─────────────────────────────────────────────────
  section('N 真 HTTP 冒烟：临时 http server + 真 handler')
  const server = http.createServer(function (req, res) {
    let u = null
    try { u = new URL(req.url, 'http://127.0.0.1') } catch (_) {}
    const handler = u && routes[u.pathname]
    if (typeof handler !== 'function') { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"ok":false,"error":"not found"}'); return }
    Promise.resolve(handler(req, res)).catch(function (e) {
      try { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: String(e && e.message) })) } catch (_) {}
    })
  })
  await new Promise(function (resolve, reject) {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  try {
    async function httpJsonReq(method, p, body) {
      const r = await fetch(origin + p, {
        method: method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const text = await r.text()
      return { status: r.status, text: text, json: json(text), headers: Object.fromEntries(r.headers.entries()) }
    }
    const smokePing = await httpJsonReq('GET', V2 + '/ping')
    eq(smokePing.status, 200, '[真 HTTP] GET /v2/ping → 200')
    eq(smokePing.json && smokePing.json.version, 2, '[真 HTTP] ping.version = 2')

    const smokeProj = await httpJsonReq('POST', V2 + '/project', { name: 'HTTP冒烟' })
    eq(smokeProj.status, 200, '[真 HTTP] 建项目 → 200')
    const smokePage = await httpJsonReq('POST', V2 + '/page/create', { project: 'HTTP冒烟', name: '冒烟页' })
    eq(smokePage.status, 200, '[真 HTTP] 建页 → 200')
    const smokeId = smokePage.json && smokePage.json.page && smokePage.json.page.id
    ok(/^p-[0-9a-z]{8}$/.test(smokeId || ''), '[真 HTTP] 建页返回 id = ' + smokeId)

    const smokePatch = await httpJsonReq('POST', V2 + '/page/patch', {
      project: 'HTTP冒烟', id: smokeId, ops: [{ path: 'root.children[0].text', value: 'HTTP 冒烟改过' }],
      baseRev: smokePage.json && smokePage.json.rev,
    })
    eq(smokePatch.status, 200, '[真 HTTP] patch → 200')
    eq(smokePatch.json && smokePatch.json.page.root.children[0].text, 'HTTP 冒烟改过', '[真 HTTP] patch 返回值是新值')

    const smokeGet = await httpJsonReq('POST', V2 + '/page/get', { project: 'HTTP冒烟', id: smokeId })
    eq(smokeGet.status, 200, '[真 HTTP] get → 200')
    eq(smokeGet.json && smokeGet.json.page.root.children[0].text, 'HTTP 冒烟改过', '[真 HTTP] get 看到 patch 后的新值')

    const smokeExp = await httpJsonReq('GET', V2 + '/export?project=' + enc('HTTP冒烟') + '&format=json')
    eq(smokeExp.status, 200, '[真 HTTP] export json → 200')
    eq(smokeExp.json && smokeExp.json.pages && smokeExp.json.pages[0].root.children[0].text, 'HTTP 冒烟改过',
      '[真 HTTP] export json 里能看到 patch 后的新值')

    const smokeList = await httpJsonReq('GET', V2 + '/projects')
    eq(smokeList.status, 200, '[真 HTTP] GET /v2/projects → 200')
    ok((smokeList.json && smokeList.json.projects || []).some(function (p) { return p.name === 'HTTP冒烟' }),
      '[真 HTTP] 项目列表里有 HTTP冒烟')
    const smokeRow = (smokeList.json.projects || []).filter(function (p) { return p.name === 'HTTP冒烟' })[0]
    ok(smokeRow && !('title' in smokeRow) && !('count' in smokeRow) && !('hasUi' in smokeRow),
      '[真 HTTP] v2 项目行确实没有 v1 字段（title/count/hasUi）')

    const smokeBad = await httpJsonReq('POST', V2 + '/page/patch', {
      project: 'HTTP冒烟', id: smokeId, ops: [{ path: 'root.children[0].src', value: 'x' }],
    })
    eq(smokeBad.status, 400, '[真 HTTP] 非法字段 → 400')
    eq(smokeBad.json && smokeBad.json.path, 'root.children[0].src', '[真 HTTP] 400 带 path')

    const smokeV1 = await httpJsonReq('GET', '/api/canvas/ui/projects')
    eq(smokeV1.status, 200, '[真 HTTP] v1 /api/canvas/ui/projects 照旧 200（新老并存）')
    ok(smokeV1.json && Array.isArray(smokeV1.json.projects) && smokeV1.json.projects[0] && 'title' in smokeV1.json.projects[0],
      '[真 HTTP] v1 /projects 仍返回 v1 形状')
  } finally {
    await new Promise(function (resolve) { server.close(resolve) })
  }

  // 收尾
  try { fs.rmSync(base, { recursive: true, force: true }) } catch (_) {}
  console.log('\n  ────────────────────────')
  console.log('    v2 数据层：' + pass + ' 通过 / ' + fail + ' 失败')
  console.log('    通过 ' + pass + ' 项，失败 ' + fail + ' 项')
  process.exit(fail ? 1 : 0)
}

main().catch(function (e) {
  console.error('\n  ✗ 测试崩溃：', e && e.stack || e)
  process.exit(1)
})
