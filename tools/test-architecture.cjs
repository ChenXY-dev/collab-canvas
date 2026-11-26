const fs = require('fs')
const path = require('path')
const ROOT = path.join(__dirname, '..')
const rd = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

// 只看真实代码（注释与字符串里提到旧名字不算耦合）
const strip = (s) => s.split(/\r?\n/).filter(function (l) {
  const t = l.trim()
  return t.indexOf('//') !== 0 && t.indexOf('*') !== 0
}).join('\n')

let pass = 0, fail = 0, todo = 0
function ok(c, m) { if (c) { pass++; console.log('  ✓ ' + m) } else { fail++; console.log('  ✗ ' + m) } }
function pending(c, m) { if (c) { pass++; console.log('  ✓ ' + m) } else { todo++; console.log('  … 待迁：' + m) } }

console.log('\n══ 架构：壳 + 功能子目录 ══')

// ── ① 宿主侧 ──────────────────────────────────────────
const has = (rel) => fs.existsSync(path.join(ROOT, rel))
ok(has('src/shell'), '宿主壳 src/shell/ 存在')
ok(has('src/core'), '共享内核 src/core/ 存在')
ok(has('src/features/doc-canvas') && has('src/features/ui-canvas'), '两个宿主功能目录存在')

const shellHost = fs.readdirSync(path.join(ROOT, 'src/shell')).filter(f => f.endsWith('.js'))
  .map(f => strip(rd('src/shell/' + f))).join('\n')
;['canvas_', 'CcvUiCanvasView', 'docRev', 'appendAnnotation', 'renderScreen'].forEach(function (k) {
  ok(shellHost.indexOf(k) < 0, '宿主壳里不得出现业务符号：' + k)
})

const coreCode = fs.readdirSync(path.join(ROOT, 'src/core')).filter(f => f.endsWith('.js'))
  .map(f => strip(rd('src/core/' + f))).join('\n')
;['doc-canvas', 'ui-canvas', 'canvases', 'applyWrite', 'uiSaveRev'].forEach(function (k) {
  ok(coreCode.indexOf(k) < 0, '内核不得依赖功能（不得出现 ' + k + '）')
})

const HOST_FEATURES = ['doc-canvas', 'ui-canvas']
HOST_FEATURES.forEach(function (f) {
  const dir = 'src/features/' + f
  if (!has(dir)) return
  const code = fs.readdirSync(path.join(ROOT, dir)).filter(x => x.endsWith('.js'))
    .map(x => strip(rd(dir + '/' + x))).join('\n')
  HOST_FEATURES.filter(o => o !== f).forEach(function (o) {
    const otherDir = 'src/features/' + o
    const otherHasFiles = has(otherDir) && fs.readdirSync(path.join(ROOT, otherDir)).some(x => x.endsWith('.js'))
    if (!otherHasFiles) return
    ok(code.indexOf(o) < 0, '宿主功能 ' + f + ' 不得引用 ' + o)
  })
})

// ── ② 客户端侧（扁平壳 + features/*.js，由 tools/build-client.cjs 拼装）──
const CLIENT_SHELL = ['src/client/00-core.js', 'src/client/10-kit.js', 'src/client/20-shell.js']
const CLIENT_FEATURES = ['src/client/features/doc-canvas.js', 'src/client/features/ui-canvas-v2.js']

ok(CLIENT_SHELL.every(has), '客户端壳三件（00-core / 10-kit / 20-shell）存在')
ok(CLIENT_FEATURES.every(has), '客户端两个功能文件存在（话布文档 + UI 话布 v2）')

if (CLIENT_SHELL.every(has)) {
  const shellClient = strip(CLIENT_SHELL.map(rd).join('\n'))
  ;['CcvUiCanvasView', 'docRev', 'CcvDocsView', 'htmlToMd', 'mdToHtml', 'draftSet', 'ccvFetchGroups'].forEach(function (k) {
    ok(shellClient.indexOf(k) < 0, '客户端壳里不得出现功能符号：' + k)
  })
  // 模块包装只允许出现在拼装器里
  ok(shellClient.indexOf('__ModuleLoader__.load(') < 0, '客户端零件里不得出现 __ModuleLoader__.load（包装只属于构建器）')
}

if (CLIENT_FEATURES.every(has)) {
  const docC = strip(rd('src/client/features/doc-canvas.js'))
  const uiC = strip(rd('src/client/features/ui-canvas-v2.js'))
  ;['CcvUiCanvasView', 'docRev', '/api/canvas/ui'].forEach(function (k) {
    ok(docC.indexOf(k) < 0, '客户端 doc 功能不得引用 UI 侧：' + k)
  })
  ;['htmlToMd', 'mdToHtml', 'draftSet', 'draftGet', 'ccvOpenDoc', 'CcvRow', 'ccvFetchGroups', 'CcvDocsView'].forEach(function (k) {
    ok(uiC.indexOf(k) < 0, '客户端 UI 功能不得引用文档侧：' + k)
  })
}

// ── ③ 构建产物：功能清单必须由目录/零件存在与否决定 ──────────────
const clientParts = fs.existsSync(path.join(ROOT, 'tools/lib/client-assemble.cjs'))
ok(has('tools/lib/client-assemble.cjs'), '客户端拼装器存在（包装唯一）')
ok(has('tools/build-client.cjs'), '客户端构建入口存在')
ok(has('tools/build.cjs'), '宿主构建入口存在')

console.log('\n  ────────────────────────')
console.log('    架构守卫：' + pass + ' 通过 / ' + fail + ' 失败 / ' + todo + ' 待迁')
if (fail) process.exit(1)
