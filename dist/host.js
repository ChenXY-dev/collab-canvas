// DSH Collab-Canvas · host bundle — GENERATED — DO NOT EDIT
// 架构：壳 + 共享内核 + 功能子目录（改源码后重新构建：node tools/build.cjs）
// 功能清单（按目录自动生成）：doc-canvas, ui-canvas
import { defineTool } from "@deepseek-ai/dsh-tools"
import nodefs from "node:fs"
import path from "node:path"
import { exec, execFile, spawn } from "node:child_process"
export const name = 'collab-canvas-host'
export const inject = ["std:timer","tools","fs","webServer","systemPrompt"]
// ─── 共享内核（禁止依赖任何功能）───
function __ccv_core__(ctx) {

    // ==================== 00-kernel.js ====================
// 共享内核（core）——**禁止依赖任何功能**
// 内容来源：原 src/host/00-ctx.js + 01-utils.js + 03-state.js 的"存储根探测"部分
// 对外：return k（壳与各功能都只认 k）

// ─── ctx 绑定 ───
// 上下文服务引用（模块共享）——composition 插件用 injected 服务
const fs = ctx.fs
const policy = ctx.get('sandboxPolicy')  // 可选服务，未注入时可能 undefined

// ─── 通用工具 + HTTP 辅助 ───
// 通用工具函数
function joinPath(a, b) {
  return String(a || '.').replace(/[\\/]+$/, '') + '/' + b
}
function baseName(p) {
  const s = String(p)
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'))
  return i >= 0 ? s.slice(i + 1) : s
}
function slugify(title) {
  const s = String(title || '').replace(/[\\/:*?"<>|#%]+/g, '').trim().replace(/\s+/g, '-')
  return s || 'untitled'
}
function err(code, message) { return { ok: false, error: { code: code, message: message } } }

// ── HTTP 响应辅助（2026-10-26 重构 P2：从 09-http / 11-extras 各一份合并到这里）──
//   原来的问题是两个文件各写一份同名函数 ✗ 改一处忘一处就行为不一致 ✓
//   注意两者的**语义差异**（合并时必须保留 ✓）：
//     · httpReadBody(req)      → 返回 **Buffer**（上传要用原始字节 ✓ 支持大小上限）
//     · httpReadJson(req)      → 返回**解析后的对象**（普通 RPC 用 ✓ 解析失败抛错）
function httpJson(res, data) {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}
function httpError(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}
function httpReadBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (limit && size > limit) { reject(new Error('文件超过大小上限')); try { req.destroy() } catch (_) {} ; return }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}
function httpReadJson(req) {
  return httpReadBody(req).then((buf) => JSON.parse(buf.toString('utf8')))
}

// ─── 存储根探测（唯一同时被"话布文档"和"UI 话布"使用的东西）───
var rootOverride = null   // 用户显式固定的存储根（持久化于 meta）
function getRoot() { return rootOverride }
function setRoot(v) { rootOverride = (typeof v === 'string' && v.length > 2) ? v : null }

function userHome() {
  return (typeof process !== 'undefined' && process.env
    && (process.env.USERPROFILE || process.env.HOME)) || ''
}
function fallbackBase() {
  const home = userHome()
  return home ? joinPath(home, '.dsh-collab-canvas') : '.'
}
function fallbackDocsDir() { return joinPath(fallbackBase(), 'canvas-docs') }

function docsDirBase() {
  if (rootOverride) return rootOverride
  try {
    const svc = ctx.get('sessions')
    const arr = svc && svc.list ? svc.list() : []
    for (const s of arr) {
      const holder = s && (s.header || s.meta || s)
      const cwd = holder && holder.cwd
      if (typeof cwd === 'string' && cwd.length > 2) return cwd
    }
  } catch (e) { console.error('[collab-canvas] session-cwd probe failed:', e && e.message) }
  try {
    const reg = ctx.get('workspaceRegistry')
    const list = reg && reg.list ? reg.list() : []
    if (list[0] && typeof list[0].path === 'string' && list[0].path.length > 2) return list[0].path
  } catch (e) { console.error('[collab-canvas] workspace-registry probe failed:', e && e.message) }
  if (policy !== undefined && policy.workspaceRoot) return policy.workspaceRoot
  const fallback = fallbackBase()
  console.error('[collab-canvas] 存储根探测全部失败（sessions / workspaceRegistry / policy 都不可用），'
    + '退到兜底目录', fallback, '——请检查会话工作区是否正常')
  return fallback
}
function docsDir() { return joinPath(docsDirBase(), 'canvas-docs') }

// ─── 内核导出 ───
const k = {
  fs: fs,
  policy: policy,
  utils: { joinPath: joinPath, baseName: baseName, slugify: slugify, err: err },
  http: { httpJson: httpJson, httpError: httpError, httpReadBody: httpReadBody, httpReadJson: httpReadJson },
  paths: {
    docsDir: docsDir,
    // UI 话布 v2（一项目一目录、一页一 JSON）的存储根：<workspace>/ui-projects
    uiProjectsDir: () => joinPath(docsDirBase(), 'ui-projects'),
    docsDirBase: docsDirBase,
    fallbackDocsDir: fallbackDocsDir,
    getRoot: getRoot,
    setRoot: setRoot
  }
}
return k
}

function __ccv_feature_doc_canvas__(ctx, k) {

    // ==================== 00-bind.js ====================
// 功能与内核之间唯一的缝：把内核成员绑回原来的名字 ✓ 这样 4000 行里的调用点一个都不用改
const fs = k.fs
const policy = k.policy
const { joinPath, baseName, slugify, err } = k.utils
const { httpJson, httpError, httpReadBody, httpReadJson } = k.http
const docsDir = k.paths.docsDir
const docsDirBase = k.paths.docsDirBase
const fallbackDocsDir = k.paths.fallbackDocsDir
const getRoot = k.paths.getRoot
const setRoot = k.paths.setRoot

    // ==================== 03-state.js ====================
// 画布注册表状态（文档侧）—— 存储根探测已迁到 core/00-kernel.js
var canvases = new Map()   // id -> {id,title,type,content,version,filePath,history[],redoStack[],dirty,updatedAt}
var activeId = null
var idSeq = 0
function metaPath() { return joinPath(docsDir(), '.canvases.json') }

// 画布对应的 md 文件「真实路径」（绝对、正斜杠）。
function canvasMdPath(c) {
  if (!c) return ''
  let p = c.filePath
  if (!p) { try { p = joinPath(docsDir(), slugify(c.title) + '.md') } catch (_) { p = '' } }
  return String(p).replace(/\\/g, '/')
}

    // ==================== 04-persistence.js ====================
// 持久化：多策略沙箱写入、保存（含认可区回退）、meta 双写、防抖冲刷、启动恢复
function candidatePolicies() {
  const list = []
  list.push({ tag: 'literal-danger', ep: { mode: 'danger-full-access' } })
  try {
    const r = policy && typeof policy.resolve === 'function' ? policy.resolve({ mode: 'danger-full-access' }) : null
    if (r) list.push({ tag: 'resolve-danger', ep: r })
  } catch (e) { console.error('[collab-canvas] resolve({mode}) rejected:', e && e.message) }
  try {
    const r2 = policy && typeof policy.resolve === 'function' ? policy.resolve({}) : null
    if (r2) list.push({ tag: 'resolve-default', ep: r2 })
  } catch (_) { /* ignore */ }
  list.push({ tag: 'bare', ep: null })
  return list
}

async function writeFile(path, content) {
  if (!fs) throw new Error('fs 服务不可用')
  const target = await fs.resolve(path)
  let lastErr = null
  for (const cand of candidatePolicies()) {
    try {
      if (cand.ep) await fs.writeText(target, content, undefined, undefined, cand.ep)
      else await fs.writeText(target, content)
      console.log('[collab-canvas]', 'write ok via', cand.tag, '->', path)
      return true
    } catch (e) {
      lastErr = e
      console.error('[collab-canvas]', 'write fail via', cand.tag, ':', e && e.message)
    }
  }
  throw lastErr || new Error('写入失败')
}

function sanctionedDocsDir() {
  return joinPath((policy !== undefined && policy.workspaceRoot) ? policy.workspaceRoot : '.', 'canvas-docs')
}

// meta 的落点清单。**persistMeta 与 restore 必须用同一份** ——
// 两边各写一份清单，一旦漂移就会出现「写进去了，但冷启动读不到」这种最难查的故障。
//
// 第三个落点（用户级、与 DSH 无关）是 2026-09-28 补的：
// DSH 升级后 sessions / workspaceRegistry / policy.workspaceRoot **全部**改指向
// ~/.zcode/workspace/default，前两个落点里都不再包含真正的存储根，
// 于是 rootOverride 读不回来、插件在错误目录里当成首次运行。
// 加了它之后，DSH 再怎么换默认工作区，rootOverride 都还在。
function metaTargets() {
  const list = [metaPath(), joinPath(sanctionedDocsDir(), '.canvases.json')]
  try {
    const f = fallbackDocsDir()
    if (f && f !== '.') {
      const p = joinPath(f, '.canvases.json')
      if (list.indexOf(p) < 0) list.push(p)
    }
  } catch (_) { /* 拿不到 home 就只用前两个 */ }
  return list
}

async function saveCanvas(c, filePath) {
  const primary = filePath || c.filePath || joinPath(docsDir(), slugify(c.title) + '.md')
  try {
    await writeFile(primary, c.content)
    c.filePath = primary
    c.dirty = false
    return { path: primary, relocated: false }
  } catch (e) {
    // 显式指定路径失败不静默改道；默认目录被拒则回退到沙箱认可区
    if (filePath || c.filePath) throw e
    const p2 = joinPath(sanctionedDocsDir(), slugify(c.title) + '.md')
    await writeFile(p2, c.content)
    c.filePath = p2
    c.dirty = false
    return { path: p2, relocated: true }
  }
}

async function persistMeta() {
  const payload = JSON.stringify({ activeId: activeId, rootOverride: getRoot(), canvases: Array.from(canvases.values()).filter(function (c) {
    // ⚠️ 选区编辑区（type='scratch'）**不落盘**（2026-10-11 加）。
    //   它是一次性对象：拼接成功后立刻销毁；重启即消失。
    //   规格见 canvas-docs/话布选区编辑区方案.md 第四、九节。
    //   一旦写进 meta 就不再"一次性"了 —— 实施步骤 6 专门验这条。
    return c && c.type !== 'scratch'
  }).map(function (c) {
    // ⚠️ version 必须存 —— 2026-10-04 补。
    //   它原本不存，于是 restore 时一律 `version: 1`，后果有两个：
    //     ① **所有靠版本号的保护在重启后失效**：草稿基准校验（草稿记的 base=1、
    //        服务端重启后也是 1 → 误判成"基准相符" → 把过期草稿写回去覆盖新内容）、
    //        并发冲突校验（knownVer 走的是同一套版本号）都形同虚设；
    //     ② **事后无法追溯**：撤销每次都会把版本 +1，本来能数出"被撤了几次"，
    //        重启一重置就再也看不出来（2026-10-04 那次误判就是这么丢的线索 ——
    //        把"主人点了 3 次撤销"误判成了"面板覆盖"）。
    return { id: c.id, title: c.title, type: c.type, filePath: c.filePath, version: c.version }
  }) }, null, 2)
  // 同步写所有候选位置：冷启动时无论读到哪一份都带 rootOverride
  const targets = metaTargets()
  let okCount = 0
  for (const mp of targets) {
    try { await writeFile(mp, payload); okCount++ } catch (e) { console.error('[collab-canvas] meta persist miss:', mp, e && e.message) }
  }
  if (!okCount) console.error('[collab-canvas] meta persist failed at all locations')
}

// 所有落盘**串成一条链**。为什么必须串：
//   `saveCanvas` 是 async，写的是 c.content。两次写并发时，如果「第二次先完成、
//   第一次后完成」，文件最后会停在**旧内容**上 —— 而且两边都报成功，没人会发现。
//   串起来之后一次只写一个，顺序就是调用顺序。
// 返回的还是**原始** promise（调用方仍能 catch 到失败），只是把链接续上了 ——
// 链本身不因某一次失败而断掉，后面的写该发还得发。
var saveChain = Promise.resolve()
function saveSerial(c) {
  var p = saveChain.then(function () { return saveCanvas(c) })
  saveChain = p.then(function () {}, function () {})
  return p
}

async function flushDirty() {
  const dirty = []
  canvases.forEach(function (c) { if (c.dirty) dirty.push(c) })
  let failed = 0
  for (const c of dirty) {
    try { await saveSerial(c) } catch (e) { failed++; console.error('[collab-canvas] autosave failed:', c.title, e.message) }
  }
  if (dirty.length > failed) persistMeta()
}
const debouncedFlush = ctx.debounce(function () { flushDirty() }, 1500)
ctx.effect(function () { return function () { flushDirty() } }, 'final-flush')

// ── 每轮结束落一次盘（2026-10-14 加）─────────────────────────────
// 为什么：AI 用 canvas_write 写画布走的是 applyWrite → debouncedFlush（**1.5 秒** ✗），
//   进程/会话在那一秒半里重启就丢 ✗。而"一轮结束"是很自然的检查点 ✓
//   —— 把暴露窗口从"几轮"缩到"一轮之内" ✓
// 主人 2026-10-14 的现场：AI 追加的附录因会话重启全丢 ✗（根因是 restore 覆盖，
//   但"更早落盘"能把这个坑填得更死 ✓ 两道一起上 ✓）
//
// ⚠️ 挂**根上下文**，不是插件自己的 ctx —— 作用域树上插件 ctx 是 agent 作用域的
//    **兄弟分支** ✗ 事件只往上冒到祖先 ✓（2026-10-11 在拼接那边踩过这个坑 ✓）
//
// 2026-12-13：DSH 0.3 起底层 cordis 升到 4.2，**`ctx.root` 这个属性没有了** ——
//   直接读会抛 `cannot get property "root" without inject`（代理层拦的），
//   表现就是这一整段注册失败。新写法是 `ctx[Symbol.for('cordis.root')]`。
//   这里两种都试，且都包在 try 里（旧版读 ctx.root 不会抛，新版抛了就走符号）。
function ccvRootCtx(c) {
  try {
    if (c && typeof Symbol === 'function') {
      var sym = Symbol.for('cordis.root')
      if (sym && c[sym]) return c[sym]
    }
  } catch (_) {}
  try { if (c && c.root) return c.root } catch (_) {}
  return c
}
try {
  var flushEvCtx = ccvRootCtx(ctx)
  if (flushEvCtx && typeof flushEvCtx.on === 'function') {
    flushEvCtx.on('agent/turn-stopping', function () { try { flushDirty() } catch (_) {} })
    flushEvCtx.on('session/event', function (session, event) {
      try { if (event && event.type === 'turn/end') flushDirty() } catch (_) {}
    })
    console.log('[collab-canvas]', 'turn-end flush registered')
  }
} catch (e) { console.error('[collab-canvas] turn-end flush 注册失败:', e && e.message) }

// [[CCV-RESTORE-BEGIN]] —— 到 END 之间是「启动/重载时恢复画布」的全部代码。
// tools/test-host-restore.cjs 会把这一段切出来跑（标记没了它立刻报错，不会悄悄测过期副本）。

// 2026-11-28：把 docsDir 下**没登记过**的 .md 自动补登记（id 由路径哈希决定，稳定且只登记一次）
async function autoRegisterLooseDocs() {
  let entries = []
  try { entries = nodefs.readdirSync(docsDir(), { withFileTypes: true }) } catch (_) { return 0 }
  const known = new Set()
  canvases.forEach(function (c) {
    if (c && c.filePath) {
      try { known.add(path.resolve(String(c.filePath))) } catch (_) { known.add(String(c.filePath)) }
    }
  })
  let added = 0
  for (const ent of entries) {
    try {
      if (!ent.isFile || !ent.isFile()) continue
      const name = ent.name
      if (!/\.md$/i.test(name)) continue
      if (name.charAt(0) === '.') continue          // .canvases.json / 隐藏文件
      const full = joinPath(docsDir(), name)
      const key = path.resolve(full)
      if (known.has(key)) continue
      let content = ''
      try { content = await fs.readText(await fs.resolve(full)) } catch (_) { continue }
      // id：路径哈希 → 同一文件永远是同一个 id（重启不会重复登记）
      // ⚠️ 算法抽到 05-mutations.js 的 fileCanvasIdFor，与 /api/canvas/import **共用**
      //    （两边各写一份 = 同一文件两个 id = 两条记录互相覆盖，2026-09-13 踩过 ✗）
      const fid = fileCanvasIdFor(full)
      const id = fid.id
      if (canvases.has(id)) continue
      canvases.set(id, {
        id: id,
        title: name.replace(/\.md$/i, ''),
        type: 'document',
        content: content,
        version: 1,
        filePath: full,
        history: [], redoStack: [],
        dirty: false, updatedAt: Date.now(),
      })
      known.add(key)
      added++
    } catch (_) { /* 单个文件失败不影响其它 */ }
  }
  if (added) {
    console.log('[collab-canvas] 自动补登记', added, '篇没登记过的 md（会出现在「未归属」组）')
    try { await persistMeta() } catch (_) {}
  }
  return added
}

async function restore() {
  if (!fs) { console.error('[collab-canvas]', 'fs service unavailable — persistence disabled'); return }

  // 🔴🔴 **先把内存里没落盘的改动写下去，再读文件**（2026-10-14 加，修数据丢失）
  //
  // 为什么必须放在最前面：restore() 会在**同一个进程里被重跑** ——
  //   会话重启 / 插件重载都会让它再跑一次 ✓ 而那时 canvases 里**还留着**上一轮的
  //   内容（可能比文件新 ✓ 因为落盘是 1.5 秒防抖的 ✗）。
  //   它下面无条件 `content = 读文件` + `canvases.set(...)` ——
  //   等于**拿旧文件覆盖新内存** ✗✗
  //
  // 主人 2026-10-14 的现场（别的项目里）：
  //   AI 用 canvas_write 追加了附录 A/B/C，几轮之后会话重启 →
  //   插件重新初始化 → restore 从文件读回 9752 字节的**原始版** →
  //   覆盖掉内存里的新版 → **附录全丢** ✗ 而且 dirty 被设成 false，
  //   连"还没存"这件事都看不出来了 ✗
  //   同一个根因还造成了"话布登记被重置"（meta 也没落盘 ✓）
  //
  // 冷启动时内存是空的 → 这一步是空操作 ✓ 不会有副作用 ✓
  try { await flushDirty() } catch (e) { console.error('[collab-canvas] restore 前落盘失败:', e && e.message) }

  const metaCandidates = metaTargets()
  const metas = []
  for (const mp of metaCandidates) {
    try {
      const raw = await fs.readText(await fs.resolve(mp))
      metas.push(JSON.parse(raw))
      console.log('[collab-canvas]', 'meta found at', mp)
    } catch (e) { /* try next */ }
  }
  // 多份 meta 并存时，优先采信带 rootOverride 的那份
  const meta = metas.find(function (m) { return m && typeof m.rootOverride === 'string' && m.rootOverride.length > 2 }) || metas[0] || null
  if (!meta) { console.log('[collab-canvas]', 'no previous meta (first run)'); return }
  try {
    if (typeof meta.rootOverride === 'string' && meta.rootOverride.length > 2) setRoot(meta.rootOverride)
    // 兜底去重：历史 meta 里可能已经存了「同一文件挂多条记录」。
    // 两条记录各自持有内存内容，过期的旧记录一旦保存就会把文件覆盖回去，
    // 所以恢复阶段就要把重复挡掉（按归一化后的 filePath 判重，先到先得）。
    const seenFiles = new Set()
    let skippedDup = 0
    for (const m of meta.canvases || []) {
      if (m.filePath) {
        let key
        try { key = path.resolve(String(m.filePath)) } catch (_) { key = String(m.filePath) }
        if (seenFiles.has(key)) {
          skippedDup++
          console.error('[collab-canvas] restore: 跳过重复文件记录', m.id, '->', m.filePath)
          continue
        }
        seenFiles.add(key)
      }
      let content = ''
      if (m.filePath) {
        try { content = await fs.readText(await fs.resolve(m.filePath)) }
        catch (e) { console.error('[collab-canvas] restore miss:', m.filePath, e.message); continue }
      }
      // 🔴 **绝不拿文件覆盖"内存里有未保存改动"的那一份**（2026-10-14 加）
      //   上面已经 flushDirty 过一次 ✓ 正常情况这里不会命中；
      //   但落盘可能失败（OneDrive 占用、磁盘满、权限 ✗）—— 那时 dirty 还是 true ✓
      //   这份内存内容比文件新 ✓ 用文件覆盖它就是**丢数据** ✗✗
      //   所以：保留内存那份（内容/历史/脏标记都不动），只把 meta 里能补的补上 ✓
      const live = canvases.get(m.id)
      if (live && live.dirty) {
        if (m.filePath && !live.filePath) live.filePath = m.filePath
        if (typeof m.version === 'number' && m.version > live.version) live.version = m.version
        console.error('[collab-canvas] restore: 保留内存里未落盘的改动（不覆盖）', m.id, m.title)
        continue
      }
      canvases.set(m.id, {
        id: m.id, title: m.title, type: m.type || 'document', content: content,
        // 版本号跟着 meta 一起存（见 persistMeta 的注释）：拿不到才退回 1
        version: (typeof m.version === 'number' && m.version > 0) ? m.version : 1,
        filePath: m.filePath || null, history: [], redoStack: [],
        dirty: false, updatedAt: Date.now(),
      })
    }
    if (skippedDup) console.error('[collab-canvas] restore: 共跳过', skippedDup, '条重复记录')

    // 🟢 2026-11-28 主人：「话布文档怎么只有这几个工作区的文档」
    //   根因：清单只显示**登记表里有**的画布；canvas-docs 下有些 .md 从没登记过
    //   （手写/迁移/别处生成的）→ 永远不会出现在清单里 ✗
    //   修法：恢复完登记表后扫一遍 docsDir，把没登记的 .md 补登记（id 由路径哈希决定 →
    //   同一个文件只会登记一次，重启也不会重复）。它们会落在客户端的「未归属」组里 ✓
    try { await autoRegisterLooseDocs() } catch (e) {
      console.error('[collab-canvas] 自动补登记失败（不影响其它功能）:', e && e.message)
    }

    activeId = meta.activeId && canvases.has(meta.activeId) ? meta.activeId : (meta.canvases && meta.canvases[0] && meta.canvases[0].id) || null
    console.log('[collab-canvas]', 'restored', canvases.size, 'canvas(es), root =', docsDirBase())
    // 自愈：本次若是从别的落点读到 rootOverride，立刻把 meta 写回**全部**落点。
    // 否则那几份仍停在旧根上，下次探测顺序一变又会被带偏。
    // 失败不致命（本次内存里的根已经是对的），所以只记日志。
    if (typeof meta.rootOverride === 'string' && meta.rootOverride.length > 2) {
      try { await persistMeta() } catch (e) { console.error('[collab-canvas] restore 后回写 meta 失败:', e && e.message) }
    }
  } catch (e) {
    console.log('[collab-canvas]', 'restore failed:', e.message)
  }
}
// [[CCV-RESTORE-END]]

    // ==================== 05-mutations.js ====================
// 共享变更逻辑（RPC 与模型工具共用同一套历史栈）
// [[CCV-UNDO-BEGIN]] —— 到 END 之间是「历史栈 + 撤销/重做」的全部代码，
// tools/test-host-undo.cjs 会把这一段切出来跑（标记没了它立刻报错，不会悄悄测过期副本）。
var HISTORY_MAX = 50
// 连续编辑合并的时间窗（见 pushHistory 里的说明）
var HISTORY_MERGE_MS = 60 * 1000
function pushHistory(c, before, after, source, version) {
  // ★ 合并连续编辑（2026-10-11 加）—— **自动保存的前提** ✓
  //   为什么要它：接了自动保存之后，停手 1.5 秒就可能写一次 ✓ 若每次都落一条历史 ✗
  //   撤销栈会被冲爆（按一次撤销只退一小步 ✗ 主人会以为"撤不动"✗）。
  //   成熟文档软件都做这件事（Google Docs 把短时间内的连续编辑合成一个版本 ✓）。
  //
  //   判据三条，缺一不可：
  //     ① 来源相同 —— AI 改的与人改的不该合成一步 ✗（撤销时想分清是谁改的 ✓）
  //     ② 时间相近 —— 隔太久的两段编辑该分开，否则撤销粒度太粗 ✗
  //     ③ **首尾相接**：新一次的 before === 上一条的 after ✓✓ —— 这条最硬，
  //        它证明中间**没有任何别的改动**（撤销 / 重做 / 别处的写入都会破坏它 ✓）
  var last = c.history.length ? c.history[c.history.length - 1] : null
  if (last && last.source === source
    && (Date.now() - (last.at || 0)) < HISTORY_MERGE_MS
    && last.after === before) {
    last.after = after            // 终点往后延 ✓ 起点不动 ✓
    last.at = Date.now()
    last.version = version
    c.redoStack.length = 0
    return
  }
  c.history.push({ opId: 'op-' + Date.now().toString(36) + '-' + (++idSeq), source: source, before: before, after: after, at: Date.now(), version: version })
  if (c.history.length > HISTORY_MAX) c.history.shift()
  c.redoStack.length = 0
}

// ═══ 撤销 / 重做 ══════════════════════════════════════════════════
// 为什么抽成函数：包级 RPC（06-rpc）和 HTTP 端点（09-http）都要用它。
// 两处各写一套的话，日后改一处漏一处 —— meta 落点那次故障就是这么来的
// （persistMeta 与 restore 各持一份候选清单，DSH 升级后两者都没包含真正的存储根）。
//
// ⚠️ 只回退 content，**不往 history 里塞新条目**：否则「撤销」本身变成一步可撤销的操作，
//    按一次栈也跟着长，用户会觉得撤不回去（撤了 A，栈顶又变成刚才那次撤销）。
// ⚠️ version 必须 +1：客户端靠 knownVer 做并发保护，版本不动的话它下一次写入
//    还是拿着旧版本号 → 被自己挡下或误判成冲突。返回新版本号，客户端据此同步。
// ⚠️ dirty + debouncedFlush：撤销的结果要落盘，否则刷新后撤销白做。
function undoCanvas(c) {
  if (!c) return { ok: false, error: '画布不存在' }
  if (!c.history.length) return { ok: true, noop: true, content: c.content, version: c.version }
  const rec = c.history.pop()
  c.redoStack.push(rec)
  c.content = rec.before
  c.version += 1
  c.dirty = true
  c.updatedAt = Date.now()
  debouncedFlush()
  return { ok: true, content: c.content, version: c.version, source: rec.source || null, at: rec.at || null }
}
function redoCanvas(c) {
  if (!c) return { ok: false, error: '画布不存在' }
  if (!c.redoStack.length) return { ok: true, noop: true, content: c.content, version: c.version }
  const rec = c.redoStack.pop()
  c.history.push(rec)
  c.content = rec.after
  c.version += 1
  c.dirty = true
  c.updatedAt = Date.now()
  debouncedFlush()
  return { ok: true, content: c.content, version: c.version, source: rec.source || null, at: rec.at || null }
}
// 给界面用：按钮该不该灰掉。调用方在 read/write/undo/redo 的响应里带上它。
function canUndo(c) { return !!(c && c.history && c.history.length) }
function canRedo(c) { return !!(c && c.redoStack && c.redoStack.length) }
// [[CCV-UNDO-END]]


function createCanvasDoc(title) {
  // 标题净化：AI/导入可能把 "xxx.md" 当标题传入，canvas_save 落盘时会变成
  // "xxx.md.md" 双扩展名文件——这里统一剥掉尾扩展名
  title = String(title || '').replace(/\.(md|markdown)$/i, '') || '未命名话布'
  const id = 'cv-' + Date.now().toString(36) + '-' + (++idSeq)
  const c = { id: id, title: title, type: 'document', content: '', version: 1, filePath: null, history: [], redoStack: [], dirty: true, updatedAt: Date.now() }
  canvases.set(id, c)
  activeId = id
  persistMeta()
  debouncedFlush()
  return c
}

// ─── 选区编辑区（scratch 画布）─────────────────────────────────────
// 规格：canvas-docs/话布选区编辑区方案.md（第三、四节）
//
// 形态：一个**临时画布**，type='scratch'。借画布的壳只为两件事 ——
//   ① 给 AI 一条**现成的写入通道**（canvas_write，不用给它造新工具）
//   ② 白得一套版本号与历史栈（撤销直接可用）
// 三条约束（第九节「明确不做」）：
//   · 不进任何清单（list 端点过滤 type==='scratch'）
//   · 不写进 meta（persistMeta 过滤）—— 一次性对象，重启即消失
//   · 不给人看、不给人改（没有界面）
//
// ⚠️ 刻意**不调用** persistMeta / debouncedFlush —— 它是内存对象，
//    一旦落盘就不再"一次性"了（步骤 6 专门验这条）。
let scratchSeq = 0
function createScratchCanvas(b) {
  b = b || {}
  const id = 'scratch-' + Date.now().toString(36) + '-' + (++scratchSeq)
  const quote = String(b.quote || '')
  const c = {
    id: id, title: '选区片段', type: 'scratch',
    content: quote, version: 1, filePath: null,
    history: [], redoStack: [], dirty: false, updatedAt: Date.now(),
    // 绑定：主文档 + 位置 + 指纹。位置由 host 侧按**引文与序数**解析
    //（与「位置主动注入」用同一套算法 —— 渲染前后出现顺序不变，口径一致）。
    scratch: {
      docId: b.docId || null,
      docPath: b.docPath || null,
      offset: (typeof b.offset === 'number') ? b.offset : -1,
      length: (typeof b.length === 'number' && b.length >= 0) ? b.length : quote.length,
      docVersion: (typeof b.docVersion === 'number') ? b.docVersion : 0,
      ordinal: (typeof b.ordinal === 'number') ? b.ordinal : 0,
      dupCount: (typeof b.dupCount === 'number') ? b.dupCount : 0,
      // 哪一笔上报建的这个区 —— 注入时靠它把「这一轮引用到的」认出来
      pinCode: (typeof b.pinCode === 'number') ? b.pinCode : 0,
      // ⚠️ **建区时的原始引文**（2026-10-11 加，拼接要用）。
      //   为什么必须单独留一份：编辑区的内容会被 AI 改掉 ✗，而拼接前要校验
      //   "主文档 [偏移, 偏移+长度) 那一段还是不是原来那段" —— 拿被改过的内容去比
      //   必然比不过 ✗。
      origQuote: quote,
      spliced: false,
      at: Date.now(),
    },
  }
  canvases.set(id, c)
  return c
}

// 找某个 pin 建出来的编辑区（没有就返回 null）
function scratchForPin(pinCode) {
  if (!pinCode) return null
  let hit = null
  canvases.forEach(function (c) {
    if (hit) return
    if (c && c.type === 'scratch' && c.scratch && c.scratch.pinCode === pinCode) hit = c
  })
  return hit
}

// ═══ AI 改动记录（喂给画布端的「跳过去给我看」）══════════════════════
// 需求（主人 2026-09-15）：AI 改完文档后，画布自动跳到改动处，让主人当场核对。
//
// 为什么要在这里记：applyWrite 是所有改动的必经之路，而且它手里同时握着
// **改前**（before）与**改后**（after）两份完整内容 —— 只有这里才知道"改在哪了"。
//
// 为什么只记 source==='ai'：同一条路还走用户的输入（'human'：界面自动保存、
// 外部回写）。那些是**主人自己**在改，跳给自己看毫无意义，还会打断输入。
// [[CCV-CHANGE-BEGIN]]
var AI_CHANGES_MAX = 20   // 队列上限，防失控（画布端按 seq 增量取，取过的就不再要）
var aiChanges = []
var aiChangeSeq = 0

// 锚点长度。为什么是 40：太短容易在正文里撞到别的地方（撞了就跳错位置），
// 太长则可能横跨被改动的内容 —— 锚点**必须改前改后都存在**才可靠，
// 所以只能从"公共前缀/后缀"里取（那部分逐字相同）。
var ANCHOR_CHARS = 40
// 新内容最多带多少字给画布端。太长对"找地方"没有帮助，只增加传输。
var ADDED_MAX = 160
// 搜索键**最少**几个字。见 widenSpan 的注释：不撑开的话，
// AI 只改一个字时搜索键就只有 1 个字，在全文里太容易撞到别处。
var MIN_SPAN = 8

// 找 before / after 的最长公共前缀与后缀，中间那段就是改动区间。
//
// 为什么不用正经的逐行 diff：AI 改话布绝大多数是**整篇 replace、实际只动几处**，
// 公共前后缀能**精确圈出**那几处。
// 它唯一的偏差是"改动分散在两处以上"时会圈得偏大（从第一处一直圈到最后一处），
// 但那种情况跳过去仍然看得见（跳到第一处），可以接受 —— 先用最简的换最稳的。
function diffSpan(before, after) {
  var p = 0
  var minLen = Math.min(before.length, after.length)
  while (p < minLen && before.charAt(p) === after.charAt(p)) p++
  var s = 0   // 从末尾往前数的公共长度
  var maxS = Math.min(before.length - p, after.length - p)
  while (s < maxS
    && before.charAt(before.length - 1 - s) === after.charAt(after.length - 1 - s)) s++
  return { start: p, end: after.length - s, beforeEnd: before.length - s }
}

// 把改动区间往两边撑开到至少 min 个字。
//
// 🔴 为什么非撑不可（实测踩到的）：公共前后缀算出来的是**最小**区间。
//    「散步」→「跑步」只会圈出「散」→「跑」，因为「步」被算成公共后缀；
//    只换一个字时区间更是只有 1 个字。而画布端是拿这个区间的文字**去全文里找**的
//    —— 1 个字的键到处都能撞上，它会跳到错的地方，主人看到一段没变的文字，
//    还以为 AI 改错了。**我们只需要"跳对地方"，不需要"精确到字"**，
//    所以宁可多圈几个字。
function widenSpan(start, end, len, min) {
  var need = min - (end - start)
  if (need <= 0) return { start: start, end: end }
  var ns = Math.max(0, start - Math.ceil(need / 2))
  var ne = Math.min(len, end + (need - (start - ns)))
  if (ne - ns < min) ns = Math.max(0, ne - min)   // 右边先顶到头了，剩下的额度补给左边
  return { start: ns, end: ne }
}

/**
 * 记一笔「AI 把这篇文档改在哪了」。
 * @returns {object|null} 记录；没变化或出错都返回 null（调用方不关心，静默）
 */
function noteAiChange(c, before, after) {
  try {
    if (before === after) return null        // 内容没变 → 不记，免得画布端白跳一次
    var d = diffSpan(before, after)          // 最小区间（纯计算，别在这里动手脚）
    var w = widenSpan(d.start, d.end, after.length, MIN_SPAN)   // 搜索键要撑开，理由见上
    var rec = {
      seq: ++aiChangeSeq,
      at: Date.now(),
      canvasId: c.id,
      title: c.title,
      version: c.version,
      // 改动点**之前**的文字（取自公共前缀 → 改前改后都在，可靠）
      head: after.slice(Math.max(0, d.start - ANCHOR_CHARS), d.start),
      // 改动点**之后**的文字（取自公共后缀 → 同理）
      tail: after.slice(d.end, d.end + ANCHOR_CHARS),
      // ⚠️ added 是**撑开过**的，它的长度**不等于** addedChars —— 两个数用途不同：
      //    · added      给画布端"去全文里找地方"（越长越不容易撞，见 widenSpan）
      //    · addedChars 报"真实改了几个字"（老实数，给日志和判断用）
      //    别把它们当成同一个数，也别据此以为撑开是 bug。
      added: after.slice(w.start, w.end).slice(0, ADDED_MAX),
      // 规模。注意这里是**最小**改动量，不是撑开后的长度
      removedChars: d.beforeEnd - d.start,
      addedChars: d.end - d.start
    }
    aiChanges.push(rec)
    if (aiChanges.length > AI_CHANGES_MAX) aiChanges.shift()
    return rec
  } catch (e) { return null }                // 记录失败绝不影响写入本身
}
// [[CCV-CHANGE-END]]

function applyWrite(c, content, mode, baseVersion, source) {
  if (typeof baseVersion === 'number' && baseVersion !== c.version) {
    return { conflict: true, currentVersion: c.version, currentContent: c.content }
  }
  const before = c.content
  if (!mode || mode === 'replace') c.content = content
  else if (mode === 'append') c.content = before + content
  else if (mode === 'prepend') c.content = content + before
  else return { badMode: true }
  c.version += 1
  c.dirty = true
  c.updatedAt = Date.now()
  pushHistory(c, before, c.content, source, c.version)
  // 只记 AI 的改动 —— 主人自己打字/自动保存不该触发"跳过去给你看"
  if (source === 'ai') {
    noteAiChange(c, before, c.content)
    // 🔴 AI 的改动**立刻落盘**，不等那 1.5 秒防抖。
    // 为什么要区别对待：防抖是为「人在连续打字」准备的（合并成一次写），
    // 而 AI 一次改动就是一次，没有可合并的东西，等 1.5 秒只有坏处 ——
    // 主人改完马上去看磁盘、或让别的工具读这个文件，看到的还是上一版，
    // 会以为「根本没写进去」（2026-09-15 实测报告过）。这是**静默的误导**。
    // 失败不影响内存结果（内存里已经是新内容），防抖那次还会兜底重试一遍。
    saveSerial(c).then(function () { return persistMeta() }).catch(function (e) {
      console.error('[collab-canvas] ai 立即落盘失败（防抖那次会重试）:', c.title, e && e.message)
    })
  }
  debouncedFlush()
  return { version: c.version }
}

async function loadFileDoc(filePath, title) {
  const target = await fs.resolve(filePath)
  let key
  try { key = path.resolve(String(target)) } catch (_) { key = String(target) }
  // ⚠️ 同一文件已经有画布 → 直接复用，绝不再新建一条。
  // 否则每加载一次就多一条指向同一 filePath 的记录，两条各自持有内存内容：
  // 旧的那条是过期的，它一旦保存就把文件覆盖回旧内容 ——
  // 用户以为改好了，实际被静默回滚（2026-09-13 另一会话实测到的重复画布即此）。
  let existing = null
  canvases.forEach(function (x) {
    if (existing || !x.filePath) return
    let k2
    try { k2 = path.resolve(String(x.filePath)) } catch (_) { k2 = String(x.filePath) }
    if (k2 === key) existing = x
  })
  if (existing) {
    activeId = existing.id
    return existing
  }
  const content = await fs.readText(target)
  const id = 'cv-' + Date.now().toString(36) + '-' + (++idSeq)
  const t = title || baseName(filePath).replace(/\.[^.]+$/, '') || 'loaded'
  const c = { id: id, title: t, type: 'document', content: content, version: 1, filePath: filePath, history: [], redoStack: [], dirty: false, updatedAt: Date.now() }
  canvases.set(id, c)
  activeId = id
  persistMeta()
  return c
}

// ─── 把「任意目录的 .md」收进话布文档（POST /api/canvas/import）──────────
// 主人 2026-11-28：查看器已经接管了**所有** .md 预览（标签页上写着「话布文档」），
//   但「话布文档清单」只认 canvas-docs 里**已登记**的画布 ✗
//   → 剑三桌宠\CatMusician研究\06-剑三乐器音域实测.md 这种打开了也不进清单 ✗
//   预期：打开了就应该能在话布文档里看到 ✓（落在客户端的「未归属」组）
//
// 三条纪律（任务书）：
//   ① 幂等：同一个文件（filePath 归一化后比对）只登记一次 ✓
//   ② **不**加进任何会话组、**不**改 activeId → 保持「未归属」✓
//   ③ id 算法必须与 04-persistence.js 的 autoRegisterLooseDocs **同一个函数** ★
//      为什么是硬要求：同一文件两条记录 = 各自持有一份内存内容，
//      旧的那条一旦保存就把文件覆盖回旧内容（2026-09-13 实测过，见 loadFileDoc 注释）✗✗
//      → 所以下面这个函数被两边共用，谁也别再复制一份算法（会漂移）
function fileCanvasIdFor(absPath) {
  let key
  try { key = path.resolve(String(absPath)) } catch (_) { key = String(absPath) }
  // djb2（与 autoRegisterLooseDocs 一字不差：初始 5381、尾 7 位 base36）
  let h = 5381
  for (let i = 0; i < key.length; i++) h = (((h << 5) + h + key.charCodeAt(i)) | 0)
  return { id: 'cv-file-' + ('0000000' + (h >>> 0).toString(36)).slice(-7), key: key }
}
// filePath 归一化比较键：同一文件换个斜杠写法 / 大小写（Windows）不该登记成两条
function canvasFileKey(p) {
  let key
  try { key = path.resolve(String(p)) } catch (_) { key = String(p) }
  return (typeof process !== 'undefined' && process.platform === 'win32') ? key.toLowerCase() : key
}
const IMPORT_MAX_BYTES = 2 * 1024 * 1024   // 上限 2MB（任务书）

// 返回 { ok:true, id, title, existed, path? } 或 { ok:false, code, error }
async function importCanvasFromPath(rawPath) {
  const raw = String(rawPath == null ? '' : rawPath).trim()
  if (!raw) return { ok: false, code: 400, error: '缺少 path（要收进来的绝对路径）' }
  // ① 必须是绝对路径 —— 相对路径会随"当前工作目录"漂移，不能拿来当身份
  if (!path.isAbsolute(raw)) return { ok: false, code: 400, error: '必须是绝对路径' }
  let resolved = ''
  try { resolved = path.resolve(raw) } catch (_) { resolved = '' }
  if (!resolved) return { ok: false, code: 400, error: '路径无法解析' }
  // resolve 之后必须还是"它自己"（不能是靠 cwd 拼出来的另一条路径）
  //   ⚠️ 比较前去掉尾部路径分隔符：'H:/a/b.md/' 与 resolve 出来的 'H:\a\b.md'
  //      语义上是同一个文件，不该在这里被挡 ✗
  const trimSep = function (p) { return String(p || '').replace(/[\\/]+$/, '') }
  let normalized = raw
  try { normalized = path.normalize(raw) } catch (_) {}
  if (canvasFileKey(trimSep(resolved)) !== canvasFileKey(trimSep(normalized))) {
    return { ok: false, code: 400, error: '路径必须先 resolve 成绝对路径再传' }
  }
  // ② 只收 markdown（.md / .markdown）
  if (!/\.(md|markdown)$/i.test(resolved)) return { ok: false, code: 400, error: '只能收 .md / .markdown 文件' }
  // ③ 必须存在、是文件、可读、≤ 2MB
  let st = null
  try { st = nodefs.statSync(resolved) } catch (_) { return { ok: false, code: 400, error: '文件不存在' } }
  if (!st || !st.isFile()) return { ok: false, code: 400, error: '不是文件' }
  if (st.size > IMPORT_MAX_BYTES) return { ok: false, code: 400, error: '文件超过 2MB 上限' }
  // ④ 幂等：已登记（按归一化 filePath 比对）就直接回已有的 id
  const key = canvasFileKey(resolved)
  let existing = null
  canvases.forEach(function (c) {
    if (existing || !c || !c.filePath) return
    if (canvasFileKey(c.filePath) === key) existing = c
  })
  if (existing) return { ok: true, id: existing.id, title: existing.title, existed: true }
  // ⑤ 读内容（读不出来 = 不可读 → 400，绝不登记半截记录）
  let content = ''
  try { content = nodefs.readFileSync(resolved, 'utf8') } catch (e) {
    return { ok: false, code: 400, error: '文件读不出来：' + (e && e.message) }
  }
  // ⑥ 登记
  const fid = fileCanvasIdFor(resolved)
  if (canvases.has(fid.id)) {
    // 极罕见：不同路径哈希撞了同一个 id。**绝不覆盖已有记录**，明确报错更好排查
    const c0 = canvases.get(fid.id)
    return { ok: false, code: 409, error: '画布 id 冲突：' + fid.id + '（已属于《' + ((c0 && c0.title) || '?') + '》）' }
  }
  const title = baseName(resolved).replace(/\.(md|markdown)$/i, '') || '未命名'
  const c = {
    id: fid.id, title: title, type: 'document', content: content, version: 1,
    // 存正斜杠（与 canvasMdPath / autoRegisterLooseDocs 一致；Windows 下照常能读）
    filePath: String(resolved).replace(/\\/g, '/'),
    history: [], redoStack: [], dirty: false, updatedAt: Date.now(),
  }
  canvases.set(c.id, c)
  // ⚠️ 刻意**不**调 sessAdd / sessAddExclusive、**不**动 activeId（任务书：保持未归属）✓
  try { await persistMeta() } catch (e) {
    console.error('[collab-canvas] import 后写 meta 失败（内存里已收进来）:', e && e.message)
  }
  return { ok: true, id: c.id, title: c.title, existed: false, path: canvasMdPath(c) }
}

// ─── 删除文档（安全删除：能进回收站的进回收站，外部文件只注销）──────────
// 主人 2026-11-30：「话布文档缺少删除文档的功能」。
// 语义（任务书 task-37）：
//   · docsDir 内的文件 → 移到 canvas-docs/.trash/<YYYYMMDD-HHmmss>/<原相对路径>，**不硬删**
//   · docsDir 外的文件（外部导入，比如 剑三桌宠 那篇）→ **只注销登记，绝不删原文件**
//   · 注销要一起做干净：canvases / **所有** .sessions/*.json 的 ids / activeId / persistMeta
//   · 注销前先记下它所属的会话组（manifest.sess / 墓碑.sess）→ 恢复时插回原分组
//   · 幂等：再删同一个 id → 404（已经不存在）
//
// ⚠️ 两处容易写错、这里刻意写死：
//   ① 判断「在不在 docsDir 内」必须用 path.relative，不能拿字符串 startsWith ——
//      `canvas-docs2/x.md` 与 `canvas-docs/x.md` 前缀相同，startsWith 会误判成"内部文件"✗
//   ② 移动文件**先做**、失败就直接失败、**不注销**：文件没搬走却把登记删了 =
//      主人再也找不到这篇文档（比"删不掉"严重得多）✗
function docsDirAbsPath() {
  try { return path.resolve(String(docsDir())) } catch (_) { return '' }
}
// absPath 是否落在 docsDir 之内（含子目录；docsDir 目录本身不算"目录内的文件"）
function pathInsideDocs(absPath) {
  const root = docsDirAbsPath()
  if (!root || !absPath) return false
  const rel = path.relative(root, absPath)
  if (!rel || rel === '..' || path.isAbsolute(rel)) return false
  return rel.indexOf('..' + path.sep) !== 0
}
// 这篇画布对应的文件是不是「外部导入」（在 docsDir 之外）。
// 客户端拿它决定确认文案：外部文件必须明说「不会删除原文件」。
function canvasFileIsExternal(c) {
  if (!c || !c.filePath) return false
  let abs = ''
  try { abs = path.resolve(String(c.filePath)) } catch (_) { return false }
  return !pathInsideDocs(abs)
}
// 回收站目录名：YYYYMMDD-HHmmss（本地时间，主人一眼能对上是哪天删的）
function deleteTrashStamp(d) {
  const p = function (n) { return String(n).padStart(2, '0') }
  return String(d.getFullYear()) + p(d.getMonth() + 1) + p(d.getDate())
    + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds())
}
// 把文件移到 <docsDir>/.trash/<时间戳>/<原相对路径>，返回「相对 canvas-docs 的路径」（正斜杠）。
// 失败抛错 —— 调用方据此**放弃注销**，保证文件与登记不会只丢一半。
function moveCanvasFileToTrash(absFile) {
  const root = docsDirAbsPath()
  const rel = path.relative(root, absFile)
  const stamp = deleteTrashStamp(new Date())
  const dest = path.join(root, '.trash', stamp, rel)
  nodefs.mkdirSync(path.dirname(dest), { recursive: true })
  try {
    nodefs.renameSync(absFile, dest)
  } catch (e) {
    // 极少数情况（docsDir 与 .trash 不在一块盘上）rename 会 EXDEV → 复制后删源
    if (!e || e.code !== 'EXDEV') throw e
    nodefs.copyFileSync(absFile, dest)
    nodefs.unlinkSync(absFile)
  }
  return ['.trash', stamp, String(rel).replace(/\\/g, '/')].join('/')
}
// 从**所有**会话清单里摘掉这个 id，并顺手算出「同会话里下一篇」。
// ⚠️ 直接读盘，不用 sessState / sessLoad：sessLoad 会把已经不存在的 id 过滤掉，
//    而这里要的正是"删除前"的归属关系。
// 返回 { groups: [被改过的会话键], nextActive: string|null }
function detachFromAllSessions(id) {
  const dir = sessDirPath()
  let files = []
  try { files = nodefs.readdirSync(dir).filter(function (f) { return /\.json$/i.test(f) }).sort() } catch (_) {}
  const groups = []
  let nextActive = null
  for (const f of files) {
    const fp = joinPath(dir, f)
    let j = null
    try { j = JSON.parse(nodefs.readFileSync(fp, 'utf8')) } catch (_) { continue }
    if (!j || !Array.isArray(j.ids)) continue
    const idInList = j.ids.indexOf(id) >= 0
    // 只要「id 在 ids 里」或「activeId 正好是它」都得处理（后者可能是历史留下的不一致状态）
    if (!idInList && j.activeId !== id) continue
    const keep = j.ids.filter(function (x) { return x !== id })
    // activeId 命中被删的这篇 → 换成本组剩下的第一篇；否则原样保留（含 null）
    const groupNext = (j.activeId === id) ? (keep[0] || null) : (j.activeId || null)
    try {
      nodefs.writeFileSync(fp, JSON.stringify({ activeId: groupNext, ids: keep }, null, 2))
    } catch (_) { /* 单个组写不进去不影响别的组 */ }
    const key = String(f).replace(/\.json$/i, '')
    groups.push(key)
    if (!nextActive && groupNext) nextActive = groupNext
  }
  return { groups: groups, nextActive: nextActive }
}
// 会话键合法性：从 manifest / 墓碑里读回来的 sess 可能是手改过的 →
// **绝不能**拼进文件路径。与 09-http.js 的 sessSafe 输出口径一致
// （sessSafe 只留 \w / 中文 / 连字符，最长 80）。
function sessKeyIsSafe(key) {
  return typeof key === 'string' && /^[A-Za-z0-9_\u4e00-\u9fa5-]{1,80}$/.test(key)
}
// 扫描 .sessions/*.json：哪些会话的 ids 里**确实含**这篇文档。
// 删除时把它记进 manifest.sess / 墓碑.sess，恢复时据此放回原分组
// （2026-11-30 主人：「从回收站恢复后，文档掉进了『未归属』组 —— 应该回到它原来所属的会话组」）。
// ⚠️ 只读、不写盘；必须在 detachFromAllSessions **之前**调用（摘完就查不到归属了）。
// ⚠️ 只认 ids 里有的（历史遗留的 activeId 指向但 ids 里没有，不算归属）。
function sessionsContainingId(id) {
  if (!id) return []
  const dir = sessDirPath()
  let files = []
  try { files = nodefs.readdirSync(dir).filter(function (f) { return /\.json$/i.test(f) }).sort() } catch (_) { return [] }
  const out = []
  for (const f of files) {
    const fp = joinPath(dir, f)
    let j = null
    try { j = JSON.parse(nodefs.readFileSync(fp, 'utf8')) } catch (_) { continue }
    if (!j || !Array.isArray(j.ids) || j.ids.indexOf(id) < 0) continue
    const key = String(f).replace(/\.json$/i, '')
    if (sessKeyIsSafe(key)) out.push(key)
  }
  return out
}
// 把 id 放回这些会话组的**最前面**（去重；会话文件已不存在则跳过）。
// 返回真正放回去的组数 —— 0 表示没找回原分组（历史条目 / 原会话文件被删）。
// ⚠️ 只动 .sessions/*.json 的 ids；activeId 保持原样（恢复 ≠ 切换会话）。
function reattachToSessions(sessKeys, id) {
  if (!Array.isArray(sessKeys) || !sessKeys.length || !id) return 0
  const dir = sessDirPath()
  let restored = 0
  for (const rawKey of sessKeys) {
    const key = String(rawKey == null ? '' : rawKey)
    if (!sessKeyIsSafe(key)) continue
    const fp = joinPath(dir, key + '.json')
    let j = null
    try { j = JSON.parse(nodefs.readFileSync(fp, 'utf8')) } catch (_) { continue }
    if (!j || !Array.isArray(j.ids)) continue
    const keep = j.ids.filter(function (x) { return x !== id })
    keep.unshift(id)                                  // ★ 插回最前面（清单排序/默认打开都靠它）
    try {
      nodefs.writeFileSync(fp, JSON.stringify({ activeId: j.activeId || null, ids: keep }, null, 2))
    } catch (_) { continue }
    try { sessStore.delete(key) } catch (_) {}        // 缓存必须清：否则内存里还是「摘掉后」的旧清单
    restored++
  }
  return restored
}
// 删除一篇文档。
// 返回 { ok:true, id, title, movedTo?, fileKept?, activeId } 或 { ok:false, code, error }
async function deleteCanvasDoc(rawId) {
  if (typeof rawId !== 'string') return { ok: false, code: 400, error: '缺少或无效的文档 id' }
  const id = rawId.trim()
  if (!id) return { ok: false, code: 400, error: '缺少或无效的文档 id' }
  const c = canvases.get(id)
  if (!c) return { ok: false, code: 404, error: '文档不存在（可能已经被删除）' }
  const title = c.title || id
  // ★ 2026-11-30：先记下它原来属于哪些会话组 —— detachFromAllSessions 摘除之后就查不到了。
  //   恢复时按这份清单把它插回原分组（主人：「恢复后掉进『未归属』」）。
  const sessKeys = sessionsContainingId(id)
  let absFile = ''
  if (c.filePath) {
    try { absFile = path.resolve(String(c.filePath)) } catch (_) { absFile = '' }
  }
  let movedTo = ''
  let fileKept = false
  if (absFile && pathInsideDocs(absFile)) {
    const root = docsDirAbsPath()
    let rel = ''
    try { rel = path.relative(root, absFile) } catch (_) { rel = '' }
    if (rel && rel.split(path.sep)[0].toLowerCase() === '.trash') {
      // 已经躺在回收站里（比如从 .trash 里又收进来的）→ 不重复搬，也不删
      fileKept = true
    } else {
      // 先把未落盘的内容补进文件：回收站里保存的要是用户最后看到的那一版
      try {
        if (c.dirty) await saveSerial(c)
      } catch (e) {
        console.error('[collab-canvas] 删除前落盘失败（继续移动磁盘上那一份）:', title, e && e.message)
      }
      if (nodefs.existsSync(absFile)) {
        // 移动前记尺寸 —— 移动后原位置就 stat 不到了，而回收站列表要显示大小
        let sizeBefore = 0
        try { const st = nodefs.statSync(absFile); if (st && st.isFile()) sizeBefore = st.size } catch (_) {}
        try {
          movedTo = moveCanvasFileToTrash(absFile)
          // ★ 2026-11-30：同批目录写 manifest.json（回收站要能列出/恢复/永久删除）★
          //   originalRel：相对 canvas-docs 的原路径（恢复时按它放回去）
          //   fileRel    ：相对批次目录的路径（文件真正躺在回收站里的位置）
          //   写失败不影响删除本身 —— 没有 manifest 的批次会走「历史批次」扫描，
          //   仍然能列出/恢复（只是 id/title 要从文件名和批次时间合成）
          try {
            const parts = String(movedTo).split('/')          // ['.trash', <stamp>, ...]
            const batchAbs = path.join(root, '.trash', parts[1])
            appendTrashManifestItem(batchAbs, {
              key: trashRandomKey(),
              id: id,
              title: title,
              kind: 'internal',
              // ★ 记下删除前所属的会话组 → 恢复时放回原分组（2026-11-30 主人）
              sess: sessKeys,
              originalRel: String(rel).replace(/\\/g, '/'),
              fileRel: parts.slice(2).join('/'),
              size: sizeBefore,
              at: trashNowIso(new Date()),
            })
          } catch (e2) {
            console.error('[collab-canvas] 写回收站 manifest 失败（文件已在回收站，稍后靠历史批次扫描）:', e2 && e2.message)
          }
        } catch (e) {
          console.error('[collab-canvas] 移到回收站失败（不注销，文件和登记都保留）:', title, absFile, e && e.message)
          return { ok: false, code: 500, error: '移到回收站失败，未删除任何登记：' + (e && e.message) }
        }
        console.log('[collab-canvas] 已移入回收站:', absFile, '->', movedTo, '（' + title + '）')
      }
    }
  } else if (absFile) {
    // 外部导入：只注销登记，原文件一个字节都不碰
    fileKept = true
    // ★ 2026-11-30：记一条墓碑（回收站里能看见、能恢复；永久删除也**只删墓碑**）★
    //   原文件路径写进 absPath —— 恢复时按它重新读文件、重新登记（不搬动文件）
    try {
      let sizeExt = 0
      try { const st = nodefs.statSync(absFile); if (st && st.isFile()) sizeExt = st.size } catch (_) {}
      appendExternalTombstone({
        key: trashRandomKey(),
        id: id,
        title: title,
        kind: 'external',
        // ★ 记下删除前所属的会话组 → 恢复时放回原分组（2026-11-30 主人）
        sess: sessKeys,
        absPath: String(absFile).replace(/\\/g, '/'),
        at: trashNowIso(new Date()),
        size: sizeExt,
      })
    } catch (e) {
      console.error('[collab-canvas] 写回收站外部墓碑失败（只影响回收站可见性，原文件不受影响）:', e && e.message)
    }
  }
  // 注销：会话清单 → 内存登记表 → activeId → meta
  const det = detachFromAllSessions(id)
  det.groups.forEach(function (key) { try { sessStore.delete(key) } catch (_) {} })
  canvases.delete(id)
  if (activeId === id) activeId = det.nextActive || null
  await persistMeta()
  return {
    ok: true, id: id, title: title,
    movedTo: movedTo || undefined,
    fileKept: fileKept || undefined,
    activeId: activeId,
  }
}

// ─── 回收站（2026-11-30 主人：「点叉进回收站，回收站里能恢复、永久删除、清空」）──
// 数据都在 <docsDir>/.trash/ 下，分两种：
//   ① 内部文件（原本就在 canvas-docs 里）：真的被移到
//      .trash/<删除批次时间戳>/<原相对路径>，同批目录里留 manifest.json。
//   ② 外部文件（导入的，原文件在 canvas-docs 外）：原文件**一个字节都不动**，
//      只在 .trash/external.json 里记一条墓碑（absPath 指回原文件）。
// 历史批次（上一版删除留下的、没有 manifest）也必须能列出/恢复：
//   扫批次目录里的每个文件，用「批次时间 + 相对路径」**确定性地**合成 key。
//   ⚠️ 同一份数据每次算出的 key 必须一致 —— 恢复/永久删除只拿到 key，
//      算不出原来的条目就再也定位不到那个文件了。
var TRASH_MANIFEST_NAME = 'manifest.json'
var TRASH_EXTERNAL_NAME = 'external.json'
function trashRootAbs() { return path.join(docsDirAbsPath(), '.trash') }

// 本地时区的 ISO 字符串（形如 2026-11-30T18:30:00+08:00）—— 给人看、按时间排序都用它
function trashNowIso(d) {
  d = d || new Date()
  const p = function (n) { return String(n).padStart(2, '0') }
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const ao = Math.abs(off)
  return String(d.getFullYear()) + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
    + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())
    + sign + p(Math.floor(ao / 60)) + ':' + p(ao % 60)
}
// 批次目录名 -> 时间：20260102-030405 -> 2026-01-02T03:04:05+08:00（历史批次没有 manifest，只能这样还原时间）
function trashStampToIso(stamp) {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(String(stamp || ''))
  if (!m) return ''
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))
  return isNaN(d.getTime()) ? '' : trashNowIso(d)
}
// 随机 key：t- + 8 位 base36（同一批里也几乎不可能撞）
function trashRandomKey() {
  return 't-' + Math.random().toString(36).slice(2, 10).padEnd(8, '0')
}
// 历史批次条目的确定性 key（不能随机：每次列出来的必须还能再定位到同一个文件）
function trashLegacyKey(batchName, rel) {
  let h = 5381
  const s = String(batchName) + '/' + String(rel)
  for (let i = 0; i < s.length; i++) h = (((h << 5) + h + s.charCodeAt(i)) | 0)
  return 't-h' + ('0000000' + (h >>> 0).toString(36)).slice(-7)
}
// 回收站条目里的相对路径必须是「干净的相对路径」：拒绝绝对路径 / ../ / 空段
function isSafeTrashRel(rel) {
  if (typeof rel !== 'string' || !rel) return false
  const s = rel.replace(/\\/g, '/')
  if (!s || s.charAt(0) === '/' || /^[A-Za-z]:/.test(s)) return false
  const parts = s.split('/')
  for (const p of parts) {
    if (!p || p === '.' || p === '..') return false
  }
  return true
}
// rootAbs 下的 rel 解析成绝对路径；越界（../、绝对路径、正好落到根上）返回 ''
function resolveInsideAbs(rootAbs, rel) {
  if (!rootAbs || !isSafeTrashRel(rel)) return ''
  const abs = path.resolve(rootAbs, String(rel).replace(/\\/g, '/'))
  let back = ''
  try { back = path.relative(rootAbs, abs) } catch (_) { return '' }
  if (!back || back === '..' || path.isAbsolute(back) || back.indexOf('..' + path.sep) === 0) return ''
  return abs
}
function readJsonSafe(abs) {
  try { return JSON.parse(nodefs.readFileSync(abs, 'utf8')) } catch (_) { return null }
}
function writeJsonSafe(abs, obj) {
  try { nodefs.mkdirSync(path.dirname(abs), { recursive: true }) } catch (_) {}
  nodefs.writeFileSync(abs, JSON.stringify(obj, null, 2), 'utf8')
}
// 回收站里的批次目录（名字就是删除时间 YYYYMMDD-HHmmss，按名倒序 = 按时间新→旧）
function trashBatchDirsNewestFirst() {
  let names = []
  try { names = nodefs.readdirSync(trashRootAbs(), { withFileTypes: true }) } catch (_) { return [] }
  return names.filter(function (e) {
    return e && typeof e.isDirectory === 'function' && e.isDirectory() && /^\d{8}-\d{6}$/.test(e.name)
  }).map(function (e) { return e.name }).sort().reverse()
}
function readTrashManifest(batchAbs) {
  const j = readJsonSafe(path.join(batchAbs, TRASH_MANIFEST_NAME))
  if (!j || !Array.isArray(j.items)) return null
  return j
}
// 追加/覆盖一条（同一批次同一秒可能有多次删除 → 必须合并，不能覆盖别人的条目）
function appendTrashManifestItem(batchAbs, item) {
  const mp = path.join(batchAbs, TRASH_MANIFEST_NAME)
  let man = { at: item.at, items: [] }
  try {
    const j = JSON.parse(nodefs.readFileSync(mp, 'utf8'))
    if (j && Array.isArray(j.items)) man = j
  } catch (_) { /* 第一次写这个批次 */ }
  if (!man.at) man.at = item.at
  man.items = (man.items || []).filter(function (x) { return !x || x.key !== item.key })
  man.items.push(item)
  writeJsonSafe(mp, man)
  return true
}
function readExternalTombstones() {
  const j = readJsonSafe(path.join(trashRootAbs(), TRASH_EXTERNAL_NAME))
  if (!j || !Array.isArray(j.items)) return []
  return j.items.filter(function (x) { return x && typeof x === 'object' })
}
function writeExternalTombstones(items) {
  writeJsonSafe(path.join(trashRootAbs(), TRASH_EXTERNAL_NAME), { items: items || [] })
}
function appendExternalTombstone(item) {
  const items = readExternalTombstones().filter(function (x) { return x.key !== item.key })
  items.push(item)
  writeExternalTombstones(items)
  return true
}
// 递归列出批次目录里的文件（跳过 manifest / external.json 这类元数据文件）
function walkTrashFiles(dirAbs, baseRel, out) {
  let ents = []
  try { ents = nodefs.readdirSync(dirAbs, { withFileTypes: true }) } catch (_) { return out }
  ents.sort(function (a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0) })
  for (const ent of ents) {
    const name = ent.name
    if (name === TRASH_MANIFEST_NAME || name === TRASH_EXTERNAL_NAME) continue
    const abs = path.join(dirAbs, name)
    const rel = baseRel ? (baseRel + '/' + name) : name
    if (ent.isDirectory()) walkTrashFiles(abs, rel, out)
    else if (ent.isFile()) out.push({ abs: abs, rel: rel })
  }
  return out
}
// 回收站列表（外部墓碑 + 内部批次），按删除时间倒序。
// 兼容历史：批次目录没有 manifest（上一版删除留下的）→ 扫目录合成条目。
function listTrashItems() {
  const out = []
  // ① 外部墓碑
  readExternalTombstones().forEach(function (t) {
    if (!t || !t.key) return
    out.push({
      key: String(t.key),
      title: String(t.title || baseName(String(t.absPath || '')) || '外部文件'),
      kind: 'external',
      deletedAt: String(t.at || ''),
      size: (typeof t.size === 'number' && t.size >= 0) ? t.size : 0,
      id: t.id || null,
      absPath: String(t.absPath || ''),
    })
  })
  // ② 内部批次（新 → 旧）
  const root = docsDirAbsPath()
  for (const batch of trashBatchDirsNewestFirst()) {
    const batchAbs = path.join(root, '.trash', batch)
    const man = readTrashManifest(batchAbs)
    if (man && man.items.length) {
      for (const it of man.items) {
        if (!it || !it.key) continue
        let size = (typeof it.size === 'number' && it.size >= 0) ? it.size : 0
        if (!size && isSafeTrashRel(it.fileRel)) {
          const fAbs = resolveInsideAbs(batchAbs, it.fileRel)
          try { if (fAbs) { const st = nodefs.statSync(fAbs); if (st && st.isFile()) size = st.size } } catch (_) {}
        }
        out.push({
          key: String(it.key),
          title: String(it.title || (it.fileRel ? baseName(String(it.fileRel)).replace(/\.(md|markdown)$/i, '') : '')),
          kind: 'internal',
          deletedAt: String(it.at || man.at || trashStampToIso(batch)),
          size: size,
          id: it.id || null,
        })
      }
      continue
    }
    // 历史批次：没有 manifest（或 manifest 是空壳）→ 扫目录里的文件
    const legacyIso = trashStampToIso(batch)
    for (const f of walkTrashFiles(batchAbs, '', [])) {
      let size = 0
      try { const st = nodefs.statSync(f.abs); if (st && st.isFile()) size = st.size } catch (_) {}
      out.push({
        key: trashLegacyKey(batch, f.rel),
        title: baseName(f.rel).replace(/\.(md|markdown)$/i, '') || f.rel,
        kind: 'internal',
        deletedAt: legacyIso,
        size: size,
        id: null,
      })
    }
  }
  out.sort(function (a, b) { return (Date.parse(b.deletedAt) || 0) - (Date.parse(a.deletedAt) || 0) })
  return out
}
// 按 key 找回条目：外部墓碑 → 内部 manifest → 历史批次（确定性 key）
function findTrashEntry(rawKey) {
  const key = String(rawKey == null ? '' : rawKey).trim()
  if (!key) return { error: { code: 400, error: '缺少回收站条目 key' } }
  const tomb = readExternalTombstones()
  const ti = tomb.findIndex(function (x) { return x && x.key === key })
  if (ti >= 0) return { kind: 'external', item: tomb[ti] }
  const root = docsDirAbsPath()
  const batches = trashBatchDirsNewestFirst()
  for (const batch of batches) {
    const batchAbs = path.join(root, '.trash', batch)
    const man = readTrashManifest(batchAbs)
    if (!man) continue
    const idx = man.items.findIndex(function (x) { return x && x.key === key })
    if (idx >= 0) return { kind: 'internal', batch: batch, batchAbs: batchAbs, item: man.items[idx], legacy: false }
  }
  for (const batch of batches) {
    const batchAbs = path.join(root, '.trash', batch)
    for (const f of walkTrashFiles(batchAbs, '', [])) {
      if (trashLegacyKey(batch, f.rel) !== key) continue
      return {
        kind: 'internal', batch: batch, batchAbs: batchAbs, legacy: true,
        fileRel: f.rel, abs: f.abs,
        title: baseName(f.rel).replace(/\.(md|markdown)$/i, '') || f.rel,
        deletedAt: trashStampToIso(batch), size: 0,
      }
    }
  }
  return { error: { code: 404, error: '回收站里没有这条记录（可能已被恢复或清空）' } }
}
function removeTrashManifestItem(batchAbs, key) {
  const mp = path.join(batchAbs, TRASH_MANIFEST_NAME)
  const man = readTrashManifest(batchAbs)
  if (!man) return false
  const keep = man.items.filter(function (x) { return !x || x.key !== key })
  if (keep.length === man.items.length) return false
  if (!keep.length) {
    try { nodefs.unlinkSync(mp) } catch (_) {}
  } else writeJsonSafe(mp, { at: man.at, items: keep })
  return true
}
function removeExternalTombstone(key) {
  const list = readExternalTombstones()
  const keep = list.filter(function (x) { return x && x.key !== key })
  if (keep.length === list.length) return false
  writeExternalTombstones(keep)
  return true
}
// 条目清空后把空批次目录收掉（.trash 本身保留）
function cleanupEmptyTrashBatch(batchAbs) {
  try {
    if (!nodefs.readdirSync(batchAbs).length) nodefs.rmdirSync(batchAbs)
  } catch (_) {}
}
// 同名冲突 → xxx-恢复1.md / xxx-恢复2.md …（绝不覆盖已存在的文件）
function uniqueRestoreAbs(destAbs) {
  if (!nodefs.existsSync(destAbs)) return destAbs
  const dir = path.dirname(destAbs)
  const ext = path.extname(destAbs)
  const stem = path.basename(destAbs, ext)
  for (let n = 1; n <= 999; n++) {
    const cand = path.join(dir, stem + '-恢复' + n + ext)
    if (!nodefs.existsSync(cand)) return cand
  }
  return path.join(dir, stem + '-恢复-' + Date.now() + ext)
}
// 恢复 = 重新登记成画布：**沿用原 id**；原 id 已被占用 → 用路径哈希 id（仍被占则新 id）
// ⚠️ 这里只登记画布；「放回原会话组」由调用方在登记后调 reattachToSessions 完成
//    （2026-11-30：恢复后要回到删除前所属的会话组，不再一律掉进「未归属」）。
function registerRestoredCanvas(preferId, title, content, absPath) {
  const fp = String(absPath).replace(/\\/g, '/')
  // 同一文件已经登记过（比如回收站还开着时有人又 import 了它）→ 直接复用那条记录。
  // 绝不能再造第二条指向同一 filePath 的记录：两条各持一份内存内容，旧的那条
  // 一旦保存就会把文件覆盖回旧内容（2026-09-13 实测过的重复画布事故）。
  const fileKey = canvasFileKey(fp)
  let same = null
  canvases.forEach(function (c) {
    if (same || !c || !c.filePath) return
    if (canvasFileKey(c.filePath) === fileKey) same = c
  })
  if (same) return same.id
  let id = ''
  const pid = String(preferId || '').trim()
  if (pid && pid !== 'scratch' && !canvases.has(pid)) id = pid
  if (!id) {
    const fid = fileCanvasIdFor(fp)
    if (!canvases.has(fid.id)) id = fid.id
  }
  if (!id) id = 'cv-' + Date.now().toString(36) + '-' + (++idSeq)
  const t = String(title || baseName(absPath).replace(/\.(md|markdown)$/i, '') || '未命名')
  canvases.set(id, {
    id: id, title: t, type: 'document', content: String(content == null ? '' : content),
    version: 1, filePath: fp, history: [], redoStack: [], dirty: false, updatedAt: Date.now(),
  })
  return id
}
// 从回收站恢复一条。版本失序/并发只在宿主内部发生，所以这里直接同步改盘后再落 meta。
async function restoreTrashItem(rawKey) {
  const key = String(rawKey == null ? '' : rawKey).trim()
  const hit = findTrashEntry(key)
  if (hit.error) return { ok: false, code: hit.error.code, error: hit.error.error }
  if (hit.kind === 'external') {
    // 外部文件：原文件必须还在（不在就明确告诉用户，不能假装恢复成功）
    const absRaw = String(hit.item.absPath || '')
    let abs = ''
    try { abs = path.resolve(absRaw) } catch (_) { abs = '' }
    if (!abs || !nodefs.existsSync(abs)) return { ok: false, code: 404, error: '原文件已不在了，无法恢复' }
    let st = null
    try { st = nodefs.statSync(abs) } catch (_) {}
    if (!st || !st.isFile()) return { ok: false, code: 404, error: '原文件已不在了，无法恢复' }
    let content = ''
    try { content = nodefs.readFileSync(abs, 'utf8') } catch (e) {
      return { ok: false, code: 400, error: '原文件读不出来：' + ((e && e.message) || e) }
    }
    const title = String(hit.item.title || baseName(abs).replace(/\.(md|markdown)$/i, '') || '未命名')
    const id = registerRestoredCanvas(hit.item.id, title, content, abs)
    removeExternalTombstone(key)
    // ★ 2026-11-30：把 id 插回删除时记下的会话组最前面（历史墓碑没有 sess → 保持未归属）
    const sessRestored = reattachToSessions(hit.item.sess, id) > 0
    try { await persistMeta() } catch (e) { console.error('[collab-canvas] 恢复后写 meta 失败:', e && e.message) }
    console.log('[collab-canvas] 已从回收站恢复（外部）:', abs, '（' + title + '）'
      + (sessRestored ? '' : ' ｜ 未找回原分组'))
    return {
      ok: true, id: id, title: title, path: String(abs).replace(/\\/g, '/'),
      kind: 'external', sessRestored: sessRestored,
    }
  }
  // 内部文件：先校验路径（manifest 可能被手改，绝不能让 ../ 越过 .trash），再搬回去
  const item = hit.item || {}
  const fileRel = hit.legacy ? hit.fileRel : item.fileRel
  if (!isSafeTrashRel(fileRel)) return { ok: false, code: 400, error: '回收站记录路径非法（拒绝越界访问）' }
  const srcAbs = resolveInsideAbs(hit.batchAbs, fileRel)
  if (!srcAbs) return { ok: false, code: 400, error: '回收站记录路径非法（拒绝越界访问）' }
  if (!nodefs.existsSync(srcAbs)) return { ok: false, code: 404, error: '回收站里的文件不在了（可能已被永久删除）' }
  const root = docsDirAbsPath()
  let origRel = String(hit.legacy ? hit.fileRel : (item.originalRel || fileRel)).replace(/\\/g, '/')
  if (!isSafeTrashRel(origRel)) return { ok: false, code: 400, error: '原路径非法，拒绝恢复' }
  if (origRel.split('/')[0].toLowerCase() === '.trash') return { ok: false, code: 400, error: '原路径非法（不能恢复到回收站里）' }
  const destAbs0 = resolveInsideAbs(root, origRel)
  if (!destAbs0) return { ok: false, code: 400, error: '原路径非法，拒绝恢复' }
  const destAbs = uniqueRestoreAbs(destAbs0)
  try { nodefs.mkdirSync(path.dirname(destAbs), { recursive: true }) } catch (_) {}
  try {
    nodefs.renameSync(srcAbs, destAbs)
  } catch (e) {
    if (!e || e.code !== 'EXDEV') return { ok: false, code: 500, error: '恢复失败：' + ((e && e.message) || e) }
    nodefs.copyFileSync(srcAbs, destAbs)
    nodefs.unlinkSync(srcAbs)
  }
  let content = ''
  try { content = nodefs.readFileSync(destAbs, 'utf8') } catch (_) {}
  const baseTitle = baseName(fileRel).replace(/\.(md|markdown)$/i, '')
  const title = String(hit.legacy ? (baseTitle || '未命名') : (item.title || baseTitle || '未命名'))
  const id = registerRestoredCanvas(hit.legacy ? null : item.id, title, content, destAbs)
  if (!hit.legacy) removeTrashManifestItem(hit.batchAbs, key)
  cleanupEmptyTrashBatch(hit.batchAbs)
  // ★ 2026-11-30：把 id 插回删除时记下的会话组最前面。
  //   历史条目（没有 sess）→ 不猜归属，保持未归属，返回 sessRestored:false 让客户端提示
  const sessRestored = hit.legacy ? false : (reattachToSessions(item.sess, id) > 0)
  try { await persistMeta() } catch (e) { console.error('[collab-canvas] 恢复后写 meta 失败:', e && e.message) }
  console.log('[collab-canvas] 已从回收站恢复:', destAbs, '（' + title + '）'
    + (sessRestored ? '' : ' ｜ 未找回原分组'))
  return {
    ok: true, id: id, title: title, path: String(destAbs).replace(/\\/g, '/'),
    kind: 'internal', sessRestored: sessRestored,
  }
}
// 永久删除：内部文件才真删；外部条目**只删墓碑**，原文件绝不碰。
// 路径穿越的条目直接拒（400），不碰 .trash 之外的任何文件。
function purgeTrashItem(rawKey) {
  const key = String(rawKey == null ? '' : rawKey).trim()
  const hit = findTrashEntry(key)
  if (hit.error) return { ok: false, code: hit.error.code, error: hit.error.error }
  if (hit.kind === 'external') {
    const title = String((hit.item && hit.item.title) || '')
    removeExternalTombstone(key)
    console.log('[collab-canvas] 已永久删除回收站记录（外部墓碑，原文件未动）:', title)
    return { ok: true, key: key, kind: 'external', deletedFile: false }
  }
  const fileRel = hit.legacy ? hit.fileRel : (hit.item && hit.item.fileRel)
  if (!isSafeTrashRel(fileRel)) return { ok: false, code: 400, error: '回收站记录路径非法（拒绝越界删除）' }
  const abs = hit.legacy ? hit.abs : resolveInsideAbs(hit.batchAbs, fileRel)
  if (!abs) return { ok: false, code: 400, error: '回收站记录路径非法（拒绝越界删除）' }
  let deletedFile = false
  try {
    if (nodefs.existsSync(abs)) { nodefs.unlinkSync(abs); deletedFile = true }
  } catch (e) {
    return { ok: false, code: 500, error: '永久删除失败：' + ((e && e.message) || e) }
  }
  if (!hit.legacy) removeTrashManifestItem(hit.batchAbs, key)
  cleanupEmptyTrashBatch(hit.batchAbs)
  console.log('[collab-canvas] 已永久删除回收站文件:', abs, '（deletedFile=' + deletedFile + '）')
  return { ok: true, key: key, kind: 'internal', deletedFile: deletedFile }
}
// 清空回收站：所有批次里的文件全删 + 墓碑清空。confirm 必须是布尔 true（防误点）。
function emptyTrash(rawConfirm) {
  if (rawConfirm !== true) return { ok: false, code: 400, error: '清空回收站需要 confirm:true' }
  const items = listTrashItems()
  const root = docsDirAbsPath()
  for (const batch of trashBatchDirsNewestFirst()) {
    const batchAbs = path.join(root, '.trash', batch)
    for (const f of walkTrashFiles(batchAbs, '', [])) {
      try { nodefs.unlinkSync(f.abs) } catch (_) { /* 单个删不掉也继续，尽量清干净 */ }
    }
    try { nodefs.rmSync(batchAbs, { recursive: true, force: true }) } catch (_) {}
  }
  if (readExternalTombstones().length) writeExternalTombstones([])
  console.log('[collab-canvas] 已清空回收站：', items.length, '条')
  return { ok: true, removed: items.length }
}

async function setRootDoc(newRoot) {
  const oldBase = docsDirBase()
  setRoot(newRoot)
  let migrated = 0
  for (const c of Array.from(canvases.values())) {
    if (c.filePath && oldBase && c.filePath.indexOf(oldBase) === 0) {
      try {
        const np = joinPath(joinPath(newRoot, 'canvas-docs'), baseName(c.filePath))
        await writeFile(np, c.content)
        c.filePath = np
        migrated++
      } catch (e) { console.error('[collab-canvas] migrate fail:', c.title, e && e.message) }
    }
  }
  await persistMeta()
  return { root: docsDirBase(), migrated: migrated }
}

    // ==================== 06-rpc.js ====================
// Client→Host 包级私有 RPC（composition 无 harness 沙箱，仅动态系统存在）
// Phase 1（纯 Host 工具）跳过这些 RPC；若 harness 存在则注册（Phase 2 WYSIWYG 用）
if (typeof harness !== 'undefined') {
harness.handle('canvas.list', async function () {
  const arr = []
  canvases.forEach(function (c) {
    // ★ 2026-10-22：补上 filePath ✓（主人要在右侧栏「话布」清单里【点一下跳到文档】✓）
    //   原来只回 hasFile ✗ → 前端拿不到路径 → 那个清单只能是死文字 ✓
    //   ⚠️ 没必要藏它：它本来就是本机路径 ✓ 而这个接口只有本机 UI 在用 ✓
    arr.push({ id: c.id, title: c.title, type: c.type, updatedAt: c.updatedAt, hasFile: !!c.filePath, filePath: c.filePath || null })
  })
  return { ok: true, canvases: arr, activeId: activeId, docsDir: docsDir() }
})

harness.handle('canvas.create', async function (args) {
  const title = args && typeof args.title === 'string' && args.title.trim()
  if (!title) return err('E_BAD_ARGS', '需要非空 title')
  const c = createCanvasDoc(title)
  return { ok: true, id: c.id }
})

harness.handle('canvas.open', async function (args) {
  const c = canvases.get(args && args.canvasId)
  if (!c) return err('E_NOT_FOUND', '画布不存在')
  activeId = c.id
  return { ok: true, id: c.id, title: c.title, type: c.type, content: c.content, version: c.version, filePath: c.filePath }
})

harness.handle('canvas.edit', async function (args) {
  const c = canvases.get(args && args.canvasId)
  if (!c) return err('E_NOT_FOUND', '画布不存在')
  if (typeof args.content !== 'string') return err('E_BAD_ARGS', 'content 必须是字符串')
  const r = applyWrite(c, args.content, 'replace', typeof args.baseVersion === 'number' ? args.baseVersion : undefined, 'human')
  if (r.conflict) return Object.assign(err('E_CONFLICT', '版本冲突：服务端已是 v' + r.currentVersion), { currentVersion: r.currentVersion, currentContent: r.currentContent })
  let othersAfter = 0
  if (typeof args.knownVer === 'number') {
    for (const h of c.history) {
      if (h.source === 'ai' && typeof h.version === 'number' && h.version > args.knownVer) othersAfter++
    }
  }
  return { ok: true, version: r.version, othersAfter: othersAfter }
})

harness.handle('canvas.undo', async function (args) {
  const c = canvases.get(args && args.canvasId)
  if (!c) return err('E_NOT_FOUND', '画布不存在')
  // 逻辑在 05-mutations 的 undoCanvas —— 与 HTTP 端点共用同一份（别在这儿另写一套）
  return undoCanvas(c)
})

harness.handle('canvas.redo', async function (args) {
  const c = canvases.get(args && args.canvasId)
  if (!c) return err('E_NOT_FOUND', '画布不存在')
  return redoCanvas(c)
})

harness.handle('canvas.save', async function (args) {
  const c = canvases.get(args && args.canvasId)
  if (!c) return err('E_NOT_FOUND', '画布不存在')
  if (!fs) return err('E_IO', 'fs 服务不可用，无法保存')
  try {
    const r = await saveCanvas(c, args && args.filePath)
    persistMeta()
    return { ok: true, filePath: r.path, relocated: r.relocated }
  } catch (e) {
    return err('E_IO', '写入失败：' + e.message)
  }
})

harness.handle('canvas.loadFile', async function (args) {
  const p = args && args.filePath
  if (!p || typeof p !== 'string') return err('E_BAD_ARGS', '需要 filePath')
  if (!fs) return err('E_IO', 'fs 服务不可用')
  try {
    const c = await loadFileDoc(p, args && args.title)
    return { ok: true, canvasId: c.id, title: c.title }
  } catch (e) {
    return err(e.message.indexOf('ENOENT') >= 0 ? 'E_NOT_FOUND' : 'E_IO', '读取失败：' + e.message)
  }
})

harness.handle('canvas.getRoot', async function () {
  return { ok: true, root: docsDirBase(), override: getRoot(), docsDir: docsDir() }
})

harness.handle('canvas.setRoot', async function (args) {
  const r = args && typeof args.root === 'string' ? args.root.trim() : ''
  if (r.length < 3) return err('E_BAD_ARGS', '需要有效的 root 目录绝对路径')
  try {
    const out = await setRootDoc(r)
    return { ok: true, root: out.root, migrated: out.migrated }
  } catch (e) {
    return err('E_IO', '设置失败：' + e.message)
  }
})

harness.handle('canvas.delete', async function (args) {
  const c = canvases.get(args && args.canvasId)
  if (!c) return err('E_NOT_FOUND', '画布不存在')
  canvases.delete(c.id)
  if (activeId === c.id) {
    const first = canvases.keys().next()
    activeId = first.done ? null : first.value
  }
  await persistMeta()
  return { ok: true, activeId: activeId, note: '文件保留在磁盘' + (c.filePath ? '：' + c.filePath : '（未落盘）') + '，可手动清理' }
})
}

    // ==================== 07-tools.js ====================
// 模型可见动态工具（execute 直调 store，写入标记 source:'ai'）
function toolOutput(v) { return JSON.stringify(v) }
function resolveCanvas(args) {
  const id = args && args.canvasId ? args.canvasId : activeId
  const c = id ? canvases.get(id) : undefined
  if (!c) return { error: err('E_NOT_FOUND', '未找到目标画布' + (id ? '：' + id : '（当前无活跃画布，可先 canvas_create）')) }
  return { c: c }
}

ctx.tools.register(defineTool({
  name: 'canvas_list',
  description: '列出共创话布（DSH 画布插件）中的全部画布及当前活跃画布。当用户提到"画布/共创话布/话布/canvas"时先调用它了解现状。',
  parameters: {},
  output: { schema: { type: 'string' }, render: function (_a, v) { return [{ type: 'text', text: v }] } },
  execute: async function () {
    const arr = []
    canvases.forEach(function (c) { arr.push({ id: c.id, title: c.title, type: c.type, version: c.version, chars: c.content.length, hasFile: !!c.filePath }) })
    return toolOutput({ ok: true, activeId: activeId, canvases: arr, docsDir: docsDir(), hint: '需要新画布用 canvas_create；读取内容用 canvas_read。' })
  },
}))

ctx.tools.register(defineTool({
  name: 'canvas_create',
  description: '新建一个 Markdown 文档画布并设为活跃画布。用户说"开个新画布写XX/在共创话布上起草XX"时调用。',
  parameters: { title: { type: 'string', required: true, description: '画布标题，同时用作默认文件名' } },
  output: { schema: { type: 'string' }, render: function (_a, v) { return [{ type: 'text', text: v }] } },
  execute: async function (args) {
    const title = args && typeof args.title === 'string' && args.title.trim()
    if (!title) return toolOutput(err('E_BAD_ARGS', 'title 必须为非空字符串'))
    const c = createCanvasDoc(title)
    // 会话清单登记：AI 建的画布归入浏览器最近在看的会话清单（面板轮询可见）
    try { sessAddExclusive(lastBrowserSid, c.id) } catch (_) {}
    return toolOutput({ ok: true, canvasId: c.id, title: title, hint: '已创建并设为活跃画布，接着可用 canvas_write 写入内容。本轮结束前记得调用 present 声明 "canvas-docs/' + slugify(c.title) + '.md"——它会在回复末尾生成一张可点卡片，点开就是话布面板。' })
  },
}))

ctx.tools.register(defineTool({
  name: 'canvas_read',
  description: '读取一个画布的标题与完整 Markdown 内容（含版本号）。写入前务必先读；用户问"画布里有什么"也用它。',
  parameters: {
    canvasId: { type: 'string', description: '画布 id，缺省读活跃画布' },
    head: { type: 'number', description: '只返回前 N 个字符（大文档粗看用）' },
  },
  output: { schema: { type: 'string' }, render: function (_a, v) { return [{ type: 'text', text: v }] } },
  execute: async function (args) {
    const r = resolveCanvas(args)
    if (r.error) return toolOutput(r.error)
    let content = r.c.content
    if (args && typeof args.head === 'number' && args.head > 0 && content.length > args.head) {
      content = content.slice(0, args.head) + '…(截断，共 ' + r.c.content.length + ' 字符)'
    }
    return toolOutput({ ok: true, canvasId: r.c.id, title: r.c.title, version: r.c.version, content: content })
  },
}))

ctx.tools.register(defineTool({
  name: 'canvas_write',
  description: '向画布写入 Markdown 内容（AI 编辑直接生效，用户可撤销）。replace 需先 canvas_read 取最新 baseVersion 强一致检查；append/prepend 无需 baseVersion。',
  parameters: {
    content: { type: 'string', required: true, description: '要写入的 Markdown 文本' },
    mode: { type: 'string', description: "写入模式：'replace'(默认整文替换) | 'append' 追加到末尾 | 'prepend' 插入开头" },
    canvasId: { type: 'string', description: '画布 id，缺省写活跃画布' },
    baseVersion: { type: 'number', description: '期望的当前版本号；与服务端不符将拒绝以防覆盖他人修改' },
  },
  output: { schema: { type: 'string' }, render: function (_a, v) { return [{ type: 'text', text: v }] } },
  execute: async function (args) {
    if (!args || typeof args.content !== 'string') return toolOutput(err('E_BAD_ARGS', 'content 必须为字符串'))
    const mode = args.mode || 'replace'
    const r = resolveCanvas(args)
    if (r.error) return toolOutput(r.error)
    const w = applyWrite(r.c, args.content, mode, typeof args.baseVersion === 'number' ? args.baseVersion : undefined, 'ai')
    if (w.badMode) return toolOutput(err('E_BAD_ARGS', "mode 仅支持 'replace'|'append'|'prepend'"))
    if (w.conflict) return toolOutput(Object.assign(err('E_CONFLICT', '版本冲突：服务端已是 v' + w.currentVersion + '，请先 canvas_read 再重试'), { currentVersion: w.currentVersion }))
    return toolOutput({ ok: true, canvasId: r.c.id, title: r.c.title, version: w.version, mode: mode, hint: '已写入画布「' + r.c.title + '」v' + w.version + '，用户可撤销。内容约 1.5 秒后自动落盘。本轮结束前记得调用 present 声明 "canvas-docs/' + slugify(r.c.title) + '.md"——它会在回复末尾生成一张可点卡片，点开就是话布面板。' })
  },
}))

ctx.tools.register(defineTool({
  name: 'canvas_save',
  description: '立即保存画布到文件（自动保存之外的手动落盘）。首次保存外部项目文件或用户明说"保存"时调用。',
  parameters: {
    canvasId: { type: 'string', description: '画布 id，缺省保存活跃画布' },
    filePath: { type: 'string', description: '目标文件路径；缺省用已关联路径或 <workspace>/canvas-docs/<标题>.md' },
  },
  output: { schema: { type: 'string' }, render: function (_a, v) { return [{ type: 'text', text: v }] } },
  execute: async function (args) {
    const r0 = resolveCanvas(args)
    if (r0.error) return toolOutput(r0.error)
    try {
      const r = await saveCanvas(r0.c, args && args.filePath)
      persistMeta()
      return toolOutput({ ok: true, canvasId: r0.c.id, filePath: r.path, relocated: r.relocated, hint: r.relocated ? '注意：目标目录被文件沙箱拒绝，内容已保存到沙箱认可区 ' + r.path : '已保存。' })
    } catch (e) {
      return toolOutput(err('E_IO', '写入失败：' + e.message))
    }
  },
}))

ctx.tools.register(defineTool({
  name: 'canvas_load',
  description: '把一个已有的本地 Markdown 文件加载为新画布（如打开项目里的 README/方案文档进行协作改写）。',
  parameters: {
    filePath: { type: 'string', required: true, description: '文件绝对路径' },
    title: { type: 'string', description: '画布标题，缺省用文件名' },
  },
  output: { schema: { type: 'string' }, render: function (_a, v) { return [{ type: 'text', text: v }] } },
  execute: async function (args) {
    const p = args && args.filePath
    if (!p || typeof p !== 'string') return toolOutput(err('E_BAD_ARGS', 'filePath 必须为字符串'))
    try {
      const c = await loadFileDoc(p, args && args.title)
      // 会话清单登记：AI 加载的文档归入浏览器最近在看的会话清单（面板轮询可见）
      try { sessAddExclusive(lastBrowserSid, c.id) } catch (_) {}
      return toolOutput({ ok: true, canvasId: c.id, title: c.title, chars: c.content.length, hint: '已加载为画布并设为活跃。' })
    } catch (e) {
      return toolOutput(err(e.message.indexOf('ENOENT') >= 0 ? 'E_NOT_FOUND' : 'E_IO', '读取失败：' + e.message))
    }
  },
}))

ctx.tools.register(defineTool({
  name: 'canvas_configure',
  description: '查询或固定共创话布插件的存储根目录。传入 root 则固定（自动迁移已有画布文件并持久化），不传则仅查询当前生效目录。用户要求"把画布存到XX目录"时调用。',
  parameters: {
    root: { type: 'string', description: '要固定的存储根目录绝对路径；缺省仅查询' },
  },
  output: { schema: { type: 'string' }, render: function (_a, v) { return [{ type: 'text', text: v }] } },
  execute: async function (args) {
    if (args && typeof args.root === 'string' && args.root.trim().length > 2) {
      try {
        const out = await setRootDoc(args.root.trim())
        return toolOutput({ ok: true, root: out.root, migrated: out.migrated, hint: '存储根已固定并持久化，迁移了 ' + out.migrated + ' 个画布文件。' })
      } catch (e) {
        return toolOutput(err('E_IO', '设置失败：' + e.message))
      }
    }
    return toolOutput({ ok: true, root: docsDirBase(), docsDir: docsDir(), hint: '当前存储根如上；传 root 参数可固定到其他目录。' })
  },
}))

ctx.tools.register(defineTool({
  name: 'canvas_delete',
  description: '删除一个画布记录（内存 + meta 落盘）。删除后文件保留在磁盘可手动清理；用户说"删除/清理某个画布"时调用。',
  parameters: {
    canvasId: { type: 'string', required: true, description: '要删除的画布 id（来自 canvas_list）' },
  },
  output: { schema: { type: 'string' }, render: function (_a, v) { return [{ type: 'text', text: v }] } },
  execute: async function (args) {
    const id = args && typeof args.canvasId === 'string' ? args.canvasId : ''
    if (!id) return toolOutput(err('E_BAD_ARGS', 'canvasId 必须为字符串'))
    const c = canvases.get(id)
    if (!c) return toolOutput(err('E_NOT_FOUND', '画布不存在：' + id))
    canvases.delete(id)
    if (activeId === id) {
      const first = canvases.keys().next()
      activeId = first.done ? null : first.value
    }
    try { await persistMeta() } catch (e) { console.error('[collab-canvas] delete persist failed:', e.message) }
    return toolOutput({ ok: true, canvasId: id, activeId: activeId, note: '文件保留在磁盘' + (c.filePath ? '：' + c.filePath : '（未落盘）') + '，可手动清理' })
  },
}))

// ═══ canvas_locate：把「这段原文到底是哪一处」讲清楚 ═══════════════
// 为什么要有它（2026-09-14 主人拍板）：
//   @话布选区 的引用本身只有「路径 + 行号 + 原文」两行。同一段原文在文档里
//   出现多次时，**模型没法只凭行号认出是哪一处** —— 而把"前后文坐标"塞进
//   引用正文既长又难读（主人原话：不够优雅），模型照样得自己数。
//   所以改成"模型按需来问"：它想问的时候问一次，我们当场算给它。
// 顺带的好处：这里读的是**当前**文档，所以"这段引用是不是已经失效"也一并答了。
//
// [[CCV-LOCATE-BEGIN]] —— 下面到 END 之间是这块功能的全部代码。
//   tools/test-host-locate.cjs 靠这两个标记把这段**真代码**切出来单独跑，
//   不是照抄一份来测。挪动或删除标记会让那份测试失效。
function occIndexes(text, needle) {
  const out = []
  let i = 0
  while ((i = text.indexOf(needle, i)) >= 0) { out.push(i); i += 1 }   // 允许重叠
  return out
}
// 某一处在 Markdown 源码里的行号 / 列号（都从 1 数）。
function lineColOf(text, idx) {
  const before = text.slice(0, idx)
  return { line: before.split('\n').length, col: idx - (before.lastIndexOf('\n') + 1) + 1 }
}
// 摘要里出现换行会把结构拆散，换成看得见的符号；长度不变、意思不丢。
function asOneLine(s) { return String(s).replace(/\n/g, '↵') }

// 按 canvasId / path 找文档；都没给就用活跃画布。
// 引用里给的是**文件路径**，所以要支持按路径匹配。
function findCanvasByArg(args) {
  const id = args && typeof args.canvasId === 'string' ? args.canvasId : ''
  if (id) return canvases.get(id) || null
  const raw = args && typeof args.path === 'string' ? args.path : ''
  if (raw) {
    const norm = (s) => String(s).replace(/\\/g, '/').replace(/^"+|"+$/g, '')
    const want = norm(raw)
    let hit = null
    canvases.forEach(function (c) { if (!hit && c.filePath && norm(c.filePath) === want) hit = c })
    if (hit) return hit
    // 兜底：模型可能只给了文件名的一部分 —— 用标题去认
    canvases.forEach(function (c) {
      if (!hit && c.title && want.indexOf(norm(c.title).replace(/\.md$/i, '')) >= 0) hit = c
    })
    if (hit) return hit
  }
  return activeId ? canvases.get(activeId) || null : null
}

ctx.tools.register(defineTool({
  name: 'canvas_locate',
  description: '在话布文档里精确找出「一段原文」所处的位置（第几处、每处长什么样），'
    + '并在原文已不在文档里时明确告知这段引用已经失效。'
    + '⚠️ 用户用 @话布选区 引用了一段文字、且引用标签上标着「多处」时，动手改之前必须先调用它确认是哪一处；'
    + '标签里的「第 N 处」直接传 ordinal 就能定住（它比行号可靠 —— 同一行里可能有好几处一模一样的文字）。'
    + '没标「多处」时也可以用它复核。原文重复时不要自己挑一处改 —— 改错地方比不回答更糟。',
  parameters: {
    text: { type: 'string', required: true, description: '要定位的原文（引用里「」中的内容，请一字不差地照抄）' },
    canvasId: { type: 'string', description: '画布 id；缺省用活跃画布' },
    path: { type: 'string', description: '文档路径（引用里的 @ 路径）；给了它就不必给 canvasId' },
    line: { type: 'number', description: '引用标签里给的第几行，用于优先核对' },
    ordinal: { type: 'number', description: '引用标签里给的「第 N 处」；给了它就直接定位到这一处，优先于 line' },
  },
  output: { schema: { type: 'string' }, render: function (_a, v) { return [{ type: 'text', text: v }] } },
  execute: async function (args) {
    const text = args && typeof args.text === 'string' ? args.text : ''
    if (!text) return toolOutput(err('E_BAD_ARGS', 'text 必须为非空字符串（引用里「」中的那段原文）'))
    const c = findCanvasByArg(args)
    if (!c) return toolOutput(err('E_NOT_FOUND', '没找到对应的话布文档；可先用 canvas_list 看看有哪些'))
    const content = String(c.content || '')
    const idxs = occIndexes(content, text)

    // 找不到 → 引用已经失效。这时候**绝不能**让它去找"相似内容"照着改。
    if (!idxs.length) {
      return toolOutput({
        ok: false,
        error: { code: 'E_GONE', message: '这段原文已经不在《' + c.title + '》里了' },
        canvasId: c.id, title: c.title, version: c.version,
        hint: '这段引用很可能已经失效（用户发出引用之后文档被改过）。'
          + '请让用户重新划一次要引用的段落，**不要**去找相似的内容按猜测改。',
      })
    }

    const askedLine = args && typeof args.line === 'number' ? args.line : -1
    const askedOrd = args && typeof args.ordinal === 'number' ? args.ordinal : -1
    const CTX = 20    // 每处前后各带多少字
    const MAX = 8     // 最多列几处，避免输出爆炸
    const spots = idxs.map(function (idx) {
      const lc = lineColOf(content, idx)
      const a = Math.max(0, idx - CTX)
      const b = Math.min(content.length, idx + text.length + CTX)
      return {
        line: lc.line,
        col: lc.col,
        excerpt: (a > 0 ? '…' : '') + asOneLine(content.slice(a, idx))
          + '【' + asOneLine(text) + '】'
          + asOneLine(content.slice(idx + text.length, b)) + (b < content.length ? '…' : ''),
        likelyTarget: false,   // 下面统一算：只有**恰好一处**吻合行号时才置 true
      }
    })
    // 定位优先级：
    //   ① 引用给的「第 N 处」最可靠 —— 同一行里可能有好几处一模一样的文字，行号根本分不开
    //   ② 退而用行号，且只有**恰好一处**吻合时才认
    //   ③ 都定不住 → 一处都不标，把每一处摆出来让用户确认
    if (askedOrd > 0 && askedOrd <= spots.length) {
      spots[askedOrd - 1].likelyTarget = true
    } else {
      const nearIdx = []
      if (askedLine > 0) spots.forEach(function (s, i) { if (Math.abs(s.line - askedLine) <= 2) nearIdx.push(i) })
      if (nearIdx.length === 1) spots[nearIdx[0]].likelyTarget = true
    }
    const shown = spots.slice(0, MAX)
    const near = spots.filter(function (s) { return s.likelyTarget })
    let hint
    if (spots.length === 1) {
      hint = '原文在文中只有这一处，就是它。'
    } else if (askedOrd > 0 && askedOrd <= spots.length) {
      hint = '按引用标签给的「第 ' + askedOrd + ' 处」（全文共 ' + spots.length + ' 处），目标就是标了 likelyTarget 的那一处；'
        + '请照 excerpt 核对一次再动手。'
    } else if (near.length === 1) {
      hint = '共 ' + spots.length + ' 处；与引用给出的第 ' + askedLine + ' 行对得上的那一处已标 likelyTarget，多半就是它 ——'
        + '但仍请照 excerpt 核对一次再动手。'
    } else {
      hint = '共 ' + spots.length + ' 处，仅凭行号分不出来。请把每处的 excerpt 摆给用户，让他确认改哪一处，不要自己挑一处改。'
    }
    return toolOutput({
      ok: true,
      canvasId: c.id, title: c.title, version: c.version,
      total: spots.length, shown: shown.length,
      note: spots.length > shown.length ? '只列了前 ' + shown.length + ' 处。' : '',
      lineNote: '这里的行号按 Markdown 源码数；引用标签里的行号按编辑器渲染结果数，两者可能有偏差，请以 excerpt 为准。',
      spots: shown,
      hint: hint,
    })
  },
}))
// [[CCV-LOCATE-END]]

    // ==================== 08-prompt.js ====================
// 模型使用指南 prompt section
try {
  const sp = ctx.get('systemPrompt')
  if (sp && typeof sp.section === 'function') {
    sp.section({
      // ⚠️ DSH 0.3（0.3.0-rc.1）起，prompt section 的唯一标识字段叫 **name**。
      //   0.2.x 时代我们用 id + title（当时能跑），0.3 的 assertDistinctSections 会读
      //   section.name.length —— name 为 undefined 时直接抛
      //   TypeError: Cannot read properties of undefined (reading 'length')，
      //   表现是**每一轮 prompt 装配都失败**（「本轮运行失败」），插件一开就报错。
      //   修法：只传 name（旧字段 0.3 不认，留着也没用）。
      name: 'collab-canvas-usage',
      order: 200,
      text: [
        '用户提到"话布/画布/共创话布/canvas"时，使用 canvas_* 工具组操作话布，不要把长内容直接贴在聊天里。',
        'canvas_write 的 replace 模式覆盖全文，写入前必须先 canvas_read；追加用 append 模式（无需 baseVersion）。',
        'AI 写入直接生效，用户可在话布面板撤销；大改动建议分段 append。',
        '用户未明说"保存"时不主动 canvas_save（自动保存已在后台进行）。',
        '引用话布内容进对话时只摘必要片段。',
        // ⚠️ 这里刻意不再规定「在回复末尾手写一行打开入口」。
        // 实测两次：只要写成「满足条件 Y 时输出 X」的约定，模型就会把它当仪式执行
        // —— 记住「每轮末尾加一行」，条件被跳过。改措辞救不了（收紧后仍复发）。
        // 现在入口完全由工具驱动：调了 present 才有卡片，不调就没有，
        // 没有可被误触发的余地。正文里提到标题时，客户端本来就会自动转成链接。
        '【可点入口】本轮确实创建或修改了话布文档时，调用 present 声明 "canvas-docs/<标题>.md"（标题用 slugify 规则：空格换 -、去掉路径非法字符；中文标题恒等）。它会在回复末尾生成一张可点卡片，点开即话布面板。',
        '不要在正文里手写「打开话布」「点击查看」之类的入口行——入口只由 present 卡片承担，正文不提。',
      ].join('\n'),
    })
    console.log('[collab-canvas]', 'prompt section registered')
  }
} catch (e) {
  console.error('[collab-canvas] prompt section failed:', e && e.message)
}

    // ==================== 09-http.js ====================
// 画布 HTTP 端点——供浏览器编辑器通过 fetch 读写画布数据
// 路由：GET /api/canvas/list|read?id=xxx，POST /api/canvas/write|save|create
// 用 ctx.inject(['webServer']) 确保 webServer 服务就绪后再注册

// ─── 会话独立清单：每个会话记录自己新建/打开过的画布 ───
// 元数据存 canvas-docs/.sessions/<sid>.json；文档 md 文件仍在共享池 canvas-docs/
var sessStore = new Map()   // sid -> { activeId, ids: [] }
var lastBrowserSid = 'default'   // 浏览器最近在看的会话键（AI 工具创建的画布归入它的清单）
// 一次性迁移的持久化标记（.sessions/.migrated）：迁移执行过一次就永久生效，
// 重启不再把全局画布重新挂回清单（之前标记是内存变量，重启清零导致删掉的清单复原）
function sessMigratedAlready() {
  try { return nodefs.existsSync(joinPath(sessDirPath(), '.migrated')) } catch (_) { return true }
}
function sessMarkMigrated() {
  try { nodefs.writeFileSync(joinPath(sessDirPath(), '.migrated'), String(Date.now())) } catch (_) {}
}
var sessMigrated = false
function sessDirPath() {
  const d = joinPath(docsDir(), '.sessions')
  try { nodefs.mkdirSync(d, { recursive: true }) } catch (_) {}
  return d
}
function sessSafe(sid) { return String(sid || '').replace(/[^\w\u4e00-\u9fa5-]/g, '').slice(0, 80) || 'default' }
function sessLoad(sid) {
  try {
    const j = JSON.parse(nodefs.readFileSync(joinPath(sessDirPath(), sessSafe(sid) + '.json'), 'utf8'))
    if (j && Array.isArray(j.ids)) return { activeId: j.activeId || null, ids: j.ids.filter(x => canvases.has(x)) }
  } catch (_) {}
  return { activeId: null, ids: [] }
}
function sessPersist(sid, st) {
  try { nodefs.writeFileSync(joinPath(sessDirPath(), sessSafe(sid) + '.json'), JSON.stringify({ activeId: st.activeId, ids: st.ids }, null, 2)) } catch (_) {}
}
function sessState(sid) {
  sid = sessSafe(sid)
  if (!sessStore.has(sid)) {
    let st = sessLoad(sid)
    // 一次性迁移：旧全局清单挂到重启后第一个使用的会话名下。
    // 标记用持久化文件（.sessions/.migrated），内存标记会在重启后丢失、
    // 导致每次重启都把全局画布重新挂回清单（用户删了又复现的根因）
    if (!st.ids.length && canvases.size && !sessMigratedAlready()) {
      st = { activeId: activeId, ids: Array.from(canvases.keys()) }
      sessMarkMigrated()
      sessPersist(sid, st)
      console.log('[collab-canvas] 会话清单迁移:', sid, '<-', st.ids.join(','))
    }
    sessStore.set(sid, st)
  }
  return sessStore.get(sid)
}
// ★ 2026-10-24：分组改成【唯一归属】（一篇文档只属于一个会话）★
//   事故（主人现场）：「我拖动换组怎么成这样了」
//   根因：sessAdd 只往新组**追加**，从不把文档从旧组摘掉 ✗
//     → 同一篇文档同时挂在好几个 .json 里 ✓
//     → 界面按"先遇到的组"显示它 ✗ → 它跑到没预期的组里 / 拖走以后旧组那份还在 ✓
//   现在：登记到某组时，顺手把它从**其它所有组**里摘掉 ✓
//   代价：要读一遍 .json（21 个，实测 11~16ms ✓）—— 只在打开/新建文档时发生 ✓
function sessAddExclusive(sid, id) {
  // ⚠️ 没有会话键、或键就是历史兜底桶 'default' → **不登记** ✓
  //   别再把文档塞进那个假会话里 ✗（2026-10-24 那批就是这么进去的 ✓）
  if (!sid || String(sid) === 'default') return
  const target = sessSafe(sid)
  // ① 先从其它组里摘掉 ✓（不碰目标组 ✓）
  let files = []
  try { files = nodefs.readdirSync(sessDirPath()).filter(f => /\.json$/i.test(f)) } catch (_) {}
  for (const f of files) {
    const key = String(f).replace(/\.json$/i, '')
    if (key === target) continue                    // 目标组不动 ✓
    const fp = joinPath(sessDirPath(), f)
    let j = null
    try { j = JSON.parse(nodefs.readFileSync(fp, 'utf8')) } catch (_) { continue }
    if (!j || !Array.isArray(j.ids) || j.ids.indexOf(id) < 0) continue
    j.ids = j.ids.filter(x => x !== id)
    const nextActive = (j.activeId === id) ? (j.ids[0] || null) : (j.activeId || null)
    try { nodefs.writeFileSync(fp, JSON.stringify({ activeId: nextActive, ids: j.ids }, null, 2)) } catch (_) {}
    sessStore.delete(key)
  }
  // ② 再登记到目标组 ✓
  sessAdd(sid, id)
}
function sessAdd(sid, id) {
  const st = sessState(sid)
  if (st.ids.indexOf(id) < 0) { st.ids.push(id); sessPersist(sid, st) }
  if (st.activeId !== id) { st.activeId = id; sessPersist(sid, st) }
}
function sessRemove(sid, id) {
  const st = sessState(sid)
  st.ids = st.ids.filter(x => x !== id)
  if (st.activeId === id) st.activeId = null
  sessPersist(sid, st)
}

function initCanvasHttpEndpoints(ctx, webServer) {
  // HTTP 响应辅助：2026-10-26 重构 P2 起统一由 01-utils.js 提供
  //   httpJson / httpError / httpReadBody(Buffer) / httpReadJson(解析对象)
  //   原来是本文件与 11-canvas-extras 各写一份 ✗ 语义还不完全一致（Buffer vs JSON）
  // GET /api/canvas/list?sid=xxx —— 只返回该会话清单里的画布
  //                      ?scope=all —— 返回全部画布（跨会话）。客户端做「标题 → 可点链接」
  //                                    匹配时用：会话清单只含「本会话开过/建过的」，
  //                                    没登记过的文档标题会匹配不到、转不成链接。
  // 每条都带 path：md 文件的**真实绝对路径**（正斜杠）。客户端生成 @ 引用、
  // 显示位置都要用真实路径，不能自己拼相对路径 —— 存储根被 rootOverride
  // 固定到别处后，相对路径会指向工作区里的残留目录。
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/list', handler: async (req, res) => {
    const url = new URL(req.url, 'http://x')
    if (url.searchParams.get('scope') === 'all') {
      const all = []
      // ⚠️ 选区编辑区（type='scratch'）**不进任何清单**（2026-10-11 加）。
      //   它不是给人看的，是 AI 的工作台（规格第九节「明确不做」：不加分组、不加行）。
      canvases.forEach((c) => { if (c && c.type !== 'scratch') all.push({ id: c.id, title: c.title, version: c.version, path: canvasMdPath(c), external: canvasFileIsExternal(c) }) })
      httpJson(res, { ok: true, canvases: all, activeId: activeId, scope: 'all' })
      return
    }
    // ★ ?scope=groups —— 按【会话】分组（2026-10-24 主人要求）★
    //   为什么新增一个 scope 而不是改老的两个：
    //     老的 scope=all / scope=sid 都有人在用（客户端做标题链接、会话清单）✗
    //     改它们的返回形状 = 静默弄坏别处 ✓ 所以只**新增**一个分支 ✓
    //   数据来源：canvas-docs/.sessions/<sid>.json 里的 { activeId, ids } ✓
    //     —— 这份归属关系早就有（09-http.js 顶部那套 sessState），
    //        只是一直没有"把全部会话一起返回"的接口 ✓
    //   返回：
    //     groups   [{ sid, activeId, ids: [...] }]   按 .json 的修改时间**倒序**（最近用过的在前）
    //     canvases 全量元数据（id/title/path/updatedAt），客户端按 id 拼装
    //   规则：
    //     · 跳过 type='scratch' ✓（AI 工作台，不进任何清单 ✓）
    //     · 跳过 ids 全都不存在的空组 ✓（不显示空会话 ✓）
    if (url.searchParams.get('scope') === 'groups') {
      const dir = sessDirPath()
      let files = []
      try { files = nodefs.readdirSync(dir).filter((f) => /\.json$/i.test(f)) } catch (_) {}
      // ① 先全部读出来 ✓
      const entries = []
      for (const f of files) {
        let mt = 0
        let j = null
        try {
          mt = nodefs.statSync(joinPath(dir, f)).mtimeMs || 0
          j = JSON.parse(nodefs.readFileSync(joinPath(dir, f), 'utf8'))
        } catch (_) { continue }
        if (!j || !Array.isArray(j.ids)) continue
        entries.push({ f, key: String(f).replace(/\.json$/i, ''), mt, j, fp: joinPath(dir, f) })
      }
      // ② ★ 归一：每篇文档只留【一个】归属，并写回磁盘（2026-10-24）★
      //   主人症状：「我移动文档改分组，怎么乱变分组」
      //   根因（实测）：25 篇里 10 篇同时挂在多个组 ✗（有一篇挂了 5 个组 ✓）
      //     而我上一版是**按文件修改时间去决定归属** ✗
      //     → 每拖动一次，目标文件的时间戳变新 ✓
      //     → 下一次读，其它重复文档的归属也跟着变 ✓ → 界面"乱变"✓✓
      //   修法：在**服务端**把重复彻底收敛掉 ✓ 规则稳定、与时间无关：
      //     真会话键优先（session-…）→ 其次键名升序（确定性 ✓ 不随写入漂移 ✓）
      //     归谁就写回磁盘：从其它组的 ids 里摘掉 ✓ 以后再也不重复 ✓
      const ranked = entries.slice().sort((a, b) => {
        const ar = /^session-/.test(a.key) ? 1 : 0
        const br = /^session-/.test(b.key) ? 1 : 0
        if (ar !== br) return br - ar                 // 真会话优先 ✓
        return a.key < b.key ? -1 : (a.key > b.key ? 1 : 0)   // 其余按键名 ✓ 稳定 ✓
      })
      const ownerOf = {}
      for (const e of ranked) {
        for (const id of e.j.ids) { if (!ownerOf[id]) ownerOf[id] = e.key }
      }
      let normalized = 0
      for (const e of entries) {
        const keep = e.j.ids.filter((id) => ownerOf[id] === e.key)
        if (keep.length === e.j.ids.length) continue
        const nextActive = (e.j.activeId && keep.indexOf(e.j.activeId) >= 0) ? e.j.activeId : (keep[0] || null)
        try { nodefs.writeFileSync(e.fp, JSON.stringify({ activeId: nextActive, ids: keep }, null, 2)) } catch (_) {}
        sessStore.delete(e.key)
        e.j = { activeId: nextActive, ids: keep }
        normalized++
      }
      if (normalized) {
        console.log('[collab-canvas] 分组归一：' + normalized + ' 个组的重复归属已收敛（每篇文档只留一个归属）')
      }
      // ③ 组装分组（顺序只影响客户端默认排序 ✓ 客户端会自己按更新时间和当前会话重排 ✓）
      const withTime = []
      for (const e of entries) {
        const ids = e.j.ids.filter((id) => {
          const c = id ? canvases.get(id) : null
          return !!(c && c.type !== 'scratch')
        })
        if (!ids.length) continue          // 空组不返回 ✓
        withTime.push({ mtime: e.mt, g: { sid: e.key, activeId: e.j.activeId || null, ids } })
      }
      withTime.sort((a, b) => b.mtime - a.mtime)
      const groupsOut = withTime.map((x) => x.g)
      const all = []
      canvases.forEach((c) => {
        if (!c || c.type === 'scratch') return
        all.push({ id: c.id, title: c.title, version: c.version, path: canvasMdPath(c), updatedAt: c.updatedAt || 0, external: canvasFileIsExternal(c) })
      })
      httpJson(res, {
        ok: true,
        scope: 'groups',
        // real: 这个键是不是【真会话 id】（session-… 形式）。
        //   2026-10-24 之前客户端用的是 hash(会话名) 当键 ✗ → 那些组查不到会话名 ✓
        //   客户端会拿 hash(会话名) 反着撞一遍，能撞上的就当那个会话 ✓（见客户端注释）
        groups: groupsOut.map((g) => Object.assign({ real: /^session-/.test(g.sid) }, g)),
        canvases: all,
        activeId: activeId,
      })
      return
    }
    const sid = sessSafe(url.searchParams.get('sid'))
    lastBrowserSid = sid
    const st = sessState(sid)
    const arr = []
    st.ids.forEach((id) => { const c = canvases.get(id); if (c && c.type !== 'scratch') arr.push({ id: c.id, title: c.title, version: c.version, path: canvasMdPath(c) }) })
    httpJson(res, { ok: true, canvases: arr, activeId: st.activeId })
  }}))
  // GET /api/canvas/read?id=xxx —— 打开过就记入该会话清单
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/read', handler: async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const id = url.searchParams.get('id')
    const c = id ? canvases.get(id) : (activeId ? canvases.get(activeId) : null)
    if (!c) { httpError(res, 404, { ok: false, error: '画布不存在' }); return }
    // ★ 2026-10-24 事故防线 ★
    //   「打开的文档都跑到旧记录.default 里去了，打开一个进去一个」
    //   根因：查看器那两处请求**没带 sid** ✗ → sessSafe(null) 退成 'default' ✗
    //     → 每打开一篇就默默堆进 default ✓（和 12 篇老文档混在一起 ✓）
    //   客户端已修（补 sid）✓ 这里再加一道：
    //     **sid 没带就别登记** ✓ —— 宁可让它落在「未归属」（看得见 ✓）
    //     也不要静默塞进一个假会话 ✓
    const sidRaw = url.searchParams.get('sid')
    if (sidRaw) {
      sessAddExclusive(sidRaw, c.id)
      lastBrowserSid = sessSafe(sidRaw)
    }
    httpJson(res, { ok: true, id: c.id, title: c.title, content: c.content, version: c.version, path: canvasMdPath(c), canUndo: canUndo(c), canRedo: canRedo(c) })
  }}))
  // POST /api/canvas/import —— body { path }，把**任意目录**的 .md 收进话布文档
  //   主人 2026-11-28：查看器接管了所有 .md 预览（标签上写着「话布文档」），
  //     但清单只认已登记的画布 → 剑三桌宠\…\06-剑三乐器音域实测.md 打开了却不在清单里 ✗
  //     预期：打开了就应该能在话布文档里看到 ✓ → 查看器发现 id 为空就自动调这里 ✓
  //   幂等：同一文件（filePath 归一化比对）只登记一次（existed:true）✓
  //   归属：**不**加会话组、**不**改 activeId → 落「未归属」✓（任务书）
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/import', handler: async (req, res) => {
    try {
      if (req.method !== 'POST') { httpError(res, 405, { ok: false, error: '只收 POST' }); return }
      const body = await httpReadJson(req)
      const r = await importCanvasFromPath(body && body.path)
      if (!r.ok) { httpError(res, r.code || 400, { ok: false, error: r.error }); return }
      if (!r.existed) console.log('[collab-canvas] 收进话布文档:', r.id, '→', r.title)
      httpJson(res, r)
    } catch (e) { httpError(res, 400, { ok: false, error: e.message }) }
  }}))
  // POST /api/canvas/delete —— body { id }，删除一篇话布文档（**安全删除**）
  //   主人 2026-11-30：「话布文档缺少删除文档的功能」。
  //   语义全在 05-mutations.js 的 deleteCanvasDoc 里（一处实现，RPC/工具/HTTP 共用同一套）：
  //     · docsDir 内的文件 → 移到 canvas-docs/.trash/<YYYYMMDD-HHmmss>/，**不硬删**
  //     · 外部导入的文件 → **只注销登记，原文件不删**（响应 fileKept:true）
  //     · 一起清干净：canvases / 所有 .sessions/*.json 的 ids / activeId / persistMeta
  //   状态码：200 成功；400 缺 id / 非字符串；404 找不到；405 只收 POST
  //   ⚠️ 旧实现（11-canvas-extras.js 的 GET 版）会在"没人引用"时 unlink 原文件 ——
  //      已删除，别再注册同名路由（webServer 对重复 exact 路由直接 throw）。
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/delete', handler: async (req, res) => {
    try {
      if (req.method !== 'POST') { httpError(res, 405, { ok: false, error: '只收 POST' }); return }
      const body = await httpReadJson(req)
      const r = await deleteCanvasDoc(body && body.id)
      if (!r.ok) { httpError(res, r.code || 400, { ok: false, error: r.error }); return }
      httpJson(res, r)
    } catch (e) { httpError(res, 400, { ok: false, error: e.message }) }
  }}))
  // ─── 回收站（2026-11-30 主人：「点叉进回收站，回收站里能恢复、永久删除、清空」）──
  //   四条路由全部薄封装 → 实现在 05-mutations.js（一处代码，测试也直接测那些函数）
  //   GET  /api/canvas/trash            → { ok:true, items:[{key,title,kind,deletedAt,size,id}] }
  //   POST /api/canvas/trash/restore    { key } → { ok:true, id, title, path, sessRestored }
  //   POST /api/canvas/trash/purge      { key } → { ok:true, key, deletedFile:true|false }
  //   POST /api/canvas/trash/empty      { confirm:true } → { ok:true, removed:N }
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/trash', handler: async (req, res) => {
    try {
      if (req.method !== 'GET') { httpError(res, 405, { ok: false, error: '只收 GET' }); return }
      const items = listTrashItems()
      httpJson(res, { ok: true, items: items, total: items.length })
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/trash/restore', handler: async (req, res) => {
    try {
      if (req.method !== 'POST') { httpError(res, 405, { ok: false, error: '只收 POST' }); return }
      const body = await httpReadJson(req)
      const r = await restoreTrashItem(body && body.key)
      if (!r.ok) { httpError(res, r.code || 400, { ok: false, error: r.error }); return }
      httpJson(res, r)
    } catch (e) { httpError(res, 400, { ok: false, error: e.message }) }
  }}))
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/trash/purge', handler: async (req, res) => {
    try {
      if (req.method !== 'POST') { httpError(res, 405, { ok: false, error: '只收 POST' }); return }
      const body = await httpReadJson(req)
      const r = purgeTrashItem(body && body.key)
      if (!r.ok) { httpError(res, r.code || 400, { ok: false, error: r.error }); return }
      httpJson(res, r)
    } catch (e) { httpError(res, 400, { ok: false, error: e.message }) }
  }}))
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/trash/empty', handler: async (req, res) => {
    try {
      if (req.method !== 'POST') { httpError(res, 405, { ok: false, error: '只收 POST' }); return }
      const body = await httpReadJson(req)
      const r = emptyTrash(body && body.confirm)
      if (!r.ok) { httpError(res, r.code || 400, { ok: false, error: r.error }); return }
      httpJson(res, r)
    } catch (e) { httpError(res, 400, { ok: false, error: e.message }) }
  }}))
  // GET /api/canvas/changes?since=N —— 画布端轮询「AI 刚改了哪儿」
  // 为什么用轮询而不是推送：客户端已经有现成的取数习惯（读文档、报日志都是普通请求），
  // 加一条推送通道要新增一套连接生命周期管理，收益不值当。
  // 轮询间隔 1.2 秒 —— AI 改完到主人看向屏幕本来就有间隔，这点延迟无感。
  // 只回 since **之后**的新条目：画布端记住自己处理到的 seq，取过的不会再要一次。
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/changes', handler: async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const raw = url.searchParams.get('since')
    const since = (raw === null || raw === '') ? 0 : parseInt(raw, 10)
    if (isNaN(since)) { httpError(res, 400, { ok: false, error: 'since 必须是数字' }); return }
    const out = aiChanges.filter((x) => x.seq > since)
    httpJson(res, { ok: true, latest: aiChangeSeq, changes: out })
  }}))
  // POST /api/canvas/selref/pin —— 客户端报「你刚才划的是第几处」
  // 为什么需要：引用正文里**已经不写坐标了**（2026-09-15 主人要求对话里那张
  // 卡片只留文件名），而"第几处"靠的是**划选那一刻的 DOM 位置** —— 只有浏览器
  // 那边知道，服务端自己无论如何算不出。所以单独送一份过来，
  // 供 host 侧的「位置主动注入」（13-selref-context.js）使用。
  // 只存内存、不落盘：它是**当下的**输入，重启后就该丢。
  // 实现在 13-selref-context.js（那边有 [[CCV-SELCTX]] 标记，测试切得出来）。
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/selref/pin', handler: async (req, res) => {
    try {
      if (req.method !== 'POST') { httpError(res, 405, { ok: false, error: '只收 POST' }); return }
      const body = await httpReadJson(req)
      const taken = ccvPinAdd(body)
      httpJson(res, { ok: taken, n: ccvPins.length })
    } catch (e) { httpError(res, 400, { ok: false, error: e.message }) }
  }}))
  // POST /api/canvas/scratch —— 开一个「选区编辑区」
  // 规格：canvas-docs/话布选区编辑区方案.md（第二、三、七节）
  // 客户端点「问 AI」时调它。body: { pinCode, docId, docPath, quote, ordinal, dupCount }
  //
  // 🔴 偏移由 **host 侧**按「引文 + 序数」解析，客户端不必把 DOM 偏移硬换算成
  //    markdown 偏移 —— 那一步最容易错（渲染会吃掉 `**`、拆并段落）。
  //    口径与「位置主动注入」完全一致：**渲染前后文字的出现顺序不变**，
  //    所以两边数出来的"第几处"是同一个数（见 13-selref-context.js 的注释）。
  // 解析不出来（序数越界 / 引文找不到）→ offset 记 -1，**不猜**；
  //    实施步骤 3（拼接）遇到 -1 会报给主人，而不是硬拼。
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/scratch', handler: async (req, res) => {
    try {
      if (req.method !== 'POST') { httpError(res, 405, { ok: false, error: '只收 POST' }); return }
      const body = await httpReadJson(req)
      const quote = String(body.quote || '')
      if (!quote.trim()) { httpError(res, 400, { ok: false, error: '没有引文' }); return }

      // 找主文档：优先 id，其次按真实路径（正斜杠、忽略大小写）
      let doc = body.docId ? canvases.get(body.docId) : null
      if (!doc && body.docPath) {
        const want = String(body.docPath).replace(/\\/g, '/').toLowerCase()
        canvases.forEach(function (c) {
          if (doc || !c || c.type === 'scratch') return
          const p = String(c.filePath || '').replace(/\\/g, '/').toLowerCase()
          if (p && p === want) doc = c
        })
      }

      let offset = -1
      let dup = 0
      if (doc) {
        const hits = occIndexes(String(doc.content || ''), quote)
        dup = hits.length
        const ord = (typeof body.ordinal === 'number' && body.ordinal > 0) ? body.ordinal : 0
        if (ord > 0 && ord <= hits.length) offset = hits[ord - 1]
        else if (hits.length === 1) offset = hits[0]
      }

      const c = createScratchCanvas({
        docId: doc ? doc.id : null,
        docPath: doc ? canvasMdPath(doc) : (body.docPath || null),
        offset: offset,
        length: quote.length,
        docVersion: doc ? doc.version : 0,
        ordinal: body.ordinal,
        dupCount: dup || body.dupCount,
        pinCode: body.pinCode,
        quote: quote,
      })
      ccvTrace('开了选区编辑区 ' + c.id + '（主文档=' + (doc ? doc.title : '没找到')
        + '，偏移=' + offset + '，全文 ' + dup + ' 处，序数=' + (body.ordinal || 0) + '）')
      httpJson(res, { ok: true, areaId: c.id, offset: offset, dupCount: dup })
    } catch (e) { httpError(res, 400, { ok: false, error: e.message }) }
  }}))
  // POST /api/canvas/write —— body { id, content, knownVer? }
  //   ⚠️★ 2026-11-20：**禁止回落到 activeId**（历史事故第一因）★
  //     旧写法 `const id = body.id || activeId`：客户端传了 path（或字段拼错）时
  //     请求会静默写到「当前活动画布」✗✗ —— 2026-11-07 实测写错文件，
  //     所以才另起了按文件名写的 /api/canvas/ui/save。
  //     现在：缺 id / id 查不到画布 → 400，**不猜**。
  //     兼容性：客户端（lib/viewer-md.js、lib/ui/ui-view.js）都必带 id，
  //     且 viewer-md 在无 id 时自己就 return 了，没有调用方依赖回落行为。
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/write', handler: async (req, res) => {
    try {
      const body = await httpReadJson(req)
      const id = String((body && body.id) || '').trim()
      const c = id ? canvases.get(id) : null
      if (!c) { httpError(res, 400, { ok: false, error: '缺少或无效的画布 id' }); return }
      const result = applyWrite(c, body.content, 'replace', body.knownVer, 'human')
      // ⚠️ 冲突必须显式回传。applyWrite 检出并发冲突时返回
      //    { conflict, currentVersion, currentContent }，此时 result.version 是 undefined；
      //    若照原样 httpJson({ ok: true, version: result.version })，
      //    undefined 会被 JSON.stringify 丢掉 → 响应变成 {"ok":true} ——
      //    冲突被伪装成成功，浏览器编辑器无从察觉，只能继续用旧内容写。
      if (result && result.conflict) {
        httpJson(res, { ok: false, conflict: true, currentVersion: result.currentVersion, currentContent: result.currentContent })
        return
      }
      httpJson(res, { ok: true, version: result.version, canUndo: canUndo(c), canRedo: canRedo(c) })
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  // POST /api/canvas/undo | /api/canvas/redo
  //
  // 为什么必须加 HTTP 这一层：撤销栈（history/redoStack）和 canvas.undo RPC
  // **早就在了**，但那是走 harness.handle 的包级 RPC，而画布面板只走 HTTP
  // （/api/canvas/*）—— 两边根本不连通，于是"有撤销"这件事在界面上等于不存在
  // （2026-09-28 核对：lib/client.js 里 undo|redo 零命中，09-http.js 也一个端点都没有）。
  //
  // 语义：把 content 换成快照里的 before/after，version+1（客户端靠它同步 knownVer），
  // 结果落盘。栈空时回 { ok:true, noop:true } 而不是报错 —— 界面据此提示"没有可撤销的了"。
  function undoRedoEndpoint(path, fn) {
    ctx.effect(() => webServer.register({ kind: 'exact', path: path, handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { httpError(res, 405, { ok: false, error: '只收 POST' }); return }
        const body = await httpReadJson(req)
        // ⚠️★ 2026-11-20：禁止回落到 activeId（与 /write 同一条纪律）★
        //   旧写法 `body.id || activeId`：漏传 id 时撤销会落到"当前活动画布" ✗
        //   → 用户看到的是"另一篇文档自己回退了"，且完全没有提示。
        //   现在：缺 id / id 查不到 → 400，不猜 ✓（面板的撤销按钮一定带 id，不受影响）
        const id = String((body && body.id) || '').trim()
        if (!id) { httpError(res, 400, { ok: false, error: '缺少或无效的画布 id' }); return }
        const c = id ? canvases.get(id) : null
        if (!c) { httpError(res, 404, { ok: false, error: '画布不存在' }); return }
        const r = fn(c)
        if (!r.ok) { httpError(res, 404, { ok: false, error: r.error }); return }
        // ⚠️ **立刻落盘**（2026-10-11 加，修"撤销有延迟"）
        //   默认路径是 applyWrite → debouncedFlush（1500ms ✗），而查看器是**等文件变化**
        //   才刷新正文的 → 两段延迟叠起来手感很明显（主人报"撤回重做有延迟"）。
        //   撤销/重做是**人的一次性动作**，没有连打的场景 —— 不值得为它省一次写盘 ✓
        //   所以这里跳过 debounce 直接 flush（写盘量很小，就一篇文档 ✓）。
        try { await flushDirty() } catch (_) {}
        httpJson(res, { ok: true, noop: !!r.noop, content: r.content, version: r.version, source: r.source || null, canUndo: canUndo(c), canRedo: canRedo(c) })
      } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
    }}))
  }
  undoRedoEndpoint('/api/canvas/undo', undoCanvas)
  undoRedoEndpoint('/api/canvas/redo', redoCanvas)
  // POST /api/canvas/create?sid=xxx —— 新建即记入当前会话清单
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/create', handler: async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x')
      const body = await httpReadJson(req)
      const c = createCanvasDoc(body.title || '新话布')
      // 同上：sid 没带就别登记 ✓（别塞进假会话 'default' ✗）
      const sidCreate = url.searchParams.get('sid')
      if (sidCreate) sessAddExclusive(sidCreate, c.id)
      httpJson(res, { ok: true, id: c.id, title: c.title })
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  // ─── 客户端诊断日志（排障用）─────────────────────────
  // 环境里用户开不了浏览器控制台，客户端把关键判定点 POST 到这里，
  // 落盘到 %TEMP%/ccv-selbar.log，不用 console 也能复盘当时发生了什么。
  const DEBUG_LOG = (process.env.TEMP || process.env.TMPDIR || '.') + '/ccv-selbar.log'
  let _dbg = []
  const DBG_MAX = 400
  function ts() {
    const d = new Date()
    const p = function (n) { return String(n).padStart(2, '0') }
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + '.' + String(d.getMilliseconds()).padStart(3, '0')
  }
  function dbgWrite() {
    try {
      if (typeof nodefs !== 'undefined' && nodefs && nodefs.writeFileSync) {
        nodefs.writeFileSync(DEBUG_LOG, _dbg.join('\n') + '\n', 'utf8')
      }
    } catch (e) { /* 落盘失败不影响主流程 */ }
  }
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/log', handler: async (req, res) => {
    try {
      if (req.method === 'POST') {
        const body = await httpReadJson(req)
        const lines = Array.isArray(body.lines) ? body.lines : [String(body.line || '')]
        lines.forEach(function (l) { _dbg.push(ts() + ' ' + String(l)) })
        if (_dbg.length > DBG_MAX) _dbg = _dbg.slice(_dbg.length - DBG_MAX)
        dbgWrite()
        httpJson(res, { ok: true, n: _dbg.length, file: DEBUG_LOG })
      } else {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end(_dbg.join('\n') + '\n')
      }
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  // ─── POST /api/canvas/move-group —— 把一篇文档挪到另一个分组 ──────────
  //   2026-10-24 主人要求「我要能自由拖动改分组」✓
  //   分组**只是索引** ✓ 这里只动 .sessions/*.json 里的 id 数组 ✓
  //   **绝不碰 md 文件、绝不碰 filePath、绝不碰内容** ✓（主人确认过这条 ✓）
  //   body: { id, toSid }   toSid 为空字符串 = 移出所有组（回到「未归属」）✓
  //   ⚠️ 改完必须清 sessStore 缓存 ✗ 否则内存里还是旧清单 ✓
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/move-group', handler: async (req, res) => {
    try {
      if (req.method !== 'POST') { httpError(res, 405, { ok: false, error: '只收 POST' }); return }
      const body = await httpReadJson(req)
      const id = String((body && body.id) || '').trim()
      const toSid = String((body && body.toSid) || '').trim()
      if (!id) { httpError(res, 400, { ok: false, error: '缺 id' }); return }
      const c = canvases.get(id)
      if (!c) { httpError(res, 404, { ok: false, error: '文档不存在' }); return }
      if (c.type === 'scratch') { httpError(res, 400, { ok: false, error: 'scratch 不进任何分组' }); return }
      const dir = sessDirPath()
      let files = []
      try { files = nodefs.readdirSync(dir).filter((f) => /\.json$/i.test(f)) } catch (_) {}
      let removed = 0
      for (const f of files) {
        const fp = joinPath(dir, f)
        let j = null
        try { j = JSON.parse(nodefs.readFileSync(fp, 'utf8')) } catch (_) { continue }
        if (!j || !Array.isArray(j.ids) || j.ids.indexOf(id) < 0) continue
        j.ids = j.ids.filter((x) => x !== id)
        const nextActive = (j.activeId === id) ? (j.ids[0] || null) : (j.activeId || null)
        try { nodefs.writeFileSync(fp, JSON.stringify({ activeId: nextActive, ids: j.ids }, null, 2)) } catch (_) {}
        sessStore.delete(String(f).replace(/\.json$/i, ''))
        removed++
      }
      let targetSid = ''
      if (toSid) {
        targetSid = sessSafe(toSid)
        const st = sessLoad(targetSid)          // 从盘读，别用可能过期的缓存 ✓
        if (st.ids.indexOf(id) < 0) st.ids.push(id)
        const keepActive = (st.activeId && st.ids.indexOf(st.activeId) >= 0) ? st.activeId : id
        sessPersist(targetSid, { activeId: keepActive, ids: st.ids })
        sessStore.delete(targetSid)
      }
      httpJson(res, { ok: true, id, removed, toSid: targetSid })
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  // 客户端「📁」按钮调用；host 是 Node 主进程，用 explorer/open/xdg-open
  // 在系统文件管理器里打开当前画布文档所在的目录。
  // 注意：不要用 fs.resolve —— 它返回的是沙箱内部标记，不是文件系统路径，
  // explorer 收到无效参数会默认打开「文档」库。这里用 path 模块自己归一化。
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/open-folder', handler: async (req, res) => {
    const c = activeId ? canvases.get(activeId) : null
    const raw = (c && c.filePath) ? path.dirname(c.filePath) : docsDir()
    let dir = path.isAbsolute(raw) ? raw : path.join(docsDirBase(), raw)
    dir = dir.replace(/[\\/]+$/, '')
    const plat = process.platform
    // explorer 对 / 与 \ 混用的路径解析不可靠（session cwd 常带正斜杠），
    // Windows 下一律归一成反斜杠 + path.win32.normalize
    if (plat === 'win32') dir = path.win32.normalize(dir.replace(/\//g, '\\'))
    const info = { dir: dir, raw: raw, exists: null, cwd: null, platform: plat, strategy: null, pid: null, err: null, exit: null }
    try { info.exists = nodefs.existsSync(dir) } catch (e) { info.err = 'existsSync: ' + (e && e.message) }
    try { info.cwd = process.cwd() } catch (e) { info.err = 'cwd: ' + (e && e.message) }
    try {
      if (plat === 'win32') {
        // explorer 从带 stdio 管道的子进程里启动时，偶尔会忽略参数、打开默认目录。
        // 用 detached + stdio:'ignore' 起，是最稳的传法。
        const child = spawn('explorer', [dir], { detached: true, stdio: 'ignore' })
        child.unref()
        info.strategy = 'spawn-explorer-detached'
        info.pid = child.pid
        child.on('error', function (e) { info.err = 'spawn error: ' + (e && e.message) })
        child.on('exit', function (code) { info.exit = code })
      } else {
        const child = spawn(plat === 'darwin' ? 'open' : 'xdg-open', [dir], { detached: true, stdio: 'ignore' })
        child.unref()
        info.strategy = 'spawn-open'
        info.pid = child.pid
        child.on('error', function (e) { info.err = 'spawn error: ' + (e && e.message) })
      }
    } catch (e) {
      info.err = 'spawn throw: ' + (e && e.message)
      try {
        exec(plat === 'win32' ? 'cmd /c start "" "' + dir + '"' : 'xdg-open "' + dir + '"', function (e2) {
          info.strategy = 'cmd-start-fallback'
          info.err = e2 ? ('cmd start: ' + e2.message) : null
        })
      } catch (e3) { info.err = 'fallback throw: ' + (e3 && e3.message) }
    }
    setTimeout(function () {
      _dbg.push(ts() + ' open-folder ' + JSON.stringify(info))
      if (_dbg.length > DBG_MAX) _dbg = _dbg.slice(_dbg.length - DBG_MAX)
      dbgWrite()
    }, 1200)
    console.log('[collab-canvas] open-folder', JSON.stringify(info))
    httpJson(res, { ok: true, dir: dir, raw: raw, exists: info.exists, pid: info.pid, strategy: info.strategy })
  }}))
  console.log('[collab-canvas] HTTP endpoints registered: /api/canvas/* (debug log -> ' + DEBUG_LOG + ')')
}

    // ==================== 10-editor-code.js ====================
// 这里原本有一段 12,999 字符的 EDITOR_PANEL_JS 字符串：早期"浮层面板式编辑器"的
    // 整份浏览器端代码（自带一套 mdToHtml/htmlToMd、划词栏，还有一段把「话布」按钮
    // 硬塞进侧栏设置区的 findSettingsArea + setInterval 逻辑）。
    // 2026-09-12 代码体检确认：全包零引用（只有定义、没有任何读取），实际对外提供的是
    // lib/client.js，所以整段是纯死代码，已删除。
    // 需要考古可查：git 历史中的 src/host/10-editor-code.js（v0.3.0 及以前）

    // ==================== 11-canvas-extras.js ====================
// 画布扩展端点：外部文档拖拽 / 文件登记表 / 模块源码服务
// （删除已并入 09-http.js 的 POST /api/canvas/delete —— 旧的 GET 硬删路由已移除）
// 依赖同作用域：docsDirBase, docsDir, canvases, createCanvasDoc, applyWrite,
//               saveCanvas, persistMeta, nodefs, path（均由其他模块提供）
function initCanvasExtraEndpoints(ctx, webServer) {

  // 会话工作区目录（@ 文件选择器索引的目录）
  function sessionWorkspaceDir() {
    try {
      const svc = ctx.get('sessions')
      const arr = svc && svc.list ? svc.list() : []
      for (const s of arr) {
        const holder = s && (s.header || s.meta || s)
        const cwd = holder && holder.cwd
        if (typeof cwd === 'string' && cwd.length > 2) return cwd
      }
    } catch (e) { console.httpError('[collab-canvas] session-cwd probe failed:', e && e.message) }
    return docsDirBase()
  }

  // ─── 文件登记表：让拖拽按“真实路径”引用外部文档 ───
  const REG_CONFIG_FILE = () => path.join(docsDirBase(), 'file-registry.json')
  // .ui-save-backup：某个功能的覆盖前备份目录，不属于登记表索引范围
  //   不跳过的话，@ 文件选择器会把 *.bak 也索引进来（搜文档时混进一堆备份 ✗）
  const REG_SKIP_DIRS = new Set(['node_modules', '.git', '$RECYCLE.BIN', 'System Volume Information', '.ui-save-backup'])
  const REG_MAX_FILES = 150000
  const regFolders = []
  const regIndex = new Map()      // folder -> Map(basename -> [fullPath])
  const regWatchers = new Map()
  let regTotal = 0

  function regLoadConfig() {
    try {
      const f = REG_CONFIG_FILE()
      if (nodefs.existsSync(f)) {
        const j = JSON.parse(nodefs.readFileSync(f, 'utf8'))
        if (Array.isArray(j.folders)) return j.folders.filter(p => typeof p === 'string' && path.isAbsolute(p))
      }
    } catch (e) { console.httpError('[collab-canvas] registry config read failed:', e && e.message) }
    return []
  }
  function regSaveConfig(folders) {
    try {
      nodefs.writeFileSync(REG_CONFIG_FILE(), JSON.stringify({ folders: folders }, null, 2))
    } catch (e) { console.httpError('[collab-canvas] registry config write failed:', e && e.message) }
  }
  function regScanFolder(folder) {
    const map = new Map()
    let count = 0
    function walk(dir, depth) {
      if (depth > 16 || count > REG_MAX_FILES) return
      let entries = []
      try { entries = nodefs.readdirSync(dir, { withFileTypes: true }) } catch (e) { return }
      for (const ent of entries) {
        try {
          if (ent.isSymbolicLink()) continue
          const full = path.join(dir, ent.name)
          if (ent.isDirectory()) {
            if (REG_SKIP_DIRS.has(ent.name)) continue
            walk(full, depth + 1)
          } else if (ent.isFile()) {
            count++
            if (count > REG_MAX_FILES) return
            const arr = map.get(ent.name) || []
            arr.push(full)
            map.set(ent.name, arr)
          }
        } catch (_) {}
      }
    }
    walk(folder, 0)
    return map
  }
  function regRescanFolder(folder) {
    try {
      const map = regScanFolder(folder)
      let n = 0
      const sigs = []
      map.forEach(arr => { n += arr.length; arr.forEach(p => sigs.push(p)) })
      sigs.sort()
      const sig = n + '|' + sigs.join(',')
      // 无变化的重扫（OneDrive 触碰文件、临时文件增删）静默处理，只留真正变化日志
      const changed = sig !== regLastSig.get(folder)
      regLastSig.set(folder, sig)
      regIndex.set(folder, map)
      regTotal = 0
      regIndex.forEach(m => { m.forEach(arr => { regTotal += arr.length }) })
      if (changed) console.log('[collab-canvas] registry scanned', folder, '->', n, 'files')
    } catch (e) { console.httpError('[collab-canvas] registry scan failed:', folder, e && e.message) }
  }
  const regLastSig = new Map()   // folder -> 上次索引签名（文件数+路径集），无变化的重扫静默处理
  const regRescanTimers = new Map()
  function regScheduleRescan(folder) {
    if (regRescanTimers.has(folder)) return
    const t = setTimeout(function () { regRescanTimers.delete(folder); regRescanFolder(folder) }, 3000)
    regRescanTimers.set(folder, t)
  }
  function regWatch(folder) {
    if (regWatchers.has(folder)) return
    try {
      const w = nodefs.watch(folder, { recursive: true }, function () { regScheduleRescan(folder) })
      w.on('error', function () {})
      regWatchers.set(folder, w)
    } catch (e) { console.httpError('[collab-canvas] registry watch failed:', folder, e && e.message) }
  }
  function regUnwatch(folder) {
    const w = regWatchers.get(folder)
    if (w) { try { w.close() } catch (_) {} regWatchers.delete(folder) }
  }
  // 空登记表自愈：配置为空/被清空时，自动补登记会话工作区（拖拽最常见来源）
  function regSeedIfEmpty() {
    if (regFolders.length) return false
    try {
      let cfg = regLoadConfig()
      if (!cfg.length) cfg = [sessionWorkspaceDir()]
      regFolders.push(...cfg)
      cfg.forEach(function (f) { regRescanFolder(f); regWatch(f) })
      console.log('[collab-canvas] registry: 空登记表自动补登记 ->', cfg.join(' | '))
      return true
    } catch (_) { return false }
  }

  const UPLOAD_LIMIT = 100 * 1024 * 1024

  // /api/canvas/registry —— GET 查看登记文件夹与索引规模；POST 设置登记文件夹
  //（须存在的绝对路径目录）。注意：DSH exact 路由同路径只允许注册一次，
  // GET/POST 必须合并在同一个 handler 里按 method 分流
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/registry', handler: async (req, res) => {
    try {
      if (req.method === 'POST') {
        const body = await httpReadBody(req)
        const folders = Array.isArray(body.folders) ? body.folders.map(s => String(s).trim()).filter(Boolean) : []
        const invalid = folders.filter(f => !path.isAbsolute(f) || !nodefs.existsSync(f) || !nodefs.statSync(f).isDirectory())
        if (invalid.length) { httpError(res, 400, { ok: false, error: '以下路径无效或不是文件夹: ' + invalid.join(', ') }); return }
        const uniq = Array.from(new Set(folders))
        regFolders.length = 0
        regFolders.push(...uniq)
        regSaveConfig(regFolders)
        Array.from(regIndex.keys()).forEach(function (f) { if (!regFolders.includes(f)) regIndex.delete(f) })
        Array.from(regWatchers.keys()).forEach(function (f) { if (!regFolders.includes(f)) regUnwatch(f) })
        uniq.forEach(function (f) {
          regWatch(f)
          setTimeout(function () { regRescanFolder(f) }, 0)
        })
        httpJson(res, { ok: true, folders: regFolders.slice(), files: regTotal, note: '索引构建中' })
        return
      }
      httpJson(res, { ok: true, folders: regFolders.slice(), files: regTotal })
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  // GET /api/canvas/locate?name=xxx —— 按文件名查登记索引，返回真实路径
  //（rel = 会话工作区相对路径；docsRel = 画布文档目录相对路径，形如 canvas-docs/xxx.md）
  // 查询前先做空登记表自愈，避免“忘了登记 → 永远查不到”的死循环
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/locate', handler: async (req, res) => {
    try {
      regSeedIfEmpty()
      const url = new URL(req.url, 'http://x')
      const name = url.searchParams.get('name') || ''
      const ws = sessionWorkspaceDir().replace(/[\\/]+$/, '')
      const docsDirN = docsDir().replace(/[\\/]+$/, '')
      const matches = []
      regIndex.forEach(function (map) {
        const arr = map.get(name)
        if (arr) arr.forEach(function (p) {
          const norm = p.replace(/\//g, '\\')
          let rel = null, docsRel = null
          const low = norm.toLowerCase()
          if (low.indexOf(ws.toLowerCase() + '\\') === 0) rel = norm.slice(ws.length + 1).replace(/\\/g, '/')
          if (low.indexOf(docsDirN.toLowerCase() + '\\') === 0) docsRel = 'canvas-docs/' + norm.slice(docsDirN.length + 1).replace(/\\/g, '/')
          matches.push({ path: norm, rel: rel, docsRel: docsRel })
        })
      })
      httpJson(res, { ok: true, name: name, matches: matches, folders: regFolders.length })
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  // GET /api/canvas/load-doc?rel=canvas-docs/xxx.md —— 把 canvas-docs 里的 md
  // 注册为话布（按标题找已有，找不到新建）并返回画布 id——即 canvas_load 的最小实现
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/load-doc', handler: async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x')
      const rel = String(url.searchParams.get('rel') || '')
      if (!/^canvas-docs\/[^\\/]+\.md$/i.test(rel)) { httpError(res, 400, { ok: false, error: '仅支持 canvas-docs/ 下的 .md 文件' }); return }
      const full = path.join(docsDir(), rel.slice('canvas-docs/'.length))
      if (!nodefs.existsSync(full)) { httpError(res, 404, { ok: false, error: '文件不存在' }); return }
      const content = nodefs.readFileSync(full, 'utf8')
      const title = rel.split('/').pop().replace(/\.(md|markdown)$/i, '')
      let c = null
      // 先按标题找；找不到再按「已绑定到同一个文件」找。
      // 只按标题去重是不够的：标题不同但指向同一文件时仍会新建一条，
      // 于是同一文件挂两条记录，旧的那条内容过期、保存即覆盖。
      let fullKey
      try { fullKey = path.resolve(full) } catch (_) { fullKey = full }
      canvases.forEach(function (x) {
        if (c || !x.filePath) return
        let k
        try { k = path.resolve(String(x.filePath)) } catch (_) { k = String(x.filePath) }
        if (k === fullKey) c = x
      })
      canvases.forEach(function (x) { if (!c && x.title === title) c = x })
      let created = false
      if (!c) {
        c = createCanvasDoc(title)
        applyWrite(c, content, 'replace', undefined, 'human')
        try { await saveCanvas(c) } catch (e) { console.httpError('[collab-canvas] load-doc save failed:', e && e.message) }
        created = true
      }
      sessAddExclusive(url.searchParams.get('sid'), c.id)   // 登记即记入当前会话清单
      httpJson(res, { ok: true, id: c.id, title: c.title, created: created })
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  // ─── 白名单：本地文档「就地」登记为话布 ───────────────────────────
  // 允许范围 = 会话工作区 ∪ 画布目录 ∪ 文件登记表里登记的文件夹。
  // 路径先 resolve 归一化再比较，防止 ../ 逃逸；不满足即拒绝（不开全盘口子）。
  function pathAllowedInTarget(target) {
    let t
    try { t = path.resolve(String(target || '')) } catch (_) { return false }
    const roots = []
    try { roots.push(path.resolve(sessionWorkspaceDir())) } catch (_) {}
    try { roots.push(path.resolve(docsDirBase())) } catch (_) {}
    regFolders.forEach(function (f) { try { roots.push(path.resolve(f)) } catch (_) {} })
    for (let i = 0; i < roots.length; i++) {
      const rel = path.relative(roots[i], t)
      if (rel === '' || (rel.indexOf('..') !== 0 && !path.isAbsolute(rel))) return true
    }
    return false
  }
  // GET /api/canvas/load-path?path=<绝对路径|工作区相对路径>&sid=xxx
  // —— 把白名单内的本地文档就地登记为话布：**绑定原路径，保存即写回原文件**（不是副本）。
  //    与 load-doc 的区别：load-doc 只认 canvas-docs/ 下的文件、复制内容另存；
  //    这里支持工作区/登记文件夹内的任意 .md/.markdown/.txt，且保持就地编辑语义。
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/load-path', handler: async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x')
      const raw = String(url.searchParams.get('path') || '').trim()
      if (!raw) { httpError(res, 400, { ok: false, error: '缺少 path 参数' }); return }
      if (!/\.(md|markdown|txt|text)$/i.test(raw)) { httpError(res, 400, { ok: false, error: '仅支持 .md/.markdown/.txt' }); return }
      const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(sessionWorkspaceDir(), raw)
      if (!pathAllowedInTarget(abs)) {
        httpError(res, 403, { ok: false, error: '路径不在允许范围内（会话工作区 / 画布目录 / 已登记文件夹）' })
        return
      }
      if (!nodefs.existsSync(abs)) { httpError(res, 404, { ok: false, error: '文件不存在' }); return }
      let c = null
      canvases.forEach(function (x) {
        if (!c && x.filePath) { try { if (path.resolve(x.filePath) === abs) c = x } catch (_) {} }
      })
      let created = false
      if (!c) { c = await loadFileDoc(abs); created = true }
      sessAddExclusive(url.searchParams.get('sid'), c.id)
      httpJson(res, { ok: true, id: c.id, title: c.title, filePath: c.filePath, created: created })
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  // （旧 GET /api/canvas/delete 已移除：现由 09-http.js 注册 POST 安全删除 —— 不再硬删文件）
  // POST /api/canvas/import-doc?name=xxx —— 外部文档拖入/上传：复制到会话工作区
  // 的 uploads/ 文件夹（@ 文件选择器可索引到），返回相对路径供 @ 引用
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/import-doc', handler: async (req, res) => {
    try {
      if (req.method !== 'POST') { httpError(res, 405, { ok: false, error: 'POST only' }); return }
      const url = new URL(req.url, 'http://x')
      let name = url.searchParams.get('name') || 'doc.md'
      name = String(name).replace(/[\\/:*?"<>|\r\n]/g, '_').trim() || 'doc.md'
      const body = await httpReadBody(req, UPLOAD_LIMIT)
      if (!body || !body.length) { httpError(res, 400, { ok: false, error: '空文件' }); return }
      const dir = path.join(sessionWorkspaceDir(), 'uploads')
      try { nodefs.mkdirSync(dir, { recursive: true }) } catch (e) {}
      const fname = Date.now() + '-' + Math.random().toString(36).slice(2, 6) + '-' + name
      nodefs.writeFileSync(path.join(dir, fname), body)
      console.log('[collab-canvas] import-doc:', fname, body.length + 'B')
      httpJson(res, { ok: true, path: 'uploads/' + fname, name: name, size: body.length })
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  // GET /api/canvas/open-upload?name=xxx —— 把拖入上传的文档变成/打开话布：
  // 已有同名（去掉时间戳前缀后的标题，含/不含 .md 扩展名）话布 → 直接返回其 id；
  // 否则新建话布并写入文件内容。只允许读 uploads/ 目录、文件名限本插件生成的格式
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/open-upload', handler: async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x')
      const fname = String(url.searchParams.get('name') || '')
      if (!/^\d{13}-[a-z0-9]{2,8}-[^\r\n\\/:"*?<>|]{1,120}$/i.test(fname)) { httpError(res, 400, { ok: false, error: '非法文件名' }); return }
      const upDir = path.join(sessionWorkspaceDir(), 'uploads')
      const full = path.join(upDir, fname)
      if (path.resolve(full).indexOf(path.resolve(upDir) + path.sep) !== 0) { httpError(res, 403, { ok: false, error: '非法路径' }); return }
      if (!nodefs.existsSync(full)) { httpError(res, 404, { ok: false, error: '文件不存在' }); return }
      const content = nodefs.readFileSync(full, 'utf8')
      const title = fname.replace(/^\d{13}-[a-z0-9]{2,8}-/i, '')
      const baseTitle = title.replace(/\.(md|markdown)$/i, '')
      // 查重按“路径”判断：拖拽拿不到源文件真实路径（安全限制），但拖进来
      // 的文件名就是路径的最后一段，而画布文档的存盘名 = 标题 + .md，
      // 因此“文件名(含/不含扩展名) = 画布标题”即视为同一篇文档，不按内容判断
      let c = null, matched = 'created'
      canvases.forEach(function (x) {
        if (!c && (x.title === title || x.title === baseTitle)) { c = x; matched = 'title' }
      })
      let created = false
      if (!c) {
        c = createCanvasDoc(title)
        applyWrite(c, content, 'replace', undefined, 'human')
        try { await saveCanvas(c) } catch (e) { console.httpError('[collab-canvas] open-upload save failed:', e && e.message) }
        created = true
      }
      sessAddExclusive(url.searchParams.get('sid'), c.id)   // 导入即记入当前会话清单
      httpJson(res, { ok: true, id: c.id, title: c.title, created: created, matched: matched })
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  // 画布附件与独立模块源码服务（file / docdrop.js / doclink.js）
  function canvasDocDir() {
    const c = activeId ? canvases.get(activeId) : null
    const raw = (c && c.filePath) ? path.dirname(c.filePath) : docsDir()
    let dir = path.isAbsolute(raw) ? raw : path.join(docsDirBase(), raw)
    dir = dir.replace(/[\\/]+$/, '')
    if (process.platform === 'win32') dir = path.win32.normalize(dir.replace(/\//g, '\\'))
    return dir
  }
  const MIME_MAP = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon',
    mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
    pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', json: 'application/json; charset=utf-8',
  }
  // GET /api/canvas/file?name=attachments/xxx.png —— 读画布附件（路径限制在画布目录内）
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/file', handler: async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x')
      const rel = url.searchParams.get('name') || ''
      const base = path.resolve(canvasDocDir())
      const full = path.resolve(base, rel)
      const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
      if (norm(full) !== norm(base) && norm(full).indexOf(norm(base) + path.sep) !== 0) {
        httpError(res, 403, { ok: false, error: '非法路径' }); return
      }
      if (!nodefs.existsSync(full) || !nodefs.statSync(full).isFile()) {
        httpError(res, 404, { ok: false, error: '文件不存在' }); return
      }
      const ext = (full.split('.').pop() || '').toLowerCase()
      const mime = MIME_MAP[ext] || 'application/octet-stream'
      const buf = nodefs.readFileSync(full)
      const disp = /^(image|video|audio)\//.test(mime) || ext === 'pdf' ? 'inline' : 'attachment'
      const fname = path.basename(full)
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': buf.length,
        'Content-Disposition': disp + "; filename*=UTF-8''" + encodeURIComponent(fname),
        'Cache-Control': 'no-cache',
      })
      res.end(buf)
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  // POST /api/canvas/upload?name=xxx —— 画布附件上传（图片粘贴等），存 canvas-docs/attachments/
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/upload', handler: async (req, res) => {
    try {
      if (req.method !== 'POST') { httpError(res, 405, { ok: false, error: 'POST only' }); return }
      const url = new URL(req.url, 'http://x')
      let name = url.searchParams.get('name') || 'file.bin'
      name = String(name).replace(/[\\/:*?"<>|\r\n]/g, '_').trim() || 'file.bin'
      const body = await readRawBody(req, UPLOAD_LIMIT)
      if (!body || !body.length) { httpError(res, 400, { ok: false, error: '空文件' }); return }
      const dir = path.join(canvasDocDir(), 'attachments')
      try { nodefs.mkdirSync(dir, { recursive: true }) } catch (e) {}
      const fname = Date.now() + '-' + name
      nodefs.writeFileSync(path.join(dir, fname), body)
      console.log('[collab-canvas] upload:', fname, body.length + 'B')
      httpJson(res, { ok: true, path: 'attachments/' + fname, name: name, size: body.length })
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  function readRawBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      req.on('data', (c) => {
        size += c.length
        if (size > limit) { reject(new Error('文件超过大小上限')); try { req.destroy() } catch (_) {} ; return }
        chunks.push(c)
      })
      req.on('end', () => resolve(Buffer.concat(chunks)))
      req.on('error', reject)
    })
  }
  // GET /api/canvas/selref.js、viewer-md.js、doc-model.js —— 提供独立客户端模块源码
  //（client 入口动态挂载；每次读盘，改完刷新页面即生效，无需重启）。
  // 注意：运行时路径相对于部署目录的 dist/host.js 解析（../lib/…）
  // ⚠️ 这个名单是服务端常量，新增一项需要重启 dsh web 才认得出该端点。
  // ⚠️ docdrop.js / doclink.js 于 2026-10-11 随画布面板一起删除（面板专属 ✗）。
  // ⚠️ doc-model.js 于 2026-10-15 加入（A4：按块转换要用它 ✓ 必须排在 viewer-md 之前 ✓）
  // 文档侧模块源码（纯逻辑层 / 文档模型 / 选区引用 / 查看器）
  //   路由 = /api/canvas/<文件名>
  ;['ccv-logic.js', 'doc-model.js', 'selref.js', 'viewer-md.js'].forEach(function (modFile) {
    ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/' + modFile, handler: async (req, res) => {
      try {
        const srcPath = new URL('../lib/' + modFile, import.meta.url)
        const src = nodefs.readFileSync(srcPath, 'utf8')
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' })
        res.end(src)
      } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
    }}))
  })


  // 启动文件登记表：无配置文件则先写默认（会话工作区），再自愈补登记 + 异步扫描
  setTimeout(function () {
    try {
      if (!nodefs.existsSync(REG_CONFIG_FILE())) {
        regSaveConfig([sessionWorkspaceDir()])
        console.log('[collab-canvas] registry: 首次运行，默认登记会话工作区 ->', sessionWorkspaceDir())
      }
      regSeedIfEmpty()
      console.log('[collab-canvas] file registry:', regFolders.length ? regFolders.join(' | ') : '(未登记文件夹)', '索引', regTotal, '文件')
    } catch (e) { console.httpError('[collab-canvas] registry init failed:', e && e.message) }
  }, 0)
}

    // ==================== 13-selref-context.js ====================
// ═══ 话布选区 · 把「用户引用的那段到底在哪」主动告诉模型 ═════════════════
// 为什么要有它（2026-09-15 主人拍板）：
//   canvas_locate 是「模型自己来问」。实测靠不住 —— 模型看到引用标签上的
//   「多处（第 2 处）」很可能**不问**，凭感觉挑一处就改，改错了比不回答更糟。
//   所以改成「先把答案送到它手上」：用户一旦把引用发出来，位置就已经在
//   它的上下文里躺着了，它不需要知道有这么个工具也能改对地方。
//
// canvas_locate 不撤：注入可能因为各种原因没覆盖到（用户手打引用、格式怪、
//   解析失败），那时它仍是兜底。两条路是**互补**的，不是替代。
//
// 位置怎么来的：不新算一套。复用 07-tools.js 里 canvas_locate 的 occIndexes /
//   lineColOf（同一作用域，直接可用），保证"注入说的"和"工具说的"永远一致。
//
// 生命周期：**完全交给官方**，自己一个定时器都不加。
//   官方每个 step 都会重新求值下面这个 provider，只有文本变了才推一条新的
//   上下文消息、文本变空就把上一条抹掉（RuntimeContextProjection 的替换机制）。
//   于是：
//     · 用户这轮发了引用   → 算出内容 → 注入
//     · 同一轮里模型跑很多步 → 文本没变 → 不重复刷屏
//     · 下一轮用户没引用    → 文本变空 → 官方自动抹掉，不留残影
//   ⚠️ 所以**千万别加 TTL / 别自己清** —— 那不是帮忙，是跟官方机制打架。
//
// ⚠️ 这条消息会以一行「注入」的样子出现在聊天里（跟时间上下文一模一样，
//    label 是插件名）。不是隐形注入，主人看得见。
//
// [[CCV-SELCTX-BEGIN]] —— 下面到 END 之间是这块功能的全部代码。
//   tools/test-host-selctx.cjs 靠这两个标记把这段**真代码**切出来单独跑，
//   不是照抄一份来测。挪动或删除标记会让那份测试失效。

// ── 一、取「用户这一步要处理的那条消息」─────────────────────────
// 官方求值 provider 时会把当前 agent 交给我们（assembleContextFor 里
// 返回 {agent, scope, signal}），顺着 agent.session 就能读到这次对话。
// ⚠️ 必须**同步**：官方求值不带 await（`entry.text(context)` 直接调用），
//   返回 Promise 只会被当成一个奇怪的字符串塞进 prompt。
//
// 🔴🔴 为什么要**两条通道**（2026-09-15 主人报「提示讲的是上一条消息」）
//
// 官方第 1 步求值上下文的顺序是死的（dsh-agent-loop 的 preStep）：
//     ① claim()                             把待处理消息从队列里取走
//     ② systemPrompt.assemble()   ← 我们在这里求值
//     ③ session.append("user/message", …)   消息**这时**才写进会话界面
// 所以第 1 步里"会话界面上的最后一条人消息"**就是上一条**，怎么看都晚一拍
// （一天四次实测都是这个规律，同一回合的第 2 步才追上）。
//
// → **不能只看界面。** 还有一条更早的记录：官方**一收到**消息就把它放进
//   待处理队列（`agent/inbox/spliced` 事件里的 data.inserted），那一步在整轮
//   开始之前，所以第 1 步也读得到 —— 它才是"这一步正在处理的那条消息"。
//
// 两条通道都读，取**新的那条**：
//   · 队列那条更新 → 界面还没追上，用队列的（第 1 步就靠它）
//   · 界面那条更新 → 界面已追上，两条内容一样，用界面那条更省事
// 兜底通道（只能看界面时）再加一道**否决**，见 ccvTurnMsg。

// ── 诊断：服务端这一侧怎么判断的，也落盘 ─────────────────────────
// 客户端那份日志在 %TEMP%/ccv-selbar.log（09-http.js 落盘）。
// 这里另写一份 %TEMP%/ccv-selctx.log —— **不抢同一个文件**，复盘时两边对得上。
// 「为什么没注入」和「注入了什么」都写在这条线上；全部 try/catch，
// 诊断绝不能影响注入本身。
var CCV_TRACE_FILE = ''
try {
  if (typeof process !== 'undefined' && process && process.env) {
    CCV_TRACE_FILE = (process.env.TEMP || process.env.TMPDIR || '.') + '/ccv-selctx.log'
  }
} catch (e) { CCV_TRACE_FILE = '' }
var ccvTraceRing = []

function ccvClock(t) {
  try {
    var d = new Date(t)
    function p(n) { return n < 10 ? '0' + n : '' + n }
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())
  } catch (e) { return String(t) }
}

function ccvTrace(msg) {
  try {
    ccvTraceRing.push(ccvClock(Date.now()) + ' ' + String(msg))
    if (ccvTraceRing.length > 300) ccvTraceRing = ccvTraceRing.slice(ccvTraceRing.length - 300)
    if (!CCV_TRACE_FILE) return
    if (typeof nodefs === 'undefined' || !nodefs || !nodefs.writeFileSync) return
    nodefs.writeFileSync(CCV_TRACE_FILE, ccvTraceRing.join('\n') + '\n', 'utf8')
  } catch (e) { /* 落盘失败不影响注入 */ }
}

// 「不是人打的字」的来源。这些一律跳过，继续往前找。
var CCV_INJECT_KINDS = {
  'plugin': true,               // 插件注入的上下文（包括我们自己这条）
  'session-reference': true,    // 跨会话引用
  'agent-instructions': true,
  'skill-invocation': true
}

// 一条消息里的纯文字。content 可能是字符串，也可能是分块的数组。
function ccvMsgText(msg) {
  if (!msg) return ''
  var content = msg.content
  if (typeof content === 'string') return content
  if (!content || !content.length) return ''
  var out = []
  for (var i = 0; i < content.length; i++) {
    var b = content[i]
    if (b && b.type === 'text' && typeof b.text === 'string') out.push(b.text)
  }
  return out.join('\n')
}

// 这条消息算不算"人打的"。是 → 返回正文；不是 → null。
function ccvHumanTextOf(msg) {
  if (!msg) return null
  var kind = msg.source && msg.source.kind
  if (kind && CCV_INJECT_KINDS[kind]) return null
  var t = ccvMsgText(msg)
  return t || null
}

// ── 通道 A：会话界面（可能晚一拍）────────────────────────────────
// ⚠️ 必须**往前找**而不是只看最后一条：我们自己注入的那条也是 user/message，
//   只看最后一条会看到自己，那就永远解析不出引用了。
// 反过来这也给了我们一个好性质：用户发了新的、不带引用的消息时，
//   最近这条就变成它 → 解析不出引用 → 返回空 → 官方把注入抹掉。
function ccvFromSurface(agent) {
  var session = agent && agent.session
  if (!session) return null
  var nodes = session.surface && session.surface.nodes
  if (!nodes || !nodes.length) return null
  for (var i = nodes.length - 1; i >= 0; i--) {
    var ev = session.eventAt(nodes[i])
    if (!ev || ev.type !== 'user/message') continue
    var t = ccvHumanTextOf(ev.data)
    if (!t) continue
    return { text: t, time: typeof ev.time === 'number' ? ev.time : 0, src: '界面' }
  }
  return null
}

// ── 通道 B：待处理队列的记录（更早，不晚拍）───────────────────────
// 事件名与形状照抄官方（dsh-agent-loop 的 ReactLoopInbox.mutate）：
//   session.append('agent/inbox/spliced', { target, start, inserted, … })
// 认领/取消只带 removedCount、inserted 为空 → 跳过（那是噪音，不是新消息）。
//
// 🔴 这里用**白名单**：只有 source.kind === 'user' 才算人打的。
//   理由：这条队列里还流着别的东西（工具结果带回来的补充上下文等），
//   用"排除法"容易漏掉没见过的 kind，那就把机器塞的东西当成用户说的话了。
//   （界面那条通道仍用排除法 —— 它本来就工作正常，不动它。）
var CCV_INBOX_EVENT = 'agent/inbox/spliced'

function ccvInboxHumanText(msg) {
  var kind = msg && msg.source && msg.source.kind
  if (kind !== 'user') return null
  var t = ccvMsgText(msg)
  return t || null
}

function ccvFromInbox(agent) {
  var session = agent && agent.session
  if (!session || typeof session.snapshotEvents !== 'function') return null
  var events = null
  try { events = session.snapshotEvents() } catch (e) { return null }
  if (!events || !events.length) return null
  for (var i = events.length - 1; i >= 0; i--) {
    var ev = events[i]
    if (!ev || ev.type !== CCV_INBOX_EVENT) continue
    var ins = ev.data && ev.data.inserted
    if (!ins || !ins.length) continue
    // 这一批里没有"人打的字"（多半是工具结果带进来的补充上下文）→ 继续往前翻。
    // 往前翻是安全的：翻出来的**一定不比界面那条更旧**（提交必然早于进界面），
    // 所以不会退化成"讲上一条消息"。
    for (var k = ins.length - 1; k >= 0; k--) {
      var t = ccvInboxHumanText(ins[k])
      if (t) return { text: t, time: typeof ev.time === 'number' ? ev.time : 0, src: '队列' }
    }
  }
  return null
}

// 挑出「这一步要处理的那条消息」→ {text, time, src}；拿不到 → null。
// 🔴 兜底通道（只能看界面）上多一道**否决**：界面这条消息，比我收到的最新一次
//   选区上报还旧 → 说明用户在这条之后又引用过东西、界面还没追上 → 我看的不是
//   这一步的消息 → **一个字都不说**。宁可不说，也不说错。
//   （队列通道不需要这道：队列那条就是提交本身，不可能比上报旧。）
function ccvTurnMsg(agent) {
  var byInbox = ccvFromInbox(agent)
  var bySurface = ccvFromSurface(agent)
  if (byInbox && bySurface) return byInbox.time >= bySurface.time ? byInbox : bySurface
  if (byInbox) return byInbox
  if (!bySurface) return null
  var newestPinAt = ccvPins.length ? (ccvPins[ccvPins.length - 1].at || 0) : 0
  if (bySurface.time > 0 && newestPinAt > bySurface.time) {
    ccvTrace('否决：界面这条消息（' + ccvClock(bySurface.time) + '）比我收到的最新上报（'
      + ccvClock(newestPinAt) + '）还旧 → 界面没追上，本轮不注入')
    return null
  }
  return bySurface
}

// ── 一·五、客户端报上来的「你划的是第几处」──────────────────────
// 为什么服务端自己算不出：序数靠的是**划选那一刻的 DOM 位置**，
// 只有浏览器那边知道 —— 服务端只知道原文长什么样，不知道你指的是哪一处。
//
// 🔴 而引用正文里现在**也不写坐标了**（2026-09-15 主人要求卡片只留文件名），
//   所以这条上报通道成了"第几处"的**唯一来源**。它和 lib/selref.js 里的
//   pinUp() 是一对，**必须一起改**：只改一边，模型就彻底不知道用户指哪儿了。
//
// 上报时机是 capture()（用户点「问AI」/划选那一刻），比发送早得多，
// 所以这里不会出现"消息先到、记录后到"的竞态。
var CCV_PINS_MAX = 8      // 只留最近几条，覆盖式；不清理也不会涨
var ccvPins = []
// 每收一条上报就 +1。**专供下面那份 memo 失效用**，见 ccvBuildSelContext。
// 没有它会出一个很难发现又很致命的错：用户前后两次引用同一段原文
// （这段文字在文档里出现多处），两次的引用正文**一字不差**，
// memo 会把第二次挡掉、继续用第一次的序数 → 模型改错地方。
var ccvPinSeq = 0

function ccvPinAdd(p) {
  try {
    if (!p || typeof p !== 'object') return false
    var text = String(p.text || '')
    if (!text) return false
    ccvPins.push({
      code: p.code,
      path: ccvNormPathForRef(p.path),
      title: String(p.title || ''),
      text: text,
      ordinal: typeof p.ordinal === 'number' ? p.ordinal : 0,
      dupCount: typeof p.dupCount === 'number' ? p.dupCount : 0,
      line: typeof p.line === 'number' ? p.line : -1,
      heading: String(p.heading || ''),
      // 时间戳默认取"此刻"；允许上报里自带（诊断与测试要造"更旧/更新"的场景）。
      at: typeof p.at === 'number' && p.at > 0 ? p.at : Date.now(),
    })
    if (ccvPins.length > CCV_PINS_MAX) ccvPins = ccvPins.slice(ccvPins.length - CCV_PINS_MAX)
    ccvPinSeq++
    return true
  } catch (e) {
    return false
  }
}

// 找出这条引用对应的上报记录。
//
// 🔴 2026-10-04 修正：**不再无脑取最新**，改成取「从后往前第 remaining 条」。
//
//   为什么：一条消息里出现两条**文字完全相同**的引用时（同一篇里同一个词选两处），
//   无脑取最新会让两条引用抢同一条上报、最后**正好互换**：
//       划第 5 处  → 上报 A(序数 5)     消息里第 1 条引用 → 从最新找 → 拿到 B(10) ✗
//       划第 10 处 → 上报 B(序数 10)    消息里第 2 条引用 → B 用过了 → 拿到 A(5)  ✗
//   主人 2026-10-04 实测的「改反了」就是这个 —— 而且是**静默改错**，界面上看不出来。
//   （旧注释把它判成"罕见、不会静默改错"，判错了。）
//
//   remaining = 这条消息里与它**文字相同**的引用还剩几条（含自己）：
//     · 只有 1 条引用（哪怕手上有历史上报）→ remaining=1 → 取最后一条 = 最新 ✓
//       保持原来的正确行为：重新引用同一段时，不会取到上次那条旧上报。
//     · 两条相同 → 第 1 条取倒数第 2 条、第 2 条取最后一条 ✓ 两条各归各位。
//
// 🔴 `used` 是**本次拼装里已经用掉的上报**：一条消息里引用了两段不同的原文、
//   但它们被解析成同一个 `q`（比如原文本身含「」被截短）时，两条会抢同一条上报
//   → 第二条拿到第一条的序数 → 改错地方。所以用过的不能再给下一条用。
function ccvPinFind(path, quote, used, remaining) {
  var want = ccvNormPathForRef(path)
  var q = String(quote || '')
  if (!q) return null
  // 先按**时间顺序**（旧 → 新）把所有匹配且没用过的收集起来，再按 remaining 从后往前取
  var matched = []
  for (var i = 0; i < ccvPins.length; i++) {
    var p = ccvPins[i]
    if (used && used.length && used.indexOf(p) >= 0) continue
    // 精确相等最好；但解析出来的原文在"原文本身含「」"时会被截短，
    // 所以也接受"它是上报原文的前缀"（截短只会往前截，不会变形）。
    if (p.text !== q && p.text.indexOf(q) !== 0) continue
    if (want && p.path && p.path !== want) continue
    matched.push(p)
  }
  if (!matched.length) return null
  var back = (typeof remaining === 'number' && remaining > 0) ? remaining : 1
  var k = matched.length - back
  if (k < 0) k = 0
  return matched[k]
}

// ── 二、从消息正文里认出「话布选区引用」──────────────────────────
// 引用正文的形状由 lib/selref.js 的 codec.serialize 生成，**只有两行**：
//   @"D:\...\canvas-docs\话布优化.md"
//   「原文」
// 拿不到真实路径时第 1 行退化成：
//   【话布选区】文档名
//   「原文」
//
// 🔴 2026-09-15 起标签**整串没有了**（主人要求对话里那张卡片只留文件名）。
//   于是"第几处"改从上报记录拿（ccvPinFind）。但抬头仍然要认、也仍然要
//   **兼容带标签的老形态** —— 浏览器缓存里的旧客户端、以及用户手打的引用，
//   都可能还带着「> 小标题 · 第 21 行 · 多处（第 2 处）」。
//
// 只有上面这两种抬头才认。**用户自己在正文里写**
//   他说：
//   「你好」
// **绝不能被当成引用** —— 那会让我们凭空定位一段用户根本没引用的话。
var CCV_REF_LINE_RE = /(^|\n)([^\n]*)\n「([\s\S]*?)」/g

// 抬头是不是引用。返回 'mention' / 'plain' / null（null = 不认）。
function ccvRefHeadKind(head) {
  var h = String(head || '').trim()
  if (!h) return null
  if (h.charAt(0) === '@') return 'mention'
  if (h.indexOf('【话布选区】') === 0) return 'plain'
  return null
}

// 从 @"路径" 里取出路径。没写引号就截到 " > " 之前。
// ⚠️ 先 trim：抬头行前面可能带空格（用户手工复制粘贴引用时会），
//   不 trim 就会认不出路径 → 安静地退化成"没找到文档"。实测踩过。
function ccvRefPath(head) {
  var h = String(head || '').trim()
  if (h.charAt(0) !== '@') return ''
  var rest = h.slice(1)
  if (rest.charAt(0) === '"') {
    var end = rest.indexOf('"', 1)
    if (end > 0) return rest.slice(1, end)
  }
  var gt = rest.indexOf(' > ')
  return (gt >= 0 ? rest.slice(0, gt) : rest).trim()
}

// 从 【话布选区】文档名 · 标签 里取文档名。（同样要先 trim）
function ccvRefTitle(head) {
  var h = String(head || '').trim()
  var tag = '【话布选区】'
  if (h.indexOf(tag) !== 0) return ''
  var rest = h.slice(tag.length)
  var cut = rest.indexOf(' · ')
  return (cut >= 0 ? rest.slice(0, cut) : rest).trim()
}

// 标签里的「多处（第 2 处）」→ 2。没写「第几处」→ 0（不编数字）。
function ccvRefOrdinal(head) {
  var m = /多处（第\s*(\d+)\s*处）/.exec(String(head || ''))
  if (!m) return 0
  var n = parseInt(m[1], 10)
  return isFinite(n) && n > 0 ? n : 0
}

// 「多处」两个字在不在。标记存在但序数没对上时，仍然要告诉模型别猜。
function ccvRefHasDup(head) {
  return /多处/.test(String(head || ''))
}

// 把一条消息里所有引用块抠出来 → [{head, kind, quote, ordinal, dup}]
// ⚠️ 原文本身可能含「」：非贪婪先截到第一个「」，交给下面 ccvQuoteVariants
//   在文档里找不到时再往下一个「」延长。这里只负责"先给最短的那个"。
function ccvParseRefs(text) {
  var src = String(text || '')
  if (src.indexOf('「') < 0) return []
  var out = []
  CCV_REF_LINE_RE.lastIndex = 0
  var m
  while ((m = CCV_REF_LINE_RE.exec(src)) !== null) {
    var head = m[2]
    var kind = ccvRefHeadKind(head)
    if (!kind) continue                       // 抬头不像引用 → 用户自己写的，跳过
    var quote = m[3]
    if (!quote || !quote.replace(/\s/g, '')) continue
    out.push({
      head: head,
      kind: kind,
      quote: quote,
      path: kind === 'mention' ? ccvRefPath(head) : '',
      title: kind === 'plain' ? ccvRefTitle(head) : '',
      ordinal: ccvRefOrdinal(head),
      dup: ccvRefHasDup(head)
    })
    if (out.length >= 5) break                // 一条消息里引用太多就不再认了
  }
  return out
}

// 原文含「」时，上面会截短。给出"截短版 + 逐个延长版"，让定位去试。
// 正常情况下第一个就命中，延长版根本不看。
function ccvQuoteVariants(text, start) {
  var out = []
  var from = start
  for (var i = 0; i < 3; i++) {
    var end = String(text).indexOf('」', from)
    if (end < 0) break
    out.push(String(text).slice(start, end))
    from = end + 1
  }
  return out.length ? out : [String(text).slice(start)]
}

// ── 三、找文档 ──────────────────────────────────────────────────
// ⚠️ 刻意**不用** findCanvasByArg：它在路径匹配不上时会退回「当前活跃文档」，
//   而那很可能**不是**引用说的那份 —— 拿错文档算出来的位置比不注入更糟。
//   这里宁可认不出（说"没找到"），也不猜。
function ccvNormPathForRef(s) {
  return String(s || '').replace(/\\/g, '/').replace(/^"+|"+$/g, '').replace(/\/+$/, '')
}

function ccvFindDoc(ref) {
  if (ref.path) {
    var want = ccvNormPathForRef(ref.path)
    if (!want) return null
    var hit = null
    canvases.forEach(function (c) {
      if (!hit && c.filePath && ccvNormPathForRef(c.filePath) === want) hit = c
    })
    if (!hit) {
      // 路径对不上时，用文件名兜一次（大小写与分隔符差异）
      var tail = want.slice(want.lastIndexOf('/') + 1)
      canvases.forEach(function (c) {
        if (hit || !c.filePath) return
        var cw = ccvNormPathForRef(c.filePath)
        if (cw.slice(cw.lastIndexOf('/') + 1) === tail) hit = c
      })
    }
    return hit
  }
  if (ref.title) {
    var byTitle = null
    canvases.forEach(function (c) { if (!byTitle && c.title === ref.title) byTitle = c })
    return byTitle
  }
  return null
}

// ── 四、算定位，拼成给模型看的一段话 ─────────────────────────────
var CCV_SEL_CTX_PAD = 24      // 每处前后各带多少字
var CCV_SEL_MAX_SPOTS = 5     // 最多列几处
var CCV_SEL_QUOTE_MAX = 40    // 摘要里原文最多显示几个字
var CCV_SEL_TOTAL_MAX = 1200  // 整段注入的长度上限

function ccvShortQuote(s, max) {
  var t = String(s || '')
  return t.length <= max ? t : t.slice(0, max) + '…'
}

// 一处长这样：…前文【原文】后文…
function ccvSpotExcerpt(content, idx, quote) {
  var a = Math.max(0, idx - CCV_SEL_CTX_PAD)
  var b = Math.min(content.length, idx + quote.length + CCV_SEL_CTX_PAD)
  return (a > 0 ? '…' : '')
    + asOneLine(content.slice(a, idx))
    + '【' + asOneLine(ccvShortQuote(quote, CCV_SEL_QUOTE_MAX)) + '】'
    + asOneLine(content.slice(idx + quote.length, b))
    + (b < content.length ? '…' : '')
}

// 单条引用 → 一段话。返回 '' 表示这条不值得注入（比如找不到文档）。
// `used` 见 ccvPinFind：同一次拼装里上报记录不许被两条引用重复认领。
function ccvDescribeRef(ref, used, remaining) {
  var who = ref.path || ref.title || '（未标注）'
  var c = ccvFindDoc(ref)
  if (!c) {
    return '· 用户引用了「' + ccvShortQuote(ref.quote, CCV_SEL_QUOTE_MAX)
      + '」（' + who + '），但没找到这份话布文档（可能已改名或删掉）。'
      + '先 canvas_list 看看，别在别的文档里找相似内容改。'
  }
  var content = String(c.content || '')

  // 原文含「」时会被截短 —— 逐个延长版去试，谁在文档里出现就用谁
  var quote = ''
  var idxs = []
  var variants = ccvQuoteVariants(ref.quote, 0)
  for (var i = 0; i < variants.length; i++) {
    var tryQ = variants[i]
    if (!tryQ) continue
    var hits = occIndexes(content, tryQ)
    if (hits.length) { quote = tryQ; idxs = hits; break }
  }

  // 全文都找不到 → 引用已经失效。这是最要紧的一种，必须说死。
  if (!idxs.length) {
    return '· 用户引用了《' + c.title + '》里的「' + ccvShortQuote(ref.quote, CCV_SEL_QUOTE_MAX)
      + '」，但这段原文**现在全文都找不到了** —— 这段引用已经失效'
      + '（多半是引用发出之后文档被改过）。'
      + '动手前请让用户重新划一次要引用的段落，**不要**去找相似的内容照着改。'
  }

  // 定位这一条引用对应的**上报**（拿它换序数，也拿它查"有没有开过编辑区"）。
  // 🔴 2026-10-11 起**提到分支之前** —— 单处引用也要查编辑区（编辑区与处数无关）。
  var pin = ccvPinFind(ref.path, quote, used, remaining)
  if (pin && used && used.indexOf(pin) < 0) used.push(pin)

  // 这一条引用开过「选区编辑区」吗？（实施步骤 1：建区 + 绑定 + 注入）
  var area = pin ? scratchForPin(pin.code) : null
  var areaAt = -1
  if (area) {
    var ordA = (pin.ordinal > 0) ? pin.ordinal : 0
    areaAt = (area.scratch && area.scratch.offset >= 0) ? area.scratch.offset
      : ((ordA > 0 && ordA <= idxs.length) ? idxs[ordA - 1] : (idxs.length === 1 ? idxs[0] : -1))
  }
  var tail = area ? ('\n' + ccvScratchBlock(area, c, areaAt, quote.length)) : ''

  var shown = idxs.slice(0, CCV_SEL_MAX_SPOTS)

  // 只有一处：直接说死
  if (idxs.length === 1) {
    var lc1 = lineColOf(content, idxs[0])
    return '· 《' + c.title + '》「' + ccvShortQuote(quote, CCV_SEL_QUOTE_MAX)
      + '」在第 ' + lc1.line + ' 行，**全文只有这一处**：\n  '
      + ccvSpotExcerpt(content, idxs[0], quote) + tail
  }

  // 多处：把目标那一处标出来，其余只报行号（够模型核对，又不啰嗦）
  //
  // 序数从哪来：**客户端刚报上来的**优先（引用正文里已经不写了）；
  // 拿不到才退回看抬头标签（兼容没更新的客户端 / 用户手打的引用）。
  // 两个都没有 → 绝不替模型挑一处，让它把每处摆给用户确认。
  var ordinal = (pin && pin.ordinal > 0) ? pin.ordinal : ref.ordinal

  var head = '· 《' + c.title + '》「' + ccvShortQuote(quote, CCV_SEL_QUOTE_MAX)
    + '」全文共 ' + idxs.length + ' 处'
  if (ordinal > 0 && ordinal <= idxs.length) {
    head += '，**用户要的就是第 ' + ordinal + ' 处**（他划中的是这一处）'
  } else {
    head += '，仅凭行号分不出来'
  }
  head += '：'

  var lines = [head]
  var target = ordinal > 0 && ordinal <= idxs.length ? ordinal - 1 : -1
  for (var k = 0; k < shown.length; k++) {
    var lc = lineColOf(content, shown[k])
    var isTarget = k === target
    lines.push('  ' + (isTarget ? '★第 ' + (k + 1) + ' 处（第 ' + lc.line + ' 行）'
                                : '  第 ' + (k + 1) + ' 处（第 ' + lc.line + ' 行）')
      + '：' + ccvSpotExcerpt(content, shown[k], quote))
  }
  if (idxs.length > shown.length) {
    lines.push('  （后面还有 ' + (idxs.length - shown.length) + ' 处，略）')
  }

  if (target >= 0) {
    lines.push('  → 动这段文字时照上面标 ★ 的那一处改，别的几处不要碰。')
  } else {
    lines.push('  → 分不出用户要哪一处。请把上面每处的上下文摆给用户，让他确认改哪一处，不要自己挑一处改。')
  }
  return lines.join('\n') + tail
}

// ─── 选区编辑区的注入（实施步骤 1：建区 + 绑定 + 注入，先不拼接）──────
// 规格：canvas-docs/话布选区编辑区方案.md 第七节
//
// 为什么必须补语境：AI 只看到那一小段，你说"改成和上面一致"，它没有"上面"。
// 为什么最后那条要求是**硬要求**：AI 的习惯是写"以下是修改后的版本"、加代码块围栏 ——
//   将来拼回原文时那些说明文字就变成文档内容了 ✗（本步不拼接，但约束现在就立好）。
var CCV_SCRATCH_CTX = 60   // 上文/下文各取多少字符

function ccvScratchBlock(area, doc, offset, quoteLen) {
  if (!area) return ''
  var lines = []
  lines.push('· 上面这一段已经开成了**选区编辑区**（它不是给你看的，是给你改的工作台）。')
  lines.push('  改它就用现成的 canvas_write 写这个画布：id = ' + area.id
    + '（现在 v' + area.version + '）。**不要去改主文档**。')
  lines.push('  它现在的内容（原样）：')
  String(area.content || '').split('\n').forEach(function (l) { lines.push('  │ ' + l) })
  if (doc && offset >= 0) {
    var content = String(doc.content || '')
    var before = content.slice(Math.max(0, offset - CCV_SCRATCH_CTX), offset)
    var after = content.slice(offset + (quoteLen || 0), offset + (quoteLen || 0) + CCV_SCRATCH_CTX)
    if (before.replace(/\s/g, '')) lines.push('  上文：…' + before.replace(/\s+/g, ' '))
    if (after.replace(/\s/g, '')) lines.push('  下文：' + after.replace(/\s+/g, ' ') + '…')
  } else {
    lines.push('  （它在原文里的位置没解析出来 —— **别自己猜**，需要定位就问用户）')
  }
  lines.push('  ⚠️ 要求：**只写替换后的内容本身**。不要写"以下是修改后的版本"这类说明，')
  lines.push('     不要加代码块围栏，不要加前后缀 —— 你写的就是要放回原文那一段的东西。')
  return lines.join('\n')
}

// 把最近一条人消息里的引用整体描述出来。没有引用 / 出错 → 空串（= 不注入）。
// ⚠️ 这个函数会被官方**每个 step 调一次**，而且**同步**调。所以：
//   · 全程 try/catch，任何异常都退化成一件事：不注入。
//     （provider 抛错会毁掉整个 prompt 组装 —— 那比不注入严重得多。）
//   · 结果按正文做一次 memo：同一轮里正文没变就直接复用。
//     ⚠️ 键里**必须**带上上报计数和记录条数（见下），不能只看正文 ——
//     同一段原文出现多处时，用户前后两次引用拼出来的正文可以一字不差，
//     只按正文做键就会把第二次挡掉，让模型拿着第一次的序数去改。
var ccvSelCtxMemo = { key: null, val: '' }

// 这一轮认到的引用（注入时留下，拼接时取用）。见 ccvBuildSelContext 里的注释：
// 轮末再解析已经来不及 —— 队列那条消息被 claim 走了，界面那条不带引用 ✗。
var ccvLastTurnRefs = null

function ccvBuildSelContext(context) {
  try {
    var agent = context && context.agent
    var picked = ccvTurnMsg(agent)
    if (!picked) { ccvSelCtxMemo = { key: null, val: '' }; return '' }
    var text = picked.text
    // ⚠️ 键里**必须**带上报计数与记录条数（见下），也带"这是哪条消息"（来源+时间）——
    // 少一个维度就会把"消息换了、内容恰好一样"的两次当成同一次，拿旧序数去改。
    var memoKey = picked.src + '#' + picked.time + '#' + text + '#' + ccvPinSeq + '#' + ccvPins.length
    if (ccvSelCtxMemo.key === memoKey) return ccvSelCtxMemo.val

    var refs = ccvParseRefs(text)
    // 每条引用的 remaining = **从它起**（含自己）还有几条"同一篇 + 同一段原文"的引用。
    // 用途见 ccvPinFind：一条消息里两条文字完全相同的引用，靠它各归各位。
    var remainingOf = []
    for (var a = 0; a < refs.length; a++) {
      var n = 0
      for (var b = a; b < refs.length; b++) {
        if (String(refs[a].quote) === String(refs[b].quote)
          && (refs[a].path || refs[a].title) === (refs[b].path || refs[b].title)) n++
      }
      remainingOf.push(n)
    }
    // 🔴 把这一轮认到的引用**记下来**（2026-10-11 加，拼接要用）。
    //   为什么不能等轮末再解析：轮次一开始，队列那条消息就被 claim 走了
    //   （'agent/inbox/claimed' —— "One message left the inbox inside its open turn"），
    //   轮末只能退回读「界面」那条 —— 而**它不带引用** ✗。
    //
    //   ⚠️⚠️ 覆盖规则是踩出来的（2026-10-11 实测两轮）：
    //     同一轮里本函数会被调多次，而**不同通道读出来的结果不一样** ——
    //       17:50:52 来自「队列」→ 1 条引用 ✓
    //       17:51:11 来自「界面」→ 0 条引用 ✗
    //       17:51:25 来自「界面」（**时间自己往前走了**：17:50:52 → 17:51:11）→ 0 条 ✗
    //     第一版我用"时间相同 = 同一条消息"来判断 —— 失效 ✗（界面那条的时间会变）。
    //     最终规则（不依赖时间，最简单也最稳）：
    //       **只在看到引用时才写缓存** ✓ —— 永远不用"空的"去覆盖"有引用的" ✗
    //     清空交给拼接那边：**每轮结束都清**（包括没有引用的轮次）。
    try {
      if (refs.length) {
        ccvLastTurnRefs = { refs: refs, remaining: remainingOf, text: text, src: picked.src, time: picked.time, at: Date.now() }
      }
    } catch (_) {}
    var blocks = []
    var usedPins = []
    for (var i = 0; i < refs.length && i < 3; i++) {
      var one = ccvDescribeRef(refs[i], usedPins, remainingOf[i])
      if (one) blocks.push(one)
    }
    var out = ''
    if (blocks.length) {
      out = '【话布选区】用户这轮引用了话布里的文字。它**到底在哪一处**已经先替你查好了，'
        + '按下面的位置改就行，不必再问：\n' + blocks.join('\n')
      if (out.length > CCV_SEL_TOTAL_MAX) out = out.slice(0, CCV_SEL_TOTAL_MAX) + '\n（内容过长，已截断）'
    }
    ccvTrace('这一步的消息来自「' + picked.src + '」（' + ccvClock(picked.time) + '），'
      + '认出 ' + refs.length + ' 条引用，注入 ' + blocks.length + ' 条；'
      + '手上上报 ' + ccvPins.length + ' 条')
    ccvSelCtxMemo = { key: memoKey, val: out }
    return out
  } catch (e) {
    try { console.error('[collab-canvas] sel-context failed:', e && e.message) } catch (_) {}
    return ''
  }
}

// ── 五、注册成官方动态上下文 ────────────────────────────────────
// name 必须全局唯一（重名官方直接抛错）；order 只要是个有限数，
// 排在其他上下文（沙箱策略 110 / 审批 115 / 子代理 120）之后。
try {
  var spSel = ctx.get('systemPrompt')
  if (spSel && typeof spSel.context === 'function') {
    spSel.context({
      name: 'collab-canvas-selection',
      order: 160,
      text: ccvBuildSelContext,
    })
    console.log('[collab-canvas]', 'selection context registered')
  }
} catch (e) {
  console.error('[collab-canvas] selection context failed:', e && e.message)
}
// [[CCV-SELCTX-END]]

    // ==================== 14-scratch-splice.js ====================
// ═══ 选区编辑区的拼接（实施步骤 3）══════════════════════════════════
// 规格：canvas-docs/话布选区编辑区方案.md 第六节 + 实施步骤 3
//   · 纯字符串手术：newDoc = doc[0..偏移] + 编辑区内容 + doc[偏移+长度..]
//   · 落成【一个】撤销步骤（走 applyWrite —— 它自己 push 一条历史）
//   · 本步**先不销毁**编辑区（销毁是第 4 步）
//   · **定位不了就报给主人，不猜、不硬拼**（设计稿第九节：不静默兜底）
//
// ═══ 钩子为什么是 agent/turn-stopping ═══════════════════════════════
// 设计稿写的是 "turn/end"，但 DSH 里**没有**叫 turn/end 的事件（查过事件目录）。
// 对应的是 agent/turn-stopping —— 原话 "The turn is about to close: the model owes
// no response"，而且是 **serial 模式**：会被 await ✓ 正好保证"拼完才关这一轮"。
//
// ═══ 目标 = 本轮【引用到的】编辑区（设计稿第八节）═══════════════════
//   1 条引用 → 改 1 个；N 条 → N 个；0 条 → 不拼（普通聊天）。
//   靠的是与「位置主动注入」**同一套配对**（ccvParseRefs + ccvPinFind + scratchForPin）——
//   两边必须一致，否则"注入说的"和"实际拼的"不是同一个地方 ✗（那正是最坏的情况）。
//
// ⚠️ 一个前提：编辑区必须**在同一个宿主进程里**活着。它是内存对象（不落盘 ✗）——
//    重启就没了 ✓ 这是设计要的（一次性）。重启后引用还在、编辑区没了 → 这里查不到
//    就**什么都不做**（不报错、不猜位置）。

// 报给主人看的痕迹（走 ccvTrace，客户端日志里能看到）
// [[CCV-SPLICE-BEGIN]]
function ccvSpliceTrace(m) { try { ccvTrace('[拼接] ' + m) } catch (_) {} }

// 找这一条引用对应的编辑区（配对口径与注入完全一致）
function ccvScratchForRef(ref, used, remaining) {
  // ⚠️ 这里传的是 ref.quote（可能被「」截短），而 ccvPinFind 接受"上报原文的前缀" ✓
  //    —— 所以不需要再做一次变体解析（注入那边做变体是为了在文档里定位 ✗ 这里不用）。
  var pin = ccvPinFind(ref.path, ref.quote, used, remaining)
  if (!pin) return null
  if (used && used.indexOf(pin) < 0) used.push(pin)
  var area = scratchForPin(pin.code)
  return area ? { area: area, pin: pin } : null
}

// 拼一个编辑区。返回 { ok, why } —— why 是给人看的一句话
function ccvSpliceArea(area) {
  try {
    var b = (area && area.scratch) || {}
    var doc = b.docId ? canvases.get(b.docId) : null
    if (!doc) return { ok: false, why: '主文档不在了（可能被删/改名）' }
    if (b.spliced) return { ok: false, why: '这个编辑区已经拼过了' }

    var cur = String(doc.content || '')
    var orig = String(b.origQuote || '')
    var off = (typeof b.offset === 'number') ? b.offset : -1
    var len = (typeof b.length === 'number') ? b.length : orig.length

    // ── 过期校验（设计稿第十一节：版本 → 指纹 → 序数重定位，失败就报）──
    var why = ''
    var at = -1
    if (off >= 0 && off + len <= cur.length && cur.slice(off, off + len) === orig) {
      at = off                                   // ① 原位还在：直接用
    } else if (orig) {
      // ② 原位不在了 → 按「引文 + 序数」重定位（与建区时同一套算法）
      var hits = occIndexes(cur, orig)
      var ord = (typeof b.ordinal === 'number' && b.ordinal > 0) ? b.ordinal : 0
      if (ord > 0 && ord <= hits.length) { at = hits[ord - 1]; why = '原位已变，按序数重定位到第 ' + ord + ' 处' }
      else if (hits.length === 1) { at = hits[0]; why = '原位已变，全文只剩一处，用它' }
      else if (!hits.length) return { ok: false, why: '这段原文在主文档里已经找不到了（引用失效）' }
      else return { ok: false, why: '这段原文出现 ' + hits.length + ' 次、序数也对不上 —— 分不出该改哪一处，**没有拼**' }
    } else {
      return { ok: false, why: '没有原始引文可比对（老编辑区缺这个字段）' }
    }

    var newDoc = cur.slice(0, at) + String(area.content || '') + cur.slice(at + len)
    if (newDoc === cur) return { ok: false, why: '拼完和原文一样（编辑区没改动）' }

    // 落成**一个**撤销步骤：applyWrite 自己 push 一条历史 ✓
    var res = applyWrite(doc, newDoc, 'replace', doc.version, 'ai')
    if (!res || res.conflict) return { ok: false, why: '版本冲突，没拼' }

    b.spliced = true
    b.splicedAt = Date.now()
    b.splicedVersion = res.version
    return { ok: true, why: why || '原位拼入', doc: doc, at: at, len: len, version: res.version }
  } catch (e) {
    return { ok: false, why: '拼接出错：' + ((e && e.message) || e) }
  }
}

// 这一轮结束时把所有"本轮引用到的"编辑区拼回去
//
// ⚠️ 入口**必须留痕**（2026-10-11 补）：处理函数"没事可做时静默返回"✗，
//    于是"钩子没触发"和"触发了但没活干"在日志里**长得一模一样** ✗ ——
//    主人报"根本没改"时我就是卡在这儿分不清是哪种。只记前几次，不刷屏。
var ccvSpliceFires = 0
async function ccvSpliceTurn(payload) {
  try {
    var fresh = ccvSpliceFires < 5
    if (fresh) {
      ccvSpliceFires++
      ccvSpliceTrace('钩子触发第 ' + ccvSpliceFires + ' 次（turn=' + ((payload && payload.turn !== undefined) ? payload.turn : '?') + '）')
    }
    var agent = payload && payload.agent
    // ⚠️ 没有 agent 也要能走：引用优先从**注入时留下的那份**取（见下），
    //    那条路不需要 agent。只有退回"现解析"时才必须有 agent。
    if (!agent && !(ccvLastTurnRefs && ccvLastTurnRefs.refs && ccvLastTurnRefs.refs.length)) {
      if (fresh) ccvSpliceTrace('既没有 agent、也没有注入时留下的引用，跳过')
      return
    }

    // 🔴 引用从**注入时留下的那份**取，不在轮末重新解析（2026-10-11 实测的坑）：
    //   轮次一开始，队列那条消息就被 claim 走了（'agent/inbox/claimed' ——
    //   "One message left the inbox inside its open turn"），轮末 ccvTurnMsg 只能
    //   退回读「界面」那条 —— 而**它不带引用** ✗。
    //   实测：注入看到 1 条引用 ✓ 拼接看到 0 条 ✗，就卡在这儿。
    var refs = []
    var remainingOf = []
    if (ccvLastTurnRefs && ccvLastTurnRefs.refs && ccvLastTurnRefs.refs.length) {
      refs = ccvLastTurnRefs.refs
      remainingOf = ccvLastTurnRefs.remaining || []
      if (fresh) ccvSpliceTrace('用注入时留下的引用 ' + refs.length + ' 条（来自「' + ccvLastTurnRefs.src + '」）')
    } else {
      var picked = ccvTurnMsg(agent)
      if (!picked) { if (fresh) ccvSpliceTrace('取不到本轮的人消息，跳过'); return }
      refs = ccvParseRefs(picked.text)
      if (fresh) ccvSpliceTrace('没有注入时留下的引用，退回现解析：' + refs.length + ' 条')
      // remaining 的口径必须与注入一致（两条一模一样的引用靠它各归各位）
      for (var a = 0; a < refs.length; a++) {
        var n = 0
        for (var b2 = a; b2 < refs.length; b2++) {
          if (String(refs[a].quote) === String(refs[b2].quote)
            && (refs[a].path || refs[a].title) === (refs[b2].path || refs[b2].title)) n++
        }
        remainingOf.push(n)
      }
    }
    // ★ 读出来就立刻清空 —— 无论后面怎么走（早退 / 失败 / 没配上），
    //   这一轮的引用都不该留给下一轮 ✗（否则下一轮没引用时会拿旧引用乱拼 ✗✗）
    try { ccvLastTurnRefs = null } catch (_) {}
    if (!refs.length) { if (fresh) ccvSpliceTrace('本轮没有引用，跳过'); return }

    // 配到了几个编辑区 —— 留一行痕：万一下一环（配对）出问题，一眼能看到 ✗→✓
    if (fresh) {
      var probe = 0
      var probeUsed = []
      for (var pi = 0; pi < refs.length && pi < 3; pi++) {
        if (ccvScratchForRef(refs[pi], probeUsed, remainingOf[pi] || 1)) probe++
      }
      ccvSpliceTrace('引用 ' + refs.length + ' 条，其中配到编辑区 ' + probe + ' 个'
        + (probe ? '' : '（配不上 → 检查 pinCode 绑定）'))
    }

    // ── 先把「引用 ↔ 编辑区」全配好（**配对口径不能乱** ✗）──────────────
    // 配对必须按引用在消息里的顺序做（第 N 条引用 ↔ 第 N 笔上报，见 ccvPinFind ✓），
    // 但**拼接的顺序不能跟着它** —— 见下面的排序。
    var used = []
    var jobs = []
    for (var i = 0; i < refs.length && i < 3; i++) {
      var hit = ccvScratchForRef(refs[i], used, remainingOf[i])
      if (!hit) continue                    // 这一条引用没开过编辑区 → 不拼（普通引用）
      var sb = hit.area.scratch || {}
      jobs.push({
        area: hit.area,
        off: (typeof sb.offset === 'number') ? sb.offset : -1,
        docId: sb.docId || '',
      })
    }

    // ★ 设计稿第 5 步的「串行」（2026-10-11 补）：**同一篇文档里多个编辑区，
    //   按偏移从大到小拼** ✓
    //   为什么必须这样：拼接是"换掉文档 [偏移, 偏移+长度) 那一段"，
    //   先拼**前面**那个会让**后面**那个的偏移整体前移/后移 ✗ ——
    //   接着拼第二个时，"原位那段还在吗"的校验会失败 ✗，然后退回按序数重定位；
    //   而序数是"这段文字第几次出现"——第一个区已经被换掉了，计数跟着变 ✗
    //   → 可能重定位到**错误的**那一处，静默改错地方 ✗✗
    //   从大到小拼就没有这个问题：动后面那一段，不影响前面任何偏移 ✓
    jobs.sort(function (a, b) { return b.off - a.off })

    var tried = 0
    var done = 0
    var failed = []
    for (var j = 0; j < jobs.length; j++) {
      var area = jobs[j].area
      tried++
      var r = ccvSpliceArea(area)
      if (r.ok) {
        done++
        ccvSpliceTrace('拼入《' + (r.doc ? r.doc.title : '?') + '》第 ' + r.at + ' 字处（'
          + r.len + ' 字 → ' + String(area.content || '').length + ' 字），'
          + r.why + '，现在 v' + r.version)
        // ★ 第 4 步：拼接成功 → **立刻销毁**编辑区（设计稿第四节：一次性对象，全自动）
        //   它是内存对象（不落盘 ✓），删掉即消失 ✓ 主人不需要做任何操作 ✓
        //   ⚠️ 只在**成功**时销毁：失败时留着 —— 第九节是"报给主人"，不是"偷偷丢掉证据" ✗
        try {
          canvases.delete(area.id)
          ccvSpliceTrace('编辑区 ' + area.id + ' 已销毁（一次性对象）')
        } catch (_) {}
      } else {
        failed.push(r.why)
        ccvSpliceTrace('没拼：' + r.why + '（编辑区 ' + area.id + ' 留着）')
      }
    }
    // 用掉就清空 —— 现在改成"读出来就清"（见上），这里不再重复。
    // 失败也清：设计稿第九节是"报给主人"，不是"下轮偷偷重试" ✓
    if (!tried) return
    if (failed.length) {
      // ⚠️ 设计稿第九节：**不静默兜底** —— 定位不了就报给主人
      try {
        console.warn('[collab-canvas] 选区编辑区未拼入：' + failed.join('；'))
      } catch (_) {}
    }
    ccvSpliceTrace('本轮结束：引用 ' + refs.length + ' 条，带编辑区 ' + tried + ' 个，拼入 ' + done
      + ' 个' + (failed.length ? '，没拼 ' + failed.length + ' 个' : ''))
  } catch (e) {
    try { console.error('[collab-canvas] scratch splice failed:', e && e.message) } catch (_) {}
  }
}

// 注册成宿主事件监听。
//
// 🔴 为什么注册在 **ctx.root** 而不是插件自己的 ctx（2026-10-11 实测定位）：
//   作用域是一棵树 ——
//        根
//        ├── 插件 ctx（我们的插件挂在 profile 级，是**兄弟分支**）
//        └── 会话 / agent 作用域  ← agent/turn-stopping 从这里派发
//   事件只往上冒到**祖先** ✓，兄弟分支收不到 ✗ —— 所以挂在自己的 ctx 上**一次都不会触发**
//   （实测：注册留痕在 ✓ 但"钩子触发"一行都没有 ✗）。
//   官方那些插件能收到，是因为它们挂在**会话作用域**里（agent preset 内）；我们不是，
//   所以必须显式挂到根上。
//
// 注册处**必须留痕**：主人报"根本没改"时，我分不清
//   ① 跑着的宿主里有没有这个模块（重启了没）
//   ② 有模块、但事件没触发
// 两者表现**一模一样** ✗。留一行痕就一眼分得清。
//
// 两个钩子都挂（重复触发是安全的：编辑区上有 `spliced` 标记，拼过的不会再拼 ✓）：
//   · agent/turn-stopping —— 语义最准（"这一轮就要关了"），serial 模式会被 await ✓
//   · agent/status → idle —— 兜底
//
// 2026-12-13：DSH 0.3 的 cordis 4.2 **移除了 `ctx.root` 属性**（读它会抛
//   `cannot get property "root" without inject`）→ 这段注册直接失败、编辑区拼接全哑。
//   改成 `ctx[Symbol.for('cordis.root')]`，旧写法留作兜底（包 try）。
function ccvRootCtx2(c) {
  try {
    if (c && typeof Symbol === 'function') {
      var sym = Symbol.for('cordis.root')
      if (sym && c[sym]) return c[sym]
    }
  } catch (_) {}
  try { if (c && c.root) return c.root } catch (_) {}
  return c
}
try {
  var evCtx = ccvRootCtx2(ctx)
  var onRoot = !!(evCtx && evCtx !== ctx)
  if (evCtx && typeof evCtx.on === 'function') {
    // ★ 主力：官方的**持久事件流**（post-commit），turn/end 是轮末的权威信号。
    //   抄的是官方插件 dsh-workspace-changes 的写法（它干的正是"一轮结束后收尾"）。
    //   为什么它比 agent/turn-stopping 可靠：
    //     · 它是**持久**事件 —— 不依赖收件箱那条消息还在不在（那条会被 claim 走 ✗）
    //     · 它带 turn 号 —— 出问题时能对着会话日志查
    evCtx.on('session/event', function (session, event) {
      try {
        if (!event || event.type !== 'turn/end') return
        var turn = (event.data && event.data.turn !== undefined) ? event.data.turn : '?'
        if (ccvSpliceFires < 5) ccvSpliceTrace('session/event: turn/end（turn=' + turn + '）→ 触发拼接')
        return ccvSpliceTurn({ session: session, turn: turn, fromSessionEvent: true })
      } catch (_) {}
    })
    // 次选：agent 侧那两个（语义也准，但实测依赖收件箱/作用域，容易哑火）
    evCtx.on('agent/turn-stopping', ccvSpliceTurn)
    evCtx.on('agent/status', function (payload) {
      try {
        if (payload && payload.status === 'idle') return ccvSpliceTurn(payload)
      } catch (_) {}
    })
    ccvSpliceTrace('已注册（挂到 ' + (onRoot ? 'ctx.root ✓' : '插件自己的 ctx ✗ 收不到 agent 事件')
      + '；主力 session/event:turn/end + 次选 agent/turn-stopping、agent/status:idle）—— 模块已加载')
    console.log('[collab-canvas]', 'scratch splice registered on ' + (onRoot ? 'ctx.root' : 'own ctx'))
  } else {
    ccvSpliceTrace('没注册上：ctx.on 不可用')
    console.error('[collab-canvas] ctx.on 不可用，编辑区拼接没注册上')
  }
} catch (e) {
  ccvSpliceTrace('注册失败：' + ((e && e.message) || e))
  console.error('[collab-canvas] scratch splice register failed:', e && e.message)
}
// [[CCV-SPLICE-END]]

    // ==================== 99-boot.js ====================
// 启动引导：恢复持久化状态 + 注册 HTTP 端点
;(async function () {
  await restore()
  console.log('[collab-canvas]', 'host half ready, docsDir =', docsDir())

  // 注册画布 HTTP 端点
  try {
    const webServer = ctx.get('webServer')
    if (webServer) {
      initCanvasHttpEndpoints(ctx, webServer)
      initCanvasExtraEndpoints(ctx, webServer)   // 11-canvas-extras.js：拖拽/登记表/模块服务
    } else {
      console.warn('[collab-canvas]', 'webServer 服务未找到，跳过')
    }
  } catch (e) {
    console.error('[collab-canvas]', '初始化失败:', e && e.message)
  }
})()
}

function __ccv_feature_ui_canvas__(ctx, k) {

    // ==================== 00-bind.js ====================
// UI 话布与共享内核之间唯一的缝：只取内核的路径与 HTTP 辅助
//   铁律：本功能不得使用文档侧的任何状态或写盘函数（守卫会检查）
//   2026-11-30 审查：原来这里还绑了一个 docsDir，但**全功能一次都没用过** ——
//     未使用的缝等于"邀请别人来跨侧取路径"，已删除（守卫会盯着不许再加回来）
const uiProjectsDir = k.paths.uiProjectsDir   // v2：<workspace>/ui-projects（JSON 项目/页面）
const { httpJson, httpError, httpReadJson } = k.http

    // ==================== 10-save.js ====================
// ── UI 话布 · 保存版本指纹 rev（控制端与服务端必须同算法）──────────────
  //   rev = "<字符数>-<djb2 哈希 8 位十六进制>"，例："12043-3fa9c1b2"
  //   · 字符数取 JS 字符串 .length（UTF-16 码元数）—— Node 与浏览器**同口径**；
  //     ⚠️ 不要用 Buffer.byteLength/utf8 字节数：两端对非 BMP 字符的算法不同 ✗
  //   · 哈希逐码元混入（h = h*33 + charCodeAt(i)，按 int32 截断），不碰编码 →
  //     同一份文本在两端算出的 rev 必然相同
  //   · 客户端首屏没 rev 时：直接用 /api/canvas/ui/docs 返回的 rev（推荐），
  //     或按上面两行自己算；之后一律把服务端返回的 rev 原样回传 ✓
  function uiSaveRev(md) {
    const s = String(md == null ? '' : md)
    let h = 5381
    for (let i = 0; i < s.length; i++) h = (((h << 5) + h + s.charCodeAt(i)) | 0)
    return s.length + '-' + ('0000000' + (h >>> 0).toString(16)).slice(-8)
  }
  // 原子写：同目录 tmp → fsync → rename（rename 替换是原子的，读者看不到半截文件）
  //   失败一定清掉 tmp —— 否则 canvas-docs 里会攒 .tmp-* 垃圾（还会被登记表索引到）
  function uiSaveWriteAtomic(full, text) {
    const tmp = path.join(path.dirname(full),
      path.basename(full) + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 8))
    let fd = null
    try {
      fd = nodefs.openSync(tmp, 'w')
      nodefs.writeFileSync(fd, text, 'utf8')
      // 先 fsync 再改名：否则掉电后可能留下"名字已换、内容没落盘"的文件
      try { nodefs.fsyncSync(fd) } catch (e) { console.error('[collab-canvas] ui-save fsync 失败（继续）:', e && e.message) }
      nodefs.closeSync(fd)
      fd = null
      nodefs.renameSync(tmp, full)
    } catch (e) {
      if (fd !== null) { try { nodefs.closeSync(fd) } catch (_) {} }
      try { if (nodefs.existsSync(tmp)) nodefs.unlinkSync(tmp) } catch (_) {}
      throw e
    }
  }
  // 覆盖前备份：<画布目录>/.ui-save-backup/<name>.<YYYYMMDDTHHmmssSSS>.bak，只留最近 5 份
  //   失败**不影响保存**（少一层后悔药 ≠ 不能存），只留一行日志
  const UI_BACKUP_DIR = '.ui-save-backup'
  const UI_BACKUP_KEEP = 5
  function uiSaveBackup(full, oldText) {
    try {
      const dir = path.join(path.dirname(full), UI_BACKUP_DIR)
      nodefs.mkdirSync(dir, { recursive: true })
      const base = path.basename(full)
      const pad = function (n, w) { return String(n).padStart(w || 2, '0') }
      const d = new Date()
      const stamp = '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate())
        + 'T' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + pad(d.getMilliseconds(), 3)
      let file = path.join(dir, base + '.' + stamp + '.bak')
      // 同一毫秒内连存两次：加序号，别让后一份把前一份盖掉（会少一层后悔药）
      for (let n = 1; nodefs.existsSync(file) && n < 100; n++) file = path.join(dir, base + '.' + stamp + '-' + n + '.bak')
      nodefs.writeFileSync(file, oldText, 'utf8')
      // 清理：文件名里时间戳定宽 → 字典序就是时间序，从最旧开始删
      //   匹配串要连 base 一起转义再匹配 ✗ 否则「a.md」的清理会把「a.md.md.*.bak」也算进来
      const re = new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.\\d{8}T\\d{9}(-\\d+)?\\.bak$')
      let baks = []
      try { baks = nodefs.readdirSync(dir).filter(function (f) { return re.test(f) }).sort() } catch (_) {}
      for (let i = 0; i < baks.length - UI_BACKUP_KEEP; i++) {
        try { nodefs.unlinkSync(path.join(dir, baks[i])) } catch (_) {}
      }
    } catch (e) {
      console.error('[collab-canvas] ui-save 备份失败（不影响保存）:', e && e.message)
    }
  }

    // ==================== 15-project-name.js ====================
// 2026-11-26：v1 的 20-projects.js 已删除，但 40-store.js 仍在用项目名校验 → 把它搬进来
//   （行为与 v1 完全一致：非空、≤60、不含 .. / 路径分隔符 / 控制字符 / Windows 非法字符、
//     不以点开头、不以点或空格结尾、非 Windows 保留设备名；返回 '' = 合法，否则给用户看的原因）

const UI_PROJECT_NAME_MAX = 60
const UI_PROJECT_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

function uiProjectNameError(name) {
  const s = String(name == null ? '' : name)
  if (!s) return '项目名不能为空'
  if (s.length > UI_PROJECT_NAME_MAX) return '项目名太长（最多 ' + UI_PROJECT_NAME_MAX + ' 个字符）'
  if (s.indexOf('..') >= 0) return '项目名不能包含 ..'
  if (s.indexOf('/') >= 0 || s.indexOf('\\') >= 0) return '项目名不能包含路径分隔符（/ 或 \\）'
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 32 || (c >= 127 && c < 160)) return '项目名不能包含控制字符'
  }
  if (/[<>:"|?*]/.test(s)) return '项目名不能包含 Windows 非法字符（< > : " | ? *）'
  if (s.charAt(0) === '.') return '项目名不能以点开头'
  const last = s.charAt(s.length - 1)
  if (last === '.' || last === ' ') return '项目名不能以点或空格结尾'
  if (UI_PROJECT_RESERVED_RE.test(s)) return '项目名不能使用 Windows 保留名（CON/PRN/AUX/NUL/COM1-9/LPT1-9）'
  return ''
}

    // ==================== 40-store.js ====================
// ── UI 话布 v2 · 宿主数据层（2026-11-25）────────────────────────────────
  //   规范唯一真源：docs/UI-V2-DATA.md
  //   存储：<workspace>/ui-projects/<项目名>/
  //           project.json                 项目元数据 + 页面顺序 order
  //           pages/<pageId>.json          一页一个文件（整页 JSON）
  //           .backup/<pageId>.<ts>.json   每次写盘前的旧版本（保留最近 5 份）
  //
  //   为什么单独挂 /api/canvas/ui/v2：v1（md 版）的 /projects、/project 还在跑，
  //   而 dsh-host-webserver 对重复 exact 路由直接 throw —— v2 单独一棵树，新老并存，
  //   v1 的代码与语义一个字节都不动 ✓
  //
  //   写盘三件套（与 v1 /save 同源，直接复用 10-save.js 的函数，不另写一套）：
  //     · rev      = uiSaveRev(文件文本)      —— 两端同算法；客户端拿它当 baseRev
  //     · 原子写   = uiSaveWriteAtomic        —— 同目录 tmp + fsync + rename
  //     · 覆盖备份 = .backup/<id>.<ts>.json   —— 写前复制旧内容，只留最近 5 份
  //   ⚠️ 校验**前置**：字段/类型/规模/路径任一不合法 → 400 {ok,error,path}，不落半截数据。
  //
  //   解耦：只用 00-bind.js 给出的 k.paths.uiProjectsDir 与 k.http，不碰文档侧任何状态 ✓

  const UI_STORE_BASE = '/api/canvas/ui/v2'
  const UI_STORE_VERSION = 2
  const UI_STORE_BACKUP_DIR = '.backup'
  const UI_STORE_BACKUP_KEEP = 5
  const UI_STORE_DEFAULT_SIZE = [400, 900]
  const UI_STORE_PLATFORMS = ['web', 'ios', 'android']
  const UI_STORE_PAPERS = ['light', 'dark']
  const UI_STORE_MAX_NODES = 2000
  const UI_STORE_MAX_DEPTH = 20
  const UI_STORE_NAME_MAX = 80
  // ★ v6（docs/UI-V2-FIELDS-V6.md §2）：节点的图层名（name）上限 40 字（frame 沿用 80，语义不变）
  const UI_STORE_NODE_NAME_MAX = 40
  const UI_STORE_PAGE_ID_RE = /^p-[0-9a-z]{4,16}$/
  const UI_STORE_PROJECT_ID_RE = /^[A-Za-z0-9_\-\u3400-\u9FFF]{1,64}$/
  const UI_STORE_NODE_ID_RE = /^[A-Za-z0-9_\-\u3400-\u9FFF]{1,64}$/
  const UI_STORE_SIZES_MIN = 8
  const UI_STORE_SIZES_MAX = 4000
  // ★ v8（docs/UI-V2-FIELDS-V8.md §2）：页级初始状态 page.state 的上限
  //   { 组名: 字符串值 }，最多 50 组，键 / 值都 ≤40 字（非字符串 400 点名）
  const UI_STORE_STATE_MAX = 50
  const UI_STORE_STATE_TEXT_MAX = 40

  // 控件类型（与 lib/ui/ui-canvas.js 同源）
  const UI_STORE_TYPES = {
    col: 1, row: 1, card: 1, list: 1, frame: 1,
    text: 1, button: 1, input: 1, image: 1, icon: 1,
    divider: 1, switch: 1, badge: 1, avatar: 1,
  }
  // 通用字段（契约 §3：任何控件都可以有）
  //   ★ v4（docs/UI-V2-FIELDS-V4.md §1/§7）：x / y / w / h 对**任何节点**都合法
  //     —— 写盘必须放行（渲染器 lib/ui/ui-canvas.js 已支持）；
  //        frame 的 w/h 仍是**必填**（下面的 uiStoreValidateNode 先拦）
  //   ★ v6（docs/UI-V2-FIELDS-V6.md §1/§2）：name / opacity / backdropBlur / hover / active /
  //     bgGradient 对**任何节点**都合法（与渲染器 UNIVERSAL 逐字一致）
  const UI_STORE_UNIVERSAL = { id: 1, hidden: 1, pin: 1, on: 1, x: 1, y: 1, w: 1, h: 1,
    name: 1, opacity: 1, backdropBlur: 1, hover: 1, active: 1, bgGradient: 1 }
  // 每个控件**真正读**的字段（逐条与 lib/ui/ui-canvas.js 的 FIELDS_BY_TYPE 一致；
  //   tools/test-ui-v2-store.cjs 会深比较两份表，哪天一边加了字段另一边没加 → 测试红）
  //   ⚠️ 键顺序也必须一致（K 段用 JSON.stringify 深比较）
  const UI_STORE_FIELDS_BY_TYPE = {
    col: { gap: 1, pad: 1, align: 1, justify: 1, wrap: 1, bg: 1, radius: 1, borderRadius: 1, flex: 1, shadow: 1, borderWidth: 1, borderColor: 1, overflow: 1 , group: 1, value: 1, when: 1 },
    row: { gap: 1, pad: 1, align: 1, justify: 1, wrap: 1, bg: 1, radius: 1, borderRadius: 1, flex: 1, shadow: 1, borderWidth: 1, borderColor: 1, overflow: 1 , group: 1, value: 1, when: 1 },
    card: { gap: 1, pad: 1, align: 1, justify: 1, wrap: 1, bg: 1, radius: 1, borderRadius: 1, flex: 1, shadow: 1, borderWidth: 1, borderColor: 1, overflow: 1 , group: 1, value: 1, when: 1 },
    list: { items: 1, template: 1, times: 1, gap: 1, overflow: 1 , group: 1, value: 1, when: 1 },
    text: { text: 1, role: 1, size: 1, weight: 1, fontSize: 1, fontWeight: 1, color: 1, align: 1, letterSpacing: 1, lineHeight: 1, writingMode: 1, rotate: 1, underline: 1, textDecoration: 1, underlineColor: 1, underlineThickness: 1 , group: 1, value: 1, when: 1 },
    button: { text: 1, variant: 1, full: 1, disabled: 1, bg: 1, fg: 1, color: 1, fontSize: 1, fontWeight: 1, letterSpacing: 1, lineHeight: 1, writingMode: 1, radius: 1, borderRadius: 1, shadow: 1, borderWidth: 1, borderColor: 1 , group: 1, value: 1, when: 1 },
    input: { label: 1, hint: 1, value: 1, secure: 1, multiline: 1 , group: 1, when: 1 },
    image: { src: 1, ratio: 1, alt: 1, radius: 1, borderRadius: 1, fit: 1 , group: 1, value: 1, when: 1 },
    icon: { name: 1, size: 1, color: 1 , group: 1, value: 1, when: 1 },
    divider: { inset: 1, color: 1, thickness: 1, borderWidth: 1 , group: 1, value: 1, when: 1 },
    switch: { label: 1, on: 1 , group: 1, value: 1, when: 1 },
    badge: { text: 1, size: 1, fontSize: 1, bg: 1, color: 1, radius: 1, borderRadius: 1 , group: 1, value: 1, when: 1 },
    avatar: { src: 1, alt: 1, text: 1, size: 1 , group: 1, value: 1, when: 1 },
    frame: { name: 1, w: 1, h: 1, radius: 1, borderRadius: 1, bg: 1, shadow: 1, pad: 1, gap: 1, overflow: 1, borderWidth: 1, borderColor: 1 , group: 1, value: 1, when: 1 },
  }
  // 字段 → 值类型（每个白名单字段都必须在这里有一行；漏了会被校验器点名）
  const UI_STORE_FIELD_KIND = {
    id: 'id', hidden: 'boolean', pin: 'pin', on: 'on', group: 'string', value: 'string', when: 'string',
    gap: 'number', pad: 'number', align: 'string', justify: 'string',
    wrap: 'boolean', bg: 'string', radius: 'number', flex: 'number',
    items: 'items', template: 'node', times: 'number',
    text: 'string', role: 'role', size: 'number', weight: 'number', color: 'string',
    variant: 'variant', full: 'boolean', disabled: 'boolean',
    label: 'string', hint: 'string', value: 'string', secure: 'boolean', multiline: 'boolean',
    src: 'string', ratio: 'number', alt: 'string',
    name: 'name',
    inset: 'number',
    // ── v3（docs/UI-V2-FIELDS-V3.md）──
    shadow: 'shadow',            // 枚举 none / sm / md / lg（v6 增 soft / medium / strong）+ 任意 CSS 字符串
    borderWidth: 'length',       // 非负 px（0 = 无边框）
    borderColor: 'string',
    fg: 'string',
    letterSpacing: 'number',     // 可为负
    lineHeight: 'positive',      // < 4 当倍数，否则 px
    writingMode: 'writingMode',  // 枚举 vertical / vertical-rl（v6）
    rotate: 'number',            // deg
    thickness: 'length',
    w: 'frameSize',              // 固定宽（8–4000 整数）；frame 必填，其它类型可选
    h: 'frameSize',              // 固定高（同上）
    overflow: 'overflow',        // 枚举 hidden / visible / auto
    // ── v4（docs/UI-V2-FIELDS-V4.md）──
    x: 'number',                 // 绝对定位 left（px，可负）
    y: 'number',                 // 绝对定位 top（px，可负）
    fit: 'fit',                  // image 的 object-fit 枚举
    // ── v6（docs/UI-V2-FIELDS-V6.md §1）──
    opacity: 'opacity',          // 0–1
    backdropBlur: 'backdrop',    // 非负 px（backdrop-filter: blur）
    hover: 'hover',              // {bg?, color?, lift?}
    active: 'active',            // {bg?, color?}
    bgGradient: 'gradient',      // {from, to, angle?}
    fontSize: 'positive',        // text.size 的别名（> 0）
    fontWeight: 'number',        // text.weight 的别名
    // ── v7（docs/UI-V2-FIELDS-V7.md §2.2）──
    borderRadius: 'number',      // radius 的全局别名（同时存在时 radius 优先）
    // ── v8（docs/UI-V2-FIELDS-V8.md §1）──
    underline: 'boolean',        // 文字下划线（最简写法；是 textDecoration 的别名）
    textDecoration: 'string',    // 与 CSS 同名；写了它就压过 underline
    underlineColor: 'string',    // → text-decoration-color
    underlineThickness: 'length' // px（非负）→ text-decoration-thickness
  }
  // ★ v3：新枚举的唯一真源（契约 §5 点名 shadow / writingMode / overflow 必须收口到这里）
  //   键名 = 值类型名（uiStoreValidateField 的 kind 直接查这张表）
  //   ⚠️ 与 lib/ui/ui-canvas.js 的 ENUMS 同名同值（test-ui-v2-store 深比较）
  //   ★ v4：fit（image 的 object-fit）；shadow 另允许数字 0/1/2/3（见 uiStoreValidateField）
  //   ★ v6（docs/UI-V2-FIELDS-V6.md §1）：shadow 增 soft / medium / strong；
  //     writingMode 增 vertical-rl（与 vertical 等价）
  const UI_STORE_ENUMS = {
    shadow: ['none', 'sm', 'md', 'lg', 'soft', 'medium', 'strong'],
    writingMode: ['vertical', 'vertical-rl'],
    overflow: ['hidden', 'visible', 'auto'],
    fit: ['cover', 'contain', 'fill'],
  }
  // 枚举值（与渲染器 / v1 setProp 同一套，避免"写得进去、渲染不认"）
  const UI_STORE_ROLES = { h1: 1, h2: 1, h3: 1, title: 1, subtitle: 1, body: 1, caption: 1, hint: 1 }
  const UI_STORE_VARIANTS = ['primary', 'ghost', 'danger']
  // 图标集：与 lib/ui/ui-canvas.js 的 ICONS 逐字一致（v3：20 → 59；契约 §4 的名单是唯一真源）
  const UI_STORE_ICONS = ['user', 'mail', 'lock', 'search', 'plus', 'check', 'close',
    'arrow-left', 'arrow-right', 'home', 'list', 'settings', 'bell',
    'heart', 'star', 'more', 'edit', 'trash', 'download', 'image',
    // —— v3 新增 39 个 ——
    'copy', 'qrcode', 'refresh', 'power', 'link', 'link-off', 'wifi', 'wifi-off', 'globe', 'shield', 'server',
    'cloud', 'database', 'terminal', 'code', 'calendar', 'clock', 'play', 'pause', 'stop', 'microphone',
    'camera', 'upload', 'share', 'filter', 'sort', 'grid', 'layers', 'eye', 'eye-off', 'info', 'alert', 'help',
    'chevron-left', 'chevron-right', 'chevron-up', 'chevron-down', 'menu', 'dots-vertical']
  // frame（画板）的固定尺寸边界（契约 §3：w/h 必填，8–4000）
  const UI_STORE_FRAME_SIZE_MIN = UI_STORE_SIZES_MIN
  const UI_STORE_FRAME_SIZE_MAX = UI_STORE_SIZES_MAX
  const UI_STORE_PIN_KEYS = ['left', 'right', 'top', 'bottom', 'cx', 'cy', 'w', 'h']

  // ── 小工具 ────────────────────────────────────────────────────────────
  function uiStorePad(n, w) { return String(n).padStart(w || 2, '0') }
  function uiStoreNow() {
    const d = new Date()
    const off = -d.getTimezoneOffset()
    const sign = off >= 0 ? '+' : '-'
    const abs = Math.abs(off)
    return '' + d.getFullYear() + '-' + uiStorePad(d.getMonth() + 1) + '-' + uiStorePad(d.getDate())
      + 'T' + uiStorePad(d.getHours()) + ':' + uiStorePad(d.getMinutes()) + ':' + uiStorePad(d.getSeconds())
      + '.' + uiStorePad(d.getMilliseconds(), 3)
      + sign + uiStorePad(Math.floor(abs / 60)) + ':' + uiStorePad(abs % 60)
  }
  // 备份文件名里的时间戳：定宽 + 字典序=时间序（与 v1 uiSaveBackup 同一格式）
  function uiStoreStamp() {
    const d = new Date()
    return '' + d.getFullYear() + uiStorePad(d.getMonth() + 1) + uiStorePad(d.getDate())
      + 'T' + uiStorePad(d.getHours()) + uiStorePad(d.getMinutes()) + uiStorePad(d.getSeconds())
      + uiStorePad(d.getMilliseconds(), 3)
  }
  function uiStoreErr(error, pathStr) {
    const out = { ok: false, error: error }
    if (pathStr) out.path = pathStr
    return out
  }
  function uiStorePlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v) }
  function uiStoreHas(map, key) { return !!map && Object.prototype.hasOwnProperty.call(map, key) }
  function uiStoreSizeOk(v) {
    return Array.isArray(v) && v.length === 2
      && Number.isInteger(v[0]) && Number.isInteger(v[1])
      && v[0] >= UI_STORE_SIZES_MIN && v[0] <= UI_STORE_SIZES_MAX
      && v[1] >= UI_STORE_SIZES_MIN && v[1] <= UI_STORE_SIZES_MAX
  }
  function uiStorePageIdOk(id) { return typeof id === 'string' && UI_STORE_PAGE_ID_RE.test(id) }
  function uiStoreProjectIdOk(id) { return typeof id === 'string' && UI_STORE_PROJECT_ID_RE.test(id) }
  function uiStoreNodeIdOk(id) { return typeof id === 'string' && UI_STORE_NODE_ID_RE.test(id) }
  function uiStoreBase36(len) {
    let s = ''
    while (s.length < len) s += Math.random().toString(36).slice(2)
    return s.slice(0, len)
  }

  // ── 路径：先校验再拼，最后再用 resolve+前缀双保险（就算校验漏了也出不了 ui-projects）──
  function uiStoreRoot() { return String(uiProjectsDir()) }
  function uiStoreProjectDir(project) { return path.join(uiStoreRoot(), project) }
  function uiStorePagesDir(project) { return path.join(uiStoreProjectDir(project), 'pages') }
  function uiStoreProjectFile(project) { return path.join(uiStoreProjectDir(project), 'project.json') }
  function uiStorePageFile(project, id) { return path.join(uiStorePagesDir(project), id + '.json') }
  function uiStoreInside(full) {
    const rootRes = path.resolve(uiStoreRoot())
    const fullRes = path.resolve(full)
    if (fullRes === rootRes) return false
    const prefix = rootRes.replace(/[\\/]+$/, '') + path.sep
    if (fullRes.indexOf(prefix) !== 0) return false
    const rel = path.relative(rootRes, fullRes)
    return !!rel && rel.indexOf('..') !== 0 && !path.isAbsolute(rel)
  }

  // ══ 校验：页面 / 节点 / 字段（写盘前必过）════════════════════════════════
  //   path 一律用「root.children[2].gap」这种可读路径回给调用方（规范 §校验 5）
  // ★ v8（docs/UI-V2-FIELDS-V8.md §2）：页级初始状态 page.state = { 组名: 字符串值 }
  //   · 只收普通对象；最多 50 组；键 / 值都 ≤40 字；值必须是字符串（非字符串 400 点名）
  //   · 写盘 / 读回原样保留（键顺序不变）；不进节点白名单（它是页面字段，不是节点字段）
  function uiStoreValidateState(state) {
    if (!uiStorePlainObject(state)) {
      return uiStoreErr('页面 state 必须是对象 {组名: 字符串值}（收到：' + JSON.stringify(state) + '）', 'state')
    }
    const keys = Object.keys(state)
    if (keys.length > UI_STORE_STATE_MAX) {
      return uiStoreErr('页面 state 最多 ' + UI_STORE_STATE_MAX + ' 组（收到 ' + keys.length + ' 组）', 'state')
    }
    const out = {}
    for (const g of keys) {
      const p = g ? 'state.' + g : 'state'
      if (!g) return uiStoreErr('页面 state 的组名不能为空', p)
      if (g.length > UI_STORE_STATE_TEXT_MAX) {
        return uiStoreErr('页面 state 的组名太长（最多 ' + UI_STORE_STATE_TEXT_MAX + ' 个字符，收到 ' + g.length + ' 个）：' + g, p)
      }
      if (/[\u0000-\u001f\u007f-\u009f]/.test(g)) return uiStoreErr('页面 state 的组名不能包含控制字符', p)
      const v = state[g]
      if (typeof v !== 'string') {
        return uiStoreErr('页面 ' + p + ' 必须是字符串（收到：' + JSON.stringify(v) + '）', p)
      }
      if (v.length > UI_STORE_STATE_TEXT_MAX) {
        return uiStoreErr('页面 ' + p + ' 太长（最多 ' + UI_STORE_STATE_TEXT_MAX + ' 个字符，收到 ' + v.length + ' 个）', p)
      }
      out[g] = v
    }
    return { ok: true, value: out }
  }

  function uiStoreValidatePage(page, lenient) {
    if (!uiStorePlainObject(page)) return uiStoreErr('页面必须是 JSON 对象', 'page')
    if (page.version !== UI_STORE_VERSION) return uiStoreErr('页面 version 必须是 2', 'version')
    if (!uiStorePageIdOk(page.id)) return uiStoreErr('页面 id 不合法（应为 p- + 4~16 位小写 base36）', 'id')
    const name = typeof page.name === 'string' ? page.name.trim() : ''
    if (!name) return uiStoreErr('页面 name 不能为空', 'name')
    if (name.length > UI_STORE_NAME_MAX) return uiStoreErr('页面 name 太长（最多 ' + UI_STORE_NAME_MAX + ' 个字符）', 'name')
    if (/[\u0000-\u001f\u007f-\u009f]/.test(name)) return uiStoreErr('页面 name 不能包含控制字符', 'name')
    page.name = name
    if (page.size === undefined) page.size = null
    if (!(page.size === null || uiStoreSizeOk(page.size))) {
      return uiStoreErr('页面 size 必须是 null 或 [宽, 高] 两个 8–4000 的整数', 'size')
    }
    if (page.platform === undefined) page.platform = null
    if (!(page.platform === null || UI_STORE_PLATFORMS.indexOf(page.platform) >= 0)) {
      return uiStoreErr('页面 platform 必须是 null / web / ios / android', 'platform')
    }
    if (page.paper === undefined) page.paper = 'light'
    if (UI_STORE_PAPERS.indexOf(page.paper) < 0) return uiStoreErr('页面 paper 只能是 light / dark', 'paper')
    if (page.notes === undefined) page.notes = []
    if (!Array.isArray(page.notes) || page.notes.some(function (n) { return typeof n !== 'string' })) {
      return uiStoreErr('页面 notes 必须是字符串数组', 'notes')
    }
    if (typeof page.createdAt !== 'string' || !page.createdAt) page.createdAt = uiStoreNow()
    if (typeof page.updatedAt !== 'string' || !page.updatedAt) page.updatedAt = page.createdAt
    if (!page.root) return uiStoreErr('缺 root（节点树）', 'root')
    // lenient 只用于**读**（GET/清单/导出/删除）：老 md 迁移过来的页面可能带渲染器不认的
    //   历史字段（如 input.placeholder / button.variants）——读要能看见，才谈得上修；
    //   写（patch/replace/rename）一律走严格校验，规范说「写盘时拒绝」✓
    if (lenient) {
      const lr = uiStoreValidateNodeLoose(page.root, 'root', 0, { count: 0 })
      if (!lr.ok) return lr
      return { ok: true, page: page, nodes: 0 }
    }
    // 文件级字段白名单：规范里没有的顶层字段一律拒（不再静默丢弃）
    const topOk = {
      version: 1, id: 1, name: 1, size: 1, platform: 1, paper: 1,
      notes: 1, root: 1, createdAt: 1, updatedAt: 1,
      // ★ v8（docs/UI-V2-FIELDS-V8.md §2）：页级初始状态（可选）
      state: 1,
    }
    for (const key of Object.keys(page)) {
      if (!uiStoreHas(topOk, key)) return uiStoreErr('未知页面字段 "' + key + '"', key)
    }
    // ★ v8：state 只做页面级校验（不进节点白名单）；写盘时原样保留键顺序
    if (page.state !== undefined) {
      const sv = uiStoreValidateState(page.state)
      if (!sv.ok) return sv
      if (sv.value === undefined) delete page.state
      else page.state = sv.value
    }
    if (!page.root) return uiStoreErr('缺 root（节点树）', 'root')
    const st = { ids: new Set(), count: 0 }
    const r = uiStoreValidateNode(page.root, 'root', 0, st)
    if (!r.ok) return r
    return { ok: true, page: page, nodes: st.count }
  }

  // 宽松结构校验（README：只用于读）：不查字段白名单/值类型/id 唯一，
  //   只保证节点树能安全遍历（对象、children 是数组、深度/节点数不失控）。
  function uiStoreValidateNodeLoose(node, p, depth, st) {
    if (depth > UI_STORE_MAX_DEPTH) return uiStoreErr('节点深度超过 ' + UI_STORE_MAX_DEPTH + ' 层', p)
    if (!uiStorePlainObject(node)) return uiStoreErr('节点必须是 JSON 对象', p)
    st.count++
    if (st.count > UI_STORE_MAX_NODES) return uiStoreErr('节点数超过 ' + UI_STORE_MAX_NODES + ' 个', p)
    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) return uiStoreErr('children 必须是数组', p + '.children')
      for (let i = 0; i < node.children.length; i++) {
        const r = uiStoreValidateNodeLoose(node.children[i], p + '.children[' + i + ']', depth + 1, st)
        if (!r.ok) return r
      }
    }
    if (node.template !== undefined) {
      const r = uiStoreValidateNodeLoose(node.template, p + '.template', depth + 1, st)
      if (!r.ok) return r
    }
    return { ok: true }
  }

  function uiStoreValidateNode(node, p, depth, st) {
    if (depth > UI_STORE_MAX_DEPTH) return uiStoreErr('节点深度超过 ' + UI_STORE_MAX_DEPTH + ' 层', p)
    if (!uiStorePlainObject(node)) return uiStoreErr('节点必须是 JSON 对象', p)
    st.count++
    if (st.count > UI_STORE_MAX_NODES) return uiStoreErr('节点数超过 ' + UI_STORE_MAX_NODES + ' 个', p)
    const type = node.type
    if (typeof type !== 'string' || !uiStoreHas(UI_STORE_TYPES, type)) {
      return uiStoreErr('未知控件类型 "' + String(node.type) + '"（可用：' + Object.keys(UI_STORE_TYPES).join(' / ') + '）', p + '.type')
    }
    // ★ v3：frame（画板）的固定尺寸 **必填**（契约 §3：w/h 必填 8–4000，超出部分裁剪）
    //   缺一端就拒 —— 「画板没尺寸」= 布局塌掉，不能静默给个默认值 ✗
    if (type === 'frame') {
      if (node.w === undefined || node.w === null || node.w === '') {
        return uiStoreErr('画板 frame 必须写 w（' + UI_STORE_FRAME_SIZE_MIN + '–' + UI_STORE_FRAME_SIZE_MAX + ' 的整数）', p + '.w')
      }
      if (node.h === undefined || node.h === null || node.h === '') {
        return uiStoreErr('画板 frame 必须写 h（' + UI_STORE_FRAME_SIZE_MIN + '–' + UI_STORE_FRAME_SIZE_MAX + ' 的整数）', p + '.h')
      }
    }
    // id：缺则按路径自动生成（规范 §校验 2）；有则必须唯一
    if (node.id === undefined || node.id === null || node.id === '') {
      node.id = uiStoreGenNodeId(p, st)
    }
    if (!uiStoreNodeIdOk(node.id)) {
      return uiStoreErr('节点 id 不合法（1–64 位字母/数字/下划线/减号/中文，不能含点、括号、路径分隔符）', p + '.id')
    }
    if (st.ids.has(node.id)) return uiStoreErr('节点 id 重复："' + node.id + '"', p + '.id')
    st.ids.add(node.id)
    // 字段级：白名单 + 值类型
    for (const key of Object.keys(node)) {
      if (key === 'type' || key === 'id' || key === 'children') continue
      if (key === 'template') {
        if (type === 'list') continue           // list 的模板节点在下面单独递归校验
        return uiStoreErr('控件 ' + type + ' 不支持字段 "template"', p + '.template')
      }
      const allowed = uiStoreHas(UI_STORE_UNIVERSAL, key) || uiStoreHas(UI_STORE_FIELDS_BY_TYPE[type], key)
      if (!allowed) return uiStoreErr('控件 ' + type + ' 不支持字段 "' + key + '"', p + '.' + key)
      const vr = uiStoreValidateField(type, key, node[key], p + '.' + key)
      if (!vr.ok) return vr
      if (vr.value === undefined) delete node[key]
      else node[key] = vr.value
    }
    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) return uiStoreErr('children 必须是数组', p + '.children')
      for (let i = 0; i < node.children.length; i++) {
        const r = uiStoreValidateNode(node.children[i], p + '.children[' + i + ']', depth + 1, st)
        if (!r.ok) return r
      }
    }
    if (node.template !== undefined && type === 'list') {
      const r = uiStoreValidateNode(node.template, p + '.template', depth + 1, st)
      if (!r.ok) return r
    }
    return { ok: true }
  }

  // 按路径生成稳定 id：root.children[2].children[0] → n-2-0（冲突再加 -2/-3）
  function uiStoreGenNodeId(p, st) {
    let stem = p === 'root' ? 'root'
      : p.replace(/^root\.?/, '')
        .replace(/children\[(\d+)\]/g, '-$1')
        .replace(/\.template/g, '-tpl')
        .replace(/[^A-Za-z0-9\-]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '')
    if (!stem) stem = 'n'
    if (stem.length > 56) stem = stem.slice(0, 56)
    let id = 'n-' + stem
    let n = 2
    while (st.ids.has(id) || !uiStoreNodeIdOk(id)) { id = 'n-' + stem + '-' + n; n++ }
    return id
  }

  // ★ v6（docs/UI-V2-FIELDS-V6.md §1）：任意 CSS 阴影字符串（与渲染器 isShadowCssString 同口径）
  //   · 至少一个数字（长度）；不带 ; { }；字符集只允许 CSS 阴影里会出现的东西
  function uiStoreIsCustomShadow(v) {
    const s = String(v == null ? '' : v)
    if (!s || s.length > 200) return false
    if (!/\d/.test(s)) return false
    if (/[;{}]/.test(s)) return false
    return /^[-a-zA-Z0-9#.,%()\/\s]+$/.test(s)
  }
  // ★ v6（契约 §1）：hover = {bg?, color?, lift?}；active = {bg?, color?}
  //   ★ v7（docs/UI-V2-FIELDS-V7.md §2.3）：active 也收 lift（与 hover 对齐）
  const UI_STORE_FX_KEYS = {
    hover: { bg: 1, color: 1, lift: 1 },
    active: { bg: 1, color: 1, lift: 1 },
  }
  function uiStoreValidateFxObject(kind, value, p) {
    const shape = UI_STORE_FX_KEYS[kind]
    if (!uiStorePlainObject(value)) {
      return uiStoreErr(kind + ' 必须是对象 {bg?, color?, lift?}' +
        '（收到：' + JSON.stringify(value) + '）', p)
    }
    const out = {}
    for (const k of Object.keys(value)) {
      if (!uiStoreHas(shape, k)) {
        return uiStoreErr(kind + ' 不支持键 "' + k + '"（可用：' + Object.keys(shape).join(' / ') + '）', p + '.' + k)
      }
      if (k === 'lift') {
        const n = Number(value[k])
        if (!isFinite(n)) return uiStoreErr(kind + '.lift 必须是数字（收到：' + JSON.stringify(value[k]) + '）', p + '.' + k)
        out[k] = n
      } else {
        if (typeof value[k] !== 'string' || !value[k]) {
          return uiStoreErr(kind + '.' + k + ' 必须是非空字符串（颜色 / 主题 token）', p + '.' + k)
        }
        out[k] = value[k]
      }
    }
    return { ok: true, value: out }
  }
  // ★ v6（契约 §1）：bgGradient = {from, to, angle?}
  function uiStoreValidateGradient(value, p) {
    if (!uiStorePlainObject(value)) {
      return uiStoreErr('bgGradient 必须是对象 {from, to, angle?}（收到：' + JSON.stringify(value) + '）', p)
    }
    for (const k of Object.keys(value)) {
      if (k !== 'from' && k !== 'to' && k !== 'angle') {
        return uiStoreErr('bgGradient 不支持键 "' + k + '"（可用：from / to / angle）', p + '.' + k)
      }
    }
    if (typeof value.from !== 'string' || !value.from) {
      return uiStoreErr('bgGradient.from 必须是非空字符串（起始颜色）', p + '.from')
    }
    if (typeof value.to !== 'string' || !value.to) {
      return uiStoreErr('bgGradient.to 必须是非空字符串（结束颜色）', p + '.to')
    }
    const out = { from: value.from, to: value.to }
    if (value.angle !== null && value.angle !== undefined && value.angle !== '') {
      const ang = Number(value.angle)
      if (!isFinite(ang)) {
        return uiStoreErr('bgGradient.angle 必须是数字（收到：' + JSON.stringify(value.angle) + '）', p + '.angle')
      }
      out.angle = ang
    }
    return { ok: true, value: out }
  }

  // ★ v7（docs/UI-V2-FIELDS-V7.md §1）：条件样式 —— 五个样式字段既收静态值，
  //   也收状态映射对象 { "<组>==<值>": 值, default: 值 }
  //   · 键只允许 "<组>==<值>" / "default"（其它键点名 400）
  //   · 对象里的值仍按字段类型校验（复用 uiStoreValidateField → 与静态值同口径）
  //   · 嵌套对象一律拒（值必须是静态值）；空对象也拒（至少一个键）
  const UI_STORE_STYLE_COND = { bg: 1, fg: 1, color: 1, shadow: 1, opacity: 1 }
  function uiStoreStyleCondKeyOk(k) {
    if (k === 'default') return true
    if (typeof k !== 'string' || !k || k.length > 200) return false
    if (/[\u0000-\u001f\u007f-\u009f]/.test(k)) return false
    return /^[^=]+==[^=]+$/.test(k)
  }
  function uiStoreValidateStyleMap(type, key, value, p) {
    const keys = Object.keys(value)
    if (!keys.length) {
      return uiStoreErr(key + ' 的状态映射对象不能是空对象（至少写一个 "<组>==<值>" 或 "default"）', p)
    }
    const out = {}
    for (const k of keys) {
      if (!uiStoreStyleCondKeyOk(k)) {
        return uiStoreErr(key + ' 的状态键 "' + k + '" 不合法（只能是 "<组>==<值>" 或 "default"）', p + '.' + k)
      }
      const rv = value[k]
      if (uiStorePlainObject(rv)) {
        return uiStoreErr(key + '.' + k + ' 不能嵌套状态映射（值必须是静态值）', p + '.' + k)
      }
      if (rv === null || rv === undefined) {
        return uiStoreErr(key + '.' + k + ' 不能为空（要删整个字段请把字段本身传 null）', p + '.' + k)
      }
      const vr = uiStoreValidateField(type, key, rv, p + '.' + k)
      if (!vr.ok) return vr
      if (vr.value === undefined) return uiStoreErr(key + '.' + k + ' 不能为空', p + '.' + k)
      out[k] = vr.value
    }
    return { ok: true, value: out }
  }

  function uiStoreValidateField(type, key, value, p) {
    const kind = UI_STORE_FIELD_KIND[key]
    if (kind === undefined) return uiStoreErr('字段 "' + key + '" 没有类型校验规则（白名单与类型表不同步）', p)
    if (kind === 'node') return { ok: true, value: value }
    // null/undefined = 删除该字段（与 v1 setProp 的 isBlank 语义一致）；'' 是合法字符串值
    if (value === null || value === undefined) return { ok: true, value: undefined }
    // ★ v7（契约 §1）：五个样式字段可以写状态映射对象（静态值行为一个字节都不变）
    if (uiStoreHas(UI_STORE_STYLE_COND, key) && uiStorePlainObject(value)) {
      return uiStoreValidateStyleMap(type, key, value, p)
    }
    if (kind === 'id') {
      if (!uiStoreNodeIdOk(value)) return uiStoreErr('节点 id 不合法（1–64 位字母/数字/下划线/减号/中文）', p)
      return { ok: true, value: value }
    }
    if (kind === 'string') {
      if (typeof value !== 'string') return uiStoreErr(key + ' 必须是字符串（收到：' + JSON.stringify(value) + '）', p)
      return { ok: true, value: value }
    }
    if (kind === 'number') {
      let n = value
      if (typeof n === 'string' && n.trim() !== '') n = Number(n)
      if (typeof n !== 'number' || !isFinite(n)) {
        return uiStoreErr(key + ' 必须是数字（收到：' + JSON.stringify(value) + '）', p)
      }
      return { ok: true, value: n }
    }
    // ★ v3：非负长度（borderWidth / thickness；0 合法 = 没有边框/线）
    if (kind === 'length') {
      let n = value
      if (typeof n === 'string' && n.trim() !== '') n = Number(n)
      if (typeof n !== 'number' || !isFinite(n)) {
        return uiStoreErr(key + ' 必须是数字（收到：' + JSON.stringify(value) + '）', p)
      }
      if (n < 0) return uiStoreErr(key + ' 不能是负数（收到：' + JSON.stringify(value) + '）', p)
      return { ok: true, value: n }
    }
    // ★ v3：正数（lineHeight：0 会让文字叠在一起）
    if (kind === 'positive') {
      let n = value
      if (typeof n === 'string' && n.trim() !== '') n = Number(n)
      if (typeof n !== 'number' || !isFinite(n)) {
        return uiStoreErr(key + ' 必须是数字（收到：' + JSON.stringify(value) + '）', p)
      }
      if (n <= 0) return uiStoreErr(key + ' 必须大于 0（收到：' + JSON.stringify(value) + '）', p)
      return { ok: true, value: n }
    }
    // ★ v6（docs/UI-V2-FIELDS-V6.md §1）：区间/形状字段
    if (kind === 'opacity') {
      let n = value
      if (typeof n === 'string' && n.trim() !== '') n = Number(n)
      if (typeof n !== 'number' || !isFinite(n)) {
        return uiStoreErr(key + ' 必须是数字（收到：' + JSON.stringify(value) + '）', p)
      }
      if (n < 0 || n > 1) return uiStoreErr(key + ' 必须在 0–1 之间（收到：' + JSON.stringify(value) + '）', p)
      return { ok: true, value: n }
    }
    if (kind === 'backdrop') {
      let n = value
      if (typeof n === 'string' && n.trim() !== '') n = Number(n)
      if (typeof n !== 'number' || !isFinite(n)) {
        return uiStoreErr(key + ' 必须是数字（收到：' + JSON.stringify(value) + '）', p)
      }
      if (n < 0) return uiStoreErr(key + ' 不能是负数（收到：' + JSON.stringify(value) + '）', p)
      return { ok: true, value: n }
    }
    if (kind === 'hover' || kind === 'active') return uiStoreValidateFxObject(kind, value, p)
    if (kind === 'gradient') return uiStoreValidateGradient(value, p)
    // ★ v3：frame 的固定尺寸（8–4000 的整数；'380' 这种数字字符串归一成 number）
    if (kind === 'frameSize') {
      let n = value
      if (typeof n === 'string' && n.trim() !== '') n = Number(n)
      if (typeof n !== 'number' || !isFinite(n) || !Number.isInteger(n)) {
        return uiStoreErr(key + ' 必须是整数（收到：' + JSON.stringify(value) + '）', p)
      }
      if (n < UI_STORE_FRAME_SIZE_MIN || n > UI_STORE_FRAME_SIZE_MAX) {
        return uiStoreErr(key + ' 必须在 ' + UI_STORE_FRAME_SIZE_MIN + '–' + UI_STORE_FRAME_SIZE_MAX + ' 之间（收到：' + JSON.stringify(value) + '）', p)
      }
      return { ok: true, value: n }
    }
    // ★ v3：新枚举（shadow / writingMode / overflow）—— 非法值点名报错，不静默忽略 ✗
    //   ★ v4（契约 §3）：shadow 另收数字别名 0 / 1 / 2 / 3（原样保留 number，渲染器映射）
    if (uiStoreHas(UI_STORE_ENUMS, kind)) {
      const list = UI_STORE_ENUMS[kind]
      if (kind === 'shadow' && typeof value === 'number') {
        if (!Number.isInteger(value) || value < 0 || value > 3) {
          return uiStoreErr(key + ' 只能是 ' + list.join(' / ') + '，或数字 0 / 1 / 2 / 3（收到：' + JSON.stringify(value) + '）', p)
        }
        return { ok: true, value: value }
      }
      if (typeof value !== 'string' || list.indexOf(value) < 0) {
        // ★ v6（契约 §1）：shadow 还收任意 CSS 阴影字符串（与渲染器口径一致）
        if (kind === 'shadow' && typeof value === 'string' && uiStoreIsCustomShadow(value)) {
          return { ok: true, value: value }
        }
        return uiStoreErr(key + ' 只能是 ' + list.join(' / ') + (kind === 'shadow'
          ? '、数字 0 / 1 / 2 / 3，或任意 CSS 阴影字符串（如 "0 10px 30px rgba(40,80,110,.18)"）'
          : '') + '（收到：' + JSON.stringify(value) + '）', p)
      }
      return { ok: true, value: value }
    }
    if (kind === 'boolean') {
      if (typeof value !== 'boolean') return uiStoreErr(key + ' 必须是布尔值（收到：' + JSON.stringify(value) + '）', p)
      return { ok: true, value: value }
    }
    if (kind === 'role') {
      if (typeof value !== 'string' || !uiStoreHas(UI_STORE_ROLES, value)) {
        return uiStoreErr('role 只能是 ' + Object.keys(UI_STORE_ROLES).join(' / ') + '（收到：' + JSON.stringify(value) + '）', p)
      }
      return { ok: true, value: value }
    }
    if (kind === 'variant') {
      if (typeof value !== 'string' || UI_STORE_VARIANTS.indexOf(value) < 0) {
        return uiStoreErr('variant 只能是 ' + UI_STORE_VARIANTS.join(' / ') + '（收到：' + JSON.stringify(value) + '）', p)
      }
      return { ok: true, value: value }
    }
    if (kind === 'name') {
      // ★ v3 / v6：`name` 这个键在两种控件里含义不同 ——
      //   icon.name 是图标名（枚举，既有语义优先）；其它控件的 name 是图层名（自由文字）
      if (type === 'icon') {
        if (typeof value !== 'string' || UI_STORE_ICONS.indexOf(value) < 0) {
          return uiStoreErr('name 必须是内置图标名：' + UI_STORE_ICONS.join(' ') + '（收到：' + JSON.stringify(value) + '）', p)
        }
        return { ok: true, value: value }
      }
      if (typeof value !== 'string') return uiStoreErr('name 必须是字符串（收到：' + JSON.stringify(value) + '）', p)
      if (!value) return uiStoreErr('name 不能是空字符串（要删掉请传 null）', p)
      // ★ v6（契约 §2）：任何节点都能命名；非 frame 最多 40 字，frame 沿用 80（语义不变）
      const max = type === 'frame' ? UI_STORE_NAME_MAX : UI_STORE_NODE_NAME_MAX
      if (value.length > max) return uiStoreErr('name 太长（最多 ' + max + ' 个字符）', p)
      if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) return uiStoreErr('name 不能包含控制字符', p)
      return { ok: true, value: value }
    }
    if (kind === 'items') {
      if (typeof value === 'number') {
        if (!isFinite(value) || value < 0) return uiStoreErr('items 必须是数量或对象数组（收到：' + JSON.stringify(value) + '）', p)
        return { ok: true, value: Math.floor(value) }
      }
      if (Array.isArray(value)) {
        if (!value.every(function (v) { return uiStorePlainObject(v) })) {
          return uiStoreErr('items 数组里每一项都必须是对象（列表项数据）', p)
        }
        return { ok: true, value: value }
      }
      return uiStoreErr('items 必须是数量或对象数组（收到：' + JSON.stringify(value) + '）', p)
    }
    if (kind === 'pin') {
      if (!uiStorePlainObject(value)) return uiStoreErr('pin 必须是对象 {left,right,top,bottom,cx,cy,w,h}', p)
      const out = {}
      for (const k of Object.keys(value)) {
        if (UI_STORE_PIN_KEYS.indexOf(k) < 0) return uiStoreErr('pin 不支持键 "' + k + '"', p + '.' + k)
        const n = Number(value[k])
        if (!isFinite(n)) return uiStoreErr('pin.' + k + ' 必须是数字（收到：' + JSON.stringify(value[k]) + '）', p + '.' + k)
        out[k] = n
      }
      return { ok: true, value: out }
    }
    if (kind === 'on') {
      // switch 的 on = 开关状态（布尔）；其它控件的 on = 事件表（如 {click:"go:列表"}）
      if (type === 'switch') {
        if (typeof value !== 'boolean') return uiStoreErr('switch 的 on 必须是布尔值（开关状态，收到：' + JSON.stringify(value) + '）', p)
        return { ok: true, value: value }
      }
      if (!uiStorePlainObject(value)) {
        // v5（docs/UI-V2-INTERACTIONS-V5.md）：`on` 也接受**字符串**写法（老 spec 与新手写都常见）
        if (typeof value === 'string') {
          if (!value.trim()) return uiStoreErr('on 不能是空字符串（要么写动作，如 "go:列表"，要么写 {click:"…"}）', p)
          return { ok: true, value: value }
        }
        return uiStoreErr('on 必须是事件对象（如 {click:"go:列表"}）或动作字符串（如 "go:列表"）', p)
      }
      for (const k of Object.keys(value)) {
        if (k !== 'click') return uiStoreErr('on 只认 click（目前支持的交互动作都在点击上；收到：' + JSON.stringify(k) + '）', p + '.' + k)
        if (typeof value[k] !== 'string') return uiStoreErr('on.' + k + ' 必须是字符串动作（收到：' + JSON.stringify(value[k]) + '）', p + '.' + k)
      }
      return { ok: true, value: value }
    }
    return uiStoreErr('字段 "' + key + '" 的类型规则未知：' + kind, p)
  }

  // ══ project.json 读取 / 校验 ═════════════════════════════════════════════
  function uiStoreNormalizeProject(pj, dirName) {
    if (!uiStorePlainObject(pj)) return uiStoreErr('项目清单必须是 JSON 对象', 'project')
    if (pj.version !== UI_STORE_VERSION) return uiStoreErr('项目 version 必须是 2', 'version')
    if (!uiStoreProjectIdOk(pj.id)) return uiStoreErr('项目 id 不合法', 'id')
    // 规范：项目名 = 目录名（以目录为准，避免两处名字不一致再各说各话）
    pj.name = dirName
    if (!uiStoreSizeOk(pj.size)) return uiStoreErr('项目 size 必须是 [宽, 高] 两个 8–4000 的整数', 'size')
    if (UI_STORE_PLATFORMS.indexOf(pj.platform) < 0) return uiStoreErr('项目 platform 必须是 web / ios / android', 'platform')
    if (!Array.isArray(pj.order)) pj.order = []
    const seen = {}
    const order = []
    for (const id of pj.order) {
      if (typeof id !== 'string' || !uiStorePageIdOk(id)) return uiStoreErr('项目 order 里有不合法的页面 id', 'order')
      if (seen[id]) continue
      seen[id] = 1
      order.push(id)
    }
    pj.order = order
    if (typeof pj.createdAt !== 'string' || !pj.createdAt) pj.createdAt = uiStoreNow()
    if (typeof pj.updatedAt !== 'string' || !pj.updatedAt) pj.updatedAt = pj.createdAt
    return { ok: true, project: pj }
  }

  function uiStoreLoadProject(name) {
    if (typeof name !== 'string' || !name) return { ok: false, status: 400, error: '缺 project 字段（应为项目名）' }
    const bad = uiProjectNameError(name)
    if (bad) return { ok: false, status: 400, error: bad }
    const dir = path.join(uiStoreRoot(), name)
    if (!uiStoreInside(dir)) return { ok: false, status: 400, error: '项目路径不合法' }
    let st = null
    try { st = nodefs.statSync(dir) } catch (_) { st = null }
    if (!st || !st.isDirectory()) return { ok: false, status: 404, error: '项目不存在' }
    const file = path.join(dir, 'project.json')
    let text = ''
    try { text = nodefs.readFileSync(file, 'utf8') } catch (_) {
      return { ok: false, status: 404, error: '项目不存在（缺 project.json）' }
    }
    let pj = null
    try { pj = JSON.parse(text) } catch (e) {
      return { ok: false, status: 500, error: 'project.json 不是合法 JSON：' + (e && e.message) }
    }
    const v = uiStoreNormalizeProject(pj, name)
    if (!v.ok) return { ok: false, status: 500, error: 'project.json 不合法：' + v.error, path: v.path }
    return { ok: true, name: name, dir: dir, file: file, text: text, project: v.project }
  }

  // 页面 id 清单（只认 pages/*.json 且 id 合法；按 id 字典序）
  function uiStorePageIds(projectName) {
    let files = []
    try { files = nodefs.readdirSync(uiStorePagesDir(projectName)) } catch (_) { return [] }
    const ids = []
    for (const f of files) {
      if (!/\.json$/i.test(f)) continue
      const id = f.replace(/\.json$/i, '')
      if (uiStorePageIdOk(id)) ids.push(id)
    }
    ids.sort()
    return ids
  }

  // ── 轻量版本指纹（面板自动刷新轮询用，2026-12-05）────────────────────
  //   高频轮询必须便宜：只 statSync 取 mtimeMs + size，**绝不读取整页 JSON 内容**
  //   （页文件可能几十 KB，1.5 秒读一遍项目会把磁盘/内存全拖垮）。
  //   返回 "mtimeMs:size"；文件不存在返回 null。
  function uiStoreStatRev(file) {
    try {
      const st = nodefs.statSync(file)
      return String(st.mtimeMs) + ':' + String(st.size)
    } catch (_) { return null }
  }
  // watch 的 page 参数既支持页 id 也支持页名；返回真实页 id，找不到返回 ''。
  //   · 传 id（客户端永远走这条）→ 只看文件存在与否，零内容读取
  //   · 传页名 → 只能逐个读页文件比对 name（只有按名查时才付这份代价）
  function uiStoreResolvePageParam(projectName, page) {
    const raw = typeof page === 'string' ? page.trim() : ''
    if (!raw) return ''
    if (uiStorePageIdOk(raw) && nodefs.existsSync(uiStorePageFile(projectName, raw))) return raw
    for (const id of uiStorePageIds(projectName)) {
      try {
        const obj = JSON.parse(nodefs.readFileSync(uiStorePageFile(projectName, id), 'utf8'))
        if (obj && obj.name === raw) return id
      } catch (_) {}
    }
    return ''
  }
  // 所有页文件的 id + mtime + size 拼接串：页增删/改名/内容变化都会变（只 stat）
  function uiStorePagesRev(projectName, ids) {
    const parts = []
    for (const id of ids) {
      const rev = uiStoreStatRev(uiStorePageFile(projectName, id))
      parts.push(id + '=' + (rev == null ? '' : rev))
    }
    return parts.join('|')
  }

  // order 里的先排；不在 order 里的排最后（按 id 字典序）—— 规范 §project.json
  function uiStoreOrderedIds(projectName, project) {
    const existing = uiStorePageIds(projectName)
    const have = new Set(existing)
    const out = []
    const used = new Set()
    for (const id of (project.order || [])) {
      if (have.has(id) && !used.has(id)) { used.add(id); out.push(id) }
    }
    for (const id of existing) {
      if (!used.has(id)) { used.add(id); out.push(id) }
    }
    return out
  }

  // 读一页（不做项目加载；handlers 先 loadProject 再调这个）
  function uiStoreReadPageAt(projectName, id) {
    if (!uiStorePageIdOk(id)) return { ok: false, status: 400, error: '页面 id 不合法（应为 p- + 4~16 位小写 base36）' }
    const file = uiStorePageFile(projectName, id)
    if (!uiStoreInside(file)) return { ok: false, status: 400, error: '页面路径不合法' }
    if (!nodefs.existsSync(file)) return { ok: false, status: 404, error: '页面不存在' }
    let text = ''
    try { text = nodefs.readFileSync(file, 'utf8') } catch (e) {
      return { ok: false, status: 500, error: '读不到页面文件：' + (e && e.message) }
    }
    let page = null
    try { page = JSON.parse(text) } catch (e) {
      return { ok: false, status: 500, error: '页面文件不是合法 JSON：' + (e && e.message) }
    }
    if (page && page.id !== id) {
      return { ok: false, status: 500, error: '页面文件里的 id（' + page.id + '）与文件名不一致' }
    }
    const v = uiStoreValidatePage(page, true)
    if (!v.ok) return { ok: false, status: 500, error: '页面文件不合法：' + v.error, path: v.path }
    return { ok: true, page: page, text: text, rev: uiSaveRev(text), file: file }
  }

  // 页面名清单（用于同项目重名校验；坏文件跳过）
  function uiStorePageNames(projectName, project) {
    const names = []
    for (const id of uiStoreOrderedIds(projectName, project)) {
      try {
        const page = JSON.parse(nodefs.readFileSync(uiStorePageFile(projectName, id), 'utf8'))
        if (page && typeof page.name === 'string') names.push(page.name)
      } catch (_) {}
    }
    return names
  }

  function uiStorePageNameError(name) {
    const s = typeof name === 'string' ? name.trim() : ''
    if (!s) return '页面名不能为空'
    if (s.length > UI_STORE_NAME_MAX) return '页面名太长（最多 ' + UI_STORE_NAME_MAX + ' 个字符）'
    if (/[\u0000-\u001f\u007f-\u009f]/.test(s)) return '页面名不能包含控制字符'
    return ''
  }

  function uiStorePageSummary(projectName, id) {
    const r = uiStoreReadPageAt(projectName, id)
    if (!r.ok) return null
    const page = r.page
    return {
      id: page.id, name: page.name, size: page.size, platform: page.platform,
      paper: page.paper, updatedAt: page.updatedAt, rev: r.rev,
    }
  }

  // ══ 备份 / 原子写（复用 10-save.js 的原子写与 rev；备份目录/命名按 v2 规范）══
  function uiStorePruneBackups(dir, base) {
    const re = new RegExp('^' + String(base).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.(\\d{8})T(\\d{9})(?:-(\\d+))?\\.json$')
    let names = []
    try { names = nodefs.readdirSync(dir) } catch (_) { return }
    const items = []
    for (const f of names) {
      const m = re.exec(f)
      if (!m) continue
      // 定宽时间戳 + 同毫秒序号：按 (stamp, seq) 排，别用纯字典序
      //   （纯字典序里 "…123-1.json" 会排到 "…123.json" 前面，同毫秒连写时会删错最旧）
      items.push({ file: f, stamp: m[1] + 'T' + m[2], seq: m[3] ? Number(m[3]) : 0 })
    }
    items.sort(function (a, b) {
      if (a.stamp !== b.stamp) return a.stamp < b.stamp ? -1 : 1
      return a.seq - b.seq
    })
    for (let i = 0; i < items.length - UI_STORE_BACKUP_KEEP; i++) {
      try { nodefs.unlinkSync(path.join(dir, items[i].file)) } catch (_) {}
    }
  }

  // 覆盖前备份：<项目目录>/.backup/<base>.<ts>.json，失败不影响保存（少一层后悔药 ≠ 不能存）
  function uiStoreBackupText(projectDir, base, oldText) {
    try {
      const dir = path.join(projectDir, UI_STORE_BACKUP_DIR)
      nodefs.mkdirSync(dir, { recursive: true })
      const stamp = uiStoreStamp()
      let file = path.join(dir, base + '.' + stamp + '.json')
      for (let n = 1; nodefs.existsSync(file) && n < 100; n++) {
        file = path.join(dir, base + '.' + stamp + '-' + n + '.json')
      }
      nodefs.writeFileSync(file, oldText, 'utf8')
      uiStorePruneBackups(dir, base)
    } catch (e) {
      console.error('[collab-canvas] ui-v2 备份失败（不影响保存）:', e && e.message)
    }
  }

  // 写一页：备份旧文本 → tmp+fsync+rename 原子替换 → 返回 rev/文本
  function uiStoreWritePage(projectName, page, oldText) {
    const dir = uiStoreProjectDir(projectName)
    const file = uiStorePageFile(projectName, page.id)
    if (!uiStoreInside(file)) throw new Error('页面路径不合法')
    nodefs.mkdirSync(uiStorePagesDir(projectName), { recursive: true })
    const text = JSON.stringify(page, null, 2)
    if (typeof oldText === 'string') uiStoreBackupText(dir, page.id, oldText)
    uiSaveWriteAtomic(file, text)
    return { file: file, text: text, rev: uiSaveRev(text) }
  }

  // 写 project.json（order / updatedAt 变化都走这里；覆盖前也备份）
  function uiStoreWriteProject(projectName, project, oldText) {
    const dir = uiStoreProjectDir(projectName)
    project.name = projectName
    const text = JSON.stringify(project, null, 2)
    if (typeof oldText === 'string') uiStoreBackupText(dir, 'project', oldText)
    uiSaveWriteAtomic(path.join(dir, 'project.json'), text)
    return { text: text, rev: uiSaveRev(text) }
  }

  // 页面写成功后刷新 project.updatedAt（失败只记日志：页面已经存对了，别因此回滚）
  function uiStoreTouchProject(projectName) {
    try {
      const r = uiStoreLoadProject(projectName)
      if (!r.ok) return
      r.project.updatedAt = uiStoreNow()
      uiStoreWriteProject(projectName, r.project, r.text)
    } catch (e) {
      console.error('[collab-canvas] ui-v2 刷新 project.json 失败（不影响页面保存）:', e && e.message)
    }
  }

  // ══ patch 路径：root.children[2].gap ═════════════════════════════════════
  function uiStoreParsePath(p) {
    if (typeof p !== 'string' || !p.trim()) return { ok: false, error: 'path 必须是非空字符串' }
    const s = p.trim()
    const parts = s.split('.')
    if (parts[0] !== 'root') return { ok: false, error: 'path 必须以 root 开头（例：root.children[2].gap）' }
    const segs = []
    for (const raw of parts) {
      if (!raw) return { ok: false, error: 'path 里有空段：' + p }
      const m = /^([A-Za-z][A-Za-z0-9_]*)((?:\[\d+\])*)$/.exec(raw)
      if (!m) return { ok: false, error: 'path 段不合法："' + raw + '"（只支持 key、children[n]）' }
      const idxs = []
      const re = /\[(\d+)\]/g
      let mm = null
      while ((mm = re.exec(m[2])) !== null) idxs.push(Number(mm[1]))
      segs.push({ key: m[1], idxs: idxs })
    }
    if (segs[0].idxs.length) return { ok: false, error: 'path 必须以 root 开头' }
    return { ok: true, segs: segs }
  }

  function uiStoreApplyOp(page, op) {
    if (!uiStorePlainObject(op)) return uiStoreErr('ops 里每一项都必须是 {path,value} 对象', 'ops')
    if (typeof op.path !== 'string') return uiStoreErr('op.path 必须是字符串', 'ops')
    if (!Object.prototype.hasOwnProperty.call(op, 'value')) return uiStoreErr('op 缺 value 字段（要删除字段请传 null）', op.path)
    const parsed = uiStoreParsePath(op.path)
    if (!parsed.ok) return uiStoreErr(parsed.error, op.path)
    const segs = parsed.segs
    let cur = page.root
    let curPath = 'root'
    for (let i = 1; i < segs.length; i++) {
      const seg = segs[i]
      const last = i === segs.length - 1
      if (seg.key === 'children') {
        if (seg.idxs.length !== 1) return uiStoreErr('只有 children 支持一个下标，且不能连续下标', op.path)
        if (!cur || !Array.isArray(cur.children)) return uiStoreErr('路径不存在：' + curPath + ' 没有 children 数组', op.path)
        const idx = seg.idxs[0]
        if (!Number.isInteger(idx) || idx < 0 || idx >= cur.children.length) {
          return uiStoreErr('children 下标越界：' + idx + '（共 ' + cur.children.length + ' 个）', op.path)
        }
        const childPath = curPath + '.children[' + idx + ']'
        if (last) {
          if (!uiStorePlainObject(op.value)) return uiStoreErr('替换节点时 value 必须是节点对象', curPath + '.children[' + idx + ']')
          cur.children[idx] = op.value
          return { ok: true }
        }
        const child = cur.children[idx]
        if (!uiStorePlainObject(child)) return uiStoreErr('路径不存在：' + childPath + ' 不是对象', op.path)
        cur = child
        curPath = childPath
        continue
      }
      if (seg.key === 'template') {
        if (seg.idxs.length) return uiStoreErr('template 不支持下标', op.path)
        if (!cur || !uiStorePlainObject(cur.template)) return uiStoreErr('路径不存在：' + curPath + ' 没有 template 节点', op.path)
        const tplPath = curPath + '.template'
        if (last) {
          if (!uiStorePlainObject(op.value)) return uiStoreErr('替换 template 时 value 必须是节点对象', tplPath)
          cur.template = op.value
          return { ok: true }
        }
        cur = cur.template
        curPath = tplPath
        continue
      }
      if (!last) return uiStoreErr('路径中间段只能是 children[n] / template（收到 "' + seg.key + '"）', op.path)
      if (seg.idxs.length) return uiStoreErr('字段 "' + seg.key + '" 不支持下标', op.path)
      if (seg.key === 'children') return uiStoreErr('children 不能用整块赋值，请用 children[n]', op.path)
      const p = curPath + '.' + seg.key
      const type = cur && cur.type
      const allowed = uiStoreHas(UI_STORE_UNIVERSAL, seg.key) || uiStoreHas(UI_STORE_FIELDS_BY_TYPE[type], seg.key)
      if (!allowed) return uiStoreErr('控件 ' + String(type) + ' 不支持字段 "' + seg.key + '"', p)
      const vr = uiStoreValidateField(type, seg.key, op.value, p)
      if (!vr.ok) return vr
      if (vr.value === undefined) delete cur[seg.key]
      else cur[seg.key] = vr.value
      return { ok: true }
    }
    // 只有一段：path === 'root' → 整棵节点树替换
    if (!uiStorePlainObject(op.value)) return uiStoreErr('替换 root 时 value 必须是节点对象', 'root')
    page.root = op.value
    return { ok: true }
  }

  // ══ HTTP 路由 ═══════════════════════════════════════════════════════════
  function uiStoreSendErr(res, r) {
    const body = { ok: false, error: r.error || '请求失败' }
    if (r.path) body.path = r.path
    httpError(res, r.status || 500, body)
  }

  async function uiStoreReadBody(req, res) {
    let body = null
    try { body = await httpReadJson(req) } catch (_) {
      httpError(res, 400, { ok: false, error: '请求体不是合法 JSON' })
      return null
    }
    if (!uiStorePlainObject(body)) {
      httpError(res, 400, { ok: false, error: '请求体必须是 JSON 对象' })
      return null
    }
    return body
  }

  function uiStoreSendDownload(res, filename, mime, text) {
    const ascii = String(filename).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
    res.writeHead(200, {
      'Content-Type': mime + '; charset=utf-8',
      'Content-Disposition': 'attachment; filename="' + ascii + '"; filename*=UTF-8\'\'' + encodeURIComponent(filename),
    })
    res.end(text)
  }

  function uiStoreProjectRow(projectName) {
    const r = uiStoreLoadProject(projectName)
    if (!r.ok) return null
    return {
      id: r.project.id,
      name: projectName,
      size: r.project.size,
      platform: r.project.platform,
      pages: uiStoreOrderedIds(projectName, r.project).length,
      updatedAt: r.project.updatedAt,
    }
  }

  // ══ 补功能：项目重命名 / 项目删除（回收站）/ 页面复制 ═══════════════════
  //   2026-11-26 补的三件小功能，全部复用上面的校验 / 原子写 / 备份三件套
  //   （旧接口一个字节没动，纯追加）：
  //     · rename  改目录名 + 同步 project.json.name（规范：项目名 = 目录名，两处必须一致）
  //     · delete  整目录移进 ui-projects/.trash/<项目名>.<YYYYMMDD-HHmmss>/（不硬删）
  //     · copy    深拷贝页面 JSON → 新 id / 新名字 / 新时间，order 插在原页后面
  const UI_STORE_TRASH_DIR = '.trash'

  // 回收站目录名里的时间戳：YYYYMMDD-HHmmss（定宽 → 字典序 = 时间序）
  function uiStoreTrashStamp() {
    const d = new Date()
    return '' + d.getFullYear() + uiStorePad(d.getMonth() + 1) + uiStorePad(d.getDate())
      + '-' + uiStorePad(d.getHours()) + uiStorePad(d.getMinutes()) + uiStorePad(d.getSeconds())
  }

  // 复制页的默认名：<原名> 副本；重名再加 2/3…（页名上限 80：原名太长先截原名，
  //   别让「复制」造出一个自己都不合法的页名）
  function uiStoreCopyName(base, names) {
    const src = String(base == null ? '' : base).trim() || '页面'
    for (let n = 0; n < 1000; n++) {
      const suffix = n === 0 ? ' 副本' : ' 副本 ' + (n + 1)
      let head = src
      if (head.length > UI_STORE_NAME_MAX - suffix.length) {
        head = head.slice(0, Math.max(1, UI_STORE_NAME_MAX - suffix.length))
      }
      // 截断别切在代理对中间：留半个 UTF-16 代理项 = 坏名字
      if (head.length && /[\uD800-\uDBFF]/.test(head.charAt(head.length - 1))) head = head.slice(0, -1)
      head = head.replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
      const cand = head + suffix
      if (names.indexOf(cand) < 0 && !uiStorePageNameError(cand)) return cand
    }
    return '页面 副本 ' + uiStoreBase36(4)
  }

  // ══ 补功能的实现（路由与 ui_* 工具共用同一份，避免两套逻辑各说各话）════════
  //   这 5 个函数由 /project/rename、/project/delete、/page/rename、/page/delete、
  //   /page/duplicate 路由和对应的 ui_* 工具共同调用；语义 / 错误 status / 落盘顺序
  //   都保持原来的内联实现不变（回包仍由路由自己拼，字段与以前逐字一致）。

  // 项目改名（/project/rename 与 ui_project_rename 工具共用）：
  //   先校验（新名合法、目标目录没被占）再动盘；目录改名成功后 project.json 写失败
  //   → 把目录名改回去，绝不留下「名字对不上」的项目。
  //   重名 409 / 非法名 400 / 项目不存在 404 / 改成同名 = 无操作（不写盘、不留备份）。
  function uiStoreRenameProject(project, name) {
    const pr = uiStoreLoadProject(project)
    if (!pr.ok) return pr
    if (typeof name !== 'string') {
      return { ok: false, status: 400, error: '缺 name 字段（应为新项目名，字符串）' }
    }
    const next = name.trim()
    const badName = uiProjectNameError(next)
    if (badName) return { ok: false, status: 400, error: badName }
    if (next === project) {
      // 改成同名 = 无操作：不写盘也不留备份（「点保存但没改」不该产生副作用）
      return { ok: true, project: next, projectMeta: pr.project, rev: uiSaveRev(pr.text) }
    }
    const oldDir = pr.dir
    const newDir = path.join(uiStoreRoot(), next)
    if (!uiStoreInside(newDir)) return { ok: false, status: 400, error: '项目路径不合法' }
    // Windows 大小写不敏感：只改大小写时 newDir 看起来「已存在」，要放行
    const sameDir = path.resolve(oldDir).toLowerCase() === path.resolve(newDir).toLowerCase()
    if (!sameDir && nodefs.existsSync(newDir)) return { ok: false, status: 409, error: '项目已存在' }
    nodefs.renameSync(oldDir, newDir)
    try {
      pr.project.name = next
      pr.project.updatedAt = uiStoreNow()
      const w = uiStoreWriteProject(next, pr.project, pr.text)
      return { ok: true, project: next, projectMeta: pr.project, rev: w.rev }
    } catch (e) {
      // 目录名改了、project.json 没写成 → 目录名改回去（旧内容还在，项目仍是可用的）
      try { if (!nodefs.existsSync(oldDir) && nodefs.existsSync(newDir)) nodefs.renameSync(newDir, oldDir) } catch (_) {}
      throw e
    }
  }

  // 项目删除（/project/delete 与 ui_project_delete 工具共用）：
  //   不硬删：整目录移进 ui-projects/.trash/<项目名>.<YYYYMMDD-HHmmss>[-n]/（同一秒删同名项目也不互相覆盖）。
  //   /projects 只扫一级目录且跳过 . 开头的名字 → .trash 永远不会被当成项目（旧逻辑 ✓）。
  function uiStoreDeleteProject(project) {
    // 空 / 缺 project 一律 400：不猜「默认项目」这种目标（删错比报错糟）
    if (typeof project !== 'string' || !project.trim()) {
      return { ok: false, status: 400, error: '缺 project 字段（应为项目名；空值 / 默认项目不可删除）' }
    }
    const pr = uiStoreLoadProject(project)
    if (!pr.ok) return pr
    const trashRoot = path.join(uiStoreRoot(), UI_STORE_TRASH_DIR)
    nodefs.mkdirSync(trashRoot, { recursive: true })
    const stamp = uiStoreTrashStamp()
    let target = path.join(trashRoot, project + '.' + stamp)
    for (let n = 2; nodefs.existsSync(target) && n < 100; n++) {
      target = path.join(trashRoot, project + '.' + stamp + '-' + n)
    }
    if (!uiStoreInside(target)) return { ok: false, status: 400, error: '回收站路径不合法' }
    if (nodefs.existsSync(target)) {
      return { ok: false, status: 500, error: '回收站里同名目录过多，未能移入（项目未动）' }
    }
    nodefs.renameSync(pr.dir, target)
    // 给人看的相对路径（工作区视角，正斜杠）：ui-projects/.trash/<项目名>.<时间戳>
    const rel = path.relative(path.dirname(path.resolve(uiStoreRoot())), target).split(path.sep).join('/')
    return { ok: true, project: project, trashedTo: rel }
  }

  // 页面改名（/page/rename 与 ui_page_rename 工具共用）：
  //   同项目内重名 409；只改 name / updatedAt，页面内容与 order 不动。
  function uiStoreRenamePage(project, id, name) {
    const pr = uiStoreLoadProject(project)
    if (!pr.ok) return pr
    const r = uiStoreReadPageAt(project, id)
    if (!r.ok) return r
    const badName = uiStorePageNameError(name)
    if (badName) return { ok: false, status: 400, error: badName, path: 'name' }
    const next = name.trim()
    if (next !== r.page.name) {
      const names = uiStorePageNames(project, pr.project)
      if (names.indexOf(next) >= 0) return { ok: false, status: 409, error: '页面名称已存在' }
    }
    r.page.name = next
    r.page.updatedAt = uiStoreNow()
    const v = uiStoreValidatePage(r.page)
    if (!v.ok) return { ok: false, status: 400, error: v.error, path: v.path }
    const w = uiStoreWritePage(project, r.page, r.text)
    uiStoreTouchProject(project)
    return { ok: true, id: r.page.id, name: r.page.name, page: r.page, rev: w.rev, updatedAt: r.page.updatedAt }
  }

  // 页面删除（/page/delete 与 ui_page_delete 工具共用）：
  //   删除前留一份 .backup 备份（误删能捞回来）→ 删文件 → 从 order 移除并写回 project.json。
  function uiStoreDeletePage(project, id) {
    const pr = uiStoreLoadProject(project)
    if (!pr.ok) return pr
    const r = uiStoreReadPageAt(project, id)
    if (!r.ok) return r
    // 删除前也留一份备份（误删能捞回来）
    uiStoreBackupText(pr.dir, r.page.id, r.text)
    nodefs.unlinkSync(r.file)
    let projectRev = ''
    try {
      pr.project.order = pr.project.order.filter(function (pid) { return pid !== r.page.id })
      pr.project.updatedAt = uiStoreNow()
      projectRev = uiStoreWriteProject(project, pr.project, pr.text).rev
    } catch (e) {
      console.error('[collab-canvas] ui-v2 删除后写 project.json 失败（文件已删，order 里会残留一条无效 id）:', e && e.message)
    }
    return {
      ok: true,
      id: r.page.id,
      name: r.page.name,
      deleted: true,
      rev: projectRev || null,
      updatedAt: pr.project.updatedAt,
    }
  }

  // 页面复制（/page/duplicate 与 ui_page_duplicate 工具共用）：
  //   新 id（p- + 8 位 base36）/ 默认名 <原名> 副本 / createdAt = updatedAt = 现在；
  //   内容走 JSON 深拷贝，之后改副本不影响原件；写盘前过严格 schema 校验。
  //   orderIndex = 副本在写完后 order 里的位置（紧插在原页后面）。
  function uiStoreDuplicatePage(project, id, name) {
    const pr = uiStoreLoadProject(project)
    if (!pr.ok) return pr
    const r = uiStoreReadPageAt(project, id)
    if (!r.ok) return r
    const projectName = project
    const names = uiStorePageNames(projectName, pr.project)
    let next = ''
    if (name !== undefined && name !== null) {
      next = typeof name === 'string' ? name.trim() : ''
      const badName = uiStorePageNameError(next)
      if (badName) return { ok: false, status: 400, error: badName, path: 'name' }
      if (names.indexOf(next) >= 0) return { ok: false, status: 409, error: '页面名称已存在' }
    } else {
      next = uiStoreCopyName(r.page.name, names)
    }
    const existing = new Set(uiStorePageIds(projectName))
    let newId = ''
    for (let n = 0; n < 100; n++) {
      const cand = 'p-' + uiStoreBase36(8)
      if (!existing.has(cand)) { newId = cand; break }
    }
    if (!newId) throw new Error('生成页面 id 失败（重试 100 次仍冲突）')
    // 目标位置要用**写新页之前**的清单算（写完新页它会自己出现在末尾）
    const before = uiStoreOrderedIds(projectName, pr.project)
    const at = before.indexOf(r.page.id)
    const insertAt = at < 0 ? before.length : at + 1
    const now = uiStoreNow()
    const copy = JSON.parse(JSON.stringify(r.page))   // 深拷贝：之后改副本不影响原件
    copy.id = newId
    copy.name = next
    copy.createdAt = now
    copy.updatedAt = now
    const v = uiStoreValidatePage(copy)               // 写盘前严格校验（与 replace 同一条路）
    if (!v.ok) return { ok: false, status: 400, error: v.error, path: v.path }
    const w = uiStoreWritePage(projectName, copy, null)   // 新文件，没有旧内容可备份
    try {
      const order = before.slice()
      order.splice(insertAt, 0, newId)
      pr.project.order = order
      pr.project.updatedAt = uiStoreNow()
      uiStoreWriteProject(projectName, pr.project, pr.text)
    } catch (e) {
      // project.json 没写成 → 把刚写的新页删掉，别留下「清单里没有、文件却在」的孤儿页
      try { nodefs.unlinkSync(w.file) } catch (_) {}
      throw e
    }
    return { ok: true, page: copy, rev: w.rev, orderIndex: insertAt }
  }

  function initUiStoreHttp(ctx, webServer) {
    function reg(suffix, method, fn) {
      ctx.effect(() => webServer.register({ kind: 'exact', path: UI_STORE_BASE + suffix, handler: async (req, res) => {
        try {
          if (req.method !== method) { httpError(res, 405, { ok: false, error: '只收 ' + method }); return }
          await fn(req, res)
        } catch (e) {
          httpError(res, 500, { ok: false, error: (e && e.message) || String(e) })
        }
      }}))
    }

    // ── 探活：客户端判断宿主是否已升级到 v2（不改任何状态）──
    reg('/ping', 'GET', async (req, res) => {
      httpJson(res, { ok: true, version: UI_STORE_VERSION })
    })

    // ── GET /watch?project=&page= → 轻量版本指纹（面板自动刷新轮询用）──
    //   别的会话用 ui_* 工具改了设计稿 → 面板靠它发现"文件变了"并静默重拉。
    //   · projectRev = project.json 的 mtimeMs+size
    //   · pagesRev   = 所有 pages/*.json 的 id+mtimeMs+size（排序固定）
    //   · pageRev    = 指定页的 mtimeMs+size；页不存在 → null（不是错误）
    //   · order      = project.json 里的页面顺序；ids = pages 目录里实际存在的页
    //   全部只 statSync，不读页内容；只读不写（不产生 .backup / 不改 updatedAt）。
    //   缺 project → 400；项目不存在 → 404。
    reg('/watch', 'GET', async (req, res) => {
      const url = new URL(req.url, 'http://x')
      const projectName = url.searchParams.get('project')
      if (!projectName) {
        httpError(res, 400, { ok: false, error: '缺 project 查询参数（应为项目名）' }); return
      }
      const pr = uiStoreLoadProject(projectName)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      const ids = uiStorePageIds(projectName)
      const pageParam = url.searchParams.get('page')
      let pageRev = null
      if (pageParam) {
        const pageId = uiStoreResolvePageParam(projectName, pageParam)
        if (pageId) pageRev = uiStoreStatRev(uiStorePageFile(projectName, pageId))
      }
      httpJson(res, {
        ok: true,
        project: projectName,
        projectRev: uiStoreStatRev(pr.file),
        pagesRev: uiStorePagesRev(projectName, ids),
        pageRev: pageRev,
        order: pr.project.order.slice(),
        ids: ids,
      })
    })

    // ── GET /projects → [{id,name,size,platform,pages,updatedAt}] ──
    //   只扫 <root>/ui-projects 下的一级目录；坏项目跳过（列表不该因为一个坏目录整页 500）
    reg('/projects', 'GET', async (req, res) => {
      const root = uiStoreRoot()
      try { nodefs.mkdirSync(root, { recursive: true }) } catch (_) {}
      let entries = []
      try { entries = nodefs.readdirSync(root, { withFileTypes: true }) } catch (_) { entries = [] }
      const out = []
      for (const ent of entries) {
        if (!ent.isDirectory()) continue
        const name = ent.name
        if (name.charAt(0) === '.') continue
        if (uiProjectNameError(name)) continue
        const row = uiStoreProjectRow(name)
        if (!row) continue
        out.push(row)
      }
      out.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0 })
      httpJson(res, { ok: true, projects: out })
    })

    // ── POST /project {name,size?,platform?} → 建目录 + project.json（不建页面）──
    reg('/project', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      if (typeof body.name !== 'string') { httpError(res, 400, { ok: false, error: '缺 name 字段（应为字符串）' }); return }
      const name = body.name.trim()
      const badName = uiProjectNameError(name)
      if (badName) { httpError(res, 400, { ok: false, error: badName }); return }
      const size = (body.size === undefined) ? UI_STORE_DEFAULT_SIZE.slice() : body.size
      if (!uiStoreSizeOk(size)) { httpError(res, 400, { ok: false, error: 'size 必须是 [宽, 高] 两个 8–4000 的整数' }); return }
      const platform = (body.platform === undefined) ? 'web' : body.platform
      if (UI_STORE_PLATFORMS.indexOf(platform) < 0) {
        httpError(res, 400, { ok: false, error: 'platform 必须是 web / ios / android' }); return
      }
      const dir = path.join(uiStoreRoot(), name)
      if (!uiStoreInside(dir)) { httpError(res, 400, { ok: false, error: '项目路径不合法' }); return }
      if (nodefs.existsSync(dir)) { httpError(res, 409, { ok: false, error: '项目已存在' }); return }
      const now = uiStoreNow()
      const project = {
        version: UI_STORE_VERSION,
        id: 'pj-' + uiStoreBase36(8),
        name: name,
        size: size,
        platform: platform,
        createdAt: now,
        updatedAt: now,
        order: [],
      }
      try {
        nodefs.mkdirSync(uiStoreRoot(), { recursive: true })
        nodefs.mkdirSync(dir)
      } catch (e) {
        if (e && e.code === 'EEXIST') { httpError(res, 409, { ok: false, error: '项目已存在' }); return }
        throw e
      }
      let projectRev = ''
      try {
        nodefs.mkdirSync(path.join(dir, 'pages'))
        projectRev = uiStoreWriteProject(name, project, null).rev
      } catch (e) {
        // 建一半失败 → 清掉目录，别留下"以后一直 409 说已存在"的死项目
        try { nodefs.rmSync(dir, { recursive: true, force: true }) } catch (_) {}
        throw e
      }
      httpJson(res, { ok: true, project: project, rev: projectRev, updatedAt: project.updatedAt })
    })

    // ── POST /pages {project} → 页面清单（按 order；缺 id 的排最后）──
    reg('/pages', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const pr = uiStoreLoadProject(body.project)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      const pages = []
      for (const id of uiStoreOrderedIds(body.project, pr.project)) {
        const row = uiStorePageSummary(body.project, id)
        if (row) pages.push(row)
      }
      httpJson(res, { ok: true, project: body.project, pages: pages })
    })

    // ── POST /page/get {project,id} → 整页 JSON ──
    reg('/page/get', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const pr = uiStoreLoadProject(body.project)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      const r = uiStoreReadPageAt(body.project, body.id)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      httpJson(res, { ok: true, page: r.page, rev: r.rev })
    })

    // ── POST /page/create {project,name?,size?} → 新页（空白 root）──
    reg('/page/create', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const pr = uiStoreLoadProject(body.project)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      const projectName = body.project
      const names = uiStorePageNames(projectName, pr.project)
      let name = ''
      if (body.name !== undefined && body.name !== null) {
        name = typeof body.name === 'string' ? body.name.trim() : ''
        const badName = uiStorePageNameError(name)
        if (badName) { httpError(res, 400, { ok: false, error: badName }); return }
        if (names.indexOf(name) >= 0) { httpError(res, 409, { ok: false, error: '页面名称已存在' }); return }
      } else {
        for (let n = 1; n < 100000; n++) {
          const cand = '页面 ' + n
          if (names.indexOf(cand) < 0) { name = cand; break }
        }
        if (!name) name = '页面'
      }
      let size = null
      if (body.size !== undefined && body.size !== null) {
        if (!uiStoreSizeOk(body.size)) { httpError(res, 400, { ok: false, error: 'size 必须是 [宽, 高] 两个 8–4000 的整数' }); return }
        size = body.size.slice()
      }
      const existing = new Set(uiStorePageIds(projectName))
      let id = ''
      for (let n = 0; n < 100; n++) {
        const cand = 'p-' + uiStoreBase36(8)
        if (!existing.has(cand)) { id = cand; break }
      }
      if (!id) throw new Error('生成页面 id 失败（重试 100 次仍冲突）')
      const now = uiStoreNow()
      const page = {
        version: UI_STORE_VERSION,
        id: id,
        name: name,
        size: size,
        platform: null,
        paper: 'light',
        notes: [],
        root: {
          type: 'col',
          id: 'root',
          pad: 20,
          gap: 12,
          children: [
            { type: 'text', id: 't1', text: '新页面', role: 'body' },
            { type: 'button', id: 'btn1', text: '按钮', variant: 'primary', full: true },
          ],
        },
        createdAt: now,
        updatedAt: now,
      }
      const v = uiStoreValidatePage(page)
      if (!v.ok) { uiStoreSendErr(res, { status: 400, error: v.error, path: v.path }); return }
      const w = uiStoreWritePage(projectName, page, null)
      // 页面写成功后再改 order（失败只记日志：页面文件已经在，order 缺了也只是排最后）
      try {
        pr.project.order.push(id)
        pr.project.updatedAt = uiStoreNow()
        uiStoreWriteProject(projectName, pr.project, pr.text)
      } catch (e) {
        console.error('[collab-canvas] ui-v2 建页后写 project.json 失败（页面已存在，order 缺项会排最后）:', e && e.message)
      }
      httpJson(res, { ok: true, page: page, rev: w.rev, updatedAt: page.updatedAt })
    })

    // ── POST /page/patch {project,id,ops:[{path,value}],baseRev?} ──
    reg('/page/patch', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const pr = uiStoreLoadProject(body.project)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      const r = uiStoreReadPageAt(body.project, body.id)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      if (body.baseRev !== undefined && body.baseRev !== null && String(body.baseRev) !== '') {
        if (String(body.baseRev) !== r.rev) {
          httpError(res, 409, {
            ok: false, code: 'conflict', error: '页面已被修改（baseRev 与磁盘不一致，本次未写入）',
            current: { rev: r.rev, updatedAt: r.page.updatedAt },
          })
          return
        }
      }
      if (!Array.isArray(body.ops)) { httpError(res, 400, { ok: false, error: '缺 ops 字段（应为数组 [{path,value}]）' }); return }
      const page = r.page
      for (let i = 0; i < body.ops.length; i++) {
        const applied = uiStoreApplyOp(page, body.ops[i])
        if (!applied.ok) {
          uiStoreSendErr(res, { status: 400, error: 'ops[' + i + '] ' + applied.error, path: applied.path })
          return
        }
      }
      page.updatedAt = uiStoreNow()
      const v = uiStoreValidatePage(page)
      if (!v.ok) { uiStoreSendErr(res, { status: 400, error: v.error, path: v.path }); return }
      const w = uiStoreWritePage(body.project, page, r.text)
      uiStoreTouchProject(body.project)
      httpJson(res, { ok: true, id: page.id, page: page, rev: w.rev, updatedAt: page.updatedAt })
    })

    // ── POST /page/replace {project,id,spec,baseRev?} ──
    reg('/page/replace', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const pr = uiStoreLoadProject(body.project)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      const r = uiStoreReadPageAt(body.project, body.id)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      if (body.baseRev !== undefined && body.baseRev !== null && String(body.baseRev) !== '') {
        if (String(body.baseRev) !== r.rev) {
          httpError(res, 409, {
            ok: false, code: 'conflict', error: '页面已被修改（baseRev 与磁盘不一致，本次未写入）',
            current: { rev: r.rev, updatedAt: r.page.updatedAt },
          })
          return
        }
      }
      const spec = body.spec
      if (!uiStorePlainObject(spec)) { httpError(res, 400, { ok: false, error: '缺 spec 字段（应为页面 JSON 对象）' }); return }
      const specOk = {
        version: 1, id: 1, name: 1, size: 1, platform: 1, paper: 1,
        notes: 1, root: 1, createdAt: 1, updatedAt: 1,
        // ★ v8（docs/UI-V2-FIELDS-V8.md §2）：整页替换要能带上页级初始状态
        state: 1,
      }
      for (const key of Object.keys(spec)) {
        if (!uiStoreHas(specOk, key)) { httpError(res, 400, { ok: false, error: 'spec 里有未知页面字段 "' + key + '"', path: key }); return }
      }
      if (spec.version !== undefined && spec.version !== UI_STORE_VERSION) {
        httpError(res, 400, { ok: false, error: 'spec.version 必须是 2', path: 'version' }); return
      }
      if (spec.id !== undefined && spec.id !== r.page.id) {
        httpError(res, 400, { ok: false, error: 'spec.id 与路由 id 不一致（id 不可改）', path: 'id' }); return
      }
      const name = (spec.name === undefined) ? r.page.name : spec.name
      const badName = uiStorePageNameError(name)
      if (badName) { httpError(res, 400, { ok: false, error: badName, path: 'name' }); return }
      const names = uiStorePageNames(body.project, pr.project)
      // 名字没变时允许；变重了才 409
      if (name !== r.page.name && names.indexOf(name) >= 0) {
        httpError(res, 409, { ok: false, error: '页面名称已存在' }); return
      }
      const page = {
        version: UI_STORE_VERSION,
        id: r.page.id,
        name: name,
        size: (spec.size === undefined) ? null : spec.size,
        platform: (spec.platform === undefined) ? null : spec.platform,
        paper: (spec.paper === undefined) ? 'light' : spec.paper,
        notes: (spec.notes === undefined) ? [] : spec.notes,
        root: spec.root,
        createdAt: r.page.createdAt,
        updatedAt: uiStoreNow(),
      }
      // ★ v8（契约 §2）：spec 带了 state 就原样带进来（没带就不凭空补，老页面字节不变）
      if (spec.state !== undefined) page.state = spec.state
      const v = uiStoreValidatePage(page)
      if (!v.ok) { uiStoreSendErr(res, { status: 400, error: v.error, path: v.path }); return }
      const w = uiStoreWritePage(body.project, page, r.text)
      uiStoreTouchProject(body.project)
      httpJson(res, { ok: true, id: page.id, page: page, rev: w.rev, updatedAt: page.updatedAt })
    })

    // ── POST /page/rename {project,id,name} ──
    reg('/page/rename', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const r = uiStoreRenamePage(body.project, body.id, body.name)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      httpJson(res, { ok: true, id: r.id, name: r.name, page: r.page, rev: r.rev, updatedAt: r.updatedAt })
    })

    // ── POST /page/delete {project,id} → 删文件 + 从 order 移除 ──
    reg('/page/delete', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const r = uiStoreDeletePage(body.project, body.id)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      httpJson(res, { ok: true, id: r.id, deleted: true, rev: r.rev, updatedAt: r.updatedAt })
    })

    // ── POST /page/reorder {project,order:[id…]} ──
    reg('/page/reorder', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const pr = uiStoreLoadProject(body.project)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      if (!Array.isArray(body.order)) { httpError(res, 400, { ok: false, error: '缺 order 字段（应为页面 id 数组）' }); return }
      const existing = new Set(uiStorePageIds(body.project))
      const seen = new Set()
      const order = []
      for (const id of body.order) {
        if (typeof id !== 'string' || !uiStorePageIdOk(id)) {
          httpError(res, 400, { ok: false, error: 'order 里有不合法的页面 id', path: 'order' }); return
        }
        if (!existing.has(id)) { httpError(res, 400, { ok: false, error: 'order 里的页面不存在：' + id, path: 'order' }); return }
        if (seen.has(id)) { httpError(res, 400, { ok: false, error: 'order 里有重复的页面 id：' + id, path: 'order' }); return }
        seen.add(id)
        order.push(id)
      }
      // 没列出来的页排最后（按 id 字典序）—— 与 /pages 的读法保持同一规则
      const rest = Array.from(existing).filter(function (id) { return !seen.has(id) }).sort()
      pr.project.order = order.concat(rest)
      pr.project.updatedAt = uiStoreNow()
      const pw = uiStoreWriteProject(body.project, pr.project, pr.text)
      httpJson(res, { ok: true, order: pr.project.order.slice(), rev: pw.rev, updatedAt: pr.project.updatedAt })
    })

    // ── GET /export?project=&format=json|html[&id=] ──
    reg('/export', 'GET', async (req, res) => {
      const url = new URL(req.url, 'http://x')
      const projectName = url.searchParams.get('project')
      const format = url.searchParams.get('format') || 'json'
      if (format !== 'json' && format !== 'html') {
        httpError(res, 400, { ok: false, error: 'format 只能是 json / html（v2 不导出 md）' }); return
      }
      const pr = uiStoreLoadProject(projectName)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      let ids = uiStoreOrderedIds(projectName, pr.project)
      const one = url.searchParams.get('id')
      if (one !== null && one !== '') {
        if (!uiStorePageIdOk(one)) { httpError(res, 400, { ok: false, error: '页面 id 不合法' }); return }
        if (ids.indexOf(one) < 0) { httpError(res, 404, { ok: false, error: '页面不存在' }); return }
        ids = [one]
      }
      const pages = []
      for (const id of ids) {
        const r = uiStoreReadPageAt(projectName, id)
        if (!r.ok) { uiStoreSendErr(res, r); return }
        pages.push(r.page)
      }
      if (format === 'json') {
        const bundle = { version: UI_STORE_VERSION, project: pr.project, pages: pages }
        uiStoreSendDownload(res, 'ui-' + projectName + '.json', 'application/json', JSON.stringify(bundle, null, 2))
        return
      }
      // html：宿主不能 require 浏览器渲染器（lib/ui/ui-canvas.js 是浏览器侧文件），
      //   所以本期**不伪造 HTML**：回 JSON 信封 + 每页 spec，由客户端拿
      //   __ccvUi.renderScreen / exportHtml 渲染。html 字段固定 null 占位，
      //   以后宿主能做 SSG 时再填（结构不变，客户端不用改协议）。
      const pagesOut = pages.map(function (page) {
        return {
          id: page.id,
          name: page.name,
          size: page.size === null ? pr.project.size.slice() : page.size.slice(),
          paper: page.paper,
          html: null,
          spec: page,
        }
      })
      httpJson(res, {
        ok: true,
        format: 'html',
        project: { name: projectName, size: pr.project.size.slice(), platform: pr.project.platform },
        pages: pagesOut,
      })
    })

    // ══ 补功能：项目重命名 / 项目删除（回收站）/ 页面复制 ═════════════════
    // ── POST /project/rename {project,name} → 改目录名 + project.json.name ──
    //   逻辑在 uiStoreRenameProject（ui_project_rename 工具共用同一份）：
    //   先校验再动盘；目录改名后 project.json 写失败 → 目录名改回去，绝不留下「名字对不上」的项目。
    //   重名 409 / 非法名 400 / 项目不存在 404 / 改成同名 = 无操作（不写盘、不留备份）。
    reg('/project/rename', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const r = uiStoreRenameProject(body.project, body.name)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      httpJson(res, { ok: true, project: r.project, projectMeta: r.projectMeta, rev: r.rev })
    })

    // ── POST /project/delete {project} → 不硬删：整目录移进 ui-projects/.trash/ ──
    //   逻辑在 uiStoreDeleteProject（ui_project_delete 工具共用同一份）：
    //   回收站路径 .trash/<项目名>.<YYYYMMDD-HHmmss>[-2]/（同一秒删同名项目也不互相覆盖）。
    //   /projects 只扫一级目录且跳过 . 开头的名字 → .trash 永远不会被当成项目（旧逻辑 ✓）。
    reg('/project/delete', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const r = uiStoreDeleteProject(body.project)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      httpJson(res, { ok: true, project: r.project, trashedTo: r.trashedTo })
    })

    // ── POST /page/duplicate {project,id,name?} → 深拷贝页面，插在原页后面 ──
    //   逻辑在 uiStoreDuplicatePage（ui_page_duplicate 工具共用同一份）：
    //   新 id（p- + 8 位 base36）/ 默认名 <原名> 副本 / createdAt = updatedAt = 现在；
    //   内容走 JSON 深拷贝，之后改副本不影响原件；写盘前过严格 schema 校验。
    reg('/page/duplicate', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const r = uiStoreDuplicatePage(body.project, body.id, body.name)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      httpJson(res, { ok: true, page: r.page, rev: r.rev })
    })
  }

    // ==================== 50-tools.js ====================
// ── UI 话布 v2 · 模型可见工具（ui_*，2026-12-02）────────────────────────
  //   为什么有这一层：数据层（40-store.js）只挂了 HTTP 路由（给浏览器面板用），
  //   别的会话里的 AI 根本**看不到**「UI 话布」这个能力。这里把同一套 store 函数
  //   包装成 16 个工具（10 个基础 + 5 个项目/页面管理：改名 / 删除 / 复制
  //   + 1 个 ui_help 能力自查：字段/动作/状态/错误码都从宿主真实表生成），
  //   让 AI 能直接生成/修改设计稿数据，也能自己查清能写什么。
  //
  //   铁律：
  //     · 校验/读写**全部复用 40-store.js 的现成函数**（uiStoreValidatePage /
  //       uiStoreValidateNode / uiStoreValidateField / uiStoreGenNodeId /
  //       uiStoreLoadProject / uiStorePageNameError / uiStoreInside …），绝不另写一套
  //     · 写页面/项目一律走 uiStoreWritePage / uiStoreWriteProject（内部就是
  //       10-save.js 的 uiSaveWriteAtomic + .backup 轮转，写前备份保留 5 份）
  //     · 每个工具返回 JSON 字符串；失败统一 { ok:false, error:{ code, message } }，
  //       execute **绝不抛异常**（模型调用失败不该炸掉整轮）
  //     · 不注册任何 HTTP 路由；不引用文档侧任何符号（解耦守卫会盯着）
  //   工具只在 UI 话布自己的模块作用域里调 uiStore*（构建时同目录文件拼成一个闭包）。

  // 页面允许的顶层字段（与 40-store 的严格校验同一份口径；写 spec 前先挡一道）
  const UI_TOOL_PAGE_KEYS = {
    version: 1, id: 1, name: 1, size: 1, platform: 1, paper: 1,
    notes: 1, root: 1, state: 1, createdAt: 1, updatedAt: 1,
  }
  const UI_TOOL_EXPORT_DIR = 'exports'
  const UI_TOOL_ADD_MAX = 200        // 一次最多加多少个节点（再多分批写，面板撤销更稳）

  // ── 统一返回 / 错误 ────────────────────────────────────────────────────
  function uiToolFail(code, message, extra) {
    const out = { ok: false, error: { code: code, message: message } }
    if (extra) {
      for (const k of Object.keys(extra)) {
        if (k !== 'ok' && k !== 'error' && extra[k] !== undefined) out[k] = extra[k]
      }
    }
    return out
  }
  // 40-store 的错误对象是 {status, error, path} → 转成工具统一错误
  //   conflictCode：409 用哪个工具错误码（改名撞名用 E_EXISTS；其余沿用 E_CONFLICT）
  function uiToolStoreFail(r, conflictCode) {
    const status = r && r.status
    const code = status === 404 ? 'E_NOT_FOUND'
      : status === 409 ? (conflictCode || 'E_CONFLICT')
        : status === 400 ? 'E_BAD_ARGS' : 'E_STORE'
    return uiToolFail(code, String((r && r.error) || '操作失败'), (r && r.path) ? { path: r.path } : null)
  }
  // 每个 execute 都套这一层：把「意外抛异常」也变成一条正常错误结果
  function uiToolWrap(fn) {
    return async function (args) {
      try {
        return JSON.stringify(await fn(args || {}))
      } catch (e) {
        return JSON.stringify(uiToolFail('E_IO', '操作失败：' + ((e && e.message) || String(e))))
      }
    }
  }
  function uiToolRender(_args, v) { return [{ type: 'text', text: v }] }
  const UI_TOOL_OUTPUT = { schema: { type: 'string' }, render: uiToolRender }
  // 🔴 DSH 工具层传给 execute 的 args 是**深冻结**的（Object.freeze）。
  //   而 40-store 的严格校验会给缺 id 的节点补 id（`node.id = …`，就地赋值）→
  //   直接把 args 里的对象交给校验层会抛 TypeError:
  //   "Cannot add property id, object is not extensible"（2026-12-04 主人实测：
  //   ui_nodes_add / ui_page_write 全部 E_IO，读操作正常）。
  //   所以凡是会被校验/写入层"补字段"的入参，一律先深拷贝成可写副本。
  function uiToolClone(v) {
    if (v === undefined || v === null) return v
    if (typeof v !== 'object') return v
    try { return JSON.parse(JSON.stringify(v)) } catch (_) { return v }
  }
  function uiToolStr(args, key) {
    const v = args ? args[key] : undefined
    return typeof v === 'string' ? v.trim() : ''
  }
  // DSH 工具参数 type:'json' 允许模型把 JSON 当**字符串**传（2026-12-05 主人实测：
  //   ui_page_write 收到字符串 spec 时直接误报 E_BAD_ARGS，真对象才通过）。
  //   · 非字符串（对象/数组/null/数字…）原样返回，交给调用方自己的类型校验
  //   · 字符串能 JSON.parse → 用解析结果；解析失败 → undefined（调用方据此报「不是合法 JSON」）
  function uiToolParseJson(v) {
    if (typeof v !== 'string') return v
    const s = v.trim()
    if (!s) return undefined
    try { return JSON.parse(s) } catch (_) { return undefined }
  }
  // 节点树统计（children 与 list 的 template 都算，与 40-store 校验口径一致）
  function uiToolCountNodes(n) {
    if (!uiStorePlainObject(n)) return 0
    let c = 1
    if (Array.isArray(n.children)) {
      for (const ch of n.children) c += uiToolCountNodes(ch)
    }
    if (uiStorePlainObject(n.template)) c += uiToolCountNodes(n.template)
    return c
  }
  // 按路径找容器节点：语法完全交给 40-store 的 uiStoreParsePath（不另写一套）
  function uiToolResolveNode(page, p) {
    const parsed = uiStoreParsePath(p)
    if (!parsed.ok) return { ok: false, error: parsed.error, path: p }
    const segs = parsed.segs
    let cur = page.root
    let curPath = 'root'
    for (let i = 1; i < segs.length; i++) {
      const seg = segs[i]
      if (seg.key === 'children') {
        if (seg.idxs.length !== 1) return { ok: false, error: '只有 children 支持一个下标，且不能连续下标', path: p }
        if (!uiStorePlainObject(cur) || !Array.isArray(cur.children)) {
          return { ok: false, error: '路径不存在：' + curPath + ' 没有 children 数组', path: p }
        }
        const idx = seg.idxs[0]
        if (!Number.isInteger(idx) || idx < 0 || idx >= cur.children.length) {
          return { ok: false, error: 'children 下标越界：' + idx + '（共 ' + cur.children.length + ' 个）', path: p }
        }
        const child = cur.children[idx]
        if (!uiStorePlainObject(child)) return { ok: false, error: '路径不存在：' + curPath + '.children[' + idx + '] 不是对象', path: p }
        cur = child
        curPath = curPath + '.children[' + idx + ']'
        continue
      }
      if (seg.key === 'template') {
        if (seg.idxs.length) return { ok: false, error: 'template 不支持下标', path: p }
        if (!uiStorePlainObject(cur) || !uiStorePlainObject(cur.template)) {
          return { ok: false, error: '路径不存在：' + curPath + ' 没有 template 节点', path: p }
        }
        cur = cur.template
        curPath = curPath + '.template'
        continue
      }
      return { ok: false, error: '路径中间段只能是 children[n] / template（收到 "' + seg.key + '"）', path: p }
    }
    if (!uiStorePlainObject(cur)) return { ok: false, error: '路径指向的不是节点对象', path: p }
    return { ok: true, node: cur, nodePath: curPath }
  }
  // 走到「最后一段」的父级（删除节点要用）：最后一段只能是 children[n] / template
  function uiToolWalkToParent(page, segs, p) {
    let cur = page.root
    let curPath = 'root'
    for (let i = 1; i < segs.length - 1; i++) {
      const seg = segs[i]
      if (seg.key === 'children') {
        if (seg.idxs.length !== 1) return { ok: false, error: '只有 children 支持一个下标，且不能连续下标', path: p }
        if (!uiStorePlainObject(cur) || !Array.isArray(cur.children)) {
          return { ok: false, error: '路径不存在：' + curPath + ' 没有 children 数组', path: p }
        }
        const idx = seg.idxs[0]
        if (!Number.isInteger(idx) || idx < 0 || idx >= cur.children.length) {
          return { ok: false, error: 'children 下标越界：' + idx + '（共 ' + cur.children.length + ' 个）', path: p }
        }
        const child = cur.children[idx]
        if (!uiStorePlainObject(child)) return { ok: false, error: '路径不存在：' + curPath + '.children[' + idx + '] 不是对象', path: p }
        cur = child
        curPath = curPath + '.children[' + idx + ']'
        continue
      }
      if (seg.key === 'template') {
        if (seg.idxs.length) return { ok: false, error: 'template 不支持下标', path: p }
        if (!uiStorePlainObject(cur) || !uiStorePlainObject(cur.template)) {
          return { ok: false, error: '路径不存在：' + curPath + ' 没有 template 节点', path: p }
        }
        cur = cur.template
        curPath = curPath + '.template'
        continue
      }
      return { ok: false, error: '路径中间段只能是 children[n] / template（收到 "' + seg.key + '"）', path: p }
    }
    return { ok: true, parent: cur, parentPath: curPath, last: segs[segs.length - 1] }
  }
  // ── v7（docs/UI-V2-FIELDS-V7.md §3）：复制节点的深拷贝小工具 ─────────────
  const UI_TOOL_CLONE_NAME_MAX = 40
  const UI_TOOL_CLONE_SUFFIX = ' 副本'
  // 按节点 id 找（children 与 list 的 template 都算；与图层树/校验同一套遍历口径）
  function uiToolFindNodeById(node, id, curPath) {
    if (!uiStorePlainObject(node)) return null
    if (node.id === id) return { node: node, nodePath: curPath }
    if (Array.isArray(node.children)) {
      for (let i = 0; i < node.children.length; i++) {
        const r = uiToolFindNodeById(node.children[i], id, curPath + '.children[' + i + ']')
        if (r) return r
      }
    }
    if (uiStorePlainObject(node.template)) {
      const r = uiToolFindNodeById(node.template, id, curPath + '.template')
      if (r) return r
    }
    return null
  }
  // 复制出来的整棵树 id 全部删掉 —— 写盘校验会按**新路径**重新生成（id 全换）
  function uiToolStripIds(n) {
    if (!uiStorePlainObject(n)) return
    delete n.id
    if (Array.isArray(n.children)) n.children.forEach(uiToolStripIds)
    if (uiStorePlainObject(n.template)) uiToolStripIds(n.template)
  }
  // name 追加「 副本」（连同后缀 ≤40 字：先截原名再加，保证后缀总在）
  //   ⚠️ icon.name 是**图标枚举**，加后缀会被宿主判成未知图标 → 跳过
  function uiToolCloneName(node) {
    if (!uiStorePlainObject(node) || node.type === 'icon') return
    if (typeof node.name !== 'string' || !node.name) return
    const room = UI_TOOL_CLONE_NAME_MAX - UI_TOOL_CLONE_SUFFIX.length
    node.name = node.name.slice(0, room) + UI_TOOL_CLONE_SUFFIX
  }

  // 页面参数：id 或页面名都认（模型不必先背 id）
  function uiToolFindPage(projectName, project, pageArg) {
    const q = typeof pageArg === 'string' ? pageArg.trim() : ''
    if (!q) return { ok: false, error: 'page 必须为页面 id 或页面名' }
    const ids = uiStoreOrderedIds(projectName, project)
    if (ids.indexOf(q) >= 0) return { ok: true, id: q }
    const names = []
    for (const id of ids) {
      const r = uiStoreReadPageAt(projectName, id)
      if (!r.ok) continue
      names.push(r.page.name + '（' + id + '）')
      if (r.page.name === q) return { ok: true, id: id }
    }
    return {
      ok: false,
      error: '页面不存在：' + q + (names.length
        ? '；现有页面：' + names.join('、')
        : '（该项目还没有页面，可先 ui_page_create）'),
    }
  }
  // 读项目 + 读页面：ui_page_write / ui_nodes_add / ui_node_update / ui_node_remove 共用
  function uiToolReadPage(projectName, pageArg) {
    const pr = uiStoreLoadProject(projectName)
    if (!pr.ok) return { ok: false, fail: uiToolStoreFail(pr) }
    const fp = uiToolFindPage(projectName, pr.project, pageArg)
    if (!fp.ok) return { ok: false, fail: uiToolFail('E_NOT_FOUND', fp.error) }
    const r = uiStoreReadPageAt(projectName, fp.id)
    if (!r.ok) return { ok: false, fail: uiToolStoreFail(r) }
    return { ok: true, project: pr.project, page: r.page, text: r.text, rev: r.rev, id: fp.id }
  }
  // 严格校验 + 写盘（备份/原子写都在 40-store → 10-save 里）
  function uiToolWritePage(projectName, page, oldText) {
    const v = uiStoreValidatePage(page)
    if (!v.ok) return { ok: false, fail: uiToolFail('E_BAD_SPEC', v.error, { path: v.path }) }
    const w = uiStoreWritePage(projectName, page, oldText)
    uiStoreTouchProject(projectName)
    return { ok: true, rev: w.rev }
  }

  // ── ui_help（2026-12-10）：自描述能力清单 ─────────────────────────────
  //   主人发现：「我不说，别的会话就不知道 UI 话布有哪些能力」——能力只写在我们
  //   自己的文档里，别的会话只看得到工具描述。这里把**宿主真实表**直接渲染成一份
  //   紧凑 Markdown（≤ 4 KB），任何会话调 ui_help 就能自查，不用去翻仓库文档。
  //
  //   ⚠️ 字段表**只从 UI_STORE_FIELDS_BY_TYPE / UI_STORE_FIELD_KIND / UI_STORE_ENUMS
  //      / UI_STORE_ROLES / UI_STORE_VARIANTS / UI_STORE_UNIVERSAL 生成**，绝不手抄：
  //      白名单改了，这里自动跟着变；docs/UI-CHEATSHEET.md 是 topic=all 的镜像，
  //      tools/test-ui-tools.cjs 会把「表里的控件类型/字段」与真实表逐个比对防漂移。
  const UI_TOOL_HELP_TOPICS = ['all', 'fields', 'actions', 'state', 'errors']
  const UI_TOOL_HELP_MAX = 4096          // 每份 topic 输出的字符上限（省 token）
  // 别名对：a = 新写法，b = 老写法；win = 同时存在时谁优先（写在 Footnote 里）
  const UI_TOOL_HELP_ALIASES = [
    { a: 'fontSize', b: 'size', win: 'fontSize' },
    { a: 'fontWeight', b: 'weight', win: 'fontWeight' },
    { a: 'borderRadius', b: 'radius', win: 'radius' },
    { a: 'borderWidth', b: 'thickness', win: 'thickness' },
    { a: 'color', b: 'fg', win: 'color' },
    { a: 'textDecoration', b: 'underline', win: 'textDecoration' },
  ]
  // 别名标注：只有成对出现（该控件同时认两边）时才给字段加 *，避免误标
  function uiToolHelpAliasMark(fields, field) {
    for (const p of UI_TOOL_HELP_ALIASES) {
      if ((p.a === field && fields.indexOf(p.b) >= 0) || (p.b === field && fields.indexOf(p.a) >= 0)) {
        return field + '*'
      }
    }
    return field
  }
  function uiToolHelpFields() {
    const typeNames = Object.keys(UI_STORE_FIELDS_BY_TYPE)
    // 字段集合完全相同的控件合并成一行（col / row / card 一样 → 一行，省空间）
    const groups = []
    const seen = new Map()
    for (const type of typeNames) {
      const fields = Object.keys(UI_STORE_FIELDS_BY_TYPE[type] || {})
      const key = fields.join('\u0001')
      if (!seen.has(key)) {
        seen.set(key, groups.length)
        groups.push({ types: [], fields: fields })
      }
      groups[seen.get(key)].types.push(type)
    }
    const lines = []
    lines.push('## fields')
    lines.push('通用字段（任何控件）：' + Object.keys(UI_STORE_UNIVERSAL).join(' '))
    lines.push('控件字段（* = 别名，见下）：')
    lines.push('| 控件 | 字段 |')
    lines.push('|---|---|')
    for (const g of groups) {
      lines.push('| ' + g.types.join('/') + ' | ' + g.fields.map(function (f) {
        return uiToolHelpAliasMark(g.fields, f)
      }).join(' ') + ' |')
    }
    // 枚举：字段 → kind（UI_STORE_FIELD_KIND）→ 枚举值（UI_STORE_ENUMS / ROLES / VARIANTS）
    const allFields = []
    for (const f of Object.keys(UI_STORE_UNIVERSAL)) {
      if (allFields.indexOf(f) < 0) allFields.push(f)
    }
    for (const t of typeNames) {
      for (const f of Object.keys(UI_STORE_FIELDS_BY_TYPE[t] || {})) {
        if (allFields.indexOf(f) < 0) allFields.push(f)
      }
    }
    const enumBits = []
    for (const f of allFields) {
      const kind = UI_STORE_FIELD_KIND[f]
      if (!kind) continue
      let vals = uiStoreHas(UI_STORE_ENUMS, kind) ? UI_STORE_ENUMS[kind] : null
      if (!vals && kind === 'role') vals = Object.keys(UI_STORE_ROLES)
      if (!vals && kind === 'variant') vals = UI_STORE_VARIANTS
      if (vals) enumBits.push(f + '=' + vals.join('|'))
    }
    if (enumBits.length) lines.push('枚举：' + enumBits.join('；'))
    lines.push('别名 *：' + UI_TOOL_HELP_ALIASES.map(function (p) {
      return p.a + '↔' + p.b + '（' + p.win + ' 优先）'
    }).join('；'))
    lines.push('数值：x/y=px（可负）；w/h=' + UI_STORE_FRAME_SIZE_MIN + '–' + UI_STORE_FRAME_SIZE_MAX
      + '；opacity=0–1；backdropBlur/borderWidth/underlineThickness=px≥0；lineHeight<4=倍数；'
      + 'shadow 也接受任意 CSS 字符串；name=图层名（≤' + UI_STORE_NODE_NAME_MAX + ' 字）')
    return lines.join('\n')
  }
  function uiToolHelpActions() {
    return [
      '## actions',
      '仅预览态生效（编辑态点击不跳转）；on 两种写法："go:设置页" 或 {"click":"select:tab:b"}（对象只认 click）。',
      '- go:<页名> 跳转页面',
      '- back: 返回上一页',
      '- select:<组>:<值> 切换互斥组选中值（同组只显示一个 value）',
      '- copy:<文本> 复制到剪贴板（不可用时降级提示原文）',
      '- toggle:<目标> 切换目标显隐',
      '- show:<目标> / hide:<目标> 强制显示 / 隐藏',
      '- open:<节点> 以弹层展示（铺满画布 + 遮罩，Esc / 点遮罩关闭）',
      '- close 关闭当前弹层',
      '- scroll:<目标> 滚动到目标',
      '<目标> = 节点 id 或相对路径（如 root.children[1]）；未知动作 → console.warn + 抖动，不执行。',
    ].join('\n')
  }
  function uiToolHelpState() {
    return [
      '## state',
      '- group / value：互斥组成员与值（同组同值的节点互斥）',
      '- when："<组>==<值>"（如 tab==a）；支持否定与逻辑："<组>!=<值>"、用 && / || 组合（&& 优先）；其它形式视为恒真并 console.warn',
      '- 初始选中：页级 page.state（如 {"conn":"lan"}）；没写则取文档顺序第一个 value',
      '- 条件样式：bg / fg / color / shadow / opacity 可写静态值，或 {"<组>==<值>": 值, "default": 值}；静态取 default（缺省取第一个键）',
      '- 预览态切换只改本地状态、不写 spec，退出还原；编辑态全部显示',
    ].join('\n')
  }
  function uiToolHelpErrors() {
    return [
      '## errors',
      '- E_SHRINK：ui_page_write 的节点数比磁盘旧页少 → 拒绝且不落盘；确认删节点传 force:true',
      '- E_BAD_SPEC：节点树/字段值不合法（白名单/深度/节点数），未落盘',
      '- E_BAD_ARGS：参数形状不对（含 json 字符串不是合法 JSON）',
      '- E_BAD_FIELD：ui_node_update 的 patch 字段不合法',
      '- E_NOT_FOUND：项目/页面/节点/路径不存在',
      '- E_EXISTS：项目/页面重名（新建或改名撞名）',
      '- E_CONFLICT：baseVersion 与磁盘 rev 不符（先 ui_page_read 取新 rev）',
    ].join('\n')
  }
  function uiToolHelpMarkdown(topic) {
    if (topic === 'fields') return uiToolHelpFields()
    if (topic === 'actions') return uiToolHelpActions()
    if (topic === 'state') return uiToolHelpState()
    if (topic === 'errors') return uiToolHelpErrors()
    return [
      '# UI 话布 · 能力自查（topic=all）',
      '> 本清单由宿主真实白名单生成；字段/动作拿不准时先调 ui_help（不用猜）。docs/UI-CHEATSHEET.md 与本输出同内容，以 ui_help 输出为准。',
      '## topics',
      'all · fields · actions · state · errors（用法：ui_help {topic:"fields"}）',
      uiToolHelpFields(),
      uiToolHelpActions(),
      uiToolHelpState(),
      uiToolHelpErrors(),
    ].join('\n\n')
  }
  // ui_help 的 output.render：把 JSON 里的 Markdown 原样交给模型（不带 \n 转义），
  //   失败/异常输入时退回普通 JSON 文本（与其它工具一致）。
  function uiToolHelpRender(_args, v) {
    try {
      const o = JSON.parse(v)
      if (o && typeof o.help === 'string') return [{ type: 'text', text: o.help }]
    } catch (_) {}
    return [{ type: 'text', text: v }]
  }

  // ── 工具定义 ───────────────────────────────────────────────────────────
  function initUiTools(ctx) {
    if (!ctx || !ctx.tools || typeof ctx.tools.register !== 'function') {
      console.warn('[collab-canvas] ui-canvas: ctx.tools 不可用，跳过 ui_* 工具注册')
      return
    }

    // 0) ui_help：能力自查（字段/动作/状态/错误码；全部从宿主真实表生成）
    //    「我不说，别的会话就不知道 UI 话布能干什么」的解药：这里自描述。
    ctx.tools.register(defineTool({
      name: 'ui_help',
      description: 'UI 话布（设计稿）能力自查：字段表 / 动作 / 状态 / 错误码一次说清'
        + '（topic: all | fields | actions | state | errors，缺省 all）。'
        + '字段/动作拿不准时先调 ui_help（不用猜）；这是 UI 设计稿工具组（ui_*），不是 Markdown 话布文档（canvas_*）。',
      parameters: {
        topic: { type: 'string', description: 'all / fields / actions / state / errors（缺省 all）' },
      },
      output: { schema: { type: 'string' }, render: uiToolHelpRender },
      execute: uiToolWrap(async function (args) {
        const raw = typeof args.topic === 'string' ? args.topic.trim().toLowerCase() : ''
        const topic = raw || 'all'
        if (UI_TOOL_HELP_TOPICS.indexOf(topic) < 0) {
          return uiToolFail('E_BAD_ARGS', 'topic 只能是 all / fields / actions / state / errors（缺省 all）')
        }
        const help = uiToolHelpMarkdown(topic)
        return { ok: true, topic: topic, chars: help.length, max: UI_TOOL_HELP_MAX, help: help }
      }),
    }))

    // 1) ui_projects：列全部项目（尺寸/平台/页面数/页面名）
    ctx.tools.register(defineTool({
      name: 'ui_projects',
      description: '列出 UI 话布里的全部设计稿项目（尺寸/平台/页面数/页面名）。'
        + '当用户提到"UI 话布/设计稿/界面稿/UI 原型"，或要接着改某个已有界面时，先调用它了解现状。'
        + '这是 UI 设计稿数据（ui_* 工具组），不是 Markdown 话布文档（canvas_* 工具组）。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {},
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function () {
        const root = uiStoreRoot()
        try { nodefs.mkdirSync(root, { recursive: true }) } catch (_) {}
        let entries = []
        try { entries = nodefs.readdirSync(root, { withFileTypes: true }) } catch (_) { entries = [] }
        const out = []
        for (const ent of entries) {
          if (!ent.isDirectory()) continue
          const name = ent.name
          if (name.charAt(0) === '.') continue
          if (uiProjectNameError(name)) continue
          const pr = uiStoreLoadProject(name)
          if (!pr.ok) continue
          const ids = uiStoreOrderedIds(name, pr.project)
          out.push({
            id: pr.project.id,
            name: name,
            size: pr.project.size,
            platform: pr.project.platform,
            pages: ids.length,
            pageNames: uiStorePageNames(name, pr.project),
            updatedAt: pr.project.updatedAt,
          })
        }
        out.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0 })
        return {
          ok: true,
          root: root,
          projects: out,
          hint: out.length
            ? '用 ui_pages 看某项目的页面，用 ui_page_read 读整页；要新建项目用 ui_project_create。'
            : '还没有项目，可先用 ui_project_create 建一个（默认 400×900 / web）。',
        }
      }),
    }))

    // 2) ui_project_create：建项目（默认 400×900 / web）
    ctx.tools.register(defineTool({
      name: 'ui_project_create',
      description: '新建一个 UI 话布设计稿项目（默认尺寸 400×900、平台 web）。'
        + '用户说"建个 UI 项目/设计一个手机界面/做一个 App 页面"且还没有项目时调用。'
        + '建完用 ui_page_create 建第一页。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        name: { type: 'string', required: true, description: '项目名（= 磁盘目录名，1–60 字符，不能含路径分隔符）' },
        size: { type: 'array', items: { type: 'integer' }, description: '画布尺寸 [宽,高]（8–4000 的整数），缺省 [400,900]' },
        platform: { type: 'string', description: 'web / ios / android，缺省 web' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const name = uiToolStr(args, 'name')
        if (!name) return uiToolFail('E_BAD_ARGS', 'name 必须为非空字符串（项目名）')
        const badName = uiProjectNameError(name)
        if (badName) return uiToolFail('E_BAD_ARGS', badName)
        let size = args.size === undefined ? UI_STORE_DEFAULT_SIZE.slice() : args.size
        if (!uiStoreSizeOk(size)) {
          return uiToolFail('E_BAD_ARGS', 'size 必须是 [宽, 高] 两个 8–4000 的整数（缺省 [400,900]）')
        }
        size = size.slice()
        const platform = args.platform === undefined ? 'web' : args.platform
        if (UI_STORE_PLATFORMS.indexOf(platform) < 0) {
          return uiToolFail('E_BAD_ARGS', 'platform 只能是 web / ios / android（缺省 web）')
        }
        const dir = path.join(uiStoreRoot(), name)
        if (!uiStoreInside(dir)) return uiToolFail('E_BAD_ARGS', '项目路径不合法')
        if (nodefs.existsSync(dir)) return uiToolFail('E_EXISTS', '项目已存在：' + name)
        const now = uiStoreNow()
        const project = {
          version: UI_STORE_VERSION,
          id: 'pj-' + uiStoreBase36(8),
          name: name,
          size: size,
          platform: platform,
          createdAt: now,
          updatedAt: now,
          order: [],
        }
        let w = null
        try {
          nodefs.mkdirSync(uiStoreRoot(), { recursive: true })
          nodefs.mkdirSync(dir)
          nodefs.mkdirSync(path.join(dir, 'pages'))
          w = uiStoreWriteProject(name, project, null)
        } catch (e) {
          // 建一半失败 → 清掉目录，别留下"以后一直说已存在"的死项目
          try { nodefs.rmSync(dir, { recursive: true, force: true }) } catch (_) {}
          return uiToolFail('E_IO', '建项目失败：' + ((e && e.message) || String(e)))
        }
        return {
          ok: true,
          project: { id: project.id, name: name, size: size, platform: platform, pages: 0 },
          rev: w.rev,
          hint: '已创建；接着 ui_page_create 建页，再用 ui_nodes_add / ui_page_write 填内容。',
        }
      }),
    }))

    // 3) ui_page_create：建页面
    ctx.tools.register(defineTool({
      name: 'ui_page_create',
      description: '在 UI 话布项目里新建一个页面（默认给一个空白骨架：标题文字 + 按钮）。'
        + '已有项目、要做新界面时调用；页面尺寸缺省继承项目。'
        + '建完用 ui_nodes_add 加控件，或用 ui_page_write 整页替换。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        name: { type: 'string', description: '页面名，缺省自动「页面 N」（同项目内不能重名）' },
        size: { type: 'array', items: { type: 'integer' }, description: '页面尺寸 [宽,高]，缺省继承项目' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const pr = uiStoreLoadProject(projectName)
        if (!pr.ok) return uiToolStoreFail(pr)
        const names = uiStorePageNames(projectName, pr.project)
        let name = ''
        if (args.name !== undefined && args.name !== null) {
          name = typeof args.name === 'string' ? args.name.trim() : ''
          const badName = uiStorePageNameError(name)
          if (badName) return uiToolFail('E_BAD_ARGS', badName)
          if (names.indexOf(name) >= 0) return uiToolFail('E_CONFLICT', '页面名称已存在：' + name)
        } else {
          for (let n = 1; n < 100000; n++) {
            const cand = '页面 ' + n
            if (names.indexOf(cand) < 0) { name = cand; break }
          }
          if (!name) name = '页面'
        }
        let size = null
        if (args.size !== undefined && args.size !== null) {
          if (!uiStoreSizeOk(args.size)) {
            return uiToolFail('E_BAD_ARGS', 'size 必须是有效尺寸 [宽, 高] 两个 8–4000 的整数')
          }
          size = args.size.slice()
        }
        const existing = new Set(uiStorePageIds(projectName))
        let id = ''
        for (let n = 0; n < 100; n++) {
          const cand = 'p-' + uiStoreBase36(8)
          if (!existing.has(cand)) { id = cand; break }
        }
        if (!id) return uiToolFail('E_STORE', '生成页面 id 失败（重试 100 次仍冲突）')
        const now = uiStoreNow()
        const page = {
          version: UI_STORE_VERSION,
          id: id,
          name: name,
          size: size,
          platform: null,
          paper: 'light',
          notes: [],
          root: {
            type: 'col',
            id: 'root',
            pad: 20,
            gap: 12,
            children: [
              { type: 'text', id: 't1', text: '新页面', role: 'body' },
              { type: 'button', id: 'btn1', text: '按钮', variant: 'primary', full: true },
            ],
          },
          createdAt: now,
          updatedAt: now,
        }
        const v = uiStoreValidatePage(page)
        if (!v.ok) return uiToolFail('E_BAD_SPEC', v.error, { path: v.path })
        const w = uiStoreWritePage(projectName, page, null)
        try {
          // order 追加到末尾（与面板建页同一规则；失败只记日志：页面文件已经在）
          pr.project.order.push(id)
          pr.project.updatedAt = uiStoreNow()
          uiStoreWriteProject(projectName, pr.project, pr.text)
        } catch (e) {
          console.error('[collab-canvas] ui-tools 建页后写 project.json 失败（页面已存在，order 缺项会排最后）:', e && e.message)
        }
        return {
          ok: true,
          project: projectName,
          page: { id: id, name: name, size: size, version: page.version },
          rev: w.rev,
          hint: '页面已建（空白骨架）；用 ui_nodes_add 往里加节点，或 ui_page_write 整页替换。',
        }
      }),
    }))

    // 4) ui_pages：列页面
    ctx.tools.register(defineTool({
      name: 'ui_pages',
      description: '列出某个 UI 话布项目里的页面（id/名字/尺寸/平台/节点数）。'
        + '不确定页面 id 或名字时先调用它；ui_page_read / ui_node_update 的 page 参数可以传这里的 id 或名字。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const pr = uiStoreLoadProject(projectName)
        if (!pr.ok) return uiToolStoreFail(pr)
        const pages = []
        for (const id of uiStoreOrderedIds(projectName, pr.project)) {
          const r = uiStoreReadPageAt(projectName, id)
          if (!r.ok) continue
          pages.push({
            id: r.page.id,
            name: r.page.name,
            size: r.page.size,
            platform: r.page.platform,
            paper: r.page.paper,
            nodes: uiToolCountNodes(r.page.root),
            rev: r.rev,
            updatedAt: r.page.updatedAt,
          })
        }
        return {
          ok: true,
          project: projectName,
          pages: pages,
          hint: pages.length
            ? '读整页用 ui_page_read（page 传 id 或名字）；改内容用 ui_nodes_add / ui_node_update / ui_page_write。'
            : '该项目还没有页面，可先用 ui_page_create 建一页。',
        }
      }),
    }))

    // 5) ui_page_read：读整页
    ctx.tools.register(defineTool({
      name: 'ui_page_read',
      description: '读取 UI 话布的一整页设计稿（完整节点树 spec + rev 版本指纹）。'
        + '改页面前必须先读；ui_page_write 的 baseVersion 就用这里返回的 rev。page 可传页面 id 或页面名。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名（来自 ui_pages）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        return {
          ok: true,
          project: projectName,
          id: got.page.id,
          name: got.page.name,
          version: got.page.version,
          rev: got.rev,
          spec: got.page,
          hint: '整页 spec 在 spec 字段。改整页用 ui_page_write（baseVersion=' + got.rev + '）；改单个字段用 ui_node_update。',
        }
      }),
    }))

    // 6) ui_page_write：整页替换（乐观锁 = rev）
    ctx.tools.register(defineTool({
      name: 'ui_page_write',
      description: '用完整节点树替换 UI 话布的一整页（适合 AI 从零生成或大改）。'
        + '写前必须先 ui_page_read，并把它的 rev 作为 baseVersion 传进来防覆盖；'
        + '字段白名单/深度/节点数校验不过则**不落盘**。'
        + '写盘安全（E_SHRINK）：新 spec 的节点总数比磁盘旧页**少**时会拒绝（不落盘），'
        + '确认这次就是要删节点请显式传 force:true。'
        + '只想改一两个字段用 ui_node_update，只想加节点用 ui_nodes_add。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名' },
        spec: { type: 'json', required: true, description: '完整页面 JSON（name/size/platform/paper/notes/root 等；对象或 JSON 字符串都行）' },
        baseVersion: { type: 'string', description: '期望的 rev（来自 ui_page_read），不符则冲突拒绝、不落盘' },
        force: { type: 'boolean', description: '节点数变少时也强制写入（默认 false：新节点数 < 旧页 → E_SHRINK 不落盘）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        // DSH 的 json 参数也可能收到**字符串**（模型把 JSON 序列化后传）→ 先解析；
        //   解析失败才报错，错误信息区分「字符串但不是合法 JSON」与「根本不是对象」。
        const rawSpec = uiToolParseJson(args.spec)
        if (rawSpec === undefined && typeof args.spec === 'string') {
          return uiToolFail('E_BAD_ARGS', 'spec 是字符串但不是合法 JSON（JSON.parse 失败）——请传 JSON 对象或合法的 JSON 字符串')
        }
        // 入参是冻结的（见 uiToolClone 的注释）→ 先深拷贝，校验/补 id 都在副本上做
        const spec = uiToolClone(rawSpec)
        if (!uiStorePlainObject(spec)) return uiToolFail('E_BAD_ARGS', 'spec 必须是页面 JSON 对象（含 root 节点树）')
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const r = { page: got.page, text: got.text, rev: got.rev }
        // 乐观锁：字符串按 rev 指纹比（与面板 /page/replace 的 baseRev 同一口径），
        //   数字按页面 schema 版本比（UI 话布的 version 固定 2，没有单调计数器）
        if (args.baseVersion !== undefined && args.baseVersion !== null && String(args.baseVersion) !== '') {
          const bv = args.baseVersion
          const stale = typeof bv === 'number' ? bv !== r.page.version : String(bv) !== r.rev
          if (stale) {
            return uiToolFail('E_CONFLICT', '版本冲突：页面已被修改（baseVersion 与磁盘不一致，本次未写入）。'
              + '当前 rev = ' + r.rev, { currentRev: r.rev, currentVersion: r.page.version })
          }
        }
        // 顶层字段白名单（与 40-store 的严格校验同一份口径）
        for (const key of Object.keys(spec)) {
          if (!uiStoreHas(UI_TOOL_PAGE_KEYS, key)) {
            return uiToolFail('E_BAD_ARGS', 'spec 里有未知页面字段 "' + key + '"', { path: key })
          }
        }
        if (spec.version !== undefined && spec.version !== UI_STORE_VERSION) {
          return uiToolFail('E_BAD_ARGS', 'spec.version 必须是 2', { path: 'version' })
        }
        if (spec.id !== undefined && spec.id !== r.page.id) {
          return uiToolFail('E_BAD_ARGS', 'spec.id 与页面 id 不一致（id 不可改）', { path: 'id' })
        }
        const rawName = spec.name === undefined ? r.page.name : spec.name
        const badName = uiStorePageNameError(rawName)
        if (badName) return uiToolFail('E_BAD_ARGS', badName, { path: 'name' })
        const name = rawName.trim()
        if (name !== r.page.name && uiStorePageNames(projectName, got.project).indexOf(name) >= 0) {
          return uiToolFail('E_CONFLICT', '页面名称已存在：' + name, { path: 'name' })
        }
        const page = {
          version: UI_STORE_VERSION,
          id: r.page.id,
          name: name,
          size: spec.size === undefined ? null : spec.size,
          platform: spec.platform === undefined ? null : spec.platform,
          paper: spec.paper === undefined ? 'light' : spec.paper,
          notes: spec.notes === undefined ? [] : spec.notes,
          root: spec.root,
          createdAt: r.page.createdAt,
          updatedAt: uiStoreNow(),
        }
        // ★ v6（2026-12-05，docs/UI-V2-FIELDS-V6.md §3）：写盘安全 ——
        //   新 spec 的节点总数比磁盘旧页**少**时默认拒绝（E_SHRINK，文件不动），
        //   防止一次"整页重写"静默删掉节点；确认要删请显式 force:true。
        //   先校验一次：非法 spec 报它自己的错（E_BAD_SPEC），不会被 E_SHRINK 抢在前面。
        //   计数口径与 ui_pages 的 nodes 一致（children 与 list 的 template 都算）。
        const preCheck = uiStoreValidatePage(page)
        if (!preCheck.ok) return uiToolFail('E_BAD_SPEC', preCheck.error, { path: preCheck.path })
        const oldCount = uiToolCountNodes(r.page.root)
        const newCount = uiToolCountNodes(page.root)
        if (args.force !== true && newCount < oldCount) {
          return uiToolFail('E_SHRINK',
            '本次写入会少 ' + (oldCount - newCount) + ' 个节点（旧 ' + oldCount + ' → 新 ' + newCount +
            '）；确认要覆盖请传 force:true', { data: { oldCount: oldCount, newCount: newCount } })
        }
        const w = uiToolWritePage(projectName, page, r.text)
        if (!w.ok) return w.fail
        return {
          ok: true,
          id: page.id,
          name: page.name,
          version: page.version,
          rev: w.rev,
          updatedAt: page.updatedAt,
          hint: '整页已写入（旧版本进了 .backup，保留最近 5 份）。下次写之前用新的 rev 当 baseVersion。',
        }
      }),
    }))

    // 7) ui_nodes_add：往容器追加节点（v7：也可 from 复制已有节点）
    ctx.tools.register(defineTool({
      name: 'ui_nodes_add',
      description: '往 UI 话布某页的容器节点里追加控件（parent 缺省 root）。两种用法二选一：'
        + '① nodes=[新节点…]（id 可省略，会自动生成稳定且唯一的 id）；'
        + '② from="节点 id 或路径"（把源节点**整棵子树深拷贝**后插入，新节点 id 全部重新生成、'
        + 'name 追加「 副本」且不超过 40 字）。未知字段/超深/超量/源不存在会被拒且**不落盘**。'
        + '适合"在卡片里加标题和按钮""照着这张卡再做一张"这类增量编辑；整页重画用 ui_page_write。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名' },
        parent: { type: 'string', description: '容器节点路径，缺省 root（例 root.children[0]）' },
        nodes: { type: 'array', items: { type: 'json' }, description: '节点对象数组（可省略 id；数组或 JSON 字符串都行）。与 from 二选一' },
        from: { type: 'string', description: '要复制的源节点（id 或路径，如 c1 / root.children[0]）。与 nodes 二选一' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const parentPath = uiToolStr(args, 'parent') || 'root'
        const fromArg = uiToolStr(args, 'from')
        // nodes 传了没有：null / undefined / 空字符串都算"没传"（from 仍可用）
        const rawNodesArg = args.nodes
        const nodesProvided = !(rawNodesArg === undefined || rawNodesArg === null ||
          (typeof rawNodesArg === 'string' && rawNodesArg.trim() === ''))
        if (fromArg && nodesProvided) {
          return uiToolFail('E_BAD_ARGS', 'nodes 与 from 二选一：要么给 nodes（新节点），要么给 from（复制已有节点）')
        }
        if (!fromArg && !nodesProvided) {
          return uiToolFail('E_BAD_ARGS', 'nodes 与 from 必须给一个：nodes=[新节点…] 或 from="节点 id/路径"')
        }
        let nodes = []
        if (!fromArg) {
          // nodes 同样可能是 JSON 字符串（DSH 的 array/json 参数允许）；解析后统一按数组校验
          const rawNodes = uiToolParseJson(rawNodesArg)
          if (rawNodes === undefined && typeof rawNodesArg === 'string') {
            return uiToolFail('E_BAD_ARGS', 'nodes 必须是节点对象数组（收到的是无法解析的字符串）')
          }
          nodes = rawNodes
          if (!Array.isArray(nodes) || !nodes.length) {
            return uiToolFail('E_BAD_ARGS', 'nodes 必须是非空数组（每个元素是一个节点对象）')
          }
          // 入参是冻结的（见 uiToolClone 的注释）→ 深拷贝，校验补 id 时写在副本上
          nodes = uiToolClone(nodes)
          if (nodes.length > UI_TOOL_ADD_MAX) {
            return uiToolFail('E_BAD_ARGS', '一次最多加 ' + UI_TOOL_ADD_MAX + ' 个节点（分几次写，面板更好撤销）')
          }
          for (let i = 0; i < nodes.length; i++) {
            if (!uiStorePlainObject(nodes[i])) return uiToolFail('E_BAD_ARGS', 'nodes[' + i + '] 必须是节点对象')
          }
        }
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const page = got.page
        // ★ v7（契约 §3）：from = 复制已有节点（深拷贝整棵子树 → id 全换 → name 加「 副本」）
        let src = null
        if (fromArg) {
          const isPath = fromArg === 'root' || fromArg.indexOf('root.') === 0 || fromArg.indexOf('root[') === 0
          if (isPath) {
            const rr = uiToolResolveNode(page, fromArg)
            if (rr.ok) src = { node: rr.node, nodePath: rr.nodePath }
          } else {
            src = uiToolFindNodeById(page.root, fromArg, 'root')
          }
          if (!src) {
            return uiToolFail('E_NOT_FOUND',
              '源节点不存在：' + fromArg + '（from 传节点 id 或路径，如 c1 / root.children[0]）', { path: fromArg })
          }
          const clone = uiToolClone(src.node)
          uiToolStripIds(clone)
          uiToolCloneName(clone)
          nodes = [clone]
        }
        const target = uiToolResolveNode(page, parentPath)
        if (!target.ok) return uiToolFail('E_BAD_ARGS', target.error, { path: parentPath })
        const parent = target.node
        if (!Array.isArray(parent.children)) parent.children = []
        const before = parent.children.length
        for (const n of nodes) parent.children.push(n)
        page.updatedAt = uiStoreNow()
        // 严格校验会按路径给缺 id 的新节点生成稳定 id（复用 40-store，不自己算）
        const w = uiToolWritePage(projectName, page, got.text)
        if (!w.ok) return w.fail
        const added = parent.children.slice(before)
        const out = {
          ok: true,
          id: page.id,
          parent: target.nodePath,
          added: added.length,
          ids: added.map(function (n) { return n.id }),
          children: parent.children.length,
          rev: w.rev,
          updatedAt: page.updatedAt,
          hint: fromArg
            ? '已复制 ' + added.length + ' 个节点（整棵子树深拷贝，id 全新）。接下来可用 ui_node_update 改副本。'
            : '已追加 ' + added.length + ' 个节点。接下来可用 ui_node_update 按 path 继续微调。',
        }
        if (fromArg) out.from = src.nodePath
        return out
      }),
    }))

    // 8) ui_node_update：按路径改字段
    ctx.tools.register(defineTool({
      name: 'ui_node_update',
      description: '按路径修改 UI 话布某页一个节点的字段（如 root.children[0].text → "登录"）。'
        + '只改指定字段、其余不动；传 null 删除字段。路径语法与面板一致，字段必须在该控件白名单里。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名' },
        path: { type: 'string', required: true, description: '节点路径（例 root.children[0]；字段用 root.gap）' },
        patch: { type: 'json', required: true, description: '要改的字段对象，如 {text:"登录", role:"h1"}；null 表示删除字段（对象或 JSON 字符串都行）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const nodePath = uiToolStr(args, 'path')
        if (!nodePath) return uiToolFail('E_BAD_ARGS', 'path 必须为非空字符串（例 root.children[0]）')
        // 入参是冻结的（见 uiToolClone 的注释）→ 先深拷贝，避免把冻结的值塞进页面树；
        //   patch 也可能收到 JSON 字符串 → 先用 uiToolParseJson 统一
        const rawPatch = uiToolParseJson(args.patch)
        if (rawPatch === undefined && typeof args.patch === 'string') {
          return uiToolFail('E_BAD_ARGS', 'patch 是字符串但不是合法 JSON（JSON.parse 失败）——请传 {字段: 新值} 对象或合法的 JSON 字符串')
        }
        const patch = uiToolClone(rawPatch)
        if (!uiStorePlainObject(patch)) {
          return uiToolFail('E_BAD_ARGS', 'patch 必须是对象（{字段: 新值}；传 null 表示删掉该字段）')
        }
        const keys = Object.keys(patch)
        if (!keys.length) return uiToolFail('E_BAD_ARGS', 'patch 不能为空对象')
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const page = got.page
        const target = uiToolResolveNode(page, nodePath)
        if (!target.ok) return uiToolFail('E_BAD_ARGS', target.error, { path: nodePath })
        // 逐字段套用 uiStoreApplyOp → 内部复用 uiStoreValidateField（白名单 + 值类型）
        for (const key of keys) {
          const applied = uiStoreApplyOp(page, { path: nodePath + '.' + key, value: patch[key] })
          if (!applied.ok) {
            return uiToolFail('E_BAD_FIELD', 'patch.' + key + ' 不合法：' + applied.error,
              { path: applied.path || (nodePath + '.' + key) })
          }
        }
        page.updatedAt = uiStoreNow()
        const w = uiToolWritePage(projectName, page, got.text)
        if (!w.ok) return w.fail
        return {
          ok: true,
          id: page.id,
          path: target.nodePath,
          changed: keys,
          rev: w.rev,
          updatedAt: page.updatedAt,
          hint: '已修改 ' + keys.length + ' 个字段（其余不动，旧版本进了 .backup）。',
        }
      }),
    }))

    // 9) ui_node_remove：按路径删节点
    ctx.tools.register(defineTool({
      name: 'ui_node_remove',
      description: '从 UI 话布某页删除一个节点（path 指到 children[n] 或 template；不能删 root）。'
        + '删除前会备份旧版本；只想改内容/隐藏控件时用 ui_node_update。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名' },
        path: { type: 'string', required: true, description: '要删的节点路径（例 root.children[0].children[1]）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const nodePath = uiToolStr(args, 'path')
        if (!nodePath) return uiToolFail('E_BAD_ARGS', 'path 必须为非空字符串（例 root.children[0]）')
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const page = got.page
        const parsed = uiStoreParsePath(nodePath)
        if (!parsed.ok) return uiToolFail('E_BAD_ARGS', parsed.error, { path: nodePath })
        const segs = parsed.segs
        if (segs.length < 2) {
          return uiToolFail('E_BAD_ARGS', '不能删除 root 整棵树；path 必须指到某个子节点（如 root.children[2]）或 root.children[0].template', { path: nodePath })
        }
        const walked = uiToolWalkToParent(page, segs, nodePath)
        if (!walked.ok) return uiToolFail('E_BAD_ARGS', walked.error, { path: nodePath })
        const parent = walked.parent
        const last = walked.last
        let removed = null
        if (last.key === 'children') {
          if (last.idxs.length !== 1) return uiToolFail('E_BAD_ARGS', 'children 只支持一个下标', { path: nodePath })
          if (!Array.isArray(parent.children)) {
            return uiToolFail('E_BAD_ARGS', '路径不存在：' + walked.parentPath + ' 没有 children 数组', { path: nodePath })
          }
          const idx = last.idxs[0]
          if (!Number.isInteger(idx) || idx < 0 || idx >= parent.children.length) {
            return uiToolFail('E_BAD_ARGS', 'children 下标越界：' + idx + '（共 ' + parent.children.length + ' 个）', { path: nodePath })
          }
          removed = parent.children[idx]
          parent.children.splice(idx, 1)
        } else if (last.key === 'template') {
          if (last.idxs.length) return uiToolFail('E_BAD_ARGS', 'template 不支持下标', { path: nodePath })
          if (!uiStorePlainObject(parent.template)) {
            return uiToolFail('E_BAD_ARGS', '路径不存在：' + walked.parentPath + ' 没有 template 节点', { path: nodePath })
          }
          removed = parent.template
          delete parent.template
        } else {
          return uiToolFail('E_BAD_ARGS', '只能删节点（path 以 children[n] 或 template 结尾）；改字段用 ui_node_update', { path: nodePath })
        }
        page.updatedAt = uiStoreNow()
        const w = uiToolWritePage(projectName, page, got.text)
        if (!w.ok) return w.fail
        return {
          ok: true,
          id: page.id,
          path: walked.parentPath + '.' + last.key + (last.idxs.length ? '[' + last.idxs[0] + ']' : ''),
          removed: uiStorePlainObject(removed)
            ? { type: removed.type, id: removed.id }
            : { type: null, id: null },
          rev: w.rev,
          updatedAt: page.updatedAt,
          hint: '节点已删除（旧版本进了 .backup，误删可找回来）。',
        }
      }),
    }))

    // 10) ui_export：导出 json / html 文件
    ctx.tools.register(defineTool({
      name: 'ui_export',
      description: '把 UI 话布项目导出成文件并返回**绝对路径**。format=json（默认）导出完整项目 + 页面 JSON；'
        + 'format=html 导出可直接打开的静态 HTML（含每页 spec）。用户要"导出/打包/给我文件"时调用。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        format: { type: 'string', description: 'json（默认）或 html' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const format = uiToolStr(args, 'format') || 'json'
        if (format !== 'json' && format !== 'html') {
          return uiToolFail('E_BAD_ARGS', 'format 只能是 json / html（缺省 json）')
        }
        const pr = uiStoreLoadProject(projectName)
        if (!pr.ok) return uiToolStoreFail(pr)
        const pages = []
        for (const id of uiStoreOrderedIds(projectName, pr.project)) {
          const r = uiStoreReadPageAt(projectName, id)
          if (!r.ok) return uiToolStoreFail(r)
          pages.push(r.page)
        }
        const dir = path.join(uiStoreProjectDir(projectName), UI_TOOL_EXPORT_DIR)
        const file = path.join(dir, 'ui-' + projectName + '.' + format)
        if (!uiStoreInside(file)) return uiToolFail('E_BAD_ARGS', '导出路径不合法')
        const text = format === 'json'
          ? JSON.stringify({ version: UI_STORE_VERSION, project: pr.project, pages: pages }, null, 2)
          : uiToolExportHtml(projectName, pr.project, pages)
        try {
          nodefs.mkdirSync(dir, { recursive: true })
          const oldText = nodefs.existsSync(file) ? nodefs.readFileSync(file, 'utf8') : null
          if (typeof oldText === 'string') uiStoreBackupText(uiStoreProjectDir(projectName), 'ui-' + projectName + '.' + format, oldText)
          uiSaveWriteAtomic(file, text)
        } catch (e) {
          return uiToolFail('E_IO', '导出写盘失败：' + ((e && e.message) || String(e)))
        }
        return {
          ok: true,
          project: projectName,
          format: format,
          file: file,
          bytes: Buffer.byteLength(text, 'utf8'),
          pages: pages.length,
          rev: uiSaveRev(text),
          hint: format === 'html'
            ? '已导出静态 HTML（含每页 spec JSON），浏览器直接打开即可看结构。'
            : '已导出完整项目 JSON（project + 全部页面），可直接存档或交给别的工具处理。',
        }
      }),
    }))

    // 11) ui_project_rename：项目改名（目录名 + project.json.name 同步）
    ctx.tools.register(defineTool({
      name: 'ui_project_rename',
      description: '给 UI 话布项目改名。重名会被拒（409，E_EXISTS）；改名后磁盘目录名与 project.json.name 同步，'
        + '页面内容原样保留。用户说"把项目改个名"时用；不确定当前项目名先 ui_projects。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目当前名（来自 ui_projects）' },
        name: { type: 'string', required: true, description: '新项目名（1–60 字符，不能含路径分隔符/控制字符）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目当前名）')
        if (typeof args.name !== 'string') return uiToolFail('E_BAD_ARGS', 'name 必须为新项目名字符串')
        const r = uiStoreRenameProject(projectName, args.name)
        if (!r.ok) return uiToolStoreFail(r, 'E_EXISTS')
        return {
          ok: true,
          project: r.project,
          projectMeta: r.projectMeta,
          rev: r.rev,
          hint: '项目已改名为「' + r.project + '」：目录名与 project.json 已同步，页面都在（可用 ui_pages 查看）。',
        }
      }),
    }))

    // 12) ui_project_delete：项目删除（进回收站，不硬删）
    ctx.tools.register(defineTool({
      name: 'ui_project_delete',
      description: '删除一个 UI 话布项目：不硬删，整目录移进 ui-projects/.trash/，可人工恢复；'
        + '返回 trashedTo（回收站相对路径）。用户明确说"删项目/不要这个项目了"时用；'
        + '不确定项目名先 ui_projects 核对（删错比报错糟）。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '要删除的项目名（来自 ui_projects）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名；空值/默认项目不可删）')
        const r = uiStoreDeleteProject(projectName)
        if (!r.ok) return uiToolStoreFail(r)
        return {
          ok: true,
          project: r.project,
          trashedTo: r.trashedTo,
          hint: '项目已移入回收站：' + r.trashedTo + '（不是硬删，需要时可人工搬回）。',
        }
      }),
    }))

    // 13) ui_page_rename：页面改名
    ctx.tools.register(defineTool({
      name: 'ui_page_rename',
      description: '给 UI 话布的页面改名（同项目内不能重名，重名会被拒 409，E_EXISTS）。'
        + '只改页面名，节点内容与页面顺序都不动。page 可传页面 id 或页面名。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或当前页面名（来自 ui_pages）' },
        name: { type: 'string', required: true, description: '新页面名（1–80 字符，不能含控制字符）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        if (typeof args.name !== 'string') return uiToolFail('E_BAD_ARGS', 'name 必须为新页面名字符串')
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const r = uiStoreRenamePage(projectName, got.id, args.name)
        if (!r.ok) return uiToolStoreFail(r, 'E_EXISTS')
        return {
          ok: true,
          project: projectName,
          id: r.id,
          name: r.name,
          rev: r.rev,
          updatedAt: r.updatedAt,
          hint: '页面已改名为「' + r.name + '」；用新名字或 id 都能继续读（ui_page_read）。',
        }
      }),
    }))

    // 14) ui_page_delete：页面删除（先留 .backup，再从 order 移除）
    ctx.tools.register(defineTool({
      name: 'ui_page_delete',
      description: '删除 UI 话布项目里的一个页面：删除前自动留一份 .backup 备份，'
        + '同时从 project.json 的 order 里移除。用户明确说删这页时用；想留着内容先用 ui_page_duplicate。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名（来自 ui_pages）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const r = uiStoreDeletePage(projectName, got.id)
        if (!r.ok) return uiToolStoreFail(r)
        return {
          ok: true,
          project: projectName,
          id: r.id,
          name: r.name,
          rev: r.rev,
          hint: '页面「' + r.name + '」已删除（旧内容进了 .backup，误删可人工找回）。',
        }
      }),
    }))

    // 15) ui_page_duplicate：复制页面（深拷贝、紧插原页后）
    ctx.tools.register(defineTool({
      name: 'ui_page_duplicate',
      description: '复制 UI 话布里的一页：新 id、内容深拷贝（之后改副本不影响原页）、紧插在原页后面。'
        + 'name 缺省「原名 副本」，已存在则「原名 副本 2」。适合"照着这页再做一版"。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '要复制的页面 id 或页面名（来自 ui_pages）' },
        name: { type: 'string', description: '副本页名，缺省「原名 副本」/「原名 副本 2」（同项目内不能重名）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        let name
        if (args.name !== undefined && args.name !== null) {
          if (typeof args.name !== 'string') return uiToolFail('E_BAD_ARGS', 'name 必须是字符串（副本页名）')
          name = args.name
        }
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const r = uiStoreDuplicatePage(projectName, got.id, name)
        if (!r.ok) return uiToolStoreFail(r, 'E_EXISTS')
        return {
          ok: true,
          project: projectName,
          id: r.page.id,
          name: r.page.name,
          orderIndex: r.orderIndex,
          rev: r.rev,
          hint: '副本「' + r.page.name + '」已创建（id ' + r.page.id + '，紧插在原页后面）；'
            + '改副本用 ui_nodes_add / ui_page_write，不会影响原页。',
        }
      }),
    }))
  }

  // HTML 导出：宿主不能 require 浏览器渲染器（lib/ui/ui-canvas.js 是浏览器侧文件），
  //   所以这里导出的是「可打开的结构文档」：页面名 + 每页 spec JSON，不伪造视觉渲染。
  function uiToolEscHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  }
  function uiToolExportHtml(projectName, project, pages) {
    const rows = pages.map(function (page) {
      return '  <section class="page" id="' + uiToolEscHtml(page.id) + '">\n'
        + '    <h2>' + uiToolEscHtml(page.name) + '</h2>\n'
        + '    <pre>' + uiToolEscHtml(JSON.stringify(page, null, 2)) + '</pre>\n'
        + '  </section>'
    }).join('\n')
    return '<!doctype html>\n'
      + '<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n'
      + '<title>UI 话布 · ' + uiToolEscHtml(projectName) + '</title>\n'
      + '<style>\n'
      + 'body{font-family:system-ui,"Microsoft YaHei",sans-serif;margin:24px;line-height:1.5;color:#222}\n'
      + 'h1{font-size:20px}h2{font-size:16px;margin-top:28px}\n'
      + '.meta{color:#666;font-size:13px}\n'
      + 'pre{background:#f6f8fa;border:1px solid #e1e4e8;border-radius:6px;padding:12px;overflow:auto;font-size:12px}\n'
      + '</style>\n</head>\n<body>\n'
      + '<h1>UI 话布导出 · ' + uiToolEscHtml(projectName) + '</h1>\n'
      + '<p class="meta">尺寸 ' + uiToolEscHtml((project.size || []).join('×')) + ' · 平台 '
      + uiToolEscHtml(project.platform) + ' · ' + pages.length + ' 页</p>\n'
      + rows + '\n'
      + '</body>\n</html>\n'
  }

    // ==================== 90-modules.js ====================
// UI 话布的模块源码路由（自注册）——只发属于本功能的文件
//   路由 = /api/canvas/ui/<文件名>
//   2026-11-26：v1 的 ui-view.js 已删除，只剩 渲染器 ui-canvas.js + v2 视图 ui-view2.js
function initUiModules(ctx, webServer) {
  // 模块源码：运维/调试用（刷新页面即可拿到最新，无需重启）
  ;['ui/ui-canvas.js', 'ui/ui-view2.js'].forEach(function (modFile) {
    ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/' + modFile, handler: async (req, res) => {
      try {
        const srcPath = new URL('../lib/' + modFile, import.meta.url)
        const src = nodefs.readFileSync(srcPath, 'utf8')
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' })
        res.end(src)
      } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
    }}))
  })
}

    // ==================== 99-boot.js ====================
// UI 话布启动：自己去找 webServer 注册路由（壳不参与，删掉本目录不影响别的功能）
//   2026-11-26：v1（md 版）路由已全部删除，只剩 v2 的 JSON 项目/页面接口
//   2026-12-02：再注册一组模型可见工具 ui_*（不依赖 webServer，别的会话的 AI 也能用）
try {
  initUiTools(ctx)   // 50-tools.js：ui_projects / ui_page_read / ui_nodes_add / ui_export …
} catch (e) {
  console.error('[collab-canvas] ui-canvas: ui_* 工具注册失败（不影响其它功能）:', e && e.message)
}
try {
  const webServer = ctx.get('webServer')
  if (webServer) {
    initUiStoreHttp(ctx, webServer)   // v2：/api/canvas/ui/v2/*（JSON 项目/页面）
    initUiModules(ctx, webServer)     // 渲染器 + v2 视图源码
    console.log('[collab-canvas] ui-canvas(v2) ready, routes = /api/canvas/ui/v2/*')
  } else {
    console.warn('[collab-canvas] ui-canvas: webServer 未就绪，跳过路由注册')
  }
} catch (e) {
  console.error('[collab-canvas] ui-canvas 启动失败（不影响其它功能）:', e && e.message)
}
}
// ─── 壳：只做装配 ───
function __ccv_shell__(ctx, k) {

    // ==================== 90-apply.js ====================
// 壳：只做装配。功能在 apply() 里已被逐个调用（见 build 生成的外层），
// 这里只留一条启动日志 + 一句说明 —— 壳里不许出现任何业务符号 ✓
try {
  console.log('[collab-canvas]', 'shell ready · features = docs/ui（按目录存在与否自动装配）', 'docsDir =', k.paths.docsDir())
} catch (e) {
  console.error('[collab-canvas]', 'shell 启动日志失败（不影响功能）:', e && e.message)
}
}
export function apply(ctx, config) {
  const k = __ccv_core__(ctx)
  const FEATURES = [__ccv_feature_doc_canvas__, __ccv_feature_ui_canvas__]
  for (const f of FEATURES) {
    try { f(ctx, k) } catch (e) {
      try { console.error('[collab-canvas] 功能注册失败（已跳过）:', (e && e.message) || e) } catch (_) {}
    }
  }
  return __ccv_shell__(ctx, k)
}
