// 布局守卫（2026-11-21 架构重构）
//   目标架构：插件根 = 空壳 + 功能子目录
//     src/shell/            壳：只做装配（发现功能、注册、启动），零业务逻辑
//     src/core/             共享内核：禁止依赖任何功能
//     src/features/<name>/  功能：各自独立，删除任一不影响其他
//     src/client/…          客户端同样三分
//   本脚本检查"骨架构想"是否成立；在迁移进行中允许文件缺失（会明确列出待迁项）。
'use strict'
const fs = require('fs')
const path = require('path')
const ROOT = path.join(__dirname, '..')

let pass = 0, fail = 0, todo = 0
function ok(c, m) { if (c) { pass++; console.log('  ✓ ' + m) } else { fail++; console.log('  ✗ ' + m) } }
function pending(c, m) { if (c) { pass++; console.log('  ✓ ' + m) } else { todo++; console.log('  … 待迁：' + m) } }

const exists = function (rel) { return fs.existsSync(path.join(ROOT, rel)) }
const listJs = function (rel) {
  const p = path.join(ROOT, rel)
  if (!fs.existsSync(p)) return []
  return fs.readdirSync(p).filter(function (f) { return f.endsWith('.js') })
}
const read = function (rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8') }

console.log('\n══ 架构：壳 + 功能子目录 ══')

// ① 三个必备目录
pending(exists('src/shell'), 'src/shell/ 存在（壳）')
pending(exists('src/core'), 'src/core/ 存在（共享内核）')
pending(exists('src/features'), 'src/features/ 存在（功能根）')

// ② 两个功能目录
const FEATURES = ['doc-canvas', 'ui-canvas']
FEATURES.forEach(function (f) {
  pending(exists('src/features/' + f), 'src/features/' + f + '/ 存在')
})

// ③ 壳里不许出现功能专有符号（壳必须"空"）
if (exists('src/shell')) {
  const shellCode = listJs('src/shell').map(function (f) { return read('src/shell/' + f) }).join('\n')
  const forbidden = ['canvas_', 'CcvUiCanvasView', 'docRev', 'appendAnnotation', 'renderScreen']
  forbidden.forEach(function (k) {
    ok(shellCode.indexOf(k) < 0, '壳里不得出现业务符号：' + k)
  })
}

// ④ core 不许依赖任何功能
if (exists('src/core')) {
  const coreCode = listJs('src/core').map(function (f) { return read('src/core/' + f) }).join('\n')
  FEATURES.forEach(function (f) {
    ok(coreCode.indexOf('features/' + f) < 0, 'core 不得引用 features/' + f)
    ok(coreCode.indexOf(f.replace('-', '_')) < 0 && coreCode.indexOf(f) < 0, 'core 不得出现 ' + f + ' 相关标识符')
  })
}

// ⑤ 功能之间不许互相引用
FEATURES.forEach(function (f) {
  const dir = 'src/features/' + f
  if (!exists(dir)) return
  const code = listJs(dir).map(function (x) { return read(dir + '/' + x) }).join('\n')
  // 迁移期：对方目录还没文件时跳过（否则新建的空目录会被误报）
  var others = FEATURES.filter(function (o) { return o !== f && listJs('src/features/' + o).length > 0 })
  others.forEach(function (o) {
    ok(code.indexOf(o) < 0, f + ' 不得引用 ' + o)
  })
})

// ⑥ 客户端也要三分（同一套规则）
pending(exists('src/client/shell'), 'src/client/shell 存在（客户端壳）')
FEATURES.forEach(function (f) {
  pending(exists('src/client/features/' + f), 'src/client/features/' + f + ' 存在')
})

console.log('\n  ────────────────────────')
console.log('    布局守卫：' + pass + ' 通过 / ' + fail + ' 失败 / ' + todo + ' 待迁')
if (fail) process.exit(1)
