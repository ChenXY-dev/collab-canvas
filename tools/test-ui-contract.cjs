// 第 11 份测试：契约字段（B-12 / B-13）—— 2026-11-21 补的回归锁
//   锁住 docs/BUG-BACKLOG.md 里的两条：
//     B-12  free / x / y / w / h 是旧自由定位的死代码，但面板仍能写 → 必须删干净 + setProp 明确拒绝
//     B-13  契约 §2 的 platform / size 必填项只给**警告**（不把老文档判死）；
//           image.src / image.alt / input.multiline / badge.size 必须真的渲染出来
//   node tools/test-ui-contract.cjs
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

console.log('\n══ UI 话布 · 契约字段（B-12 / B-13）══')

function html(spec) { return UI.renderScreen(spec, { scale: 1 }).html }
// 取某个 data-ui-path 对应元素的起始标签（[^>]* 只到标签结尾，不含内层）
function tag(spec, p) {
  const r = UI.renderScreen(spec, { scale: 1 })
  const re = new RegExp('data-ui-path="' + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"[^>]*')
  const hit = r.html.match(re)
  return hit ? hit[0] : ''
}
function specWith(children) {
  return { screen: 's', platform: 'web', size: [400, 900], root: { type: 'col', children: children } }
}
// 改前 parseSpec 还没有 warnings：先兜成 []，让每一条断言都自己报红（不中途抛 TypeError）
function warns(p) { return Array.isArray(p && p.warnings) ? p.warnings : [] }

// ── ① parseSpec：platform / size 缺 → 警告级，不判死 ───────────────
const full = UI.parseSpec(JSON.stringify({ screen: 'a', platform: 'web', size: [400, 900], root: { type: 'col' } }))
eq(full.ok, true, '字段齐全 → ok')
ok(Array.isArray(full.warnings), 'parseSpec 返回 warnings 数组')
eq(warns(full).length, 0, '字段齐全 → warnings 为空')

const noPlat = UI.parseSpec(JSON.stringify({ screen: 'a', size: [400, 900], root: { type: 'col' } }))
eq(noPlat.ok, true, '缺 platform → ok 仍为 true（警告级，不判死）')
ok(warns(noPlat).some(function (w) { return w.indexOf('platform') >= 0 }), '缺 platform → warnings 点名 platform')
ok(warns(noPlat).every(function (w) { return w.indexOf('size') < 0 }), '缺 platform → 不误报 size')

const noSize = UI.parseSpec(JSON.stringify({ screen: 'a', platform: 'web', root: { type: 'col' } }))
eq(noSize.ok, true, '缺 size → ok 仍为 true')
ok(warns(noSize).some(function (w) { return w.indexOf('size') >= 0 }), '缺 size → warnings 点名 size')
ok(warns(noSize).every(function (w) { return w.indexOf('platform') < 0 }), '缺 size → 不误报 platform')

const neither = UI.parseSpec(JSON.stringify({ screen: 'a', root: { type: 'col' } }))
eq(neither.ok, true, '只有 screen+root 的老文档 → 仍 ok（不能被判死）')
eq(warns(neither).length, 2, '缺 platform+size → 两条警告')
const joined = warns(neither).join('；')
ok(joined.indexOf('platform') >= 0 && joined.indexOf('size') >= 0, '两条警告分别点名 platform / size')

// ── ② image：src / alt 渲染，无 src 仍是灰底占位 ─────────────────
const imgSpec = specWith([{ type: 'image', id: 'pic', src: 'https://example.com/a.png', alt: '封面', ratio: 2 }])
const imgHtml = html(imgSpec)
ok(imgHtml.indexOf('<img') >= 0, 'image 带 src → 渲染出 <img>')
ok(imgHtml.indexOf('src="https://example.com/a.png"') >= 0, 'image.src 进入 <img src>')
ok(imgHtml.indexOf('alt="封面"') >= 0, 'image.alt 进入 <img alt>')
ok(tag(imgSpec, 's.pic').indexOf('aspect-ratio:2') >= 0, 'image.ratio 仍生效（src 不影响比例）')

const phSpec = specWith([{ type: 'image', id: 'ph', ratio: 1.6 }])
const phHtml = html(phSpec)
ok(phHtml.indexOf('<img') < 0, 'image 没有 src → 不出现 <img>')
ok(tag(phSpec, 's.ph').indexOf('aspect-ratio:1.6') >= 0, '没有 src → 仍保留比例')
ok(tag(phSpec, 's.ph').indexOf('background:var(--dsw-alias-bg-layer-1,#f7f8fa)') >= 0, '没有 src → 仍是灰底占位')

// ── ③ input：multiline 渲染成 3 行高文本域外观 ───────────────────
const oneHtml = html(specWith([{ type: 'input', id: 'nick', label: '昵称' }]))
const multiSpec = specWith([{ type: 'input', id: 'bio', label: '简介', multiline: true }])
const multiHtml = html(multiSpec)
const multiTag = tag(multiSpec, 's.bio')
ok(multiTag.length > 0, 'multiline input 渲染出来')
ok(multiTag.indexOf('data-ui-multiline="true"') >= 0, 'input.multiline → 带 data-ui-multiline 标记')
ok(multiHtml.indexOf('min-height:72px') >= 0, 'multiline → 3 行高（72px）')
ok(oneHtml.indexOf('data-ui-multiline') < 0, '单行 input 不带 multiline 标记')
ok(oneHtml.indexOf('min-height:72px') < 0, '单行 input 不是 3 行高')

// ── ④ badge：size 数字 → 尺寸/字号/圆角按比例 ─────────────────────
const bSpec = specWith([{ type: 'badge', id: 'b', text: 'NEW', size: 20 }])
const bTag = tag(bSpec, 's.b')
ok(bTag.indexOf('height:20px') >= 0, 'badge.size=20 → 高 20px')
ok(bTag.indexOf('font-size:11px') >= 0, 'badge.size=20 → 字号按比例（11px）')
ok(bTag.indexOf('border-radius:10px') >= 0, 'badge.size=20 → 圆角按比例（10px）')

const bDefault = tag(specWith([{ type: 'badge', id: 'b0', text: 'NEW' }]), 's.b0')
ok(bDefault.indexOf('padding:1px 6px') >= 0, 'badge 不带 size → 保持默认外观')
ok(bDefault.indexOf('height:20px') < 0, 'badge 不带 size → 不写死高度')

// ── ⑤ EDITABLE：新字段可改；free/x/y/w/h 明确拒绝 ────────────────
const json = JSON.stringify({
  screen: 's', platform: 'web', size: [400, 900],
  root: {
    type: 'col', children: [
      { type: 'image', id: 'pic', ratio: 1.6 },
      { type: 'text', id: 't', text: 'T' },
      { type: 'input', id: 'bio', label: '简介' },
      { type: 'badge', id: 'b', text: 'N' }
    ]
  }
}, null, 2)

const addSrc = UI.setProp(json, 's.pic', 'src', 'https://example.com/b.png')
eq(addSrc.ok, true, 'setProp image.src 成功（已进白名单）')
const addSrcNode = addSrc.ok ? JSON.parse(addSrc.json).root.children[0] : null
eq(addSrcNode && addSrcNode.src, 'https://example.com/b.png', 'src 写进 JSON')
eq(UI.setProp(json, 's.pic', 'alt', '图').ok, true, 'setProp image.alt 成功')
eq(UI.setProp(json, 's.pic', 'ratio', 2).ok, true, 'setProp image.ratio 成功')
eq(UI.setProp(json, 's.bio', 'multiline', true).ok, true, 'setProp input.multiline 成功')
eq(UI.setProp(json, 's.b', 'size', 20).ok, true, 'setProp badge.size 成功')

;['free', 'x', 'y', 'w', 'h'].forEach(function (k) {
  const r = UI.setProp(json, 's.t', k, k === 'free' ? true : 10)
  eq(r.ok, false, 'setProp ' + k + ' 是死代码字段 → 失败（不再"写了没效果"）')
})
ok(!UI.EDITABLE.free && !UI.EDITABLE.x && !UI.EDITABLE.y && !UI.EDITABLE.w && !UI.EDITABLE.h,
  'EDITABLE 移除 free / x / y / w / h')
ok(!!UI.EDITABLE.pin, 'EDITABLE 保留 pin')
const freeErr = UI.setProp(json, 's.t', 'free', true)
ok(/pin/.test(freeErr.error || ''), '废弃字段的报错指向 pin（说清替代方案）')

// ── ⑥ B-12 源码级：死分支 / __FREE_ON__ 必须删干净 ───────────────
ok(src.indexOf('__FREE_ON__') < 0, '源码里不再有 __FREE_ON__（死分支已删）')
ok(!/node\.free\b/.test(src), '渲染器不再读 node.free')

console.log('\n  ────────────────────────')
console.log('    契约字段：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
