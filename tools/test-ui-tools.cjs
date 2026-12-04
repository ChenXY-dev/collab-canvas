#!/usr/bin/env node
// UI 话布 · 模型可见工具（ui_*）回归（2026-12-02）
//   node tools/test-ui-tools.cjs
//
// 背景：UI 话布原来只有 HTTP 路由（给浏览器面板用），没有任何 ctx.tools 注册 →
//   别的会话里的 AI 看不到它。src/features/ui-canvas/50-tools.js 把 40-store 里
//   现成的校验/读写/导出函数包装成 10 个模型可见工具（ui_ 前缀）。
//
// 被测：src/features/ui-canvas/50-tools.js + 99-boot.js 里的一行装配
//
// 覆盖：
//   A 注册：正好 10 个 ui_* 工具，与文档侧 canvas_* 不重名；每个 ≤4 参数、中文描述、JSON 字符串输出
//   B 项目：ui_project_create 默认/自定义尺寸平台 → ui_projects 可见；重名/非法名/越界尺寸/坏平台 → 明确错误
//   C 页面：ui_page_create → ui_pages / ui_page_read 能读到；order 追加；重名 409 文案
//   D 整页写：ui_page_write 写一页多控件 → 读回一致、version=2、rev 与磁盘一致、.backup 有一份
//   E 冲突：baseVersion 过期 → E_CONFLICT 且文件逐字节不变
//   F 加节点：ui_nodes_add 往 card 加 2 个节点 → children +2、id 自动生成且唯一；
//             未知字段 / 超深 / 重复 id → 错误且不落盘
//   G 改/删：ui_node_update / ui_node_remove 按路径生效；删 root / 越界路径被拒
//   H 导出：ui_export json → 文件存在且是合法 JSON；html → 文件存在且含页面名
//   I 错误契约：所有失败都是 {ok:false,error:{code,message}}，execute 从不抛异常
//   J 落盘纪律：.backup 只留 5 份、无 .tmp-* 半截文件、源码 CRLF、99-boot 调 initUiTools
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const HOST_DIR = 'src/features/ui-canvas'

let pass = 0
let fail = 0
function ok(c, m) { if (c) { pass++ } else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) {
  ok(a === b, m + '（实际 ' + JSON.stringify(a) + '，期望 ' + JSON.stringify(b) + '）')
}
function eqJson(a, b, m) { eq(JSON.stringify(a), JSON.stringify(b), m) }
function section(t) { console.log('\n── ' + t + ' ──') }
function json(s) { try { return JSON.parse(s) } catch (_) { return null } }
function readText(p) { try { return fs.readFileSync(p, 'utf8') } catch (_) { return null } }
function listDir(p) { try { return fs.readdirSync(p).sort() } catch (_) { return [] } }
function exists(p) { try { return fs.existsSync(p) } catch (_) { return false } }
function keysOf(o) { return Object.keys(o || {}).sort().join(',') }

// 节点树统计 / 收集 id（与 40-store 的口径一致：children 与 list 的 template 都算）
function countNodes(n) {
  if (!n || typeof n !== 'object' || Array.isArray(n)) return 0
  var c = 1
  if (Array.isArray(n.children)) n.children.forEach(function (ch) { c += countNodes(ch) })
  if (n.template && typeof n.template === 'object') c += countNodes(n.template)
  return c
}
function collectIds(n, out) {
  out = out || []
  if (!n || typeof n !== 'object') return out
  if (typeof n.id === 'string') out.push(n.id)
  if (Array.isArray(n.children)) n.children.forEach(function (ch) { collectIds(ch, out) })
  if (n.template) collectIds(n.template, out)
  return out
}
function statTree(p) {
  try { return fs.statSync(p) } catch (_) { return null }
}
function walkFiles(dir, out) {
  out = out || []
  for (const name of listDir(dir)) {
    const full = path.join(dir, name)
    const st = statTree(full)
    if (st && st.isDirectory()) walkFiles(full, out)
    else out.push(full)
  }
  return out
}

// 10 个工具的名单（顺序无关；实现必须正好注册这些）
const TOOL_NAMES = [
  'ui_node_remove',
  'ui_node_update',
  'ui_nodes_add',
  'ui_export',
  'ui_page_create',
  'ui_page_read',
  'ui_page_write',
  'ui_pages',
  'ui_project_create',
  'ui_projects',
]

// 与 tools/test-ui-v2-store.cjs 同一办法：把真实宿主源码拼成一个闭包，new Function 执行。
//   这里多拼一个 50-tools.js，并注入一个「注册即收集」的假 ctx.tools + 恒等 defineTool。
function loadUiFeature(docsPath, projectsPath) {
  const need = ['00-bind.js', '10-save.js', '15-project-name.js', '40-store.js', '50-tools.js']
  const missing = need.filter(function (f) { return !exists(path.join(ROOT, HOST_DIR, f)) })
  if (missing.length) throw new Error('缺少源文件：' + missing.join(', '))
  const defs = []
  const tools = new Map()
  const fakeTools = {
    register: function (def) {
      if (!def || typeof def.name !== 'string') throw new Error('register 收到非法工具定义')
      if (tools.has(def.name)) throw new Error('webserver/tools: duplicate tool "' + def.name + '"')
      tools.set(def.name, def)
      defs.push(def)
      return function () { tools.delete(def.name) }
    },
  }
  const ctx = {
    tools: fakeTools,
    effect: function (cb) {
      const d = cb()
      return { dispose: function () { try { if (typeof d === 'function') d() } catch (_) {} } }
    },
    get: function () { return null },
  }
  const k = {
    paths: { uiProjectsDir: function () { return projectsPath } },
    http: {
      httpJson: function () {},
      httpError: function () {},
      httpReadJson: function () { return Promise.resolve({}) },
      httpReadBody: function () { return Promise.resolve(Buffer.alloc(0)) },
    },
  }
  const defineTool = function (def) { return def }
  const src = need.map(function (f) {
    return fs.readFileSync(path.join(ROOT, HOST_DIR, f), 'utf8')
  }).join('\n') + `
; return {
  initUiTools: typeof initUiTools === 'function' ? initUiTools : null,
  uiStoreValidatePage: typeof uiStoreValidatePage === 'function' ? uiStoreValidatePage : null,
  uiSaveRev: typeof uiSaveRev === 'function' ? uiSaveRev : null
}
`
  const api = new Function('ctx', 'k', 'nodefs', 'path', 'console', 'process', 'defineTool', src)(
    ctx, k, fs, path, console, process, defineTool)
  if (!api || !api.initUiTools) throw new Error('50-tools.js 没有导出 initUiTools')
  api.initUiTools(ctx)
  return { tools: tools, defs: defs, api: api, ctx: ctx }
}

// ══════════════════════════════════════════════════════════════════════
async function main() {
  console.log('\n══ UI 话布 · 模型可见工具（ui_*：项目/页面/节点/导出）══')

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv-ui-tools-'))
  const docsDir = path.join(base, 'canvas-docs')
  const projectsRoot = path.join(base, 'ui-projects')
  fs.mkdirSync(docsDir, { recursive: true })
  fs.mkdirSync(projectsRoot, { recursive: true })

  const host = loadUiFeature(docsDir, projectsRoot)
  const tools = host.tools
  const api = host.api

  const pageFile = function (project, id) { return path.join(projectsRoot, project, 'pages', id + '.json') }
  const projectFile = function (project) { return path.join(projectsRoot, project, 'project.json') }
  const backupDir = function (project) { return path.join(projectsRoot, project, '.backup') }
  const bakFilesFor = function (project, id) {
    return listDir(backupDir(project)).filter(function (f) {
      return f.indexOf(id + '.') === 0 && /\.json$/.test(f)
    })
  }

  // 调工具：统一断言「返回 JSON 字符串、能解析、不抛异常」
  async function call(name, args) {
    const def = tools.get(name)
    if (!def) throw new Error('缺少工具：' + name)
    let raw = null
    try { raw = await def.execute(args || {}, {}) } catch (e) {
      fail++
      console.log('  ✗ ' + name + ' 抛异常：' + (e && e.message))
      return { ok: false, error: { code: 'E_THROW', message: String(e && e.message) } }
    }
    ok(typeof raw === 'string', name + ' 返回 JSON 字符串')
    const v = json(raw)
    ok(v !== null, name + ' 返回合法 JSON')
    return v
  }
  // 调工具并断言失败契约
  async function callErr(name, args) {
    const v = await call(name, args)
    ok(v && v.ok === false, name + ' 失败时 ok=false（参数 ' + JSON.stringify(args) + '）')
    ok(!!(v && v.error) && typeof v.error.code === 'string' && v.error.code.length > 0,
      name + ' 失败时带 error.code（参数 ' + JSON.stringify(args) + '）')
    ok(!!(v && v.error) && typeof v.error.message === 'string' && v.error.message.length > 0,
      name + ' 失败时带 error.message（参数 ' + JSON.stringify(args) + '）')
    return v
  }
  const readPageDisk = function (project, id) { return json(readText(pageFile(project, id))) }

  // ── A 注册 ─────────────────────────────────────────────────────────
  section('A 注册：正好 10 个 ui_* 工具，与文档侧 canvas_* 不重名')
  eq(tools.size, 10, '注册了 10 个工具')
  eqJson(Array.from(tools.keys()).sort(), TOOL_NAMES.slice().sort(), '工具名单与任务书一致')
  const docSrc = readText(path.join(ROOT, 'src/features/doc-canvas/07-tools.js')) || ''
  const docNames = []
  const nameRe = /name:\s*'([a-z_]+)'/g
  let nm = null
  while ((nm = nameRe.exec(docSrc)) !== null) docNames.push(nm[1])
  ok(docNames.length >= 9, '文档侧工具清单可读（' + docNames.length + ' 个 canvas_*）')
  TOOL_NAMES.forEach(function (n) {
    ok(n.indexOf('ui_') === 0, '工具名以 ui_ 开头：' + n)
    ok(docNames.indexOf(n) < 0, '与文档侧工具不重名：' + n)
    const def = tools.get(n)
    ok(/[\u4e00-\u9fa5]/.test(def.description || ''), n + ' 的描述是中文')
    ok((def.description || '').indexOf('UI 话布') >= 0, n + ' 描述点明是 UI 话布（不是文档）')
    ok(Object.keys(def.parameters || {}).length <= 4, n + ' 参数不超过 4 个')
    ok(def.output && def.output.schema && def.output.schema.type === 'string', n + ' output.schema.type = string')
    ok(typeof def.output.render === 'function', n + ' 有 render')
    ok(typeof def.execute === 'function', n + ' 有 execute')
    const rendered = def.output.render({}, '{"ok":true}')
    ok(Array.isArray(rendered) && rendered[0] && rendered[0].type === 'text' && rendered[0].text === '{"ok":true}',
      n + ' render 把 JSON 字符串当文本返回')
    Object.keys(def.parameters || {}).forEach(function (p) {
      const spec = def.parameters[p]
      ok(!!spec && typeof spec.type === 'string', n + '.' + p + ' 有 type')
      ok(typeof spec.description === 'string' && spec.description.length > 0, n + '.' + p + ' 有描述')
    })
  })

  // ── B 项目 ─────────────────────────────────────────────────────────
  section('B 项目：建项目（默认/自定义）→ 列表可见；重名/非法值明确报错')
  const pDefault = await call('ui_project_create', { name: '工具项目' })
  ok(pDefault && pDefault.ok === true, 'ui_project_create 默认参数 → ok')
  eq(JSON.stringify(pDefault.project.size), JSON.stringify([400, 900]), '默认 size = [400,900]')
  eq(pDefault.project.platform, 'web', '默认 platform = web')
  eq(pDefault.project.pages, 0, '新项目 pages = 0')
  ok(/^\d+-[0-9a-f]{8}$/.test(pDefault.rev || ''), '回 rev（复用 uiSaveRev 算法）')
  const pj = json(readText(projectFile('工具项目')))
  ok(!!pj, 'project.json 已落盘且是合法 JSON')
  eq(pj.version, 2, 'project.json version = 2')
  eq(pj.name, '工具项目', 'project.json name = 目录名')
  ok(/^pj-[0-9a-z]{8}$/.test(pj.id || ''), 'project.json id 形如 pj-xxxxxxxx')
  eqJson(pj.order, [], 'project.json order = []')

  const pCustom = await call('ui_project_create', { name: '手机项目', size: [420, 860], platform: 'ios' })
  eq(pCustom && pCustom.ok, true, '自定义 size/platform 建项目 → ok')
  eqJson(pCustom.project.size, [420, 860], '自定义 size 生效')
  eq(pCustom.project.platform, 'ios', '自定义 platform 生效')

  const projects = await call('ui_projects', {})
  eq(projects && projects.ok, true, 'ui_projects → ok')
  const rows = projects.projects || []
  const row1 = rows.filter(function (r) { return r.name === '工具项目' })[0]
  const row2 = rows.filter(function (r) { return r.name === '手机项目' })[0]
  ok(!!row1 && !!row2, 'ui_projects 能看到两个新项目')
  eq(keysOf(row1), 'id,name,pageNames,pages,platform,size,updatedAt', '项目行形状 = {id,name,size,platform,pages,pageNames,updatedAt}')
  eqJson(row1.size, [400, 900], '列表里默认尺寸正确')
  eq(row1.platform, 'web', '列表里默认平台正确')
  eq(row1.pages, 0, '列表里页面数为 0')
  eqJson(row1.pageNames, [], '列表里页面名为空数组')
  eq(row2.platform, 'ios', '列表里自定义平台正确')

  const dupProject = await callErr('ui_project_create', { name: '工具项目' })
  eq(dupProject.error.code, 'E_EXISTS', '重名项目 code = E_EXISTS')
  ok(/已存在/.test(dupProject.error.message), '重名项目 message 说明已存在')
  for (const bad of ['', '../evil', 'a/b', 'a\\b', '.hidden', 'x'.repeat(61), 'CON']) {
    const r = await callErr('ui_project_create', { name: bad })
    eq(r.error.code, 'E_BAD_ARGS', '非法项目名 ' + JSON.stringify(bad) + ' code = E_BAD_ARGS')
  }
  ok(!exists(path.join(base, 'evil')) && !exists(path.join(projectsRoot, '..', 'evil')), '非法项目名没有越过 ui-projects')
  const badSize = await callErr('ui_project_create', { name: '尺寸坏', size: [7, 900] })
  eq(badSize.error.code, 'E_BAD_ARGS', '越界 size code = E_BAD_ARGS')
  ok(!exists(path.join(projectsRoot, '尺寸坏')), '越界 size 没建出目录')
  const badPlatform = await callErr('ui_project_create', { name: '平台坏', platform: 'pc' })
  eq(badPlatform.error.code, 'E_BAD_ARGS', '坏 platform code = E_BAD_ARGS')
  ok(!exists(path.join(projectsRoot, '平台坏')), '坏 platform 没建出目录')
  await callErr('ui_project_create', {})

  // ── C 页面 ─────────────────────────────────────────────────────────
  section('C 页面：建页 → ui_pages / ui_page_read；order 追加；重名报错')
  const c1 = await call('ui_page_create', { project: '工具项目' })
  eq(c1 && c1.ok, true, 'ui_page_create 默认参数 → ok')
  eq(c1.page.name, '页面 1', '默认页面名 = 页面 1')
  eq(c1.page.version, 2, '新页 version = 2')
  eq(c1.page.size, null, '新页 size = null（继承项目）')
  ok(/^p-[0-9a-z]{8}$/.test(c1.page.id || ''), '新页 id 形如 p- + 8 位 base36')
  ok(/^\d+-[0-9a-f]{8}$/.test(c1.rev || ''), '建页回 rev')
  const page1Id = c1.page.id
  const disk1 = readPageDisk('工具项目', page1Id)
  ok(!!disk1, '页面文件已落盘')
  eq(disk1.version, 2, '磁盘页面 version = 2')
  eq(disk1.root.type, 'col', '空白 root 是 col')
  eq(api.uiSaveRev(readText(pageFile('工具项目', page1Id))), c1.rev, 'rev = uiSaveRev(磁盘文本)')

  const c2 = await call('ui_page_create', { project: '工具项目', name: '卡片页', size: [375, 812] })
  eq(c2.page.name, '卡片页', '自定义页面名生效')
  eqJson(c2.page.size, [375, 812], '自定义页面尺寸生效')
  const page2Id = c2.page.id
  eqJson(json(readText(projectFile('工具项目'))).order, [page1Id, page2Id], 'project.json order 追加新页 id')

  const pages = await call('ui_pages', { project: '工具项目' })
  eq(pages && pages.ok, true, 'ui_pages → ok')
  eqJson((pages.pages || []).map(function (p) { return p.id }), [page1Id, page2Id], 'ui_pages 按 order 返回')
  eq(keysOf(pages.pages[0]), 'id,name,nodes,paper,platform,rev,size,updatedAt',
    '页面行形状 = {id,name,size,platform,paper,nodes,rev,updatedAt}')
  eq(pages.pages[0].nodes, 3, '空白页节点数 = 3（root + 文字 + 按钮）')
  eq(pages.pages[0].rev, c1.rev, '页面行 rev 与磁盘一致')

  const read1 = await call('ui_page_read', { project: '工具项目', page: page2Id })
  eq(read1 && read1.ok, true, 'ui_page_read（按 id）→ ok')
  eq(read1.id, page2Id, 'ui_page_read 返回页面 id')
  eq(read1.name, '卡片页', 'ui_page_read 返回页面名')
  eq(read1.version, 2, 'ui_page_read 返回 version = 2')
  eq(read1.rev, c2.rev, 'ui_page_read 返回当前 rev')
  ok(read1.spec && read1.spec.root && read1.spec.root.type === 'col', 'ui_page_read 返回完整 spec')
  const readByName = await call('ui_page_read', { project: '工具项目', page: '卡片页' })
  eq(readByName.id, page2Id, 'page 参数可以传页面名')

  const dupPage = await callErr('ui_page_create', { project: '工具项目', name: '卡片页' })
  eq(dupPage.error.code, 'E_CONFLICT', '重名页面 code = E_CONFLICT')
  ok(/已存在/.test(dupPage.error.message), '重名页面 message 说明已存在')
  const badPageSize = await callErr('ui_page_create', { project: '工具项目', name: '尺寸怪', size: [7, 900] })
  eq(badPageSize.error.code, 'E_BAD_ARGS', '建页越界尺寸 code = E_BAD_ARGS')
  eq(listDir(path.join(projectsRoot, '工具项目', 'pages')).length, 2, '失败建页没有多出页面文件')
  const noProject = await callErr('ui_page_create', { project: '不存在的项目' })
  eq(noProject.error.code, 'E_NOT_FOUND', '项目不存在 code = E_NOT_FOUND')
  eq((await callErr('ui_pages', { project: '不存在的项目' })).error.code, 'E_NOT_FOUND', 'ui_pages 项目不存在 code = E_NOT_FOUND')
  eq((await callErr('ui_page_read', { project: '工具项目', page: '没有这页' })).error.code, 'E_NOT_FOUND',
    '页面不存在 code = E_NOT_FOUND')

  // ── D 整页写 ───────────────────────────────────────────────────────
  section('D 整页写：多控件 spec → 读回一致、version=2、.backup 一份')
  const fullSpec = {
    name: '登录页',
    size: [375, 812],
    platform: 'ios',
    paper: 'dark',
    notes: ['首屏不做动画'],
    root: {
      type: 'col', id: 'root', pad: 16, gap: 10, children: [
        { type: 'text', id: 't-title', text: '欢迎登录', role: 'h1', align: 'left' },
        { type: 'input', id: 'in-phone', label: '手机号', hint: '请输入手机号' },
        { type: 'divider', id: 'd1', inset: 8 },
        {
          type: 'card', id: 'c1', pad: 12, radius: 8, bg: '#ffffff', children: [
            { type: 'image', id: 'img1', src: 'https://example.com/a.png', ratio: 1.5, alt: '封面' },
            { type: 'row', id: 'r1', gap: 8, children: [
              { type: 'button', id: 'b-cancel', text: '取消', variant: 'ghost' },
              { type: 'button', id: 'b-ok', text: '登录', variant: 'primary', full: true },
            ] },
          ],
        },
        { type: 'switch', id: 'sw1', label: '记住我', on: true },
        { type: 'list', id: 'l1', items: 3, gap: 6, template: { type: 'text', id: 'lt1', text: '列表项', role: 'body' } },
      ],
    },
  }
  const preWriteRead = await call('ui_page_read', { project: '工具项目', page: page2Id })
  const preWriteRev = preWriteRead.rev
  const preWriteText = readText(pageFile('工具项目', page2Id))
  const w1 = await call('ui_page_write', {
    project: '工具项目', page: page2Id, spec: fullSpec, baseVersion: preWriteRev,
  })
  eq(w1 && w1.ok, true, 'ui_page_write → ok')
  eq(w1.version, 2, '写入后 version = 2（页面 schema 版本，固定值）')
  ok(w1.rev && w1.rev !== preWriteRev, '写入后 rev 变化')
  eq(w1.name, '登录页', '页名生效')
  eq(w1.id, page2Id, '页面 id 不变')

  const afterWrite = readPageDisk('工具项目', page2Id)
  eq(afterWrite.name, '登录页', '磁盘页面名生效')
  eqJson(afterWrite.size, [375, 812], '磁盘 size 生效')
  eq(afterWrite.platform, 'ios', '磁盘 platform 生效')
  eq(afterWrite.paper, 'dark', '磁盘 paper 生效')
  eqJson(afterWrite.notes, ['首屏不做动画'], '磁盘 notes 生效')
  eqJson(afterWrite.root, fullSpec.root, '磁盘节点树与写入的 spec 逐字段一致（id 都已显式给出）')
  eq(api.uiSaveRev(readText(pageFile('工具项目', page2Id))), w1.rev, '写入后 rev = uiSaveRev(磁盘文本)')
  const readAfterWrite = await call('ui_page_read', { project: '工具项目', page: page2Id })
  eqJson(readAfterWrite.spec.root, fullSpec.root, 'ui_page_read 读回的节点树与写入一致')
  const pagesAfter = await call('ui_pages', { project: '工具项目' })
  eq(pagesAfter.pages[1].nodes, countNodes(fullSpec.root), 'ui_pages 节点数与 spec 一致')
  eq(afterWrite.createdAt, preWriteRead.spec.createdAt, '整页替换保留 createdAt')

  const baks1 = bakFilesFor('工具项目', page2Id)
  eq(baks1.length, 1, '.backup 里有 1 份该页旧版本')
  eq(readText(path.join(backupDir('工具项目'), baks1[0])), preWriteText, '.backup 内容 = 写入前的磁盘文本（逐字节）')

  // ── E 版本冲突 ─────────────────────────────────────────────────────
  section('E 冲突：baseVersion 与磁盘不符 → E_CONFLICT 且文件不动')
  const textBeforeConflict = readText(pageFile('工具项目', page2Id))
  const stale = await callErr('ui_page_write', {
    project: '工具项目', page: page2Id, spec: { name: '抢写', root: { type: 'col' } }, baseVersion: preWriteRev,
  })
  eq(stale.error.code, 'E_CONFLICT', '过期 baseVersion code = E_CONFLICT')
  ok(/冲突|已被修改/.test(stale.error.message), '冲突 message 说明页面已被修改')
  eq(stale.currentRev, w1.rev, '冲突时返回当前 rev 供重试')
  eq(readText(pageFile('工具项目', page2Id)), textBeforeConflict, '冲突时页面文件逐字节不变')
  const staleNum = await callErr('ui_page_write', {
    project: '工具项目', page: page2Id, spec: { root: { type: 'col' } }, baseVersion: 3,
  })
  eq(staleNum.error.code, 'E_CONFLICT', '数字 baseVersion 与 schema 版本不符 → E_CONFLICT')
  eq(readText(pageFile('工具项目', page2Id)), textBeforeConflict, '数字冲突时文件也不变')
  const unknownField = await callErr('ui_page_write', {
    project: '工具项目', page: page2Id, spec: { name: '坏页', root: { type: 'col' }, oops: 1 }, baseVersion: w1.rev,
  })
  eq(unknownField.error.code, 'E_BAD_ARGS', 'spec 未知顶层字段 → E_BAD_ARGS')
  eq(unknownField.path, 'oops', '未知字段 path 精确')
  const badId = await callErr('ui_page_write', {
    project: '工具项目', page: page2Id, spec: { id: 'p-other123', root: { type: 'col' } }, baseVersion: w1.rev,
  })
  eq(badId.error.code, 'E_BAD_ARGS', 'spec.id 与页面不符 → E_BAD_ARGS')
  eq(readText(pageFile('工具项目', page2Id)), textBeforeConflict, '非法 spec 都没落盘')
  const w2 = await call('ui_page_write', {
    project: '工具项目', page: page2Id, spec: fullSpec, baseVersion: w1.rev,
  })
  eq(w2 && w2.ok, true, '带最新 rev 的整页写 → ok')
  ok(w2.rev !== w1.rev || JSON.stringify(afterWrite.root) !== JSON.stringify(fullSpec.root), '带最新 rev 写入成功（rev 前进）')

  // ── F 加节点 ───────────────────────────────────────────────────────
  section('F 加节点：往 card 加 2 个节点 → children +2、id 自动生成且唯一')
  const c3 = await call('ui_page_create', { project: '工具项目', name: '加节点页' })
  const page3Id = c3.page.id
  const cardSpec = {
    name: '加节点页',
    root: { type: 'col', id: 'root', gap: 8, children: [{ type: 'card', id: 'c1', pad: 12, children: [] }] },
  }
  const c3read = await call('ui_page_read', { project: '工具项目', page: page3Id })
  const cardWrite = await call('ui_page_write', {
    project: '工具项目', page: page3Id, spec: cardSpec, baseVersion: c3read.rev,
  })
  eq(cardWrite && cardWrite.ok, true, '写入一个空 card 容器 → ok')
  const textBeforeAdd = readText(pageFile('工具项目', page3Id))
  const add1 = await call('ui_nodes_add', {
    project: '工具项目', page: page3Id, parent: 'root.children[0]',
    nodes: [
      { type: 'text', text: '卡片标题', role: 'h2' },
      { type: 'button', text: '确定', variant: 'primary', full: true },
    ],
  })
  eq(add1 && add1.ok, true, 'ui_nodes_add 往 card 加 2 个节点 → ok')
  eq(add1.added, 2, 'added = 2')
  eqJson(add1.parent, 'root.children[0]', 'parent 回显容器路径')
  eq(add1.children, 2, '容器 children 长度 = 2')
  eq((add1.ids || []).length, 2, '返回 2 个新节点 id')
  ok(add1.ids.every(function (id) { return typeof id === 'string' && id.length > 0 }), '新节点 id 都是非空字符串')
  eq(new Set(add1.ids).size, add1.ids.length, '返回的 2 个 id 互不相同')
  const disk3 = readPageDisk('工具项目', page3Id)
  eq(disk3.root.children[0].children.length, 2, '磁盘上 card.children 长度 = 2')
  const allIds = collectIds(disk3.root)
  eq(new Set(allIds).size, allIds.length, '整页节点 id 唯一')
  ok(disk3.root.children[0].children.every(function (n) { return allIds.indexOf(n.id) >= 0 }), '新节点 id 已落盘')
  eq(api.uiSaveRev(readText(pageFile('工具项目', page3Id))), add1.rev, '加节点后 rev 与磁盘一致')

  const textBeforeBadNode = readText(pageFile('工具项目', page3Id))
  const badFieldNode = await callErr('ui_nodes_add', {
    project: '工具项目', page: page3Id, parent: 'root.children[0]',
    nodes: [{ type: 'text', text: '坏节点', src: 'x.png' }],
  })
  eq(badFieldNode.error.code, 'E_BAD_SPEC', '未知字段节点 code = E_BAD_SPEC')
  ok(/src/.test(badFieldNode.path || ''), '未知字段 path 点名字段')
  eq(readText(pageFile('工具项目', page3Id)), textBeforeBadNode, '未知字段节点没有落盘')

  let deep = { type: 'text', id: 'deep-leaf', text: '太深' }
  for (let i = 0; i < 25; i++) deep = { type: 'col', id: 'deep-' + i, children: [deep] }
  const tooDeep = await callErr('ui_nodes_add', {
    project: '工具项目', page: page3Id, parent: 'root.children[0]', nodes: [deep],
  })
  eq(tooDeep.error.code, 'E_BAD_SPEC', '超深节点 code = E_BAD_SPEC')
  ok(/深度/.test(tooDeep.error.message), '超深节点 message 说明深度')
  eq(readText(pageFile('工具项目', page3Id)), textBeforeBadNode, '超深节点没有落盘')

  const dupId = await callErr('ui_nodes_add', {
    project: '工具项目', page: page3Id, parent: 'root.children[0]', nodes: [{ type: 'text', id: add1.ids[0], text: '撞 id' }],
  })
  eq(dupId.error.code, 'E_BAD_SPEC', '显式重复 id → E_BAD_SPEC')
  eq(readText(pageFile('工具项目', page3Id)), textBeforeBadNode, '重复 id 没有落盘')
  eq((await callErr('ui_nodes_add', { project: '工具项目', page: page3Id, nodes: 'not-json' })).error.code,
    'E_BAD_ARGS', 'nodes 传坏字符串 → E_BAD_ARGS')
  eq((await callErr('ui_nodes_add', { project: '工具项目', page: page3Id, nodes: [] })).error.code,
    'E_BAD_ARGS', 'nodes 空数组 → E_BAD_ARGS')
  eq((await callErr('ui_nodes_add', {
    project: '工具项目', page: page3Id, parent: 'root.children[9]', nodes: [{ type: 'text', text: 'x' }],
  })).error.code, 'E_BAD_ARGS', 'parent 路径越界 → E_BAD_ARGS')
  eq(readText(pageFile('工具项目', page3Id)), textBeforeBadNode, '所有失败加节点都没落盘')

  const add2 = await call('ui_nodes_add', {
    project: '工具项目', page: page3Id, parent: 'root.children[0]',
    nodes: [{ type: 'text', id: 'my-title', text: '显式 id' }],
  })
  eq(add2 && add2.ok, true, '显式 id 的节点也能加')
  eqJson(add2.ids, ['my-title'], '显式 id 原样保留')
  eq(add2.children, 3, '容器 children 长度 = 3')

  // ── G 改 / 删节点 ─────────────────────────────────────────────────
  section('G 改/删节点：ui_node_update / ui_node_remove 按路径生效')
  const textBeforeUpdate = readText(pageFile('工具项目', page3Id))
  const upd = await call('ui_node_update', {
    project: '工具项目', page: page3Id, path: 'root.children[0].children[0]',
    patch: { text: '登录标题', role: 'h1' },
  })
  eq(upd && upd.ok, true, 'ui_node_update 改节点字段 → ok')
  eqJson(upd.changed, ['text', 'role'], 'changed 列出改过的字段')
  const diskAfterUpd = readPageDisk('工具项目', page3Id)
  eq(diskAfterUpd.root.children[0].children[0].text, '登录标题', '磁盘上 text 已改')
  eq(diskAfterUpd.root.children[0].children[0].role, 'h1', '磁盘上 role 已改')
  ok(upd.rev !== api.uiSaveRev(textBeforeUpdate), '改节点后 rev 变化')

  const textBeforeBadUpd = readText(pageFile('工具项目', page3Id))
  const badUpd = await callErr('ui_node_update', {
    project: '工具项目', page: page3Id, path: 'root.children[0].children[0]', patch: { src: 'x.png' },
  })
  eq(badUpd.error.code, 'E_BAD_FIELD', 'text 节点写 src → E_BAD_FIELD')
  ok(/src/.test(badUpd.path || ''), '非法字段 path 点名字段')
  eq((await callErr('ui_node_update', {
    project: '工具项目', page: page3Id, path: 'root.children[9]', patch: { text: 'x' },
  })).error.code, 'E_BAD_ARGS', '改越界路径 → E_BAD_ARGS')
  eq((await callErr('ui_node_update', {
    project: '工具项目', page: page3Id, path: 'root', patch: {},
  })).error.code, 'E_BAD_ARGS', '空 patch → E_BAD_ARGS')
  eq(readText(pageFile('工具项目', page3Id)), textBeforeBadUpd, '非法修改没有落盘')

  const targetId = diskAfterUpd.root.children[0].children[1].id
  const rm = await call('ui_node_remove', {
    project: '工具项目', page: page3Id, path: 'root.children[0].children[1]',
  })
  eq(rm && rm.ok, true, 'ui_node_remove 删节点 → ok')
  eq(rm.removed && rm.removed.id, targetId, 'removed 返回被删节点 id')
  const diskAfterRm = readPageDisk('工具项目', page3Id)
  eq(diskAfterRm.root.children[0].children.length, 2, '删除后容器 children 长度 = 2')
  ok(!collectIds(diskAfterRm.root).some(function (id) { return id === targetId }), '被删节点 id 已不在页面里')
  eq((await callErr('ui_node_remove', { project: '工具项目', page: page3Id, path: 'root' })).error.code,
    'E_BAD_ARGS', '删 root → E_BAD_ARGS')
  eq((await callErr('ui_node_remove', { project: '工具项目', page: page3Id, path: 'root.children[5]' })).error.code,
    'E_BAD_ARGS', '删越界路径 → E_BAD_ARGS')
  eq((await callErr('ui_node_remove', { project: '工具项目', page: page3Id, path: 'root.gap' })).error.code,
    'E_BAD_ARGS', '按字段路径删 → E_BAD_ARGS')

  // ── H 导出 ─────────────────────────────────────────────────────────
  section('H 导出：json 合法 / html 含页面名 / 返回绝对路径')
  const expJ = await call('ui_export', { project: '工具项目', format: 'json' })
  eq(expJ && expJ.ok, true, 'ui_export format=json → ok')
  eq(expJ.format, 'json', 'format = json')
  ok(path.isAbsolute(expJ.file || ''), '返回文件绝对路径')
  ok(exists(expJ.file), 'json 导出文件已生成')
  const bundle = json(readText(expJ.file))
  ok(!!bundle, 'json 导出文件是合法 JSON')
  eq(bundle.version, 2, 'bundle.version = 2')
  eq(bundle.project.name, '工具项目', 'bundle.project.name 正确')
  eqJson(bundle.pages.map(function (p) { return p.id }),
    json(readText(projectFile('工具项目'))).order, 'bundle.pages 按 project.order 排序')
  ok((bundle.pages || []).some(function (p) { return p.name === '登录页' }), 'json 里有「登录页」')
  ok(expJ.bytes > 0, 'bytes > 0')
  ok(path.resolve(expJ.file).indexOf(path.resolve(projectsRoot) + path.sep) === 0, '导出文件在 ui-projects 内')

  const expDefault = await call('ui_export', { project: '工具项目' })
  eq(expDefault.format, 'json', '不传 format 默认 json')
  const expH = await call('ui_export', { project: '工具项目', format: 'html' })
  eq(expH && expH.ok, true, 'ui_export format=html → ok')
  ok(/\.html$/.test(expH.file || ''), 'html 导出文件扩展名 = .html')
  const htmlText = readText(expH.file) || ''
  ok(htmlText.length > 0, 'html 导出文件非空')
  ok(htmlText.indexOf('<!doctype html>') === 0 || htmlText.indexOf('<!DOCTYPE html>') === 0, 'html 以 doctype 开头')
  ok(htmlText.indexOf('登录页') >= 0, 'html 含页面名「登录页」')
  ok(htmlText.indexOf('页面 1') >= 0, 'html 含页面名「页面 1」')
  ok(htmlText.indexOf('&quot;root&quot;') >= 0, 'html 里嵌了页面 spec（含转义后的 root 键）')
  ok(expH.bytes > 0, 'html bytes > 0')

  eq((await callErr('ui_export', { project: '工具项目', format: 'md' })).error.code, 'E_BAD_ARGS',
    'format=md → E_BAD_ARGS')
  eq((await callErr('ui_export', { project: '不存在的项目' })).error.code, 'E_NOT_FOUND',
    '导出不存在的项目 → E_NOT_FOUND')

  // ── I 错误契约 ─────────────────────────────────────────────────────
  section('I 错误契约：所有失败都是 {ok:false,error:{code,message}}，不抛异常')
  const errorCases = [
    ['ui_project_create', {}],
    ['ui_page_create', { project: '工具项目', size: [1, 2] }],
    ['ui_pages', {}],
    ['ui_page_read', { project: '工具项目', page: 'nope' }],
    ['ui_page_write', { project: '工具项目', page: page3Id, spec: 'not-object' }],
    ['ui_nodes_add', { project: '工具项目', page: page3Id, nodes: [{ type: 'text' }], parent: 'root.children[7]' }],
    ['ui_node_update', { project: '工具项目', page: page3Id, path: 'root', patch: null }],
    ['ui_node_remove', { project: '工具项目', page: page3Id, path: 123 }],
    ['ui_export', { project: '工具项目', format: 'svg' }],
  ]
  for (const c of errorCases) {
    const v = await callErr(c[0], c[1])
    eq(Object.keys(v).indexOf('error') >= 0, true, c[0] + ' 错误体里有 error')
  }
  // execute 直接收 undefined 也不能抛（模型可能不传参数）
  for (const def of host.defs) {
    let raw = null
    try { raw = await def.execute(undefined, {}) } catch (e) { raw = null }
    ok(typeof raw === 'string' && json(raw) !== null, def.name + ' 参数为空时也返回 JSON 字符串（不抛异常）')
  }

  // ── J 落盘纪律 ─────────────────────────────────────────────────────
  section('J 落盘纪律：备份只留 5 份、无 .tmp-*、源码 CRLF、99-boot 装配')
  // 再写 4 次（每次用新 rev 当 baseVersion）→ 该页备份轮转后只留 5 份
  let curRev = (await call('ui_page_read', { project: '工具项目', page: page3Id })).rev
  for (let i = 0; i < 4; i++) {
    const r = await call('ui_node_update', {
      project: '工具项目', page: page3Id, path: 'root', patch: { gap: 20 + i },
    })
    eq(r && r.ok, true, '第 ' + (i + 1) + ' 次补写（备份轮转）→ ok')
    curRev = r.rev
  }
  const baks = bakFilesFor('工具项目', page3Id)
  eq(baks.length, 5, '连续写 6 次以上后 .backup 只留最近 5 份')
  ok(baks.every(function (f) { return /\.\d{8}T\d{9}(-\d+)?\.json$/.test(f) }), '备份文件名 = <id>.<YYYYMMDDTHHmmssSSS>.json')
  ok(baks.some(function (f) { return readText(path.join(backupDir('工具项目'), f)).indexOf('登录标题') >= 0 }),
    '最近的备份里能看到改过的内容')
  ok(!curRev || /^\d+-[0-9a-f]{8}$/.test(curRev), '每次写入都回合法 rev')

  const allFiles = walkFiles(projectsRoot)
  ok(allFiles.every(function (f) { return f.indexOf('.tmp-') < 0 }), 'ui-projects 里没有 .tmp-* 半截文件')
  ok(allFiles.every(function (f) { return fs.statSync(f).size > 0 }), '没有 0 字节的残留文件')

  const toolsSrc = readText(path.join(ROOT, HOST_DIR, '50-tools.js')) || ''
  ok(toolsSrc.indexOf('initUiTools') >= 0, '50-tools.js 定义 initUiTools')
  ok(toolsSrc.indexOf('\r\n') >= 0, '50-tools.js 用 CRLF（仓库约定）')
  eq((toolsSrc.match(/(^|[^\r])\n/g) || []).length, 0, '50-tools.js 没有裸 LF')
  ok(toolsSrc.indexOf("'/api/canvas") < 0 && toolsSrc.indexOf('"/api/canvas') < 0,
    '50-tools.js 不注册 HTTP 路由（只做工具）')
  ok(toolsSrc.indexOf('require(') < 0, '50-tools.js 不 require（bundle 内共享闭包）')
  ok(toolsSrc.indexOf('uiStoreValidatePage') >= 0 && toolsSrc.indexOf('uiStoreValidateNode') >= 0,
    '50-tools.js 复用 40-store 的页面/节点校验')
  ok(toolsSrc.indexOf('uiSaveWriteAtomic') >= 0 || toolsSrc.indexOf('uiStoreWritePage') >= 0,
    '50-tools.js 的写盘复用 10-save/40-store 的原子写')
  const bootSrc = readText(path.join(ROOT, HOST_DIR, '99-boot.js')) || ''
  ok(bootSrc.indexOf('initUiTools') >= 0, '99-boot.js 调用了 initUiTools（工具才真正注册）')

  // ── 冻结入参回归（2026-12-04 主人实测的 bug）─────────────────────────
  //   DSH 工具层把 args 深冻结 → 校验层给缺 id 的节点补 id 时抛
  //   "Cannot add property id, object is not extensible"（ui_nodes_add / ui_page_write 全灭）。
  //   这里必须用**真冻结**的入参复现，普通对象测不出来。
  section('H 冻结入参：ui_nodes_add / ui_page_write 不能因为补 id 而崩')
  const deepFreeze = function (v) {
    if (v && typeof v === 'object' && !Object.isFrozen(v)) {
      Object.freeze(v)
      Object.keys(v).forEach(function (k) { deepFreeze(v[k]) })
    }
    return v
  }
  const fzProj = '冻结项目'
  let fzRes = await call('ui_project_create', { name: fzProj, size: [400, 900] })
  ok(fzRes.ok === true, '冻结用例：建项目成功')
  fzRes = await call('ui_page_create', { project: fzProj, name: '冻结页' })
  ok(fzRes.ok === true, '冻结用例：建页成功')
  const beforeRead = await call('ui_page_read', { project: fzProj, page: '冻结页' })
  const beforeKids = ((beforeRead.spec && beforeRead.spec.root && beforeRead.spec.root.children) || []).length

  // ① ui_nodes_add + 深冻结的 args
  const addArgs = deepFreeze({
    project: fzProj,
    page: '冻结页',
    nodes: [{ type: 'text', text: 'hi' }, { type: 'button', text: '去登录', variant: 'primary' }],
  })
  const addRes = await call('ui_nodes_add', addArgs)
  eq(addRes.ok, true, 'ui_nodes_add 用冻结入参也能成功（历史 bug：E_IO not extensible）')
  ok(Array.isArray(addRes.ids) && addRes.ids.length === 2 && addRes.ids.every(function (x) { return !!x }),
    'ui_nodes_add 返回两个自动生成的 id')
  ok(Object.isFrozen(addArgs.nodes[0]) && addArgs.nodes[0].id === undefined,
    'ui_nodes_add 不改调用方传进来的节点（入参仍是冻结、仍没有 id）')

  // ①·回读：节点真写进去了、id 自动生成了
  const afterAdd = await call('ui_page_read', { project: fzProj, page: '冻结页' })
  eq(afterAdd.ok, true, '冻结用例：add 之后回读成功')
  const addKids = (afterAdd.spec && afterAdd.spec.root && afterAdd.spec.root.children) || []
  eq(addKids.length, beforeKids + 2, '回读：add 的 2 个节点追加在原有节点之后（' + beforeKids + ' + 2）')
  ok(addKids.slice(-2).every(function (n) { return !!n.id }), '回读：add 的节点都自动补了 id')

  // ② ui_page_write + 深冻结的 spec（整页替换）
  const readRes = await call('ui_page_read', { project: fzProj, page: '冻结页' })
  ok(readRes.ok === true, '冻结用例：读页成功')
  const specFrozen = deepFreeze({
    name: '冻结页',
    notes: ['一条备注'],
    root: {
      type: 'col', pad: 16, gap: 10,
      children: [
        { type: 'text', text: '标题', size: 20, weight: 700 },
        { type: 'card', children: [{ type: 'text', text: '卡内文字' }] },
      ],
    },
  })
  const wRes = await call('ui_page_write',
    deepFreeze({ project: fzProj, page: '冻结页', spec: specFrozen, baseVersion: readRes.rev }))
  eq(wRes.ok, true, 'ui_page_write 用冻结入参也能成功（历史 bug：E_IO not extensible）')
  ok(Object.isFrozen(specFrozen.root.children[1]), 'ui_page_write 不改调用方传进来的 spec（仍是冻结）')

  // ③ 回读：整页替换后是 spec 的内容、id 自动生成、顺序对
  const backRes = await call('ui_page_read', { project: fzProj, page: '冻结页' })
  eq(backRes.ok, true, '冻结用例：写后回读成功')
  const backRoot = backRes.spec && backRes.spec.root
  eq(backRoot && backRoot.children.length, 2, '回读：整页替换后根下 2 个节点')
  ok(!!(backRoot && backRoot.children[0] && backRoot.children[0].id), '回读：第一个节点有 id')
  ok(backRoot && backRoot.children[1] && backRoot.children[1].type === 'card'
    && backRoot.children[1].children && !!backRoot.children[1].children[0].id,
    '回读：卡片里的子节点也自动补了 id')
  eq(backRoot && backRoot.children[0] && backRoot.children[0].text, '标题', '回读：顺序与写入顺序一致')

  // ④ 冻结的 patch 也不能崩
  const uRes = await call('ui_node_update', deepFreeze({
    project: fzProj, page: '冻结页', path: 'root.children[0]', patch: { text: '新标题' },
  }))
  eq(uRes.ok, true, 'ui_node_update 用冻结入参也能成功')
  const afterUpd = await call('ui_page_read', { project: fzProj, page: '冻结页' })
  eq(afterUpd.spec && afterUpd.spec.root.children[0].text, '新标题', 'update 之后回读是新标题')

  // 收尾
  try { fs.rmSync(base, { recursive: true, force: true }) } catch (_) {}
  console.log('\n  ────────────────────────')
  console.log('    UI 工具：' + pass + ' 通过 / ' + fail + ' 失败')
  console.log('    通过 ' + pass + ' 项，失败 ' + fail + ' 项')
  process.exit(fail ? 1 : 0)
}

main().catch(function (e) {
  console.error('\n  ✗ 测试崩溃：', e && e.stack || e)
  process.exit(1)
})
