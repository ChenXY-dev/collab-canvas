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
const uiView = strip(read('lib/ui/ui-view.js'))
const uiPage = strip(read('lib/ui/ui-page.html'))
// 2026-11-21 客户端三分后，面板入口在拼装产物里（壳 + features/ui-canvas.js）
const client = strip(require('./lib/client-assemble.cjs').assemble().source)

// 1) UI 话布模块不得引用文档模块的任何符号/文件
const docSymbols = ['__ccvDoc', 'docModel', 'viewer-md', 'viewerMd', 'ccv-logic', 'ccvLogic', 'selref', 'window.__ccvDoc']
docSymbols.forEach(function (sym) {
  ok(uiCanvas.indexOf(sym) < 0, 'ui-canvas.js 不得引用文档侧符号：' + sym)
  ok(uiView.indexOf(sym) < 0, 'ui-view.js 不得引用文档侧符号：' + sym)
})

// 2) UI 话布只允许打自己的端点
const allowed = ['/api/canvas/ui', '/api/canvas/ui/docs', '/api/canvas/ui/save', '/api/canvas/ui/ui-canvas.js', '/api/canvas/ui/ui-view.js', '/api/canvas/log']
const urls = (uiView.match(/\/api\/canvas\/[A-Za-z0-9_.\/\-?=&]*/g) || []).concat(uiPage.match(/\/api\/canvas\/[A-Za-z0-9_.\/\-?=&]*/g) || [])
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
ok(uiView.indexOf('docPatch') < 0, 'ui-view.js 不得调用文档补丁')

// 5) UI 话布的数据目录/命名空间独立
ok(uiCanvas.indexOf('__ccvUi') >= 0 || uiCanvas.indexOf('__ccvUiView') >= 0 || uiView.indexOf('__ccvUiView') >= 0,
  'UI 侧有自己的命名空间（__ccvUi / __ccvUiView）')

console.log('\n  ────────────────────────')
console.log('    解耦守卫：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
