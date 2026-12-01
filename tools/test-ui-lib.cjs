// 第 3 轮测试：组件库 addNode / 屏清单 parseScreenList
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

console.log('\n══ UI 话布 · 组件库 / 屏清单（第 3 轮）══')

// ① 组件库清单
ok(Object.keys(UI.LIB).length >= 10, '组件库至少 10 种（实 ' + Object.keys(UI.LIB).length + '）')
ok(!!UI.LIB.button && !!UI.LIB.card && !!UI.LIB.switch, '有 button / card / switch')
const b = UI.LIB.button()
ok(b.type === 'button' && b.text && b.variant, '按钮默认值可用（有文字+变体）')
ok(UI.LIB.card().children.length > 0, '卡片自带一个标题（不是空壳）')

// ② addNode：加进容器
const spec = {
  screen: 'demo', root: {
    type: 'col', children: [
      { type: 'card', id: 'c1', children: [{ type: 'text', id: 't1', text: 'a' }] },
      { type: 'text', id: 't2', text: 'b' }
    ]
  }
}
const json = JSON.stringify(spec, null, 2)
const r1 = UI.addNode(json, 'demo.c1', 'button')
ok(r1.ok, '加进容器成功')
eq(JSON.parse(r1.json).root.children[0].children.length, 2, '容器多了一个子节点')
eq(JSON.parse(r1.json).root.children[0].children[1].type, 'button', '加的是选中的类型')

// ③ addNode：选中叶子 → 插在它后面
const r2 = UI.addNode(json, 'demo.t2', 'divider')
ok(r2.ok, '叶子后插入成功')
const kids2 = JSON.parse(r2.json).root.children
eq(kids2.length, 3, '根容器多了一个')
eq(kids2[2].type, 'divider', '插在叶子后面')
eq(kids2[1].id, 't2', '原叶子位置不变')

// ④ addNode：错路径 → 加到根容器（不报错也不丢）
const r3 = UI.addNode(json, 'nope.x', 'text')
ok(r3.ok, '错路径也能加（落到根容器）')
eq(JSON.parse(r3.json).root.children.length, 3, '根容器多了一个')

// ⑤ addNode：防护
ok(UI.addNode(json, 'demo', 'wat').ok === false, '未知控件被拒')
ok(/没有这个控件/.test(UI.addNode(json, 'demo', 'wat').error), '拒绝原因说清楚')
ok(UI.addNode('{bad', 'demo', 'text').ok === false, '坏 JSON 被拒')

// ⑥ 屏清单
const md = [
  '# 设计', '', '## 页面清单', '',
  '| id | 标题 | origin | 尺寸 | 状态 |',
  '|----|------|--------|------|------|',
  '| login | 登录 | new | [400,900] | 有稿 |',
  '| main | 主面板 | existing:侧边栏 | [400,900] | 待画 |',
  '', '## 一、登录', '', '```ui', '{"screen":"login","root":{"type":"col"}}', '```'
].join('\n')
const list = UI.parseScreenList(md)
eq(list.length, 2, '读出 2 行')
eq(list[0].id, 'login', '第一行 id')
eq(list[0].title, '登录', '第一行标题')
eq(list[0].origin, 'new', '第一行 origin')
eq(list[0].size, '[400,900]', '第一行尺寸')
eq(list[0].status, '有稿', '第一行状态')
eq(list[1].origin, 'existing:侧边栏', '第二行 origin 带冒号也正确')
eq(UI.parseScreenList('没有这个表').length, 0, '没有小节 → 空')
eq(UI.parseScreenList('').length, 0, '空文档 → 空')
eq(UI.parseScreenList('## 页面清单\n| a | b |\n|---|---|\n').length, 0, '只有表头 → 空')

// ⑦ 真实样本文件（canvas-docs/ 是主人数据、已在 .gitignore → **CI 上不存在**）
//   2026-12-01 修：原来找不到就 process.exit(1)，CI 直接红 ✗
//   现在：有就用真样本验一遍，没有就**跳过这一段**（打印原因），其余断言照跑 ✓
const realCandidates = [
  path.join(WS, 'canvas-docs', 'UI话布', 'UI-示例-第一个交接样本.md'),
  path.join(WS, 'canvas-docs', 'UI-示例-第一个交接样本.md')
]
const realPath = realCandidates.filter(function (f) { return fs.existsSync(f) })[0]
if (realPath) {
  const real = fs.readFileSync(realPath, 'utf8')
  const realList = UI.parseScreenList(real)
  ok(realList.length >= 2, '真实样本读出 ' + realList.length + ' 行屏清单')
  ok(realList[0].id === 'settings', '真实样本第一行是 settings')
} else {
  console.log('  · 跳过真实样本断言：canvas-docs 里没有 UI-示例-第一个交接样本.md')
  console.log('    （canvas-docs 是主人数据、在 .gitignore 里；CI/新克隆没有它属于正常）')
}

console.log('\n  组件库/屏清单：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
