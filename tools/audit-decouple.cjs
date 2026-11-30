// 解耦审计（一次性工具，不入回归）：
//   扫「UI 话布」与「话布文档」两套代码，找跨侧引用、越界路径/端点、共享状态
const fs = require('fs')
const path = require('path')
const WS = path.join(__dirname, '..')

const read = function (rel) { return fs.readFileSync(path.join(WS, rel), 'utf8') }
const lines = function (rel) {
  return read(rel).split(/\r?\n/).map(function (l, i) { return { n: i + 1, t: l } })
}
// 去注释（行注释 / 块注释 / HTML 注释）
function stripComments(s) {
  return s
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map(function (l) {
      var t = l.trim()
      if (t.indexOf('//') === 0 || t.indexOf('*') === 0 || t.indexOf('<!--') === 0) return ''
      var i = l.indexOf('//')
      if (i >= 0 && l.slice(0, i).indexOf("'") < 0 && l.slice(0, i).indexOf('"') < 0 && l.slice(0, i).indexOf('`') < 0) {
        return l.slice(0, i)
      }
      return l
    })
    .join('\n')
}

function listFiles(dir, ext) {
  var out = []
  if (!fs.existsSync(dir)) return out
  fs.readdirSync(dir).forEach(function (f) {
    var p = path.join(dir, f)
    var st = fs.statSync(p)
    if (st.isDirectory()) out = out.concat(listFiles(p, ext))
    else if (!ext || p.endsWith(ext)) out.push(p)
  })
  return out
}

const UI_FILES = listFiles(path.join(WS, 'src/features/ui-canvas'), '.js')
  .concat(listFiles(path.join(WS, 'lib/ui'), '.js'))
  .concat([path.join(WS, 'src/client/features/ui-canvas-v2.js')])

const DOC_FILES = listFiles(path.join(WS, 'src/features/doc-canvas'), '.js')
  .concat([path.join(WS, 'lib/viewer-md.js'), path.join(WS, 'lib/doc-model.js'), path.join(WS, 'lib/selref.js'), path.join(WS, 'lib/ccv-logic.js')])
  .concat([path.join(WS, 'src/client/features/doc-canvas.js')])

function rel(p) { return path.relative(WS, p).replace(/\\/g, '/') }

function scan(files, patterns, label) {
  var hits = []
  files.forEach(function (f) {
    var code = stripComments(fs.readFileSync(f, 'utf8'))
    patterns.forEach(function (pat) {
      var re = new RegExp(pat.re, 'g')
      var m
      while ((m = re.exec(code))) {
        var line = code.slice(0, m.index).split('\n').length
        hits.push({ file: rel(f), line: line, what: pat.name, sample: m[0].slice(0, 80) })
      }
    })
  })
  return hits
}

console.log('══ 解耦审计（UI 话布 ↔ 话布文档）══')

/* A. UI 侧引用文档侧符号 */
var uiToDoc = scan(UI_FILES, [
  { name: 'doc 渲染/模型', re: 'renderMarkdown|docModel|mdToHtml|lib/doc-model|viewer-md|viewerMd' },
  { name: 'doc 状态', re: '\\bcanvases\\b|\\bactiveId\\b|sessStore|sessAdd|sessDirPath|\\.sessions' },
  { name: 'doc 写盘', re: 'applyWrite|saveCanvas|persistMeta|docPatch|docNotify|docStore' },
  { name: 'doc 端点', re: '/api/canvas/(write|save|read|list|open|delete|import|trash|locate|change|undo|redo)\\b' },
  { name: 'doc 命名空间', re: '__ccvDoc|__ccvKit|ccvKit|__ccvViewer' },
  { name: 'doc 目录', re: 'canvas-docs' }
], 'UI→DOC')

/* B. 文档侧引用 UI 侧符号 */
var docToUi = scan(DOC_FILES, [
  { name: 'ui 渲染/视图', re: '__ccvUi|ui-canvas\\.js|ui-view2|ccv2-|UI_FIELDS|FIELDS_BY_TYPE' },
  { name: 'ui 状态', re: 'uiCanvases|uiStore|uiSave|uiProjectsDir|uiProjectNameError' },
  { name: 'ui 端点', re: '/api/canvas/ui(/|\\b)' },
  { name: 'ui 数据目录', re: 'ui-projects' }
], 'DOC→UI')

/* C. 越界写盘：UI 侧不得写 canvas-docs；文档侧不得写 ui-projects */
function scanWrites(files, forbidRe, label) {
  var hits = []
  files.forEach(function (f) {
    var code = stripComments(fs.readFileSync(f, 'utf8'))
    var re = new RegExp(forbidRe, 'g')
    var m
    while ((m = re.exec(code))) {
      var line = code.slice(0, m.index).split('\n').length
      hits.push({ file: rel(f), line: line, sample: m[0] })
    }
  })
  return hits
}
var uiWritesDoc = scanWrites(UI_FILES, 'canvas-docs')
var docWritesUi = scanWrites(DOC_FILES, 'ui-projects')

/* D. 端点白名单核对 */
function urlsOf(files) {
  var out = []
  files.forEach(function (f) {
    var code = stripComments(fs.readFileSync(f, 'utf8'))
    var re = /\/api\/canvas\/[A-Za-z0-9_.\/\-]*/g
    var m
    while ((m = re.exec(code))) out.push({ file: rel(f), url: m[0] })
  })
  return out
}
var uiUrls = urlsOf(UI_FILES)
var docUrls = urlsOf(DOC_FILES)
var uiUrlBad = uiUrls.filter(function (x) { return x.url.indexOf('/api/canvas/ui') !== 0 && x.url.indexOf('/api/canvas/log') !== 0 })
var docUrlBad = docUrls.filter(function (x) { return x.url.indexOf('/api/canvas/ui') === 0 })

/* E. 共享内核里是否混入任一侧业务 */
var kernelFiles = listFiles(path.join(WS, 'src/core'), '.js')
var kernelHits = scan(kernelFiles, [
  { name: 'ui 业务', re: 'uiStore|uiSave|uiProjectsDir|uiProjectNameError|__ccvUi' },
  { name: 'doc 业务', re: 'canvases\\b|applyWrite|persistMeta|sessStore|viewer-md|doc-model' }
], 'KERNEL')

/* F. 客户端壳（共享件）是否混入业务 */
var shellFiles = ['src/client/00-core.js', 'src/client/10-kit.js', 'src/client/20-shell.js'].map(function (r) { return path.join(WS, r) })
var shellHits = scan(shellFiles, [
  { name: 'ui 业务', re: '__ccvUi2|ccv2-|ui-projects' },
  { name: 'doc 业务', re: 'docModel|viewer-md|canvases\\b' }
], 'SHELL')

/* G. 静态模块服务：各自只发自己的文件？ */
var modulesUi = read('src/features/ui-canvas/90-modules.js')
var servesDocFromUi = /viewer-md|doc-model|ccv-logic|selref/.test(modulesUi)

function report(label, hits) {
  console.log('\n── ' + label + '：' + (hits.length ? hits.length + ' 处' : '无'))
  hits.slice(0, 40).forEach(function (h) {
    console.log('   [' + (h.what || '命中') + '] ' + h.file + ':' + h.line + '  ' + String(h.sample || '').trim().slice(0, 90))
  })
  if (hits.length > 40) console.log('   … 还有 ' + (hits.length - 40) + ' 处')
}

report('UI 侧引用文档侧（应为 0）', uiToDoc)
report('文档侧引用 UI 侧（应为 0）', docToUi)
report('UI 侧碰 canvas-docs（应为 0）', uiWritesDoc)
report('文档侧碰 ui-projects（应为 0）', docWritesUi)
report('UI 侧打非 UI 端点（应为 0）', uiUrlBad)
report('文档侧打 UI 端点（应为 0）', docUrlBad)
report('共享内核混入业务（应为 0）', kernelHits)
report('客户端壳混入业务（应为 0）', shellHits)
console.log('\n── UI 模块服务是否发文档侧文件（应为 false）：' + servesDocFromUi)

/* H. 最近提交是否一次同时改两侧 */
console.log('\n── 解耦之后（tag ui-canvas-v2 起）同时改两侧的提交：')
try {
  var { execSync } = require('child_process')
  var log = execSync('git log --since=2026-11-25 --pretty=format:%h%x09%s --name-only', { cwd: WS, encoding: 'utf8' })
  var blocks = log.split(/\n(?=[0-9a-f]{7,}\t)/)
  var both = blocks.filter(function (b) {
    var hasUi = /src\/features\/ui-canvas|lib\/ui\/|ui-canvas-v2\.js/.test(b)
    var hasDoc = /src\/features\/doc-canvas|src\/client\/features\/doc-canvas|viewer-md|lib\/doc-model/.test(b)
    return hasUi && hasDoc
  })
  both.forEach(function (b) { console.log('   ' + b.split('\n')[0]) })
  if (!both.length) console.log('   无')
} catch (e) { console.log('   （git 读取失败：' + e.message + '）') }

console.log('\n══ 审计结束 ══')
