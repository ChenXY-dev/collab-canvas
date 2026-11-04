// 第 2 轮测试：findNode / setProp / nodeProps / replaceBlockJson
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

console.log('\n══ UI 话布 · 属性面板地基（第 2 轮）══')

const spec = {
  screen: 'demo', root: {
    type: 'col', gap: 10, children: [
      { type: 'text', id: 'title', text: '标题', size: 20 },
      { type: 'row', id: 'r1', children: [
        { type: 'button', id: 'ok', text: '确定', variant: 'primary', full: true }
      ]},
      { type: 'list', id: 'ls', items: 2, template: { type: 'text', id: 'it', text: '{{x}}' } }
    ]
  }
}
const json = JSON.stringify(spec, null, 2)

// ① findNode
ok(!!UI.findNode(spec, 'demo'), '整屏能定位')
ok(!!UI.findNode(spec, 'demo.title'), 'id 路径能定位')
eq(UI.findNode(spec, 'demo.title').text, '标题', '取到正确的节点')
ok(!!UI.findNode(spec, 'demo.r1.ok'), '嵌套 id 能定位')
ok(!!UI.findNode(spec, 'demo.ls.items[*]'), '列表模板能定位')
eq(UI.findNode(spec, 'nope.x'), null, '错路径 → null')
eq(UI.findNode(spec, 'x.title'), null, '屏名不符 → null')
eq(UI.findNode(null, 'demo.title'), null, 'null spec → null')

// ② nodeProps
const np = UI.nodeProps(json, 'demo.r1.ok')
ok(np.ok, 'nodeProps 成功')
eq(np.type, 'button', 'type 正确')
eq(np.node.text, '确定', 'text 正确')
eq(np.node.variant, 'primary', 'variant 正确')
eq(np.node.full, true, 'full 正确')
ok(np.node.type === undefined, '只返回可编辑字段（不含 type）')

// ③ setProp：改文字
const a = UI.setProp(json, 'demo.title', 'text', '新标题')
ok(a.ok, 'setProp 成功')
ok(JSON.parse(a.json).root.children[0].text === '新标题', '文字已改')
eq(UI.setProp(json, 'demo.title', 'text', '新标题').json, a.json, '同样输入幂等')

// ④ setProp：数字 / 布尔 / 空值删除
ok(JSON.parse(UI.setProp(json, 'demo.title', 'size', 24).json).root.children[0].size === 24, '数字生效')
ok(JSON.parse(UI.setProp(json, 'demo.r1.ok', 'full', false).json).root.children[1].children[0].full === false, '布尔生效')
const del = JSON.parse(UI.setProp(json, 'demo.r1.ok', 'variant', '').json)
ok(del.root.children[1].children[0].variant === undefined, '空字符串 → 删掉该属性')

// ⑤ setProp：防护
ok(UI.setProp(json, 'demo.title', 'onClick', 'x').ok === false, '白名单外的字段被拒')
ok(UI.setProp('{bad', 'demo.title', 'text', 'x').ok === false, '坏 JSON 被拒')
ok(UI.setProp(json, 'nope.x', 'text', 'x').ok === false, '错路径被拒')
ok(/找不到元素/.test(UI.setProp(json, 'nope.x', 'text', 'x').error), '错误原因说清楚')

// ⑥ 改一处，别处不受影响
const before = JSON.parse(json)
const after = JSON.parse(UI.setProp(json, 'demo.title', 'size', 30).json)
eq(after.root.children.length, before.root.children.length, '子节点数不变')
eq(after.root.gap, before.root.gap, '兄弟属性不变')
eq(after.root.children[1].children[0].text, '确定', '别的子树不变')

// ⑦ replaceBlockJson：只换块内
const doc = [
  '# 设计', '', '## 一、A', '', '```ui', '{"screen":"a","root":{"type":"text","text":"x"}}', '```', '',
  '## 二、B', '', '```ui', '{"screen":"b","root":{"type":"text","text":"y"}}', '```', '', '## 待改（注释）', ''
].join('\n')
const r1 = UI.replaceBlockJson(doc, 0, '{\n  "screen": "a",\n  "root": { "type": "text", "text": "改过" }\n}')
ok(r1.indexOf('"text": "改过"') >= 0, '第一块被替换')
ok(r1.indexOf('{"screen":"b"') >= 0, '第二块原样保留（未被格式化）')
ok(r1.indexOf('## 待改（注释）') >= 0, '块外内容保留')
ok(r1.indexOf('# 设计') === 0, '开头保留')
eq(UI.replaceBlockJson(doc, 9, '{}'), doc, '块序号越界 → 原样返回')
const docBroken = '```ui\n{"a":1}\n'
eq(UI.replaceBlockJson(docBroken, 0, '{}'), docBroken, '块没闭合 → 原样返回（不瞎改）')
ok(UI.replaceBlockJson(doc, 0, '{}').indexOf('\n') >= 0, '换行保留')

console.log('\n  属性面板地基：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
