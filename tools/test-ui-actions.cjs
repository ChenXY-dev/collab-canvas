// UI 话布 · 点击动作 → data-go 回归（B-09）
//   node tools/test-ui-actions.cjs
//
// 本轮选方案 A：预览/导出只实现 `go:<screen>` 的锚点跳转。
//   back / show: / hide: / toggle: 是契约 §六 写给**真实实现方**的动作
//   （history.back / setState），导出 HTML 的脚本里根本没有这些分支
//   → 渲染器不再产出 data-go，避免「看着能点、点了没反应」。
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

function screenWith(click) {
  return {
    screen: 'x', size: [400, 900],
    root: {
      type: 'col', children: [
        { type: 'button', id: 'b', text: '按钮', variant: 'primary', on: { click: click } }
      ]
    }
  }
}
function htmlWith(click) { return UI.renderScreen(screenWith(click)).html }

function dataGoTargets(html) {
  const out = []
  const re = /data-go="go:([^"]*)"/g
  let m
  while ((m = re.exec(html)) !== null) out.push(m[1])
  return out
}

console.log('\n══ UI 话布 · 点击动作 → data-go（B-09 · 方案 A）══')

// ── ① go: 是唯一实现的动作 ────────────────────────────────────────
const go = htmlWith('go:list')
ok(go.indexOf('data-go="go:list"') >= 0, "on.click='go:list' → data-go=\"go:list\"")
ok(go.indexOf('<div data-go="go:list" data-ui-path="x.b"') >= 0,
  'data-go 与按钮自己的 data-ui-path 在同一个标签上')
eq(UI.renderScreen(screenWith('go:list')).ok, true, '带 go 动作的屏正常渲染')

// ── ② 方案 A：未实现的动作不产出 data-go ──────────────────────────
;['back', 'show:panel', 'hide:panel', 'toggle:dark'].forEach(function (act) {
  const html = htmlWith(act)
  eq(html.indexOf('data-go'), -1, "on.click='" + act + "' 不产出 data-go（导出脚本没有这个分支）")
  ok(html.indexOf('data-ui-path="x.b"') >= 0, "on.click='" + act + "' 的按钮仍正常渲染")
  ok(html.indexOf('按钮') >= 0, "on.click='" + act + "' 的文案仍正常渲染")
})
eq(htmlWith('go:').indexOf('data-go'), -1, "'go:' 没有目标屏 → 不产出 data-go")
eq(htmlWith('go:   ').indexOf('data-go'), -1, "'go:   '（空白目标）→ 不产出 data-go")
eq(htmlWith(42).indexOf('data-go'), -1, '非字符串动作（数字）→ 不产出 data-go')
eq(htmlWith({ go: 'b' }).indexOf('data-go'), -1, '非字符串动作（对象）→ 不产出 data-go')

// ── ③ 导出：只保留 go:，悬空目标要跳过 ────────────────────────────
const specB = {
  screen: 'b', size: [400, 900],
  root: { type: 'col', children: [{ type: 'text', text: 'B 屏' }] }
}
const specA = {
  screen: 'a', size: [400, 900],
  root: {
    type: 'col', children: [
      { type: 'button', id: 'toB', text: '去 B', on: { click: 'go:b' } },
      { type: 'button', id: 'back', text: '返回', on: { click: 'back' } },
      { type: 'button', id: 'show', text: '显示', on: { click: 'show:panel' } },
      { type: 'button', id: 'toggle', text: '切换', on: { click: 'toggle:dark' } }
    ]
  }
}
const exp = UI.exportHtml([specA, specB], { title: '动作测试' })
ok(exp.indexOf('id="s-a"') >= 0 && exp.indexOf('id="s-b"') >= 0, '两屏都有锚点 id')
ok(exp.indexOf('data-go="go:b"') >= 0, '导出保留 go:b')
eq(exp.indexOf('data-go="back"'), -1, '导出不含 data-go="back"')
eq(exp.indexOf('data-go="show:panel"'), -1, '导出不含 data-go="show:panel"')
eq(exp.indexOf('data-go="toggle:dark"'), -1, '导出不含 data-go="toggle:dark"')
ok(exp.indexOf('scrollIntoView') >= 0, '导出脚本仍带 go 跳转')

const specC = {
  screen: 'c', size: [400, 900],
  root: {
    type: 'col', children: [
      { type: 'button', id: 'bad', text: '去不存在', on: { click: 'go:missing' } },
      { type: 'button', id: 'ok', text: '去 B', on: { click: 'go:b' } }
    ]
  }
}
const expC = UI.exportHtml([specC, specB], { title: '悬空目标' })
eq(expC.indexOf('data-go="go:missing"'), -1, '指向不存在屏的 data-go 被摘掉（跳过，不做假跳转）')
ok(expC.indexOf('data-go="go:b"') >= 0, '指向已导出屏的 data-go 保留')
const targets = dataGoTargets(expC)
ok(targets.length > 0, '导出里仍有可点的跳转')
const dangling = targets.filter(function (t) { return expC.indexOf('id="s-' + t + '"') < 0 })
eq(dangling.length, 0, '每个 data-go="go:X" 都能找到 id="s-X"（悬空的：' + JSON.stringify(dangling) + '）')

// ── ④ 文档导出路径同样没有悬空 data-go ────────────────────────────
const md = [
  '## 页面清单', '',
  '```ui', JSON.stringify(specA), '```', '',
  '```ui', JSON.stringify(specB), '```', ''
].join('\n')
const docHtml = UI.exportDocHtml(md, { title: '文档动作' })
ok(docHtml.indexOf('data-go="go:b"') >= 0, '文档导出保留 go:b')
const docTargets = dataGoTargets(docHtml)
const docDangling = docTargets.filter(function (t) { return docHtml.indexOf('id="s-' + t + '"') < 0 })
eq(docDangling.length, 0, '文档导出也没有悬空 data-go')

console.log('\n  点击动作：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
