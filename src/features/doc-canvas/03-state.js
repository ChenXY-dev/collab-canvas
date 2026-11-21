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
