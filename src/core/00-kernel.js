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
