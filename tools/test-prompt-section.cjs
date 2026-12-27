// ════════════════════════════════════════════════════════════════
//  守卫：prompt section 必须能被 DSH 0.3 正常装配
//
//  背景（2026-12-13，P0）：DSH 升到 0.3.0-rc.1 后，插件一开就「本轮运行失败」：
//    TypeError: Cannot read properties of undefined (reading 'length')
//  根因：DSH 0.3 的 prompt section 用 **name** 作唯一标识
//    （dsh-system-prompt 的 assertDistinctSections 会读 section.name.length），
//    我们当时还是 0.2.x 的写法 { id, title } → name 是 undefined → 每轮装配必抛。
//
//  这份测试不连宿主：把 08-prompt.js 当成一段代码在沙箱里跑，
//  用假的 ctx 抓住它注册的对象，然后**照 DSH 0.3 的规则**检查它。
// ════════════════════════════════════════════════════════════════
const fs = require('fs')
const path = require('path')
const ROOT = path.join(__dirname, '..')
const rd = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

let pass = 0, fail = 0
function ok(c, m) { if (c) { pass++; console.log('  ✓ ' + m) } else { fail++; console.log('  ✗ ' + m) } }

console.log('\n══ prompt section 与 DSH 0.3 的兼容性 ══')

const src = rd('src/features/doc-canvas/08-prompt.js')

// ── ① 源码层面：不许再用 id / title 当标识 ────────────────────
const code = src.split(/\r?\n/).filter(function (l) {
  const t = l.trim()
  return t.indexOf('//') !== 0
}).join('\n')
ok(/name:\s*'[^']+'/.test(code), '源码里用 name: 注册 prompt section')
ok(!/^[^/]*\bid:\s*'collab-canvas-usage'/m.test(code), '不再用 id: collab-canvas-usage（0.3 不认，且会让 name 缺省）')
ok(!/\btitle:\s*'/.test(code), '不再传 title（0.3 的 PromptSection 没有这个字段）')

// ── ② 行为层面：真跑一遍，抓住注册对象，按 0.3 的规则校验 ────
const captured = { sections: [], contexts: [] }
const fakeSp = {
  section(arg) { captured.sections.push(arg); return function () {} },
  context(arg) { captured.contexts.push(arg); return function () {} },
  assemble() { return { sections: [], contexts: [], variables: {} } },
}
const fakeCtx = {
  get(name) { return name === 'systemPrompt' ? fakeSp : undefined },
  inject(_deps, fn) { if (typeof fn === 'function') fn() },
  on() {}, effect() {},
}

let threw = null
try {
  // eslint-disable-next-line no-new-func
  new Function('ctx', src)(fakeCtx)
} catch (e) { threw = e }
ok(!threw, '在假 ctx 里执行 08-prompt.js 不抛错' + (threw ? '（' + threw.message + '）' : ''))
ok(captured.sections.length === 1, '注册了恰好 1 个 prompt section（实际 ' + captured.sections.length + '）')

const sec = captured.sections[0] || {}
// 这三条就是 DSH 0.3 assertDistinctSections / 渲染时会做的事
ok(typeof sec.name === 'string', 'section.name 是字符串（0.3 读它来去重与排序）')
ok(typeof sec.name === 'string' && sec.name.length > 0, 'section.name 非空 —— 否则就是 "Cannot read properties of undefined (reading \'length\')" 的成因')
ok(Number.isFinite(sec.order), 'section.order 是有限数字（0.3 注册时校验）')
ok(typeof sec.text === 'string' || typeof sec.text === 'function', 'section.text 是字符串或函数')
ok(typeof sec.text !== 'string' || sec.text.trim().length > 0, 'section.text 非空（空文本会白占一段 prompt）')

// 名字要与别的插件不撞：我们统一用 collab-canvas- 前缀
ok(typeof sec.name === 'string' && sec.name.indexOf('collab-canvas') === 0, 'section.name 带 collab-canvas 前缀，避免与内置 section 撞名')

// ── ③ 内容层面：指南里该有的关键点别丢 ──────────────────────
const text = typeof sec.text === 'string' ? sec.text : ''
ok(text.indexOf('canvas_') >= 0, '指南提到 canvas_* 工具组')
ok(text.indexOf('present') >= 0, '指南提到 present 可点入口')

console.log('\n  ' + (fail === 0 ? '✓ ' : '✗ ') + 'prompt section 兼容性：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail === 0 ? 0 : 1)
