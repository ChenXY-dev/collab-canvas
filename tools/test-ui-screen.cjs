// 整屏属性（P1-9 视图侧接线）回归：选中屏名/root 时面板要有 screen 级字段，且写回走 <屏名> 路径
const fs = require('fs')
const path = require('path')
const WS = path.join(__dirname, '..')

let pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }

console.log('\n══ UI 话布 · 整屏属性（P1-9 视图侧）══')

const viewSrc = fs.readFileSync(path.join(WS, 'lib/ui/ui-view.js'), 'utf8')

// ── ① 视图源码：整屏分支与 screen 路径写回 ──
ok(viewSrc.indexOf('uiv-screen-props') >= 0, '属性面板有整屏分支（uiv-screen-props）')
ok(viewSrc.indexOf("info.type === 'screen'") >= 0, '整屏分支按 info.type === screen 判定')
ok(/U\.setProp\(blocks\[bi\]\.json,\s*blocks\[bi\]\.screen/.test(viewSrc), '整屏字段写回用 <屏名> 路径（不是元素路径）')
ok(viewSrc.indexOf("'屏宽'") >= 0 && viewSrc.indexOf("'屏高'") >= 0, '有屏宽/屏高字段')
ok(viewSrc.indexOf("'平台'") >= 0 && viewSrc.indexOf("'备注'") >= 0, '有平台/备注字段')
ok(viewSrc.indexOf('theme（只读）') >= 0, 'theme 以只读形式展示')
ok(viewSrc.indexOf("__pp === blocks[i].screen") >= 0, '整屏路径（pickPath === screen）也能匹配到块')

// ── ② 渲染器：setProp 的 screen 路径真的能改 size ──
const canvasSrc = fs.readFileSync(path.join(WS, 'lib/ui/ui-canvas.js'), 'utf8')
const m = { exports: {} }
new Function('module', 'exports', 'window', canvasSrc)(m, m.exports, {})
const U = m.exports

const json = JSON.stringify({
  screen: 'settings', platform: 'web', size: [400, 900],
  root: { type: 'col', id: 'root', children: [{ type: 'text', id: 't', text: 'x' }] }
})

const sp = U.screenProps(json)
ok(sp && sp.ok && sp.type === 'screen', 'screenProps() 返回 type=screen')
ok(Array.isArray(sp.fields) && sp.fields.length >= 4, 'screenProps 给出 ≥4 个可编辑字段')

const r1 = U.setProp(json, 'settings', 'width', 430)
ok(r1 && r1.ok, 'setProp(<屏名>, width) 成功')
if (r1 && r1.ok) {
  const spec = JSON.parse(r1.json)
  ok(Array.isArray(spec.size) && spec.size[0] === 430, '屏宽写回后 size[0] = 430（实际 ' + JSON.stringify(spec.size) + '）')
}

const r2 = U.setProp(json, 'settings', 'platform', 'ios')
ok(r2 && r2.ok && JSON.parse(r2.json).platform === 'ios', '平台写回成功')

const r3 = U.setProp(json, 'settings', 'theme', 'dark')
ok(r3 && r3.ok === false && String(r3.error).indexOf('theme') >= 0, 'theme 写入被明确拒绝且点名 theme')

const r4 = U.setProp(json, 'settings', 'notes', '第一版')
ok(r4 && r4.ok, '备注写回成功')

console.log('\n  ────────────────────────')
console.log('    整屏属性：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
