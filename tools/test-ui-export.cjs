// 第 4 轮测试：导出 HTML
const fs = require('fs')
const path = require('path')
const WS = path.join(__dirname, '..')

let pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) { ok(a === b, m + '（实际 ' + JSON.stringify(a).slice(0, 80) + '）') }

const src = fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-canvas.js'), 'utf8')
const mod = { exports: {} }
new Function('module', 'exports', 'window', src)(mod, mod.exports, {})
const UI = mod.exports

console.log('\n══ UI 话布 · 导出 HTML（第 4 轮）══')

const specA = {
  screen: 'a', size: [400, 900], theme: { bg: 'bg-layer' },
  root: { type: 'col', pad: 16, gap: 10, children: [
    { type: 'text', id: 't', text: '标题<&>', role: 'h1' },
    { type: 'button', id: 'go', text: '去 B', variant: 'primary', on: { click: 'go:b' } }
  ]}
}
const specB = { screen: 'b', size: [400, 900], root: { type: 'col', children: [{ type: 'text', text: 'B 屏' }] } }

const html = UI.exportHtml([specA, specB], { title: '导出测试' })
ok(html.length > 500, 'HTML 有内容')
ok(/^<!doctype html>/.test(html), '以 doctype 开头')
ok(html.indexOf('导出测试') >= 0, '标题写进 <title>')
eq(html.indexOf('var(--'), -1, '不含 var(--) 变量（已换成字面色值）')
ok(html.indexOf('id="s-a"') >= 0 && html.indexOf('id="s-b"') >= 0, '两屏都有锚点 id')
ok(html.indexOf('data-go="go:b"') >= 0, '点击动作落成 data-go')
ok(html.indexOf('scrollIntoView') >= 0, '带跳转脚本')
ok(html.indexOf('&lt;&amp;&gt;') >= 0, '文字被转义（不破版、不注入）')
ok(html.indexOf('400×900') >= 0, '标注尺寸')
ok(UI.exportHtml([], {}).indexOf('<body>') >= 0, '空列表也能产出合法骨架')

// 从文档导出
const md = [
  '## 页面清单', '', '| id | 标题 |', '|---|---|', '| a | A |', '',
  '```ui', JSON.stringify(specA), '```', '',
  '```ui', JSON.stringify(specB), '```', '',
  '```ui', '{bad', '```'
].join('\n')
const docHtml = UI.exportDocHtml(md, { title: '文档导出' })
ok(docHtml.indexOf('id="s-a"') >= 0 && docHtml.indexOf('id="s-b"') >= 0, '文档里两块屏都导出')
ok(docHtml.indexOf('文档导出') >= 0, '文档导出标题')
eq(UI.exportDocHtml('没有块'), '', '没有块 → 空字符串（不产出坏文件）')

// 预览也要带 data-go（这样预览里点也能跳）
const r = UI.renderScreen(specA, { scale: 1 })
ok(r.html.indexOf('data-go="go:b"') >= 0, '预览渲染也带 data-go')

console.log('\n  导出：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
