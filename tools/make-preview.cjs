// 真实浏览器里看布局：生成变体页面（窗口固定 1920×1000，面板宽度由变体控制），可选无头截图
//
// 为什么窗口固定 1920 而面板只有 860：这就是 DSH 的现场 —— 话布面板约 854px，浏览器窗口 1920px。
//   2026-11-22 那个 bug 的根因正是「CSS 的 @media 看窗口、JS 的 isWide() 看面板」：
//   在 860 宽的**窗口**里测，两边恰好同时判窄，bug 根本复现不出来 ✗
//   所以这里窗口恒 1920，只让 #host（= 话布面板）宽度随变体变。
//
// 用法：
//   node tools/make-preview.cjs           # 只生成页面（写到临时目录，结尾打印路径）
//   node tools/make-preview.cjs --shots   # 再用真实 Edge/Chrome 无头截图到 docs/ui-wide-*.png
//
// 变体：
//   v-860-none     面板 860 不点        → docs/ui-wide-860-none.png
//   v-860-layers   面板 860 点「图层」  → docs/ui-wide-860-layers.png
//   v-860-compose  面板 860 点「属性」  （只生成页面）
//   v-860-both     面板 860 两个都点    （只生成页面）
//   v-1200-none    面板 1200 不点       → docs/ui-wide-1200-none.png
//
// 页面里会把量到的布局写成 document.title / window.__info（含 data-wide、--uiv-lw/rw、两个抽屉的
// getBoundingClientRect），人肉打开也能一眼看出「宽栏判定、列宽、抽屉实宽」是不是对的。
const fs = require('fs')
const path = require('path')
const os = require('os')
const { spawnSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const OUT = path.join(os.tmpdir(), 'ccv-preview')
const DOCS = path.join(ROOT, 'docs')
const SHOTS = process.argv.slice(2).includes('--shots')

// ★ 窗口尺寸固定 = DSH 的浏览器窗口；面板宽度只由各变体的 hostWidth 控制
const WINDOW = { w: 1920, h: 1000 }

fs.mkdirSync(OUT, { recursive: true })
fs.copyFileSync(path.join(ROOT, 'lib/ui/ui-canvas.js'), path.join(OUT, 'ui-canvas.js'))
fs.copyFileSync(path.join(ROOT, 'lib/ui/ui-view.js'), path.join(OUT, 'ui-view.js'))

const md = [
  '# 示例文档',
  '',
  '```ui',
  JSON.stringify({
    screen: 'settings', platform: 'web', size: [400, 900],
    root: {
      type: 'col', id: 'root',
      children: [
        { type: 'text', id: 'h', text: '设置', size: 22, weight: 700 },
        { type: 'row', id: 'r1', children: [
          { type: 'text', id: 'l1', text: '自动保存' },
          { type: 'switch', id: 'sw', on: true }
        ] },
        { type: 'input', id: 'search', placeholder: '输入关键字…' },
        { type: 'button', id: 'b1', text: '保存设置', variant: 'primary', full: true }
      ]
    }
  }, null, 2),
  '```',
  ''
].join('\n')

function page(width, clicks) {
  return `<!doctype html>
<html><head><meta charset="utf-8">
<style>html,body{margin:0;padding:0;height:100%;background:#eef1f5;font:13px/1.5 "Microsoft YaHei",sans-serif}
#host{position:absolute;left:0;top:0;width:${width}px;height:100%;background:#fff;box-shadow:1px 0 0 #c9d0d9}
#note{position:fixed;right:12px;top:10px;color:#98a2b3;font:12px/1.5 ui-monospace,Menlo,monospace;text-align:right;white-space:pre}</style>
</head><body>
<div id="host"></div>
<div id="note">窗口 ${WINDOW.w}×${WINDOW.h} · 面板 ${width}px</div>
<script src="ui-canvas.js"></script>
<script src="ui-view.js"></script>
<script>
(function () {
  var log = []
  window.onerror = function (m, s, l) { log.push('ERR ' + m + ' @' + l); document.title = JSON.stringify({ errors: log }) }
  try {
    var docs = [{ id: 'a.md', path: 'a.md', title: 'A 示例', md: ${JSON.stringify(md)}, rev: '1-x' }]
    window.__ccvUiView.mount(document.getElementById('host'), { docs: docs, onSave: function () {} })
    var clicks = ${JSON.stringify(clicks)}
    clicks.forEach(function (label) {
      var b = Array.prototype.slice.call(document.querySelectorAll('.uiv-hbtn')).filter(function (x) {
        return (x.textContent || '').trim() === label
      })[0]
      if (!b) { log.push('no-button:' + label); return }
      try { b.click(); log.push('clicked:' + label) } catch (e) { log.push('click-err:' + label + ':' + e.message) }
    })
    var root = document.querySelector('[data-ccv-uiv]')
    var lay = document.querySelector('.uiv-layers')
    var cmp = document.querySelector('.uiv-compose')
    var st = document.querySelector('.uiv-stage')
    var cs = function (el) { return el ? getComputedStyle(el) : null }
    var rect = function (el) {
      if (!el) return null
      var b = el.getBoundingClientRect()
      return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]
    }
    var info = {
      ok: true,
      window: [window.innerWidth, window.innerHeight],
      panel: document.getElementById('host').clientWidth,
      clicks: log,
      buttons: document.querySelectorAll('.uiv-hbtn').length,
      dataWide: root.getAttribute('data-wide'),
      rootDisplay: cs(root).display,
      gridCols: cs(root).gridTemplateColumns,
      lw: root.style.getPropertyValue('--uiv-lw'),
      rw: root.style.getPropertyValue('--uiv-rw'),
      layersOn: lay && lay.getAttribute('data-on'),
      layersDisplay: cs(lay).display,
      layersRect: rect(lay),
      composeOn: cmp && cmp.getAttribute('data-on'),
      composeDisplay: cs(cmp).display,
      composeRect: rect(cmp),
      stageRect: rect(st),
      top: root.style.getPropertyValue('--uiv-top'),
      scrollH: document.documentElement.scrollHeight
    }
    window.__info = info
    document.title = JSON.stringify(info)
  } catch (e) {
    document.title = JSON.stringify({ ok: false, err: e && (e.stack || e.message) })
  }
})()
</script>
</body></html>`
}

const VARIANTS = [
  { file: 'v-860-none.html', w: 860, clicks: [], shot: 'ui-wide-860-none.png' },
  { file: 'v-860-layers.html', w: 860, clicks: ['图层'], shot: 'ui-wide-860-layers.png' },
  { file: 'v-860-compose.html', w: 860, clicks: ['属性'], shot: null },
  { file: 'v-860-both.html', w: 860, clicks: ['图层', '属性'], shot: null },
  { file: 'v-1200-none.html', w: 1200, clicks: [], shot: 'ui-wide-1200-none.png' }
]

for (const v of VARIANTS) {
  const p = path.join(OUT, v.file)
  fs.writeFileSync(p, page(v.w, v.clicks))
  console.log('  wrote ' + v.file + '  面板=' + v.w + 'px  点击=' + JSON.stringify(v.clicks) +
    (v.shot ? '  → docs/' + v.shot : ''))
}
console.log('OUT=' + OUT)
console.log('窗口固定 ' + WINDOW.w + '×' + WINDOW.h + '（= DSH 的浏览器窗口；面板宽度见上）')

// ── 可选：真实浏览器无头截图（零依赖，直接用 Edge/Chrome 自己的 --screenshot）──
function findBrowser() {
  const cands = [
    process.env.CCV_BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'
  ].filter(Boolean)
  for (const c of cands) {
    try { if (fs.statSync(c).isFile()) return c } catch (_) {}
  }
  return null
}

// PNG 头里读宽高（IHDR 在固定偏移）—— 用来证明截图真是 1920 宽，不靠嘴说
function pngSize(file) {
  try {
    const b = fs.readFileSync(file)
    if (b.length < 24 || b.toString('ascii', 1, 4) !== 'PNG') return null
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length }
  } catch (_) { return null }
}

function shoot(browser, htmlPath, pngPath) {
  const profile = path.join(os.tmpdir(), 'ccv-edge-profile')
  const url = 'file:///' + htmlPath.replace(/\\/g, '/')
  const args = [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--hide-crash-restore-bubble', '--force-device-scale-factor=1',
    '--user-data-dir=' + profile,
    '--window-size=' + WINDOW.w + ',' + WINDOW.h,
    '--virtual-time-budget=2500',
    '--screenshot=' + pngPath,
    url
  ]
  const r = spawnSync(browser, args, { encoding: 'utf8', timeout: 90000 })
  const out = String((r.stdout || '') + (r.stderr || ''))
  const size = pngSize(pngPath)
  return { ok: !!size, size: size, out: out, code: typeof r.status === 'number' ? r.status : -1 }
}

if (SHOTS) {
  console.log('')
  console.log('── 真实浏览器截图（窗口 ' + WINDOW.w + '×' + WINDOW.h + '）──')
  const browser = findBrowser()
  if (!browser) {
    console.log('  ✗ 找不到 Edge/Chrome（可用环境变量 CCV_BROWSER 指定 exe 路径）')
    process.exit(1)
  }
  console.log('  浏览器：' + browser)
  fs.mkdirSync(DOCS, { recursive: true })
  let bad = 0
  for (const v of VARIANTS) {
    if (!v.shot) continue
    const html = path.join(OUT, v.file)
    const png = path.join(DOCS, v.shot)
    try { fs.unlinkSync(png) } catch (_) {}
    const r = shoot(browser, html, png)
    const line = r.out.split(/\r?\n/).filter(function (l) { return /bytes written|error/i.test(l) }).slice(0, 1)
    if (!r.ok) {
      bad++
      console.log('  ✗ ' + v.shot + ' 没生成（退出码 ' + r.code + '）' + (line.length ? '：' + line[0].trim() : ''))
      continue
    }
    const sizeMsg = r.size.w + '×' + r.size.h + '，' + r.size.bytes + ' 字节'
    const expect = '（期望 ' + WINDOW.w + '×' + WINDOW.h + '）'
    if (r.size.w !== WINDOW.w) {
      bad++
      console.log('  ✗ docs/' + v.shot + ' 宽 ' + r.size.w + ' ≠ 窗口 ' + WINDOW.w + ' —— 窗口尺寸没吃上')
    } else {
      console.log('  ✓ docs/' + v.shot + '  ' + sizeMsg + expect + '  面板 ' + v.w + 'px')
    }
  }
  if (bad) process.exit(1)
}
