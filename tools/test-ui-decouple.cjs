// 解耦守卫：UI 话布 与 话布文档 必须是两套独立代码/链路（2026-11-20 主人要求）
//   任何一侧偷偷 import 另一侧的模块、或共用存盘端点，都会在这份测试里变红 ✗
const fs = require('fs')
const path = require('path')
const WS = path.join(__dirname, '..')

let pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }

console.log('\n══ UI 话布 · 与话布文档解耦守卫 ══')

const read = function (rel) { return fs.readFileSync(path.join(WS, rel), 'utf8') }

// 只看真实代码：注释行排除（注释里提到旧端点不算耦合）
const strip = function (s) {
  return s.split(/\r?\n/).filter(function (l) {
    var t = l.trim()
    return t.indexOf('//') !== 0 && t.indexOf('*') !== 0 && t.indexOf('<!--') !== 0
  }).join('\n')
}

const uiCanvas = strip(read('lib/ui/ui-canvas.js'))
const uiView = strip(read('lib/ui/ui-view2.js'))
// v1 的独立入口页 ui-page.html 已删除（2026-11-26），不再有 uiPage
// 2026-11-21 客户端三分后，面板入口在拼装产物里（壳 + features/ui-canvas.js）
const client = strip(require('./lib/client-assemble.cjs').assemble().source)

// 1) UI 话布模块不得引用文档模块的任何符号/文件
const docSymbols = ['__ccvDoc', 'docModel', 'viewer-md', 'viewerMd', 'ccv-logic', 'ccvLogic', 'selref', 'window.__ccvDoc']
docSymbols.forEach(function (sym) {
  ok(uiCanvas.indexOf(sym) < 0, 'ui-canvas.js 不得引用文档侧符号：' + sym)
  ok(uiView.indexOf(sym) < 0, 'ui-view2.js 不得引用文档侧符号：' + sym)
})

// 2) UI 话布只允许打自己的端点
const allowed = ['/api/canvas/ui', '/api/canvas/ui/v2', '/api/canvas/ui/ui-canvas.js', '/api/canvas/ui/ui-view2.js', '/api/canvas/log']
const urls = (uiView.match(/\/api\/canvas\/[A-Za-z0-9_.\/\-?=&]*/g) || [])
const bad = urls.filter(function (u) {
  return allowed.some(function (a) { return u.indexOf(a) === 0 })
    ? false
    : true
})
ok(bad.length === 0, 'UI 模块只允许打自己的端点，越界：' + JSON.stringify(bad))

// 3) 面板入口不得再用文档侧的 /write 保存 UI 话布
ok(client.indexOf("fetch('/api/canvas/write'") < 0, '客户端不得再用 /api/canvas/write 保存 UI 话布')

// 4) 两侧的渲染/存盘函数不得互相复用
ok(uiCanvas.indexOf('renderMarkdown') < 0, 'ui-canvas.js 不得复用文档渲染器')
ok(uiCanvas.indexOf('applyWrite') < 0, 'ui-canvas.js 不得调用文档写入器')
ok(uiView.indexOf('docPatch') < 0, 'ui-view2.js 不得调用文档补丁')

// 5) UI 话布的数据目录/命名空间独立
ok(uiCanvas.indexOf('__ccvUi') >= 0 || uiView.indexOf('__ccvUi2') >= 0,
  'UI 侧有自己的命名空间（__ccvUi / __ccvUi2）')

// ══════════════════════════════════════════════════════════════════
//   2026-11-30 总监审查补充：上面只扫了 lib/ui（浏览器侧）和拼装产物，
//   漏了**宿主**与**反方向**。下面把「宿主两套」也钉死 —— 谁越界谁红 ✓
// ══════════════════════════════════════════════════════════════════
const listJs = function (dir) {
  const abs = path.join(WS, dir)
  if (!fs.existsSync(abs)) return []
  return fs.readdirSync(abs).filter(function (f) { return f.endsWith('.js') })
    .map(function (f) { return dir + '/' + f })
}
const uiHostFiles = listJs('src/features/ui-canvas')
const docHostFiles = listJs('src/features/doc-canvas')
const docLibFiles = ['lib/viewer-md.js', 'lib/doc-model.js', 'lib/ccv-logic.js', 'lib/selref.js']
const uiClientFile = 'src/client/features/ui-canvas-v2.js'
const docClientFile = 'src/client/features/doc-canvas.js'
const readAll = function (files) {
  return files.map(function (f) { return strip(read(f)) }).join('\n')
}

// 6) 宿主侧：UI 功能目录不得出现文档侧任何符号 / 目录 / 端点
const uiHost = readAll(uiHostFiles)
const DOC_HOST_SYMBOLS = [
  'canvases', 'activeId', 'persistMeta', 'applyWrite', 'saveCanvas', 'sessStore', 'sessAdd',
  '.sessions', 'canvas-docs', 'renderMarkdown', 'docModel', 'viewer-md', 'doc-canvas'
]
DOC_HOST_SYMBOLS.forEach(function (sym) {
  ok(uiHost.indexOf(sym) < 0, '宿主 UI 功能不得出现文档侧符号：' + sym)
})
//    未被使用的路径缝也不许留着（2026-11-30 删掉了 docsDir ✓ 防回潮）
ok(uiHost.indexOf('docsDir') < 0, '宿主 UI 功能不得绑 docsDir（路径缝只留 uiProjectsDir）')

// 7) 宿主侧：文档功能目录不得出现 UI 侧符号 / 目录 / 端点
const docHost = readAll(docHostFiles)
const UI_SYMBOLS = ['__ccvUi', 'ui-canvas', 'ui-view2', 'ui-projects', 'uiStore', 'uiSave', 'uiProjectsDir', 'uiProjectNameError', 'ccv2-']
UI_SYMBOLS.forEach(function (sym) {
  ok(docHost.indexOf(sym) < 0, '宿主文档功能不得出现 UI 侧符号：' + sym)
})

// 8) 写盘互不越界：UI 只许写 ui-projects，文档只许写 canvas-docs
ok(uiHost.indexOf('canvas-docs') < 0, 'UI 宿主不得写 canvas-docs')
ok(docHost.indexOf('ui-projects') < 0, '文档宿主不得写 ui-projects')

// 9) 端点命名空间：UI 侧只打 /api/canvas/ui*，文档侧不得打 /api/canvas/ui*
const urlRe = /['"](\/api\/canvas\/[A-Za-z0-9_.\/\-]*)['"]/g
const uiHostUrls = []
const docHostUrls = []
let um
while ((um = urlRe.exec(readAll(uiHostFiles)))) uiHostUrls.push(um[1])
while ((um = urlRe.exec(readAll(docHostFiles)))) docHostUrls.push(um[1])
const uiHostBad = uiHostUrls.filter(function (u) {
  // 模块路由是拼出来的：'/api/canvas/' + 'ui/xxx.js' → 基础串放行，
  // 但下面第 11 条会钉死"拼进去的只能是 ui/ 下的文件"
  if (u === '/api/canvas/') return false
  return u.indexOf('/api/canvas/ui') !== 0
})
ok(uiHostBad.length === 0, '宿主 UI 只注册自己的端点，越界：' + JSON.stringify(uiHostBad))
const docHostBad = docHostUrls.filter(function (u) { return u.indexOf('/api/canvas/ui') === 0 })
ok(docHostBad.length === 0, '宿主文档不得注册 UI 端点：' + JSON.stringify(docHostBad))
//    UI 客户端也不得打文档端点（ui-view2 已查过，这里补客户端）
const uiClient = strip(read(uiClientFile))
const uiClientUrls = (uiClient.match(/\/api\/canvas\/[A-Za-z0-9_.\/\-]*/g) || [])
ok(uiClientUrls.every(function (u) { return u.indexOf('/api/canvas/ui') === 0 }),
  'UI 客户端只打 /api/canvas/ui*，越界：' + JSON.stringify(uiClientUrls.filter(function (u) { return u.indexOf('/api/canvas/ui') !== 0 })))

// 10) 文档侧（客户端 + 渲染模块）不得出现 UI 侧符号
const docSide = readAll([docClientFile].concat(docLibFiles))
ok(docSide.indexOf('__ccvUi') < 0, '文档侧不得引用 UI 命名空间 __ccvUi/__ccvUi2')
ok(docSide.indexOf('ui-canvas.js') < 0, '文档侧不得加载 ui-canvas.js')
ok(docSide.indexOf('ui-view2') < 0, '文档侧不得加载 ui-view2.js')
ok(docSide.indexOf('ui-projects') < 0, '文档侧不得碰 ui-projects 目录')

// 11) 静态模块清单互不串门：UI 只发 lib/ui/*，文档侧只发 lib/{viewer-md,doc-model,...}
const modSrc = read('src/features/ui-canvas/90-modules.js')
ok(modSrc.indexOf('viewer-md') < 0 && modSrc.indexOf('doc-model') < 0 && modSrc.indexOf('ccv-logic') < 0,
  'UI 的模块路由不得发文档侧文件')
//     拼进路由的模块清单必须全是 ui/ 下的文件（上面放行了 '/api/canvas/' 基础串，这里兜底）
const modList = (modSrc.match(/'([A-Za-z0-9_./-]+\.js)'/g) || []).map(function (s) { return s.slice(1, -1) })
ok(modList.length > 0 && modList.every(function (m) { return m.indexOf('ui/') === 0 }),
  'UI 模块清单只能是 ui/ 下的文件，实际：' + JSON.stringify(modList))

// 12) 共享壳里的「文档侧挂钩」是已知债务：**只许这几个，多一个就红**
//     （将来把挂钩改成"功能自注册"后，这条数字可以归零）
const shellAll = readAll(['src/client/00-core.js', 'src/client/10-kit.js', 'src/client/20-shell.js'])
const KNOWN_SHELL_DOC_HOOKS = [
  '/api/canvas/ccv-logic.js', '/api/canvas/doc-model.js', '/api/canvas/selref.js', '/api/canvas/viewer-md.js',
  '__ccvViewerBoot'
]
const foundHooks = KNOWN_SHELL_DOC_HOOKS.filter(function (h) { return shellAll.indexOf(h) >= 0 })
ok(foundHooks.length === KNOWN_SHELL_DOC_HOOKS.length,
  '共享壳对文档侧的挂钩应与审查时一致（少了说明已重构，请同步白名单；多了说明新增耦合）')
ok(shellAll.indexOf('__ccvUi') < 0, '共享壳不得碰 UI 命名空间')
ok(shellAll.indexOf('ui-projects') < 0, '共享壳不得碰 ui-projects')

console.log('\n  ────────────────────────')
console.log('    解耦守卫：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
