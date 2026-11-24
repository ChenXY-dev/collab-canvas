// 新增页面（一个 ```ui 块 = 一页）回归
const fs = require('fs')
const path = require('path')
const WS = path.join(__dirname, '..')

let pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }

console.log('\n══ UI 话布 · 新增页面（＋ 页面）══')

const viewSrc = fs.readFileSync(path.join(WS, 'lib/ui/ui-view.js'), 'utf8')
const canvasSrc = fs.readFileSync(path.join(WS, 'lib/ui/ui-canvas.js'), 'utf8')
const m = { exports: {} }
new Function('module', 'exports', 'window', canvasSrc)(m, m.exports, {})
const U = m.exports

// ① 源码：表头按钮 + addPage 存在
ok(viewSrc.indexOf('hbtnAddPage') >= 0, '表头有「＋ 页面」按钮')
ok(/function addPage\(\)/.test(viewSrc), '有 addPage() 实现')
ok(viewSrc.indexOf("'＋ 页面'") >= 0, '按钮文案是「＋ 页面」')

// ② 逻辑：追加的块必须能被解析、屏名不重复、原有内容不丢
const FENCE = String.fromCharCode(96, 96, 96)

function addPageLike(md) {
  const names = {}
  U.scanUiBlocks(md).forEach(function (b) {
    try { const j = JSON.parse(b.json); if (j && j.screen) names[String(j.screen)] = 1 } catch (_) {}
  })
  let n = 1, screen = 'page' + n
  while (names[screen]) { n++; screen = 'page' + n }
  const spec = {
    screen: screen, platform: 'web', size: [400, 900],
    root: { type: 'col', id: 'root', children: [
      { type: 'text', id: 'title', text: screen, size: 22, weight: 700 },
      { type: 'text', id: 'desc', text: '在这一页里写点什么…', role: 'hint' },
      { type: 'button', id: 'primary', text: '主要操作', variant: 'primary', full: true }
    ] }
  }
  const block = FENCE + 'ui' + String.fromCharCode(10) + JSON.stringify(spec, null, 2) + String.fromCharCode(10) + FENCE
  const base = String(md == null ? '' : md)
  const sep = base === '' ? '' : (base.slice(-1) === String.fromCharCode(10) ? String.fromCharCode(10) : String.fromCharCode(10) + String.fromCharCode(10))
  return { md: base + sep + block + String.fromCharCode(10), screen: screen }
}

const one = ['# 概述', '', FENCE + 'ui', JSON.stringify({ screen: 'overview', platform: 'web', size: [400, 900], root: { type: 'col', id: 'root', children: [{ type: 'text', id: 't', text: 'x' }] } }, null, 2), FENCE, ''].join('\n')
const r1 = addPageLike(one)
const b1 = U.scanUiBlocks(r1.md)
ok(b1.length === 2, '追加后有 2 个块（实际 ' + b1.length + '）')
ok(r1.screen === 'page1', '新屏名是 page1（不与 overview 冲突）')
ok(b1.unclosed == null || b1.unclosed.length === 0, '追加后没有未闭合块')
ok(r1.md.indexOf('# 概述') === 0, '原有内容（标题）保留')
ok(r1.md.indexOf('"screen": "overview"') >= 0, '原有块保留')

// ③ 已有 page1 时自动用 page2
const two = r1.md
const r2 = addPageLike(two)
ok(r2.screen === 'page2', '再次新增 → page2（实际 ' + r2.screen + '）')
ok(U.scanUiBlocks(r2.md).length === 3, '三次后共 3 个块')

// ④ 空文档也能新增
const r3 = addPageLike('')
ok(U.scanUiBlocks(r3.md).length === 1, '空文档新增后能解析出 1 块')
ok(r3.md.indexOf(FENCE + 'ui') === 0, '空文档时块从第 0 个字符开始（没有前导空行）')

// ⑤ 新块里的控件都能被渲染器识别
const rendered = U.renderScreen(JSON.parse(U.scanUiBlocks(r1.md)[1].json), { scale: 1 })
ok(rendered && rendered.ok !== false, '新页面能被渲染器渲染')
ok(String(rendered.html || '').indexOf('page1') >= 0, '渲染结果里含屏名文字')

console.log('\n  ────────────────────────')
console.log('    新增页面：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
