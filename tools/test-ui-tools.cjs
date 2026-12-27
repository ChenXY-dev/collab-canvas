#!/usr/bin/env node
// UI 话布 · 模型可见工具（ui_*）回归（2026-12-02）
//   node tools/test-ui-tools.cjs
//
// 背景：UI 话布原来只有 HTTP 路由（给浏览器面板用），没有任何 ctx.tools 注册 →
//   别的会话里的 AI 看不到它。src/features/ui-canvas/50-tools.js 把 40-store 里
//   现成的校验/读写/导出函数包装成 16 个模型可见工具（ui_ 前缀）：
//   10 个基础工具（项目/页面/节点/导出）+ 5 个项目/页面管理工具
//   （ui_project_rename / ui_project_delete / ui_page_rename / ui_page_delete / ui_page_duplicate）
//   + 1 个 ui_help 能力自查（字段/动作/状态/错误码，从宿主真实白名单生成）。
//
// 被测：src/features/ui-canvas/50-tools.js + 99-boot.js 里的一行装配
//
// 覆盖：
//   A 注册：正好 16 个 ui_* 工具，与文档侧 canvas_* 不重名；每个 ≤4 参数、中文描述、JSON 字符串输出
//   B 项目：ui_project_create 默认/自定义尺寸平台 → ui_projects 可见；重名/非法名/越界尺寸/坏平台 → 明确错误
//   C 页面：ui_page_create → ui_pages / ui_page_read 能读到；order 追加；重名 409 文案
//   D 整页写：ui_page_write 写一页多控件 → 读回一致、version=2、rev 与磁盘一致、.backup 有一份
//   E 冲突：baseVersion 过期 → E_CONFLICT 且文件逐字节不变
//   F 加节点：ui_nodes_add 往 card 加 2 个节点 → children +2、id 自动生成且唯一；
//             未知字段 / 超深 / 重复 id → 错误且不落盘
//   G 改/删：ui_node_update / ui_node_remove 按路径生效；删 root / 越界路径被拒
//   H 导出：ui_export json → 文件存在且是合法 JSON；html → 文件存在且含页面名
//   I 项目/页面管理：改名（目录与 project.json 同步）/ 删除（回收站）/ 复制（深拷贝、紧插原页后）
//   K 错误契约：所有失败都是 {ok:false,error:{code,message}}，execute 从不抛异常
//   J 落盘纪律：.backup 只留 5 份、无 .tmp-* 半截文件、源码 CRLF、99-boot 调 initUiTools
//   M json 参数兼容（2026-12-05）：字符串 spec / patch / nodes 与对象等价；
//             非法字符串 → E_BAD_ARGS 且信息点明「不是合法 JSON」、不落盘
//   Q ui_help（2026-12-10）：topic 五档、all 含五段标题、fields 表与真实白名单集合相等
//             （控件类型/字段逐个比对，防手抄漂移）、别名标注、动作关键字、16 个描述都指向
//             ui_help、输出 ≤ 4096 字符、docs/UI-CHEATSHEET.md 与 ui_help(all) 同内容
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

// 16 个工具的名单（顺序无关；实现必须正好注册这些）
const TOOL_NAMES = [
  'ui_help',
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
  'ui_project_rename',
  'ui_project_delete',
  'ui_page_rename',
  'ui_page_delete',
  'ui_page_duplicate',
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
  uiSaveRev: typeof uiSaveRev === 'function' ? uiSaveRev : null,
  UI_STORE_TYPES: typeof UI_STORE_TYPES === 'object' ? UI_STORE_TYPES : null,
  UI_STORE_UNIVERSAL: typeof UI_STORE_UNIVERSAL === 'object' ? UI_STORE_UNIVERSAL : null,
  UI_STORE_FIELDS_BY_TYPE: typeof UI_STORE_FIELDS_BY_TYPE === 'object' ? UI_STORE_FIELDS_BY_TYPE : null,
  UI_STORE_FIELD_KIND: typeof UI_STORE_FIELD_KIND === 'object' ? UI_STORE_FIELD_KIND : null,
  uiToolHelpMarkdown: typeof uiToolHelpMarkdown === 'function' ? uiToolHelpMarkdown : null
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
  // DSH 工具层把 args 深冻结（见 50-tools.js 里 uiToolClone 的注释）；这里用真冻结入参复现。
  const deepFreeze = function (v) {
    if (v && typeof v === 'object' && !Object.isFrozen(v)) {
      Object.freeze(v)
      Object.keys(v).forEach(function (k) { deepFreeze(v[k]) })
    }
    return v
  }

  // ── A 注册 ─────────────────────────────────────────────────────────
  section('A 注册：正好 16 个 ui_* 工具，与文档侧 canvas_* 不重名')
  eq(tools.size, 16, '注册了 16 个工具')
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
    const maxParams = (n === 'ui_page_write' || n === 'ui_nodes_add') ? 5 : 4
    ok(Object.keys(def.parameters || {}).length <= maxParams,
      n + ' 参数不超过 ' + maxParams + ' 个'
        + (n === 'ui_page_write' ? '（v6 多了 force）' : '')
        + (n === 'ui_nodes_add' ? '（v7 多了 from）' : ''))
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
  // v6（docs/UI-V2-FIELDS-V6.md §3）：ui_page_write 多了 force 参数（写盘安全）
  {
    const pw = tools.get('ui_page_write')
    const pwParams = Object.keys((pw && pw.parameters) || {})
    ok(pwParams.length === 5 && pwParams.indexOf('force') >= 0, 'ui_page_write 有 5 个参数（含 force）')
    ok(!!pw && !!pw.parameters.force && pw.parameters.force.type === 'boolean', 'ui_page_write.force 是布尔参数')
    ok(/E_SHRINK|force/.test(pw.description || ''), 'ui_page_write 的描述说明 force / E_SHRINK 保护')
  }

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
  // v6：旧页是默认骨架（3 个节点），这里只写 2 个节点 → 属于"故意变少"，显式 force 放行
  const cardWrite = await call('ui_page_write', {
    project: '工具项目', page: page3Id, spec: cardSpec, baseVersion: c3read.rev, force: true,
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

  // ── I 项目/页面管理：改名 / 删除 / 复制 ─────────────────────────────
  //   2026-12-05：补上 ui_project_rename / ui_project_delete / ui_page_rename /
  //   ui_page_delete / ui_page_duplicate。数据层直接复用 40-store 里被路由与工具
  //   共用的 uiStore* 函数（/project/rename、/page/duplicate … 是同一份实现）。
  section('I 项目/页面管理：改名 / 删除（回收站）/ 复制（深拷贝、紧插原页后）')
  const projectDir = function (name) { return path.join(projectsRoot, name) }
  const projectJson = function (name) { return json(readText(projectFile(name))) }
  const projectNamesInList = async function () {
    const r = await call('ui_projects', {})
    return ((r && r.projects) || []).map(function (p) { return p.name })
  }

  // ① 项目改名：目录名与 project.json 同步
  eq((await call('ui_project_create', { name: '改名甲', size: [420, 860], platform: 'ios' })).ok, true,
    '准备：建「改名甲」')
  const renamePage = await call('ui_page_create', { project: '改名甲', name: '改名前页' })
  ok(renamePage && renamePage.ok, '准备：改名甲里建一页')
  const renamePageId = renamePage.page.id
  const renamePageText = readText(pageFile('改名甲', renamePageId))
  const oldProjectMeta = projectJson('改名甲')
  const projRen = await call('ui_project_rename', { project: '改名甲', name: '改名乙' })
  eq(projRen && projRen.ok, true, 'ui_project_rename → ok')
  eq(projRen.project, '改名乙', '返回新项目名')
  eq(projRen.projectMeta && projRen.projectMeta.name, '改名乙', 'projectMeta.name = 新名')
  eq(projRen.projectMeta && projRen.projectMeta.id, oldProjectMeta.id, '项目 id 不变（改名不是新建）')
  ok(!exists(projectDir('改名甲')), '旧目录「改名甲」已消失')
  ok(exists(projectDir('改名乙')), '新目录「改名乙」已存在')
  const renPj = projectJson('改名乙')
  eq(renPj && renPj.name, '改名乙', 'project.json.name 与新目录名同步')
  eq(renPj && renPj.id, oldProjectMeta.id, 'project.json.id 不变')
  eq(JSON.stringify(renPj && renPj.order), JSON.stringify([renamePageId]), 'order 原样保留')
  eq(readText(pageFile('改名乙', renamePageId)), renamePageText, '页面文件随目录整体搬家、逐字节不变')
  const namesAfterProjRen = await projectNamesInList()
  ok(namesAfterProjRen.indexOf('改名乙') >= 0, 'ui_projects 列表里出现新名')
  ok(namesAfterProjRen.indexOf('改名甲') < 0, 'ui_projects 列表里不再有旧名')
  const pagesAfterProjRen = await call('ui_pages', { project: '改名乙' })
  eq((pagesAfterProjRen.pages || []).length, 1, '改名后 ui_pages 仍能列出页面')
  eq((await call('ui_page_read', { project: '改名乙', page: renamePageId })).name, '改名前页',
    '改名后 ui_page_read 仍能读页')
  // 重名 → E_EXISTS，且两边都不动
  eq((await call('ui_project_create', { name: '改名丙' })).ok, true, '准备：建「改名丙」（重名靶子）')
  const targetTextBefore = readText(projectFile('改名丙'))
  const sourceTextBefore = readText(projectFile('改名乙'))
  const projDup = await callErr('ui_project_rename', { project: '改名乙', name: '改名丙' })
  eq(projDup.error.code, 'E_EXISTS', '项目改名撞已存在名 → E_EXISTS（409 语义）')
  ok(/已存在/.test(projDup.error.message), '重名 message 说明已存在')
  ok(exists(projectDir('改名乙')) && exists(projectDir('改名丙')), '重名失败后两个目录都还在')
  eq(readText(projectFile('改名乙')), sourceTextBefore, '重名失败后源项目 project.json 逐字节未动')
  eq(readText(projectFile('改名丙')), targetTextBefore, '重名失败后目标项目 project.json 逐字节未动')
  // 不存在 → E_NOT_FOUND；非法名 → E_BAD_ARGS
  eq((await callErr('ui_project_rename', { project: '从没有这个项目', name: 'x' })).error.code,
    'E_NOT_FOUND', '改名不存在的项目 → E_NOT_FOUND')
  for (const badName of ['', '   ', '..', '../evil', 'a/b', 'a\\b', '.hidden', 'x'.repeat(61), 'CON', 'a:b', 'trail.']) {
    eq((await callErr('ui_project_rename', { project: '改名乙', name: badName })).error.code,
      'E_BAD_ARGS', '非法项目新名 ' + JSON.stringify(badName) + ' → E_BAD_ARGS')
  }
  ok(!exists(path.join(base, 'evil')) && exists(projectDir('改名乙')), '非法名没有越过 ui-projects、源项目仍在')

  // ② 项目删除：整目录移入 .trash
  eq((await call('ui_project_create', { name: '删项目甲' })).ok, true, '准备：建「删项目甲」')
  const delPage = await call('ui_page_create', { project: '删项目甲', name: '要删的页' })
  ok(delPage && delPage.ok, '准备：删项目甲里建一页')
  const projDel = await call('ui_project_delete', { project: '删项目甲' })
  eq(projDel && projDel.ok, true, 'ui_project_delete → ok')
  eq(projDel.project, '删项目甲', '返回被删项目名')
  ok(/^ui-projects\/\.trash\/删项目甲\.\d{8}-\d{6}(-\d+)?$/.test(projDel.trashedTo || ''),
    'trashedTo = ui-projects/.trash/<项目名>.<YYYYMMDD-HHmmss>（实际 ' + projDel.trashedTo + '）')
  const trashFull = path.join(base, String(projDel.trashedTo || '').split('/').join(path.sep))
  ok(exists(trashFull), '回收站目录真的存在')
  eq(readText(path.join(trashFull, 'project.json')).indexOf('删项目甲') >= 0, true,
    '回收站里的 project.json 还是原项目内容')
  ok(!exists(projectDir('删项目甲')), '原项目目录已消失（不是硬删：整目录搬走）')
  const namesAfterProjDel = await projectNamesInList()
  ok(namesAfterProjDel.indexOf('删项目甲') < 0, 'ui_projects 列表里不再有已删项目')
  eq((await callErr('ui_project_delete', { project: '删项目甲' })).error.code, 'E_NOT_FOUND',
    '再删同一项目 → E_NOT_FOUND')
  eq((await callErr('ui_project_delete', {})).error.code, 'E_BAD_ARGS', '缺 project → E_BAD_ARGS')

  // ③ 页面改名
  eq((await call('ui_project_create', { name: '页面管理' })).ok, true, '准备：建「页面管理」')
  const pa = await call('ui_page_create', { project: '页面管理', name: '首页' })
  const pb = await call('ui_page_create', { project: '页面管理', name: '设置页' })
  const pc = await call('ui_page_create', { project: '页面管理', name: '末页' })
  ok(pa.ok && pb.ok && pc.ok, '准备：页面管理里建三页')
  const orderBeforePageRen = projectJson('页面管理').order.slice()
  const pageRen = await call('ui_page_rename', { project: '页面管理', page: '首页', name: '首页-改' })
  eq(pageRen && pageRen.ok, true, 'ui_page_rename（page 传名字）→ ok')
  eq(pageRen.id, pa.page.id, '返回页面 id')
  eq(pageRen.name, '首页-改', '返回新页面名')
  eq(JSON.stringify(projectJson('页面管理').order), JSON.stringify(orderBeforePageRen),
    '页面改名不动 order')
  eq(readPageDisk('页面管理', pa.page.id).name, '首页-改', '磁盘页面 name 已改')
  eq((await call('ui_page_read', { project: '页面管理', page: '首页-改' })).id, pa.page.id,
    '改名后能按新名字读页')
  const pageDup = await callErr('ui_page_rename', { project: '页面管理', page: '首页-改', name: '设置页' })
  eq(pageDup.error.code, 'E_EXISTS', '页面改名撞已有页名 → E_EXISTS')
  eq((await callErr('ui_page_rename', { project: '页面管理', page: '没有这页', name: 'x' })).error.code,
    'E_NOT_FOUND', '页面改名：页面不存在 → E_NOT_FOUND')
  eq((await callErr('ui_page_rename', { project: '页面管理', page: pa.page.id, name: '' })).error.code,
    'E_BAD_ARGS', '页面改名：空名 → E_BAD_ARGS')

  // ④ 页面删除
  const orderBeforePageDel = projectJson('页面管理').order.slice()
  const delPageRes = await call('ui_page_delete', { project: '页面管理', page: '设置页' })
  eq(delPageRes && delPageRes.ok, true, 'ui_page_delete（page 传名字）→ ok')
  eq(delPageRes.id, pb.page.id, '返回被删页面 id')
  eq(delPageRes.name, '设置页', '返回被删页面名')
  ok(!exists(pageFile('页面管理', pb.page.id)), '页面文件已删除')
  ok(projectJson('页面管理').order.indexOf(pb.page.id) < 0, 'order 里已移除该页')
  ok(orderBeforePageDel.indexOf(pb.page.id) >= 0, '（前置）删除前 order 里本来有这页')
  const pagesAfterPageDel = await call('ui_pages', { project: '页面管理' })
  ok((pagesAfterPageDel.pages || []).every(function (p) { return p.id !== pb.page.id }), 'ui_pages 里不再有该页')
  ok(bakFilesFor('页面管理', pb.page.id).length >= 1, '删除前留了一份 .backup 备份')
  eq((await callErr('ui_page_delete', { project: '页面管理', page: '设置页' })).error.code,
    'E_NOT_FOUND', '再删同一页 → E_NOT_FOUND')

  // ⑤ 页面复制：新 id、深拷贝、紧插原页后、默认名递增
  const dupOriginalDisk = readText(pageFile('页面管理', pa.page.id))
  const orderBeforeDup = projectJson('页面管理').order.slice()
  const dup1 = await call('ui_page_duplicate', { project: '页面管理', page: '首页-改' })
  eq(dup1 && dup1.ok, true, 'ui_page_duplicate → ok')
  ok(/^p-[0-9a-z]{8}$/.test(dup1.id || ''), '副本 id 形如 p- + 8 位 base36')
  ok([pa.page.id, pb.page.id, pc.page.id].indexOf(dup1.id) < 0, '副本 id 与现有页面都不同')
  eq(dup1.name, '首页-改 副本', '默认名 = <原名> 副本')
  const orderAfterDup = projectJson('页面管理').order
  const dupIndex = orderAfterDup.indexOf(dup1.id)
  eq(orderAfterDup[dupIndex - 1], pa.page.id, '副本紧插在原页后面（前一格是原页）')
  eq(dupIndex, orderBeforeDup.indexOf(pa.page.id) + 1, 'orderIndex 与磁盘 order 一致')
  eq(dup1.orderIndex, dupIndex, '返回的 orderIndex 正确')
  const dup1Disk = readPageDisk('页面管理', dup1.id)
  eq(dup1Disk && dup1Disk.name, '首页-改 副本', '副本文件 name 正确')
  eq(JSON.stringify(dup1Disk && dup1Disk.root), JSON.stringify(readPageDisk('页面管理', pa.page.id).root),
    '副本 root 与原件一致（深拷贝）')
  // 深拷贝：改副本不影响原页（逐字节）
  const updDup = await call('ui_node_update', {
    project: '页面管理', page: dup1.id, path: 'root.children[0]', patch: { text: '副本自己改的' },
  })
  eq(updDup && updDup.ok, true, '改副本节点 → ok')
  eq(readText(pageFile('页面管理', pa.page.id)), dupOriginalDisk, '改副本后原页文件逐字节不变（深拷贝，非共享引用）')
  eq(readPageDisk('页面管理', dup1.id).root.children[0].text, '副本自己改的', '副本自己的文件已变')
  // 第二次复制：默认名加 2
  const dup2 = await call('ui_page_duplicate', { project: '页面管理', page: pa.page.id })
  eq(dup2 && dup2.ok, true, '再复制一次原页 → ok')
  eq(dup2.name, '首页-改 副本 2', '重名时默认名加 2')
  eq(projectJson('页面管理').order[projectJson('页面管理').order.indexOf(pa.page.id) + 1], dup2.id,
    '第二次复制仍紧插在原页后面')
  // 自定义名 / 撞名 / 非法名
  const dup3 = await call('ui_page_duplicate', { project: '页面管理', page: pc.page.id, name: '末页-自定义副本' })
  eq(dup3 && dup3.ok, true, '带自定义 name 复制 → ok')
  eq(dup3.name, '末页-自定义副本', '自定义副本名生效')
  eq((await callErr('ui_page_duplicate', { project: '页面管理', page: pc.page.id, name: '首页-改' })).error.code,
    'E_EXISTS', '副本名撞已有页名 → E_EXISTS')
  eq((await callErr('ui_page_duplicate', { project: '页面管理', page: pc.page.id, name: '' })).error.code,
    'E_BAD_ARGS', '副本空名 → E_BAD_ARGS')
  eq((await callErr('ui_page_duplicate', { project: '页面管理', page: '没有这页' })).error.code,
    'E_NOT_FOUND', '复制不存在的页 → E_NOT_FOUND')

  // ⑥ 冻结入参：新工具都走一遍 deepFreeze（DSH 工具层真实行为）
  const fzManage = '冻结管理'
  eq((await call('ui_project_create', { name: fzManage })).ok, true, '冻结用例：建项目')
  const fzP1 = await call('ui_page_create', { project: fzManage, name: '冻页一' })
  const fzP2 = await call('ui_page_create', { project: fzManage, name: '冻页二' })
  ok(fzP1.ok && fzP2.ok, '冻结用例：建两页')
  const fzRenPageArgs = deepFreeze({ project: fzManage, page: '冻页一', name: '冻页改' })
  eq((await call('ui_page_rename', fzRenPageArgs)).ok, true, 'ui_page_rename 用冻结入参 → ok')
  eq(Object.isFrozen(fzRenPageArgs) && fzRenPageArgs.name === '冻页改', true, 'ui_page_rename 不改调用方入参')
  const fzDupArgs = deepFreeze({ project: fzManage, page: '冻页改' })
  const fzDup = await call('ui_page_duplicate', fzDupArgs)
  eq(fzDup.ok, true, 'ui_page_duplicate 用冻结入参 → ok')
  eq(Object.isFrozen(fzDupArgs) && fzDupArgs.page === '冻页改', true, 'ui_page_duplicate 不改调用方入参')
  eq((await call('ui_page_delete', deepFreeze({ project: fzManage, page: '冻页二' }))).ok, true,
    'ui_page_delete 用冻结入参 → ok')
  const fzProjArgs = deepFreeze({ project: fzManage, name: '冻结管理改' })
  eq((await call('ui_project_rename', fzProjArgs)).ok, true, 'ui_project_rename 用冻结入参 → ok')
  eq(Object.isFrozen(fzProjArgs) && fzProjArgs.project === fzManage, true, 'ui_project_rename 不改调用方入参')
  const fzDelArgs = deepFreeze({ project: '冻结管理改' })
  eq((await call('ui_project_delete', fzDelArgs)).ok, true, 'ui_project_delete 用冻结入参 → ok')
  eq(Object.isFrozen(fzDelArgs) && fzDelArgs.project === '冻结管理改', true, 'ui_project_delete 不改调用方入参')

  // ── K 错误契约 ─────────────────────────────────────────────────────
  section('K 错误契约：所有失败都是 {ok:false,error:{code,message}}，不抛异常')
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
    ['ui_project_rename', { project: '工具项目', name: '' }],
    ['ui_project_delete', {}],
    ['ui_page_rename', { project: '工具项目', page: '没有这页', name: 'x' }],
    ['ui_page_delete', { project: '工具项目', page: '没有这页' }],
    ['ui_page_duplicate', { project: '工具项目', page: '没有这页' }],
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
  // v6：加过 2 个节点后是 5 个，这份 frozen spec 只有 4 个 → 显式 force（不是缩水事故）
  const wRes = await call('ui_page_write',
    deepFreeze({ project: fzProj, page: '冻结页', spec: specFrozen, baseVersion: readRes.rev, force: true }))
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

  // ── M json 参数兼容（2026-12-05 主人实测 bug）───────────────────────
  //   DSH 工具参数 type:'json' 允许模型把 JSON 当**字符串**传：
  //   ui_page_write 收到字符串 spec 时曾误报 E_BAD_ARGS（真对象才通过）。
  //   这里锁死：合法 JSON 字符串 = 等价对象；非法字符串 = 明确说「不是合法 JSON」。
  section('M json 参数兼容：字符串 spec / patch / nodes 与对象等价')
  const jProj = 'JSON参数'
  eq((await call('ui_project_create', { name: jProj, size: [400, 900] })).ok, true, 'JSON 用例：建项目')
  const jPage = await call('ui_page_create', { project: jProj, name: '字符串页' })
  ok(jPage && jPage.ok, 'JSON 用例：建页')
  const jPageId = jPage.page.id

  const specCompact = {
    name: '字符串页',
    size: [400, 900],
    root: {
      type: 'col', id: 'root', pad: 16, gap: 8,
      children: [
        { type: 'text', id: 't1', text: '字符串 spec', role: 'h1' },
        { type: 'card', id: 'c1', children: [{ type: 'button', id: 'b1', text: '确定', variant: 'primary' }] },
      ],
    },
  }
  const jr0 = await call('ui_page_read', { project: jProj, page: jPageId })
  const strWrite = await call('ui_page_write', {
    project: jProj, page: jPageId, spec: JSON.stringify(specCompact), baseVersion: jr0.rev,
  })
  eq(strWrite && strWrite.ok, true, '① ui_page_write 传 JSON 字符串 spec → ok（曾误报 E_BAD_ARGS）')
  const strDisk = readPageDisk(jProj, jPageId)
  eqJson(strDisk && strDisk.root, specCompact.root, '① 字符串 spec 落盘内容与对象一致')
  ok(strWrite.rev && /^\d+-[0-9a-f]{8}$/.test(strWrite.rev), '① 字符串 spec 返回合法 rev')
  const objWrite = await call('ui_page_write', {
    project: jProj, page: jPageId, spec: specCompact, baseVersion: strWrite.rev,
  })
  eq(objWrite && objWrite.ok, true, '① 对照：同一 spec 传对象 → ok')
  eqJson(readPageDisk(jProj, jPageId).root, strDisk.root, '① 字符串 spec 与对象 spec 落盘逐字段一致')

  const beforeBadJson = readText(pageFile(jProj, jPageId))
  const badJson = await callErr('ui_page_write', {
    project: jProj, page: jPageId, spec: '{"root": {oops}', baseVersion: objWrite.rev,
  })
  eq(badJson.error.code, 'E_BAD_ARGS', '② ui_page_write 非法字符串 spec → E_BAD_ARGS')
  ok(/JSON/.test(badJson.error.message), '② 错误信息点明不是合法 JSON（' + badJson.error.message + '）')
  ok(/字符串/.test(badJson.error.message), '② 错误信息说明收到的是字符串')
  eq(readText(pageFile(jProj, jPageId)), beforeBadJson, '② 非法字符串 spec 没落盘')

  const updTarget = 'root.children[0]'
  const strPatch = await call('ui_node_update', {
    project: jProj, page: jPageId, path: updTarget,
    patch: JSON.stringify({ text: '字符串 patch', role: 'h2' }),
  })
  eq(strPatch && strPatch.ok, true, '③ ui_node_update 传 JSON 字符串 patch → ok')
  eqJson(strPatch.changed, ['text', 'role'], '③ 字符串 patch 字段都生效')
  eq(readPageDisk(jProj, jPageId).root.children[0].text, '字符串 patch', '③ 字符串 patch 已落盘')
  const beforeBadPatch = readText(pageFile(jProj, jPageId))
  const badPatch = await callErr('ui_node_update', {
    project: jProj, page: jPageId, path: updTarget, patch: '{text: 坏}',
  })
  eq(badPatch.error.code, 'E_BAD_ARGS', '③ 非法字符串 patch → E_BAD_ARGS')
  ok(/JSON/.test(badPatch.error.message), '③ 非法 patch 错误信息点明 JSON')
  eq(readText(pageFile(jProj, jPageId)), beforeBadPatch, '③ 非法 patch 没落盘')

  const strNodes = await call('ui_nodes_add', {
    project: jProj, page: jPageId, parent: 'root.children[1]',
    nodes: JSON.stringify([{ type: 'text', text: '字符串 nodes' }]),
  })
  eq(strNodes && strNodes.ok, true, '④ ui_nodes_add 传 JSON 字符串 nodes → ok（回归）')
  eq(strNodes.added, 1, '④ 字符串 nodes 加了 1 个节点')
  const jDisk2 = readPageDisk(jProj, jPageId)
  eq(jDisk2.root.children[1].children.length, 2, '④ 字符串 nodes 已落盘')
  eq(jDisk2.root.children[1].children[1].text, '字符串 nodes', '④ 字符串 nodes 内容正确')
  eq((await callErr('ui_nodes_add', {
    project: jProj, page: jPageId, parent: 'root.children[1]', nodes: '{nodes: 坏}',
  })).error.code, 'E_BAD_ARGS', '④ 非法字符串 nodes → E_BAD_ARGS')

  // ── N 写盘安全（docs/UI-V2-FIELDS-V6.md §3）────────────────────────
  //   ui_page_write 整页替换时，新 spec 节点总数 < 磁盘旧页 → E_SHRINK 且**不落盘**；
  //   force:true 放行；新增/持平不受影响；ui_nodes_add / ui_node_remove 不受影响。
  section('N 写盘安全：少写节点 → E_SHRINK（不落盘）；force:true 放行')
  const nProj = '写盘保护'
  eq((await call('ui_project_create', { name: nProj })).ok, true, 'N1 建项目（写盘保护）')
  const nCreated = await call('ui_page_create', { project: nProj, name: '保护页' })
  eq(nCreated.ok, true, 'N2 建页')
  const nId = nCreated.page.id
  const nFile = pageFile(nProj, nId)
  const bigSpec = {
    name: '保护页',
    root: {
      type: 'col', id: 'root', gap: 8,
      children: [
        { type: 'text', id: 'n1', text: '一' },
        { type: 'text', id: 'n2', text: '二' },
        { type: 'card', id: 'n3', children: [{ type: 'text', id: 'n3a', text: '卡内' }] },
        { type: 'button', id: 'n4', text: '按钮' }
      ]
    }
  }
  const nBig = await call('ui_page_write', { project: nProj, page: nId, spec: bigSpec })
  eq(nBig.ok, true, 'N3 写入 6 个节点的页 → ok')
  eq(countNodes(readPageDisk(nProj, nId).root), 6, 'N4 磁盘节点数 = 6（root + 2 文字 + 卡片 + 卡内文字 + 按钮）')
  const revBig = nBig.rev
  const shrinkSpec = {
    name: '保护页',
    root: {
      type: 'col', id: 'root', gap: 8,
      children: [
        { type: 'text', id: 'n1', text: '只剩一' },
        { type: 'text', id: 'n2', text: '只剩二' }
      ]
    }
  }
  const beforeShrinkText = readText(nFile)
  const beforeShrinkBaks = bakFilesFor(nProj, nId).length
  const shrink = await callErr('ui_page_write', { project: nProj, page: nId, spec: shrinkSpec, baseVersion: revBig })
  eq(shrink.error && shrink.error.code, 'E_SHRINK', 'N5 少写节点（6 → 3）→ error.code = E_SHRINK')
  ok(/少 3 个节点/.test((shrink.error || {}).message || ''), 'N6 message 说明会少 3 个节点')
  ok(/旧 6 → 新 3/.test((shrink.error || {}).message || ''), 'N7 message 带「旧 X → 新 Y」')
  ok(/force/.test((shrink.error || {}).message || ''), 'N8 message 提示 force:true')
  eqJson(shrink.data, { oldCount: 6, newCount: 3 }, 'N9 data = {oldCount:6,newCount:3}')
  eq(readText(nFile), beforeShrinkText, 'N10 E_SHRINK 时页面文件逐字节不变（没落盘）')
  eq(bakFilesFor(nProj, nId).length, beforeShrinkBaks, 'N11 E_SHRINK 时没有多出 .backup（根本没走写盘）')
  const forced = await call('ui_page_write', { project: nProj, page: nId, spec: shrinkSpec, baseVersion: revBig, force: true })
  eq(forced.ok, true, 'N12 force:true → 正常写入（确认要覆盖）')
  eq(countNodes(readPageDisk(nProj, nId).root), 3, 'N13 force 后磁盘节点数 = 3')
  ok(forced.rev !== revBig, 'N14 force 后 rev 前进')
  const same = await call('ui_page_write', { project: nProj, page: nId, spec: shrinkSpec, baseVersion: forced.rev })
  eq(same.ok, true, 'N15 节点数持平 → 不用 force 也放行（不打扰正常流程）')
  const growSpec = JSON.parse(JSON.stringify(shrinkSpec))
  growSpec.root.children.push({ type: 'button', id: 'n5', text: '新增' })
  const grow = await call('ui_page_write', { project: nProj, page: nId, spec: growSpec, baseVersion: same.rev })
  eq(grow.ok, true, 'N16 节点数变多 → 放行')
  eq(countNodes(readPageDisk(nProj, nId).root), 4, 'N17 变多后磁盘节点数 = 4')
  const addN = await call('ui_nodes_add', { project: nProj, page: nId, nodes: [{ type: 'text', text: '增量加' }] })
  eq(addN.ok, true, 'N18 ui_nodes_add 不受 E_SHRINK 影响（照常加）')
  const removeN = await call('ui_node_remove', { project: nProj, page: nId, path: 'root.children[2]' })
  eq(removeN.ok, true, 'N19 ui_node_remove 不受 E_SHRINK 影响（明确删除照做）')
  eq(countNodes(readPageDisk(nProj, nId).root), 4, 'N20 remove 后节点数 = 4（4 + 1 - 1）')
  const strForce = await callErr('ui_page_write', {
    project: nProj, page: nId, spec: { name: '保护页', root: { type: 'col', id: 'root' } }, force: 'true'
  })
  eq(strForce.error && strForce.error.code, 'E_SHRINK', 'N21 force 只认布尔 true（字符串 "true" 不放行）')

  // ── O 复制节点（docs/UI-V2-FIELDS-V7.md §3）──────────────────────────
  //   ui_nodes_add { from }：深拷贝源节点**整棵子树**后插入 parent（缺省 root）；
  //   新节点 id 全部重新生成；name 追加「 副本」（≤40 字截断）；
  //   nodes 与 from 互斥；源不存在 → E_NOT_FOUND。
  section('O v7 复制节点：from 深拷贝 / id 全换 / name 加「 副本」/ nodes 与 from 二选一')
  const oCreated = await call('ui_page_create', { project: '工具项目', name: '复制页' })
  eq(oCreated && oCreated.ok, true, 'O1 建复制页 → ok')
  const oId = oCreated.page.id
  const oRead = await call('ui_page_read', { project: '工具项目', page: oId })
  const oSpec = {
    name: '复制页',
    root: {
      type: 'col', id: 'root', gap: 8,
      children: [
        {
          type: 'card', id: 'src-card', name: '登录卡片', pad: 12,
          children: [
            { type: 'text', id: 'src-title', text: '标题', role: 'h2' },
            { type: 'list', id: 'src-list', items: 2, template: { type: 'text', id: 'src-tpl', text: '项' } }
          ]
        },
        { type: 'icon', id: 'src-icon', name: 'star' }
      ]
    }
  }
  const oWrite = await call('ui_page_write', { project: '工具项目', page: oId, spec: oSpec, baseVersion: oRead.rev, force: true })
  eq(oWrite && oWrite.ok, true, 'O2 写夹具页（card 子树 + icon）→ ok')
  const srcIds = collectIds(readPageDisk('工具项目', oId).root.children[0])
  eq(srcIds.length, 4, 'O3 源子树 4 个节点（card / text / list / template）都有 id')
  // ① from = 路径
  const cpA = await call('ui_nodes_add', { project: '工具项目', page: oId, from: 'root.children[0]' })
  eq(cpA && cpA.ok, true, 'O4 from 传路径 → ok')
  eq(cpA.added, 1, 'O5 added = 1（只加克隆出来的根节点）')
  eqJson(cpA.parent, 'root', 'O6 parent 缺省 root')
  eqJson(cpA.from, 'root.children[0]', 'O7 回显解析后的源路径')
  const oAt = function (n, i) { return (n && Array.isArray(n.children) ? n.children[i] : null) || {} }
  const oDisk1 = readPageDisk('工具项目', oId)
  eq(((oDisk1.root || {}).children || []).length, 3, 'O8 root 多了一个克隆节点（2 → 3）')
  const cloneRoot = oAt(oDisk1.root, 2)
  eq(cloneRoot.name, '登录卡片 副本', 'O9 克隆根节点 name 追加「 副本」')
  eq((cloneRoot.children || []).length, 2, 'O10 整棵子树深拷贝（2 个直接子节点）')
  const cloneIds = collectIds(cloneRoot)
  eq(cloneIds.length, 4, 'O11 克隆子树节点数一致（4 个）')
  ok(cloneIds.length === 4 && cloneIds.every(function (id) { return srcIds.indexOf(id) < 0 }),
    'O12 克隆子树 id 全部重新生成（没沿用源 id）')
  const allOIds = collectIds(oDisk1.root)
  eq(new Set(allOIds).size, allOIds.length, 'O13 整页 id 仍然唯一')
  eqJson(cpA.ids, [cloneRoot.id], 'O14 返回的 ids = 克隆出来的根节点 id')
  const bare = function (n) {
    const c = JSON.parse(JSON.stringify(n))
    ;(function walk(x) {
      delete x.id
      delete x.name
      if (Array.isArray(x.children)) x.children.forEach(walk)
      if (x.template && typeof x.template === 'object') walk(x.template)
    })(c)
    return c
  }
  eqJson(bare(cloneRoot), bare(oAt(oDisk1.root, 0)), 'O15 除 id/name 外内容与源逐字节一致（含 list.template）')
  // ② from = 节点 id
  const cpB = await call('ui_nodes_add', { project: '工具项目', page: oId, from: 'src-icon' })
  eq(cpB && cpB.ok, true, 'O16 from 传节点 id → ok')
  eqJson(cpB.from, 'root.children[1]', 'O17 id 定位到真实路径（root.children[1]）')
  const oDisk2 = readPageDisk('工具项目', oId)
  const iconClone = oAt(oDisk2.root, 3)
  eq(iconClone.name, 'star', 'O18 icon.name 是图标枚举 → 不加「 副本」（否则会被宿主拒）')
  ok(typeof iconClone.id === 'string' && Array.isArray(cpB.ids) && iconClone.id === cpB.ids[0],
    'O19 icon 克隆 id 已重新生成并落盘')
  ok(typeof iconClone.id === 'string' && iconClone.id !== 'src-icon', 'O20 icon 克隆没沿用源 id')
  // ③ 深拷贝独立性：改源 → 克隆不变
  const updSrc = await call('ui_node_update', {
    project: '工具项目', page: oId, path: 'root.children[0].children[0]', patch: { text: '改过的源' }
  })
  eq(updSrc && updSrc.ok, true, 'O21 改源节点文字 → ok')
  const oDisk3 = readPageDisk('工具项目', oId)
  eq(oAt(oAt(oDisk3.root, 2), 0).text, '标题', 'O22 克隆与源互不影响（深拷贝，不是引用）')
  eq(oAt(oAt(oDisk3.root, 0), 0).text, '改过的源', 'O23 源节点自己的改动生效')
  // ④ name 超 40 字：截断的是原名，后缀保留
  const longName = '长'.repeat(40)
  await call('ui_node_update', { project: '工具项目', page: oId, path: 'root.children[0]', patch: { name: longName } })
  const cpC = await call('ui_nodes_add', { project: '工具项目', page: oId, from: 'root.children[0]' })
  eq(cpC && cpC.ok, true, 'O24 源名字 40 字时仍能克隆 → ok')
  const longClone = oAt(readPageDisk('工具项目', oId).root, 4)
  eq(String(longClone.name || '').length, 40, 'O25 克隆名 ≤ 40 字（先截原名再加后缀）')
  ok(/ 副本$/.test(String(longClone.name || '')), 'O26 截断后仍以「 副本」结尾')
  // ⑤ 错误契约 + 不落盘
  const oBefore = readText(pageFile('工具项目', oId))
  const bothO = await callErr('ui_nodes_add', {
    project: '工具项目', page: oId, from: 'root.children[0]', nodes: [{ type: 'text', text: 'x' }]
  })
  eq((bothO.error || {}).code, 'E_BAD_ARGS', 'O27 nodes 与 from 同时给 → E_BAD_ARGS')
  ok(/二选一/.test((bothO.error || {}).message || ''), 'O28 message 说明 nodes / from 二选一')
  const missPath = await callErr('ui_nodes_add', { project: '工具项目', page: oId, from: 'root.children[99]' })
  eq((missPath.error || {}).code, 'E_NOT_FOUND', 'O29 from 指向不存在的路径 → E_NOT_FOUND')
  const missId = await callErr('ui_nodes_add', { project: '工具项目', page: oId, from: 'no-such-id' })
  eq((missId.error || {}).code, 'E_NOT_FOUND', 'O30 from 指向不存在的 id → E_NOT_FOUND')
  const neitherO = await callErr('ui_nodes_add', { project: '工具项目', page: oId })
  eq((neitherO.error || {}).code, 'E_BAD_ARGS', 'O31 nodes / from 都不给 → E_BAD_ARGS')
  const badParentO = await callErr('ui_nodes_add', {
    project: '工具项目', page: oId, parent: 'root.children[99]', from: 'root.children[0]'
  })
  eq((badParentO.error || {}).code, 'E_BAD_ARGS', 'O32 parent 不存在 → E_BAD_ARGS')
  eq(((await callErr('ui_nodes_add', { project: '工具项目', page: 'no-such-page', from: 'root' })).error || {}).code,
    'E_NOT_FOUND', 'O33 page 不存在 → E_NOT_FOUND')
  eq(readText(pageFile('工具项目', oId)), oBefore, 'O34 所有失败都没有落盘')
  // ⑥ 冻结入参 + 参数表 + 备份纪律
  const frozenAdd = await call('ui_nodes_add', deepFreeze({ project: '工具项目', page: oId, from: 'src-icon' }))
  ok(frozenAdd && frozenAdd.ok === true, 'O35 冻结入参 + from 也能克隆（不把冻结对象塞进页面树）')
  const defAdd = tools.get('ui_nodes_add')
  ok(!!defAdd.parameters.from && defAdd.parameters.from.type === 'string', 'O36 参数表有 from（string）')
  ok(!defAdd.parameters.nodes.required, 'O37 nodes 不再是必填（与 from 二选一）')
  eq(Object.keys(defAdd.parameters).length, 5, 'O38 ui_nodes_add 5 个参数（含 v7 的 from）')
  ok(/from/.test(defAdd.description || ''), 'O39 描述说明 from（复制节点、id 全换、name 加「 副本」）')
  const oBak = bakFilesFor('工具项目', oId).length
  ok(oBak > 0 && oBak <= 5, 'O40 克隆同样走 .backup，且备份仍只留最近 5 份')

  // ── Q ui_help（2026-12-10）：自描述能力清单 ─────────────────────────
  //   目标：任何会话只凭 16 个工具描述 + ui_help，就能查清 UI 话布能写什么/怎么动，
  //   不需要主人转述。字段表必须从宿主真实表生成（不是手抄），这里逐类型逐字段比对。
  section('Q ui_help：自描述能力清单（topic 五档 / 表与真实白名单一致 / 16 个描述都指向它）')
  // 解析 fields 表：`| col/row/card | gap pad … |` → { typeSet, byType }
  function parseHelpFieldRows(helpText) {
    const typeSet = new Set()
    const byType = {}
    String(helpText || '').split('\n').forEach(function (line) {
      if (line.charAt(0) !== '|') return
      const cells = line.split('|')
      const first = (cells[1] || '').trim()
      const second = (cells[2] || '').trim()
      if (!first || first === '控件' || /^-+$/.test(first)) return
      const fields = second.split(/\s+/).filter(function (x) { return !!x })
        .map(function (x) { return x.replace(/\*$/, '') })
      first.split('/').forEach(function (t) {
        typeSet.add(t)
        byType[t] = fields.slice()
      })
    })
    return { typeSet: typeSet, byType: byType }
  }

  const helpAll = await call('ui_help', {})
  eq(helpAll && helpAll.ok, true, 'Q1 ui_help 无参 → ok')
  eq(helpAll && helpAll.topic, 'all', 'Q2 缺省 topic = all')
  ok(typeof (helpAll || {}).help === 'string' && helpAll.help.length > 0, 'Q3 返回 markdown 字符串')
  eq(helpAll && helpAll.chars, (helpAll.help || '').length, 'Q4 chars = markdown 实际字符数')
  eq(helpAll && helpAll.max, 4096, 'Q5 声明输出上限 4096')
  ;['## topics', '## fields', '## actions', '## state', '## errors'].forEach(function (h) {
    ok((helpAll.help || '').indexOf(h) >= 0, 'Q6 all 含五段标题 ' + h)
  })
  eq(api.uiToolHelpMarkdown('all'), helpAll.help, 'Q7 工具输出 = uiToolHelpMarkdown("all")（同一份内容）')

  // ② fields 表控件类型集合 = UI_STORE_FIELDS_BY_TYPE 的键；每个类型的字段集合也逐个相等
  const helpFields = await call('ui_help', { topic: 'fields' })
  const parsedFields = parseHelpFieldRows(helpFields.help || '')
  eqJson(Array.from(parsedFields.typeSet).sort(), Object.keys(api.UI_STORE_FIELDS_BY_TYPE).sort(),
    'Q8 fields 表的控件类型集合 = UI_STORE_FIELDS_BY_TYPE 的键（集合相等，防漏）')
  eqJson(Array.from(parsedFields.typeSet).sort(), Object.keys(api.UI_STORE_TYPES).sort(),
    'Q9 fields 表的控件类型集合 = UI_STORE_TYPES 的键')
  Object.keys(api.UI_STORE_FIELDS_BY_TYPE).forEach(function (type) {
    eqJson((parsedFields.byType[type] || []).slice().sort(),
      Object.keys(api.UI_STORE_FIELDS_BY_TYPE[type]).sort(),
      'Q10 「' + type + '」行的字段 = 真实白名单（生成而非手抄）')
  })
  // ③ 抽样：text / badge / divider / frame / button 各验 3 个字段确实在对应白名单里
  const helpSamples = {
    text: ['text', 'role', 'color'],
    badge: ['text', 'bg', 'radius'],
    divider: ['inset', 'color', 'thickness'],
    frame: ['w', 'h', 'radius'],
    button: ['text', 'variant', 'bg'],
  }
  Object.keys(helpSamples).forEach(function (type) {
    helpSamples[type].forEach(function (f) {
      ok(api.UI_STORE_FIELDS_BY_TYPE[type][f] === 1,
        'Q11 抽样：' + type + '.' + f + ' 真在 UI_STORE_FIELDS_BY_TYPE 里')
      ok((parsedFields.byType[type] || []).indexOf(f) >= 0,
        'Q11 抽样：字段表里也有 ' + type + '.' + f)
    })
  })
  // ④ 别名（fontSize / borderWidth / borderRadius / color / underline）都在表里被标注
  const fieldsHelpText = helpFields.help || ''
  ;['fontSize', 'borderWidth', 'borderRadius', 'color', 'underline'].forEach(function (f) {
    ok(fieldsHelpText.indexOf(f + '*') >= 0, 'Q12 表里标了别名 ' + f + '*')
  })
  ;[['fontSize', 'size'], ['fontWeight', 'weight'], ['borderWidth', 'thickness'],
    ['borderRadius', 'radius'], ['color', 'fg'], ['textDecoration', 'underline']].forEach(function (pair) {
    ok(fieldsHelpText.indexOf(pair[0] + '↔' + pair[1]) >= 0,
      'Q13 别名说明 ' + pair[0] + '↔' + pair[1])
  })

  // ⑥ actions 含全部动作关键字；state / errors 覆盖任务书点名的内容
  const helpActions = await call('ui_help', { topic: 'actions' })
  ;['go:', 'back:', 'select:', 'copy:', 'toggle:', 'show:', 'hide:', 'open:', 'close', 'scroll:'].forEach(function (k) {
    ok((helpActions.help || '').indexOf(k) >= 0, 'Q14 actions 含动作关键字 ' + k)
  })
  ok((helpActions.help || '').indexOf('on 两种写法') >= 0, 'Q15 actions 说明 on 的两种写法')
  ok((helpActions.help || '').indexOf('{"click":"select:tab:b"}') >= 0, 'Q16 actions 给出对象写法示例')
  const helpState = await call('ui_help', { topic: 'state' })
  ;['group', 'value', 'when', 'page.state', 'default'].forEach(function (k) {
    ok((helpState.help || '').indexOf(k) >= 0, 'Q17 state 含 ' + k)
  })
  const helpErrors = await call('ui_help', { topic: 'errors' })
  ;['E_SHRINK', 'force:true', 'E_BAD_SPEC', 'E_BAD_ARGS', 'E_NOT_FOUND', 'E_EXISTS'].forEach(function (k) {
    ok((helpErrors.help || '').indexOf(k) >= 0, 'Q18 errors 含 ' + k)
  })
  ;[helpFields, helpActions, helpState, helpErrors].forEach(function (v) {
    ok((helpAll.help || '').indexOf(v.help) >= 0, 'Q19 all 里原样嵌入了 topic=' + v.topic + ' 的内容')
  })
  const badTopic = await callErr('ui_help', { topic: 'nope' })
  eq((badTopic.error || {}).code, 'E_BAD_ARGS', 'Q20 未知 topic → E_BAD_ARGS')

  // ⑤ 16 个工具描述都含「ui_help」提示（含 ui_help 自己）
  eq(tools.size, 16, 'Q21 正好 16 个 ui_* 工具（15 个业务工具 + ui_help）')
  const HELP_HINT = '字段/动作拿不准时先调 ui_help（不用猜）'
  TOOL_NAMES.forEach(function (n) {
    const desc = (tools.get(n) || {}).description || ''
    ok(desc.indexOf('ui_help') >= 0, 'Q22 ' + n + ' 的描述提到 ui_help')
    ok(desc.indexOf(HELP_HINT) >= 0, 'Q23 ' + n + ' 的描述含统一提示语')
  })

  // ⑦ 输出长度 ≤ 4096 字符（每档都查）；ui_page_write 描述写明 E_SHRINK + force
  ok(helpAll.chars <= 4096, 'Q24 all 输出 ≤ 4096 字符（实际 ' + helpAll.chars + '）')
  for (const t of ['fields', 'actions', 'state', 'errors']) {
    const v = await call('ui_help', { topic: t })
    ok(v.chars <= 4096, 'Q24 topic=' + t + ' 输出 ≤ 4096 字符（实际 ' + v.chars + '）')
  }
  const pwHelpDesc = (tools.get('ui_page_write') || {}).description || ''
  ok(pwHelpDesc.indexOf('E_SHRINK') >= 0, 'Q25 ui_page_write 描述写明 E_SHRINK')
  ok(pwHelpDesc.indexOf('force:true') >= 0, 'Q26 ui_page_write 描述写明 force:true 放行')

  // ⑧ render：模型看到的是 Markdown 原文，而不是带 \n 转义的 JSON 字符串
  const helpRendered = tools.get('ui_help').output.render({},
    JSON.stringify({ ok: true, topic: 'all', chars: 3, max: 4096, help: '## fields\nx' }))
  eq(helpRendered[0] && helpRendered[0].text, '## fields\nx', 'Q27 render 把 help 当 Markdown 原文输出')

  // ⑨ 文档镜像：docs/UI-CHEATSHEET.md 与 ui_help(all) 同内容（以 ui_help 为准）
  const normHelp = function (s) { return String(s == null ? '' : s).replace(/\r\n/g, '\n').trim() }
  const cheatSheet = readText(path.join(ROOT, 'docs', 'UI-CHEATSHEET.md'))
  ok(!!cheatSheet, 'Q28 docs/UI-CHEATSHEET.md 存在')
  eq(normHelp(cheatSheet), normHelp(helpAll.help), 'Q29 文档与 ui_help(all) 同内容（镜像，非手抄）')
  ok(normHelp(cheatSheet).indexOf('以 ui_help 输出为准') >= 0, 'Q30 文档写明「以 ui_help 输出为准」')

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
