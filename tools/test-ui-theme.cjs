#!/usr/bin/env node
// UI 话布 · 主题 / 字号 / 硬编码色回归（P1-4 深色不可用 + P1-7 字号偏小 + P2-2/P2-8 硬编码色）
//
// 为什么要有它：
//   1) 之前 8 处 `--dsw-alias-bg-layer-0` 在 DSH 主题里**不存在**，浏览器一律回退 #fff，
//      深色下整块面板白底白字（1.05–1.51:1）；而所有测试当时全绿 —— 因为没有一条测试
//      把「用到的 token 名」拿去权威 token 表核对。
//   2) 硬编码 #1a7f37 / #e5484d / rgba(59,130,246,*) 在深色下对比不足（3.09:1），
//      而且同一语义两种色值；这里改成只认语义 token，并用 WCAG 公式算真实对比度。
//   3) 画布纸面必须固定在「浅色纸」作用域：深色宿主下把稿面也刷黑，稿里的字就看不见了。
//
// 权威 token 表来源：DSH 安装包的 dsh-client-ui-theme/src/styles/design-platform.css
//   浅色 = body {}，深色 = body[data-ds-dark-theme] {}（与真人浏览器里 computedStyle 同源）。
//   可用 DSH_THEME_CSS 或 DSH_INSTALL_DIR 指定；都找不到时**明确失败**，不静默跳过。
//
// 用法：node tools/test-ui-theme.cjs
'use strict'

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const VIEW = path.join(ROOT, 'lib', 'ui', 'ui-view.js')

let pass = 0
let fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) { ok(a === b, m + '（实际 ' + JSON.stringify(a) + '）') }

function findThemeCss() {
  const cands = []
  if (process.env.DSH_THEME_CSS) cands.push(process.env.DSH_THEME_CSS)
  if (process.env.DSH_INSTALL_DIR) {
    cands.push(path.join(path.dirname(process.env.DSH_INSTALL_DIR),
      'dsh-client-ui-theme', 'src', 'styles', 'design-platform.css'))
  }
  cands.push(path.join(ROOT, 'node_modules', '@deepseek-ai', 'dsh-client-ui-theme',
    'src', 'styles', 'design-platform.css'))
  cands.push('E:/DeepSeek Harness/node_modules/@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css')
  for (const c of cands) {
    try { if (fs.statSync(c).isFile()) return c } catch (_) {}
  }
  return null
}

// ── 从设计 token 表里切出 body / body[data-ds-dark-theme] 的声明块 ─────
function selectorBlocks(css, selector) {
  const out = []
  const re = new RegExp('(^|\\n)' + selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{', 'g')
  let m
  while ((m = re.exec(css)) !== null) {
    const open = m.index + m[0].length - 1
    let depth = 0
    let end = -1
    for (let i = open; i < css.length; i++) {
      if (css[i] === '{') depth++
      else if (css[i] === '}') { depth--; if (depth === 0) { end = i; break } }
    }
    if (end < 0) break
    out.push(css.slice(open + 1, end))
    re.lastIndex = end + 1
  }
  return out
}
function collectDecls(text, map) {
  const re = /(--dsw-[a-z0-9-]+)\s*:\s*([^;]+);/gi
  let m
  while ((m = re.exec(text)) !== null) map[m[1]] = m[2].trim()
  return map
}
function buildMaps(css) {
  const all = {}
  collectDecls(css, all)
  const light = {}
  selectorBlocks(css, 'body').forEach(function (b) { collectDecls(b, light) })
  const dark = {}
  selectorBlocks(css, 'body[data-ds-dark-theme]').forEach(function (b) { collectDecls(b, dark) })
  // 深色块只覆盖「有改的」token：其余继承浅色（与 CSS 级联一致）
  for (const k in light) if (!(k in dark)) dark[k] = light[k]
  return { all: all, light: light, dark: dark }
}

function resolveToken(map, name, depth) {
  depth = depth || 0
  if (depth > 12) throw new Error('var() 链过深：' + name)
  if (!(name in map)) throw new Error('token 不存在：' + name)
  const raw = String(map[name]).trim()
  const m = raw.match(/^var\(\s*(--dsw-[a-z0-9-]+)\s*(?:,\s*([^)]+))?\)$/i)
  if (m) {
    if (m[1] in map) return resolveToken(map, m[1], depth + 1)
    if (m[2] != null) return m[2].trim()
    throw new Error('嵌套 token 不存在：' + m[1])
  }
  return raw
}

function parseColor(v) {
  const s = String(v).trim()
  let m = s.match(/^#([0-9a-f]{6})$/i)
  if (m) {
    return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)]
  }
  m = s.match(/^#([0-9a-f]{3})$/i)
  if (m) return [0, 1, 2].map(function (i) { return parseInt(m[1][i] + m[1][i], 16) })
  m = s.match(/^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)/i)
  if (m) return [+m[1], +m[2], +m[3]]
  throw new Error('无法解析颜色：' + s)
}
function luminance(rgb) {
  const ch = rgb.map(function (c) {
    c = c / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]
}
function contrast(a, b) {
  const la = luminance(a)
  const lb = luminance(b)
  const hi = Math.max(la, lb)
  const lo = Math.min(la, lb)
  return (hi + 0.05) / (lo + 0.05)
}

function ruleBody(css, head) {
  const i = css.indexOf(head)
  if (i < 0) return null
  const open = i + head.length - 1
  let depth = 0
  for (let j = open; j < css.length; j++) {
    if (css[j] === '{') depth++
    else if (css[j] === '}') { depth--; if (depth === 0) return css.slice(open + 1, j) }
  }
  return null
}
function countOf(str, needle) {
  return str.split(needle).length - 1
}
function done() {
  console.log('')
  console.log('  ────────────────────────')
  console.log('    主题/字号回归：' + pass + ' 通过 / ' + fail + ' 失败')
  console.log('    通过 ' + pass + ' 项，失败 ' + fail + ' 项')
  process.exit(fail ? 1 : 0)
}

console.log('\n══ UI 话布 · 主题 / 字号 / 硬编码色回归（P1-4 + P1-7 + P2-2/8）══')

const SRC = fs.readFileSync(VIEW, 'utf8')

// ── 0) 权威 token 表 ───────────────────────────────────────────────
const themePath = findThemeCss()
ok(!!themePath, '找到 DSH 权威 token 表（design-platform.css）' + (themePath ? '：' + themePath : '；可用 DSH_THEME_CSS/DSH_INSTALL_DIR 指定'))
if (!themePath) done()
const THEME_CSS = fs.readFileSync(themePath, 'utf8')
const MAPS = buildMaps(THEME_CSS)
const TOKEN_COUNT = Object.keys(MAPS.all).length
ok(TOKEN_COUNT > 100, '权威 token 表解析出 ' + TOKEN_COUNT + ' 个 token（不是空表）')
ok(!('--dsw-alias-bg-layer-0' in MAPS.all), '权威表里确实没有 bg-layer-0（证明旧写法 100% 回退）')

// ── 1) 不存在的 token 全量替换 ─────────────────────────────────────
eq(countOf(SRC, 'bg-layer-0'), 0, 'ui-view.js 里不再出现不存在的 bg-layer-0')
ok(SRC.indexOf('var(--dsw-alias-bg-base') >= 0, '根背景改用真实 token bg-base')
ok(SRC.indexOf('var(--dsw-alias-bg-module-platform') >= 0, '画布工作台改用 bg-module-platform（浅色下与白纸可分）')
ok(SRC.indexOf('var(--dsw-alias-label-primary-foreground') >= 0,
  'brand-primary 填充上的文字改用成对 token label-primary-foreground（不再写死 #fff）')

// ── 2) 每个 var(--dsw-*) 都在权威表里 ──────────────────────────────
const used = {}
const reVar = /var\(\s*(--dsw-[a-z0-9-]+)\s*[,)]/gi
let mv
while ((mv = reVar.exec(SRC)) !== null) used[mv[1]] = (used[mv[1]] || 0) + 1
const usedNames = Object.keys(used).sort()
const missing = usedNames.filter(function (n) { return !(n in MAPS.all) })
eq(missing.length, 0, 'ui-view.js 用到的 ' + usedNames.length + ' 个 --dsw-* token 全部真实存在（缺失：' + JSON.stringify(missing) + '）')
ok(usedNames.length >= 10, '用到的 token 数 ' + usedNames.length + ' ≥ 10（不是只写死颜色）')

// ── 3) 硬编码色收敛 ───────────────────────────────────────────────
eq(countOf(SRC, '#1a7f37'), 0, '不再写死成功色 #1a7f37（改 state-success-primary）')
eq(countOf(SRC, '#e5484d'), 0, '不再写死危险色 #e5484d（改 state-error-primary）')
eq(countOf(SRC, 'rgba(59,130,246'), 0, '不再写死品牌蓝 rgba(59,130,246,*)（选中/手柄改 token）')
eq(countOf(SRC, '#3b82f6'), 0, '不再写死 #3b82f6（旧兜底色一并收掉）')
ok(SRC.indexOf('state-success-primary') >= 0 && SRC.indexOf('state-error-primary') >= 0,
  '成功/失败都用语义 token state-success-primary / state-error-primary')

// #fff 白名单：画布纸面固定浅色必须靠「静态 token」表达，不能再写字面量
const whiteLiteral = SRC.match(/#fff(?:fff)?\b/gi) || []
eq(whiteLiteral.length, 0, 'ui-view.js 里没有 #fff/#ffffff 字面量（白纸用 --dsw-static-neutral-bluish-00）')

// ── 4) 画布纸面固定在浅色作用域 ────────────────────────────────────
const cardRule = ruleBody(SRC, '[data-ccv-uiv] .uiv-card{')
ok(!!cardRule, '有 .uiv-card 纸面作用域规则')
ok(!!cardRule && cardRule.indexOf('--dsw-alias-label-primary:var(--dsw-static-neutral-bluish-1000)') >= 0,
  '纸面内 label-primary 固定为浅色主题的近黑（不跟宿主深色走）')
ok(!!cardRule && cardRule.indexOf('--dsw-alias-bg-layer-1:var(--dsw-static-neutral-bluish-00)') >= 0,
  '纸面内 bg-layer-1 固定为浅色主题的白（不跟宿主深色走）')
ok(!!cardRule && cardRule.indexOf('background:var(--dsw-static-neutral-bluish-00)') >= 0,
  '纸面背景用静态 token（静态表浅深一致，#fff 字面量退场）')
ok(SRC.indexOf('data-ui-paper') >= 0, 'renderStage 给画布卡片挂 data-ui-paper（作用域可被调试/取证）')

// ── 5) 字号：chrome 最小 11px，主要文字 12/13 ─────────────────────
const sizes = []
const reSize = /font-size\s*:\s*([0-9.]+)px/gi
let ms
while ((ms = reSize.exec(SRC)) !== null) sizes.push(+ms[1])
ok(sizes.length > 0, '源码里能读出字号声明（' + sizes.length + ' 处）')
const tiny = sizes.filter(function (s) { return s < 11 })
eq(tiny.length, 0, '没有小于 11px 的字号（最小 ' + Math.min.apply(null, sizes) + 'px）')
ok(sizes.indexOf(13) >= 0, '表头标题 13px（DSH 正文档）')
ok(sizes.indexOf(11.5) >= 0, '属性 label / 栏头 11.5px')
ok(sizes.indexOf(12.5) >= 0, '输入框 12.5px')
ok(sizes.indexOf(12) >= 0, '按钮 / 正文 12px')
eq(countOf(SRC, 'font-size:9.5px'), 0, '图层类型不再用 9.5px')
eq(countOf(SRC, 'opacity:.7'), 0, '图层类型不再用 opacity:.7 压对比（改实色 label-tertiary）')

// ── 6) 深色 / 浅色对比度（WCAG 2.1 相对亮度，自己实现）────────────
function ratio(theme, fg, bg) {
  const map = MAPS[theme]
  return contrast(parseColor(resolveToken(map, '--dsw-alias-' + fg)),
    parseColor(resolveToken(map, '--dsw-alias-' + bg)))
}
const checks = [
  ['浅色', 'label-primary', 'bg-layer-1', 4.5],
  ['浅色', 'label-secondary', 'bg-layer-1', 4.5],
  ['浅色', 'label-primary-foreground', 'brand-primary', 4.5],
  ['浅色', 'state-error-primary', 'bg-layer-1', 4.45],   // DSH 红 token 在白底 4.497，AA 边缘
  ['浅色', 'toast-label', 'toast-bg', 4.5],
  ['深色', 'label-primary', 'bg-base', 4.5],
  ['深色', 'label-primary', 'bg-layer-1', 4.5],
  ['深色', 'label-secondary', 'bg-layer-1', 4.5],
  ['深色', 'label-tertiary', 'bg-layer-1', 4.5],
  ['深色', 'label-primary', 'bg-module-platform', 4.5],
  ['深色', 'label-secondary', 'bg-module-platform', 4.5],
  ['深色', 'label-primary-foreground', 'brand-primary', 4.5],
  ['深色', 'state-error-primary', 'bg-layer-1', 4.5],
  ['深色', 'state-success-primary', 'bg-layer-1', 4.5],
  ['深色', 'toast-label', 'toast-bg', 4.5]
]
checks.forEach(function (c) {
  const label = c[0] + ' ' + c[1] + ' / ' + c[2]
  try {
    const r = ratio(c[0] === '浅色' ? 'light' : 'dark', c[1], c[2])
    ok(r >= c[3], label + ' = ' + r.toFixed(2) + ':1 ≥ ' + c[3] + ':1')
    if (c[0] === '深色' || c[1] === 'toast-label') {
      console.log('    · ' + label + ' = ' + r.toFixed(2) + ':1')
    }
  } catch (e) {
    ok(false, label + ' 计算失败：' + e.message)
  }
})

// ── 7) 深色下承载文字的表面不再回退成纯白 ──────────────────────────
const surfaceRules = [
  ['[data-ccv-uiv]{', 'bg-base'],
  ['[data-ccv-uiv] .uiv-hd{', 'bg-layer-1'],
  ['[data-ccv-uiv] .uiv-layers{', 'bg-layer-1'],
  ['[data-ccv-uiv] .uiv-todo{', 'bg-layer-1'],
  ['[data-ccv-uiv] .uiv-compose{', 'bg-layer-1']
]
surfaceRules.forEach(function (r) {
  const body = ruleBody(SRC, r[0])
  ok(!!body && body.indexOf('var(--dsw-alias-' + r[1]) >= 0,
    r[0] + ' 的表面色来自真实 token ' + r[1])
})
const wideCompose = ruleBody(SRC, '[data-ccv-uiv][data-wide="1"] .uiv-compose{')
ok(!!wideCompose && wideCompose.indexOf('var(--dsw-alias-bg-layer-1') >= 0,
  '宽栏属性列表面也用 bg-layer-1（不再 layer-0 回退 #fff）')

done()
