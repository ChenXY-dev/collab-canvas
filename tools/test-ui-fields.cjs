// ═══════════════════════════════════════════════════════════════════════
// UI 话布 · 契约字段覆盖 + 整屏属性（P1-9）—— 2026-11-22
//
// 为什么有这份测试：B 报告实测「属性字段只覆盖契约的一小部分；选中整屏根本打不开属性」
//   —— 契约 canvas-docs/UI-设计规范.md §2/§3 里写的字段，渲染器要么不读、
//      要么读了却不在 EDITABLE 白名单里（= 面板能填、渲染不读 / 渲染读、面板不能填）。
//   这份文件把「契约 → 渲染是否读 → EDITABLE 是否有」逐项钉死：
//     · 每个控件 × 每个契约字段 = setProp → renderScreen 两条断言（成功 + 可观测）
//     · screen 级（整屏）size / platform / notes 可改；theme 只读并明确报错
//     · 不支持的字段必须 ok:false 且 error 里带字段名（不静默 ok）
//     · 导出函数清单与 git HEAD 版对比，一个都不能少
//
// ── 对照表：控件 × 字段 × 渲染是否读 × EDITABLE 是否有 ─────────────────
//   READ = renderScreen(...).html 里可观测；EDIT = UI.EDITABLE 里可写
//   ✓=是  ✗=否  —=该控件没有这个字段
//
//   控件        字段        READ   EDIT   渲染方式（可观测点）
//   ─────────────────────────────────────────────────────────────────
//   col / row   gap         ✓      ✓      flex gap
//               pad         ✓      ✓      padding
//               align       ✓      ✓      align-items
//               justify     ✓      ✓      justify-content
//               wrap        ✓      ✓(新)  flex-wrap:wrap
//               bg          ✓(新)  ✓      background（旧版 col/row 不读 ✗）
//               radius      ✓(新)  ✓      border-radius（旧版 col/row 不读 ✗）
//               flex        ✓      ✓(新)  flex
//               children    —      ✗      结构性：请用「组件」页签增删
//   card        同 col/row，另：不写 bg/radius 时仍是「card 底 + 10px 圆角」默认外观
//   list        items       ✓      ✓      items[0..n-1] 条数
//               template    ✓      ✓      模板渲染（{{key}} 填充）
//               times       ✓      ✓(新)  items 缺省时的条数（老字段，仍读）
//               gap         ✓      ✓
//               pad/align/justify/wrap/bg/radius — ✗（list 不读这些，白名单也不许写）
//   text        text        ✓      ✓      文字
//               role        ✓      ✓      字号档 h1..hint（未知 role 拒绝）
//               size        ✓      ✓      font-size: Npx
//               weight      ✓(修)  ✓      font-weight（旧版被 role 默认 600 盖掉 ✗）
//               color       ✓(修)  ✓      color（旧版被 hint/caption 默认色盖掉 ✗）
//               align       ✓      ✓      text-align
//   button      text        ✓      ✓
//               variant     ✓      ✓      primary/ghost/danger（非法值拒绝）
//               full        ✓      ✓      width:100%
//               disabled    ✓(新)  ✓      opacity + data-ui-disabled；且不再发 data-go
//               on          ✓      ✓      data-go（只认 go:<screen>）
//   input       id          ✓      ✓      路径段（改 id → data-ui-path 变化）
//               label       ✓      ✓      标签文字
//               hint        ✓      ✓(新)  占位文字（旧版不在白名单 → 面板改不了 ✗）
//               value       ✓      ✓(新)  值文字（旧版不在白名单 ✗）
//               secure      ✓      ✓      •••
//               multiline   ✓      ✓      72px 高 + data-ui-multiline
//   image       src         ✓      ✓      <img src>
//               ratio       ✓      ✓      aspect-ratio
//               alt         ✓      ✓      <img alt>
//   icon        name        ✓      ✓(新)  图标名（只认契约第五节 20 个，未知拒绝）
//               size        ✓      ✓      宽/高 px
//               color       ✓      ✓      颜色 token
//   divider     inset       ✓      ✓      上下 margin
//   switch      id / label  ✓      ✓
//               on          ✓      ✓      开关态（轨道 accent / 圆点 right:2px）
//   badge       text        ✓      ✓
//               size        ✓      ✓      高/字号/圆角按比例
//   avatar      src         ✓      ✓      <img src>
//               alt         ✓      ✓      <img alt>（没有 text 时用 alt）
//               text        ✓      ✓      没有 src 时的字母
//               size        ✓      ✓      宽高 + 圆角
//   通用        id          ✓(新)  ✓      改 id → data-ui-path 变化（结果里回 path）
//               hidden      ✓      ✓      不渲染
//               pin         ✓      ✓      position:absolute + data-ui-free="pin"
//               on          ✓      ✓      data-go（任何控件都读，go: 才发）
//
//   ── screen 级（整屏）：uiPath = 屏名（如 's'），字段如下 ──────────────
//   size            ✓   ✓   renderScreen 的 width/height + 外层屏 div
//   sizeW / sizeH   ✓   ✓   只改宽 / 只改高（= size[0] / size[1]，面板两个输入框用）
//   width / height  ✓   ✓   sizeW / sizeH 的别名
//   platform        ✓   ✓   data-ui-platform
//   notes           —   ✓   契约 §2「给实现方的备注」（不渲染，只是数据）
//   theme           ✓   ✗   只读展示（读：外层 background；写 → 明确报错）
//   screen（屏名）  —   ✗   改屏名会让所有元素路径失效 → 明确报错
//
// 不变量（本文件的硬约束，改渲染器时先看这三条）：
//   ① EDITABLE 里每个字段都必须在上表里有一条「READ ✓」的可观测断言
//      → 不会再出现「面板能填、渲染不读」
//   ② 契约 §3 出现的每个字段，要么 EDITABLE ✓，要么明确拒绝且 error 含字段名
//   ③ 每个控件的可写字段 = UI.FIELDS_BY_TYPE[type]（setProp 的类型校验与白名单同源）
//
// 跑法：node tools/test-ui-fields.cjs（不需要浏览器；失败退出码 1）
// ═══════════════════════════════════════════════════════════════════════
'use strict'

const fs = require('fs')
const path = require('path')
const cp = require('child_process')

const WS = path.join(__dirname, '..')

let pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) { ok(a === b, m + '（实际 ' + JSON.stringify(a) + '）') }

function loadModule(src) {
  const mod = { exports: {} }
  new Function('module', 'exports', 'window', src)(mod, mod.exports, {})
  return mod.exports
}

const UI = loadModule(fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-canvas.js'), 'utf8'))

console.log('\n══ UI 话布 · 契约字段 + 整屏属性（P1-9）══')

// ── 小工具 ───────────────────────────────────────────────────────────
function base(children) {
  return { screen: 's', platform: 'web', size: [400, 900], root: { type: 'col', gap: 0, children: children } }
}
function jsonOf(spec) { return JSON.stringify(spec, null, 2) }
function renderOf(spec) { const r = UI.renderScreen(spec); return r.ok ? r.html : '' }
// 取某个 data-ui-path 元素的**起始标签**（[^>]* 只到标签结尾，不含内层）
function tag(html, p) {
  const re = new RegExp('data-ui-path="' + String(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"[^>]*')
  const m = String(html).match(re)
  return m ? m[0] : ''
}

const ACCENT = 'var(--dsw-alias-brand-primary,#3b82f6)'
const DANGER = 'var(--dsw-alias-state-error-primary,#e5484d)'
const FG_HINT = 'var(--dsw-alias-label-tertiary,#8b9199)'

// 每种控件的最小节点（渲染后路径都是 s.x）
const NODES = {
  text: { type: 'text', id: 'x', text: '原文字' },
  button: { type: 'button', id: 'x', text: '原按钮', variant: 'primary' },
  input: { type: 'input', id: 'x', label: '原标签', hint: '原提示' },
  switch: { type: 'switch', id: 'x', label: '原开关' },
  image: { type: 'image', id: 'x', ratio: 1.6 },
  icon: { type: 'icon', id: 'x', name: 'star', size: 16 },
  divider: { type: 'divider', id: 'x' },
  badge: { type: 'badge', id: 'x', text: '原' },
  avatar: { type: 'avatar', id: 'x' },
  list: { type: 'list', id: 'x', items: 2, gap: 4, template: { type: 'text', text: '项' } },
  col: { type: 'col', id: 'x', gap: 4, children: [{ type: 'text', text: '内' }] },
  row: { type: 'row', id: 'x', gap: 4, children: [{ type: 'text', text: '内' }] },
  card: { type: 'card', id: 'x', gap: 4, children: [{ type: 'text', text: '内' }] }
}
function mk(type, over) {
  const node = JSON.parse(JSON.stringify(NODES[type]))
  if (over) Object.keys(over).forEach(function (k) { node[k] = over[k] })
  return base([node])
}
function C(type, key, value, check, opts) {
  return { type: type, key: key, value: value, check: check, opts: opts || {} }
}

// ── ① 逐控件：契约字段 → setProp 成功 → 渲染可观测 ─────────────────────
//   每条 = 2 个断言；value 都是"渲染后一定出现的字面量"
const CASES = [
  // text（契约 §3：text / role / size / weight / color / align）
  C('text', 'text', '新文案', function (h) { return h.indexOf('>新文案<') >= 0 }),
  C('text', 'role', 'h2', function (h) {
    const t = tag(h, 's.x')
    return t.indexOf('font-size:20px') >= 0 && t.indexOf('font-weight:600') >= 0
  }),
  C('text', 'size', 30, function (h) { return tag(h, 's.x').indexOf('font-size:30px') >= 0 }),
  C('text', 'weight', 700, function (h) { return tag(h, 's.x').indexOf('font-weight:700') >= 0 }),
  C('text', 'color', 'danger', function (h) { return tag(h, 's.x').indexOf('color:' + DANGER) >= 0 }),
  C('text', 'align', 'right', function (h) { return tag(h, 's.x').indexOf('text-align:right') >= 0 }),

  // button（text / variant / full / disabled / on）
  C('button', 'text', '提交新文案', function (h) { return h.indexOf('>提交新文案<') >= 0 }),
  C('button', 'variant', 'ghost', function (h) {
    const t = tag(h, 's.x')
    return t.indexOf('background:transparent') >= 0 && t.indexOf('border:1px solid') >= 0
  }),
  C('button', 'full', true, function (h) { return tag(h, 's.x').indexOf('width:100%') >= 0 }),
  C('button', 'disabled', true, function (h) {
    const t = tag(h, 's.x')
    return h.indexOf('data-ui-disabled="true"') >= 0 && t.indexOf('opacity:.45') >= 0
  }),
  C('button', 'on', { click: 'go:list' }, function (h) { return h.indexOf('data-go="go:list"') >= 0 }),

  // input（id / label / hint / value / secure / multiline）
  C('input', 'label', '新标签', function (h) { return h.indexOf('新标签') >= 0 }),
  C('input', 'hint', '请输入内容', function (h) { return h.indexOf('请输入内容') >= 0 }),
  C('input', 'value', '已填写的内容', function (h) { return h.indexOf('已填写的内容') >= 0 }),
  C('input', 'secure', true, function (h) { return h.indexOf('•••') >= 0 }),
  C('input', 'multiline', true, function (h) {
    return tag(h, 's.x').indexOf('data-ui-multiline="true"') >= 0 && h.indexOf('min-height:72px') >= 0
  }),

  // switch（id / label / on）
  C('switch', 'label', '新开关名', function (h) { return h.indexOf('新开关名') >= 0 }),
  C('switch', 'on', true, function (h) {
    return h.indexOf('background:' + ACCENT) >= 0 && h.indexOf('right:2px') >= 0
  }),

  // image（src / ratio / alt）
  C('image', 'src', 'https://example.com/a.png', function (h) {
    return h.indexOf('<img src="https://example.com/a.png"') >= 0
  }),
  C('image', 'ratio', 2, function (h) { return tag(h, 's.x').indexOf('aspect-ratio:2') >= 0 }),
  C('image', 'alt', '图注', function (h) { return h.indexOf('alt="图注"') >= 0 },
    { spec: base([{ type: 'image', id: 'x', src: 'https://example.com/a.png' }]) }),

  // icon（name / size / color）
  C('icon', 'name', 'search', function (h) { return h.indexOf('>se<') >= 0 }),
  C('icon', 'size', 24, function (h) {
    const t = tag(h, 's.x')
    return t.indexOf('width:24px') >= 0 && t.indexOf('height:24px') >= 0
  }),
  C('icon', 'color', 'danger', function (h) { return tag(h, 's.x').indexOf('color:' + DANGER) >= 0 }),

  // divider（inset）
  C('divider', 'inset', 8, function (h) { return tag(h, 's.x').indexOf('margin:8px 0') >= 0 }),

  // badge（text / size）
  C('badge', 'text', 'HOT', function (h) { return h.indexOf('>HOT<') >= 0 }),
  C('badge', 'size', 20, function (h) { return tag(h, 's.x').indexOf('height:20px') >= 0 }),

  // avatar（src / alt / text / size）
  C('avatar', 'src', 'https://example.com/u.png', function (h) {
    return h.indexOf('<img src="https://example.com/u.png"') >= 0
  }),
  C('avatar', 'text', 'B', function (h) { return h.indexOf('>B<') >= 0 }),
  C('avatar', 'size', 32, function (h) { return tag(h, 's.x').indexOf('width:32px') >= 0 }),
  C('avatar', 'alt', '头像替代', function (h) { return h.indexOf('alt="头像替代"') >= 0 },
    { spec: base([{ type: 'avatar', id: 'x', src: 'https://example.com/u.png' }]) }),

  // list（items / template / times / gap）
  C('list', 'items', 4, function (h) {
    return h.indexOf('items[3]') >= 0 && h.indexOf('items[4]') < 0
  }),
  C('list', 'template', { type: 'text', text: '模板新文案' }, function (h) {
    return h.indexOf('模板新文案') >= 0
  }),
  C('list', 'times', 3, function (h) {
    return h.indexOf('items[2]') >= 0 && h.indexOf('items[3]') < 0
  }, { spec: base([{ type: 'list', id: 'x', template: { type: 'text', text: '项' } }]) }),
  C('list', 'gap', 12, function (h) { return tag(h, 's.x').indexOf('gap:12px') >= 0 }),

  // col（容器字段：gap / pad / align / justify / wrap / bg / radius / flex）
  C('col', 'gap', 12, function (h) { return tag(h, 's.x').indexOf('gap:12px') >= 0 }),
  C('col', 'pad', 14, function (h) { return tag(h, 's.x').indexOf('padding:14px') >= 0 }),
  C('col', 'align', 'center', function (h) { return tag(h, 's.x').indexOf('align-items:center') >= 0 }),
  C('col', 'justify', 'center', function (h) { return tag(h, 's.x').indexOf('justify-content:center') >= 0 }),
  C('col', 'wrap', true, function (h) { return tag(h, 's.x').indexOf('flex-wrap:wrap') >= 0 }),
  C('col', 'bg', 'accent', function (h) { return tag(h, 's.x').indexOf('background:' + ACCENT) >= 0 }),
  C('col', 'radius', 14, function (h) { return tag(h, 's.x').indexOf('border-radius:14px') >= 0 }),
  C('col', 'flex', 1, function (h) { return tag(h, 's.x').indexOf('flex:1') >= 0 }),

  // row（横向容器同字段）
  C('row', 'gap', 10, function (h) { return tag(h, 's.x').indexOf('gap:10px') >= 0 }),
  C('row', 'align', 'center', function (h) { return tag(h, 's.x').indexOf('align-items:center') >= 0 }),
  C('row', 'justify', 'center', function (h) { return tag(h, 's.x').indexOf('justify-content:center') >= 0 }),
  C('row', 'wrap', true, function (h) { return tag(h, 's.x').indexOf('flex-wrap:wrap') >= 0 }),

  // card（bg / radius）
  C('card', 'bg', 'bg-layer', function (h) {
    return tag(h, 's.x').indexOf('background:var(--dsw-alias-bg-layer-1,#f7f8fa)') >= 0
  }),
  C('card', 'radius', 14, function (h) { return tag(h, 's.x').indexOf('border-radius:14px') >= 0 }),

  // 通用字段（id / hidden / pin / on）
  C('text', 'id', 'hero', function (h, r) {
    return r.path === 's.hero' && h.indexOf('data-ui-path="s.hero"') >= 0 && h.indexOf('data-ui-path="s.x"') < 0
  }),
  C('text', 'hidden', true, function (h) {
    return h.indexOf('data-ui-path="s.x"') < 0 && h.indexOf('原文字') < 0
  }),
  C('text', 'pin', { left: 10, top: 20 }, function (h) {
    const t = tag(h, 's.x')
    return t.indexOf('position:absolute') >= 0 && t.indexOf('data-ui-free="pin"') >= 0 && t.indexOf('left:10px') >= 0
  }),
  C('text', 'on', { click: 'go:list' }, function (h) { return h.indexOf('data-go="go:list"') >= 0 })
]

console.log('\n  ── ① 逐控件：契约字段 → setProp → 渲染可观测 ──')
CASES.forEach(function (c) {
  const spec = c.opts.spec || mk(c.type, c.opts.over)
  const json = jsonOf(spec)
  const r = UI.setProp(json, 's.x', c.key, c.value)
  ok(r.ok, c.type + '.' + c.key + ' → setProp 成功' + (r.ok ? '' : '（' + r.error + '）'))
  let html = ''
  if (r.ok) html = renderOf(JSON.parse(r.json))
  ok(r.ok && c.check(html, r), c.type + '.' + c.key + ' → 渲染可观测')
})

// ── ② 优先级修正：role 默认值不能盖掉显式 color / weight ───────────────
console.log('\n  ── ② role 默认值 vs 显式 color / weight ──')
{
  const json = jsonOf(base([{ type: 'text', id: 'x', text: 'T', role: 'hint' }]))
  const r = UI.setProp(json, 's.x', 'color', 'accent')
  const h = r.ok ? renderOf(JSON.parse(r.json)) : ''
  ok(r.ok, 'text.color 在 role=hint 上 setProp 成功')
  ok(r.ok && tag(h, 's.x').indexOf('color:' + ACCENT) >= 0 && tag(h, 's.x').indexOf(FG_HINT) < 0,
    'text.color 显式 accent 不被 role=hint 的默认灰盖掉')
}
{
  const json = jsonOf(base([{ type: 'text', id: 'x', text: 'T', role: 'h1' }]))
  const r = UI.setProp(json, 's.x', 'weight', 400)
  const h = r.ok ? renderOf(JSON.parse(r.json)) : ''
  ok(r.ok, 'text.weight 在 role=h1 上 setProp 成功')
  ok(r.ok && tag(h, 's.x').indexOf('font-weight:400') >= 0 && tag(h, 's.x').indexOf('font-weight:600') < 0,
    'text.weight 显式 400 不被 role=h1 的默认 600 盖掉')
}
{
  // B-09 语义：disabled 的按钮不该还能点（否则"看着能点、点了没反应"）
  const json = jsonOf(base([{ type: 'button', id: 'x', text: '停用', on: { click: 'go:list' } }]))
  const r = UI.setProp(json, 's.x', 'disabled', true)
  const h = r.ok ? renderOf(JSON.parse(r.json)) : ''
  ok(r.ok, 'button.disabled + on 组合 setProp 成功')
  ok(r.ok && h.indexOf('data-ui-disabled="true"') >= 0 && h.indexOf('data-go="go:list"') < 0,
    'disabled 按钮不再发 data-go（不可假跳转）')
}

// ── ③ 类型化白名单：控件没有的字段明确拒绝，error 带字段名 ─────────────
console.log('\n  ── ③ 不支持的字段：ok:false + error 含字段名 ──')
function reject(type, key, value, opts, expectInError) {
  const spec = (opts && opts.spec) || mk(type)
  const json = jsonOf(spec)
  const path0 = (opts && opts.path) || 's.x'
  const r = UI.setProp(json, path0, key, value)
  const field = expectInError || key
  ok(r.ok === false, type + '.' + key + ' → 被拒绝（不静默 ok）')
  ok(r.ok === false && String(r.error || '').indexOf(field) >= 0,
    type + '.' + key + ' → error 里点名 ' + field)
  return r
}
reject('col', 'children', [], null, 'children')
reject('text', 'onClick', 'x', null, 'onClick')
reject('text', 'src', 'https://e/x.png', null, 'src')
reject('text', 'size', 'abc', null, 'size')
reject('button', 'variant', 'primary2', null, 'variant')
reject('text', 'role', 'h9', null, 'role')
reject('icon', 'name', 'nope', null, 'name')
reject('list', 'pad', 8, null, 'pad')
reject('image', 'full', true, null, 'full')
reject('text', 'animation', 'fade', null, 'animation')
{
  // 废弃字段仍指路 pin（B-12 语义不变）
  const r = reject('text', 'free', true, null, 'free')
  ok(/pin/.test(String(r.error || '')), 'free 的报错仍指路 pin')
}

// ── ④ screen 级（整屏）属性 ───────────────────────────────────────────
console.log('\n  ── ④ screen 级：size / platform / notes 可改，theme 只读 ──')
const screenJson = jsonOf(base([{ type: 'text', id: 'x', text: 'T' }]))
function renderSizeOf(r) {
  if (!r.ok) return null
  const rr = UI.renderScreen(JSON.parse(r.json))
  return rr.ok ? { w: rr.width, h: rr.height, html: rr.html } : null
}
{
  const r = UI.setProp(screenJson, 's', 'size', [420, 800])
  const x = renderSizeOf(r)
  ok(r.ok && x && x.w === 420 && x.h === 800, 'setProp(s, size, [420,800]) → 渲染 420×800')
  ok(x && x.html.indexOf('width:420px;height:800px') >= 0, '外层屏 div 的宽高跟着 size 变')
}
{
  const r = UI.setProp(screenJson, 's.size', '', [430, 810])
  const x = renderSizeOf(r)
  ok(r.ok && x && x.w === 430 && x.h === 810, "screen 级路径 's.size' 也能改 size")
}
{
  const r = UI.setProp(screenJson, 's', 'sizeW', 440)
  const x = renderSizeOf(r)
  ok(r.ok && x && x.w === 440 && x.h === 900, 'sizeW 只改宽，高度保持 900')
}
{
  const r = UI.setProp(screenJson, 's', 'sizeH', 780)
  const x = renderSizeOf(r)
  ok(r.ok && x && x.w === 400 && x.h === 780, 'sizeH 只改高，宽度保持 400')
}
{
  const r = UI.setProp(screenJson, 's', 'platform', 'ios')
  ok(r.ok && renderOf(JSON.parse(r.json)).indexOf('data-ui-platform="ios"') >= 0,
    'platform 可改且渲染进 data-ui-platform')
}
{
  const r = UI.setProp(screenJson, 's', 'notes', '给实现方的话')
  ok(r.ok && JSON.parse(r.json).notes === '给实现方的话', 'notes 可改并写回顶层')
}
{
  const r = UI.setScreenProp(screenJson, 'size', [500, 700])
  const x = renderSizeOf(r)
  ok(r.ok && x && x.w === 500 && x.h === 700, 'setScreenProp(size) 可改且渲染尺寸变化')
}
{
  const sp = UI.screenProps(screenJson)
  ok(sp && sp.ok === true && sp.type === 'screen', 'screenProps → ok + type=screen')
  ok(sp && Array.isArray(sp.node.size) && sp.node.size[0] === 400 && sp.node.size[1] === 900,
    'screenProps.node.size = [400,900]')
  const keys = (sp && sp.fields ? sp.fields : []).map(function (f) { return f.key })
  ok(keys.indexOf('sizeW') >= 0 && keys.indexOf('sizeH') >= 0 && keys.indexOf('platform') >= 0 &&
    keys.indexOf('notes') >= 0 && keys.indexOf('theme') >= 0, 'screenProps.fields 列出整屏字段')
  const np = UI.nodeProps(screenJson, 's')
  ok(np && np.ok === true && np.type === 'screen', 'nodeProps(整屏路径) → type=screen（不再"取不到属性"）')
}
{
  const r = UI.setProp(screenJson, 's', 'bg', 'accent')
  const x = renderSizeOf(r)
  ok(r.ok && x && x.html.indexOf('background:' + ACCENT) >= 0, 'screen 级 bg 改根容器背景（并铺满外屏）')
}
{
  const r = UI.setProp(screenJson, 's', 'gap', 16)
  const x = renderSizeOf(r)
  ok(r.ok && x && tag(x.html, 's').indexOf('gap:16px') >= 0, 'screen 级 gap 改根容器间距')
}
{
  const r = UI.setScreenProp(screenJson, 'theme', { bg: 'bg' })
  ok(r.ok === false && String(r.error || '').indexOf('theme') >= 0, 'theme 只读：写入被明确拒绝且点名 theme')
}
{
  const r = UI.setScreenProp(screenJson, 'size', 'abc')
  ok(r.ok === false && String(r.error || '').indexOf('size') >= 0, 'size 非法值被拒绝且点名 size')
}
{
  const r = UI.setScreenProp(screenJson, 'sizeW', 0)
  ok(r.ok === false && String(r.error || '').indexOf('sizeW') >= 0, '尺寸必须为正：sizeW=0 被拒绝')
}
{
  const r = UI.setScreenProp(screenJson, 'platform', 'tv')
  ok(r.ok === false && String(r.error || '').indexOf('platform') >= 0, 'platform 非法值被拒绝且点名 platform')
  const r2 = UI.setProp(screenJson, 's', 'screen', 't')
  ok(r2.ok === false && String(r2.error || '').indexOf('screen') >= 0, '改屏名被明确拒绝（会让所有路径失效）')
}
{
  const p = UI.parseSpec(screenJson)
  ok(p.ok && p.screen && p.screen.name === 's' && p.screen.size[0] === 400 && p.screen.size[1] === 900,
    'parseSpec 带出 screen 级信息（name / size）')
}

// ── ⑤ 白名单不变量：EDITABLE ⇄ 类型字段表 ⇄ 本文件的可观测用例 ─────────
console.log('\n  ── ⑤ 白名单不变量（防"面板能填、渲染不读"）──')
{
  const FBT = UI.FIELDS_BY_TYPE || {}
  const UNIVERSAL = { id: 1, hidden: 1, pin: 1, on: 1 }
  const caseKeys = {}
  CASES.forEach(function (c) { caseKeys[c.key] = 1 })
  const edible = Object.keys(UI.EDITABLE || {})
  edible.forEach(function (k) {
    ok(!!caseKeys[k], 'EDITABLE.' + k + ' 有对应的"渲染读"断言（不是死字段）')
  })
  // 每个控件的可写字段都在 EDITABLE 里（白名单与类型表同源）
  const typeKeys = {}
  Object.keys(FBT).forEach(function (t) {
    Object.keys(FBT[t]).forEach(function (k) { typeKeys[k] = 1 })
  })
  Object.keys(typeKeys).forEach(function (k) {
    ok(!!UI.EDITABLE[k], 'FIELDS_BY_TYPE 里的 ' + k + ' 也在 EDITABLE 里')
  })
  // EDITABLE 不能超出「各控件字段 ∪ 通用字段」——否则就有永远不适用于任何控件的死键
  edible.forEach(function (k) {
    ok(!!typeKeys[k] || !!UNIVERSAL[k], 'EDITABLE.' + k + ' 至少被一个控件或通用字段使用')
  })
  // 契约 §3 逐项：要么可写，要么结构性字段明确拒绝
  const CONTRACT = {
    col: ['gap', 'pad', 'align', 'justify', 'wrap', 'children'],
    row: ['gap', 'pad', 'align', 'justify', 'wrap', 'children'],
    card: ['gap', 'pad', 'align', 'justify', 'wrap', 'children', 'radius', 'bg'],
    list: ['items', 'template', 'gap'],
    text: ['text', 'role', 'size', 'weight', 'color', 'align'],
    button: ['text', 'variant', 'full', 'disabled', 'on'],
    input: ['id', 'label', 'hint', 'value', 'secure', 'multiline'],
    image: ['src', 'ratio', 'alt'],
    icon: ['name', 'size', 'color'],
    divider: ['inset'],
    switch: ['id', 'label', 'on'],
    badge: ['text', 'size'],
    avatar: ['src', 'text', 'size']
  }
  const STRUCTURAL = { children: 1 }
  Object.keys(CONTRACT).forEach(function (t) {
    CONTRACT[t].forEach(function (f) {
      ok(!!UI.EDITABLE[f] || !!UNIVERSAL[f] || !!STRUCTURAL[f],
        '契约字段 ' + t + '.' + f + ' 可写或已明确拒绝')
    })
  })
  // FIELD_SPECS 与 FIELDS_BY_TYPE 必须同源（面板展示 = 类型校验）
  Object.keys(FBT).forEach(function (t) {
    const specs = (UI.FIELD_SPECS && UI.FIELD_SPECS[t]) || null
    ok(!!specs, 'FIELD_SPECS.' + t + ' 存在')
    if (!specs) return
    const a = specs.map(function (f) { return f.key }).sort().join(',')
    const b = Object.keys(FBT[t]).sort().join(',')
    eq(a, b, 'FIELD_SPECS.' + t + ' 的 key 集合 = FIELDS_BY_TYPE.' + t)
  })
  // 整屏字段表：theme 只读、其余可写
  const sf = (UI.SCREEN_FIELDS || []).map(function (f) { return f.key })
  ok(['sizeW', 'sizeH', 'platform', 'notes', 'theme'].every(function (k) { return sf.indexOf(k) >= 0 }),
    'SCREEN_FIELDS 覆盖 sizeW/sizeH/platform/notes/theme')
  ok(!!UI.SCREEN_READONLY && !!UI.SCREEN_READONLY.theme, 'SCREEN_READONLY.theme = true')
  ok(!!UI.SCREEN_EDITABLE && !!UI.SCREEN_EDITABLE.size && !!UI.SCREEN_EDITABLE.platform,
    'SCREEN_EDITABLE 含 size / platform')
}

// ── ⑥ 导出清单：与 git HEAD 版对比，一个都不能少 ──────────────────────
console.log('\n  ── ⑥ 导出清单：相对 git HEAD 只增不减 ──')
function headApi() {
  try {
    const r = cp.spawnSync('git', ['show', 'HEAD:lib/ui/ui-canvas.js'], { cwd: WS, encoding: 'utf8' })
    if (r.status !== 0 || !r.stdout) return null
    return loadModule(r.stdout)
  } catch (e) { return null }
}
const HEAD = headApi()
if (!HEAD) {
  // 没有 git 也不能让"导出没减少"失去保护：退化为内置清单（与 HEAD 一致）
  console.log('  （没有 git / 不在仓库里 → 用内置清单代替 HEAD 对比）')
  ;['version', 'TOKEN', 'ROLE_SIZE', 'ICONS', 'parseSpec', 'renderScreen', 'formatAnnotation',
    'parseAnnotations', 'scanUiBlocks', 'layerTree', 'LIB', 'addNode', 'removeNode',
    'parseScreenList', 'exportHtml', 'exportDocHtml', 'replaceBlockJson', 'replaceBlockJsonEx',
    'findNode', 'setProp', 'nodeProps', 'EDITABLE', 'ensureTodo', 'appendAnnotation',
    'markAnnotationDone'].forEach(function (k) {
    ok(UI[k] !== undefined, '既有导出仍在：' + k)
  })
} else {
  const names = Object.keys(HEAD).filter(function (k) { return HEAD[k] !== undefined })
  names.forEach(function (k) {
    ok(UI[k] !== undefined, '既有导出仍在（HEAD 有）：' + k)
  })
  ok(Object.keys(UI).length >= names.length, '导出数量不减少（HEAD ' + names.length + ' → 现在 ' + Object.keys(UI).length + '）')
}
;['screenProps', 'setScreenProp', 'SCREEN_FIELDS', 'SCREEN_EDITABLE', 'SCREEN_READONLY',
  'FIELD_SPECS', 'FIELDS_BY_TYPE', 'fieldsFor'
].forEach(function (k) { ok(UI[k] !== undefined, '新增导出可用：' + k) })

// ── ⑦ 既有语义不动：scanUiBlocks / replaceBlockJsonEx / exportHtml ─────
console.log('\n  ── ⑦ 既有语义冒烟（不被本轮的字段改动带坏）──')
{
  const doc = [
    '# 设计', '', '## 一、A', '', '```ui', '{"screen":"a","root":{"type":"col"}}', '```', '',
    '## 二、B', '', '```ui', '{"screen":"b","root":{"type":"col"}}', '```', ''
  ].join('\n')
  const blocks = UI.scanUiBlocks(doc)
  eq(blocks.length, 2, 'scanUiBlocks 仍扫出 2 块')
  eq(blocks[1].screen, 'b', '块编号/屏名不变')
  const ex = UI.replaceBlockJsonEx(doc, 1, '{"screen":"b","root":{"type":"text","text":"改过"}}')
  ok(ex.ok === true && ex.md.indexOf('改过') >= 0 && ex.md.indexOf('"screen":"a"') >= 0,
    'replaceBlockJsonEx 仍只替换第 index 块')
  const html = UI.exportHtml([base([{ type: 'text', id: 'x', text: 'T' }])])
  ok(html.indexOf('id="s-s"') >= 0 && html.indexOf('data-ui-screen="s"') >= 0,
    'exportHtml 仍导出屏 id 与 data-ui-screen')
}

console.log('\n  ────────────────────────────────────────')
console.log('    契约字段 + 整屏属性：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
