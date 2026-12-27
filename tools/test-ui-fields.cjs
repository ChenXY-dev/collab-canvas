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
// ── v3 追加（docs/UI-V2-FIELDS-V3.md，2026-12-05）────────────────────
//   控件        字段             READ   EDIT   渲染方式（可观测点）
//   ────────────────────────────────────────────────────────────────
//   col/row     shadow           ✓      ✓      box-shadow:0 6px 18px …（none/sm/md/lg）
//   col/row     borderWidth      ✓      ✓      border:<n>px solid …（0 → border:none）
//               borderColor      ✓      ✓      border 的颜色（只给颜色 → 1px 该色）
//   text        letterSpacing    ✓      ✓      letter-spacing:<n>px（可负）
//               lineHeight       ✓      ✓      < 4 当倍数（1.4）/ ≥ 4 当 px（20px）
//               writingMode      ✓      ✓      writing-mode:vertical-rl（只认 vertical）
//               rotate           ✓      ✓      transform:rotate(<n>deg)（有 pin 时合成一条）
//   button      bg / fg          ✓      ✓      覆盖 variant 的 background / color（可渐变）
//               radius/shadow    ✓      ✓      border-radius / box-shadow
//               borderWidth/Color✓      ✓      border（替换 ghost 的默认边框）
//   badge       bg / color       ✓      ✓      徽标底色/字色（状态点 ● 可用）
//               radius           ✓      ✓      border-radius
//   divider     color/thickness  ✓      ✓      background / height
//   image       radius           ✓      ✓      border-radius
//   frame       name             ✓      ✓      图层树显示「画板「局域网」」（数据字段，不进 HTML）
//               w / h            ✓      ✓      固定宽高（8–4000 整数；**不在 EDITABLE**，见下方说明）
//               overflow         ✓      ✓      overflow:hidden/visible/auto（缺省 hidden）
//               radius/bg/shadow ✓      ✓      圆角 / 背景（可渐变）/ 投影
//               pad/gap          ✓      ✓      padding / gap
//               borderWidth/Color✓      ✓      边框
//
//   ⚠️ frame 的 w / h **故意不进 EDITABLE**：EDITABLE.w 必须保持 falsy
//      （tools/test-ui-contract.cjs 锁住 B-12「w/h = 废弃的自由定位」的语义，
//        且 setProp 对**非 frame** 写 w/h 仍然要回「已废弃，改 pin」）。
//      frame 的 w/h 走 applyNodeField 的专用分支；本文件用 C('frame','w'…) 单独覆盖。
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
// 抓**整个开标签**：v5 的 data-ui-group / value / when 在 data-ui-path 之前，
//   tag() 从 data-ui-path 开始截，看不到它们
function openTag(html, p) {
  const s = String(html || '')
  const re = new RegExp('data-ui-path="' + String(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"')
  const m = s.match(re)
  if (!m) return ''
  const start = s.lastIndexOf('<div', m.index)
  const end = s.indexOf('>', m.index)
  return start >= 0 && end > m.index ? s.slice(start, end + 1) : ''
}

const ACCENT = 'var(--dsw-alias-brand-primary,#3b82f6)'
const DANGER = 'var(--dsw-alias-state-error-primary,#e5484d)'
const FG_HINT = 'var(--dsw-alias-label-tertiary,#8b9199)'
// v4（docs/UI-V2-FIELDS-V4.md §3）：语义色 → 主题 token
const SEM_INK = 'var(--dsw-alias-label-primary,#1c1f23)'
const SEM_MUTED = 'var(--dsw-alias-label-tertiary,#8b9199)'
const SEM_BRAND = 'var(--dsw-alias-brand-primary,#3b82f6)'
const SEM_SUCCESS = 'var(--dsw-alias-state-success-primary,#1a7f37)'
const SEM_WARNING = 'var(--dsw-alias-state-warning-primary,#b54708)'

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
  card: { type: 'card', id: 'x', gap: 4, children: [{ type: 'text', text: '内' }] },
  // v3：画板（契约 §3：w/h 必填）
  frame: { type: 'frame', id: 'x', name: '画板', w: 380, h: 640, children: [{ type: 'text', text: '内' }] }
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
  // v7（docs/UI-V2-FIELDS-V7.md §2.2）：borderRadius = radius 的全局别名（radius 优先）
  C('col', 'borderRadius', 16, function (h) { return tag(h, 's.x').indexOf('border-radius:16px') >= 0 }),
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
  C('text', 'on', { click: 'go:list' }, function (h) { return h.indexOf('data-go="go:list"') >= 0 }),

  // ══ v3 字段（docs/UI-V2-FIELDS-V3.md）════════════════════════════════════
  // 通用：shadow / borderWidth / borderColor（col / row / card / frame 都认）
  C('col', 'shadow', 'md', function (h) {
    return tag(h, 's.x').indexOf('box-shadow:0 6px 18px rgba(16,24,40,.10)') >= 0
  }),
  C('col', 'borderWidth', 2, function (h) {
    return tag(h, 's.x').indexOf('border:2px solid ') >= 0
  }),
  C('col', 'borderColor', '#0f2a3a', function (h) {
    return tag(h, 's.x').indexOf('border:1px solid #0f2a3a') >= 0
  }),
  C('row', 'shadow', 'lg', function (h) {
    return tag(h, 's.x').indexOf('box-shadow:0 16px 40px rgba(16,24,40,.16)') >= 0
  }),
  C('card', 'shadow', 'sm', function (h) {
    return tag(h, 's.x').indexOf('box-shadow:0 1px 2px rgba(16,24,40,.06)') >= 0
  }),
  C('card', 'borderWidth', 3, function (h) {
    const t = tag(h, 's.x')
    return t.indexOf('border:3px solid ') >= 0 && t.indexOf('border:1px solid ') < 0
  }),
  C('card', 'borderColor', '#123456', function (h) {
    return tag(h, 's.x').indexOf('border:1px solid #123456') >= 0
  }),

  // text：letterSpacing / lineHeight / writingMode / rotate
  C('text', 'letterSpacing', 2, function (h) {
    return tag(h, 's.x').indexOf('letter-spacing:2px') >= 0
  }),
  C('text', 'lineHeight', 1.4, function (h) {
    const t = tag(h, 's.x')
    return t.indexOf('line-height:1.4') >= 0 && t.indexOf('line-height:1.45') < 0
  }),
  C('text', 'writingMode', 'vertical', function (h) {
    return tag(h, 's.x').indexOf('writing-mode:vertical-rl') >= 0
  }),
  C('text', 'rotate', -90, function (h) {
    return tag(h, 's.x').indexOf('transform:rotate(-90deg)') >= 0
  }),

  // button：bg / fg / radius / shadow / borderWidth / borderColor
  C('button', 'bg', '#0f2a3a', function (h) {
    const t = tag(h, 's.x')
    return t.indexOf('background:#0f2a3a') >= 0 && (t.match(/background:/g) || []).length === 1
  }),
  C('button', 'fg', '#123456', function (h) {
    const t = tag(h, 's.x')
    return t.indexOf('color:#123456') >= 0 && (t.match(/color:/g) || []).length === 1
  }),
  C('button', 'radius', 14, function (h) {
    return tag(h, 's.x').lastIndexOf('border-radius:14px') > tag(h, 's.x').indexOf('border-radius:8px')
  }),
  C('button', 'shadow', 'md', function (h) {
    return tag(h, 's.x').indexOf('box-shadow:0 6px 18px rgba(16,24,40,.10)') >= 0
  }),
  C('button', 'borderWidth', 2, function (h) {
    return tag(h, 's.x').indexOf('border:2px solid ') >= 0
  }),
  C('button', 'borderColor', '#f00', function (h) {
    return tag(h, 's.x').indexOf('border:1px solid #f00') >= 0
  }),

  // badge：bg / color / radius
  C('badge', 'bg', '#0f2a3a', function (h) {
    const t = tag(h, 's.x')
    return t.indexOf('background:#0f2a3a') >= 0 && (t.match(/background:/g) || []).length === 1
  }),
  C('badge', 'color', '#7cf', function (h) {
    return tag(h, 's.x').indexOf('color:#7cf') >= 0
  }),
  C('badge', 'radius', 4, function (h) {
    return tag(h, 's.x').indexOf('border-radius:4px') >= 0
  }),

  // divider：color / thickness
  C('divider', 'color', '#cccccc', function (h) {
    return tag(h, 's.x').indexOf('background:#cccccc') >= 0
  }),
  C('divider', 'thickness', 2, function (h) {
    return tag(h, 's.x').indexOf('height:2px') >= 0
  }),

  // image：radius
  C('image', 'radius', 14, function (h) {
    return tag(h, 's.x').indexOf('border-radius:14px') >= 0
  }),

  // frame（画板，契约 §3）：name / w / h / radius / bg / shadow / pad / gap / overflow / 边框
  C('frame', 'w', 300, function (h) {
    return tag(h, 's.x').indexOf('width:300px') >= 0
  }),
  C('frame', 'h', 720, function (h) {
    return tag(h, 's.x').indexOf('height:720px') >= 0
  }),
  // name 是数据字段（不进 HTML）→ 用图层树的可观测点断言（「画板「局域网」」）
  C('frame', 'name', '局域网', function (h, r) {
    const sp = JSON.parse(r.json)
    const n = UI.layerTree(sp).filter(function (x) { return x.path === 's.x' })[0]
    return !!n && n.label.indexOf('画板') >= 0 && n.label.indexOf('局域网') >= 0
  }),
  C('frame', 'radius', 26, function (h) {
    return tag(h, 's.x').indexOf('border-radius:26px') >= 0
  }),
  C('frame', 'bg', 'accent', function (h) {
    return tag(h, 's.x').indexOf('background:' + ACCENT) >= 0
  }),
  C('frame', 'shadow', 'lg', function (h) {
    return tag(h, 's.x').indexOf('box-shadow:0 16px 40px rgba(16,24,40,.16)') >= 0
  }),
  C('frame', 'pad', 20, function (h) {
    return tag(h, 's.x').indexOf('padding:20px') >= 0
  }),
  C('frame', 'gap', 12, function (h) {
    return tag(h, 's.x').indexOf('gap:12px') >= 0
  }),
  C('frame', 'overflow', 'visible', function (h) {
    const t = tag(h, 's.x')
    return t.indexOf('overflow:visible') >= 0 && t.indexOf('overflow:hidden') < 0
  }),
  C('frame', 'borderWidth', 2, function (h) {
    return tag(h, 's.x').indexOf('border:2px solid ') >= 0
  }),
  C('frame', 'borderColor', '#0f2a3a', function (h) {
    return tag(h, 's.x').indexOf('border:1px solid #0f2a3a') >= 0
  }),

  // ══ v4 字段（docs/UI-V2-FIELDS-V4.md）════════════════════════════════════
  // overflow：col / list 也认（不写 → 不输出，CSS 默认 visible）
  C('col', 'overflow', 'visible', function (h) {
    return tag(h, 's.x').indexOf('overflow:visible') >= 0
  }),
  C('list', 'overflow', 'hidden', function (h) {
    return tag(h, 's.x').indexOf('overflow:hidden') >= 0
  }),
  // image.fit：object-fit 落在外层 div 里的 <img> 上
  C('image', 'fit', 'contain', function (h) {
    return h.indexOf('object-fit:contain') >= 0
  }, { spec: base([{ type: 'image', id: 'x', src: 'https://example.com/a.png', ratio: 1.6 }]) }),
  // shadow 数字别名 0/1/2/3（setProp 也收 number）
  C('col', 'shadow', 1, function (h) {
    return tag(h, 's.x').indexOf('box-shadow:0 1px 2px rgba(16,24,40,.06)') >= 0
  }),
  C('card', 'shadow', 3, function (h) {
    return tag(h, 's.x').indexOf('box-shadow:0 16px 40px rgba(16,24,40,.16)') >= 0
  }),
  // 语义色：text.color / badge.color / button.fg
  C('text', 'color', 'ink', function (h) {
    return tag(h, 's.x').indexOf('color:' + SEM_INK) >= 0
  }),
  C('text', 'color', 'muted', function (h) {
    return tag(h, 's.x').indexOf('color:' + SEM_MUTED) >= 0
  }),
  C('badge', 'color', 'success', function (h) {
    return tag(h, 's.x').indexOf('color:' + SEM_SUCCESS) >= 0
  }),
  C('button', 'fg', 'warning', function (h) {
    return tag(h, 's.x').indexOf('color:' + SEM_WARNING) >= 0
  }),
  C('button', 'fg', 'brand', function (h) {
    return tag(h, 's.x').indexOf('color:' + SEM_BRAND) >= 0
  }),

  // ══ v5 字段（docs/UI-V2-INTERACTIONS-V5.md）════════════════════════════════
  // group / value / when：任何控件都能写；渲染器只输出 data 属性（不做交互逻辑）
  C('text', 'group', 'tab', function (h) {
    return openTag(h, 's.x').indexOf('data-ui-group="tab"') >= 0
  }),
  // value 只在「有 group 的组员」上输出（input.value 是老字段，不能被误标）
  C('text', 'value', 'a', function (h) {
    return openTag(h, 's.x').indexOf('data-ui-value="a"') >= 0
  }, { spec: base([{ type: 'text', id: 'x', text: 'T', group: 'tab' }]) }),
  C('text', 'when', 'tab==a', function (h) {
    return openTag(h, 's.x').indexOf('data-ui-when="tab==a"') >= 0
  }),
  C('card', 'group', 'tab', function (h) {
    return openTag(h, 's.x').indexOf('data-ui-group="tab"') >= 0
  }),
  // on 的字符串形态（老写法）：go: 仍发 data-go
  C('button', 'on', 'go:list', function (h) {
    return h.indexOf('data-go="go:list"') >= 0
  }),

  // ══ v6 视觉细化（docs/UI-V2-FIELDS-V6.md §1）════════════════════════════════
  // bgGradient / opacity / backdropBlur / hover / active 是**通用**视觉字段（任何节点）
  C('card', 'bgGradient', { from: '#c9e8f7', to: '#a8d5ef', angle: 160 }, function (h) {
    return tag(h, 's.x').indexOf('background:linear-gradient(160deg, #c9e8f7, #a8d5ef)') >= 0
  }),
  C('card', 'opacity', 0.9, function (h) {
    return tag(h, 's.x').indexOf('opacity:.9') >= 0
  }),
  C('card', 'backdropBlur', 6, function (h) {
    return tag(h, 's.x').indexOf('backdrop-filter:blur(6px)') >= 0
  }),
  C('col', 'hover', { bg: '#ffffff', lift: 2 }, function (h) {
    const t = openTag(h, 's.x')
    return t.indexOf('data-ui-hover="1"') >= 0 && t.indexOf('--ui-hv-bg:#ffffff') >= 0 &&
      t.indexOf('--ui-hv-tf:translateY(-2px)') >= 0
  }),
  C('button', 'active', { bg: '#123456', color: '#ffffff' }, function (h) {
    const t = openTag(h, 's.x')
    return t.indexOf('data-ui-active="1"') >= 0 && t.indexOf('--ui-ac-bg:#123456') >= 0 &&
      t.indexOf('--ui-ac-fg:#ffffff') >= 0
  }),
  // fontSize / fontWeight 是 text 的 size / weight 别名（契约 §1：同时存在以别名为准）
  C('text', 'fontSize', 17, function (h) {
    const t = tag(h, 's.x')
    return t.indexOf('font-size:17px') >= 0
  }, { spec: base([{ type: 'text', id: 'x', text: 'T', size: 12 }]) }),
  C('text', 'fontWeight', 700, function (h) {
    const t = tag(h, 's.x')
    return t.indexOf('font-weight:700') >= 0 && t.indexOf('font-weight:400') < 0
  }, { spec: base([{ type: 'text', id: 'x', text: 'T', weight: 400 }]) }),
  C('text', 'writingMode', 'vertical-rl', function (h) {
    return tag(h, 's.x').indexOf('writing-mode:vertical-rl') >= 0
  }),

  // ══ v8（docs/UI-V2-FIELDS-V8.md §1/§3）══════════════════════════════════
  // 文字下划线四件套（只对 text 生效）+ badge.fontSize / divider.borderWidth 别名
  C('text', 'underline', true, function (h) {
    return openTag(h, 's.x').indexOf('text-decoration:underline') >= 0
  }),
  C('text', 'textDecoration', 'line-through', function (h) {
    const t = openTag(h, 's.x')
    return t.indexOf('text-decoration:line-through') >= 0 && t.indexOf('text-decoration:underline') < 0
  }),
  C('text', 'underlineColor', '#cfd4da', function (h) {
    return openTag(h, 's.x').indexOf('text-decoration-color:#cfd4da') >= 0
  }),
  C('text', 'underlineThickness', 2, function (h) {
    return openTag(h, 's.x').indexOf('text-decoration-thickness:2px') >= 0
  }),
  C('badge', 'fontSize', 20, function (h) {
    const t = tag(h, 's.x')
    return t.indexOf('height:20px') >= 0 && t.indexOf('font-size:11px') >= 0
  }),
  C('divider', 'borderWidth', 2, function (h) {
    return tag(h, 's.x').indexOf('height:2px') >= 0
  })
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
{
  // v5（docs/UI-V2-INTERACTIONS-V5.md）：group / value / when 只收字符串
  const j = jsonOf(base([{ type: 'text', id: 'x', text: 'T' }]))
  ;['group', 'value', 'when'].forEach(function (k) {
    const bad = UI.setProp(j, 's.x', k, 123)
    ok(bad.ok === false && String(bad.error || '').indexOf(k) >= 0 && String(bad.error || '').indexOf('字符串') >= 0,
      k + ' 非字符串 → 被拒绝并点名「必须是字符串」')
    const good = UI.setProp(j, 's.x', k, 'tab')
    ok(good.ok === true && JSON.parse(good.json).root.children[0][k] === 'tab',
      k + ' 字符串 → 可写进 spec')
  })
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
  // 通用字段镜像：v4 起 x / y / w / h 对任何节点都合法（v2 写盘收；v1 setProp 仍按 B-12 拒绝）
  //   v6 起 name / opacity / backdropBlur / hover / active / bgGradient 也是通用视觉字段
  const UNIVERSAL = { id: 1, hidden: 1, pin: 1, on: 1, x: 1, y: 1, w: 1, h: 1,
    name: 1, opacity: 1, backdropBlur: 1, hover: 1, active: 1, bgGradient: 1 }
  const caseKeys = {}
  CASES.forEach(function (c) { caseKeys[c.key] = 1 })
  const edible = Object.keys(UI.EDITABLE || {})
  edible.forEach(function (k) {
    ok(!!caseKeys[k], 'EDITABLE.' + k + ' 有对应的"渲染读"断言（不是死字段）')
  })
  // 每个控件的可写字段都在 EDITABLE 里（白名单与类型表同源）
  //   ★ v3 例外：frame 的 w / h 是画板固定尺寸（契约 §3），**故意不进 EDITABLE**
  //     —— EDITABLE.w 必须保持 falsy（B-12：w/h = 废弃的自由定位，test-ui-contract 锁住）
  const NOT_EDITABLE_BY_DESIGN = { w: 1, h: 1 }
  const typeKeys = {}
  Object.keys(FBT).forEach(function (t) {
    Object.keys(FBT[t]).forEach(function (k) { typeKeys[k] = 1 })
  })
  Object.keys(typeKeys).forEach(function (k) {
    if (NOT_EDITABLE_BY_DESIGN[k]) return
    ok(!!UI.EDITABLE[k], 'FIELDS_BY_TYPE 里的 ' + k + ' 也在 EDITABLE 里')
  })
  // 例外本身也必须被钉死（不是"少测两条"）：
  ok(!UI.EDITABLE.w && !UI.EDITABLE.h, 'w / h 仍不在 EDITABLE（B-12 语义：那是废弃的自由定位）')
  const FRAME_FBT = UI.FIELDS_BY_TYPE.frame || {}
  ok(!!UI.FIELDS_BY_TYPE.frame && FRAME_FBT.w === 1 && FRAME_FBT.h === 1, 'frame 的 w/h 在它自己的字段表里（白名单值为 1）')
  Object.keys(FBT).forEach(function (t) {
    if (t === 'frame') return
    ok(!FBT[t].w && !FBT[t].h, '控件 ' + t + ' 没有 w/h（自由定位字段没被顺手加回来）')
  })
  // EDITABLE 不能超出「各控件字段 ∪ 通用字段」——否则就有永远不适用于任何控件的死键
  edible.forEach(function (k) {
    ok(!!typeKeys[k] || !!UNIVERSAL[k], 'EDITABLE.' + k + ' 至少被一个控件或通用字段使用')
  })
  // 契约 §3 逐项：要么可写，要么结构性字段明确拒绝（v3 的新字段也在里面；v4 追加在末尾）
  const CONTRACT = {
    col: ['gap', 'pad', 'align', 'justify', 'wrap', 'children', 'bg', 'radius', 'shadow', 'borderWidth', 'borderColor', 'overflow', 'x', 'y', 'w', 'h'],
    row: ['gap', 'pad', 'align', 'justify', 'wrap', 'children', 'shadow', 'borderWidth', 'borderColor', 'overflow'],
    card: ['gap', 'pad', 'align', 'justify', 'wrap', 'children', 'radius', 'bg', 'shadow', 'borderWidth', 'borderColor', 'overflow'],
    list: ['items', 'template', 'gap', 'overflow'],
    text: ['text', 'role', 'size', 'weight', 'color', 'align', 'letterSpacing', 'lineHeight', 'writingMode', 'rotate', 'x', 'y', 'w', 'h',
      // v8（docs/UI-V2-FIELDS-V8.md §1）：文字下划线四件套
      'underline', 'textDecoration', 'underlineColor', 'underlineThickness'],
    button: ['text', 'variant', 'full', 'disabled', 'on', 'bg', 'fg', 'radius', 'shadow', 'borderWidth', 'borderColor'],
    input: ['id', 'label', 'hint', 'value', 'secure', 'multiline'],
    image: ['src', 'ratio', 'alt', 'radius', 'fit'],
    icon: ['name', 'size', 'color'],
    // v8（契约 §3）：divider 也收 borderWidth（thickness 的别名）
    divider: ['inset', 'color', 'thickness', 'borderWidth'],
    switch: ['id', 'label', 'on'],
    // v8（契约 §3）：badge 也收 fontSize（size 的别名）
    badge: ['text', 'size', 'fontSize', 'bg', 'color', 'radius'],
    avatar: ['src', 'text', 'size'],
    // ★ v3 新类型：frame 的 11 个字段（契约 §3）
    frame: ['name', 'w', 'h', 'radius', 'bg', 'shadow', 'pad', 'gap', 'overflow', 'borderWidth', 'borderColor']
  }
  const STRUCTURAL = { children: 1 }
  Object.keys(CONTRACT).forEach(function (t) {
    CONTRACT[t].forEach(function (f) {
      ok(!!UI.EDITABLE[f] || !!UNIVERSAL[f] || !!STRUCTURAL[f] || !!NOT_EDITABLE_BY_DESIGN[f],
        '契约字段 ' + t + '.' + f + ' 可写或已明确拒绝')
    })
  })
  // FIELD_SPECS 与 FIELDS_BY_TYPE 必须同源（面板展示 = 类型校验）
  //   ★ v7（docs/UI-V2-FIELDS-V7.md §2.2）：borderRadius 是 radius 的别名 ——
  //     写盘/渲染都认，但面板上不重复摆一个「圆角」输入（面板只写 radius）
  const PANEL_ALIAS_KEYS = { borderRadius: 1 }
  Object.keys(FBT).forEach(function (t) {
    const specs = (UI.FIELD_SPECS && UI.FIELD_SPECS[t]) || null
    ok(!!specs, 'FIELD_SPECS.' + t + ' 存在')
    if (!specs) return
    const a = specs.map(function (f) { return f.key }).filter(function (k) { return !PANEL_ALIAS_KEYS[k] }).sort().join(',')
    const b = Object.keys(FBT[t]).filter(function (k) { return !PANEL_ALIAS_KEYS[k] }).sort().join(',')
    eq(a, b, 'FIELD_SPECS.' + t + ' 的 key 集合 = FIELDS_BY_TYPE.' + t + '（别名键除外）')
  })
  // v5（docs/UI-V2-INTERACTIONS-V5.md）：group / value / when 对**所有**控件可写（任何类型都能当组员）
  const V5_TYPES = Object.keys(FBT)
  ok(V5_TYPES.every(function (t) { return FBT[t].group === 1 && FBT[t].value === 1 && FBT[t].when === 1 }),
    'FIELDS_BY_TYPE 全部控件收下 group / value / when')
  ok(!!UI.EDITABLE.group && !!UI.EDITABLE.value && !!UI.EDITABLE.when,
    'EDITABLE 收下 group / value / when（v1 面板可写）')
  ok(V5_TYPES.every(function (t) {
    const keys = ((UI.FIELD_SPECS && UI.FIELD_SPECS[t]) || []).map(function (f) { return f.key })
    return keys.indexOf('group') >= 0 && keys.indexOf('value') >= 0 && keys.indexOf('when') >= 0
  }), 'FIELD_SPECS 全部控件列出 group / value / when（面板能显示）')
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

// ── ⑧ v3 枚举/类型非法值：必须**明确报错**（不是静默忽略）────────────────
console.log('\n  ── ⑧ v3 非法值：每种新枚举 / 越界 / 类型错都在 error 里点名 ──')
reject('col', 'shadow', 'xxl', null, 'shadow')
reject('col', 'borderWidth', 'abc', null, 'borderWidth')
reject('col', 'borderWidth', -1, null, 'borderWidth')
reject('text', 'letterSpacing', 'abc', null, 'letterSpacing')
reject('text', 'lineHeight', 0, null, 'lineHeight')
reject('text', 'writingMode', 'horizontal', null, 'writingMode')
reject('divider', 'thickness', -2, null, 'thickness')
reject('frame', 'w', 4, null, 'frame.w')
reject('frame', 'h', 4001, null, 'frame.h')
reject('frame', 'w', 380.5, null, 'frame.w')
reject('frame', 'w', 'abc', null, 'frame.w')
reject('frame', 'overflow', 'scroll', null, 'overflow')
reject('frame', 'align', 'center', null, 'align')
reject('image', 'shadow', 'md', null, 'shadow')
{
  // 每种新枚举的合法值都能写进去（不是一刀切拒绝）
  const okCol = UI.setProp(jsonOf(mk('col')), 's.x', 'shadow', 'lg')
  ok(okCol.ok === true && JSON.parse(okCol.json).root.children[0].shadow === 'lg', 'shadow=lg 合法可写')
  const okText = UI.setProp(jsonOf(mk('text')), 's.x', 'writingMode', 'vertical')
  ok(okText.ok === true && JSON.parse(okText.json).root.children[0].writingMode === 'vertical', 'writingMode=vertical 合法可写')
  const okFrame = UI.setProp(jsonOf(mk('frame')), 's.x', 'overflow', 'auto')
  ok(okFrame.ok === true && JSON.parse(okFrame.json).root.children[0].overflow === 'auto', 'overflow=auto 合法可写')
  const okW = UI.setProp(jsonOf(mk('frame')), 's.x', 'w', 8)
  ok(okW.ok === true && JSON.parse(okW.json).root.children[0].w === 8, 'frame.w=8（下边界）合法可写')
  const okH = UI.setProp(jsonOf(mk('frame')), 's.x', 'h', 4000)
  ok(okH.ok === true && JSON.parse(okH.json).root.children[0].h === 4000, 'frame.h=4000（上边界）合法可写')
}

// ── ⑨ 老 spec 不受影响：不写新字段 → 渲染/白名单/属性面板全都还是老样子 ────────
console.log('\n  ── ⑨ 老 spec：不写新字段时渲染结果与白名单都不变 ──')
{
  const LEGACY = base([
    { type: 'text', id: 't', text: '老文字', role: 'body' },
    { type: 'button', id: 'b', text: '老按钮', variant: 'ghost' },
    { type: 'icon', id: 'i', name: 'star', size: 16 },
    { type: 'badge', id: 'bd', text: 'NEW', size: 18 },
    { type: 'divider', id: 'dv', inset: 4 },
    { type: 'image', id: 'im', ratio: 1.6 },
    { type: 'card', id: 'cd', pad: 8, children: [{ type: 'text', text: '内' }] }
  ])
  const html = renderOf(LEGACY)
  ok(html.length > 0, '老 spec 仍能渲染')
  ok(html.indexOf('box-shadow:') < 0, '老 spec 输出没有多出 box-shadow')
  ok(html.indexOf('letter-spacing:') < 0, '老 spec 输出没有多出 letter-spacing')
  ok(html.indexOf('writing-mode:') < 0, '老 spec 输出没有多出 writing-mode')
  ok(html.indexOf('transform:rotate') < 0, '老 spec 输出没有多出 rotate')
  ok(html.indexOf('border:2px solid') < 0 && html.indexOf('border:none') < 0, '老 spec 输出没有多出自定义边框')
  ok(html.indexOf('data-ui-icon-unknown') < 0, '老 spec 的图标不会被判成未知')
  ok(tag(html, 's.t').indexOf('line-height:1.45') >= 0, '老 spec 的文字行高仍是 1.45')
  ok(tag(html, 's.dv').indexOf('height:1px') >= 0, '老 spec 的分割线仍是 1px')
  ok(tag(html, 's.im').indexOf('border-radius:8px') >= 0, '老 spec 的图片圆角仍是 8px')
  // 老字段照样可写
  const oldSet = UI.setProp(jsonOf(LEGACY), 's.t', 'text', '新文字')
  ok(oldSet.ok === true && renderOf(JSON.parse(oldSet.json)).indexOf('>新文字<') >= 0, '老字段 text 仍可改并渲染')
  // 属性面板不会凭空多出新字段
  const np = UI.nodeProps(jsonOf(LEGACY), 's.t')
  const oldKeys = Object.keys(np.node)
  ok(oldKeys.indexOf('writingMode') < 0 && oldKeys.indexOf('letterSpacing') < 0 && oldKeys.indexOf('rotate') < 0,
    '老节点 nodeProps 不凭空出现 v3 字段')
  ok(oldKeys.sort().join(',') === 'id,role,text', '老节点 nodeProps 只有它真有的字段（id/role/text）')
  // 写上 v3 字段，再清空 → JSON 回到原样（不留残留键）
  const withShadow = UI.setProp(jsonOf(LEGACY), 's.cd', 'shadow', 'md')
  ok(withShadow.ok === true, '老 card 可以追加 v3 字段 shadow')
  const cleared = UI.setProp(withShadow.json, 's.cd', 'shadow', '')
  const orig = JSON.parse(jsonOf(LEGACY))
  // 老代码上 setProp 会失败 → 用哨兵值让断言红，而不是抛 JSON 异常
  const clearedJson = cleared.ok ? cleared.json : '{"__cleared_failed__":true}'
  eq(JSON.stringify(JSON.parse(clearedJson)), JSON.stringify(orig), '清空 v3 字段后 JSON 与原来逐字节一致（无残留键）')
  eq(renderOf(JSON.parse(clearedJson)), html, '清空后渲染结果与原来逐字节一致')
  // frame 的 w/h 不会污染别的控件的「已废弃」语义
  const legacyW = UI.setProp(jsonOf(LEGACY), 's.t', 'w', 100)
  ok(legacyW.ok === false && /pin/.test(legacyW.error), '老 spec 的 text 写 w 仍报「已废弃，改 pin」')
  const legacyFree = UI.setProp(jsonOf(LEGACY), 's.t', 'free', true)
  ok(legacyFree.ok === false && /pin/.test(legacyFree.error), '老 spec 写 free 仍报「已废弃，改 pin」')
}

// ── ⑩ v3 公开表：枚举与边界只有一处真源 ───────────────────────────────
console.log('\n  ── ⑩ v3 公开表：ENUMS / 画板尺寸边界 ──')
{
  const E = UI.ENUMS || {}
  ok(JSON.stringify(E.shadow) === JSON.stringify(['none', 'sm', 'md', 'lg', 'soft', 'medium', 'strong']),
    'ENUMS.shadow = none/sm/md/lg + v6 的 soft/medium/strong')
  ok(JSON.stringify(E.writingMode) === JSON.stringify(['vertical', 'vertical-rl']),
    'ENUMS.writingMode = vertical / vertical-rl（v6）')
  ok(JSON.stringify(E.overflow) === JSON.stringify(['hidden', 'visible', 'auto']), 'ENUMS.overflow = hidden/visible/auto')
  ok(JSON.stringify(E.fit) === JSON.stringify(['cover', 'contain', 'fill']), 'ENUMS.fit = cover/contain/fill（v4）')
  ok(UI.FRAME_SIZE_MIN === 8 && UI.FRAME_SIZE_MAX === 4000, 'FRAME_SIZE_MIN/MAX = 8 / 4000')
  ok(UI.version >= 6, '渲染器版本号已到 v6（API 只增不减）')
  ok(!!UI.FIELDS_BY_TYPE.frame, 'FIELDS_BY_TYPE 有 frame 条目')
  ok(!!UI.FIELD_SPECS.frame, 'FIELD_SPECS 有 frame 条目（面板能渲染画板属性）')
}

// ── ⑪ v4：绝对定位 / overflow / 数字阴影 / 语义色 / fit（docs/UI-V2-FIELDS-V4.md）──
console.log('\n  ── ⑪ v4：abs 定位 / overflow / 数字阴影 / 语义色 / fit ──')
{
  // 1) 渲染器直接渲染 x/y/w/h（v2 写盘链路；v1 setProp 仍按 B-12 拒绝，见第 7 条）
  const card = renderOf(base([{ type: 'card', id: 'x', x: 16, y: 16, w: 380, shadow: 1, children: [] }]))
  ok(tag(card, 's.x').indexOf('position:absolute;left:16px;top:16px;width:380px') >= 0,
    '渲染器认 card.x/y/w → position:absolute;left:16px;top:16px;width:380px')
  const wh = renderOf(base([{ type: 'text', id: 'x', text: 'T', w: 120, h: 40 }]))
  ok(tag(wh, 's.x').indexOf('width:120px') >= 0 && tag(wh, 's.x').indexOf('height:40px') >= 0,
    '渲染器认 text.w/h → 固定宽高')
  ok(tag(wh, 's.x').indexOf('position:absolute') < 0, '只有 w/h 不脱离流式（不写 position:absolute）')
  const badSize = renderOf(base([{ type: 'text', id: 'x', text: 'T', w: 3, h: 5000 }]))
  ok(tag(badSize, 's.x').indexOf('width:3px') < 0 && tag(badSize, 's.x').indexOf('height:5000px') < 0,
    'w/h 越界（3 / 5000）→ 渲染器不写非法尺寸（宿主 400 拦）')
  // 2) x/y 优先 pin
  const both = renderOf(base([{ type: 'text', id: 'x', text: 'T', x: 5, y: 6, pin: { left: 100, top: 200 } }]))
  ok(tag(both, 's.x').indexOf('left:5px') >= 0 && tag(both, 's.x').indexOf('left:100px') < 0,
    'x/y 与 pin 同时存在 → x/y 优先（pin 是老数据兼容字段）')
  // 3) overflow：容器默认 visible（不输出）；frame 默认 hidden
  ok(tag(renderOf(base([{ type: 'card', id: 'x', children: [] }])), 's.x').indexOf('overflow:') < 0,
    '容器不写 overflow → 不输出（CSS 默认 visible）')
  ok(tag(renderOf(base([{ type: 'row', id: 'x', overflow: 'visible', children: [] }])), 's.x').indexOf('overflow:visible') >= 0,
    'row.overflow=visible → overflow:visible')
  ok(tag(renderOf(base([{ type: 'frame', id: 'x', w: 100, h: 200, children: [] }])), 's.x').indexOf('overflow:hidden') >= 0,
    'frame 不写 overflow → 默认 hidden（画板要裁）')
  ok(tag(renderOf(base([{ type: 'frame', id: 'x', w: 100, h: 200, overflow: 'visible', children: [] }])), 's.x').indexOf('overflow:visible') >= 0,
    'frame.overflow=visible → 不裁剪（书签伸出纸外）')
  // 4) shadow 数字别名 0/1/2/3
  ;[[0, 'none'], [1, '0 1px 2px rgba(16,24,40,.06)'], [2, '0 6px 18px rgba(16,24,40,.10)'],
    [3, '0 16px 40px rgba(16,24,40,.16)']].forEach(function (pair) {
    const h = renderOf(base([{ type: 'col', id: 'x', shadow: pair[0], children: [] }]))
    ok(tag(h, 's.x').indexOf('box-shadow:' + pair[1]) >= 0, 'shadow 数字别名 ' + pair[0] + ' → ' + pair[1])
  })
  // 5) 语义色：text.color / badge.color / button.fg
  ok(tag(renderOf(base([{ type: 'text', id: 'x', text: 'T', color: 'ink' }])), 's.x').indexOf('color:' + SEM_INK) >= 0,
    'text.color=ink → 主题 token')
  ok(tag(renderOf(base([{ type: 'badge', id: 'x', text: '●', color: 'success' }])), 's.x').indexOf('color:' + SEM_SUCCESS) >= 0,
    'badge.color=success → 主题 token')
  ok(tag(renderOf(base([{ type: 'button', id: 'x', text: 'B', fg: 'warning' }])), 's.x').indexOf('color:' + SEM_WARNING) >= 0,
    'button.fg=warning → 主题 token')
  ok(tag(renderOf(base([{ type: 'text', id: 'x', text: 'T', color: '#abc' }])), 's.x').indexOf('color:#abc') >= 0,
    '不认识的颜色仍原样当 CSS（兼容）')
  // 6) image.fit
  const im = renderOf(base([{ type: 'image', id: 'x', src: 'https://example.com/a.png', ratio: 1.6, fit: 'fill' }]))
  ok(im.indexOf('object-fit:fill') >= 0, 'image.fit=fill → object-fit:fill')
  ok(renderOf(base([{ type: 'image', id: 'x', src: 'https://example.com/a.png', ratio: 1.6 }])).indexOf('object-fit:cover') >= 0,
    'image 不写 fit → 默认 cover（老稿不变）')
  ok(renderOf(base([{ type: 'image', id: 'x', src: 'https://example.com/a.png', ratio: 1.6, fit: 'zoom' }])).indexOf('object-fit:cover') >= 0,
    'image.fit=zoom 非法 → 兜底 cover（不写非法 CSS）')
  // 7) v1 setProp：x/y/w/h 仍明确拒绝（B-12 语义不变）；overflow/fit/数字 shadow 可写
  ;['x', 'y', 'w', 'h'].forEach(function (k) {
    const r = UI.setProp(jsonOf(base([{ type: 'text', id: 'x', text: 'T' }])), 's.x', k, 10)
    ok(r.ok === false && /pin/.test(r.error), 'setProp ' + k + ' 仍是「已废弃，改 pin」（B-12 语义不变）')
  })
  reject('col', 'overflow', 'scroll', null, 'overflow')
  reject('image', 'fit', 'zoom', { spec: base([{ type: 'image', id: 'x', src: 'https://example.com/a.png' }]) }, 'fit')
  reject('col', 'shadow', 9, null, 'shadow')
  reject('col', 'shadow', 1.5, null, 'shadow')
  // 8) 公开表（白名单 / 枚举只有一处真源）
  ok(JSON.stringify(UI.ENUMS.fit) === JSON.stringify(['cover', 'contain', 'fill']), 'ENUMS.fit = cover/contain/fill')
  ok(UI.FIELDS_BY_TYPE.col.overflow === 1 && UI.FIELDS_BY_TYPE.row.overflow === 1 &&
    UI.FIELDS_BY_TYPE.card.overflow === 1 && UI.FIELDS_BY_TYPE.list.overflow === 1,
    '容器（col/row/card/list）白名单收下 overflow')
  ok(UI.FIELDS_BY_TYPE.image.fit === 1, 'image 白名单收下 fit')
  ok(!!UI.EDITABLE.overflow && !!UI.EDITABLE.fit, 'EDITABLE 收下 overflow / fit')
  ok(!UI.EDITABLE.x && !UI.EDITABLE.y && !UI.EDITABLE.w && !UI.EDITABLE.h,
    'EDITABLE 里仍然没有 x / y / w / h（B-12 语义锁住；v2 写盘由 40-store 收）')
}

// ── ⑫ v6 视觉细化：别名 / 渐变 / 自定义阴影 / 透明度 / 毛玻璃 / hover-active / name ──
console.log('\n  ── ⑫ v6：fontSize·fontWeight 别名 / bgGradient / shadow 预设与任意 CSS / hover·active / name ──')
{
  // 1) 别名优先级：fontSize / fontWeight 与 size / weight 并存时以别名为准（契约 §1）
  const j = jsonOf(base([{ type: 'text', id: 'x', text: 'T', size: 12, weight: 400 }]))
  const r1 = UI.setProp(j, 's.x', 'fontSize', 18)
  ok(r1.ok === true, 'text.fontSize 可写（size 的别名）')
  const h1 = r1.ok ? renderOf(JSON.parse(r1.json)) : ''
  ok(h1.indexOf('font-size:18px') >= 0 && h1.indexOf('font-size:12px') < 0, 'fontSize 与 size 并存 → 以 fontSize 为准')
  const r2 = UI.setProp(j, 's.x', 'fontWeight', 700)
  ok(r2.ok === true, 'text.fontWeight 可写（weight 的别名）')
  const h2 = r2.ok ? renderOf(JSON.parse(r2.json)) : ''
  ok(h2.indexOf('font-weight:700') >= 0 && h2.indexOf('font-weight:400') < 0, 'fontWeight 与 weight 并存 → 以 fontWeight 为准')
  const r3 = UI.setProp(j, 's.x', 'fontSize', 'abc')
  ok(r3.ok === false && String(r3.error || '').indexOf('fontSize') >= 0, 'fontSize 非数字 → 明确拒绝并点名')
  const r4 = UI.setProp(j, 's.x', 'fontSize', 0)
  ok(r4.ok === false && String(r4.error || '').indexOf('fontSize') >= 0, 'fontSize=0 → 拒绝（字号必须大于 0）')
}
{
  // 2) writingMode 新增 vertical-rl（与 vertical 等价，契约 §1）
  const j = jsonOf(base([{ type: 'text', id: 'x', text: 'T' }]))
  const r = UI.setProp(j, 's.x', 'writingMode', 'vertical-rl')
  ok(r.ok === true && JSON.parse(r.json).root.children[0].writingMode === 'vertical-rl', 'writingMode=vertical-rl 可写')
  ok(r.ok && tag(renderOf(JSON.parse(r.json)), 's.x').indexOf('writing-mode:vertical-rl') >= 0,
    'vertical-rl 渲染成 writing-mode:vertical-rl')
}
{
  // 3) name：任何节点可写（≤40 字）；frame / icon 的既有 name 语义不变
  const j = jsonOf(base([{ type: 'card', id: 'x', children: [] }]))
  const r = UI.setProp(j, 's.x', 'name', '登录卡片')
  ok(r.ok === true && JSON.parse(r.json).root.children[0].name === '登录卡片', 'card.name 可写（任何节点都能命名）')
  const lt = UI.layerTree(JSON.parse(r.ok ? r.json : j))
  ok((lt.filter(function (n) { return n.path === 's.x' })[0] || { label: '' }).label.indexOf('登录卡片') >= 0,
    'name 进图层树标签（视图侧据此显示）')
  const tooLong = UI.setProp(j, 's.x', 'name', 'x'.repeat(41))
  ok(tooLong.ok === false && String(tooLong.error || '').indexOf('name') >= 0, 'name 超过 40 字 → 明确拒绝并点名')
  const notStr = UI.setProp(j, 's.x', 'name', 123)
  ok(notStr.ok === false && String(notStr.error || '').indexOf('name') >= 0, 'name 非字符串 → 拒绝')
  const frameName = UI.setProp(jsonOf(base([{ type: 'frame', id: 'f', w: 100, h: 200 }])), 's.f', 'name', '画板名')
  ok(frameName.ok === true && JSON.parse(frameName.json).root.children[0].name === '画板名', 'frame.name 语义不变（仍可写）')
  // icon.name 仍是图标名（枚举），不能被图层名接管
  const iconName = UI.setProp(jsonOf(base([{ type: 'icon', id: 'i', name: 'star' }])), 's.i', 'name', 'star')
  ok(iconName.ok === true, 'icon.name 仍走图标枚举（合法图标名可写）')
  const iconBad = UI.setProp(jsonOf(base([{ type: 'icon', id: 'i', name: 'star' }])), 's.i', 'name', 'not-an-icon')
  ok(iconBad.ok === false && /图标名/.test(String(iconBad.error || '')), 'icon.name 非图标名 → 仍被拒绝（旧语义不变）')
}
{
  // 4) 新视觉字段经由 setProp 可写 → 渲染可观测
  const colJ = jsonOf(base([{ type: 'col', id: 'x', children: [] }]))
  const grad = UI.setProp(colJ, 's.x', 'bgGradient', { from: '#c9e8f7', to: '#a8d5ef', angle: 160 })
  ok(grad.ok === true && tag(renderOf(JSON.parse(grad.json)), 's.x')
    .indexOf('linear-gradient(160deg, #c9e8f7, #a8d5ef)') >= 0, 'bgGradient 可写且渲染为 linear-gradient(160deg, …)')
  const op = UI.setProp(colJ, 's.x', 'opacity', 0.9)
  ok(op.ok === true && tag(renderOf(JSON.parse(op.json)), 's.x').indexOf('opacity:.9') >= 0, 'opacity 可写且渲染')
  const bb = UI.setProp(colJ, 's.x', 'backdropBlur', 6)
  ok(bb.ok === true && tag(renderOf(JSON.parse(bb.json)), 's.x').indexOf('backdrop-filter:blur(6px)') >= 0,
    'backdropBlur 可写且渲染')
  const hv = UI.setProp(jsonOf(base([{ type: 'card', id: 'x', children: [] }])), 's.x', 'hover', { bg: '#ffffff', lift: 2 })
  ok(hv.ok === true, 'hover 对象可写')
  const hvHtml = hv.ok ? renderOf(JSON.parse(hv.json)) : ''
  ok(hvHtml.indexOf('data-ui-hover="1"') >= 0 && hvHtml.indexOf('--ui-hv-bg:#ffffff') >= 0 &&
    hvHtml.indexOf('--ui-hv-tf:translateY(-2px)') >= 0, 'hover 渲染出 data-ui-hover + 内联变量')
  const ac = UI.setProp(jsonOf(base([{ type: 'button', id: 'x', text: 'B' }])), 's.x', 'active', { bg: '#123456', color: '#ffffff' })
  ok(ac.ok === true && openTag(renderOf(JSON.parse(ac.json)), 's.x').indexOf('data-ui-active="1"') >= 0,
    'active 对象可写并渲染出 data-ui-active')
}
{
  // 5) shadow：预设 soft / medium / strong + 任意 CSS 字符串（宿主校验同口径）
  const shadowJ = jsonOf(base([{ type: 'card', id: 'x', children: [] }]))
  ;[['soft', '0 6px 18px rgba(16,24,40,.10)'], ['medium', '0 10px 30px rgba(40,80,110,.18)'],
    ['strong', '0 18px 44px rgba(16,24,40,.24)']].forEach(function (pair) {
    const r = UI.setProp(shadowJ, 's.x', 'shadow', pair[0])
    ok(r.ok === true && tag(renderOf(JSON.parse(r.json)), 's.x').indexOf('box-shadow:' + pair[1]) >= 0,
      'shadow 预设 ' + pair[0] + ' 可写并渲染')
  })
  const custom = UI.setProp(shadowJ, 's.x', 'shadow', '0 10px 30px rgba(40,80,110,.18)')
  ok(custom.ok === true && tag(renderOf(JSON.parse(custom.json)), 's.x')
    .indexOf('box-shadow:0 10px 30px rgba(40,80,110,.18)') >= 0, 'shadow 任意 CSS 字符串可写并原样渲染')
  const garbage = UI.setProp(shadowJ, 's.x', 'shadow', 'xxl')
  ok(garbage.ok === false && String(garbage.error || '').indexOf('shadow') >= 0,
    'shadow=xxl 仍被拒绝（不是任意字符串都收：至少要是 CSS 阴影）')
}
{
  // 6) 非法值：明确报错（不是静默忽略）
  reject('col', 'opacity', 1.5, null, 'opacity')
  reject('col', 'opacity', -0.1, null, 'opacity')
  reject('col', 'opacity', 'abc', null, 'opacity')
  reject('col', 'backdropBlur', -1, null, 'backdropBlur')
  reject('col', 'backdropBlur', 'abc', null, 'backdropBlur')
  reject('col', 'bgGradient', '#fff', null, 'bgGradient')
  reject('col', 'bgGradient', { from: '#fff' }, null, 'bgGradient')
  reject('col', 'bgGradient', { from: '#fff', to: '#000', angle: 'abc' }, null, 'bgGradient')
  reject('col', 'bgGradient', { from: '#fff', to: '#000', scale: 2 }, null, 'bgGradient')
  reject('col', 'hover', '#fff', null, 'hover')
  reject('col', 'hover', { bg: '#fff', shadow: 'x' }, null, 'hover')
  reject('col', 'hover', { lift: 'up' }, null, 'hover')
  // v7（docs/UI-V2-FIELDS-V7.md §2.3）：active 也收 lift（与 hover 对齐）→ 这里换成"未知键"仍要拒
  reject('button', 'active', { bg: '#fff', shadow: 'x' }, null, 'active')
}

// ── ⑬ v7 条件样式 + button 字段对齐 + borderRadius 别名 + active.lift ────
//    docs/UI-V2-FIELDS-V7.md §1/§2：五个字段可以是静态值或状态映射对象；
//    对象键只允许 "<组>==<值>" / "default"，对象里的值也按字段类型校验。
console.log('\n  ── ⑬ v7：条件样式（bg/fg/color/shadow/opacity）+ button 字段 + borderRadius / active.lift ──')
{
  // 1) 五个字段：静态值与状态映射都收（setProp 走同一套类型校验）
  const colJ = jsonOf(base([{ type: 'col', id: 'x', children: [] }]))
  const bgMap = { 'conn==lan': '#ffffff', 'conn==public': '#eeeeee', default: '#00000000' }
  const r1 = UI.setProp(colJ, 's.x', 'bg', bgMap)
  ok(r1.ok === true, 'col.bg 状态映射对象可写')
  eq(JSON.stringify(JSON.parse(r1.ok ? r1.json : colJ).root.children[0].bg), JSON.stringify(bgMap),
    'bg 映射原样写回（键顺序不变）')
  const h1 = r1.ok ? renderOf(JSON.parse(r1.json)) : ''
  ok(tag(h1, 's.x').indexOf('background:#00000000') >= 0, '写进 spec 后静态渲染取 default（#00000000）')
  const r2 = UI.setProp(colJ, 's.x', 'bg', 'accent')
  ok(r2.ok === true && tag(renderOf(JSON.parse(r2.json)), 's.x').indexOf('background:' + ACCENT) >= 0,
    'bg 静态值仍然可写可渲染（老行为不变）')
  const btnJ = jsonOf(base([{ type: 'button', id: 'x', text: 'B' }]))
  ok(UI.setProp(btnJ, 's.x', 'fg', { 'conn==lan': '#fff', default: '#eee' }).ok === true, 'fg 状态映射可写')
  ok(UI.setProp(btnJ, 's.x', 'color', { 'conn==lan': '#fff', default: '#abc' }).ok === true, 'color 状态映射可写')
  const shadowMap = UI.setProp(jsonOf(base([{ type: 'card', id: 'x' }])), 's.x', 'shadow', { 'conn==lan': 'lg', default: 'sm' })
  ok(shadowMap.ok === true && tag(renderOf(JSON.parse(shadowMap.json)), 's.x')
    .indexOf('box-shadow:0 1px 2px rgba(16,24,40,.06)') >= 0, 'shadow 状态映射可写且静态取 default')
  const opMap = UI.setProp(colJ, 's.x', 'opacity', { 'conn==lan': 1, default: 0.5 })
  ok(opMap.ok === true && tag(renderOf(JSON.parse(opMap.json)), 's.x').indexOf('opacity:.5') >= 0,
    'opacity 状态映射可写且静态取 default')
  // 2) 取值范围 / 类型：对象里的值也按字段类型校验
  reject('col', 'bg', { 'conn=lan': '#fff' }, null, 'conn=lan')
  reject('col', 'bg', { conn: 'lan' }, null, 'conn')
  reject('col', 'bg', { default: 123 }, null, 'bg.default')
  reject('col', 'bg', {}, null, 'bg')
  reject('col', 'bg', { default: { default: '#fff' } }, null, 'bg.default')
  reject('col', 'opacity', { default: 1.5 }, null, 'opacity.default')
  reject('col', 'opacity', { default: 'abc' }, null, 'opacity.default')
  reject('col', 'shadow', { default: 'xxl' }, null, 'shadow.default')
  reject('col', 'shadow', { default: { bg: 'x' } }, null, 'shadow.default')
  reject('text', 'color', { 'conn==lan': 123 }, null, 'color')
}
{
  // 3) button 补齐六字段：fontSize / fontWeight / letterSpacing / lineHeight / writingMode / color
  const btnJ = jsonOf(base([{ type: 'button', id: 'x', text: 'B' }]))
  const f1 = UI.setProp(btnJ, 's.x', 'fontSize', 18)
  ok(f1.ok === true && openTag(renderOf(JSON.parse(f1.json)), 's.x').indexOf('font-size:18px') >= 0,
    'button.fontSize 可写并渲染')
  const f2 = UI.setProp(btnJ, 's.x', 'fontWeight', 800)
  ok(f2.ok === true && openTag(renderOf(JSON.parse(f2.json)), 's.x').indexOf('font-weight:800') >= 0,
    'button.fontWeight 可写并渲染')
  const f3 = UI.setProp(btnJ, 's.x', 'letterSpacing', 2)
  ok(f3.ok === true && openTag(renderOf(JSON.parse(f3.json)), 's.x').indexOf('letter-spacing:2px') >= 0,
    'button.letterSpacing 可写并渲染')
  const f4 = UI.setProp(btnJ, 's.x', 'lineHeight', 1.6)
  ok(f4.ok === true && openTag(renderOf(JSON.parse(f4.json)), 's.x').indexOf('line-height:1.6') >= 0,
    'button.lineHeight 可写并渲染')
  const f5 = UI.setProp(btnJ, 's.x', 'writingMode', 'vertical')
  ok(f5.ok === true && openTag(renderOf(JSON.parse(f5.json)), 's.x').indexOf('writing-mode:vertical-rl') >= 0,
    'button.writingMode 可写并渲染')
  const f6 = UI.setProp(btnJ, 's.x', 'color', '#abcdef')
  ok(f6.ok === true && JSON.parse(f6.json).root.children[0].color === '#abcdef',
    'button.color 可写（fg 的别名）')
  ok(f6.ok === true && openTag(renderOf(JSON.parse(f6.json)), 's.x').indexOf('color:#abcdef') >= 0,
    'button.color 渲染成文字色')
  const withFg = jsonOf(base([{ type: 'button', id: 'x', text: 'B', fg: '#123456' }]))
  const win = UI.setProp(withFg, 's.x', 'color', '#abcdef')
  ok(win.ok === true && openTag(renderOf(JSON.parse(win.json)), 's.x').indexOf('color:#abcdef') >= 0 &&
    openTag(renderOf(JSON.parse(win.json)), 's.x').indexOf('#123456') < 0,
    'color 与 fg 同时存在 → color 优先')
  // 非法值仍然点名
  const badFs = UI.setProp(btnJ, 's.x', 'fontSize', 'abc')
  ok(badFs.ok === false && String(badFs.error || '').indexOf('fontSize') >= 0, 'button.fontSize 非数字 → 拒绝并点名')
  const badWm = UI.setProp(btnJ, 's.x', 'writingMode', 'diagonal')
  ok(badWm.ok === false && String(badWm.error || '').indexOf('writingMode') >= 0, 'button.writingMode 非法 → 拒绝并点名')
}
{
  // 4) borderRadius = radius 的全局别名（radius 优先；只在支持 radius 的控件上收）
  const colJ = jsonOf(base([{ type: 'col', id: 'x', children: [] }]))
  const br = UI.setProp(colJ, 's.x', 'borderRadius', 14)
  ok(br.ok === true && JSON.parse(br.json).root.children[0].borderRadius === 14, 'col.borderRadius 可写')
  ok(br.ok === true && tag(renderOf(JSON.parse(br.json)), 's.x').indexOf('border-radius:14px') >= 0,
    'borderRadius 渲染成 border-radius')
  const both = UI.setProp(jsonOf(base([{ type: 'col', id: 'x', radius: 6, children: [] }])), 's.x', 'borderRadius', 20)
  ok(both.ok === true, 'radius 与 borderRadius 可同时写')
  const bothHtml = both.ok ? renderOf(JSON.parse(both.json)) : ''
  ok(tag(bothHtml, 's.x').indexOf('border-radius:6px') >= 0 && tag(bothHtml, 's.x').indexOf('border-radius:20px') < 0,
    '同时存在 → radius 优先')
  ;['button', 'image', 'badge', 'frame'].forEach(function (t) {
    const spec = mk(t)
    const r = UI.setProp(jsonOf(spec), 's.x', 'borderRadius', 9)
    ok(r.ok === true && tag(renderOf(JSON.parse(r.ok ? r.json : jsonOf(spec))), 's.x').indexOf('border-radius:9px') >= 0,
      t + '.borderRadius 可写并渲染')
  })
  reject('text', 'borderRadius', 8, null, 'borderRadius')
  reject('input', 'borderRadius', 8, null, 'borderRadius')
  reject('col', 'borderRadius', 'abc', null, 'borderRadius')
  reject('col', 'borderRadius', -2, null, 'borderRadius')
}
{
  // 5) active.lift 与 hover 对齐（--ui-ac-tf）
  const btnJ = jsonOf(base([{ type: 'button', id: 'x', text: 'B' }]))
  const ac = UI.setProp(btnJ, 's.x', 'active', { bg: '#123456', color: '#ffffff', lift: 2 })
  ok(ac.ok === true, 'active 收 lift（与 hover 对齐，契约 §2.3）')
  const acHtml = ac.ok ? renderOf(JSON.parse(ac.json)) : ''
  ok(openTag(acHtml, 's.x').indexOf('--ui-ac-tf:translateY(-2px)') >= 0, 'active.lift → --ui-ac-tf:translateY(-2px)')
  ok(openTag(acHtml, 's.x').indexOf('--ui-ac-bg:#123456') >= 0, 'active.bg 仍照旧（--ui-ac-bg）')
  const liftOnly = UI.setProp(btnJ, 's.x', 'active', { lift: 0 })
  ok(liftOnly.ok === true && openTag(renderOf(JSON.parse(liftOnly.json)), 's.x').indexOf('--ui-ac-tf:translateY(-0px)') >= 0,
    'active 只写 lift 也输出标记 + --ui-ac-tf（0 也照写）')
  const badLift = UI.setProp(btnJ, 's.x', 'active', { lift: 'up' })
  ok(badLift.ok === false && String(badLift.error || '').indexOf('active.lift') >= 0,
    'active.lift 非数字 → 拒绝并点名')
}
{
  // 6) 公开表：别名 / 条件样式字段都进了白名单（面板能看到的字段表同源）
  ok(UI.version >= 7, '渲染器版本号已到 v7（API 只增不减）')
  ok(!!UI.EDITABLE.borderRadius, 'EDITABLE 收下 borderRadius（别名，任何支持 radius 的控件可写）')
  ok(UI.FIELDS_BY_TYPE.button.color === 1 && UI.FIELDS_BY_TYPE.button.borderRadius === 1,
    'FIELDS_BY_TYPE.button 收下 color / borderRadius')
  ok(UI.FIELDS_BY_TYPE.col.borderRadius === 1 && UI.FIELDS_BY_TYPE.frame.borderRadius === 1,
    'col / frame 白名单收下 borderRadius')
  const btnSpecs = (UI.FIELD_SPECS.button || []).map(function (f) { return f.key })
  ok(['fontSize', 'fontWeight', 'letterSpacing', 'lineHeight', 'writingMode', 'color'].every(function (k) {
    return btnSpecs.indexOf(k) >= 0
  }), 'FIELD_SPECS.button 列出 button 补齐的六个字段')
}

// ── ⑭ v8 文字下划线 + badge.fontSize / divider.borderWidth 别名 ─────────
//    docs/UI-V2-FIELDS-V8.md §1/§3：下划线四件套只对 text；
//    textDecoration 优先于 underline；badge.fontSize 优先于 size；divider.thickness 优先于 borderWidth。
console.log('\n  ── ⑭ v8：文字下划线（textDecoration 优先）+ badge / divider 别名 ──')
{
  // 1) text 四件套：setProp 可写 → 渲染出对应 CSS
  const textJ = jsonOf(base([{ type: 'text', id: 'x', text: 'T' }]))
  const ul = UI.setProp(textJ, 's.x', 'underline', true)
  ok(ul.ok === true && JSON.parse(ul.json).root.children[0].underline === true, 'text.underline 可写')
  ok(ul.ok === true && openTag(renderOf(JSON.parse(ul.json)), 's.x').indexOf('text-decoration:underline') >= 0,
    'text.underline 渲染成 text-decoration:underline')
  const deco = UI.setProp(textJ, 's.x', 'textDecoration', 'line-through')
  ok(deco.ok === true && openTag(renderOf(JSON.parse(deco.json)), 's.x').indexOf('text-decoration:line-through') >= 0,
    'text.textDecoration 渲染成 text-decoration:line-through')
  const ucolor = UI.setProp(textJ, 's.x', 'underlineColor', '#cfd4da')
  ok(ucolor.ok === true && openTag(renderOf(JSON.parse(ucolor.json)), 's.x')
    .indexOf('text-decoration-color:#cfd4da') >= 0, 'text.underlineColor 渲染成 text-decoration-color')
  const uthick = UI.setProp(textJ, 's.x', 'underlineThickness', 2)
  ok(uthick.ok === true && openTag(renderOf(JSON.parse(uthick.json)), 's.x')
    .indexOf('text-decoration-thickness:2px') >= 0, 'text.underlineThickness 渲染成 px 厚度')
  // textDecoration 优先于 underline 别名（契约 §1）
  const both = UI.setProp(jsonOf(base([{ type: 'text', id: 'x', text: 'T', underline: true }])),
    's.x', 'textDecoration', 'line-through')
  const bothTag = both.ok ? openTag(renderOf(JSON.parse(both.json)), 's.x') : ''
  ok(both.ok === true && bothTag.indexOf('text-decoration:line-through') >= 0 &&
    bothTag.indexOf('text-decoration:underline') < 0, 'underline 与 textDecoration 并存 → textDecoration 优先')
  // 类型 / 范围非法值：明确报错并点名
  reject('text', 'underline', 'yes', null, 'underline')
  reject('text', 'textDecoration', 123, null, 'textDecoration')
  reject('text', 'underlineColor', 123, null, 'underlineColor')
  reject('text', 'underlineThickness', -1, null, 'underlineThickness')
  // 只对 text 生效：其它类型写了 → 明确拒绝（不是静默接受）
  reject('button', 'underline', true, null, 'underline')
  reject('badge', 'underlineColor', '#fff', null, 'underlineColor')
}
{
  // 2) badge.fontSize：与 size 等价（fontSize 优先）
  const badgeJ = jsonOf(mk('badge'))
  const r = UI.setProp(badgeJ, 's.x', 'fontSize', 20)
  ok(r.ok === true && JSON.parse(r.json).root.children[0].fontSize === 20, 'badge.fontSize 可写')
  ok(r.ok === true && tag(renderOf(JSON.parse(r.json)), 's.x').indexOf('height:20px') >= 0,
    'badge.fontSize=20 → 高 20px（与 size 同义）')
  const both = UI.setProp(jsonOf(base([{ type: 'badge', id: 'x', text: 'N', size: 12 }])), 's.x', 'fontSize', 18)
  const bothTag = both.ok ? tag(renderOf(JSON.parse(both.json)), 's.x') : ''
  ok(both.ok === true && bothTag.indexOf('height:18px') >= 0 && bothTag.indexOf('height:12px') < 0,
    'badge size 与 fontSize 并存 → fontSize 优先')
  reject('badge', 'fontSize', 0, null, 'fontSize')
  reject('badge', 'fontSize', 'abc', null, 'fontSize')
}
{
  // 3) divider.borderWidth：与 thickness 等价（thickness 优先）
  const divJ = jsonOf(mk('divider'))
  const r = UI.setProp(divJ, 's.x', 'borderWidth', 2)
  ok(r.ok === true && JSON.parse(r.json).root.children[0].borderWidth === 2, 'divider.borderWidth 可写')
  ok(r.ok === true && tag(renderOf(JSON.parse(r.json)), 's.x').indexOf('height:2px') >= 0,
    'divider.borderWidth=2 → height:2px（与 thickness 同义）')
  const both = UI.setProp(jsonOf(base([{ type: 'divider', id: 'x', thickness: 2 }])), 's.x', 'borderWidth', 5)
  const bothTag = both.ok ? tag(renderOf(JSON.parse(both.json)), 's.x') : ''
  ok(both.ok === true && bothTag.indexOf('height:2px') >= 0 && bothTag.indexOf('height:5px') < 0,
    'divider thickness 与 borderWidth 并存 → thickness 优先')
  reject('divider', 'borderWidth', -1, null, 'borderWidth')
  reject('divider', 'borderWidth', 'abc', null, 'borderWidth')
}
{
  // 4) 公开表 + 版本
  ok(UI.version >= 8, '渲染器版本号已到 v8（API 只增不减）')
  const DECOS = ['underline', 'textDecoration', 'underlineColor', 'underlineThickness']
  ok(DECOS.every(function (k) { return UI.FIELDS_BY_TYPE.text[k] === 1 }),
    'FIELDS_BY_TYPE.text 收下四个下划线字段')
  ok(DECOS.every(function (k) { return !!UI.EDITABLE[k] }),
    'EDITABLE 收下四个下划线字段（面板可写）')
  ok(UI.FIELDS_BY_TYPE.badge.fontSize === 1 && UI.FIELDS_BY_TYPE.divider.borderWidth === 1,
    'FIELDS_BY_TYPE 收下 badge.fontSize / divider.borderWidth（别名）')
  const textSpecs = (UI.FIELD_SPECS.text || []).map(function (f) { return f.key })
  ok(DECOS.every(function (k) { return textSpecs.indexOf(k) >= 0 }),
    'FIELD_SPECS.text 列出四个下划线字段（面板能显示）')
}

console.log('\n  ────────────────────────────────────────')
console.log('    契约字段 + 整屏属性：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
