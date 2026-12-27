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
//   K2 v3：UI_STORE_ENUMS / UI_STORE_ICONS / 画板尺寸边界 与 lib/ui/ui-canvas.js 同源
//   O  v3：frame 画板 + 新字段（写盘/读回/节点计数/非法值 400/老 spec 不受影响）
//   P  v4：x/y/w/h + overflow + 数字阴影 / 语义色 / fit（写盘/读回/非法值 400）
//   Q  v5：group/value/when + on 两种形态（写盘/读回/patch/非法值 400/老 spec 不受影响）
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
  const need = ['00-bind.js', '10-save.js', '15-project-name.js', '40-store.js']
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
  initUiStoreHttp: typeof initUiStoreHttp === 'function' ? initUiStoreHttp : null,
  uiSaveRev: typeof uiSaveRev === 'function' ? uiSaveRev : null,
  fields: typeof UI_STORE_FIELDS_BY_TYPE === 'object' ? UI_STORE_FIELDS_BY_TYPE : null,
  universal: typeof UI_STORE_UNIVERSAL === 'object' ? UI_STORE_UNIVERSAL : null,
  validatePage: typeof uiStoreValidatePage === 'function' ? uiStoreValidatePage : null,
  parsePath: typeof uiStoreParsePath === 'function' ? uiStoreParsePath : null,
  pageFile: typeof uiStorePageFile === 'function' ? uiStorePageFile : null,
  // ── v3（docs/UI-V2-FIELDS-V3.md）：白名单/枚举/图标/画板边界的真源 ──
  types: typeof UI_STORE_TYPES === 'object' ? UI_STORE_TYPES : null,
  fieldKind: typeof UI_STORE_FIELD_KIND === 'object' ? UI_STORE_FIELD_KIND : null,
  enums: typeof UI_STORE_ENUMS === 'object' ? UI_STORE_ENUMS : null,
  icons: typeof UI_STORE_ICONS === 'object' ? UI_STORE_ICONS : null,
  frameMin: typeof UI_STORE_FRAME_SIZE_MIN === 'number' ? UI_STORE_FRAME_SIZE_MIN : null,
  frameMax: typeof UI_STORE_FRAME_SIZE_MAX === 'number' ? UI_STORE_FRAME_SIZE_MAX : null,
  validateField: typeof uiStoreValidateField === 'function' ? uiStoreValidateField : null,
  validateNode: typeof uiStoreValidateNode === 'function' ? uiStoreValidateNode : null
}
`
  const safeSrc = src.replace(/import\.meta\.url/g, JSON.stringify('file:///stub/dist/host.js'))
  const api = new Function('ctx', 'k', 'nodefs', 'path', 'console', 'process', safeSrc)(ctx, k, fs, path, console, process)
  if (!api || !api.initUiStoreHttp) throw new Error('40-store.js 没有导出 initUiStoreHttp')
  // 2026-11-26：v1 路由已删除，只剩 v2 存储这一棵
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
    watch: V2 + '/watch',
  }
  Object.keys(V2_ROUTES).forEach(function (key) {
    ok(typeof routes[V2_ROUTES[key]] === 'function', '注册了 ' + V2_ROUTES[key])
  })
  const ping = await get(routes, V2_ROUTES.ping)
  eq(ping.status, 200, 'GET /v2/ping → 200')
  eq(JSON.stringify(ping.json), JSON.stringify({ ok: true, version: 2 }), 'GET /v2/ping → {ok:true,version:2}')
  const pingPost = await post(routes, V2_ROUTES.ping, {})
  eq(pingPost.status, 405, 'POST /v2/ping → 405')

  // ── K 字段白名单与渲染器同源 ────────────────────────────────────────
  section('K 字段白名单：与 lib/ui/ui-canvas.js 的 FIELDS_BY_TYPE 同源')
  ok(!!api.fields && typeof api.fields === 'object', '40-store.js 暴露字段白名单（供测试比对）')
  eq(JSON.stringify(api.fields), JSON.stringify(UI.FIELDS_BY_TYPE), '字段白名单与 lib/ui/ui-canvas.js 逐控件深比较一致')
  eq(keysOf(api.universal), 'active,backdropBlur,bgGradient,h,hidden,hover,id,name,on,opacity,pin,w,x,y',
    '通用字段 = id / hidden / pin / on + v4 的 x / y / w / h + v6 的 name / opacity / backdropBlur / hover / active / bgGradient')
  eq(JSON.stringify(Object.keys(api.fields).sort()),
    JSON.stringify(['avatar', 'badge', 'button', 'card', 'col', 'divider', 'frame', 'icon', 'image', 'input', 'list', 'row', 'switch', 'text']),
    '控件类型集合与渲染器一致（14 种，v3 新增 frame）')
  eq(JSON.stringify(Object.keys(api.types).sort()), JSON.stringify(Object.keys(api.fields).sort()),
    'UI_STORE_TYPES 与 UI_STORE_FIELDS_BY_TYPE 的控件集合完全相同（13 老 + frame）')

  // ── K2 v3：枚举 / 图标集 / 画板边界与渲染器同源 ─────────────────────
  section('K2 v3：枚举 / 图标集 / 画板尺寸边界与渲染器同源')
  // 老代码没有这些常量 → 下面每条都会红；这里用空对象兜底，让它**报红**而不是崩
  const storeEnums = api.enums || {}
  const storeIcons = api.icons || []
  const storeKind = api.fieldKind || {}
  const uiEnums = UI.ENUMS || {}
  const uiIcons = UI.ICONS || []
  ok(!!api.enums && typeof api.enums === 'object', '40-store.js 暴露 UI_STORE_ENUMS（契约 §5 要求的枚举真源）')
  ok(!!UI.ENUMS, '渲染器暴露 ENUMS（枚举只有一处真源）')
  eq(JSON.stringify(storeEnums), JSON.stringify(uiEnums), 'UI_STORE_ENUMS 与渲染器 ENUMS 深比较一致')
  eq(JSON.stringify(storeEnums), JSON.stringify({ shadow: ['none', 'sm', 'md', 'lg', 'soft', 'medium', 'strong'], writingMode: ['vertical', 'vertical-rl'], overflow: ['hidden', 'visible', 'auto'], fit: ['cover', 'contain', 'fill'] }),
    'UI_STORE_ENUMS = shadow(none/sm/md/lg + v6 soft/medium/strong) + writingMode(vertical/vertical-rl) + overflow(hidden/visible/auto) + fit(cover/contain/fill)')
  eq(JSON.stringify(storeIcons), JSON.stringify(uiIcons), 'UI_STORE_ICONS 与渲染器 ICONS 逐字一致（59 个，同名同序）')
  eq(storeIcons.length, 59, '图标集 59 个（20 老 + 39 新，契约 §4 名单）')
  eq(api.frameMin, UI.FRAME_SIZE_MIN, '画板尺寸下限与渲染器一致')
  eq(api.frameMax, UI.FRAME_SIZE_MAX, '画板尺寸上限与渲染器一致')
  eq(api.frameMin, 8, '画板尺寸下限 = 8')
  eq(api.frameMax, 4000, '画板尺寸上限 = 4000')
  {
    // 每个白名单字段都必须在 FIELD_KIND 里有类型规则（漏一行 → 校验器会报"白名单与类型表不同步"）
    const missing = []
    const allKeys = {}
    Object.keys(api.universal || {}).forEach(function (k) { allKeys[k] = 1 })
    Object.keys(api.fields || {}).forEach(function (t) {
      Object.keys(api.fields[t]).forEach(function (k) { allKeys[k] = 1 })
    })
    Object.keys(allKeys).forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(storeKind, k)) missing.push(k)
    })
    eq(JSON.stringify(missing), JSON.stringify([]), '白名单里的每个字段都有 FIELD_KIND 类型规则（缺：' + missing.join(',') + '）')
  }
  {
    // v3 新字段的类型规则逐个点名（防止"加了白名单忘了加 kind"）
    const expect = {
      shadow: 'shadow', borderWidth: 'length', borderColor: 'string', fg: 'string',
      letterSpacing: 'number', lineHeight: 'positive', writingMode: 'writingMode', rotate: 'number',
      thickness: 'length', w: 'frameSize', h: 'frameSize', overflow: 'overflow',
      // v4（docs/UI-V2-FIELDS-V4.md）
      x: 'number', y: 'number', fit: 'fit',
      // v6（docs/UI-V2-FIELDS-V6.md）
      name: 'name', opacity: 'opacity', backdropBlur: 'backdrop',
      hover: 'hover', active: 'active', bgGradient: 'gradient',
      fontSize: 'positive', fontWeight: 'number',
      // v7（docs/UI-V2-FIELDS-V7.md §2）：borderRadius 是 radius 的全局别名
      borderRadius: 'number'
    }
    Object.keys(expect).forEach(function (k) {
      eq(storeKind[k], expect[k], 'FIELD_KIND.' + k + ' = ' + expect[k])
    })
  }

  // ── L 内核 / 装配 ──────────────────────────────────────────────────
  section('L 内核 / 装配')
  const kernel = loadKernel(base)
  eq(typeof kernel.paths.uiProjectsDir, 'function', 'kernel.paths.uiProjectsDir 存在')
  eq(kernel.paths.uiProjectsDir(), base.replace(/[\\/]+$/, '') + '/ui-projects', 'kernel.paths.uiProjectsDir() = <root>/ui-projects')
  const bindSrc = readText(path.join(ROOT, HOST_DIR, '00-bind.js'))
  ok(bindSrc.indexOf('k.paths.uiProjectsDir') >= 0, '00-bind.js 取出了 uiProjectsDir')
  ok(bindSrc.indexOf('k.paths.docsDir') < 0, '00-bind.js 不再绑 docsDir（2026-11-30 审查：没人用的缝已删）')
  ok(bindSrc.indexOf('k.paths.uiProjectsDir') >= 0 && bindSrc.indexOf('k.http') >= 0, '00-bind.js 只有「uiProjectsDir + HTTP」两条缝')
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

  } finally {
    await new Promise(function (resolve) { server.close(resolve) })
  }

  // ── O v3：frame 画板 + 新字段（契约 docs/UI-V2-FIELDS-V3.md）────────────
  section('O v3：frame 画板与新字段（写盘 / 读回 / 非法值 / 老 spec 不受影响）')
  const v3Proj = 'v3画板'
  eq((await post(routes, V2_ROUTES.project, { name: v3Proj })).status, 200, 'O1 建 v3 测试项目 → 200')
  const v3Created = await post(routes, V2_ROUTES.create, { project: v3Proj, name: '三块画板' })
  eq(v3Created.status, 200, 'O2 建页 → 200')
  const v3Id = v3Created.json.page.id
  const v3File = pageFileOf(v3Proj, v3Id)
  // 老代码上写接口会 400 → 用空壳兜底，让每条断言**报红**而不是崩
  const pageOf = function (r) {
    return (r && r.json && r.json.ok && r.json.page) || { root: { children: [] } }
  }
  const firstChild = function (r) { return (pageOf(r).root.children || [])[0] || {} }
  const frac = 'linear-gradient(180deg,#ddf2f7,#cbe6ef)'
  const btnGrad = 'linear-gradient(180deg,#0f2a3a,#123456)'
  const V3_SPEC = {
    name: '三块画板', size: [1280, 900], platform: 'web',
    root: { type: 'row', gap: 16, children: [
      { type: 'frame', id: 'lan', name: '局域网', w: 380, h: 640, radius: 26, bg: frac,
        shadow: 'lg', pad: 20, gap: 12, overflow: 'hidden', borderWidth: 1, borderColor: '#cbe6ef',
        children: [
          { type: 'text', id: 'ttl', text: '局域网', role: 'title', letterSpacing: 0.5, lineHeight: 1.4 },
          { type: 'text', id: 'vt', text: '直连', writingMode: 'vertical', rotate: -90 },
          { type: 'badge', id: 'bd', text: '●', bg: '#0f2a3a', color: '#7cf', radius: 4 },
          { type: 'divider', id: 'dv', color: '#cbe6ef', thickness: 2 },
          { type: 'image', id: 'im', ratio: 1.6, radius: 14 },
          { type: 'button', id: 'bt', text: '连接', bg: btnGrad, fg: '#e8f4ff', radius: 14, shadow: 'md', borderWidth: 0 },
          { type: 'icon', id: 'ic', name: 'qrcode', size: 20, color: '#0f2a3a' }
        ] },
      { type: 'frame', id: 'relay', name: '中继', w: 380, h: 640, overflow: 'visible', shadow: 'sm',
        children: [
          { type: 'frame', id: 'inner', name: '内层', w: 200, h: 200, shadow: 'none',
            children: [{ type: 'text', id: 'deep', text: 'D' }] }
        ] }
    ] }
  }
  const v3Replaced = await post(routes, V2_ROUTES.replace, { project: v3Proj, id: v3Id, spec: V3_SPEC })
  ok(v3Replaced.status === 200 && v3Replaced.json && v3Replaced.json.ok === true,
    'O3 带 frame + 全部 v3 字段的整页 replace → 200（HTTP ' + v3Replaced.status + '）')
  {
    // 老代码上 replace 会 400 → 这里用空壳兜底，让每条断言**报红**而不是崩
    const p = (v3Replaced.json && v3Replaced.json.ok && v3Replaced.json.page) || { root: { children: [] } }
    const lan = (p.root.children && p.root.children[0]) || { children: [] }
    eq(lan.type, 'frame', 'O4 frame 节点类型落盘')
    eq(lan.name, '局域网', 'O5 frame.name 落盘（画板名是自由文字，不是图标枚举）')
    eq(lan.w, 380, 'O6 frame.w 落盘（number）')
    eq(lan.h, 640, 'O7 frame.h 落盘（number）')
    eq(lan.radius, 26, 'O8 frame.radius 落盘')
    eq(lan.bg, frac, 'O9 frame.bg 渐变原样落盘')
    eq(lan.shadow, 'lg', 'O10 frame.shadow = lg')
    eq(lan.pad, 20, 'O11 frame.pad 落盘')
    eq(lan.gap, 12, 'O12 frame.gap 落盘')
    eq(lan.overflow, 'hidden', 'O13 frame.overflow = hidden')
    eq(lan.borderWidth, 1, 'O14 frame.borderWidth 落盘')
    eq(lan.borderColor, '#cbe6ef', 'O15 frame.borderColor 落盘')
    const kid = function (i) { return (lan.children && lan.children[i]) || {} }
    eq(kid(0).letterSpacing, 0.5, 'O16 text.letterSpacing 落盘')
    eq(kid(0).lineHeight, 1.4, 'O17 text.lineHeight 落盘')
    eq(kid(1).writingMode, 'vertical', 'O18 text.writingMode = vertical')
    eq(kid(1).rotate, -90, 'O19 text.rotate = -90 落盘（负数）')
    eq(kid(2).bg, '#0f2a3a', 'O20 badge.bg 落盘')
    eq(kid(2).color, '#7cf', 'O21 badge.color 落盘')
    eq(kid(2).radius, 4, 'O22 badge.radius 落盘')
    eq(kid(3).color, '#cbe6ef', 'O23 divider.color 落盘')
    eq(kid(3).thickness, 2, 'O24 divider.thickness 落盘')
    eq(kid(4).radius, 14, 'O25 image.radius 落盘')
    eq(kid(5).bg, btnGrad, 'O26 button.bg 渐变落盘')
    eq(kid(5).fg, '#e8f4ff', 'O27 button.fg 落盘')
    eq(kid(5).radius, 14, 'O28 button.radius 落盘')
    eq(kid(5).shadow, 'md', 'O29 button.shadow 落盘')
    eq(kid(5).borderWidth, 0, 'O30 button.borderWidth=0 落盘（0 是合法值）')
    eq(kid(6).name, 'qrcode', 'O31 新图标名 qrcode 被接受')
    const relay = (p.root.children && p.root.children[1]) || { children: [] }
    eq(relay.overflow, 'visible', 'O32 frame.overflow=visible 落盘')
    const inner = (relay.children && relay.children[0]) || { children: [] }
    eq(inner.type, 'frame', 'O33 frame 可以嵌套 frame')
    eq(inner.w, 200, 'O34 内层 frame 用自己的 w/h')
    eq((inner.children && inner.children[0] && inner.children[0].text), 'D', 'O35 嵌套 frame 的子节点落盘')
    // 磁盘文件与响应一致（真的是写进去的，不是只在响应里）
    const diskRaw = json(readText(v3File)) || { root: { children: [{ children: [] }, {}] } }
    const diskFrame = (diskRaw.root.children && diskRaw.root.children[0]) || { children: [] }
    eq(diskFrame.name, '局域网', 'O36 磁盘上的 frame.name 与响应一致')
    eq((diskFrame.children && diskFrame.children[6] && diskFrame.children[6].name), 'qrcode', 'O37 磁盘上的新图标名一致')
    // 节点计数：frame 算 1 个（与 card 一致）
    const counted = api.validatePage(JSON.parse(JSON.stringify(p)))
    eq(counted && counted.nodes, 12,
      'O38 节点计数：root + 2 frame + 7 子节点 + 内层 frame + 1 深层文字 = 12（frame 算 1 个）')
  }
  {
    // 数字字符串归一 + 边界值（8 / 4000）
    const numeric = JSON.parse(JSON.stringify(V3_SPEC))
    numeric.root.children[0].w = '380'
    const r1 = await post(routes, V2_ROUTES.replace, { project: v3Proj, id: v3Id, spec: numeric })
    eq(r1.status, 200, 'O39 frame.w 用数字字符串 "380" → 200（归一成 number）')
    eq(typeof (firstChild(r1).w), 'number', 'O40 归一后是 number 类型')
    const edge = JSON.parse(JSON.stringify(V3_SPEC))
    edge.root.children[0].w = 8
    edge.root.children[0].h = 4000
    const r2 = await post(routes, V2_ROUTES.replace, { project: v3Proj, id: v3Id, spec: edge })
    eq(r2.status, 200, 'O41 frame 尺寸边界 8×4000 → 200（契约 §3 的闭区间）')
  }
  {
    // 非法值：一律 400 + path 精确 + 文件不动
    const before = readText(v3File)
    function bad(mutate, pathExpect, msg) {
      return (async function () {
        const spec = JSON.parse(JSON.stringify(V3_SPEC))
        mutate(spec)
        const r = await post(routes, V2_ROUTES.replace, { project: v3Proj, id: v3Id, spec: spec })
        eq(r.status, 400, msg + ' → 400')
        ok(!!(r.json && r.json.path) && String(r.json.path).indexOf(pathExpect) >= 0,
          msg + ' → path 指向 ' + pathExpect + '（实际 ' + (r.json && r.json.path) + '）')
        eq(readText(v3File), before, msg + ' → 页面文件一个字节都没动')
        return r
      })()
    }
    const frameAt = function (s) { return s.root.children[0] }
    const rNoW = await bad(function (s) { delete frameAt(s).w }, 'root.children[0].w', 'O42 frame 缺 w')
    ok(/w/.test(rNoW.json && rNoW.json.error || '') && /8|4000/.test(rNoW.json && rNoW.json.error || ''),
      'O43 frame 缺 w 的 error 说清要 8–4000')
    await bad(function (s) { delete frameAt(s).h }, 'root.children[0].h', 'O44 frame 缺 h')
    await bad(function (s) { frameAt(s).w = 4 }, 'root.children[0].w', 'O45 frame.w=4（小于 8）')
    await bad(function (s) { frameAt(s).h = 4001 }, 'root.children[0].h', 'O46 frame.h=4001（大于 4000）')
    await bad(function (s) { frameAt(s).w = 380.5 }, 'root.children[0].w', 'O47 frame.w=380.5（不是整数）')
    await bad(function (s) { frameAt(s).w = 'abc' }, 'root.children[0].w', 'O48 frame.w="abc"（不是数字）')
    await bad(function (s) { frameAt(s).shadow = 'xxl' }, 'root.children[0].shadow', 'O49 frame.shadow=xxl（枚举外）')
    await bad(function (s) { frameAt(s).children[1].writingMode = 'horizontal' }, 'writingMode', 'O50 writingMode=horizontal（枚举外）')
    await bad(function (s) { frameAt(s).overflow = 'scroll' }, 'root.children[0].overflow', 'O51 overflow=scroll（枚举外）')
    await bad(function (s) { frameAt(s).borderWidth = -1 }, 'root.children[0].borderWidth', 'O52 borderWidth=-1（负数）')
    await bad(function (s) { frameAt(s).children[3].thickness = -2 }, 'thickness', 'O53 divider.thickness=-2（负数）')
    await bad(function (s) { frameAt(s).children[0].lineHeight = 0 }, 'lineHeight', 'O54 text.lineHeight=0（必须 > 0）')
    await bad(function (s) { frameAt(s).align = 'center' }, 'root.children[0].align', 'O55 frame 写 align（不在它的白名单）')
    await bad(function (s) { frameAt(s).children[6].name = 'nope' }, 'name', 'O56 icon.name=nope（图标枚举外）')
    await bad(function (s) { frameAt(s).name = 'x'.repeat(81) }, 'name', 'O57 frame.name 超过 80 字')
    const rShadow = await bad(function (s) { frameAt(s).children[0].shadow = 'md' }, 'shadow', 'O58 text 写 shadow（控件没有这个字段）')
    ok(/shadow/.test(rShadow.json && rShadow.json.error || ''), 'O59 非法字段的 error 点名 shadow')
    // 枚举报错要把合法取值列出来（不是只回一句"不合法"）
    const rEnum = await bad(function (s) { frameAt(s).overflow = 'scroll' }, 'overflow', 'O60 overflow=scroll（复核）')
    ok(/hidden/.test(rEnum.json && rEnum.json.error || '') && /visible/.test(rEnum.json && rEnum.json.error || ''),
      'O61 枚举错误的 error 列出合法取值（hidden / visible / auto）')
  }
  {
    // patch 通道也走同一套校验
    const got = await post(routes, V2_ROUTES.get, { project: v3Proj, id: v3Id })
    const rev = got.json.rev
    const patchOk = await post(routes, V2_ROUTES.patch, {
      project: v3Proj, id: v3Id, baseRev: rev,
      ops: [{ path: 'root.children[0].shadow', value: 'md' }, { path: 'root.children[0].borderWidth', value: '3' }],
    })
    eq(patchOk.status, 200, 'O62 patch 改 frame.shadow / borderWidth → 200')
    eq(firstChild(patchOk).shadow, 'md', 'O63 patch 后 shadow = md')
    eq(firstChild(patchOk).borderWidth, 3, 'O64 patch 的 "3" 归一成 number 3')
    const patchW = await post(routes, V2_ROUTES.patch, {
      project: v3Proj, id: v3Id, ops: [{ path: 'root.children[0].w', value: 300 }],
    })
    eq(patchW.status, 200, 'O65 patch 改 frame.w=300 → 200')
    eq(firstChild(patchW).w, 300, 'O66 patch 后 frame.w = 300')
    const textBeforeBad = readText(v3File)
    const patchBad = await post(routes, V2_ROUTES.patch, {
      project: v3Proj, id: v3Id, ops: [{ path: 'root.children[0].overflow', value: 'scroll' }],
    })
    eq(patchBad.status, 400, 'O67 patch 写非法 overflow → 400')
    eq(patchBad.json && patchBad.json.path, 'root.children[0].overflow', 'O68 patch 非法枚举的 path 精确')
    eq(readText(v3File), textBeforeBad, 'O69 patch 非法枚举不落盘')
    const patchTiny = await post(routes, V2_ROUTES.patch, {
      project: v3Proj, id: v3Id, ops: [{ path: 'root.children[0].w', value: 4 }],
    })
    eq(patchTiny.status, 400, 'O70 patch 把 frame.w 改成 4 → 400')
    const patchTinyH = await post(routes, V2_ROUTES.patch, {
      project: v3Proj, id: v3Id, ops: [{ path: 'root.children[0].h', value: 4001 }],
    })
    eq(patchTinyH.status, 400, 'O71 patch 把 frame.h 改成 4001 → 400')
    // 直接替换整棵 root（patch 'root'）时也要递归校验 frame
    const patchRoot = await post(routes, V2_ROUTES.patch, {
      project: v3Proj, id: v3Id,
      ops: [{ path: 'root', value: { type: 'col', children: [{ type: 'frame', id: 'bad', name: '坏的', w: 100 }] } }],
    })
    eq(patchRoot.status, 400, 'O72 patch 整体替换 root 时 frame 缺 h → 400（递归校验）')
    eq(readText(v3File), textBeforeBad, 'O73 整体替换失败也不落盘')
  }
  {
    // 老 spec 不受影响：v3 之前的页面照旧能写、能读、字段不被塞默认值
    const legacyPage = {
      version: 2, id: 'p-legacy3', name: '老页面', size: [400, 900], platform: 'web', paper: 'light', notes: [],
      root: { type: 'col', pad: 16, gap: 10, children: [
        { type: 'text', id: 't1', text: '老标题', role: 'h1' },
        { type: 'button', id: 'b1', text: '老按钮', variant: 'primary' },
        { type: 'divider', id: 'd1' },
        { type: 'icon', id: 'i1', name: 'star', size: 16 },
        { type: 'card', id: 'c1', pad: 8, children: [{ type: 'text', id: 't2', text: '内' }] }
      ] },
      createdAt: '2026-11-01T10:00:00.000+08:00', updatedAt: '2026-11-01T10:00:00.000+08:00',
    }
    fs.writeFileSync(pageFileOf(v3Proj, 'p-legacy3'), JSON.stringify(legacyPage, null, 2), 'utf8')
    const pjNow = json(readText(projectFileOf(v3Proj)))
    pjNow.order = (pjNow.order || []).concat(['p-legacy3'])
    fs.writeFileSync(projectFileOf(v3Proj), JSON.stringify(pjNow, null, 2), 'utf8')
    const legacyGet = await post(routes, V2_ROUTES.get, { project: v3Proj, id: 'p-legacy3' })
    eq(legacyGet.status, 200, 'O74 老页面 GET → 200（v3 没有把老页面判死）')
    eq(legacyGet.json.page.root.children[0].text, '老标题', 'O75 老页面内容原样读回')
    const t1Keys = Object.keys(legacyGet.json.page.root.children[0]).sort().join(',')
    eq(t1Keys, 'id,role,text,type', 'O76 老页面节点没有被塞 v3 默认字段（' + t1Keys + '）')
    const cardKeys = Object.keys(legacyGet.json.page.root.children[4]).sort().join(',')
    eq(cardKeys, 'children,id,pad,type', 'O77 老 card 也没有被塞 shadow/borderWidth（' + cardKeys + '）')
    const legacyReplace = await post(routes, V2_ROUTES.replace, {
      project: v3Proj, id: 'p-legacy3', spec: { ...legacyPage, root: legacyPage.root },
    })
    eq(legacyReplace.status, 200, 'O78 老 spec 原样 replace → 200（严格校验不因 v3 变严）')
    const legacyPatch = await post(routes, V2_ROUTES.patch, {
      project: v3Proj, id: 'p-legacy3', ops: [{ path: 'root.children[0].text', value: '改了' }],
    })
    eq(legacyPatch.status, 200, 'O79 老页面的老字段 patch → 200')
    eq(legacyPatch.json.page.root.children[0].text, '改了', 'O80 老页面 patch 生效')
    // 老页面里写 v3 字段：col 的 shadow 是白名单内的 → 放行；divider 的 color 也放行
    const legacyNewField = await post(routes, V2_ROUTES.patch, {
      project: v3Proj, id: 'p-legacy3',
      ops: [{ path: 'root.shadow', value: 'md' }, { path: 'root.children[2].color', value: '#ccc' }],
    })
    eq(legacyNewField.status, 200, 'O81 老页面追加 v3 字段（col.shadow / divider.color）→ 200')
    eq(pageOf(legacyNewField).root.shadow, 'md', 'O82 追加的 shadow 落盘')
    // 再清掉：不留残留键
    const legacyClear = await post(routes, V2_ROUTES.patch, {
      project: v3Proj, id: 'p-legacy3',
      ops: [{ path: 'root.shadow', value: null }, { path: 'root.children[2].color', value: null }],
    })
    eq(legacyClear.status, 200, 'O83 patch 传 null 能清掉 v3 字段 → 200')
    eq(pageOf(legacyClear).root.shadow, undefined, 'O84 清掉后 shadow 键不存在（无残留）')
    eq((pageOf(legacyClear).root.children || [])[2] && pageOf(legacyClear).root.children[2].color, undefined,
      'O85 清掉后 divider.color 键不存在')
    // 老页面（一个 v3 字段都不写）再走一次严格校验：节点数照旧
    eq(api.validatePage(JSON.parse(JSON.stringify(legacyGet.json.page))).nodes, 7,
      'O86 老页面节点数 = 7（root + 5 子 + 1 深层）')
  }

  // ── P v4：绝对定位 / overflow / 数字阴影 / 语义色 / fit（契约 docs/UI-V2-FIELDS-V4.md）──
  section('P v4：x/y/w/h + overflow visible + 数字阴影 / 语义色 / fit（写盘 / 读回 / 非法值）')
  const v4Proj = 'v4书签'
  eq((await post(routes, V2_ROUTES.project, { name: v4Proj })).status, 200, 'P1 建 v4 测试项目 → 200')
  const v4Created = await post(routes, V2_ROUTES.create, { project: v4Proj, name: '书签伸出' })
  eq(v4Created.status, 200, 'P2 建页 → 200')
  const v4Id = v4Created.json.page.id
  const v4File = pageFileOf(v4Proj, v4Id)
  // 老代码上写接口会 400 → 用空壳兜底，让每条断言**报红**而不是崩
  const p4at = function (r, i) {
    const root = (pageOf(r) && pageOf(r).root) || {}
    return (root.children || [])[i] || {}
  }
  // 契约 §5 的验收 spec（一字不改；外面套 file 级字段）
  const V4_SPEC = {
    name: '书签伸出', size: [560, 720], platform: 'web',
    root: {
      type: 'frame', id: 'board', name: '书签板', w: 440, h: 620, radius: 18, bg: '#bde3f5',
      overflow: 'visible', shadow: 1,
      children: [
        {
          type: 'card', id: 'c1', x: 16, y: 16, w: 380, radius: 14, shadow: 1,
          children: [{ type: 'text', id: 'ip', text: '192.168.31.111:5566', role: 'h2', color: 'ink' }]
        },
        { type: 'button', id: 'b1', x: 432, y: 86, w: 20, h: 52, radius: 8, bg: '#f6df8b', fg: 'brand', text: '直连' },
        { type: 'text', id: 'neg', x: -10, y: -4, text: '伸出左上' },
        { type: 'image', id: 'im', x: 20, y: 300, w: 120, fit: 'contain' },
        { type: 'list', id: 'ls', items: 2, gap: 4, overflow: 'hidden', template: { type: 'text', text: '项' } },
        { type: 'col', id: 'col1', x: 20, y: 400, w: 100, overflow: 'hidden',
          children: [{ type: 'text', id: 'in1', text: '内' }] }
      ]
    }
  }
  const v4Replaced = await post(routes, V2_ROUTES.replace, { project: v4Proj, id: v4Id, spec: V4_SPEC })
  ok(v4Replaced.status === 200 && v4Replaced.json && v4Replaced.json.ok === true,
    'P3 验收 spec（frame + x/y/w/h + overflow visible + 数字阴影 + fit）replace → 200（HTTP ' + v4Replaced.status + '）')
  {
    const p = pageOf(v4Replaced)
    const board = p.root || { children: [] }
    const kid = function (i) { return (board.children && board.children[i]) || {} }
    eq(board.type, 'frame', 'P4 根是 frame 画板')
    eq(board.w, 440, 'P5 frame.w=440 落盘（number）')
    eq(board.h, 620, 'P6 frame.h=620 落盘（number）')
    eq(board.overflow, 'visible', 'P7 frame.overflow=visible 落盘（书签能伸出纸外）')
    eq(board.shadow, 1, 'P8 frame.shadow=1 数字别名原样落盘（number）')
    eq(kid(0).type, 'card', 'P9 frame 的第一个孩子是 card')
    eq(kid(0).x, 16, 'P10 card.x=16 落盘（number）')
    eq(kid(0).y, 16, 'P11 card.y=16 落盘（number）')
    eq(kid(0).w, 380, 'P12 card.w=380 落盘')
    eq(kid(0).shadow, 1, 'P13 card.shadow=1 落盘')
    eq((((kid(0).children || [])[0]) || {}).color, 'ink', 'P14 text.color=ink 语义色原样落盘')
    eq(kid(1).type, 'button', 'P15 frame 的第二个孩子是 button（伸出纸外的书签）')
    eq(kid(1).x, 432, 'P16 button.x=432 落盘（右半伸到 440 之外）')
    eq(kid(1).w, 20, 'P17 button.w=20 落盘')
    eq(kid(1).h, 52, 'P18 button.h=52 落盘')
    eq(kid(1).fg, 'brand', 'P19 button.fg=brand 语义色原样落盘')
    eq(kid(2).x, -10, 'P20 text.x=-10 落盘（x 允许负数）')
    eq(kid(2).y, -4, 'P21 text.y=-4 落盘（y 允许负数）')
    eq(kid(3).w, 120, 'P22 image.w=120 落盘（非 frame 的固定宽）')
    eq(kid(3).fit, 'contain', 'P23 image.fit=contain 落盘')
    eq(kid(4).overflow, 'hidden', 'P24 list.overflow=hidden 落盘（list 也认 overflow）')
    eq(kid(5).w, 100, 'P25 col.w=100 落盘（容器固定宽）')
    eq(kid(5).overflow, 'hidden', 'P26 col.overflow=hidden 落盘（col 也认 overflow）')
    // 磁盘文件与响应一致（真的写进去了）
    const diskRaw = json(readText(v4File)) || { root: { children: [] } }
    const diskCard = (diskRaw.root.children && diskRaw.root.children[0]) || {}
    eq(diskCard.x, 16, 'P27 磁盘上的 card.x 与响应一致')
    eq(diskCard.shadow, 1, 'P28 磁盘上的数字阴影与响应一致')
    const diskBtn = (diskRaw.root.children && diskRaw.root.children[1]) || {}
    eq(diskBtn.w, 20, 'P29 磁盘上伸出纸外的 button.w = 20')
    // 节点计数：x/y/w/h 不是节点，不改变计数口径
    const counted = api.validatePage(JSON.parse(JSON.stringify(p)))
    eq(counted && counted.nodes, 10,
      'P30 节点计数 = 10（frame + card + text + button + text + image + list + 模板 text + col + text）')
  }
  {
    // 数字字符串归一 + patch 通道
    const numeric = JSON.parse(JSON.stringify(V4_SPEC))
    numeric.root.children[0].x = '20'
    numeric.root.children[0].y = '-6'
    numeric.root.children[0].w = '200'
    const r1 = await post(routes, V2_ROUTES.replace, { project: v4Proj, id: v4Id, spec: numeric })
    eq(r1.status, 200, 'P31 x/y/w 用数字字符串 → 200（归一成 number）')
    eq(typeof firstChild(r1).x, 'number', 'P32 归一后 x 是 number')
    eq(firstChild(r1).x, 20, 'P33 "20" → 20')
    eq(firstChild(r1).y, -6, 'P34 "-6" → -6（负数也归一）')
    eq(firstChild(r1).w, 200, 'P35 "200" → 200（w 走 8–4000 整数通道）')
    const patchXY = await post(routes, V2_ROUTES.patch, {
      project: v4Proj, id: v4Id,
      ops: [{ path: 'root.children[1].x', value: 450 }, { path: 'root.children[1].y', value: 90 }],
    })
    eq(patchXY.status, 200, 'P36 patch 改 button.x / y → 200')
    const patchBtn = p4at(patchXY, 1)
    eq(patchBtn.x, 450, 'P37 patch 后 button.x=450（伸出更多）')
    eq(patchBtn.y, 90, 'P38 patch 后 button.y=90')
    const patchShadow = await post(routes, V2_ROUTES.patch, {
      project: v4Proj, id: v4Id, ops: [{ path: 'root.children[0].shadow', value: 0 }],
    })
    eq(patchShadow.status, 200, 'P39 patch 把 shadow 改成数字 0（none 别名）→ 200')
    eq(firstChild(patchShadow).shadow, 0, 'P40 shadow=0 落盘（0 是合法别名）')
  }
  {
    // 非法值：一律 400 + path 精确 + 文件不动（与 O 段同款）
    const before = readText(v4File)
    function bad4(mutate, pathExpect, msg) {
      return (async function () {
        const spec = JSON.parse(JSON.stringify(V4_SPEC))
        mutate(spec)
        const r = await post(routes, V2_ROUTES.replace, { project: v4Proj, id: v4Id, spec: spec })
        eq(r.status, 400, msg + ' → 400')
        ok(!!(r.json && r.json.path) && String(r.json.path).indexOf(pathExpect) >= 0,
          msg + ' → path 指向 ' + pathExpect + '（实际 ' + (r.json && r.json.path) + '）')
        eq(readText(v4File), before, msg + ' → 页面文件一个字节都没动')
        return r
      })()
    }
    const cardAt = function (s) { return s.root.children[0] }
    await bad4(function (s) { cardAt(s).x = 'abc' }, 'root.children[0].x', 'P41 x=abc（不是数字）')
    await bad4(function (s) { cardAt(s).y = 'abc' }, 'root.children[0].y', 'P42 y=abc（不是数字）')
    await bad4(function (s) { cardAt(s).w = 3 }, 'root.children[0].w', 'P43 非 frame 的 w=3（小于 8）')
    await bad4(function (s) { cardAt(s).w = 4001 }, 'root.children[0].w', 'P44 w=4001（大于 4000）')
    await bad4(function (s) { cardAt(s).w = 10.5 }, 'root.children[0].w', 'P45 w=10.5（不是整数）')
    await bad4(function (s) { s.root.overflow = 'scroll' }, 'root.overflow', 'P46 frame.overflow=scroll（枚举外）')
    await bad4(function (s) { cardAt(s).overflow = 'scroll' }, 'root.children[0].overflow', 'P47 card.overflow=scroll（枚举外）')
    await bad4(function (s) { s.root.children[3].fit = 'zoom' }, 'root.children[3].fit', 'P48 image.fit=zoom（枚举外）')
    await bad4(function (s) { cardAt(s).shadow = 9 }, 'root.children[0].shadow', 'P49 shadow=9（别名只有 0–3）')
    await bad4(function (s) { cardAt(s).shadow = -1 }, 'root.children[0].shadow', 'P50 shadow=-1（越界）')
    await bad4(function (s) { cardAt(s).shadow = 1.5 }, 'root.children[0].shadow', 'P51 shadow=1.5（别名只有整数）')
    await bad4(function (s) { s.root.children[4].overflow = 'scroll' }, 'root.children[4].overflow', 'P52 list.overflow=scroll（枚举外）')
    await bad4(function (s) { delete s.root.w }, 'root.w', 'P53 frame 仍然必须写 w（v4 没有放松必填语义）')
    await bad4(function (s) { delete s.root.h }, 'root.h', 'P54 frame 仍然必须写 h')
    // 枚举报错要把合法取值列出来（不是只回一句"不合法"）
    const rFit = await bad4(function (s) { s.root.children[3].fit = 'zoom' }, 'fit', 'P55 fit 枚举复核')
    ok(/cover/.test(rFit.json && rFit.json.error || '') && /contain/.test(rFit.json && rFit.json.error || '') &&
      /fill/.test(rFit.json && rFit.json.error || ''), 'P56 fit 错误的 error 列出 cover / contain / fill')
    const rShadow = await bad4(function (s) { cardAt(s).shadow = 9 }, 'shadow', 'P57 shadow 枚举复核')
    ok(/0/.test(rShadow.json && rShadow.json.error || '') && /3/.test(rShadow.json && rShadow.json.error || ''),
      'P58 shadow 错误的 error 提示数字 0 / 1 / 2 / 3')
    const rOver = await bad4(function (s) { s.root.overflow = 'scroll' }, 'overflow', 'P59 overflow 枚举复核')
    ok(/hidden/.test(rOver.json && rOver.json.error || '') && /visible/.test(rOver.json && rOver.json.error || ''),
      'P60 overflow 错误的 error 列出 hidden / visible / auto')
  }
  {
    // 老 spec 不受影响：v4 之前的页面照旧能写、能读、不会被塞 x/y/overflow/fit
    const legacyPage = {
      version: 2, id: 'p-legacy4', name: '老页面', size: [400, 900], platform: 'web', paper: 'light', notes: [],
      root: { type: 'col', pad: 16, gap: 10, children: [
        { type: 'text', id: 't1', text: '老标题', role: 'h1' },
        { type: 'button', id: 'b1', text: '老按钮', variant: 'primary' },
        { type: 'divider', id: 'd1' },
        { type: 'icon', id: 'i1', name: 'star', size: 16 },
        { type: 'card', id: 'c1', pad: 8, children: [{ type: 'text', id: 't2', text: '内' }] }
      ] },
      createdAt: '2026-11-01T10:00:00.000+08:00', updatedAt: '2026-11-01T10:00:00.000+08:00',
    }
    fs.writeFileSync(pageFileOf(v4Proj, 'p-legacy4'), JSON.stringify(legacyPage, null, 2), 'utf8')
    const pjNow = json(readText(projectFileOf(v4Proj)))
    pjNow.order = (pjNow.order || []).concat(['p-legacy4'])
    fs.writeFileSync(projectFileOf(v4Proj), JSON.stringify(pjNow, null, 2), 'utf8')
    const legacyGet = await post(routes, V2_ROUTES.get, { project: v4Proj, id: 'p-legacy4' })
    eq(legacyGet.status, 200, 'P61 老页面 GET → 200（v4 没有把老页面判死）')
    eq(legacyGet.json.page.root.children[0].text, '老标题', 'P62 老页面内容原样读回')
    const t1Keys = Object.keys(legacyGet.json.page.root.children[0]).sort().join(',')
    eq(t1Keys, 'id,role,text,type', 'P63 老节点没有被塞 x/y（' + t1Keys + '）')
    const cardKeys = Object.keys(legacyGet.json.page.root.children[4]).sort().join(',')
    eq(cardKeys, 'children,id,pad,type', 'P64 老 card 没有被塞 overflow（' + cardKeys + '）')
    const legacyReplace = await post(routes, V2_ROUTES.replace, {
      project: v4Proj, id: 'p-legacy4', spec: { ...legacyPage, root: legacyPage.root },
    })
    eq(legacyReplace.status, 200, 'P65 老 spec 原样 replace → 200（v4 校验不因新增字段变严）')
    eq(api.validatePage(JSON.parse(JSON.stringify(legacyGet.json.page))).nodes, 7,
      'P66 老页面节点数 = 7（v4 不改变计数口径）')
    // 给老节点补 x/y：v2 写盘放行（v1 面板 setProp 仍拒绝，那是 B-12 老语义）
    const legacyXY = await post(routes, V2_ROUTES.patch, {
      project: v4Proj, id: 'p-legacy4',
      ops: [{ path: 'root.children[0].x', value: 12 }, { path: 'root.children[0].y', value: -8 }],
    })
    eq(legacyXY.status, 200, 'P67 给老 text 节点补 x/y → 200（任何节点都可用扁平绝对定位）')
    eq(p4at(legacyXY, 0).x, 12, 'P68 追加的 x 落盘')
    eq(p4at(legacyXY, 0).y, -8, 'P69 追加的 y 落盘（负数）')
    // 老节点写 overflow / fit / 数字阴影：白名单内 → 放行
    const legacyNew = await post(routes, V2_ROUTES.patch, {
      project: v4Proj, id: 'p-legacy4',
      ops: [{ path: 'root.overflow', value: 'visible' }, { path: 'root.children[4].overflow', value: 'hidden' },
        { path: 'root.children[4].shadow', value: 2 }],
    })
    eq(legacyNew.status, 200, 'P70 老 col/card 补 overflow + 数字 shadow → 200')
    eq(pageOf(legacyNew).root.overflow, 'visible', 'P71 老 root.overflow 落盘')
    eq(p4at(legacyNew, 4).shadow, 2, 'P72 老 card.shadow=2 落盘')
    // 再清掉：不留残留键
    const legacyClear = await post(routes, V2_ROUTES.patch, {
      project: v4Proj, id: 'p-legacy4',
      ops: [{ path: 'root.overflow', value: null }, { path: 'root.children[4].overflow', value: null },
        { path: 'root.children[4].shadow', value: null }, { path: 'root.children[0].x', value: null }],
    })
    eq(legacyClear.status, 200, 'P73 patch 传 null 能清掉 v4 字段 → 200')
    eq(pageOf(legacyClear).root.overflow, undefined, 'P74 清掉后 root.overflow 键不存在')
    eq(p4at(legacyClear, 4).shadow, undefined, 'P75 清掉后 card.shadow 键不存在')
    eq(p4at(legacyClear, 0).x, undefined, 'P76 清掉后 text.x 键不存在')
  }

  // ── Q v5：group / value / when + on 字符串/对象（契约 docs/UI-V2-INTERACTIONS-V5.md）──
  section('Q v5：group / value / when + on 两种形态（写盘 / 读回 / 非法值 400）')
  const v5Proj = 'v5交互'
  eq((await post(routes, V2_ROUTES.project, { name: v5Proj })).status, 200, 'Q1 建 v5 测试项目 → 200')
  const v5Created = await post(routes, V2_ROUTES.create, { project: v5Proj, name: '同页切换' })
  eq(v5Created.status, 200, 'Q2 建页 → 200')
  const v5Id = v5Created.json.page.id
  const v5File = pageFileOf(v5Proj, v5Id)
  // 契约 §5 的验收 spec（一字不改；外面套 file 级字段）
  const V5_SPEC = {
    name: '同页切换', size: [400, 900], platform: 'web',
    root: {
      type: 'col', pad: 16, gap: 12, children: [
        { type: 'row', id: 'tabs', gap: 8, children: [
          { type: 'button', id: 'btnA', text: 'A', variant: 'primary', on: { click: 'select:tab:a' } },
          { type: 'button', id: 'btnB', text: 'B', on: { click: 'select:tab:b' } }
        ] },
        { type: 'card', id: 'cardA', group: 'tab', value: 'a', when: 'tab==a',
          children: [{ type: 'text', id: 'ta', text: '这是 A 的内容' }] },
        { type: 'card', id: 'cardB', group: 'tab', value: 'b', when: 'tab==b',
          children: [{ type: 'text', id: 'tb', text: '这是 B 的内容' }] },
        { type: 'button', id: 'copy', text: '复制地址', on: { click: 'copy:192.168.31.111:5566' } },
        { type: 'button', id: 'goStr', text: '老写法', on: 'go:设置页' }
      ]
    }
  }
  const v5Replaced = await post(routes, V2_ROUTES.replace, { project: v5Proj, id: v5Id, spec: V5_SPEC })
  ok(v5Replaced.status === 200 && v5Replaced.json && v5Replaced.json.ok === true,
    'Q3 验收 spec（group/value/when + on 两种形态）replace → 200（HTTP ' + v5Replaced.status + '）')
  {
    const p = pageOf(v5Replaced)
    const kids = (p.root && p.root.children) || []
    const cardA = kids[1] || {}
    const cardB = kids[2] || {}
    eq(cardA.group, 'tab', 'Q4 cardA.group=tab 落盘')
    eq(cardA.value, 'a', 'Q5 cardA.value=a 落盘')
    eq(cardA.when, 'tab==a', 'Q6 cardA.when=tab==a 落盘')
    eq(cardB.group, 'tab', 'Q7 cardB.group=tab 落盘')
    eq(cardB.value, 'b', 'Q8 cardB.value=b 落盘')
    eq(cardB.when, 'tab==b', 'Q9 cardB.when=tab==b 落盘')
    const rowKids = ((kids[0] || {}).children) || []
    eq(rowKids[0] && rowKids[0].on && rowKids[0].on.click, 'select:tab:a',
      'Q10 on 对象 {click:"select:tab:a"} 原样落盘')
    eq(kids[3] && kids[3].on && kids[3].on.click, 'copy:192.168.31.111:5566',
      'Q11 copy: 动作原样落盘')
    eq(kids[4] && kids[4].on, 'go:设置页', 'Q12 on 字符串形态原样落盘（不强制改写成对象）')
    // 磁盘与响应一致
    const disk = json(readText(v5File)) || {}
    const diskKids = (disk.root && disk.root.children) || []
    eq(diskKids[1] && diskKids[1].group, 'tab', 'Q13 磁盘上的 cardA.group 与响应一致')
    eq(diskKids[4] && diskKids[4].on, 'go:设置页', 'Q14 磁盘上的 on 字符串与响应一致')
    // 节点计数口径不变（新字段不是节点）
    eq(api.validatePage(JSON.parse(JSON.stringify(p))).nodes, 10,
      'Q15 节点计数 = 10（col + row + 2 button + 2 card + 2 text + 2 button）')
    // 两半接得上：存储层读回的 page 交给渲染器，data-ui-group 与 data-go 规则都对
    const rendered = UI.renderScreen({ screen: 'v5', platform: 'web', size: [400, 900], root: p.root })
    ok(rendered.ok === true && rendered.html.indexOf('data-ui-group="tab"') >= 0,
      'Q16 读回的页面经渲染器输出 data-ui-group（存储 ⇄ 渲染器接得上）')
    ok(rendered.ok && (rendered.html.match(/data-go=/g) || []).length === 1 &&
      rendered.html.indexOf('data-go="go:设置页"') >= 0,
      'Q17 只有 go: 那个按钮发 data-go（select: / copy: 不发）')
  }
  {
    // patch 通道：三个新字段 + on 两种形态都能改
    const patchV5 = await post(routes, V2_ROUTES.patch, {
      project: v5Proj, id: v5Id,
      ops: [
        { path: 'root.children[1].group', value: 'conn' },
        { path: 'root.children[1].value', value: 'lan' },
        { path: 'root.children[1].when', value: 'conn==lan' },
        { path: 'root.children[0].children[1].on', value: { click: 'select:conn:wifi' } },
      ],
    })
    eq(patchV5.status, 200, 'Q18 patch 写 group/value/when + on 对象 → 200')
    const pk = pageOf(patchV5)
    const k1 = (pk.root.children || [])[1] || {}
    eq(k1.group, 'conn', 'Q19 patch 后 group=conn')
    eq(k1.value, 'lan', 'Q20 patch 后 value=lan')
    eq(k1.when, 'conn==lan', 'Q21 patch 后 when=conn==lan')
    const rowKids1 = (((pk.root.children || [])[0] || {}).children) || []
    const btnB = rowKids1[1] || {}
    eq(btnB.on && btnB.on.click, 'select:conn:wifi',
      'Q22 patch 后 on 对象 = {click:"select:conn:wifi"}')
    const patchStr = await post(routes, V2_ROUTES.patch, {
      project: v5Proj, id: v5Id, ops: [{ path: 'root.children[4].on', value: 'back:' }],
    })
    eq(patchStr.status, 200, 'Q23 patch 把 on 改成字符串 → 200（老写法仍可写）')
    eq(((pageOf(patchStr).root.children || [])[4] || {}).on, 'back:', 'Q24 on 字符串 "back:" 落盘')
    const clearV5 = await post(routes, V2_ROUTES.patch, {
      project: v5Proj, id: v5Id,
      ops: [{ path: 'root.children[1].group', value: null }, { path: 'root.children[1].value', value: null },
        { path: 'root.children[1].when', value: null }],
    })
    eq(clearV5.status, 200, 'Q25 patch null 清掉 group/value/when → 200')
    const ck = (pageOf(clearV5).root.children || [])[1] || {}
    eq(ck.group, undefined, 'Q26 清掉后 group 键不存在')
    eq(ck.value, undefined, 'Q27 清掉后 value 键不存在')
    eq(ck.when, undefined, 'Q28 清掉后 when 键不存在')
  }
  {
    // 非法值：一律 400 + path 精确 + 文件不动
    const before = readText(v5File)
    async function bad5(mutate, pathExpect, msg) {
      const spec = JSON.parse(JSON.stringify(V5_SPEC))
      mutate(spec)
      const r = await post(routes, V2_ROUTES.replace, { project: v5Proj, id: v5Id, spec: spec })
      eq(r.status, 400, msg + ' → 400')
      ok(!!(r.json && r.json.path) && String(r.json.path).indexOf(pathExpect) >= 0,
        msg + ' → path 指向 ' + pathExpect + '（实际 ' + (r.json && r.json.path) + '）')
      eq(readText(v5File), before, msg + ' → 页面文件一个字节都没动')
      return r
    }
    const cardAAt = function (s) { return s.root.children[1] }
    await bad5(function (s) { cardAAt(s).group = 123 }, 'root.children[1].group', 'Q29 group=123（不是字符串）')
    await bad5(function (s) { cardAAt(s).value = true }, 'root.children[1].value', 'Q30 value=true（不是字符串）')
    await bad5(function (s) { cardAAt(s).when = {} }, 'root.children[1].when', 'Q31 when={}（不是字符串）')
    const rHover = await bad5(function (s) { s.root.children[3].on = { hover: 'x' } }, 'root.children[3].on',
      'Q32 on 对象只认 click（hover → 400）')
    ok(/click/.test(rHover.json && rHover.json.error || ''), 'Q33 hover 被拒的 error 点名 click')
    await bad5(function (s) { s.root.children[3].on = { click: 123 } }, 'root.children[3].on.click',
      'Q34 on.click 不是字符串 → 400')
    const rOnNum = await bad5(function (s) { s.root.children[3].on = 123 }, 'root.children[3].on', 'Q35 on=123 → 400')
    ok(/字符串/.test(rOnNum.json && rOnNum.json.error || '') || /对象/.test(rOnNum.json && rOnNum.json.error || ''),
      'Q36 on 类型错误的 error 说明合法形态（字符串或对象）')
    await bad5(function (s) { s.root.children[3].on = ['select:tab:a'] }, 'root.children[3].on', 'Q37 on 是数组 → 400')
  }
  {
    // 老 spec 不受影响：v5 之前的页面照旧能读、能原样写回，不会被塞新字段
    const legacy = await post(routes, V2_ROUTES.get, { project: v4Proj, id: 'p-legacy4' })
    eq(legacy.status, 200, 'Q38 老页面 GET 仍 200（v5 不把老页面判死）')
    const legacyPage = legacy.json && legacy.json.page
    if (legacyPage) {
      const t0 = ((legacyPage.root || {}).children || [])[0] || {}
      ok(t0.group === undefined && t0.value === undefined && t0.when === undefined,
        'Q39 老节点没有被塞 group / value / when（键一个都不多）')
      const again = await post(routes, V2_ROUTES.replace, {
        project: v4Proj, id: 'p-legacy4',
        spec: { name: legacyPage.name, size: legacyPage.size, platform: legacyPage.platform, root: legacyPage.root },
      })
      eq(again.status, 200, 'Q40 老页面原样 replace 仍 200（v5 校验不因新增字段变严）')
      eq(api.validatePage(JSON.parse(JSON.stringify(legacyPage))).nodes, 7, 'Q41 老页面节点数仍是 7')
    }
    // 白名单 / 类型规则与渲染器同源
    const TYPES14 = ['col', 'row', 'card', 'list', 'text', 'button', 'input', 'image',
      'icon', 'divider', 'switch', 'badge', 'avatar', 'frame']
    ok(TYPES14.every(function (t) {
      return api.fields[t] && api.fields[t].group === 1 && api.fields[t].value === 1 && api.fields[t].when === 1
    }), 'Q42 40-store 白名单：14 种控件都收下 group / value / when')
    eq(storeKind.group, 'string', 'Q43 FIELD_KIND.group = string')
    eq(storeKind.value, 'string', 'Q44 FIELD_KIND.value = string（input.value 共用同一类型）')
    eq(storeKind.when, 'string', 'Q45 FIELD_KIND.when = string')
  }

  // ── R 自动刷新：watch 轻量指纹（2026-12-05）────────────────────────
  //   目的：AI 会话用 ui_* 改了设计稿 → 面板靠 watch 发现文件变了自动重拉。
  //   这里锁住：三种指纹都会变、400/404、按 id/按名取 pageRev、只读且**不读页内容**。
  section('R 自动刷新 watch：projectRev / pagesRev / pageRev + 400/404 + 只读不读页内容')
  {
    const wProj = 'watch项目'
    const wCreate = await post(routes, V2_ROUTES.project, { name: wProj, size: [400, 900], platform: 'web' })
    eq(wCreate.status, 200, 'R0 建 watch 测试项目 → 200')
    const wA = await post(routes, V2_ROUTES.create, { project: wProj, name: '一页' })
    const wB = await post(routes, V2_ROUTES.create, { project: wProj, name: '二页' })
    eq(wA.status, 200, 'R0a 建第一页 → 200')
    eq(wB.status, 200, 'R0b 建第二页 → 200')
    const idA = wA.json && wA.json.page && wA.json.page.id
    const idB = wB.json && wB.json.page && wB.json.page.id
    const wReq = function (query) { return get(routes, V2_ROUTES.watch, query) }
    const watchId = function (id) { return wReq('project=' + enc(wProj) + '&page=' + enc(id)) }
    const watchName = function (name) { return wReq('project=' + enc(wProj) + '&page=' + enc(name)) }

    // ① 正常返回：三种指纹 + order/ids
    const w1 = await watchId(idA)
    eq(w1.status, 200, 'R1 GET /watch?project&page → 200')
    const J1 = w1.json || {}
    ok(J1.ok === true, 'R2 回包 ok:true')
    eq(J1.project, wProj, 'R3 回包带项目名')
    ok(typeof J1.projectRev === 'string' && J1.projectRev.length > 0, 'R4 projectRev 是非空串（mtime+size）')
    ok(typeof J1.pagesRev === 'string' && J1.pagesRev.length > 0, 'R5 pagesRev 是非空串')
    ok(typeof J1.pageRev === 'string' && J1.pageRev.length > 0, 'R6 pageRev 是非空串（页存在）')
    ok(/^\d+(\.\d+)?:\d+$/.test(String(J1.projectRev)), 'R7 projectRev 形如 mtimeMs:size（不读内容也能拼出来）')
    eq(JSON.stringify(J1.order), JSON.stringify([idA, idB]), 'R8 order = project.json 的页面顺序')
    eq(JSON.stringify((J1.ids || []).slice().sort()), JSON.stringify([idA, idB].sort()), 'R9 ids = pages 目录里实际存在的页')

    // ② 按页名也能取 pageRev（契约：page=<页id或名>）
    const wName = await watchName('一页')
    eq(wName.status, 200, 'R10 按页名 watch → 200')
    eq(wName.json && wName.json.pageRev, J1.pageRev, 'R11 按页名与按 id 取到的 pageRev 相同')
    const wMissingPage = await watchId('p-deadbeef')
    eq(wMissingPage.status, 200, 'R12 页不存在时 watch 仍 200（pageRev=null，不是错误）')
    eq(wMissingPage.json && wMissingPage.json.pageRev, null, 'R13 页不存在 → pageRev:null')

    // ③ 缺 project → 400；项目不存在 → 404；方法不对 → 405
    const wNoProj = await wReq('')
    eq(wNoProj.status, 400, 'R14 缺 project → 400')
    const wNoProj2 = await get(routes, V2_ROUTES.watch)
    eq(wNoProj2.status, 400, 'R15 完全不带 query 的 watch → 400')
    const wBad = await wReq('project=' + enc('绝不存在项目'))
    eq(wBad.status, 404, 'R16 项目不存在 → 404')
    const wPost = await post(routes, V2_ROUTES.watch, { project: wProj })
    eq(wPost.status, 405, 'R17 POST /watch → 405（只收 GET）')

    // ④ 只读：watch 前后目录逐文件 (size+mtime) 完全一致 + 没留 .tmp / 没多 .backup
    const snapTree = function (dir) {
      const out = []
      const walk = function (d) {
        let entries = []
        try { entries = fs.readdirSync(d, { withFileTypes: true }) } catch (_) { return }
        entries.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0 })
        for (const e of entries) {
          const p = path.join(d, e.name)
          if (e.isDirectory()) { out.push('D ' + path.relative(dir, p)); walk(p); continue }
          let st = null
          try { st = fs.statSync(p) } catch (_) { st = null }
          out.push('F ' + path.relative(dir, p) + ' ' + (st ? (st.size + ' ' + st.mtimeMs) : '?'))
        }
      }
      walk(dir)
      return out
    }
    const wDir = path.join(projectsRoot, wProj)
    const beforeTree = snapTree(wDir)
    await watchId(idA)
    await watchName('一页')
    const afterTree = snapTree(wDir)
    eq(JSON.stringify(afterTree), JSON.stringify(beforeTree),
      'R18 watch 前后目录里每个文件 size+mtime 完全一致（只读，不写盘）')
    ok(!afterTree.some(function (s) { return /\.tmp-/.test(s) }), 'R19 watch 没留下 .tmp-* 半截文件')
    ok(!afterTree.some(function (s) { return /[\\/]\.backup[\\/]/.test(s) }), 'R20 watch 不产生 .backup（从不写盘）')

    // ⑤ 不读整页 JSON：watch 走 id 时读文件次数里不得出现 pages/*.json
    {
      const realRead = fs.readFileSync
      const reads = []
      fs.readFileSync = function (p) {
        reads.push(String(p))
        return realRead.apply(fs, arguments)
      }
      try {
        const r = await watchId(idA)
        eq(r.status, 200, 'R21 不读页内容的前提下 watch 仍正常返回')
      } finally {
        fs.readFileSync = realRead
      }
      const pageReads = reads.filter(function (p) { return /[\\/]pages[\\/][^\\/]+\.json$/.test(p) })
      eq(pageReads.length, 0, 'R22 按 id watch 一次都没读 pages/*.json（只有 statSync）')
      ok(reads.some(function (p) { return /project\.json$/.test(p) }),
        'R23 只读了 project.json（为了回 order；页内容一律不读）')
    }

    // ⑥ 改一页 → pageRev 变（内容是别人/AI 改的）
    const beforeEdit = await watchId(idA)
    const patchW = await post(routes, V2_ROUTES.patch, {
      project: wProj, id: idA,
      ops: [{ path: 'root.children[0].text', value: 'AI 从另一个会话改的内容，长度不同' }],
    })
    eq(patchW.status, 200, 'R24 AI 改一页（patch）→ 200')
    const afterEdit = await watchId(idA)
    ok((afterEdit.json || {}).pageRev !== (beforeEdit.json || {}).pageRev,
      'R25 改一页后 pageRev 变了（面板据此静默重拉当前页）')
    eq((afterEdit.json || {}).pagesRev === (beforeEdit.json || {}).pagesRev, false,
      'R26 改一页后 pagesRev 也变了（它是全项目页指纹）')

    // ⑦ 新增页 → pagesRev / order 变
    const beforeAdd = await watchId(idA)
    const wC = await post(routes, V2_ROUTES.create, { project: wProj, name: '三页' })
    const idC = wC.json && wC.json.page && wC.json.page.id
    eq(wC.status, 200, 'R28 新增一页 → 200')
    const afterAdd = await watchId(idA)
    ok((afterAdd.json || {}).pagesRev !== (beforeAdd.json || {}).pagesRev,
      'R29 新增页后 pagesRev 变了（面板据此重拉页面列表）')
    eq(JSON.stringify((afterAdd.json || {}).order), JSON.stringify([idA, idB, idC]),
      'R30 新增页后 order 追加到末尾')
    ok(((afterAdd.json || {}).ids || []).indexOf(idC) >= 0, 'R31 新增页后 ids 里有新页')

    // ⑧ 改 project.json（重排）→ projectRev 变 + order 变
    const beforeOrder = await watchId(idA)
    const reorderW = await post(routes, V2_ROUTES.reorder, {
      project: wProj, order: [idC, idB, idA],
    })
    eq(reorderW.status, 200, 'R32 页面重排 → 200')
    const afterOrder = await watchId(idA)
    ok((afterOrder.json || {}).projectRev !== (beforeOrder.json || {}).projectRev,
      'R33 重排（写 project.json）后 projectRev 变了（面板据此刷新项目信息+页面列表）')
    eq(JSON.stringify((afterOrder.json || {}).order), JSON.stringify([idC, idB, idA]),
      'R34 重排后 watch 的 order 跟着变')
    eq((afterOrder.json || {}).pageRev, (beforeOrder.json || {}).pageRev,
      'R35 只重排时当前页 pageRev 不变（页文件没动）')
  }

  // ── S v6 视觉细化 + 节点命名（docs/UI-V2-FIELDS-V6.md §1/§2）────────────
  //   写盘链路必须收下新字段（渐变/任意阴影/透明度/毛玻璃/别名/hover·active/name），
  //   非法值仍 400 + path 精确；老页面不受影响。
  section('S v6 视觉细化：bgGradient / 任意阴影 / opacity / backdropBlur / 别名 / hover·active / name')
  const eqJson = function (a, b, m) { eq(JSON.stringify(a), JSON.stringify(b), m) }
  const sProj = 'v6视觉'
  eq((await post(routes, V2_ROUTES.project, { name: sProj })).status, 200, 'S1 建 v6 测试项目 → 200')
  const sCreated = await post(routes, V2_ROUTES.create, { project: sProj, name: '视觉页' })
  eq(sCreated.status, 200, 'S2 建页 → 200')
  const sId = sCreated.json.page.id
  const sFile = pageFileOf(sProj, sId)
  const S_SPEC = {
    name: '视觉页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 16, gap: 12,
      children: [
        {
          type: 'frame', id: 'fm', w: 380, h: 640, radius: 18, overflow: 'visible',
          bgGradient: { from: '#bde3f5', to: '#a8d5ef', angle: 160 },
          shadow: '0 10px 30px rgba(40,80,110,.18)', opacity: 0.95, backdropBlur: 6, name: '主画板',
          children: [
            { type: 'card', id: 'cd', pad: 12, bg: '#ffffff', name: '登录卡片',
              hover: { bg: '#f6fbff', color: '#0f2a3a', lift: 2 }, active: { bg: '#e6f3fb' } },
            { type: 'text', id: 'tx', text: '竖排', fontSize: 17, fontWeight: 700,
              writingMode: 'vertical-rl', color: '#1d2b36' },
            { type: 'button', id: 'bt', text: '连接', shadow: 'soft', hover: { bg: '#ffffff', lift: 1 } }
          ]
        },
        { type: 'badge', id: 'bd', text: 'NEW', radius: 6 }
      ]
    }
  }
  const sWrite = await post(routes, V2_ROUTES.replace, { project: sProj, id: sId, spec: S_SPEC })
  eq(sWrite.status, 200, 'S3 带 v6 字段的整页写 → 200')
  {
    const sDisk = json(readText(sFile)) || {}
    const sKids = ((sDisk.root || {}).children) || []
    const sFrameD = sKids[0] || {}
    const sFrameKids = sFrameD.children || []
    const sCardD = sFrameKids[0] || {}
    const sTextD = sFrameKids[1] || {}
    const sBtnD = sFrameKids[2] || {}
    ok(!!sDisk.root, 'S4 页面已落盘')
    eqJson(sFrameD.bgGradient, { from: '#bde3f5', to: '#a8d5ef', angle: 160 },
      'S5 frame.bgGradient 原样落盘（from / to / angle 都在）')
    eq(sFrameD.shadow, '0 10px 30px rgba(40,80,110,.18)', 'S6 任意 CSS 阴影字符串原样落盘')
    eq(sFrameD.opacity, 0.95, 'S7 opacity 落盘')
    eq(sFrameD.backdropBlur, 6, 'S8 backdropBlur 落盘')
    eq(sFrameD.name, '主画板', 'S9 frame.name 仍是自由文字（既有语义）')
    eq(sCardD.name, '登录卡片', 'S10 card.name 落盘（任何节点都能命名）')
    eqJson(sCardD.hover, { bg: '#f6fbff', color: '#0f2a3a', lift: 2 }, 'S11 hover 三个键落盘')
    eqJson(sCardD.active, { bg: '#e6f3fb' }, 'S12 active 落盘')
    eq(sTextD.fontSize, 17, 'S13 text.fontSize 别名落盘')
    eq(sTextD.fontWeight, 700, 'S14 text.fontWeight 别名落盘')
    eq(sTextD.writingMode, 'vertical-rl', 'S15 writingMode=vertical-rl 落盘')
    eq(sBtnD.shadow, 'soft', 'S16 shadow 预设 soft 落盘')
    // GET 读回：新字段不会被宽松读丢
    const sGet = await post(routes, V2_ROUTES.get, { project: sProj, id: sId })
    eq(sGet.status, 200, 'S17 GET 新字段页 → 200')
    const sGetKids = (((sGet.json || {}).page || {}).root || {}).children || []
    eqJson(((sGetKids[0] || {}).bgGradient), { from: '#bde3f5', to: '#a8d5ef', angle: 160 },
      'S18 GET 读回 bgGradient 一致')
    // patch 同样认这些通用字段
    const sPatch = await post(routes, V2_ROUTES.patch, {
      project: sProj, id: sId,
      ops: [
        { path: 'root.children[1].name', value: '状态徽标' },
        { path: 'root.children[0].opacity', value: 0.8 },
        { path: 'root.children[0].children[0].hover', value: { bg: '#123456' } },
        { path: 'root.children[0].children[2].shadow', value: 'strong' }
      ]
    })
    eq(sPatch.status, 200, 'S19 patch 写 name / opacity / hover / 预设阴影 → 200')
    const sPatched = json(readText(sFile)) || {}
    const sPKids = ((sPatched.root || {}).children) || []
    const sPFrame = sPKids[0] || {}
    const sPFrameKids = sPFrame.children || []
    eq((sPKids[1] || {}).name, '状态徽标', 'S20 patch 后 badge.name = 状态徽标')
    eq(sPFrame.opacity, 0.8, 'S21 patch 后 frame.opacity = 0.8')
    eqJson((sPFrameKids[0] || {}).hover, { bg: '#123456' }, 'S22 patch 后 hover 对象被替换')
    eq((sPFrameKids[2] || {}).shadow, 'strong', 'S23 patch 后 shadow = strong')
  }
  {
    // 非法值：一律 400 + path 精确 + 文件一个字节都不动
    const before = readText(sFile)
    function bad6(mutate, pathExpect, msg) {
      return (async function () {
        const spec = JSON.parse(JSON.stringify(S_SPEC))
        mutate(spec)
        const r = await post(routes, V2_ROUTES.replace, { project: sProj, id: sId, spec: spec })
        eq(r.status, 400, msg + ' → 400')
        ok(!!(r.json && r.json.path) && String(r.json.path).indexOf(pathExpect) >= 0,
          msg + ' → path 指向 ' + pathExpect + '（实际 ' + (r.json && r.json.path) + '）')
        eq(readText(sFile), before, msg + ' → 页面文件一个字节都没动')
        return r
      })()
    }
    const sFrame = function (s) { return s.root.children[0] }
    const sCard = function (s) { return s.root.children[0].children[0] }
    const sText = function (s) { return s.root.children[0].children[1] }
    await bad6(function (s) { sFrame(s).opacity = 1.5 }, 'root.children[0].opacity', 'S24 opacity=1.5（越界）')
    await bad6(function (s) { sFrame(s).opacity = -0.1 }, 'root.children[0].opacity', 'S25 opacity=-0.1（越界）')
    await bad6(function (s) { sFrame(s).opacity = 'abc' }, 'root.children[0].opacity', 'S26 opacity=abc（不是数字）')
    await bad6(function (s) { sFrame(s).backdropBlur = -1 }, 'root.children[0].backdropBlur', 'S27 backdropBlur=-1（不能为负）')
    await bad6(function (s) { sFrame(s).backdropBlur = 'abc' }, 'root.children[0].backdropBlur', 'S28 backdropBlur=abc（不是数字）')
    await bad6(function (s) { sFrame(s).bgGradient = '#fff' }, 'root.children[0].bgGradient', 'S29 bgGradient 不是对象')
    await bad6(function (s) { sFrame(s).bgGradient = { from: '#fff' } }, 'root.children[0].bgGradient', 'S30 bgGradient 缺 to')
    await bad6(function (s) { sFrame(s).bgGradient = { from: '#fff', to: '#000', angle: 'abc' } },
      'root.children[0].bgGradient', 'S31 bgGradient.angle 不是数字')
    await bad6(function (s) { sFrame(s).bgGradient = { from: '#fff', to: '#000', scale: 2 } },
      'root.children[0].bgGradient.scale', 'S32 bgGradient 有未知键 scale')
    await bad6(function (s) { sCard(s).hover = '#fff' }, 'root.children[0].children[0].hover', 'S33 hover 不是对象')
    await bad6(function (s) { sCard(s).hover = { bg: '#fff', shadow: 'x' } },
      'root.children[0].children[0].hover.shadow', 'S34 hover 有未知键 shadow')
    await bad6(function (s) { sCard(s).hover = { lift: 'up' } }, 'root.children[0].children[0].hover.lift',
      'S35 hover.lift 不是数字')
    // v7（docs/UI-V2-FIELDS-V7.md §2.3）：active 也收 lift（与 hover 对齐）→ 这里改成"未知键"仍要拒
    await bad6(function (s) { sCard(s).active = { bg: '#fff', shadow: 'x' } },
      'root.children[0].children[0].active.shadow', 'S36 active 只认 bg / color / lift（shadow 不认）')
    await bad6(function (s) { sText(s).name = 'x'.repeat(41) }, 'root.children[0].children[1].name',
      'S37 非 frame 节点 name 超过 40 字')
    await bad6(function (s) { sText(s).name = 123 }, 'root.children[0].children[1].name', 'S38 name 不是字符串')
    const rShadowBad = await bad6(function (s) { sFrame(s).shadow = 'xxl' }, 'root.children[0].shadow',
      'S39 shadow=xxl（既不是预设也不是 CSS 阴影）')
    ok(/soft/.test(rShadowBad.json && rShadowBad.json.error || '') &&
      /strong/.test(rShadowBad.json && rShadowBad.json.error || ''),
      'S40 shadow 错误的 error 列出 soft / medium / strong（新预设要说清）')
    await bad6(function (s) { sText(s).fontSize = 'abc' }, 'root.children[0].children[1].fontSize',
      'S41 fontSize 不是数字')
    await bad6(function (s) { sText(s).fontSize = 0 }, 'root.children[0].children[1].fontSize',
      'S42 fontSize=0（字号必须大于 0）')
    await bad6(function (s) { sText(s).fontWeight = 'bold' }, 'root.children[0].children[1].fontWeight',
      'S43 fontWeight 不是数字')
    await bad6(function (s) { sText(s).writingMode = 'diagonal' }, 'root.children[0].children[1].writingMode',
      'S44 writingMode=diagonal（枚举外）')
  }
  {
    // 老页面不受影响：GET 200、原样 replace 仍 200、节点数不变
    const legacyBefore = await post(routes, V2_ROUTES.get, { project: v4Proj, id: 'p-legacy4' })
    eq(legacyBefore.status, 200, 'S45 老页面 GET 仍 200（v6 不把老页面判死）')
    const legacyPageS = legacyBefore.json && legacyBefore.json.page
    if (legacyPageS) {
      const againS = await post(routes, V2_ROUTES.replace, {
        project: v4Proj, id: 'p-legacy4',
        spec: { name: legacyPageS.name, size: legacyPageS.size, platform: legacyPageS.platform, root: legacyPageS.root }
      })
      eq(againS.status, 200, 'S46 老页面原样 replace 仍 200（v6 校验不因新增字段变严）')
      eq(api.validatePage(JSON.parse(JSON.stringify(legacyPageS))).nodes, 7, 'S47 老页面节点数仍是 7')
    }
  }

  // ── T v7 条件样式 + button 字段对齐（docs/UI-V2-FIELDS-V7.md §1/§2）────
  //   bg / fg / color / shadow / opacity 既收静态值也收状态映射；button 补齐六个字段；
  //   borderRadius 是 radius 的别名；active 收 lift。写盘链路必须原样收下，
  //   非法键 / 非法值仍 400 + path 精确 + 文件一个字节都不动。
  section('T v7 条件样式：bg/fg/color/shadow/opacity 状态映射 + button 字段 + borderRadius / active.lift')
  const tProj = 'v7条件'
  eq((await post(routes, V2_ROUTES.project, { name: tProj })).status, 200, 'T1 建 v7 测试项目 → 200')
  const tCreated = await post(routes, V2_ROUTES.create, { project: tProj, name: '条件页' })
  eq(tCreated.status, 200, 'T2 建页 → 200')
  const tId = tCreated.json.page.id
  const tFile = pageFileOf(tProj, tId)
  const T_SPEC = {
    name: '条件页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    root: {
      type: 'col', id: 'root', pad: 16, gap: 12,
      children: [
        {
          type: 'button', id: 'b1', text: '局域网',
          bg: { 'conn==lan': '#ffffff', 'conn==public': '#ffffff', default: '#00000000' },
          fg: { 'conn==lan': '#111827', default: '#6b7280' },
          color: { 'conn==lan': '#111827', default: '#6b7280' },
          fontSize: 14, fontWeight: 500, letterSpacing: 1, lineHeight: 1.5, writingMode: 'vertical',
          borderRadius: 10, active: { bg: '#1f3a4d', color: '#ffffff', lift: 0 }
        },
        {
          type: 'card', id: 'cd',
          shadow: { 'conn==lan': 'md', default: 'sm' },
          opacity: { 'conn==lan': 1, default: 0.8 }
        },
        { type: 'badge', id: 'bd', text: 'NEW', borderRadius: 4 },
        { type: 'image', id: 'im', borderRadius: 6 },
        {
          type: 'frame', id: 'fm', w: 200, h: 300, borderRadius: 12,
          bg: { 'conn==lan': '#ffffff', default: '#f5f5f5' }, children: []
        }
      ]
    }
  }
  const tWrite = await post(routes, V2_ROUTES.replace, { project: tProj, id: tId, spec: T_SPEC })
  eq(tWrite.status, 200, 'T3 带 v7 字段的整页写 → 200')
  {
    const d = json(readText(tFile)) || {}
    const k = ((d.root || {}).children) || []
    const b1 = k[0] || {}, cd = k[1] || {}, bd = k[2] || {}, im = k[3] || {}, fm = k[4] || {}
    ok(!!d.root, 'T4 页面已落盘')
    eqJson(b1.bg, { 'conn==lan': '#ffffff', 'conn==public': '#ffffff', default: '#00000000' },
      'T5 bg 状态映射原样落盘（键顺序都不变）')
    eqJson(b1.fg, { 'conn==lan': '#111827', default: '#6b7280' }, 'T6 fg 状态映射落盘')
    eqJson(b1.color, { 'conn==lan': '#111827', default: '#6b7280' }, 'T7 color 状态映射落盘')
    eq(b1.fontSize, 14, 'T8 button.fontSize 落盘')
    eq(b1.fontWeight, 500, 'T9 button.fontWeight 落盘')
    eq(b1.letterSpacing, 1, 'T10 button.letterSpacing 落盘')
    eq(b1.lineHeight, 1.5, 'T11 button.lineHeight 落盘')
    eq(b1.writingMode, 'vertical', 'T12 button.writingMode 落盘')
    eq(b1.borderRadius, 10, 'T13 button.borderRadius 落盘（radius 的别名）')
    eqJson(b1.active, { bg: '#1f3a4d', color: '#ffffff', lift: 0 }, 'T14 active.lift 落盘（与 hover 对齐）')
    eqJson(cd.shadow, { 'conn==lan': 'md', default: 'sm' }, 'T15 card.shadow 状态映射落盘')
    eqJson(cd.opacity, { 'conn==lan': 1, default: 0.8 }, 'T16 card.opacity 状态映射落盘')
    eq(bd.borderRadius, 4, 'T17 badge.borderRadius 落盘')
    eq(im.borderRadius, 6, 'T18 image.borderRadius 落盘')
    eq(fm.borderRadius, 12, 'T19 frame.borderRadius 落盘')
    eqJson(fm.bg, { 'conn==lan': '#ffffff', default: '#f5f5f5' }, 'T20 frame.bg 状态映射落盘')
    // GET 读回：宽松读不会丢条件映射
    const tGet = await post(routes, V2_ROUTES.get, { project: tProj, id: tId })
    eq(tGet.status, 200, 'T21 GET 条件样式页 → 200')
    const gk = (((tGet.json || {}).page || {}).root || {}).children || []
    eqJson((gk[0] || {}).bg, b1.bg, 'T22 GET 读回 bg 映射一致')
    eqJson((gk[1] || {}).shadow, cd.shadow, 'T23 GET 读回 shadow 映射一致')
    // 宿主数据可直接交给渲染器：静态渲染取 default
    const tr = UI.renderScreen({ screen: 'p', root: d.root })
    ok(tr.ok === true && tr.html.indexOf('background:#00000000') >= 0,
      'T24 渲染器静态渲染条件 bg → 取 default（#00000000）')
    ok(tr.ok === true && tr.html.indexOf('box-shadow:0 1px 2px rgba(16,24,40,.06)') >= 0,
      'T25 渲染器静态渲染条件 shadow → 取 default（sm）')
  }
  {
    // patch 通道同样认条件映射与别名
    const tPatch = await post(routes, V2_ROUTES.patch, {
      project: tProj, id: tId,
      ops: [
        { path: 'root.children[0].bg', value: { 'conn==lan': '#00ff00', default: '#00000000' } },
        { path: 'root.children[1].opacity', value: { 'conn==lan': 0.5, default: 0.25 } },
        { path: 'root.children[0].active', value: { bg: '#000000', lift: 2 } },
        { path: 'root.children[2].borderRadius', value: 8 }
      ]
    })
    eq(tPatch.status, 200, 'T26 patch 写 bg 映射 / opacity 映射 / active.lift / borderRadius → 200')
    const d2 = json(readText(tFile)) || {}
    const k2 = ((d2.root || {}).children) || []
    eqJson((k2[0] || {}).bg, { 'conn==lan': '#00ff00', default: '#00000000' }, 'T27 patch 后 bg 映射被整对象替换')
    eqJson((k2[1] || {}).opacity, { 'conn==lan': 0.5, default: 0.25 }, 'T28 patch 后 opacity 映射落盘')
    eqJson((k2[0] || {}).active, { bg: '#000000', lift: 2 }, 'T29 patch 后 active.lift 落盘')
    eq((k2[2] || {}).borderRadius, 8, 'T30 patch 后 badge.borderRadius = 8')
  }
  {
    // 非法键 / 非法值：一律 400 + path 精确 + 文件一个字节都不动
    const before = readText(tFile)
    function badT(mutate, pathExpect, msg) {
      return (async function () {
        const spec = JSON.parse(JSON.stringify(T_SPEC))
        mutate(spec)
        const r = await post(routes, V2_ROUTES.replace, { project: tProj, id: tId, spec: spec })
        eq(r.status, 400, msg + ' → 400')
        ok(!!(r.json && r.json.path) && String(r.json.path).indexOf(pathExpect) >= 0,
          msg + ' → path 指向 ' + pathExpect + '（实际 ' + (r.json && r.json.path) + '）')
        eq(readText(tFile), before, msg + ' → 页面文件一个字节都没动')
        return r
      })()
    }
    const tb = function (s) { return s.root.children[0] }
    const tc = function (s) { return s.root.children[1] }
    const tp = function (s) { return s.root.children[2] }
    await badT(function (s) { tb(s).bg = { 'conn=lan': '#fff' } }, 'root.children[0].bg.conn=lan',
      'T31 bg 映射键只有单个 =（不是 <组>==<值>）')
    await badT(function (s) { tb(s).bg = { conn: 'lan' } }, 'root.children[0].bg.conn',
      'T32 bg 映射键根本不是 <组>==<值>')
    await badT(function (s) { tb(s).bg = { default: 123 } }, 'root.children[0].bg.default',
      'T33 bg 映射的值不是字符串')
    await badT(function (s) { tb(s).bg = {} }, 'root.children[0].bg', 'T34 bg 映射是空对象')
    await badT(function (s) { tb(s).bg = { default: { default: '#fff' } } }, 'root.children[0].bg.default',
      'T35 bg 映射嵌套（值必须是静态值）')
    await badT(function (s) { tc(s).opacity = { default: 1.5 } }, 'root.children[1].opacity.default',
      'T36 opacity 映射里的值越界（1.5）')
    await badT(function (s) { tc(s).opacity = { default: 'abc' } }, 'root.children[1].opacity.default',
      'T37 opacity 映射里的值不是数字')
    await badT(function (s) { tc(s).shadow = { default: 'xxl' } }, 'root.children[1].shadow.default',
      'T38 shadow 映射里的值既不是预设也不是 CSS 阴影')
    await badT(function (s) { tb(s).active = { lift: 'up' } }, 'root.children[0].active.lift',
      'T39 active.lift 不是数字')
    await badT(function (s) { tb(s).fontSize = 0 }, 'root.children[0].fontSize',
      'T40 button.fontSize=0（字号必须大于 0）')
    await badT(function (s) { tb(s).writingMode = 'diagonal' }, 'root.children[0].writingMode',
      'T41 button.writingMode=diagonal（枚举外）')
    await badT(function (s) { tp(s).borderRadius = 'abc' }, 'root.children[2].borderRadius',
      'T42 borderRadius 不是数字')
    await badT(function (s) { s.root.children[1] = { type: 'text', id: 'cd', text: 'T', borderRadius: 8 } },
      'root.children[1].borderRadius', 'T43 不支持 radius 的控件（text）写 borderRadius')
  }
  {
    // 老页面不受影响：v7 的校验不因新增字段变严
    const legacyBefore = await post(routes, V2_ROUTES.get, { project: v4Proj, id: 'p-legacy4' })
    eq(legacyBefore.status, 200, 'T44 老页面 GET 仍 200（v7 不把老页面判死）')
    const legacyPageT = legacyBefore.json && legacyBefore.json.page
    if (legacyPageT) {
      const againT = await post(routes, V2_ROUTES.replace, {
        project: v4Proj, id: 'p-legacy4',
        spec: { name: legacyPageT.name, size: legacyPageT.size, platform: legacyPageT.platform, root: legacyPageT.root }
      })
      eq(againT.status, 200, 'T45 老页面原样 replace 仍 200（v7 校验更宽不更严）')
      eq(api.validatePage(JSON.parse(JSON.stringify(legacyPageT))).nodes, 7, 'T46 老页面节点数仍是 7')
    }
  }

  // ── W v8 页级初始状态 page.state + 文字下划线 + badge/divider 别名 ─────
  //   docs/UI-V2-FIELDS-V8.md §2/§3：页面对象新增 state {组名: 字符串值}；
  //   最多 50 组、键/值 ≤40 字、非字符串 400 点名；写盘/读回原样保留。
  //   同时验证 text 下划线四件套与 badge.fontSize / divider.borderWidth 能写盘读回。
  section('W v8 page.state 页级初始状态 + 文字下划线 + badge/divider 别名')
  const wProj = 'v8状态'
  eq((await post(routes, V2_ROUTES.project, { name: wProj })).status, 200, 'W1 建 v8 测试项目 → 200')
  const wCreated = await post(routes, V2_ROUTES.create, { project: wProj, name: '状态页' })
  eq(wCreated.status, 200, 'W2 建页 → 200')
  const wId = wCreated.json.page.id
  const wFile = pageFileOf(wProj, wId)
  const W_SPEC = {
    name: '状态页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
    state: { conn: 'public', relay: 'ts', bot: 'qq' },
    root: {
      type: 'col', id: 'root', gap: 8,
      children: [
        { type: 'text', id: 't1', text: '状态', underline: true, underlineColor: '#cfd4da', underlineThickness: 1 },
        { type: 'text', id: 't2', text: '删除线', textDecoration: 'line-through' },
        { type: 'badge', id: 'b1', text: 'NEW', fontSize: 15 },
        { type: 'divider', id: 'd1', borderWidth: 2 }
      ]
    }
  }
  const wWrite = await post(routes, V2_ROUTES.replace, { project: wProj, id: wId, spec: W_SPEC })
  eq(wWrite.status, 200, 'W3 带 page.state + 下划线 + 别名的整页写 → 200')
  {
    const d = json(readText(wFile)) || {}
    eqJson(d.state, { conn: 'public', relay: 'ts', bot: 'qq' }, 'W4 page.state 原样落盘（键顺序都不变）')
    const wk = ((d.root || {}).children) || []
    eq((wk[0] || {}).underline, true, 'W5 text.underline 落盘')
    eq((wk[0] || {}).underlineColor, '#cfd4da', 'W6 text.underlineColor 落盘')
    eq((wk[0] || {}).underlineThickness, 1, 'W7 text.underlineThickness 落盘')
    eq((wk[1] || {}).textDecoration, 'line-through', 'W8 text.textDecoration 落盘')
    eq((wk[2] || {}).fontSize, 15, 'W9 badge.fontSize 落盘')
    eq((wk[3] || {}).borderWidth, 2, 'W10 divider.borderWidth 落盘')
    // 落盘数据直接交给渲染器：CSS 真出得来
    const wHtml = UI.renderScreen({ screen: 'p', root: d.root }).html
    ok(wHtml.indexOf('text-decoration:underline') >= 0, 'W11 落盘数据交给渲染器 → text-decoration:underline')
    ok(wHtml.indexOf('text-decoration-color:#cfd4da') >= 0 && wHtml.indexOf('text-decoration-thickness:1px') >= 0,
      'W12 下划线颜色 / 厚度渲染正确')
    ok(wHtml.indexOf('height:15px') >= 0, 'W13 badge.fontSize 落盘后渲染成 15px 高')
    ok(wHtml.indexOf('height:2px') >= 0, 'W14 divider.borderWidth 落盘后渲染成 2px 高')
  }
  {
    // GET 宽松读：state 与节点新字段都不能被丢掉
    const wGet = await post(routes, V2_ROUTES.get, { project: wProj, id: wId })
    eq(wGet.status, 200, 'W15 GET 带 state 的页 → 200')
    eqJson((wGet.json.page || {}).state, { conn: 'public', relay: 'ts', bot: 'qq' }, 'W16 GET 读回 page.state 一致')
    const wg = (((wGet.json.page || {}).root || {}).children) || []
    eq((wg[0] || {}).underline, true, 'W17 GET 读回 text.underline')
    eq((wg[1] || {}).textDecoration, 'line-through', 'W18 GET 读回 text.textDecoration')
    eq((wg[2] || {}).fontSize, 15, 'W19 GET 读回 badge.fontSize')
    eq((wg[3] || {}).borderWidth, 2, 'W20 GET 读回 divider.borderWidth')
  }
  {
    // 老页面不凭空多 state；patch 之后 state 仍原样保留（不被重建丢字段）
    const wOld = await post(routes, V2_ROUTES.get, { project: v4Proj, id: 'p-legacy4' })
    eq(wOld.status, 200, 'W21 老页面 GET 仍 200（page.state 不把老页面判死）')
    ok(Object.prototype.hasOwnProperty.call(wOld.json.page || {}, 'state') === false,
      'W22 老页面没有 state 字段（不凭空补一个）')
    const wPatch = await post(routes, V2_ROUTES.patch, {
      project: wProj, id: wId, ops: [{ path: 'root.children[0].underlineColor', value: '#aabbcc' }]
    })
    eq(wPatch.status, 200, 'W23 patch 改下划线颜色 → 200')
    eqJson((json(readText(wFile)) || {}).state, { conn: 'public', relay: 'ts', bot: 'qq' },
      'W24 patch 之后 page.state 仍原样保留')
  }
  {
    // 校验：非字符串 / 超 50 组 / 键值超 40 字 → 400 + path 精确 + 文件一个字节不动
    const before = readText(wFile)
    function badW(mutate, pathExpect, msg) {
      return (async function () {
        const spec = JSON.parse(JSON.stringify(W_SPEC))
        mutate(spec)
        const r = await post(routes, V2_ROUTES.replace, { project: wProj, id: wId, spec: spec })
        eq(r.status, 400, msg + ' → 400')
        ok(!!(r.json && r.json.path) && String(r.json.path).indexOf(pathExpect) >= 0,
          msg + ' → path 指向 ' + pathExpect + '（实际 ' + (r.json && r.json.path) + '）')
        eq(readText(wFile), before, msg + ' → 页面文件一个字节都没动')
        return r
      })()
    }
    const wLongKey = 'x'.repeat(41)
    const wLongVal = 'y'.repeat(41)
    const wTooMany = {}
    for (let i = 0; i < 51; i++) wTooMany['g' + i] = 'v'
    await (async function () {
      const spec = JSON.parse(JSON.stringify(W_SPEC))
      spec.state = 'conn=public'
      const r = await post(routes, V2_ROUTES.replace, { project: wProj, id: wId, spec: spec })
      eq(r.status, 400, 'W25 state 不是对象（字符串） → 400')
      ok(String(r.json && r.json.error || '').indexOf('state') >= 0, 'W26 state 不是对象的 error 点名 state')
      eq(readText(wFile), before, 'W27 state 不是对象 → 文件没动')
      return r
    })()
    await badW(function (s) { s.state.conn = 123 }, 'state.conn', 'W28 state 的值不是字符串（123）')
    await badW(function (s) { s.state.relay = null }, 'state.relay', 'W29 state 的值是 null（不是字符串）')
    await badW(function (s) { s.state[wLongKey] = 'v' }, 'state.' + wLongKey, 'W30 state 的组名超长（>40 字）')
    await badW(function (s) { s.state.bot = wLongVal }, 'state.bot', 'W31 state 的值超长（>40 字）')
    await badW(function (s) { s.state = wTooMany }, 'state', 'W32 state 超过 50 组')
    await badW(function (s) { s.state = [] }, 'state', 'W33 state 是数组（不是对象）')
    await badW(function (s) { s.state = { '': 'v' } }, 'state', 'W34 state 的组名为空')
    await badW(function (s) { s.root.children[2].underline = true }, 'root.children[2].underline',
      'W34b badge 写 underline 字段（下划线只对 text 生效）→ 400')
  }
  {
    // 边界值合法：50 组 / 键 40 字 / 值 40 字都收；直接调 validatePage 复核
    const edge = {}
    for (let i = 0; i < 50; i++) edge['g' + i] = 'v'.repeat(40)
    const wEdge = await (async function () {
      const spec = JSON.parse(JSON.stringify(W_SPEC))
      spec.state = edge
      return post(routes, V2_ROUTES.replace, { project: wProj, id: wId, spec: spec })
    })()
    eq(wEdge.status, 200, 'W35 state 正好 50 组、值 40 字 → 200')
    eqJson((json(readText(wFile)) || {}).state, edge, 'W36 边界态 state 原样落盘')
    const edgeKey = {}
    edgeKey['k'.repeat(40)] = 'v'
    const wEdgeKey = await (async function () {
      const spec = JSON.parse(JSON.stringify(W_SPEC))
      spec.state = edgeKey
      return post(routes, V2_ROUTES.replace, { project: wProj, id: wId, spec: spec })
    })()
    eq(wEdgeKey.status, 200, 'W37 state 的键正好 40 字 → 200')
    const pageNow = JSON.parse(readText(wFile))
    const okPage = api.validatePage(JSON.parse(JSON.stringify(pageNow)))
    ok(okPage.ok === true, 'W38 validatePage 接受带 state 的页面（严格模式）')
    const bad1 = JSON.parse(JSON.stringify(pageNow)); bad1.state = { conn: 1 }
    const bv1 = api.validatePage(bad1)
    ok(bv1.ok === false && String(bv1.path).indexOf('state.conn') >= 0,
      'W39 validatePage 拒绝非字符串值并点名 state.conn（实际 ' + (bv1 && bv1.path) + '）')
    ok(String(bv1.error || '').indexOf('字符串') >= 0, 'W40 非字符串值的报错说明「必须是字符串」')
    const bad2 = JSON.parse(JSON.stringify(pageNow)); bad2.state = { k: 'v'.repeat(41) }
    const bv2 = api.validatePage(bad2)
    ok(bv2.ok === false && String(bv2.error || '').indexOf('40') >= 0,
      'W41 validatePage 拒绝超 40 字的值（报错含上限 40）')
    const bad3 = JSON.parse(JSON.stringify(pageNow))
    bad3.state = {}; for (let i = 0; i < 51; i++) bad3.state['g' + i] = 'v'
    const bv3 = api.validatePage(bad3)
    ok(bv3.ok === false && String(bv3.error || '').indexOf('50') >= 0,
      'W42 validatePage 拒绝超过 50 组（报错含上限 50）')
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
