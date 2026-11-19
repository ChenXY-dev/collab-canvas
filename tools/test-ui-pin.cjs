// 第 10 份测试：pin（自由定位）渲染 —— 2026-11-20 审计后补的回归锁
//   锁住三个曾经坏掉的行为：
//     ① 容器（col/row/card/list）的 pin 必须落在**容器自己**身上（曾经被子元素抢走）
//     ② cx + cy 同时存在时 transform 只能有一条（曾经两条互相覆盖 → 水平居中失效）
//     ③ 无 pin 的元素必须完全不受影响（严格回归）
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

console.log('\n══ UI 话布 · pin 自由定位渲染（审计回归）══')

// 取某个 data-ui-path 对应元素的起始标签
function tag(spec, p) {
  const r = UI.renderScreen(spec, { scale: 1 })
  const re = new RegExp('data-ui-path="' + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"[^>]*')
  const hit = r.html.match(re)
  return hit ? hit[0] : ''
}
// 统计整屏里有几个元素带 data-ui-free
function freeCount(spec) {
  const r = UI.renderScreen(spec, { scale: 1 })
  const m = r.html.match(/data-ui-free="pin"/g)
  return m ? m.length : 0
}
function transformCount(str) {
  const m = str.match(/transform:/g)
  return m ? m.length : 0
}

// ── ① 叶子控件：基本锚点 ───────────────────────────────
const leafSpec = {
  screen: 's', root: {
    type: 'col', children: [
      { type: 'text', id: 'a', text: 'A', pin: { left: 10, top: 20 } }
    ]
  }
}
const a = tag(leafSpec, 's.a')
ok(a.indexOf('position:absolute') >= 0, '叶子 pin → position:absolute')
ok(a.indexOf('left:10px') >= 0, '叶子 pin → left:10px')
ok(a.indexOf('top:20px') >= 0, '叶子 pin → top:20px')
ok(a.indexOf('data-ui-free="pin"') >= 0, '叶子 pin → data-ui-free="pin"')
eq(freeCount(leafSpec), 1, '整屏只有 1 个元素带 data-ui-free')

// ── ② 左右/上下双锚 = 拉伸 ─────────────────────────────
const stretchSpec = {
  screen: 's', root: {
    type: 'col', children: [
      { type: 'text', id: 'hx', text: 'H', pin: { left: 12, right: 12 } },
      { type: 'text', id: 'vy', text: 'V', pin: { top: 8, bottom: 8 } }
    ]
  }
}
const hx = tag(stretchSpec, 's.hx')
ok(hx.indexOf('left:12px') >= 0 && hx.indexOf('right:12px') >= 0, '左右双锚 → left + right 并存')
const vy = tag(stretchSpec, 's.vy')
ok(vy.indexOf('top:8px') >= 0 && vy.indexOf('bottom:8px') >= 0, '上下双锚 → top + bottom 并存')

// ── ③ 固定尺寸 ─────────────────────────────────────────
const fixSpec = {
  screen: 's', root: {
    type: 'col', children: [{ type: 'button', id: 'b', text: 'B', pin: { left: 4, top: 4, w: 200, h: 48 } }]
  }
}
const fb = tag(fixSpec, 's.b')
ok(fb.indexOf('width:200px') >= 0, '固定尺寸 → width:200px')
ok(fb.indexOf('height:48px') >= 0, '固定尺寸 → height:48px')

// ── ④ cx + cy：transform 只能一条（曾经两条互相覆盖）──
const midSpec = {
  screen: 's', root: {
    type: 'col', children: [{ type: 'text', id: 'm', text: 'M', pin: { cx: 0, cy: 0 } }]
  }
}
const m = tag(midSpec, 's.m')
eq(transformCount(m), 1, 'cx+cy → transform 恰好 1 条（不再互相覆盖）')
ok(m.indexOf('transform:translate(-50%,-50%)') >= 0, 'cx+cy → translate(-50%,-50%)')
ok(m.indexOf('left:calc(50% + 0px)') >= 0, 'cx → left:calc(50% + 0px)')
ok(m.indexOf('top:calc(50% + 0px)') >= 0, 'cy → top:calc(50% + 0px)')

const cxOnly = tag({ screen: 's', root: { type: 'col', children: [{ type: 'text', id: 'x', text: 'X', pin: { cx: 6 } }] } }, 's.x')
ok(cxOnly.indexOf('transform:translateX(-50%)') >= 0, '只有 cx → translateX(-50%)')
const cyOnly = tag({ screen: 's', root: { type: 'col', children: [{ type: 'text', id: 'y', text: 'Y', pin: { cy: 6 } }] } }, 's.y')
ok(cyOnly.indexOf('transform:translateY(-50%)') >= 0, '只有 cy → translateY(-50%)')
const noneT = tag({ screen: 's', root: { type: 'col', children: [{ type: 'text', id: 'n', text: 'N' }] } }, 's.n')
eq(transformCount(noneT), 0, '没有 cx/cy → 不出现 transform')

// ── ⑤ 容器 pin 必须落在容器自己身上（曾经被子元素抢走）──
const colSpec = {
  screen: 's', root: {
    type: 'col', id: 'box', pin: { left: 10, top: 20, w: 300 }, children: [{ type: 'text', id: 't1', text: 'a' }]
  }
}
// 注意：根节点的路径就是屏名（不含 root.id），所以这里是 's'
const boxTag = tag(colSpec, 's')
ok(boxTag.indexOf('position:absolute') >= 0, 'col 带 pin → 容器自己有 position:absolute')
ok(boxTag.indexOf('left:10px') >= 0, 'col 带 pin → 容器自己有 left:10px')
ok(boxTag.indexOf('width:300px') >= 0, 'col 带 pin → 容器自己有 width:300px')
ok(boxTag.indexOf('data-ui-free="pin"') >= 0, 'col 带 pin → 容器自己带 data-ui-free')
const childTag = tag(colSpec, 's.t1')
ok(childTag.indexOf('data-ui-free') < 0, 'col 的子元素不得带 data-ui-free')
ok(childTag.indexOf('left:10px') < 0, 'col 的子元素不得拿到父的 left:10px')
eq(freeCount(colSpec), 1, 'col 场景整屏只有 1 个 data-ui-free（就是容器自己）')

const cardSpec = {
  screen: 's', root: {
    type: 'col', children: [
      { type: 'card', id: 'c1', pin: { left: 12, top: 8, w: 200 }, children: [{ type: 'text', id: 'tx', text: 'x' }] }
    ]
  }
}
const cardTag = tag(cardSpec, 's.c1')
ok(cardTag.indexOf('data-ui-free="pin"') >= 0, 'card 带 pin → 卡片自己带 data-ui-free')
ok(cardTag.indexOf('left:12px') >= 0, 'card 带 pin → 卡片自己有 left:12px')
ok(tag(cardSpec, 's.c1.tx').indexOf('data-ui-free') < 0, 'card 的子元素不得带 data-ui-free')

const listSpec = {
  screen: 's', root: {
    type: 'col', children: [
      { type: 'list', id: 'l1', items: 3, template: { type: 'text', id: 'it', text: '{{i}}' }, pin: { left: 5, top: 5, w: 250 } }
    ]
  }
}
const listTag = tag(listSpec, 's.l1')
ok(listTag.indexOf('data-ui-free="pin"') >= 0, 'list 带 pin → 列表自己带 data-ui-free')
ok(listTag.indexOf('left:5px') >= 0, 'list 带 pin → 列表自己有 left:5px')
ok(tag(listSpec, 's.l1.items[0]').indexOf('data-ui-free') < 0, 'list 的 items[0] 不得带 data-ui-free')

// ── ⑥ 无 pin 严格回归 ─────────────────────────────────
const plainSpec = {
  screen: 's', root: {
    type: 'col', children: [
      { type: 'text', id: 'p1', text: 'A' },
      { type: 'button', id: 'p2', text: 'B' },
      { type: 'card', id: 'p3', children: [{ type: 'text', id: 'p4', text: 'C' }] }
    ]
  }
}
const plain = UI.renderScreen(plainSpec, { scale: 1 }).html
ok(plain.indexOf('data-ui-free') < 0, '无 pin 的整屏不出现 data-ui-free')
ok(plain.indexOf('translate(') < 0, '无 pin 的整屏不出现 translate 定位（frame 自身的 scale 不算）')

// ── ⑦ 属性完整保留（pin 不吞别的样式）────────────────
const keepSpec = {
  screen: 's', root: {
    type: 'col', children: [{ type: 'card', id: 'k', pad: 16, radius: 12, pin: { left: 0, top: 0 } }]
  }
}
const kTag = tag(keepSpec, 's.k')
ok(kTag.indexOf('padding:16px') >= 0, '带 pin 时 padding 仍在')
ok(kTag.indexOf('border-radius:12px') >= 0, '带 pin 时 border-radius 仍在')

console.log('\n  ────────────────────────')
console.log('    pin 渲染：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
