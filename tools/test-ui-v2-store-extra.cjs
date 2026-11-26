#!/usr/bin/env node
// UI 话布 v2 · 补功能回归（2026-11-26）
//   node tools/test-ui-v2-store-extra.cjs
//
// 规范真源：docs/UI-V2-DATA.md；被测：src/features/ui-canvas/40-store.js 的**追加**三条接口
//   （旧接口由 tools/test-ui-v2-store.cjs 守着，本文件只测新东西，避免动那份大文件）
//
// 覆盖：
//   A 路由：POST /project/rename、/project/delete、/page/duplicate 注册；只收 POST；旧路由仍在
//   B 项目重命名：目录名 + project.json.name 同步、项目 id 不变、页面仍可读、旧目录消失、
//                 project.json 写前备份、同名无副作用；重名 409 / 非法名 400 / 不存在 404；
//                 任何失败后 ui-projects 逐字节不变（先校验再动盘）
//   C 项目删除：整目录移进 ui-projects/.trash/<名>.<YYYYMMDD-HHmmss>/、原目录消失、文件逐字节
//                 保留（可人工恢复）；/projects 不再列出且 .trash/.隐藏目录永不被当项目；
//                 404/400；同名项目删两次两份都在（同秒也不覆盖）
//   D 页面复制：新 id/名字/时间、插在原页**后面**（order 断言）、深拷贝互不影响、custom name、
//                 重名 409、404/400、旧字段页 400、超长页名截断、不在 order 里的页也能定位
//   E 真 HTTP 冒烟：三条接口各走一次真实 http server（打印请求 / 状态 / 响应体）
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
function ne(a, b, m) { ok(a !== b, m + '（两值都是 ' + JSON.stringify(a) + '）') }
function okRe(re, s, m) { ok(typeof s === 'string' && re.test(s), m + '（实际 ' + JSON.stringify(s) + '）') }
function section(t) { console.log('\n── ' + t + ' ──') }
function keysOf(o) { return Object.keys(o || {}).sort().join(',') }
function json(s) { try { return JSON.parse(s) } catch (_) { return null } }
function readText(p) { try { return fs.readFileSync(p, 'utf8') } catch (_) { return null } }
function listDir(p) { try { return fs.readdirSync(p).sort() } catch (_) { return [] } }
function exists(p) { try { return fs.existsSync(p) } catch (_) { return false } }
function dirOf(p) {
  try { return fs.statSync(p).isDirectory() } catch (_) { return false }
}

// 目录树的「内容快照」：相对路径 + 文件文本（时间戳会因 rename 变，只比内容）
function snapshotTree(root) {
  const out = []
  ;(function walk(d) {
    for (const name of listDir(d)) {
      const full = path.join(d, name)
      if (dirOf(full)) walk(full)
      else out.push({ rel: path.relative(root, full).split(path.sep).join('/'), text: readText(full) })
    }
  })(root)
  out.sort(function (a, b) { return a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0 })
  return out
}

// 与 tools/test-ui-v2-store.cjs 同一办法：真实宿主源码拼成一个闭包，new Function 执行
function loadHostFeature(docsPath, projectsPath) {
  const need = ['00-bind.js', '10-save.js', '15-project-name.js', '40-store.js']
  const missing = need.filter(function (f) { return !exists(path.join(ROOT, HOST_DIR, f)) })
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
  copyName: typeof uiStoreCopyName === 'function' ? uiStoreCopyName : null,
  trashStamp: typeof uiStoreTrashStamp === 'function' ? uiStoreTrashStamp : null
}
`
  const safeSrc = src.replace(/import\.meta\.url/g, JSON.stringify('file:///stub/dist/host.js'))
  const api = new Function('ctx', 'k', 'nodefs', 'path', 'console', 'process', safeSrc)(ctx, k, fs, path, console, process)
  if (!api || !api.initUiStoreHttp) throw new Error('40-store.js 没有导出 initUiStoreHttp')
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
function call(routes, routePath, body) { return invokeRoute(routes, routePath, routePath, 'POST', body) }
function get(routes, routePath, query) {
  return invokeRoute(routes, routePath, routePath + (query ? '?' + query : ''), 'GET')
}
function enc(s) { return encodeURIComponent(s) }

// ══════════════════════════════════════════════════════════════════════
async function main() {
  console.log('\n══ UI 话布 v2 · 补功能（项目重命名 / 删除进回收站 / 页面复制）══')

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv-ui-v2-extra-'))
  const docsDir = path.join(base, 'canvas-docs')
  const projectsRoot = path.join(base, 'ui-projects')
  fs.mkdirSync(docsDir, { recursive: true })
  fs.mkdirSync(projectsRoot, { recursive: true })

  const host = loadHostFeature(docsDir, projectsRoot)
  const routes = host.routes
  const api = host.api
  const projectDirOf = function (name) { return path.join(projectsRoot, name) }
  const projectFileOf = function (name) { return path.join(projectDirOf(name), 'project.json') }
  const pagesDirOf = function (name) { return path.join(projectDirOf(name), 'pages') }
  const pageFileOf = function (name, id) { return path.join(pagesDirOf(name), id + '.json') }
  const backupDirOf = function (name) { return path.join(projectDirOf(name), '.backup') }
  const trashRoot = path.join(projectsRoot, '.trash')
  const NEW = {
    rename: V2 + '/project/rename',
    del: V2 + '/project/delete',
    dup: V2 + '/page/duplicate',
  }
  const OLD = ['/ping', '/projects', '/project', '/pages', '/page/get', '/page/create',
    '/page/patch', '/page/replace', '/page/rename', '/page/delete', '/page/reorder', '/export']

  // ── A 路由注册 / 方法守卫 ──────────────────────────────────────────
  section('A 路由：三条新接口注册 + 只收 POST；旧路由一个不少')
  for (const key of Object.keys(NEW)) ok(typeof routes[NEW[key]] === 'function', '注册了 ' + NEW[key])
  OLD.forEach(function (s) { ok(typeof routes[V2 + s] === 'function', '旧路由仍在：' + s) })
  for (const key of Object.keys(NEW)) {
    const bad = await get(routes, NEW[key], '')
    eq(bad.status, 405, key + ' 只收 POST（GET → 405）')
  }

  // ── B 项目重命名 ───────────────────────────────────────────────────
  section('B 项目重命名：目录名 + project.json.name 同步、页面仍可读、失败不动盘')
  eq((await call(routes, V2 + '/project', { name: '甲项目', size: [420, 860], platform: 'ios' })).status, 200,
    '准备：建「甲项目」→ 200')
  eq((await call(routes, V2 + '/project', { name: '乙项目' })).status, 200, '准备：建「乙项目」（重名 409 的靶子）')
  const pa = (await call(routes, V2 + '/page/create', { project: '甲项目', name: '首页' })).json.page
  const pb = (await call(routes, V2 + '/page/create', { project: '甲项目', name: '设置页' })).json.page
  ok(!!pa && !!pb, '准备：甲项目里建两页')
  const oldPj = json(readText(projectFileOf('甲项目')))
  const oldPjText = readText(projectFileOf('甲项目'))
  const paTextBefore = readText(pageFileOf('甲项目', pa.id))
  const pbTextBefore = readText(pageFileOf('甲项目', pb.id))
  const oldProjectId = oldPj.id

  const renamed = await call(routes, NEW.rename, { project: '甲项目', name: '甲项目-改' })
  eq(renamed.status, 200, 'POST /project/rename → 200')
  eq(keysOf(renamed.json), 'ok,project,projectMeta,rev', '响应形状 = {ok,project,projectMeta,rev}')
  eq(renamed.json && renamed.json.project, '甲项目-改', '响应 project = 新名')
  eq(renamed.json && renamed.json.projectMeta && renamed.json.projectMeta.name, '甲项目-改',
    'projectMeta.name = 新名')
  eq(renamed.json && renamed.json.projectMeta && renamed.json.projectMeta.id, oldProjectId,
    '项目 id 不变（重命名不是新建项目）')
  eq(JSON.stringify(renamed.json && renamed.json.projectMeta && renamed.json.projectMeta.size),
    JSON.stringify(oldPj.size), 'projectMeta.size 保留')
  ok(String(renamed.json && renamed.json.projectMeta && renamed.json.projectMeta.updatedAt)
    >= String(oldPj.updatedAt), 'projectMeta.updatedAt 已刷新（' + (renamed.json.projectMeta && renamed.json.projectMeta.updatedAt) + '）')
  ok(!exists(projectDirOf('甲项目')), '旧目录「甲项目」已消失')
  ok(dirOf(projectDirOf('甲项目-改')), '新目录「甲项目-改」已存在')
  const pjNewText = readText(projectFileOf('甲项目-改'))
  const pjNew = json(pjNewText)
  eq(pjNew && pjNew.name, '甲项目-改', '磁盘 project.json.name = 新名（两处一致）')
  eq(pjNew && pjNew.id, oldProjectId, '磁盘 project.json.id 不变')
  eq(JSON.stringify(pjNew && pjNew.order), JSON.stringify([pa.id, pb.id]), 'order 原样保留')
  eq(api.uiSaveRev(readText(projectFileOf('甲项目-改'))), renamed.json.rev, 'rev = uiSaveRev(新 project.json)')
  eq(readText(pageFileOf('甲项目-改', pa.id)), paTextBefore, '页面文件随目录整体搬家、逐字节不变（首页）')
  eq(readText(pageFileOf('甲项目-改', pb.id)), pbTextBefore, '页面文件随目录整体搬家、逐字节不变（设置页）')
  const listAfterRename = await call(routes, V2 + '/pages', { project: '甲项目-改' })
  eq(JSON.stringify((listAfterRename.json.pages || []).map(function (p) { return p.id })), JSON.stringify([pa.id, pb.id]),
    '/pages 在新项目名下仍按 order 返回两页')
  eq((await call(routes, V2 + '/page/get', { project: '甲项目-改', id: pa.id })).json.page.name, '首页',
    '/page/get 在新项目名下仍能读页')
  const renamedProjectBaks = listDir(backupDirOf('甲项目-改')).filter(function (f) { return f.indexOf('project.') === 0 })
  ok(renamedProjectBaks.length >= 1, '改名前的 project.json 备份在 .backup 里（' + renamedProjectBaks.length + ' 份）')
  ok(readText(path.join(backupDirOf('甲项目-改'), renamedProjectBaks[0])).indexOf('"甲项目"') >= 0,
    '那份备份内容是改名前的 project.json（name = 甲项目）')
  const projectsAfterRename = await get(routes, V2 + '/projects')
  const namesAfterRename = (projectsAfterRename.json.projects || []).map(function (p) { return p.name })
  ok(namesAfterRename.indexOf('甲项目-改') >= 0, '/projects 里出现新名')
  ok(namesAfterRename.indexOf('甲项目') < 0, '/projects 里不再出现旧名')
  const rowAfterRename = (projectsAfterRename.json.projects || []).filter(function (p) { return p.name === '甲项目-改' })[0]
  eq(rowAfterRename && rowAfterRename.pages, 2, '改名后项目行 pages 仍为 2')

  // 改成同名 = 无操作（rev 不变、不写盘、不留备份）
  const bakCountBeforeSame = listDir(backupDirOf('甲项目-改')).length
  const sameName = await call(routes, NEW.rename, { project: '甲项目-改', name: '甲项目-改' })
  eq(sameName.status, 200, '改成同名 → 200（幂等）')
  eq(sameName.json && sameName.json.rev, renamed.json.rev, '同名重命名不改内容（rev 相同）')
  eq(listDir(backupDirOf('甲项目-改')).length, bakCountBeforeSame, '同名重命名不写盘、不留备份')

  // 失败路径：全都不得动盘
  const snapshotBeforeFail = snapshotTree(projectsRoot)
  const otherPjText = readText(projectFileOf('乙项目'))
  const conflict = await call(routes, NEW.rename, { project: '甲项目-改', name: '乙项目' })
  eq(conflict.status, 409, '改成已存在的项目名 → 409')
  eq(conflict.json && conflict.json.ok, false, '409 ok=false')
  eq(conflict.json && conflict.json.error, '项目已存在', '409 error="项目已存在"')
  ok(dirOf(projectDirOf('甲项目-改')) && dirOf(projectDirOf('乙项目')), '409 后两个目录都还在')
  eq(readText(projectFileOf('甲项目-改')), pjNewText, '409 后源项目 project.json 未动')
  eq(readText(projectFileOf('乙项目')), otherPjText, '409 后目标项目 project.json 未动')

  const badNames = ['', '   ', '..', '../evil', 'a/b', 'a\\b', '.hidden', 'x'.repeat(61), 'CON', 'a:b', 'trail.']
  for (const bad of badNames) {
    const r = await call(routes, NEW.rename, { project: '甲项目-改', name: bad })
    eq(r.status, 400, '非法新名 ' + JSON.stringify(bad) + ' → 400')
    ok(r.json && r.json.ok === false && typeof r.json.error === 'string' && r.json.error.length > 0,
      '非法新名 ' + JSON.stringify(bad) + ' 有中文原因')
  }
  eq((await call(routes, NEW.rename, { project: '甲项目-改' })).status, 400, '缺 name 字段 → 400')
  eq((await call(routes, NEW.rename, { project: '甲项目-改', name: 123 })).status, 400, 'name 不是字符串 → 400')
  eq((await call(routes, NEW.rename, { project: '../evil', name: 'x' })).status, 400, 'project 路径穿越 → 400')
  eq((await call(routes, NEW.rename, { project: '不存在项目', name: 'x' })).status, 404, '项目不存在 → 404')
  eq((await call(routes, NEW.rename, {})).status, 400, '空 body → 400')
  ok(!exists(path.join(base, 'evil')), '路径穿越没在 ui-projects 之外建出目录')
  eq(JSON.stringify(snapshotTree(projectsRoot)), JSON.stringify(snapshotBeforeFail),
    '所有失败的重命名之后 ui-projects 逐字节不变（先校验再动盘）')

  // ── C 项目删除（回收站）──────────────────────────────────────────
  section('C 项目删除：整目录移入 .trash（不硬删、可人工恢复）')
  eq((await call(routes, V2 + '/project', { name: '废项目' })).status, 200, '准备：建「废项目」')
  const dp = (await call(routes, V2 + '/page/create', { project: '废项目', name: '要删的页' })).json.page
  eq((await call(routes, V2 + '/page/patch', {
    project: '废项目', id: dp.id, ops: [{ path: 'root.children[0].text', value: '回收站里也要留着' }],
  })).status, 200, '准备：改一页（顺便产生 .backup）')
  const pagesInTrashBefore = listDir(pagesDirOf('废项目'))
  const backupsBeforeDelete = listDir(backupDirOf('废项目')).map(function (f) { return f })
  const projectFilesBeforeDelete = snapshotTree(projectDirOf('废项目'))

  const deleted = await call(routes, NEW.del, { project: '废项目' })
  eq(deleted.status, 200, 'POST /project/delete → 200')
  eq(keysOf(deleted.json), 'ok,project,trashedTo', '响应形状 = {ok,project,trashedTo}')
  eq(deleted.json && deleted.json.project, '废项目', '响应 project = 被删项目名')
  okRe(/^ui-projects\/\.trash\/废项目\.\d{8}-\d{6}(-\d+)?$/, deleted.json && deleted.json.trashedTo,
    'trashedTo 是相对路径 ui-projects/.trash/<项目名>.<YYYYMMDD-HHmmss>')
  const trashName = path.basename(String(deleted.json.trashedTo).split('/').join(path.sep))
  const trashedDir = path.join(trashRoot, trashName)
  ok(dirOf(trashedDir), '回收站目录真的存在：' + path.relative(base, trashedDir).split(path.sep).join('/'))
  ok(!exists(projectDirOf('废项目')), '原项目目录已消失')
  ok(!exists(projectFileOf('废项目')), '原 project.json 已消失（不是原地硬删：内容都搬进回收站了）')
  eq(JSON.stringify(snapshotTree(trashedDir)), JSON.stringify(projectFilesBeforeDelete),
    '回收站里的文件与删除前逐字节一致（project.json / pages / .backup 全在）')
  eq(JSON.stringify(listDir(path.join(trashedDir, 'pages'))), JSON.stringify(pagesInTrashBefore),
    '页面文件都在回收站 pages/ 里')
  eq(JSON.stringify(listDir(path.join(trashedDir, '.backup'))), JSON.stringify(backupsBeforeDelete),
    '.backup 也在回收站里')
  eq(json(readText(path.join(trashedDir, 'project.json'))).name, '废项目', '回收站里的 project.json 仍是原项目名')
  eq(json(readText(path.join(trashedDir, 'pages', dp.id + '.json'))).root.children[0].text, '回收站里也要留着',
    '删除前那次修改也留在回收站页面里')

  const listAfterDelete = await get(routes, V2 + '/projects')
  const namesAfterDelete = (listAfterDelete.json.projects || []).map(function (p) { return p.name })
  ok(namesAfterDelete.indexOf('废项目') < 0, '/projects 不再列出已删项目')
  ok(namesAfterDelete.indexOf('.trash') < 0, '/projects 不把 .trash 当项目')
  ok(namesAfterDelete.every(function (n) { return n.charAt(0) !== '.' }), '/projects 不列出任何 . 开头的目录')
  // 手工造一个「看着合法」的隐藏项目：列表也必须跳过
  const hiddenDir = path.join(projectsRoot, '.隐藏项目')
  fs.mkdirSync(path.join(hiddenDir, 'pages'), { recursive: true })
  fs.writeFileSync(path.join(hiddenDir, 'project.json'), JSON.stringify({
    version: 2, id: 'pj-hidden01', name: '.隐藏项目', size: [400, 900], platform: 'web',
    createdAt: '2026-11-25T10:00:00.000+08:00', updatedAt: '2026-11-25T10:00:00.000+08:00', order: [],
  }, null, 2), 'utf8')
  const listWithHidden = await get(routes, V2 + '/projects')
  ok((listWithHidden.json.projects || []).every(function (p) { return p.name !== '.隐藏项目' }),
    '.隐藏项目 这种手造隐藏目录也不出现在 /projects')

  eq((await call(routes, NEW.del, { project: '废项目' })).status, 404, '重复删除（项目已不在）→ 404')
  eq((await call(routes, NEW.del, { project: '从未存在' })).status, 404, '删不存在的项目 → 404')
  eq((await call(routes, NEW.del, {})).status, 400, '空 body → 400')
  eq((await call(routes, NEW.del, { project: '' })).status, 400, 'project 为空 → 400（默认/空项目不可删）')
  eq((await call(routes, NEW.del, { project: '   ' })).status, 400, 'project 全空格 → 400')
  eq((await call(routes, NEW.del, { project: null })).status, 400, 'project 为 null → 400')
  eq((await call(routes, NEW.del, { project: 123 })).status, 400, 'project 非字符串 → 400')
  eq((await call(routes, NEW.del, { project: '../evil' })).status, 400, 'project 路径穿越 → 400')
  eq((await call(routes, NEW.del, { project: 'a/b' })).status, 400, 'project 带斜杠 → 400')
  eq((await call(routes, NEW.del, { project: '.trash' })).status, 400, '.trash 不能被当成项目删除 → 400')
  eq((await call(routes, NEW.del, { project: '.隐藏项目' })).status, 400, '隐藏项目（. 开头）不能被当项目操作 → 400')
  eq((await call(routes, NEW.del, { project: 'x'.repeat(61) })).status, 400, '超长项目名 → 400')
  ok(!exists(path.join(base, 'evil')), '删除的路径穿越没在 ui-projects 之外动任何东西')
  eq((await call(routes, V2 + '/pages', { project: '.trash' })).status, 400, '/pages 也不把 .trash 当项目')

  // 同名项目删两次：同一秒也不能互相覆盖
  eq((await call(routes, V2 + '/project', { name: '废项目' })).status, 200, '再建同名「废项目」→ 200（旧目录已搬走）')
  const deletedAgain = await call(routes, NEW.del, { project: '废项目' })
  eq(deletedAgain.status, 200, '再删一次同名项目 → 200')
  const trashEntries = listDir(trashRoot).filter(function (n) { return n.indexOf('废项目.') === 0 })
  eq(trashEntries.length, 2, '回收站里同名项目的两份都在（同秒删也不覆盖）')
  ok(trashEntries[0] !== trashEntries[1], '两份回收站目录名不同')
  ok(trashEntries.every(function (n) { return /^废项目\.\d{8}-\d{6}(-\d+)?$/.test(n) }),
    '回收站目录名格式 = <项目名>.<YYYYMMDD-HHmmss>[-n]')
  console.log('  [回收站] ' + path.relative(base, trashedDir).split(path.sep).join('/') + '/ 结构：')
  snapshotTree(trashedDir).forEach(function (f) {
    console.log('    ' + f.rel + '  (' + Buffer.byteLength(String(f.text), 'utf8') + ' bytes)')
  })

  // ── D 页面复制 ─────────────────────────────────────────────────────
  section('D 页面复制：新 id/名/时间、插原页后面、深拷贝、order')
  eq((await call(routes, V2 + '/project', { name: '复制项目' })).status, 200, '准备：建「复制项目」')
  const da = (await call(routes, V2 + '/page/create', { project: '复制项目', name: '首页' })).json.page
  const db = (await call(routes, V2 + '/page/create', { project: '复制项目', name: '设置页' })).json.page
  const dc = (await call(routes, V2 + '/page/create', { project: '复制项目', name: '末页' })).json.page
  eq((await call(routes, V2 + '/page/patch', {
    project: '复制项目', id: da.id, ops: [{ path: 'root.children[0].text', value: '首页正文' }],
  })).status, 200, '准备：给首页写点内容')
  eq((await call(routes, V2 + '/page/patch', {
    project: '复制项目', id: db.id, ops: [{ path: 'root.children[0].text', value: '设置页正文' }],
  })).status, 200, '准备：给设置页写点内容')
  const daTextBefore = readText(pageFileOf('复制项目', da.id))
  const dbTextBefore = readText(pageFileOf('复制项目', db.id))
  const dbRootBefore = JSON.stringify(json(dbTextBefore).root)
  const orderBeforeDup = json(readText(projectFileOf('复制项目'))).order
  eq(JSON.stringify(orderBeforeDup), JSON.stringify([da.id, db.id, dc.id]), '准备：order = [首页, 设置页, 末页]')

  const dup1 = await call(routes, NEW.dup, { project: '复制项目', id: db.id })
  eq(dup1.status, 200, 'POST /page/duplicate → 200')
  eq(keysOf(dup1.json), 'ok,page,rev', '响应形状 = {ok,page,rev}')
  const dd1 = dup1.json && dup1.json.page
  okRe(/^p-[0-9a-z]{8}$/, dd1 && dd1.id, '副本 id 形如 p- + 8 位 base36（' + (dd1 && dd1.id) + '）')
  ok([da.id, db.id, dc.id].indexOf(dd1 && dd1.id) < 0, '副本 id 与现有页面都不同')
  eq(dd1 && dd1.name, '设置页 副本', '默认名 = <原名> 副本')
  eq(dd1 && dd1.version, 2, '副本 version = 2')
  eq(JSON.stringify(dd1 && dd1.root), dbRootBefore, 'root 内容深拷贝一致')
  eq(JSON.stringify(dd1 && dd1.size), JSON.stringify(db.size), 'size 保留')
  eq(JSON.stringify(dd1 && dd1.platform), JSON.stringify(db.platform), 'platform 保留')
  eq(dd1 && dd1.paper, db.paper, 'paper 保留')
  eq(JSON.stringify(dd1 && dd1.notes), JSON.stringify(db.notes), 'notes 保留')
  eq(dd1 && dd1.createdAt, dd1 && dd1.updatedAt, '副本 createdAt = updatedAt')
  ne(dd1 && dd1.createdAt, db.createdAt, '副本 createdAt 是新时间（不是原页的）')
  ne(dd1 && dd1.createdAt, db.updatedAt, '副本 createdAt 是新时间（不是原页 updatedAt）')
  const dd1File = pageFileOf('复制项目', dd1.id)
  ok(exists(dd1File), '副本已落盘 pages/' + dd1.id + '.json')
  eq(json(readText(dd1File)).id, dd1.id, '副本文件里的 id = 路由生成的新 id')
  eq(api.uiSaveRev(readText(dd1File)), dup1.json.rev, 'rev = uiSaveRev(副本文件)')
  eq(JSON.stringify(json(readText(projectFileOf('复制项目'))).order),
    JSON.stringify([da.id, db.id, dd1.id, dc.id]), 'order：副本插在原页**后面**（不是末尾）')
  const listAfterDup = await call(routes, V2 + '/pages', { project: '复制项目' })
  eq(JSON.stringify((listAfterDup.json.pages || []).map(function (p) { return p.id })),
    JSON.stringify([da.id, db.id, dd1.id, dc.id]), '/pages 按新 order 返回')
  eq(readText(pageFileOf('复制项目', db.id)), dbTextBefore, '原件一个字节没动')
  eq(readText(pageFileOf('复制项目', da.id)), daTextBefore, '别的页也没被动')
  console.log('  [顺序] 复制「设置页」前 order = ' + JSON.stringify([da.id, db.id, dc.id]))
  console.log('  [顺序] 复制「设置页」后 order = ' + JSON.stringify([da.id, db.id, dd1.id, dc.id]))

  // 深拷贝：改副本不影响原件
  eq((await call(routes, V2 + '/page/patch', {
    project: '复制项目', id: dd1.id, ops: [{ path: 'root.children[0].text', value: '副本自己改的' }],
  })).status, 200, '改副本内容 → 200')
  eq(json(readText(pageFileOf('复制项目', db.id))).root.children[0].text, '设置页正文',
    '改副本后原件内容不变（深拷贝，不是共享引用）')
  eq(json(readText(dd1File)).root.children[0].text, '副本自己改的', '副本自己的文件变了')

  // 再复制一次：默认名加 2，仍插在原页后面
  const dup2 = await call(routes, NEW.dup, { project: '复制项目', id: db.id })
  eq(dup2.status, 200, '再复制一次设置页 → 200')
  eq(dup2.json && dup2.json.page && dup2.json.page.name, '设置页 副本 2', '重名时默认名加 2')
  eq(JSON.stringify(json(readText(projectFileOf('复制项目'))).order),
    JSON.stringify([da.id, db.id, dup2.json.page.id, dd1.id, dc.id]), '第二次复制仍紧插在原页后面')

  // 自定义名 + 插在原页后面（末页之后）
  const dup3 = await call(routes, NEW.dup, { project: '复制项目', id: dc.id, name: '末页-自定义副本' })
  eq(dup3.status, 200, '带自定义 name 复制 → 200')
  eq(dup3.json && dup3.json.page && dup3.json.page.name, '末页-自定义副本', '自定义副本名生效')
  eq(JSON.stringify(json(readText(projectFileOf('复制项目'))).order),
    JSON.stringify([da.id, db.id, dup2.json.page.id, dd1.id, dc.id, dup3.json.page.id]),
    '复制末页时插在末页后面（末尾）')
  eq((await call(routes, NEW.dup, { project: '复制项目', id: dc.id, name: '首页' })).status, 409,
    '自定义名撞已有页名 → 409')
  ok((await call(routes, NEW.dup, { project: '复制项目', id: dc.id, name: '' })).json.error.length > 0,
    '自定义空名 → 400 且有原因')
  eq((await call(routes, NEW.dup, { project: '复制项目', id: dc.id, name: '' })).status, 400, '自定义空名 → 400')
  eq((await call(routes, NEW.dup, { project: '复制项目', id: dc.id, name: 'x'.repeat(81) })).status, 400,
    '自定义名超 80 字 → 400')
  eq((await call(routes, NEW.dup, { project: '复制项目', id: dc.id, name: '带\n换行' })).status, 400,
    '自定义名含控制字符 → 400')

  // 非法输入
  eq((await call(routes, NEW.dup, {})).status, 400, '空 body → 400')
  eq((await call(routes, NEW.dup, { project: '复制项目' })).status, 400, '缺 id → 400')
  eq((await call(routes, NEW.dup, { project: '复制项目', id: '../evil' })).status, 400, 'id 路径穿越 → 400')
  eq((await call(routes, NEW.dup, { project: '复制项目', id: 'p-abc' })).status, 400, 'id 格式不对 → 400')
  eq((await call(routes, NEW.dup, { project: '复制项目', id: 'p-zzzzzzzz' })).status, 404, '页不存在 → 404')
  eq((await call(routes, NEW.dup, { project: '不存在项目', id: db.id })).status, 404, '项目不存在 → 404')
  eq((await call(routes, NEW.dup, { project: '复制项目', id: pa.id })).status, 404, '别的项目的页面 id → 404')
  ok(!exists(path.join(base, 'evil')), '复制的路径穿越没在 ui-projects 之外建出目录')

  // 旧字段页：读能读，复制要按写盘规则拒绝（与 replace/patch 同一条严格校验）
  const legacyId = 'p-legacy01'
  const legacyPage = {
    version: 2, id: legacyId, name: '老页', size: null, platform: null, paper: 'light', notes: [],
    root: { type: 'col', children: [{ type: 'input', placeholder: '用户名', label: '账号' }] },
    createdAt: '2026-11-25T10:00:00.000+08:00', updatedAt: '2026-11-25T10:00:00.000+08:00',
  }
  fs.writeFileSync(pageFileOf('复制项目', legacyId), JSON.stringify(legacyPage, null, 2), 'utf8')
  const filesBeforeLegacy = listDir(pagesDirOf('复制项目'))
  const legacyDup = await call(routes, NEW.dup, { project: '复制项目', id: legacyId })
  eq(legacyDup.status, 400, '复制带历史字段的迁移页 → 400（写盘前严格 schema 校验）')
  eq(legacyDup.json && legacyDup.json.path, 'root.children[0].placeholder', '400 的 path 精确指到历史字段')
  eq(JSON.stringify(listDir(pagesDirOf('复制项目'))), JSON.stringify(filesBeforeLegacy),
    '失败时没留下半截副本文件')

  // 不在 order 里的页也能定位（有效顺序 = order + 未列出的按 id 字典序）
  const manualId = 'p-manual01'
  const manualPage = {
    version: 2, id: manualId, name: '游离页', size: null, platform: null, paper: 'light', notes: [],
    root: { type: 'col', id: 'root', children: [{ type: 'text', id: 't1', text: '游离' }] },
    createdAt: '2026-11-25T10:00:00.000+08:00', updatedAt: '2026-11-25T10:00:00.000+08:00',
  }
  fs.writeFileSync(pageFileOf('复制项目', manualId), JSON.stringify(manualPage, null, 2), 'utf8')
  const effBefore = json(readText(projectFileOf('复制项目'))).order.concat([legacyId, manualId].sort())
  const dupManual = await call(routes, NEW.dup, { project: '复制项目', id: manualId })
  eq(dupManual.status, 200, '复制不在 order 里的页 → 200')
  const effAfter = json(readText(projectFileOf('复制项目'))).order
  eq(JSON.stringify(effAfter), JSON.stringify(effBefore.concat([dupManual.json.page.id])),
    '不在 order 的页按其有效位置（末尾）插入副本，且 order 被补全')

  // 80 字页名：默认名截断后仍合法
  const longBase = '超'.repeat(80)
  const longPage = (await call(routes, V2 + '/page/create', { project: '复制项目', name: longBase })).json.page
  eq(longPage && longPage.name.length, 80, '准备：建一个 80 字页名')
  const longDup = await call(routes, NEW.dup, { project: '复制项目', id: longPage.id })
  eq(longDup.status, 200, '复制 80 字页名的页 → 200')
  const longName = String(longDup.json.page.name)
  eq(longName.length, 80, '默认副本名截断到 80 字（不越界）')
  ok(/ 副本$/.test(longName), '默认副本名仍以「 副本」结尾（实际 ' + longName.slice(-6) + '）')
  ok(longName.indexOf('超') === 0, '默认副本名保留原名开头')

  // ── E 真 HTTP 冒烟（三条接口）────────────────────────────────────
  section('E 真 HTTP 冒烟：rename / delete / duplicate 走真实 http server')
  const server = http.createServer(function (req, res) {
    let u = null
    try { u = new URL(req.url, 'http://127.0.0.1') } catch (_) {}
    const handler = u && routes[u.pathname]
    if (typeof handler !== 'function') {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end('{"ok":false,"error":"not found"}')
      return
    }
    Promise.resolve(handler(req, res)).catch(function (e) {
      try {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: String(e && e.message) }))
      } catch (_) {}
    })
  })
  await new Promise(function (resolve, reject) {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  try {
    async function hit(method, p, body) {
      const r = await fetch(origin + p, {
        method: method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const text = await r.text()
      console.log('  [真 HTTP] ' + method + ' ' + p)
      if (body !== undefined) console.log('    请求体 ' + JSON.stringify(body))
      console.log('    → ' + r.status + ' ' + text)
      return { status: r.status, json: json(text), text: text }
    }

    const sProj = await hit('POST', V2 + '/project', { name: 'HTTP冒烟补' })
    eq(sProj.status, 200, '[真 HTTP] 准备：建项目 → 200')
    const sA = (await hit('POST', V2 + '/page/create', { project: 'HTTP冒烟补', name: '冒烟页一' })).json.page
    const sB = (await hit('POST', V2 + '/page/create', { project: 'HTTP冒烟补', name: '冒烟页二' })).json.page
    ok(!!sA && !!sB, '[真 HTTP] 准备：建两页')

    const sDup = await hit('POST', V2 + '/page/duplicate', { project: 'HTTP冒烟补', id: sA.id })
    eq(sDup.status, 200, '[真 HTTP] page/duplicate → 200')
    eq(sDup.json && sDup.json.page && sDup.json.page.name, '冒烟页一 副本', '[真 HTTP] 副本默认名正确')
    eq(JSON.stringify(json(readText(projectFileOf('HTTP冒烟补'))).order),
      JSON.stringify([sA.id, sDup.json.page.id, sB.id]), '[真 HTTP] 副本插在冒烟页一后面')
    console.log('  [顺序] HTTP 冒烟复制后 order = ' + JSON.stringify(json(readText(projectFileOf('HTTP冒烟补'))).order))

    const sRen = await hit('POST', V2 + '/project/rename', { project: 'HTTP冒烟补', name: 'HTTP冒烟改名' })
    eq(sRen.status, 200, '[真 HTTP] project/rename → 200')
    eq(sRen.json && sRen.json.project, 'HTTP冒烟改名', '[真 HTTP] rename 返回新名')
    ok(dirOf(projectDirOf('HTTP冒烟改名')) && !exists(projectDirOf('HTTP冒烟补')), '[真 HTTP] 目录名已同步')
    eq((await hit('POST', V2 + '/page/get', { project: 'HTTP冒烟改名', id: sA.id })).status, 200,
      '[真 HTTP] 改名后页面仍可读 → 200')

    const sDel = await hit('POST', V2 + '/project/delete', { project: 'HTTP冒烟改名' })
    eq(sDel.status, 200, '[真 HTTP] project/delete → 200')
    okRe(/^ui-projects\/\.trash\/HTTP冒烟改名\.\d{8}-\d{6}(-\d+)?$/, sDel.json && sDel.json.trashedTo,
      '[真 HTTP] delete 返回回收站相对路径')
    ok(!exists(projectDirOf('HTTP冒烟改名')) && dirOf(path.join(trashRoot, path.basename(String(sDel.json.trashedTo).split('/').join(path.sep)))),
      '[真 HTTP] 原目录消失、回收站目录存在')
    const sList = await hit('GET', V2 + '/projects')
    eq(sList.status, 200, '[真 HTTP] GET /projects → 200')
    ok((sList.json.projects || []).every(function (p) { return p.name !== 'HTTP冒烟改名' && p.name !== '.trash' }),
      '[真 HTTP] 删除后列表里没有该项目、也没有 .trash')
  } finally {
    await new Promise(function (resolve) { server.close(resolve) })
  }

  // 收尾
  try { fs.rmSync(base, { recursive: true, force: true }) } catch (_) {}
  console.log('\n  ────────────────────────')
  console.log('    补功能数据层：' + pass + ' 通过 / ' + fail + ' 失败')
  console.log('    通过 ' + pass + ' 项，失败 ' + fail + ' 项')
  process.exit(fail ? 1 : 0)
}

main().catch(function (e) {
  console.error('\n  ✗ 测试崩溃：', e && e.stack || e)
  process.exit(1)
})
