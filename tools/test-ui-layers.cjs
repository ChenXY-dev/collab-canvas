// 第 1 轮测试：layerTree（图层树）纯函数
const fs = require('fs')
const path = require('path')
const WS = path.join(__dirname, '..')

let pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) { ok(a === b, m + '（实际 ' + JSON.stringify(a) + '）') }

const src = fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-canvas.js'), 'utf8')
const mod = { exports: {} }
new Function('module', 'exports', 'window', src)(mod, mod.exports, {})
const UI = mod.exports

console.log('\n══ UI 话布 · 图层树（第 1 轮）══')

const spec = {
  screen: 'demo', root: {
    type: 'col', children: [
      { type: 'text', id: 'title', text: '标题' },
      { type: 'row', id: 'r1', children: [
        { type: 'text', id: 't1', text: '左' },
        { type: 'switch', id: 'sw', label: '开关' }
      ]},
      { type: 'list', id: 'ls', items: 3, template: { type: 'text', id: 'it', text: '{{x}}' } },
      { type: 'divider', id: 'd1' }
    ]
  }
}

const t = UI.layerTree(spec)
ok(Array.isArray(t) && t.length > 0, '返回数组')
eq(t[0].path, 'demo', '第一行是整屏')
eq(t[0].depth, 0, '整屏 depth=0')

const byPath = {}
t.forEach(function (r) { byPath[r.path] = r })
ok(!!byPath['demo.title'], '有 demo.title')
ok(!!byPath['demo.r1'], '有 demo.r1')
ok(!!byPath['demo.r1.t1'], '有嵌套 demo.r1.t1')
ok(!!byPath['demo.r1.sw'], '嵌套里的 id 路径正确（demo.r1.sw）')
ok(!!byPath['demo.ls'], '有列表 demo.ls')
ok(!!byPath['demo.ls.items[*]'], '列表模板列为 items[*]')
ok(byPath['demo.r1.t1'].depth > byPath['demo.r1'].depth, '子层深度更大')
ok(typeof byPath['demo.title'].label === 'string' && byPath['demo.title'].label.length > 0, 'label 非空')
ok(byPath['demo.title'].label.indexOf('标题') >= 0, 'label 带文字前缀')

// 路径必须和预览里的 data-ui-path 完全一致（这是图层能定位的前提）
const r = UI.renderScreen(spec, { scale: 1 })
ok(r.ok, '同一份 spec 可渲染')
const lr = UI.layerTree(spec).filter(function (x) { return x.path.indexOf('[*]') < 0 })
let checked = 0, missing = []
lr.forEach(function (row) {
  if (row.depth === 0) return
  checked++
  if (r.html.indexOf('data-ui-path="' + row.path + '"') < 0) missing.push(row.path)
})
ok(checked >= 5, '至少核对了 5 条路径（实 ' + checked + '）')
ok(missing.length === 0, '图层路径与预览路径一致' + (missing.length ? '，缺：' + missing.join(',') : ''))

// 空 / 坏输入
eq(UI.layerTree(null).length, 0, 'null → 空数组')
eq(UI.layerTree({}).length, 0, '无 root → 空数组')
eq(UI.layerTree({ screen: 'x', root: { type: 'text', text: 'a' } }).length, 1, '只有根 → 1 行')

console.log('\n  图层树：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
