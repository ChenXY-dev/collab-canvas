// 整屏/页面属性回归（渲染器层）
//   2026-11-26：v1 视图（lib/ui/ui-view.js）已删除，视图侧接线断言随之下线；
//   这里只保留**渲染器**的 screen 级 API 断言（v2 视图/客户端仍依赖它们）。
const fs = require('fs')
const path = require('path')
const WS = path.join(__dirname, '..')

let pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }

console.log('\n══ UI 话布 · 整屏（页面级）属性 API ══')

const canvasSrc = fs.readFileSync(path.join(WS, 'lib/ui/ui-canvas.js'), 'utf8')
const m = { exports: {} }
new Function('module', 'exports', 'window', canvasSrc)(m, m.exports, {})
const U = m.exports

// ── 渲染器 API 存在性 ──
ok(typeof U.screenProps === 'function', '渲染器导出 screenProps()')
ok(typeof U.setScreenProp === 'function', '渲染器导出 setScreenProp()')
ok(U.SCREEN_FIELDS && U.SCREEN_EDITABLE && typeof U.SCREEN_EDITABLE === 'object', '渲染器导出 SCREEN_FIELDS / SCREEN_EDITABLE')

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

// ── v2 视图/客户端仍按这个契约工作（源码级校验，防止以后悄悄改掉） ──
const view2 = fs.readFileSync(path.join(WS, 'lib/ui/ui-view2.js'), 'utf8')
ok(view2.indexOf('__ccvUi2') >= 0, 'v2 视图导出了 __ccvUi2 入口')
ok(view2.indexOf('v2-2026-11-29') >= 0, 'v2 视图带版本常量（客户端按它校验）')
const client2 = fs.readFileSync(path.join(WS, 'src/client/features/ui-canvas-v2.js'), 'utf8')
ok(client2.indexOf('/api/canvas/ui/v2/') >= 0, 'v2 客户端走 /api/canvas/ui/v2/*')
ok((client2.indexOf('文档') < 0) || client2.indexOf('没有「文档」这一层') >= 0, 'v2 客户端没有把「文档」当功能入口（注释说明除外）')

console.log('\n  ────────────────────────')
console.log('    页面级属性：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
