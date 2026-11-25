#!/usr/bin/env node
// UI 话布 v2 · 迁移工具回归：md 里的 ```ui 块 → 页面 JSON
//   node tools/test-ui-migrate.cjs
//
// 全部在**临时目录**里跑（os.tmpdir()），真实 canvas-docs 一个字节都不碰 ✓
//
// 覆盖（对应 task-27 的六条）：
//   ① 干跑不写盘、不改 md（对比内容 + mtime）
//   ② --write 后：项目/页面数正确、project.json 的 size 来自第一块、页面 name 去重
//   ③ md 里的块被删掉、正文保留、块前后空行压成一个（文件本身 CRLF/LF 各自保留）
//   ④ 备份目录结构与内容完整；--undo 能还原
//   ⑤ 坏块（JSON 语法错）干跑里被列出、--write 时跳过并计数（不中断）
//   ⑥ 子目录 md 也能迁（项目名带目录前缀，避免撞名）
//   另加：项目目录已存在时拒绝执行；--project 统一到一个项目
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const { spawnSync } = require('child_process')

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-migrate-'))
const TOOL = path.join(__dirname, 'migrate-ui-blocks.cjs')

let pass = 0
let fail = 0
function ok(c, m) { if (c) { pass++ } else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) { ok(a === b, m + '（实际 ' + JSON.stringify(a) + '，期望 ' + JSON.stringify(b) + '）') }
function jeq(a, b, m) { eq(JSON.stringify(a), JSON.stringify(b), m) }
function section(t) { console.log('\n── ' + t + ' ──') }

// ── 跑工具（默认在 WS 里跑：工具默认把 cwd 当工作区）──────────────────
function run(args, cwd) {
  const r = spawnSync(process.execPath, [TOOL].concat(args), {
    cwd: cwd || WS,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
  const out = (r.stdout || '') + (r.stderr || '')
  let json = null
  const i = out.indexOf('{')
  if (i >= 0) { try { json = JSON.parse(out.slice(i)) } catch (_) { json = null } }
  return { code: typeof r.status === 'number' ? r.status : -1, out: out, json: json }
}

// ── 目录快照（内容 + 大小 + mtime，用来证明"只读"）────────────────────
function snapshot(root) {
  const out = []
  const walk = function (d, prefix) {
    let ents = []
    try { ents = fs.readdirSync(d, { withFileTypes: true }) } catch (_) { return }
    for (const e of ents) {
      const rel = prefix ? prefix + '/' + e.name : e.name
      const abs = path.join(d, e.name)
      if (e.isDirectory()) { out.push({ rel: rel + '/', dir: true }); walk(abs, rel) } else {
        const st = fs.statSync(abs)
        out.push({
          rel: rel,
          size: st.size,
          mtime: Math.round(st.mtimeMs),
          sha: crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex')
        })
      }
    }
  }
  walk(root, '')
  return out.sort(function (a, b) { return a.rel < b.rel ? -1 : (a.rel > b.rel ? 1 : 0) })
}

function write(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, text, 'utf8')
}

function read(p) { return fs.readFileSync(p, 'utf8') }

function exists(p) { return fs.existsSync(p) }

// 带明确换行符的文本（CRLF/LF 都要覆盖）
function mk(lines, eol) { return lines.join(eol) }

/* ── 测试工作区：把 6 份 md 按真实形态铺开 ─────────────────────────────
 *   A-设置.md       CRLF · 2 块（settings 有 size/platform，main 只有 size）+ 真·待改小节
 *   B-空.md         没有块
 *   sub/C-列表.md   LF   · 1 块（放在子目录里 → 项目名要带前缀）
 *   D-坏.md         LF   · 1 好块 + 1 坏块（JSON 语法错）
 *   E-重名.md       LF   · 3 块同 screen（去重 same/same-2/same-3）；块前有 2 个空行
 *   F-未闭合.md     LF   · ```ui 没闭合 → 整篇跳过
 */
function setupWorkspace(ws) {
  const docs = path.join(ws, 'canvas-docs')

  const A = mk([
    '# A 文档',
    '',
    '## 一、设置页',
    '',
    '```ui',
    '{ "screen": "settings", "platform": "ios", "size": [375, 812], "root": { "type": "col", "children": [ { "type": "text", "text": "设置" } ] } }',
    '```',
    '',
    '### 交付说明：设置页',
    '',
    '- 保留这段正文',
    '',
    '## 二、主面板',
    '',
    '```ui',
    '{ "screen": "main", "size": [400, 900], "root": { "type": "col", "children": [ { "type": "text", "text": "主面板" } ] } }',
    '```',
    '',
    '### 交付说明：主面板',
    '',
    '- 也保留这一段',
    '',
    '## 待改（注释）',
    '',
    '- [ ] `main.t1` —— 标题小一档',
    '- [x] `settings.x` —— 已处理',
    ''
  ], '\r\n')

  const B = mk(['# B 空文档', '', '没有块。', ''], '\n')

  const C = mk([
    '# C 列表',
    '',
    '## 列表',
    '',
    '```ui',
    '{ "screen": "list", "size": [360, 640], "platform": "android", "root": { "type": "col", "children": [] } }',
    '```',
    '',
    '- 子目录里的正文要保留',
    ''
  ], '\n')

  const D = mk([
    '# D 坏块',
    '',
    '## 好块',
    '',
    '```ui',
    '{ "screen": "ok", "platform": "web", "size": [400, 900], "root": { "type": "col", "children": [] } }',
    '```',
    '',
    '## 坏块（这块 JSON 是坏的）',
    '',
    '```ui',
    '{ "screen": "broken", "root": { "type": } }',
    '```',
    '',
    '## 尾巴',
    '',
    '保留这一段。',
    ''
  ], '\n')

  const E = mk([
    '# E 重名',
    '',
    '',
    '## 第一屏',
    '',
    '',
    '```ui',
    '{ "screen": "same", "root": { "type": "col", "children": [] } }',
    '```',
    '',
    '',
    '## 第二屏',
    '',
    '```ui',
    '{ "screen": "same", "root": { "type": "col", "children": [] } }',
    '```',
    '',
    '## 第三屏',
    '',
    '',
    '```ui',
    '{ "screen": "same", "root": { "type": "col", "children": [] } }',
    '```',
    ''
  ], '\n')

  const F = mk([
    '# F 未闭合',
    '',
    '```ui',
    '{ "screen": "x", "root": { "type": "col", "children": [] } }',
    ''
  ], '\n')

  const files = {}
  write(path.join(docs, 'A-设置.md'), A)
  write(path.join(docs, 'B-空.md'), B)
  write(path.join(docs, 'sub', 'C-列表.md'), C)
  write(path.join(docs, 'D-坏.md'), D)
  write(path.join(docs, 'E-重名.md'), E)
  write(path.join(docs, 'F-未闭合.md'), F)
  files['A-设置.md'] = A
  files['B-空.md'] = B
  files['sub/C-列表.md'] = C
  files['D-坏.md'] = D
  files['E-重名.md'] = E
  files['F-未闭合.md'] = F
  return files
}

console.log('\n══ UI 话布 v2 · 迁移工具（md 里的 ```ui 块 → 页面 JSON）══')
console.log('临时工作区：' + TMP)
console.log('（真实 canvas-docs 不参与本次测试）')

const WS = path.join(TMP, 'ws')
const DOCS = path.join(WS, 'canvas-docs')
const ORIG = setupWorkspace(WS)

// ═══════════════════════════════════════════════════════════════════════
section('① 干跑：只统计、不写盘、不改 md')
// ═══════════════════════════════════════════════════════════════════════
const before1 = snapshot(DOCS)
const r1 = run(['--json'])
eq(r1.code, 0, '干跑退出码 0')
ok(!!r1.json, '干跑 --json 能解析出清单')
const p1 = r1.json || {}
const s1 = p1.stats || {}
eq(s1.scanned, 6, '扫到 6 份 md')
eq(s1.withBlocks, 5, '其中 5 份含 ```ui 块（含未闭合的那份）')
eq(s1.blocks, 8, '闭合块 8 个')
eq(s1.ok, 7, '可解析 7 个')
eq(s1.bad, 1, '坏块 1 个')
eq(s1.unclosed, 1, '未闭合围栏 1 处')
eq(s1.skippedFiles, 1, '未闭合 → 整篇跳过 1 份')
eq(s1.projects, 4, '将生成 4 个项目')
eq(s1.pages, 7, '将生成 7 页')
eq(s1.blocksToRemove, 7, '将从 md 删掉 7 个块')
ok(!exists(path.join(WS, 'ui-projects')), '干跑没建 ui-projects')
jeq(snapshot(DOCS), before1, '干跑前后 canvas-docs 逐字节 + mtime 完全一致')
ok(!exists(path.join(WS, 'docs', 'MIGRATION-REPORT.md')), '--json 干跑不写报告（--json 隐含 no-report）')

// 未闭合的文件：有跳过原因、不建项目
const fF = (p1.files || []).filter(function (f) { return f.rel === 'F-未闭合.md' })[0]
ok(!!fF, '清单里列出 F-未闭合.md')
ok(fF && !!fF.skipReason, 'F 被标记为整篇跳过') 
eq(fF && fF.unclosed, 1, 'F 的未闭合围栏数 = 1')
ok(!(p1.projects || []).some(function (p) { return p.name === 'F-未闭合' }), 'F 不产生项目')

// ═══════════════════════════════════════════════════════════════════════
section('①-b 默认干跑会写报告，但只写 docs/ 那一个文件')
// ═══════════════════════════════════════════════════════════════════════
const r1b = run([])
eq(r1b.code, 0, '默认干跑退出码 0')
const reportPath = path.join(WS, 'docs', 'MIGRATION-REPORT.md')
ok(exists(reportPath), '报告写到 docs/MIGRATION-REPORT.md')
const rep = exists(reportPath) ? read(reportPath) : ''
ok(rep.indexOf('干跑') >= 0, '报告标出"干跑"（没写盘）')
ok(rep.indexOf('## 一、汇总') >= 0, '报告有汇总小节')
ok(rep.indexOf('JSON 解析失败') >= 0, '报告点名坏块原因')
ok(rep.indexOf('未闭合') >= 0, '报告提到未闭合围栏')
ok(rep.indexOf('| A-设置.md |') >= 0, '报告逐块列出 A-设置.md')
ok(rep.indexOf('| 将生成 / 已生成页面 | 7 |') >= 0, '报告汇总页数 = 7')
ok(rep.indexOf('六、节点树告警') >= 0, '报告有「节点树告警」小节')
ok(rep.indexOf('--write') >= 0, '报告写了 --write 的执行顺序')
jeq(snapshot(DOCS), before1, '写报告同样没动 canvas-docs')

// ═══════════════════════════════════════════════════════════════════════
section('② --write：项目/页面结构、项目尺寸取自第一块、重名去重')
// ═══════════════════════════════════════════════════════════════════════
const r2 = run(['--json', '--write'])
eq(r2.code, 0, '--write 退出码 0（坏块不中断）')
const p2 = r2.json || {}
const w2 = p2.written || {}
eq(w2.projects, 4, '建了 4 个项目')
eq(w2.pages, 7, '写了 7 页')
eq(w2.mdFiles, 4, '改了 4 份 md（B 无块、F 整篇跳过）')
eq(w2.blocksRemoved, 7, '从 md 删掉 7 个块')

const projectsRoot = path.join(WS, 'ui-projects')
const projDirs = fs.readdirSync(projectsRoot).sort()
jeq(projDirs, ['A-设置', 'D-坏', 'E-重名', 'sub-C-列表'], '项目目录名（子目录 md 带前缀）')

const pjA = JSON.parse(read(path.join(projectsRoot, 'A-设置', 'project.json')))
eq(pjA.version, 2, 'A/project.json version = 2')
eq(pjA.name, 'A-设置', 'A/project.json name')
jeq(pjA.size, [375, 812], 'A/project.json size 来自第一块 [375,812]')
eq(pjA.platform, 'ios', 'A/project.json platform 来自第一块 ios')
ok(/^pj-[0-9a-z]{8}$/.test(pjA.id), 'project id 形如 pj-xxxxxxxx（' + pjA.id + '）')
eq(pjA.order.length, 2, 'A/project.json order 有 2 页')

const pagesA = pjA.order.map(function (id) { return JSON.parse(read(path.join(projectsRoot, 'A-设置', 'pages', id + '.json'))) })
jeq(pagesA.map(function (p) { return p.name }), ['settings', 'main'], 'A 页名按块顺序 settings / main')
jeq(pagesA[0].size, [375, 812], 'settings 页 size 取块内值')
eq(pagesA[0].platform, 'ios', 'settings 页 platform 取块内值')
jeq(pagesA[1].size, [400, 900], 'main 页 size 取块内值')
eq(pagesA[1].platform, null, 'main 没写 platform → null（继承项目）')
eq(pagesA[0].version, 2, '页面 version = 2')
ok(/^p-[0-9a-z]{8}$/.test(pagesA[0].id), '页面 id 形如 p-xxxxxxxx（' + pagesA[0].id + '）')
ok(pagesA[0].root && pagesA[0].root.type === 'col', '页面 root 是块里的节点树')
eq(pagesA[0].paper, 'light', '没有 dark 主题 → paper=light')
ok(Array.isArray(pagesA[0].notes), '页面 notes 是数组')
jeq(pagesA[0].notes, [], 'settings 不带 main 的待改条目（按 screen 前缀归属）')
jeq(pagesA[1].notes, ['标题小一档'], 'main 只带自己那条未勾选的待改（已勾选的不带）')

// 项目尺寸兜底：E 第一块啥都没写 → 400×900 / web
const pjE = JSON.parse(read(path.join(projectsRoot, 'E-重名', 'project.json')))
jeq(pjE.size, [400, 900], 'E 第一块没有 size → 项目兜底 [400,900]')
eq(pjE.platform, 'web', 'E 没有 platform → 项目兜底 web')

// 重名去重
const namesE = pjE.order.map(function (id) { return JSON.parse(read(path.join(projectsRoot, 'E-重名', 'pages', id + '.json'))).name })
jeq(namesE, ['same', 'same-2', 'same-3'], '同项目内重名 → same / same-2 / same-3')

// C 的页
const pjC = JSON.parse(read(path.join(projectsRoot, 'sub-C-列表', 'project.json')))
const pagesC = pjC.order.map(function (id) { return JSON.parse(read(path.join(projectsRoot, 'sub-C-列表', 'pages', id + '.json'))) })
jeq(pagesC.map(function (p) { return p.name }), ['list'], '子目录 md 的页 list')
jeq(pjC.size, [360, 640], '子目录项目的 size 来自第一块')
eq(pjC.platform, 'android', '子目录项目的 platform 来自第一块')

// ═══════════════════════════════════════════════════════════════════════
section('③ md：块被删掉、正文保留、接缝空行压成一个、换行符原样')
// ═══════════════════════════════════════════════════════════════════════
const A2 = read(path.join(DOCS, 'A-设置.md'))
ok(A2.indexOf('```ui') < 0, 'A 里一个 ```ui 围栏都不剩')
ok(A2.indexOf('### 交付说明：设置页') >= 0, 'A 的交付说明标题保留')
ok(A2.indexOf('- 保留这段正文') >= 0, 'A 的正文条目保留')
ok(A2.indexOf('- [ ] `main.t1` —— 标题小一档') >= 0, 'A 的待改小节原样保留')
ok(A2.indexOf('\r\n') >= 0, 'A 仍是 CRLF')
eq((A2.match(/(^|[^\r])\n/g) || []).length, 0, 'A 没有混入裸 LF（CRLF 原样保留）')
ok(A2.indexOf('## 一、设置页\r\n\r\n### 交付说明：设置页') >= 0, 'A 第一处接缝空行 → 恰好 1 个空行')
ok(A2.indexOf('## 二、主面板\r\n\r\n### 交付说明：主面板') >= 0, 'A 第二处接缝空行 → 恰好 1 个空行')

const E2 = read(path.join(DOCS, 'E-重名.md'))
eq(E2.indexOf('```ui'), -1, 'E 的 3 个块都删掉')
ok(E2.indexOf('## 第一屏\n\n## 第二屏') >= 0, 'E 接缝处 2+2 个空行 → 压成 1 个')
ok(E2.indexOf('## 第二屏\n\n## 第三屏') >= 0, 'E 第二处接缝同样压成 1 个')
ok(E2.indexOf('# E 重名\n\n\n## 第一屏') >= 0, '非接缝处的连续空行原样保留（没被顺手改写）')

const C2 = read(path.join(DOCS, 'sub', 'C-列表.md'))
eq(C2.indexOf('```ui'), -1, '子目录 C 的块删掉')
ok(C2.indexOf('- 子目录里的正文要保留') >= 0, '子目录 C 的正文保留')
eq(C2.indexOf('\r\n'), -1, 'C 是 LF 文件 → 删除后仍是 LF')

const B2 = read(path.join(DOCS, 'B-空.md'))
eq(B2, ORIG['B-空.md'], '没有块的 B 一字未动')
const F2 = read(path.join(DOCS, 'F-未闭合.md'))
eq(F2, ORIG['F-未闭合.md'], '未闭合的 F 一字未动（半截文档不动）')

// ═══════════════════════════════════════════════════════════════════════
section('⑤ 坏块：干跑里点名、--write 跳过且不中断、md 里留着')
// ═══════════════════════════════════════════════════════════════════════
const dBlocks = ((p2.files || []).filter(function (f) { return f.rel === 'D-坏.md' })[0] || {}).blocks || []
eq(dBlocks.length, 2, 'D 有 2 个块')
eq(dBlocks.filter(function (b) { return b.ok }).length, 1, '其中 1 个可解析')
const badOne = dBlocks.filter(function (b) { return !b.ok })[0]
ok(badOne && badOne.error.indexOf('JSON 解析失败') >= 0, '坏块错误原因写明 JSON 解析失败')
eq((p2.stats || {}).bad, 1, '--write 统计坏块 1 个（跳过而不中断）')

const D2 = read(path.join(DOCS, 'D-坏.md'))
ok(D2.indexOf('```ui') >= 0, 'D 的坏块围栏还留在 md 里（没迁走的不许删）')
ok(D2.indexOf('"screen": "broken"') >= 0, 'D 的坏块内容原样留着')
eq(D2.indexOf('"screen": "ok"'), -1, 'D 的好块已迁走并删除')
const pjD = JSON.parse(read(path.join(projectsRoot, 'D-坏', 'project.json')))
eq(pjD.order.length, 1, 'D 项目只有 1 页（坏块没进来）')

// ═══════════════════════════════════════════════════════════════════════
section('④ 备份：整文件、保留目录结构；--undo 能逐字节还原')
// ═══════════════════════════════════════════════════════════════════════
const bkRoot = path.join(DOCS, '.ui-blocks-backup')
ok(exists(bkRoot), '备份根目录 canvas-docs/.ui-blocks-backup 存在')
const stamps = exists(bkRoot) ? fs.readdirSync(bkRoot).sort() : []
eq(stamps.length, 1, '本次只有一个时间戳目录')
ok(/^\d{8}-\d{6}(-\d+)?$/.test(stamps[0] || ''), '备份目录名是 YYYYMMDD-HHMMSS（' + stamps[0] + '）')
const bk = path.join(bkRoot, stamps[0] || '')
ok(exists(path.join(bk, 'A-设置.md')), '备份里有 A-设置.md')
ok(exists(path.join(bk, 'sub', 'C-列表.md')), '备份保留子目录结构（sub/C-列表.md）')
ok(exists(path.join(bk, 'D-坏.md')) && exists(path.join(bk, 'E-重名.md')), '备份里有 D / E')
ok(!exists(path.join(bk, 'B-空.md')), '没改动的 B 不进备份（只备份要改的）')
ok(!exists(path.join(bk, 'F-未闭合.md')), '跳过的 F 不进备份')
eq(read(path.join(bk, 'A-设置.md')), ORIG['A-设置.md'], '备份的 A 与原文逐字节一致（CRLF 也在）')
ok(exists(path.join(bk, '_manifest.json')), '备份里有 _manifest.json（记录本次动了什么）')
const manifest = exists(path.join(bk, '_manifest.json')) ? JSON.parse(read(path.join(bk, '_manifest.json'))) : {}
eq((manifest.files || []).length, 4, 'manifest 记了 4 份 md')
eq((manifest.projects || []).length, 4, 'manifest 记了 4 个项目')

const rUndo = run(['--undo', bk])
eq(rUndo.code, 0, '--undo 退出码 0')
for (const rel of ['A-设置.md', 'sub/C-列表.md', 'D-坏.md', 'E-重名.md']) {
  eq(read(path.join(DOCS, rel.split('/').join(path.sep))), ORIG[rel], '--undo 把 ' + rel + ' 逐字节还原')
}
ok(rUndo.out.indexOf('项目目录还在') >= 0, '--undo 提示项目目录仍在（下次 --write 会拒绝）')
ok(exists(path.join(projectsRoot, 'A-设置')), '--undo 不删项目目录（只还原 md，页面数据留着）')

// ═══════════════════════════════════════════════════════════════════════
section('⑦ 项目目录已存在 → 拒绝写（不覆盖、不改 md）')
// ═══════════════════════════════════════════════════════════════════════
const snapBeforeRefuse = snapshot(DOCS)
const rRefuse = run(['--write'])
eq(rRefuse.code, 2, '再跑 --write 退出码 2')
ok(rRefuse.out.indexOf('已经存在') >= 0, '报错说清项目目录已存在')
jeq(snapshot(DOCS), snapBeforeRefuse, '被拒绝时 canvas-docs 一个字节没动')

// ═══════════════════════════════════════════════════════════════════════
section('⑧ --project：所有块统一进一个项目（跨文件重名也去重）')
// ═══════════════════════════════════════════════════════════════════════
const WS2 = path.join(TMP, 'ws2')
write(path.join(WS2, 'canvas-docs', 'X.md'), mk([
  '# X', '', '```ui',
  '{ "screen": "same", "size": [300, 600], "platform": "ios", "root": { "type": "col", "children": [] } }',
  '```', ''
], '\n'))
write(path.join(WS2, 'canvas-docs', 'sub', 'Y.md'), mk([
  '# Y', '', '```ui',
  '{ "screen": "same", "root": { "type": "col", "children": [] } }',
  '```', ''
], '\n'))
const rP = run(['--write', '--project', '合并项目', '--report', path.join(TMP, 'report-ws2.md')], WS2)
eq(rP.code, 0, '--project --write 退出码 0')
ok(rP.out.indexOf('写入完成') >= 0, '--write 会打印"写入完成"摘要')
ok(rP.out.indexOf('1 个项目 / 2 页') >= 0, '摘要里写明 1 个项目 / 2 页')
const rep2 = path.join(TMP, 'report-ws2.md')
ok(exists(rep2), '--write 也会写报告')
ok(exists(rep2) && read(rep2).indexOf('已真迁') >= 0, '--write 的报告标出"已真迁"')
ok(exists(rep2) && read(rep2).indexOf('合并项目') >= 0, '--write 的报告列出项目名')
const pjM = JSON.parse(read(path.join(WS2, 'ui-projects', '合并项目', 'project.json')))
eq(pjM.name, '合并项目', '统一项目名')
jeq(pjM.size, [300, 600], '统一项目 size 取第一块（X 那份）')
eq(pjM.platform, 'ios', '统一项目 platform 取第一块')
const namesM = pjM.order.map(function (id) {
  return JSON.parse(read(path.join(WS2, 'ui-projects', '合并项目', 'pages', id + '.json'))).name
})
jeq(namesM, ['same', 'same-2'], '跨文件重名也去重成 same / same-2')
jeq(fs.readdirSync(path.join(WS2, 'ui-projects')).sort(), ['合并项目'], '没有按文件名另建项目')
eq(read(path.join(WS2, 'canvas-docs', 'X.md')).indexOf('```ui'), -1, '统一项目模式下 X 的块也删掉了')
eq(read(path.join(WS2, 'canvas-docs', 'sub', 'Y.md')).indexOf('```ui'), -1, 'Y 的块也删掉了')

// ═══════════════════════════════════════════════════════════════════════
section('⑨ 边界：缺 canvas-docs / --undo 指空目录')
// ═══════════════════════════════════════════════════════════════════════
const emptyWs = path.join(TMP, 'nowhere')
fs.mkdirSync(emptyWs, { recursive: true })
const rNoWs = run([], emptyWs)
eq(rNoWs.code, 2, '工作区里没有 canvas-docs → 退出码 2')
const rBadUndo = run(['--undo', path.join(TMP, 'no-such-backup')])
eq(rBadUndo.code, 1, '--undo 指不存在的目录 → 退出码 1')

// ═══════════════════════════════════════════════════════════════════════
section('⑩ 与 v2 存储对齐：pc 平台不迁、超长页名截断、历史节点字段只告警')
// ═══════════════════════════════════════════════════════════════════════
const WS3 = path.join(TMP, 'ws3')
const longName = 'P'.repeat(90)
write(path.join(WS3, 'canvas-docs', 'Z.md'), mk([
  '# Z', '',
  '```ui',
  '{ "screen": "pc screen", "platform": "pc", "root": { "type": "col", "children": [] } }',
  '```', '',
  '```ui',
  '{ "screen": "' + longName + '", "root": { "type": "col", "children": [ { "type": "input", "label": "邮箱", "placeholder": "a@b.c" } ] } }',
  '```', ''
], '\n'))
const rZ = run(['--json'], WS3)
eq(rZ.code, 0, '干跑退出码 0')
const jZ = rZ.json || {}
const zPages = (jZ.projects || [])[0] ? jZ.projects[0].pages : []
eq(zPages.length, 2, 'Z 出 2 页')
eq(zPages[0] && zPages[0].platform, null, 'platform "pc" 不在 v2 里 → 页面 platform 取 null（继承）')
eq((jZ.projects || [])[0] && jZ.projects[0].platform, 'web', '项目 platform 兜底 web（不会写成 pc）')
ok((zPages[0] && zPages[0].warnings.some(function (w) { return w.indexOf('不在 v2 的 web/ios/android') >= 0 })) === true,
  'pc 平台会被列为警告')
eq(zPages[1] && zPages[1].name.length, 80, '超过 80 字的 screen 按 v2 上限截断成 80 字')
ok((zPages[1] && zPages[1].warnings.some(function (w) { return w.indexOf('截断') >= 0 })) === true,
  '截断有警告（不静默改名的东西）')
const zIssues = (jZ.files || []).reduce(function (a, f) {
  return a.concat(f.blocks.reduce(function (b, x) { return b.concat(x.nodeIssues || []) }, []))
}, [])
ok(zIssues.some(function (it) { return it.path.indexOf('placeholder') >= 0 && it.msg.indexOf('不支持字段') >= 0 }),
  '历史节点字段 placeholder 被点名为告警（不拦迁移）')
eq((jZ.stats || {}).warnBlocks, 1, '1 个块有节点告警')
ok(!exists(path.join(WS3, 'ui-projects')), '干跑仍然没建 ui-projects')

// ═══════════════════════════════════════════════════════════════════════
console.log('')
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项')
if (fail) {
  console.log('（临时工作区保留在 ' + TMP + '，可直接进去看）')
} else {
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch (_) {}
}
process.exit(fail ? 1 : 0)
