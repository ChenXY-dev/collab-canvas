#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════
// UI 话布 v2 · 一次性迁移工具：canvas-docs 里的 ```ui 块 → 页面 JSON
//
// 用法：
//   node tools/migrate-ui-blocks.cjs                 干跑（只读 canvas-docs；写一份报告）
//   node tools/migrate-ui-blocks.cjs --write         真迁（先备份 → 写项目/页面 → 校验 → 从 md 删块）
//   node tools/migrate-ui-blocks.cjs --undo <备份目录>  把备份的 md 整篇还原回去
//
// 选项：
//   --root <目录>      工作区（默认当前目录）：读 <root>/canvas-docs，写 <root>/ui-projects
//   --project <名>     所有块统一迁到一个项目（默认：一篇 md 一个项目，名字 = 文件名去扩展名）
//   --report <文件>    报告路径（默认 <root>/docs/MIGRATION-REPORT.md；干跑也写）
//   --no-report        不写报告（纯粹只读）
//   --json             只打印机器可读清单（不打印表格、不写报告）
//
// 逻辑（对应 docs/UI-V2-DATA.md「迁移」）：
//   扫 canvas-docs/**/*.md → 用 lib/ui/ui-canvas.js 的 scanUiBlocks 切块、parseSpec 校验
//   块 JSON 的 screen/size/platform/theme/notes/root → 页面
//   name = 块的 screen（同一项目内重名 → screen-2 / screen-3…）
//   size/platform = 块内值（没有就是 null，表示继承项目）
//   project.json 的 size/platform = 该项目第一块的；没有就给 400×900 / web
//   notes = md 里最近一处「## 待改」小节的「- [ ]」行（尽力而为，见 notesFor 注释）
//
// 铁律（这个工具就是靠这几条不闯祸）：
//   · 默认**干跑**：不写 canvas-docs、不建 ui-projects、不改任何 md
//   · --write 的顺序固定为：备份 → 写 JSON → 逐项校验 → 才动 md；任一眼不对就回滚
//   · 坏块（JSON 语法错 / 缺 screen / 缺 root）**不迁也不删**，留在 md 里并在报告里点名
//   · 有未闭合 ```ui 围栏的 md 整篇跳过（半截文档不动 —— 删错位置比不迁更糟）
//   · 换行符：**改造后的 md 保留原文件自己的换行符**（现有 canvas md 是 LF，不能被顺手改成 CRLF）；
//     本工具新产的文件（报告 / 项目 / 页面 JSON）统一 CRLF（本仓库源码的约定）。
//   · 不引入任何依赖（只用 node 内置模块）
// ═══════════════════════════════════════════════════════════════════════
'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const TOOL_DIR = __dirname
const WS_OF_TOOL = path.join(TOOL_DIR, '..')

/* ── 加载渲染器模块（拿 scanUiBlocks / parseSpec）───────────────────────
 * ⚠️ 不能 require()：package.json 里 "type": "module"，.js 会按 ESM 加载，
 *    而 lib/ui/ui-canvas.js 是 IIFE + `module.exports = API` 的老写法 →
 *    require 回来是**空对象**（scanUiBlocks 会 undefined）。宿主和既有测试
 *    （test-ui-blocks / test-ui-canvas）都用 new Function 喂假的 module，这里沿用同一招。
 */
function loadUiCanvas() {
  const p = path.join(WS_OF_TOOL, 'lib', 'ui', 'ui-canvas.js')
  const src = fs.readFileSync(p, 'utf8')
  const mod = { exports: {} }
  new Function('module', 'exports', 'window', src)(mod, mod.exports, {})
  return mod.exports
}

let UI
try {
  UI = loadUiCanvas()
} catch (e) {
  console.error('✗ 读不到渲染器 ' + path.join('lib', 'ui', 'ui-canvas.js') + '：' + ((e && e.message) || e))
  process.exit(2)
}
if (typeof UI.scanUiBlocks !== 'function' || typeof UI.parseSpec !== 'function') {
  console.error('✗ lib/ui/ui-canvas.js 没导出 scanUiBlocks / parseSpec —— 迁移依赖这两个函数')
  process.exit(2)
}

// ── 常量 ───────────────────────────────────────────────────────────────
const DEFAULT_SIZE = [400, 900]
const DEFAULT_PLATFORM = 'web'
// 页面/项目 platform 只认这三个 —— 与 v2 存储（src/features/ui-canvas/40-store.js 的
//   UI_STORE_PLATFORMS）一致；老文档里出现过的 "pc" 会被当成"没法迁"→ 按继承（null）处理并点名。
const PLATFORMS = ['web', 'ios', 'android']
const SIZE_MIN = 8
const SIZE_MAX = 4000
const BACKUP_ROOT = '.ui-blocks-backup'
// 扫描时跳过的目录名：备份目录（自己产的）、v2 项目目录（不是文档）、.git 之类
const SKIP_DIRS = new Set(['node_modules', 'ui-projects', '.git', BACKUP_ROOT])
// 「待改」小节：与 lib/ui/ui-canvas.js 的 TODO_RE 同一条规则（H2–H4 都认）
const TODO_RE = /^#{2,4}\s*待改/
// 与 lib/ui/ui-canvas.js 的 parseAnnotations 同一行格式：- [ ] `路径` —— 文字
const TODO_LINE_RE = /^\s*-\s*\[( |x|X)\]\s*`([^`]+)`\s*——\s*(.+)$/

// ═══════════════════════════════════════════════════════════════════════
// 小工具
// ═══════════════════════════════════════════════════════════════════════

function parseArgs(argv) {
  const opts = {
    root: process.cwd(),
    write: false,
    project: '',
    undo: '',
    report: '',
    noReport: false,
    json: false,
    help: false
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--write') opts.write = true
    else if (a === '--json') opts.json = true
    else if (a === '--no-report') opts.noReport = true
    else if (a === '--dry-run') opts.write = false
    else if (a === '--help' || a === '-h') opts.help = true
    else if (a === '--root') opts.root = path.resolve(nextArg(argv, ++i, a))
    else if (a === '--project') opts.project = nextArg(argv, ++i, a)
    // 2026-11-25（lead 加）：只迁指定的 md（逗号分隔，按相对路径子串匹配）
    //   用途：文档里"示意用的 ui 块"先不迁（迁走会把文档里的例子删掉），只迁真正的设计稿
    else if (a === '--only') opts.only = nextArg(argv, ++i, a).split(',').map(function (s) { return s.trim() }).filter(Boolean)
    else if (a === '--report') opts.report = path.resolve(nextArg(argv, ++i, a))
    else if (a === '--undo') opts.undo = path.resolve(nextArg(argv, ++i, a))
    else die('未知参数：' + a)
  }
  if (opts.json) { opts.noReport = true }
  if (opts.project) {
    const bad = validateProjectName(opts.project)
    if (bad) die('--project 名字不合法：' + bad + '（' + JSON.stringify(opts.project) + '）')
  }
  return opts
}

function nextArg(argv, i, flag) {
  const v = argv[i]
  if (v == null || v === '') die(flag + ' 后面缺参数')
  return v
}

function die(msg) {
  console.error('✗ ' + msg)
  console.error('（node tools/migrate-ui-blocks.cjs --help 看用法）')
  process.exit(2)
}

function usage() {
  console.log([
    '用法：',
    '  node tools/migrate-ui-blocks.cjs [--root <目录>] [--json] [--no-report] [--report <文件>]',
    '  node tools/migrate-ui-blocks.cjs --write [--root <目录>] [--project <名>]',
    '  node tools/migrate-ui-blocks.cjs --undo <备份目录> [--root <目录>]',
    '',
    '默认干跑：只统计 canvas-docs/**/*.md 里的 ```ui 块，改不了任何 md。',
    '--write：先整文件备份到 canvas-docs/.ui-blocks-backup/<YYYYMMDD-HHMMSS>/，',
    '         再写 ui-projects/<项目>/，校验页数对得上，最后才从 md 里删块。',
    '--undo：把备份目录里的 md 整篇还原（先确认对应的 ui-projects 项目已删掉）。'
  ].join('\n'))
}

// 显示宽度：CJK 占两格 → 控制台表格才对得齐
function dispWidth(s) {
  let n = 0
  for (const ch of String(s)) n += (ch.codePointAt(0) > 0x2e80 ? 2 : 1)
  return n
}

function padDisp(s, width) {
  const t = String(s)
  const w = dispWidth(t)
  return w >= width ? t : t + ' '.repeat(width - w)
}

function isBlank(s) { return String(s == null ? '' : s).trim() === '' }

function localIso(d) {
  const x = d || new Date()
  const pad = function (n) { return (n < 10 ? '0' : '') + n }
  const off = -x.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const oh = pad(Math.floor(Math.abs(off) / 60))
  const om = pad(Math.abs(off) % 60)
  return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate()) +
    'T' + pad(x.getHours()) + ':' + pad(x.getMinutes()) + ':' + pad(x.getSeconds()) +
    sign + oh + ':' + om
}

function timestamp(d) {
  const x = d || new Date()
  const pad = function (n) { return (n < 10 ? '0' : '') + n }
  return '' + x.getFullYear() + pad(x.getMonth() + 1) + pad(x.getDate()) + '-' +
    pad(x.getHours()) + pad(x.getMinutes()) + pad(x.getSeconds())
}

function posix(p) { return String(p).replace(/\\/g, '/') }

function readText(p) { return fs.readFileSync(p, 'utf8') }

// ── 项目名 / 页面 id ───────────────────────────────────────────────────

// 目录名合法性：与宿主 uiProjectNameError（src/features/ui-canvas/20-projects.js）
//   **逐条对齐**——名字不合法的话 v2 存储读项目会直接 400，迁了也打不开。
//   规则：非空、≤60、不含 ..、不含 / \、不含控制字符、不含 Windows 非法字符 < > : " | ? *、
//   不以点开头、不以点/空格结尾、不是 Windows 保留设备名。
function validateProjectName(name) {
  const s = String(name == null ? '' : name)
  if (!s) return '空'
  if (s.length > 60) return '太长（>60）'
  if (s.indexOf('..') >= 0) return '不能含 ..'
  if (/[\\/:*?"<>|]/.test(s)) return '含路径分隔符或 Windows 非法字符 \\ / : * ? " < > |'
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(s)) return '含控制字符'
  if (s.charAt(0) === '.') return '不能以点开头'
  if (/[. ]$/.test(s)) return '不能以点或空格结尾'
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) return '是 Windows 保留名'
  return ''
}

// 由 md 相对路径推项目名：子目录用 - 拼成前缀（避免 sub/a.md 与 a.md 撞名）
function projectNameFor(rel) {
  const noExt = rel.replace(/\.md$/i, '')
  const parts = noExt.split(/[\\/]+/).filter(Boolean)
  return parts.join('-')
}

/* 页面名：v2 存储的规则是「非空、≤80 字、不含控制字符」（40-store.js 的 uiStoreValidatePage）。
 * 这里顺手归一化（去掉首尾空白/控制字符、超长截断），并**把改动记成警告**——不静默改人的东西。
 */
function pageNameOf(spec) {
  const raw = spec && spec.screen != null ? String(spec.screen) : ''
  const trimmed = raw.trim()
  // eslint-disable-next-line no-control-regex
  const clean = trimmed.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim()
  const clipped = clean.length > 80 ? clean.slice(0, 80) : clean
  const changes = []
  if (clean !== trimmed) changes.push('screen 里的控制字符已去掉')
  if (clipped !== clean) changes.push('screen 超过 80 字，已按 v2 上限截断')
  return { name: clipped, changes: changes }
}

// 页面 id：契约写的是 `p-` + 8 位 base36 → 这里用内容哈希保证确定性
//   （同一个块重跑两次得到同一个 id，方便对照报告与排错）
function shortId(prefix, seed) {
  const hex = crypto.createHash('sha1').update(String(seed)).digest('hex').slice(0, 12)
  const n = BigInt('0x' + hex)
  let s = n.toString(36)
  while (s.length < 8) s = '0' + s
  return prefix + s.slice(0, 8)
}

// 页面命名的去重：settings 重名 → settings-2 / settings-3（也要避开本来就叫 settings-2 的页）
function uniqueName(base, used) {
  let name = base
  let n = 2
  while (used.has(name)) { name = base + '-' + n; n++ }
  used.add(name)
  return name
}

// ── 块字段的取值与兜底 ─────────────────────────────────────────────────

function pageSizeOf(spec) {
  const s = spec && spec.size
  if (!Array.isArray(s) || s.length !== 2) return null
  const w = Number(s[0])
  const h = Number(s[1])
  if (!Number.isInteger(w) || !Number.isInteger(h)) return null
  if (w < SIZE_MIN || h < SIZE_MIN || w > SIZE_MAX || h > SIZE_MAX) return null
  return [w, h]
}

function pagePlatformOf(spec) {
  const p = spec && spec.platform
  if (typeof p !== 'string') return null
  const v = p.trim().toLowerCase()
  return PLATFORMS.indexOf(v) >= 0 ? v : null
}

// theme → paper（页面只认 light/dark；老块里 theme 可能是 "dark" 也可能是个对象）
function paperOf(spec) {
  const t = spec && spec.theme
  if (typeof t === 'string') return t.trim().toLowerCase() === 'dark' ? 'dark' : 'light'
  if (t && typeof t === 'object') {
    const bg = String(t.bg || '').toLowerCase()
    if (bg === 'dark' || bg === 'bg-dark') return 'dark'
  }
  return 'light'
}

/* ── 节点树体检（只报**警告**，绝不改数据）────────────────────────────────
 * 依据 lib/ui/ui-canvas.js 的 FIELDS_BY_TYPE / UNIVERSAL —— v2 存储的严格白名单与之同源
 * （40-store.js 里注明「逐条一致；tools/test-ui-v2-store.cjs 会深比较两份表」）。
 *
 * 为什么只警告不拦：v2 存储**读**走宽松校验（40-store.js:「老 md 迁移过来的页面可能带
 * 渲染器不认的历史字段（如 input.placeholder / button.variants）——读要能看见，才谈得上修」）。
 * 所以带历史字段的页面照样打得开；但它们在 v2 里**改不动**（写盘严格校验）。
 * 干跑清单必须把这些块点出来，主人才能在真迁之前决定是"先修 md"还是"迁过来再收拾"。
 */
const UNIVERSAL = { id: 1, hidden: 1, pin: 1, on: 1 }
const NODE_ID_RE = /^[A-Za-z0-9_\-\u3400-\u9FFF]{1,64}$/
// 值类型只为**抓明显错**（数字写成字符串之类）；不认识的键不报（白名单那关已经兜住了）
const VALUE_KIND = {
  gap: 'number', pad: 'number', radius: 'number', flex: 'number', times: 'number',
  size: 'number', weight: 'number', ratio: 'number', inset: 'number',
  align: 'string', justify: 'string', bg: 'string', text: 'string', color: 'string',
  label: 'string', hint: 'string', value: 'string', src: 'string', alt: 'string',
  wrap: 'boolean', full: 'boolean', disabled: 'boolean', secure: 'boolean', multiline: 'boolean',
  hidden: 'boolean'
}

function auditNodes(root) {
  const issues = []
  const st = { ids: new Set(), count: 0 }
  const push = function (p, msg) { issues.push({ path: p, msg: msg }) }
  function walk(node, p, depth) {
    if (depth > 20) { push(p, '节点深度超过 20 层'); return }
    if (!node || typeof node !== 'object' || Array.isArray(node)) { push(p, '节点不是 JSON 对象'); return }
    st.count++
    if (st.count > 2000) { push(p, '节点数超过 2000 个'); return }
    const type = node.type
    const fields = (typeof type === 'string' && Object.prototype.hasOwnProperty.call(UI.FIELDS_BY_TYPE, type))
      ? UI.FIELDS_BY_TYPE[type] : null
    if (!fields) { push(p, '未知控件类型 ' + JSON.stringify(type === undefined ? null : type)); return }
    if (node.id !== undefined && node.id !== null && node.id !== '') {
      if (typeof node.id !== 'string' || !NODE_ID_RE.test(node.id)) {
        push(p + '.id', '节点 id 不合法（v2 只认字母/数字/下划线/减号/中文，1–64 位）')
      } else if (st.ids.has(node.id)) {
        push(p + '.id', '节点 id 重复：' + JSON.stringify(node.id))
      } else st.ids.add(node.id)
    }
    for (const key of Object.keys(node)) {
      if (key === 'type' || key === 'id' || key === 'children') continue
      if (key === 'template') {
        if (type === 'list') continue            // list 的模板节点单独递归
        push(p + '.template', '控件 ' + type + ' 不支持字段 template')
        continue
      }
      const allowed = Object.prototype.hasOwnProperty.call(UNIVERSAL, key) ||
        Object.prototype.hasOwnProperty.call(fields, key)
      if (!allowed) { push(p + '.' + key, '控件 ' + type + ' 不支持字段 ' + JSON.stringify(key) + '（v2 严格写盘会拒）'); continue }
      const kind = VALUE_KIND[key]
      if (!kind || node[key] === null || node[key] === undefined) continue
      if (kind === 'number' && !(typeof node[key] === 'number' && isFinite(node[key]))) {
        push(p + '.' + key, key + ' 应为数字，实际 ' + JSON.stringify(node[key]))
      } else if (kind === 'string' && typeof node[key] !== 'string') {
        push(p + '.' + key, key + ' 应为字符串，实际 ' + JSON.stringify(node[key]))
      } else if (kind === 'boolean' && typeof node[key] !== 'boolean') {
        push(p + '.' + key, key + ' 应为 true/false，实际 ' + JSON.stringify(node[key]))
      }
    }
    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) push(p + '.children', 'children 必须是数组')
      else for (let i = 0; i < node.children.length; i++) walk(node.children[i], p + '.children[' + i + ']', depth + 1)
    }
    if (type === 'list' && node.template !== undefined) walk(node.template, p + '.template', depth + 1)
  }
  walk(root, 'root', 0)
  return issues
}

/* 「待改」小节 → notes（尽力而为，宁缺勿错）
 *   ① 找**位置最近**的那一处「## 待改」小节（H2–H4 都认；同级/更高级标题为界）
 *   ② 取里面**未勾选**的「- [ ] `路径` —— 文字」
 *   ③ 路径以本块 screen 开头的才带走（main.c3.m3 只属于 main 那屏）
 *   ④ 一条都不沾本块、但整节都是元素级条目（路径带点）→ 不带（不硬塞别人的待改）
 *   ⑤ 整节都是不带元素的通用条目 → 全带上
 */
// 代码围栏遮罩：true = 这一行在 ``` 围栏里（含围栏行）。
// 为什么需要它：设计规范/方案文档里常有一大段 ```md 示例，里面就写着
//   "## 待改（注释）" + "- [ ] `login.submit` —— …"
// 那是**示例**，不是这篇文档真实的待改项；不遮住就会把示例当成待改塞进 notes（真实数据里确实撞到过）。
function fenceMask(lines) {
  const out = new Array(lines.length).fill(false)
  let inside = false
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*```/.test(lines[i])) {
      out[i] = true
      // ⚠️ 一行里**同时开和闭**的写法（真实文档里就有：`   ```ui … ```      ← 一屏一个 JSON 块`）
      //    只按"见到 ``` 就翻转"会让后面所有行错位一格 → 按本行 ``` 个数的奇偶判
      const n = (lines[i].match(/```/g) || []).length
      if (n % 2 === 1) inside = !inside
      continue
    }
    out[i] = inside
  }
  return out
}

function todoSections(lines, fence) {
  const out = []
  for (let i = 0; i < lines.length; i++) {
    if (fence && fence[i]) continue
    if (!TODO_RE.test(lines[i])) continue
    const hm = String(lines[i]).match(/^(#{2,4})/)
    const level = hm ? hm[1].length : 2
    let end = lines.length
    for (let j = i + 1; j < lines.length; j++) {
      if (fence && fence[j]) continue
      const m2 = String(lines[j]).match(/^(#{1,6})(?:\s|$)/)
      if (m2 && m2[1].length <= level) { end = j; break }
    }
    out.push({ head: i, end: end, level: level })
    i = end - 1
  }
  return out
}

function notesFor(sections, lines, block, fence) {
  if (!sections.length) return []
  let best = null
  let bestD = Infinity
  for (const sec of sections) {
    const d = block.endLine < sec.head
      ? (sec.head - block.endLine)
      : (sec.end < block.startLine ? (block.startLine - sec.end) : 0)
    if (d < bestD) { bestD = d; best = sec }
  }
  if (!best) return []
  const open = []
  for (let i = best.head + 1; i < best.end; i++) {
    if (fence && fence[i]) continue
    const m = lines[i].match(TODO_LINE_RE)
    if (m && m[1] === ' ') open.push({ path: m[2].trim(), text: m[3].trim() })
  }
  if (!open.length) return []
  const screen = String(block.screen || '').trim()
  const mine = open.filter(function (e) {
    return screen && (e.path === screen || e.path.indexOf(screen + '.') === 0)
  })
  if (mine.length) return mine.map(function (e) { return e.text })
  if (open.some(function (e) { return e.path.indexOf('.') >= 0 })) return []
  return open.map(function (e) { return e.text })
}

// ── 文件扫描 ───────────────────────────────────────────────────────────

// 返回相对 canvas-docs 的路径（posix 风格？不 —— 保留系统分隔符给 fs 用，显示时再转）
function findMdFiles(dir) {
  const out = []
  const walk = function (d, prefix) {
    let entries
    try { entries = fs.readdirSync(d, { withFileTypes: true }) } catch (_) { return }
    for (const e of entries) {
      if (e.name.charAt(0) === '.') continue          // .git / .ui-blocks-backup
      const rel = prefix ? prefix + path.sep + e.name : e.name
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue
        walk(path.join(d, e.name), rel)
      } else if (/\.md$/i.test(e.name)) {
        out.push(rel)
      }
    }
  }
  walk(dir, '')
  return out.sort(function (a, b) { return posix(a) < posix(b) ? -1 : (posix(a) > posix(b) ? 1 : 0) })
}

// 2026-11-25：--only 过滤（按相对路径的 posix 形式做子串匹配，多个用逗号）
function filterOnly(list, only) {
  if (!only || !only.length) return list
  const out = list.filter(function (rel) {
    const p = posix(rel)
    return only.some(function (pat) { return p.indexOf(pat) >= 0 })
  })
  return out
}

// ── 清单（干跑 / --write 共用的同一个 plan）────────────────────────────

function buildPlan(opts) {
  const root = opts.root
  const docsDir = path.join(root, 'canvas-docs')
  const rels = filterOnly(findMdFiles(docsDir), opts && opts.only)
  const files = []
  const stats = {
    scanned: rels.length,     // 扫到的 md 份数
    withBlocks: 0,            // 含 ```ui 块的 md 份数
    blocks: 0,                // 块总数
    ok: 0,                    // 可解析
    bad: 0,                   // 坏块
    unclosed: 0,              // 未闭合围栏数
    skippedFiles: 0,          // 因未闭合整篇跳过的 md
    skippedBlocks: 0,         // 被跳过的 md 里本可解析的块数（跟着一起不迁）
    warnBlocks: 0,            // 节点树有历史字段/结构问题（能迁、但 v2 里改不动）
    nodeIssues: 0,            // 上述块里问题的总处数
    projects: 0,
    pages: 0,
    blocksToRemove: 0
  }

  for (const rel of rels) {
    const abs = path.join(docsDir, rel)
    let text
    try { text = readText(abs) } catch (e) {
      // 读不了的文件：记一笔，不中断（OneDrive 正在同步时也会这样）
      files.push({
        rel: rel, abs: abs, text: '', lines: [], eol: '\n', entries: [], unclosed: [],
        sections: [], migrable: [], blockRanges: [], newLines: null, newText: null,
        skipReason: '读文件失败：' + ((e && e.message) || e)
      })
      continue
    }
    const lines = text.split(/\r?\n/)
    const eol = /\r\n/.test(text) ? '\r\n' : '\n'
    const scanned = UI.scanUiBlocks(text)
    const unclosed = scanned.unclosed || []
    const fence = fenceMask(lines)
    const sections = todoSections(lines, fence)
    const entries = []
    for (const b of scanned) {
      const r = UI.parseSpec(b.json)
      const ok = !!r.ok
      const nm = ok ? pageNameOf(r.spec) : { name: '', changes: [] }
      const warnings = ok ? (r.warnings || []).slice() : []
      if (ok) {
        const rawPlat = r.spec.platform
        if (typeof rawPlat === 'string' && rawPlat.trim() &&
          PLATFORMS.indexOf(rawPlat.trim().toLowerCase()) < 0) {
          warnings.push('platform ' + JSON.stringify(rawPlat) + ' 不在 v2 的 web/ios/android 里 → 按继承（null）处理')
        }
        for (const c of nm.changes) warnings.push(c)
      }
      entries.push({
        index: b.index,
        startLine: b.startLine,
        endLine: b.endLine,
        ok: ok,
        error: ok ? '' : (b.error || '未知错误'),
        screen: nm.name,
        warnings: warnings,
        size: ok ? pageSizeOf(r.spec) : null,
        platform: ok ? pagePlatformOf(r.spec) : null,
        paper: ok ? paperOf(r.spec) : 'light',
        notes: ok ? notesFor(sections, lines, { screen: nm.name, startLine: b.startLine, endLine: b.endLine }, fence) : [],
        nodeIssues: ok ? auditNodes(r.spec.root) : [],
        spec: ok ? r.spec : null
      })
    }
    files.push({
      rel: rel, abs: abs, text: text, lines: lines, eol: eol,
      entries: entries, unclosed: unclosed, sections: sections, migrable: [], skipReason: ''
    })
  }

  // 逐份统计 + 分组到项目
  let planError = ''
  const projects = []
  const byName = new Map()
  for (const f of files) {
    if (f.skipReason) { stats.skippedFiles++; continue }
    if (!f.entries.length && !f.unclosed.length) continue
    stats.withBlocks++
    stats.unclosed += f.unclosed.length
    if (f.unclosed.length) {                    // 半截围栏 → 整篇不动（连可解析的块也不迁）
      f.skipReason = '有 ' + f.unclosed.length + ' 处未闭合的 ```ui 围栏（第 ' + (f.unclosed[0].startLine + 1) + ' 行起）'
      stats.skippedFiles++
      stats.skippedBlocks += f.entries.length
      continue
    }
    stats.blocks += f.entries.length
    stats.ok += f.entries.filter(function (e) { return e.ok }).length
    stats.bad += f.entries.filter(function (e) { return !e.ok }).length
    for (const e of f.entries) {
      if (e.ok && e.nodeIssues.length) { stats.warnBlocks++; stats.nodeIssues += e.nodeIssues.length }
    }
    f.migrable = f.entries.filter(function (e) { return e.ok })
    if (!f.migrable.length) continue
    const pname = opts.project || projectNameFor(f.rel)
    const badName = validateProjectName(pname)
    if (badName && !planError) {
      planError = '项目名不合法（' + badName + '）：' + JSON.stringify(pname) +
        '（来自 ' + f.rel + '；用 --project 指定一个合法项目名）'
    }
    let pj = byName.get(pname)
    if (!pj) {
      pj = { name: pname, dir: path.join(root, 'ui-projects', pname), size: null, platform: null, pages: [] }
      byName.set(pname, pj)
      projects.push(pj)
    }
    for (const e of f.migrable) {
      pj.pages.push({ entry: e, source: f.rel, name: '', id: '' })
    }
  }

  // 同一项目内：去重页面名、定 id、定项目默认尺寸/平台（取第一块）
  for (const pj of projects) {
    const used = new Set()
    pj.pages.forEach(function (pg, i) {
      const base = pg.entry.screen ? pg.entry.screen : ('page-' + (i + 1))
      pg.name = uniqueName(base, used)
      pg.id = shortId('p-', pj.name + '\u0000' + pg.name + '\u0000' + i + '\u0000' + pg.source)
      pg.size = pg.entry.size
      pg.platform = pg.entry.platform
      pg.paper = pg.entry.paper
      pg.notes = pg.entry.notes
    })
    const first = pj.pages[0]
    pj.size = first.entry.size || DEFAULT_SIZE.slice()
    pj.platform = first.entry.platform || DEFAULT_PLATFORM
  }

  // md 删除后的正文（干跑时也算出来：报告里要显示删完剩多少行、剩几块）
  for (const f of files) {
    f.blockRanges = (f.migrable || []).map(function (e) { return { start: e.startLine, end: e.endLine } })
    if (!f.blockRanges.length) { f.newLines = null; f.newText = null; continue }
    f.newLines = removeBlocks(f.lines, f.blockRanges)
    f.newText = f.newLines.join(f.eol)
    stats.blocksToRemove += f.blockRanges.length
  }

  stats.projects = projects.length
  stats.pages = projects.reduce(function (n, p) { return n + p.pages.length }, 0)

  const plan = {
    tool: 'migrate-ui-blocks',
    mode: opts.write ? 'write' : 'dry-run',
    root: root,
    docsDir: docsDir,
    projectsDir: path.join(root, 'ui-projects'),
    reportPath: opts.report || path.join(root, 'docs', 'MIGRATION-REPORT.md'),
    generatedAt: localIso(),
    files: files,
    projects: projects,
    stats: stats,
    backup: null,
    written: null,
    error: planError
  }
  const clash = checkProjectNameClashes(files, opts.project)
  if (!plan.error && clash) plan.error = clash
  return plan
}

// 两个 md 推出同一个项目名（a-b/c.md 与 a/b-c.md）→ 直接拒，别悄悄合掉
function checkProjectNameClashes(files, forcedProject) {
  if (forcedProject) return ''            // --project：本来就是全并进一个项目
  const seen = new Map()
  for (const f of files) {
    if (!f.migrable || !f.migrable.length) continue
    const name = projectNameFor(f.rel)
    if (seen.has(name)) {
      return '项目名撞车：' + seen.get(name) + ' 与 ' + f.rel + ' 都指向 ' + JSON.stringify(name) +
        '（用 --project 指定一个统一项目名，或给其中之一改名）'
    }
    seen.set(name, f.rel)
  }
  return ''
}

/* 从 md 里删掉若干块（含围栏行），并把块前后多余空行压成最多一个。
 *   · 行序从后往前删，前面的行号就不会失效
 *   · 只压缩「接缝处」的空行 —— 别处原样不动（其余内容必须逐字保留）
 *   · 删完若文件开头冒出空行（原文件不是以空行开头），去掉
 */
function removeBlocks(lines, ranges) {
  const out = lines.slice()
  const origFirstBlank = isBlank(lines[0])
  for (let i = ranges.length - 1; i >= 0; i--) {
    const r = ranges[i]
    if (r.start < 0 || r.end < r.start || r.start >= out.length) continue
    let tb = 0
    for (let p = r.start - 1; p >= 0 && isBlank(out[p]); p--) tb++
    let le = 0
    for (let p = r.end + 1; p < out.length && isBlank(out[p]); p++) le++
    const keep = (tb + le) > 0 ? 1 : 0
    out.splice(r.start, r.end - r.start + 1)
    const extra = (tb + le) - keep
    if (extra > 0) {
      // 接缝处的空行现在从 r.start - tb 开始；从 keep 之后删掉多余的
      const from = r.start - tb + keep
      out.splice(from, extra)
    }
  }
  if (!origFirstBlank) {
    while (out.length > 1 && isBlank(out[0])) out.shift()
  }
  return out
}

// ═══════════════════════════════════════════════════════════════════════
// 输出：控制台清单 + 报告
// ═══════════════════════════════════════════════════════════════════════

function sizeLabel(e) {
  if (!e.ok) return '－'
  return e.size ? ('[' + e.size[0] + ',' + e.size[1] + ']') : '（继承）'
}

function platformLabel(e) {
  if (!e.ok) return '－'
  return e.platform || '（继承）'
}

function fmtRange(e) { return (e.startLine + 1) + '-' + (e.endLine + 1) }

function printPlan(plan) {
  const T = plan.stats
  console.log('')
  console.log('══ UI 话布 v2 · ui 块迁移（' + (plan.mode === 'write' ? '真迁 --write' : '干跑，加 --write 才写盘') + '）══')
  console.log('工作区：' + plan.root)
  console.log('扫描：canvas-docs/**/*.md 共 ' + T.scanned + ' 份，其中 ' + T.withBlocks + ' 份含 ```ui 块')

  if (plan.files.some(function (f) { return f.entries.length || f.unclosed.length })) {
    console.log('')
    console.log(padDisp('文件', 34) + padDisp('#', 3) + padDisp('行', 12) + padDisp('screen', 20) +
      padDisp('尺寸', 12) + padDisp('平台', 10) + padDisp('可解析', 8) + '备注')
    for (const f of plan.files) {
      if (!f.entries.length && !f.unclosed.length) continue
      const head = f.rel + ' ' +
        (f.eol === '\r\n' ? '(CRLF' : '(LF') + ' · ' + f.entries.length + ' 块' +
        (f.unclosed.length ? ' · 未闭合 ' + f.unclosed.length : '') + ')'
      console.log(padDisp('── ' + head, 34) + '')
      if (f.skipReason) {
        console.log('   ' + padDisp('', 2) + padDisp('', 3) + padDisp('', 12) + padDisp('', 20) + padDisp('', 12) + padDisp('', 10) + padDisp('', 6) + '跳过整篇：' + f.skipReason)
      }
      for (const e of f.entries) {
        const bits = []
        if (!e.ok) bits.push('坏块：' + e.error)
        else {
          if (e.notes.length) bits.push('notes ' + e.notes.length + ' 条')
          if (e.nodeIssues.length) bits.push('⚠ 节点告警 ' + e.nodeIssues.length + ' 处')
          for (const w of e.warnings) bits.push(w)
        }
        console.log('  ' + padDisp('#' + e.index, 3) + padDisp(fmtRange(e), 12) +
          padDisp(e.ok ? e.screen || '(空)' : '—', 20) + padDisp(sizeLabel(e), 12) +
          padDisp(platformLabel(e), 10) + padDisp(e.ok ? '✓' : '✗', 6) + bits.join('；'))
      }
    }
  }

  console.log('')
  console.log('────────────────────────────')
  console.log('汇总：' + T.withBlocks + ' 份文件 / ' + T.blocks + ' 块 / 可解析 ' + T.ok +
    ' / 坏块 ' + T.bad + (T.unclosed ? ' / 未闭合 ' + T.unclosed : '') +
    (T.skippedFiles ? ' / 跳过整篇 ' + T.skippedFiles + ' 份' : '') +
    (T.skippedBlocks ? ' / 跟着不迁 ' + T.skippedBlocks + ' 块' : ''))
  if (plan.error) {
    console.log('✗ ' + plan.error)
    return
  }
  console.log('将生成：' + T.projects + ' 个项目 / ' + T.pages + ' 页；将从 md 删掉 ' + T.blocksToRemove + ' 个块')
  for (const pj of plan.projects) {
    console.log('  · ' + pj.name + '（size=[' + pj.size[0] + ',' + pj.size[1] + '] ' + pj.platform + '）→ ' +
      pj.pages.length + ' 页：' +
      pj.pages.map(function (pg) { return pg.name + '@' + pg.id }).join(', '))
  }
  const bad = plan.files.filter(function (f) { return f.entries.some(function (e) { return !e.ok }) })
  if (bad.length) {
    console.log('坏块（不迁也不删，留在 md 里）：')
    for (const f of bad) {
      for (const e of f.entries) {
        if (e.ok) continue
        console.log('  · ' + f.rel + ' #' + e.index + '（第 ' + fmtRange(e) + ' 行）' + e.error)
      }
    }
  }
  const warn = plan.files.filter(function (f) { return f.entries.some(function (e) { return e.ok && e.nodeIssues.length }) })
  if (warn.length) {
    console.log('节点告警（照迁；v2 里能打开、但不能在不改字段的情况下写盘）：')
    let shown = 0
    for (const f of warn) {
      for (const e of f.entries) {
        if (!e.ok || !e.nodeIssues.length) continue
        for (const it of e.nodeIssues) {
          if (shown >= 20) { console.log('  …（还有更多，见报告）'); shown = 21; break }
          console.log('  · ' + f.rel + ' #' + e.index + ' ' + it.path + '：' + it.msg)
          shown++
        }
        if (shown > 20) break
      }
      if (shown > 20) break
    }
  }
}

function escCell(s) {
  return String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim()
}

function renderReport(plan) {
  const T = plan.stats
  const L = []
  const write = plan.mode === 'write'
  L.push('# UI 话布 v2 · md 里 ui 块的迁移清单')
  L.push('')
  L.push('> 生成物，**不要手改**。由 `node tools/migrate-ui-blocks.cjs` 自动生成于 ' + plan.generatedAt + '。')
  L.push('> 规范见 [UI-V2-DATA.md](UI-V2-DATA.md)「迁移」一节；本文件只描述**这一次扫出来的东西**。')
  L.push('> 本文说的「ui 块」= md 里以「三个反引号 + ui」单独开行、以单独一行三个反引号收尾的代码块。')
  L.push('> （报告里刻意不写三个反引号，免得把自身的表格/标题搞乱。）')
  L.push('> 模式：' + (write ? '**--write（已真迁）**' : '**干跑（只读 canvas-docs，未写任何 JSON/md）**'))
  L.push('> 工作区：`' + posix(plan.root) + '`')
  L.push('')
  L.push('## 一、汇总')
  L.push('')
  L.push('| 项 | 值 |')
  L.push('| --- | --- |')
  L.push('| 扫描 md 份数（canvas-docs/**/*.md） | ' + T.scanned + ' |')
  L.push('| 含 ui 块的 md | ' + T.withBlocks + ' |')
  L.push('| ui 块总数 | ' + T.blocks + ' |')
  L.push('| 可解析（能迁） | ' + T.ok + ' |')
  L.push('| 坏块（JSON 语法错 / 缺 screen / 缺 root） | ' + T.bad + ' |')
  L.push('| 未闭合围栏 | ' + T.unclosed + ' |')
  L.push('| 因未闭合而整篇跳过的 md | ' + T.skippedFiles + ' |')
  if (T.skippedBlocks) L.push('| 跳过的 md 里本可解析、但跟着不迁的块 | ' + T.skippedBlocks + ' |')
  L.push('| 节点树有历史字段/结构问题的块（照迁，但 v2 里改不动） | ' + T.warnBlocks + ' |')
  L.push('| 上述问题总处数 | ' + T.nodeIssues + ' |')
  L.push('| 将生成 / 已生成项目 | ' + T.projects + ' |')
  L.push('| 将生成 / 已生成页面 | ' + T.pages + ' |')
  L.push('| 将从 md 删掉的块 | ' + T.blocksToRemove + ' |')
  L.push('')

  L.push('## 二、逐块清单')
  L.push('')
  const anyBlock = plan.files.some(function (f) { return f.entries.length })
  if (!anyBlock) {
    L.push('（canvas-docs 里没有任何 ui 块，迁移无事可做）')
  } else {
    L.push('| 文件 | 块 | 行 | screen | 尺寸 | 平台 | 可解析 | 备注 |')
    L.push('| --- | --- | --- | --- | --- | --- | --- | --- |')
    for (const f of plan.files) {
      for (const e of f.entries) {
        const bits = []
        if (!e.ok) bits.push('**坏块**：' + escCell(e.error))
        else {
          if (e.notes.length) bits.push('notes ' + e.notes.length + ' 条')
          if (e.nodeIssues.length) bits.push('⚠ 节点告警 ' + e.nodeIssues.length + ' 处')
          for (const w of e.warnings) bits.push(escCell(w))
        }
        L.push('| ' + escCell(f.rel) + ' | #' + e.index + ' | ' + fmtRange(e) + ' | ' +
          escCell(e.ok ? (e.screen || '(空)') : '—') + ' | ' + escCell(sizeLabel(e)) + ' | ' +
          escCell(platformLabel(e)) + ' | ' + (e.ok ? '✓' : '✗') + ' | ' + bits.join('；') + ' |')
      }
      if (f.skipReason) {
        L.push('| ' + escCell(f.rel) + ' | — | — | — | — | — | ✗ | ' + escCell('整篇跳过：' + f.skipReason) + ' |')
      }
    }
  }
  L.push('')

  L.push('## 三、将生成的项目与页面')
  L.push('')
  if (plan.error) {
    L.push('✗ **计划不成立**：' + plan.error)
  } else if (!plan.projects.length) {
    L.push('（没有可迁移的块）')
  } else {
    L.push('| 项目 | 项目尺寸 | 项目平台 | 页面数 | 页面（name@id） |')
    L.push('| --- | --- | --- | --- | --- |')
    for (const pj of plan.projects) {
      L.push('| ' + escCell(pj.name) + ' | [' + pj.size[0] + ',' + pj.size[1] + '] | ' + pj.platform + ' | ' +
        pj.pages.length + ' | ' +
        escCell(pj.pages.map(function (pg) { return pg.name + '@' + pg.id }).join(', ')) + ' |')
    }
    L.push('')
    L.push('- `project.json` 的 `size`/`platform` 取该项目的**第一块**；该块没写就是 `[400,900]` / `web`。')
    L.push('- 页面 `size`/`platform` 为 `null` = 继承项目；`paper` 由块 `theme` 推（`"dark"` → `dark`，其余 `light`）。')
    const dup = []
    for (const pj of plan.projects) {
      for (const pg of pj.pages) {
        if (pg.entry.screen !== pg.name) dup.push(pg.source + ' #' + pg.entry.index + '：' + pg.entry.screen + ' → ' + pg.name)
      }
    }
    if (dup.length) {
      L.push('- 页面名去重（同项目内重名）：' + dup.map(function (s) { return '`' + s + '`' }).join('、'))
    }
    const notes = []
    for (const pj of plan.projects) {
      for (const pg of pj.pages) {
        if (pg.notes.length) notes.push(pg.name + '：' + pg.notes.length + ' 条（' + pg.notes.join(' / ') + '）')
      }
    }
    if (notes.length) L.push('- 带上 `notes`：' + notes.join('；'))
  }
  L.push('')

  if (!plan.error) {
    L.push('## 四、md 的处理')
    L.push('')
    L.push('| 文件 | 原行数 | 删块后行数 | 删块 | 保留的坏块 | 换行符 |')
    L.push('| --- | --- | --- | --- | --- | --- |')
    for (const f of plan.files) {
      if (!f.entries.length && !f.unclosed.length) continue
      const del = (f.blockRanges && f.blockRanges.length) || 0
      const keepBad = f.entries.filter(function (e) { return !e.ok }).length
      const eol = f.eol === '\r\n' ? 'CRLF' : 'LF'
      L.push('| ' + escCell(f.rel) + ' | ' + f.lines.length + ' | ' +
        (f.newLines ? f.newLines.length : f.lines.length) + ' | ' + del + ' | ' + keepBad + ' | ' + eol + ' |')
    }
    L.push('')
    L.push('删除规则：块连同围栏行整段删掉；块前后多余空行压成**最多一个**空行；其余正文逐字保留。')
    L.push('坏块**不删**（没迁走的东西不能丢）：它们留在 md 里，等人工把它改成合法 JSON 再跑一次。')
    L.push('')
  }

  const badFiles = plan.files.filter(function (f) { return f.entries.some(function (e) { return !e.ok }) })
  L.push('## 五、坏块清单')
  L.push('')
  if (!badFiles.length) {
    L.push('（没有坏块）')
  } else {
    for (const f of badFiles) {
      for (const e of f.entries) {
        if (e.ok) continue
        L.push('- `' + f.rel + '` #' + e.index + '（第 ' + fmtRange(e) + ' 行）：' + e.error)
      }
    }
  }
  L.push('')

  // 节点告警：能迁（v2 读是宽松的），但这些页面在 v2 里写不动（写盘严格校验）
  L.push('## 六、节点树告警（照迁；不影响打开，影响"在 v2 里编辑"）')
  L.push('')
  const warnFiles = plan.files.filter(function (f) { return f.entries.some(function (e) { return e.ok && e.nodeIssues.length }) })
  if (!warnFiles.length) {
    L.push('（没有告警：所有块都能直接通过 v2 的严格写盘校验）')
  } else {
    L.push('这些块会**照原样**迁移（v2 存储的读路径是宽松的，历史字段能打开、能显示），')
    L.push('但它们的字段不在 `FIELDS_BY_TYPE` 白名单里 / 结构有毛病 → 在 v2 里**改不动**，')
    L.push('要编辑得先在 UI 里改/删掉这些字段（或先改 md 再迁）。')
    L.push('')
    for (const f of warnFiles) {
      for (const e of f.entries) {
        if (!e.ok || !e.nodeIssues.length) continue
        L.push('### `' + f.rel + '` #' + e.index + '（screen=' + (e.screen || '(空)') + '，' + e.nodeIssues.length + ' 处）')
        L.push('')
        for (const it of e.nodeIssues) L.push('- `' + it.path + '`：' + it.msg)
        L.push('')
      }
    }
  }
  L.push('')

  L.push('## 七、--write 会怎么做（执行顺序）')
  L.push('')
  L.push('```')
  L.push('1. 备份：把每一份**要改**的 md 整文件复制到')
  L.push('   canvas-docs/.ui-blocks-backup/<YYYYMMDD-HHMMSS>/<相对 canvas-docs 的路径>   ← 保留子目录结构')
  L.push('   （例：canvas-docs/sub/a.md → canvas-docs/.ui-blocks-backup/20261125-211500/sub/a.md）')
  L.push('2. 写项目：ui-projects/<项目名>/project.json + ui-projects/<项目名>/pages/<p-id>.json')
  L.push('3. 校验：每个项目的页面文件数 === 计划页数；每页 JSON 能解析、id/name 对得上；')
  L.push('   每份 md 的可解析块数 === 落到项目里的页数。任一不符 → 删掉本次新建的项目目录并退出（md 不动）')
  L.push('4. 改 md：删掉已迁走的 ui 块（围栏行一起），压接缝空行，其余原样写回（保留原换行符）')
  L.push('5. 打印：建了几个项目 / 几页 / 删了几个块 / 备份路径')
  L.push('```')
  L.push('')
  L.push('回滚：`node tools/migrate-ui-blocks.cjs --undo "canvas-docs/.ui-blocks-backup/<时间戳>"`')
  L.push('（先把对应的 `ui-projects/<项目名>/` 删掉，否则下次迁移会因为项目目录已存在而拒绝执行）')
  L.push('')
  return L.join('\r\n')   // 报告统一 CRLF（本仓库源码约定；md 原文件的换行符不受影响）
}

function writeReport(plan, target) {
  const p = target || plan.reportPath
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, renderReport(plan), 'utf8')
  plan.reportPath = p
  return p
}

// ═══════════════════════════════════════════════════════════════════════
// --write：备份 → 写 JSON → 校验 → 改 md（出错全回滚）
// ═══════════════════════════════════════════════════════════════════════

function mkdirp(p) { fs.mkdirSync(p, { recursive: true }) }

function writeJson(p, obj) {
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', 'utf8')
}

function doWrite(plan, opts) {
  const T = plan.stats
  if (plan.error) {
    console.error('✗ ' + plan.error)
    return 2
  }
  if (!T.blocksToRemove) {
    plan.written = { projects: 0, pages: 0, mdFiles: 0, blocksRemoved: 0 }
    if (!opts.json) console.log('\n没有可迁移的块 —— 什么都不做（canvas-docs 一个字节没动）')
    return 0
  }

  // 0) 前置检查：目标项目目录已存在 → 拒绝（不猜"要不要合并"，让人自己决定）
  const clash = plan.projects.filter(function (pj) { return fs.existsSync(pj.dir) })
  if (clash.length) {
    console.error('')
    console.error('✗ 这些项目目录已经存在，拒绝覆盖：' + clash.map(function (p) { return pjName(p) }).join('、'))
    console.error('  迁移是一次性的：请先把旧目录改名或删掉，再用 --undo 还原 md 重跑；')
    console.error('  或者用 --project <新名字> 换个项目名。')
    return 2
  }

  const createdDirs = []       // 本次新建的项目目录（回滚就删这些）
  const backupCopies = []      // [{ rel, from: 备份里的路径, to: 原 md 路径 }]
  let backupDir = ''

  try {
    // 1) 备份（先备份、后动任何东西）
    backupDir = path.join(plan.docsDir, BACKUP_ROOT, timestamp())
    let n = 2
    while (fs.existsSync(backupDir)) { backupDir = path.join(plan.docsDir, BACKUP_ROOT, timestamp() + '-' + n); n++ }
    const toBackup = plan.files.filter(function (f) { return f.blockRanges && f.blockRanges.length })
    if (!toBackup.length) throw new Error('没有需要备份的 md（内部状态不对，已中止）')
    for (const f of toBackup) {
      const dst = path.join(backupDir, f.rel)
      mkdirp(path.dirname(dst))
      fs.copyFileSync(f.abs, dst)
      backupCopies.push({ rel: f.rel, dst: dst, orig: f.abs, sha: crypto.createHash('sha256').update(fs.readFileSync(f.abs)).digest('hex') })
    }
    // 备份清单（--undo 时能看清这次动了什么）
    const manifest = {
      tool: 'migrate-ui-blocks',
      backupVersion: 1,
      createdAt: plan.generatedAt,
      root: plan.root,
      mode: 'write',
      files: toBackup.map(function (f) {
        return {
          rel: f.rel,
          eol: f.eol === '\r\n' ? 'CRLF' : 'LF',
          lines: f.lines.length,
          blocksRemoved: f.blockRanges.length,
          sha256: backupCopies.find(function (b) { return b.rel === f.rel }).sha
        }
      }),
      projects: plan.projects.map(function (pj) {
        return {
          name: pj.name,
          size: pj.size,
          platform: pj.platform,
          pages: pj.pages.map(function (pg) { return { id: pg.id, name: pg.name, source: pg.source, block: pg.entry.index } })
        }
      })
    }
    writeJson(path.join(backupDir, '_manifest.json'), manifest)
    plan.backup = { dir: backupDir, files: backupCopies.map(function (b) { return b.rel }) }

    // 2) 写项目与页面
    for (const pj of plan.projects) {
      mkdirp(path.join(pj.dir, 'pages'))
      createdDirs.push(pj.dir)
      const now = plan.generatedAt
      writeJson(path.join(pj.dir, 'project.json'), {
        version: 2,
        id: shortId('pj-', pj.name),
        name: pj.name,
        size: pj.size,
        platform: pj.platform,
        createdAt: now,
        updatedAt: now,
        order: pj.pages.map(function (pg) { return pg.id })
      })
      for (const pg of pj.pages) {
        writeJson(path.join(pj.dir, 'pages', pg.id + '.json'), {
          version: 2,
          id: pg.id,
          name: pg.name,
          size: pg.size,                      // null = 继承项目
          platform: pg.platform,              // null = 继承项目
          paper: pg.paper,
          notes: pg.notes,
          root: pg.entry.spec.root,
          createdAt: now,
          updatedAt: now
        })
      }
    }

    // 3) 校验（写完了、md 还没动 —— 这时回滚代价最小）
    verifyWritten(plan)

    // 4) 改 md
    for (const f of plan.files) {
      if (!f.blockRanges || !f.blockRanges.length) continue
      fs.writeFileSync(f.abs, f.newText, 'utf8')
    }

    // 5) 改完再验一次：剩下的块必须全是坏块（可解析的一个都不许剩）
    for (const f of plan.files) {
      if (!f.newText) continue
      const left = UI.scanUiBlocks(f.newText)
      const stillOk = left.filter(function (b) { return !b.error })
      if (stillOk.length) {
        throw new Error(f.rel + ' 删块后还剩 ' + stillOk.length + ' 个可解析的 ```ui 块（应当一个不剩）')
      }
      if (left.length !== f.entries.filter(function (e) { return !e.ok }).length) {
        throw new Error(f.rel + ' 删块后剩余 ' + left.length + ' 块 ≠ 应保留的坏块数 ' +
          f.entries.filter(function (e) { return !e.ok }).length)
      }
    }

    plan.written = {
      projects: plan.projects.length,
      pages: plan.stats.pages,
      mdFiles: backupCopies.length,
      blocksRemoved: plan.stats.blocksToRemove
    }
    return 0
  } catch (e) {
    const err = (e && e.message) || String(e)
    plan.error = '写入失败，已回滚：' + err
    // 回滚：删掉本次新建的项目目录 + 从备份还原 md（还原必须在删完项目之后做也行，顺序无所谓）
    for (const d of createdDirs.reverse()) {
      try { fs.rmSync(d, { recursive: true, force: true }) } catch (_) {}
    }
    for (const b of backupCopies) {
      try { fs.copyFileSync(b.dst, b.orig) } catch (_) {}
    }
    console.error('')
    console.error('✗ ' + err)
    console.error('  已回滚：' + (createdDirs.length ? '删掉 ' + createdDirs.length + ' 个项目目录；' : '') +
      (backupCopies.length ? 'md 从备份还原（' + backupCopies.length + ' 份）；' : '') + 'canvas-docs 回到动手前的样子')
    if (backupDir && fs.existsSync(backupDir)) console.error('  备份保留在：' + posix(path.relative(plan.root, backupDir)) + '（--undo 可用）')
    return 1
  }
}

function pjName(pj) { return pj && pj.name ? pj.name : String(pj) }

// 校验：项目页面数、每页 JSON 的 id/name/root、project.json 的 order、每份 md 的块数对应
function verifyWritten(plan) {
  for (const pj of plan.projects) {
    const pagesDir = path.join(pj.dir, 'pages')
    const names = fs.readdirSync(pagesDir).filter(function (f) { return /\.json$/i.test(f) })
    if (names.length !== pj.pages.length) {
      throw new Error('项目 ' + pj.name + '：页面文件 ' + names.length + ' 个 ≠ 计划 ' + pj.pages.length + ' 页')
    }
    for (const pg of pj.pages) {
      const fp = path.join(pagesDir, pg.id + '.json')
      if (!fs.existsSync(fp)) throw new Error('项目 ' + pj.name + '：缺页面文件 ' + pg.id + '.json')
      const obj = JSON.parse(readText(fp))
      if (obj.version !== 2) throw new Error(fp + '：version 不是 2')
      if (obj.id !== pg.id) throw new Error(fp + '：id 对不上（' + obj.id + '）')
      if (obj.name !== pg.name) throw new Error(fp + '：name 对不上（' + obj.name + '）')
      if (!obj.root || typeof obj.root !== 'object') throw new Error(fp + '：root 不是对象')
      if (!Array.isArray(obj.notes)) throw new Error(fp + '：notes 不是数组')
      if (!(obj.size === null || Array.isArray(obj.size))) throw new Error(fp + '：size 既不是 null 也不是数组')
      if (!(obj.platform === null || PLATFORMS.indexOf(obj.platform) >= 0)) throw new Error(fp + '：platform 非法')
    }
    const pjObj = JSON.parse(readText(path.join(pj.dir, 'project.json')))
    if (pjObj.version !== 2) throw new Error(pj.name + '/project.json：version 不是 2')
    if (pjObj.name !== pj.name) throw new Error(pj.name + '/project.json：name 对不上')
    if (!Array.isArray(pjObj.order) || pjObj.order.length !== pj.pages.length) {
      throw new Error(pj.name + '/project.json：order 长度 ≠ 页数')
    }
    if (!Array.isArray(pjObj.size) || pjObj.size[0] < SIZE_MIN || pjObj.size[1] < SIZE_MIN) {
      throw new Error(pj.name + '/project.json：size 非法')
    }
  }
  // 每份 md：可解析块数 === 落到项目里的页数（按来源统计，防"写串了项目"）
  for (const f of plan.files) {
    const expect = f.migrable ? f.migrable.length : 0
    let got = 0
    for (const pj of plan.projects) {
      got += pj.pages.filter(function (pg) { return pg.source === f.rel }).length
    }
    if (expect !== got) throw new Error(f.rel + '：可解析 ' + expect + ' 块 ≠ 已生成 ' + got + ' 页')
  }
}

// ═══════════════════════════════════════════════════════════════════════
// --undo：把备份目录里的 md 还原回去
// ═══════════════════════════════════════════════════════════════════════

function doUndo(opts) {
  const root = opts.root
  const docsDir = path.join(root, 'canvas-docs')
  const dir = opts.undo
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    console.error('✗ --undo 指向的目录不存在：' + dir)
    return 1
  }
  let mdFiles
  try { mdFiles = findMdFiles(dir) } catch (_) { mdFiles = [] }
  if (!mdFiles.length) {
    console.error('✗ 备份目录里没有 .md：' + dir + '（--undo 要的是 canvas-docs/.ui-blocks-backup/<时间戳>）')
    return 1
  }
  if (!fs.existsSync(docsDir)) {
    console.error('✗ 找不到 canvas-docs：' + docsDir)
    return 1
  }
  for (const rel of mdFiles) {
    const dst = path.join(docsDir, rel)
    mkdirp(path.dirname(dst))
    fs.copyFileSync(path.join(dir, rel), dst)
    console.log('  ✓ 还原 ' + posix(path.join('canvas-docs', rel)))
  }
  // 提示：对应的项目目录还在的话，下次 --write 会被"项目已存在"挡住
  const names = []
  for (const rel of mdFiles) {
    const n = projectNameFor(rel)
    const p = path.join(root, 'ui-projects', n)
    if (fs.existsSync(p)) names.push(n)
  }
  console.log('')
  console.log('还原 ' + mdFiles.length + ' 份 md（备份目录：' + posix(path.relative(root, dir) || dir) + '）')
  if (names.length) {
    console.log('⚠ 这些项目目录还在：' + names.join('、'))
    console.log('  页面数据不删不影响阅读；但**下次 --write 会拒绝**（项目目录已存在）——确认不要了就删掉它们。')
  }
  return 0
}

// ═══════════════════════════════════════════════════════════════════════
// 入口
// ═══════════════════════════════════════════════════════════════════════

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) { usage(); return 0 }
  if (opts.undo) return doUndo(opts)

  if (!fs.existsSync(path.join(opts.root, 'canvas-docs'))) {
    console.error('✗ 找不到 canvas-docs：' + path.join(opts.root, 'canvas-docs'))
    console.error('  （用 --root <工作区> 指到「DSH Collab Doc」目录）')
    return 2
  }

  const plan = buildPlan(opts)

  if (!opts.json) printPlan(plan)
  if (!opts.write) {
    if (!opts.noReport && !plan.error) {
      const p = writeReport(plan, opts.report || undefined)
      if (!opts.json) {
        console.log('')
        console.log('报告：' + posix(path.relative(process.cwd(), p) || p) + '（干跑只写这一份报告，canvas-docs 一个字节没动）')
      }
    } else if (!opts.noReport && plan.error) {
      const p = writeReport(plan, opts.report || undefined)
      console.error('报告（含失败原因）：' + posix(path.relative(process.cwd(), p) || p))
    }
    if (opts.json) console.log(JSON.stringify(toJson(plan), null, 2))
    return plan.error ? 2 : 0
  }

  const code = doWrite(plan, opts)
  if (!opts.json) {
    if (plan.written) {
      console.log('')
      console.log('────────────────────────────')
      console.log('✓ 写入完成：' + plan.written.projects + ' 个项目 / ' + plan.written.pages + ' 页 / ' +
        '从 ' + plan.written.mdFiles + ' 份 md 删掉 ' + plan.written.blocksRemoved + ' 个块')
      console.log('备份：' + posix(path.relative(plan.root, plan.backup.dir)) + '（' + plan.backup.files.length + ' 份 md）')
      console.log('撤销：node tools/migrate-ui-blocks.cjs --undo "' + posix(path.relative(plan.root, plan.backup.dir)) + '"')
    }
    if (!opts.noReport && !plan.error) {
      const p = writeReport(plan, opts.report || undefined)
      console.log('报告：' + posix(path.relative(process.cwd(), p) || p))
    }
  }
  if (opts.json) console.log(JSON.stringify(toJson(plan), null, 2))
  return code
}

// 机器可读清单（不含整棵节点树 —— 报告和 CI 只看统计与映射）
function toJson(plan) {
  return {
    tool: plan.tool,
    mode: plan.mode,
    root: posix(plan.root),
    docsDir: posix(plan.docsDir),
    projectsDir: posix(plan.projectsDir),
    reportPath: plan.reportPath ? posix(plan.reportPath) : '',
    generatedAt: plan.generatedAt,
    error: plan.error || '',
    stats: plan.stats,
    files: plan.files.map(function (f) {
      return {
        rel: posix(f.rel),
        eol: f.eol === '\r\n' ? 'CRLF' : 'LF',
        skipReason: f.skipReason || '',
        unclosed: f.unclosed.length,
        lines: f.lines.length,
        newLines: f.newLines ? f.newLines.length : null,
        blocksToRemove: (f.blockRanges && f.blockRanges.length) || 0,
        blocks: f.entries.map(function (e) {
          return {
            index: e.index,
            startLine: e.startLine + 1,
            endLine: e.endLine + 1,
            ok: e.ok,
            screen: e.screen,
            size: e.size,
            platform: e.platform,
            notes: e.notes,
            warnings: e.warnings,
            nodeIssues: e.nodeIssues,
            error: e.error
          }
        })
      }
    }),
    projects: plan.projects.map(function (pj) {
      return {
        name: pj.name,
        size: pj.size,
        platform: pj.platform,
        pages: pj.pages.map(function (pg) {
          return {
            id: pg.id,
            name: pg.name,
            size: pg.size,
            platform: pg.platform,
            paper: pg.paper,
            notes: pg.notes,
            warnings: pg.entry.warnings,
            nodeIssues: pg.entry.nodeIssues.length,
            source: posix(pg.source),
            block: pg.entry.index
          }
        })
      }
    }),
    backup: plan.backup ? { dir: posix(plan.backup.dir), files: plan.backup.files.map(posix) } : null,
    written: plan.written || null
  }
}

if (require.main === module) {
  let code = 0
  try {
    code = main() || 0
  } catch (e) {
    console.error('✗ 意外错误：' + ((e && e.stack) || e))
    code = 1
  }
  process.exit(code)
}

module.exports = { removeBlocks: removeBlocks, notesFor: notesFor, todoSections: todoSections, projectNameFor: projectNameFor }
