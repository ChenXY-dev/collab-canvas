#!/usr/bin/env node
// UI 话布 · 自适应缩放 / 图层列 / 待改可操作 / Ctrl+S / 导出提示 的真实浏览器回归
//
// 为什么必须是真浏览器：P1-3（400 宽稿在 380 画布里左侧被裁且滚不回来）、
//   fit-to-width 的 transform:scale 命中测试、手柄贴边、左右能否滚到 —— 这些全是**布局结果**，
//   任何 DOM 桩都量不出来。这里用真实 Edge/Chrome 无头模式跑同一份 ui-view.js，在页面里量
//   getBoundingClientRect / elementFromPoint / getComputedStyle，再把结果写成 JSON 由本文件断言。
//
// 用法：node tools/test-ui-fit.cjs
//   浏览器可用 CCV_BROWSER 指定 exe；找不到时**明确失败**（不假装通过）。
'use strict'

const fs = require('fs')
const path = require('path')
const os = require('os')
const { spawn } = require('child_process')

const ROOT = path.join(__dirname, '..')
let pass = 0
let fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) { ok(a === b, m + '（实际 ' + JSON.stringify(a) + '）') }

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
function findThemeCss() {
  const cands = []
  if (process.env.DSH_THEME_CSS) cands.push(process.env.DSH_THEME_CSS)
  if (process.env.DSH_INSTALL_DIR) {
    cands.push(path.join(path.dirname(process.env.DSH_INSTALL_DIR),
      'dsh-client-ui-theme', 'src', 'styles', 'design-platform.css'))
  }
  cands.push('E:/DeepSeek Harness/node_modules/@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css')
  for (const c of cands) {
    try { if (fs.statSync(c).isFile()) return c } catch (_) {}
  }
  return ''
}

// ── 测试文档（真实契约格式）────────────────────────────────────────
const SPEC = {
  screen: 'settings', platform: 'web', size: [400, 900],
  root: {
    type: 'col', id: 'root', gap: 14, pad: 20,
    children: [
      { type: 'text', id: 'h', text: '设置', size: 22, weight: 700 },
      { type: 'row', id: 'r1', children: [
        { type: 'text', id: 'l1', text: '自动保存' },
        { type: 'switch', id: 'sw', on: true }
      ] },
      { type: 'text', id: 't2', text: 'Hello', pin: { left: 20, top: 260, w: 120, h: 40 } },
      { type: 'button', id: 'b1', text: '保存设置', variant: 'primary', full: true }
    ]
  }
}
const TODO = [
  '### 待改（注释）',
  '- [ ] `settings.h` —— 标题太大，小一档',
  '- [x] `settings.b1` —— 按钮偏小'
].join('\n')
function mdOf(spec, todo) {
  return ['# 示例', '', '```ui', JSON.stringify(spec, null, 2), '```', '', todo || ''].join('\n')
}
const MD1 = mdOf(SPEC, TODO)
const MD2 = mdOf(SPEC, '')
const MD_EMPTY = '# 空文档\n\n这篇没有任何 ui 块。\n'

function buildPage(themeCss) {
  const tpl = `<!doctype html>
<html><head><meta charset="utf-8">
<style>__THEME__</style>
<style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;font:13px/1.5 "Microsoft YaHei",sans-serif}
#h1{position:absolute;left:0;top:0;width:380px;height:1200px;background:#eef1f5}
#h2{position:absolute;left:400px;top:0;width:1200px;height:1200px;background:#eef1f5;box-shadow:0 0 0 1px #c9d0d9}
#fit-out{position:absolute;left:-9999px;top:-9999px}
</style>
</head><body>
<div id="h1"></div><div id="h2"></div>
<script type="application/json" id="fit-out">PENDING</script>
<script src="ui-canvas.js"></script>
<script src="ui-view.js"></script>
<script>
(function () {
  'use strict'
  var res = { checks: [], values: {} }
  var finished = false
  function check(name, cond, detail) {
    res.checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) })
  }
  function write() {
    try {
      res.values.err = res.values.err || ''
      document.getElementById('fit-out').textContent = JSON.stringify(res)
      finished = true
    } catch (e) {
      document.getElementById('fit-out').textContent = JSON.stringify({ fatal: String(e && e.message) })
      finished = true
    }
  }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms) }) }
  function btnIn(root, label) {
    var bs = root.querySelectorAll('button')
    for (var i = 0; i < bs.length; i++) {
      if (String(bs[i].textContent || '').trim() === label) return bs[i]
    }
    return null
  }
  function rect(el) {
    if (!el) return null
    var r = el.getBoundingClientRect()
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
  }
  function centerHit(el) {
    var r = el.getBoundingClientRect()
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
  }
  function pathOf(el) {
    try {
      var p = el && el.closest ? el.closest('[data-ui-path]') : null
      return p ? p.getAttribute('data-ui-path') : ''
    } catch (_) { return '' }
  }
  window.onerror = function (m, s, l) {
    res.values.err = String(m) + ' @' + l
    if (!finished) write()
  }

  var docs1 = [{ id: 'a.md', path: 'a.md', title: 'A 示例', md: __MD1__, rev: '1-a' }]
  var docs2 = [
    { id: 'b.md', path: 'b.md', title: 'B 示例', md: __MD2__, rev: '1-b' },
    { id: 'c.md', path: 'c.md', title: '空文档', md: __MD3__, rev: '1-c' }
  ]
  var saved1 = []
  var saved2 = []

  async function run() {
    var h1 = document.getElementById('h1')
    var h2 = document.getElementById('h2')
    var v1 = window.__ccvUiView.mount(h1, {
      docs: docs1,
      onSave: function (p, md, done) { saved1.push(md); if (done) done(null) }
    })
    var v2 = window.__ccvUiView.mount(h2, {
      docs: docs2,
      onSave: function (p, md, done) { saved2.push(md); if (done) setTimeout(function () { done(null) }, 200) }
    })
    await wait(450)

    // ══ 1) fit-to-width：380 面板 + 400 宽稿 → 缩到刚好放下，左右不越界 ══
    var stage1 = h1.querySelector('.uiv-stage')
    var card1 = h1.querySelector('.uiv-card')
    var rStage = rect(stage1)
    var rCard = rect(card1)
    var pct1 = h1.querySelector('[data-uiv-pct]')
    var fitBtn = btnIn(h1.querySelector('.uiv-hd'), '适应宽度')
    var expectPct = rCard ? (Math.round(((rCard.width - 2) / 400) * 100) + '%') : ''
    res.values.stageW = stage1.clientWidth
    res.values.cardW = rCard && rCard.width
    res.values.pct = pct1 && String(pct1.textContent).trim()
    res.values.expectPct = expectPct
    check('380 面板：画布 clientWidth≈380', Math.abs(stage1.clientWidth - 380) <= 1, stage1.clientWidth)
    check('400 宽稿被等比缩小（card 宽 < 380 且 > 300）', !!rCard && rCard.width < 380 && rCard.width > 300, rCard && rCard.width)
    check('缩小后卡片完整落在画布内（左不越界）', !!rCard && rCard.left >= rStage.left - 1, rCard && (rCard.left - rStage.left))
    check('缩小后卡片完整落在画布内（右不越界）', !!rCard && rCard.right <= rStage.right + 1, rCard && (rStage.right - rCard.right))
    check('工具条显示当前缩放百分比（与卡片实宽一致）', !!pct1 && String(pct1.textContent).trim() === expectPct,
      (pct1 && pct1.textContent) + ' vs ' + expectPct)
    check('工具条有「适应宽度」按钮且 aria-pressed=true', !!fitBtn && fitBtn.getAttribute('aria-pressed') === 'true', fitBtn && fitBtn.getAttribute('aria-pressed'))
    check('画布卡片挂 data-ui-paper（纸面作用域）', !!card1 && card1.getAttribute('data-ui-paper') === '1', card1 && card1.getAttribute('data-ui-paper'))

    // ══ 2) 缩放下命中测试 / 点选 / 手柄 ══
    var b1 = card1.querySelector('[data-ui-path="settings.b1"]')
    var hitB = b1 ? centerHit(b1) : null
    check('缩放下 elementFromPoint 命中目标元素', pathOf(hitB) === 'settings.b1', pathOf(hitB))
    if (hitB) hitB.click()
    await wait(120)
    var pick = h1.querySelector('.uiv-pick')
    check('缩放下点选命中 settings.b1（选中框在正确元素上）',
      !!pick && pick.getAttribute('data-ui-path') === 'settings.b1', pick && pick.getAttribute('data-ui-path'))

    var t2 = h1.querySelector('.uiv-card [data-ui-path="settings.t2"]')
    var hitT2 = t2 ? centerHit(t2) : null
    if (hitT2) hitT2.click()
    await wait(160)
    var card1b = h1.querySelector('.uiv-card')
    var free = card1b.querySelector('[data-ui-free]')
    var handle = card1b.querySelector('[data-ui-handle="xy"]')
    var rFree = rect(free)
    var rHandle = rect(handle)
    if (rFree && rHandle) {
      var dx = Math.abs((rHandle.left + rHandle.width / 2) - rFree.right)
      var dy = Math.abs((rHandle.top + rHandle.height / 2) - rFree.bottom)
      res.values.handleDx = dx
      res.values.handleDy = dy
      check('缩放下手柄贴在元素右下角（误差 ≤3px，不错位）', dx <= 3 && dy <= 3, dx.toFixed(2) + '/' + dy.toFixed(2))
      var hitHandle = centerHit(handle)
      var isHandle = false
      try { isHandle = !!(hitHandle && hitHandle.closest && hitHandle.closest('[data-ui-handle]')) } catch (_) {}
      check('缩放下手柄命中区就是手柄本身', isHandle, isHandle)
    } else {
      check('缩放下手柄贴在元素右下角（误差 ≤3px，不错位）', false, '没找到手柄/自由定位元素')
      check('缩放下手柄命中区就是手柄本身', false, '没找到手柄')
    }

    // ══ 3) 溢出时左右都能滚到（不允许「左侧永远看不到」）══
    if (fitBtn) fitBtn.click()
    await wait(200)
    var stage3 = h1.querySelector('.uiv-stage')
    var card3 = h1.querySelector('.uiv-card')
    res.values.overflow = { scrollWidth: stage3.scrollWidth, clientWidth: stage3.clientWidth }
    check('关掉适应宽度 → 400 稿真的溢出（scrollWidth > clientWidth）',
      stage3.scrollWidth > stage3.clientWidth + 10, stage3.scrollWidth + '/' + stage3.clientWidth)
    stage3.scrollLeft = 0
    var leftCard = rect(card3)
    var leftStage = rect(stage3)
    check('scrollLeft=0 时卡片左缘可见（card.left ≥ stage.left）', leftCard.left >= leftStage.left - 1,
      (leftCard.left - leftStage.left).toFixed(1))
    stage3.scrollLeft = stage3.scrollWidth
    var rightCard = rect(card3)
    var rightStage = rect(stage3)
    check('滚到最右时卡片右缘可见（card.right ≤ stage.right）', rightCard.right <= rightStage.right + 1,
      (rightStage.right - rightCard.right).toFixed(1))
    var pct3 = h1.querySelector('[data-uiv-pct]')
    var fitBtn3 = btnIn(h1.querySelector('.uiv-hd'), '适应宽度')
    check('关掉后百分比回到 100%', !!pct3 && String(pct3.textContent).trim() === '100%', pct3 && pct3.textContent)
    check('关掉后「适应宽度」aria-pressed=false', !!fitBtn3 && fitBtn3.getAttribute('aria-pressed') === 'false', fitBtn3 && fitBtn3.getAttribute('aria-pressed'))

    // ══ 4) 图层列：中文类型名 / 省略号 / title / 无横向滚动 / 160–320 拖拽 ══
    var root2 = h2.querySelector('[data-ccv-uiv]')
    var lay2 = h2.querySelector('.uiv-layers')
    var typeTexts = []
    var tEls = lay2.querySelectorAll('.uiv-lrow .t')
    for (var i = 0; i < tEls.length; i++) typeTexts.push(String(tEls[i].textContent).trim())
    res.values.layerTypes = typeTexts.join(',')
    check('图层类型名中文（含「整屏」「文字」）',
      typeTexts.indexOf('整屏') >= 0 && typeTexts.indexOf('文字') >= 0, typeTexts.join(','))
    check('图层类型名不再出现 text/col/row/button 英文',
      typeTexts.every(function (t) { return ['text', 'col', 'row', 'button', 'switch', 'input'].indexOf(t) < 0 }), typeTexts.join(','))
    var nameEl = lay2.querySelector('.uiv-lrow .n')
    var rowEl = nameEl && nameEl.closest('.uiv-lrow')
    res.values.layerTitle = rowEl && rowEl.getAttribute('title')
    check('图层行有省略号样式（text-overflow:ellipsis）',
      !!nameEl && window.getComputedStyle(nameEl).textOverflow === 'ellipsis',
      nameEl && window.getComputedStyle(nameEl).textOverflow)
    check('图层行 title 带完整路径/全名', !!rowEl && String(rowEl.getAttribute('title') || '').length > 4,
      rowEl && rowEl.getAttribute('title'))
    check('图层列没有横向滚动条（scrollWidth ≤ clientWidth+1）',
      lay2.scrollWidth <= lay2.clientWidth + 1, lay2.scrollWidth + '/' + lay2.clientWidth)
    var grip = lay2.querySelector('[data-uiv-grip]')
    check('图层列有拖拽柄', !!grip, !!grip)
    if (grip) {
      var g = grip.getBoundingClientRect()
      grip.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: g.left + 3, clientY: g.top + 40, button: 0 }))
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: g.left + 3 + 120, clientY: g.top + 40 }))
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      await wait(60)
      res.values.layerW = root2.style.getPropertyValue('--uiv-lw')
      check('图层列可拖宽到 320px（上限）', root2.style.getPropertyValue('--uiv-lw') === '320px',
        root2.style.getPropertyValue('--uiv-lw'))
      var g2 = grip.getBoundingClientRect()
      grip.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: g2.left + 3, clientY: g2.top + 40, button: 0 }))
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: g2.left + 3 - 400, clientY: g2.top + 40 }))
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      await wait(60)
      check('图层列可拖窄到 160px（下限）', root2.style.getPropertyValue('--uiv-lw') === '160px',
        root2.style.getPropertyValue('--uiv-lw'))
      res.values.layerWMin = root2.style.getPropertyValue('--uiv-lw')
    }

    // ══ 5) 面板 chrome 字号：真实浏览器 computedStyle 最小 11px ══
    var sizeSel = ['.uiv-hbtn', '.uiv-lrow', '.uiv-todo .a', '.uiv-colhd', '.uiv-pct', '.uiv-hd .sub']
    var minSize = 99
    sizeSel.forEach(function (sel) {
      var els = h2.querySelectorAll(sel)
      for (var i = 0; i < els.length; i++) {
        var fs = parseFloat(window.getComputedStyle(els[i]).fontSize) || 0
        if (fs > 0 && fs < minSize) minSize = fs
      }
    })
    res.values.minFont = minSize
    check('面板 chrome 实测最小字号 ≥11px', minSize >= 11 && minSize < 99, minSize)

    // ══ 6) 待改清单可操作：勾选写回 [x]，点条目选中元素 ══
    var rows = h1.querySelectorAll('.uiv-todo .a')
    check('待改清单渲染 2 条（未处理 + 已完成）', rows.length === 2, rows.length)
    if (rows.length) {
      var cb = rows[0].querySelector('input[type="checkbox"]')
      check('未处理条目复选框可点（未 disabled）', !!cb && cb.disabled === false, cb && cb.disabled)
      if (cb) {
        cb.checked = true
        cb.dispatchEvent(new Event('change', { bubbles: true }))
        await wait(120)
        var lastMd = saved1.length ? saved1[saved1.length - 1] : ''
        check('勾选后写回 [x]（走 onSave 落盘）', /- \\[x\\] .*settings\\.h/.test(lastMd),
          lastMd.split('\\n').filter(function (l) { return l.indexOf('settings.h') >= 0 }).join(' | '))
      }
      var rows2 = h1.querySelectorAll('.uiv-todo .a')
      if (rows2.length > 1) rows2[1].click()
      await wait(120)
      var pick2 = h1.querySelector('.uiv-pick')
      check('点待改条目 → 滚到并选中对应元素 settings.b1',
        !!pick2 && pick2.getAttribute('data-ui-path') === 'settings.b1', pick2 && pick2.getAttribute('data-ui-path'))
    }

    // ══ 7) Ctrl+S：先提交当前聚焦字段，再保存；保存中禁用重复触发 ══
    var card2 = h2.querySelector('.uiv-card')
    var elH = card2 && card2.querySelector('[data-ui-path="settings.h"]')
    if (elH) elH.click()
    await wait(140)
    var propsTab = btnIn(h2.querySelector('.uiv-compose'), '属性')
    if (propsTab) propsTab.click()
    await wait(100)
    var inp = h2.querySelector('.uiv-compose [data-key="text"]')
    check('属性面板有文字输入框（Ctrl+S 用例前置）', !!inp, !!inp)
    if (inp) {
      inp.focus()
      inp.value = '新标题'
      window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 's', ctrlKey: true }))
      var savingText = ''
      var subs = h2.querySelectorAll('.uiv-hd .sub')
      for (var si = 0; si < subs.length; si++) {
        if (String(subs[si].textContent).indexOf('保存中') >= 0) savingText = String(subs[si].textContent)
      }
      var saveBtn = btnIn(h2.querySelector('.uiv-hd'), '保存')
      check('保存中显示「保存中…」', savingText.indexOf('保存中') >= 0, savingText)
      check('保存中「保存」按钮 disabled（重复触发被禁）', !!saveBtn && saveBtn.disabled === true, saveBtn && saveBtn.disabled)
      await wait(500)
      var lastSaved = saved2.length ? saved2[saved2.length - 1] : ''
      check('Ctrl+S 先把聚焦字段提交进 md，再保存（lastSave 含「新标题」）',
        lastSaved.indexOf('新标题') >= 0,
        lastSaved.split('\\n').filter(function (l) { return l.indexOf('新标题') >= 0 }).join(' | '))
      var savedState = ''
      var subs2 = h2.querySelectorAll('.uiv-hd .sub')
      for (var sj = 0; sj < subs2.length; sj++) {
        if (String(subs2[sj].textContent).indexOf('已保存') >= 0) savedState = String(subs2[sj].textContent)
      }
      check('保存完成后显示「已保存 ✓」', savedState.indexOf('已保存') >= 0, savedState)
      check('保存完成后按钮恢复可点', !!saveBtn && saveBtn.disabled === false, saveBtn && saveBtn.disabled)
    }

    // ══ 8) 导出 / JSON 无屏时给可见提示（不是只 console）══
    //   2026-11-24：文档 chip 行已删除（一个项目里的所有文档平铺在同一张画布），
    //   不能再靠"点 chip 切到空文档" → 语义等价的做法：把视图的文档列表刷新成「只有空文档」。
    v2.refresh([docs2[1]])
    await wait(180)
    var cardCount8 = h2.querySelectorAll('.uiv-card').length
    check('刷新成「只有空文档」后画布 0 张卡（合并视图跟着文档列表走）', cardCount8 === 0, cardCount8)
    var stageTxt = String(h2.querySelector('.uiv-stage').textContent).slice(-160)
    var expBtn = btnIn(h2.querySelector('.uiv-hd'), '导出')
    if (expBtn) expBtn.click()
    await wait(80)
    var note = h2.querySelector('[data-uiv-notice]')
    check('无可导出屏点「导出」→ 画布上出现可见提示', !!note && /没有可导出/.test(String(note.textContent)),
      (note ? note.textContent : '无提示') + '；卡片=' + cardCount8 + '；舞台=' + stageTxt)
    var ack = note && note.querySelector('button')
    if (ack) ack.click()
    var jsonBtn = btnIn(h2.querySelector('.uiv-hd'), 'JSON')
    if (jsonBtn) jsonBtn.click()
    await wait(80)
    var note2 = h2.querySelector('[data-uiv-notice]')
    check('无 ui 块点「JSON」→ 画布上出现可见提示', !!note2 && /没有可复制/.test(String(note2.textContent)),
      (note2 ? note2.textContent : '无提示') + '；舞台=' + String(h2.querySelector('.uiv-stage').textContent).slice(-120))

    // 收尾
    try { v1.destroy() } catch (_) {}
    try { v2.destroy() } catch (_) {}
    res.values.saved1 = saved1.length
    res.values.saved2 = saved2.length
    write()
  }

  run().catch(function (e) {
    res.values.err = String((e && e.stack) || e)
    if (!finished) write()
  })
})()
</script>
</body></html>`
  return tpl
    .replace('__THEME__', themeCss)
    .replace('__MD1__', JSON.stringify(MD1))
    .replace('__MD2__', JSON.stringify(MD2))
    .replace('__MD3__', JSON.stringify(MD_EMPTY))
}

// 跑一次无头浏览器并把 DOM 拿回来。
//   ⚠️ Edge 的 --dump-dom 在「页面里还有活跃定时器/观察器」时会把完整 DOM 写出来后仍不退出
//   （Windows 上实测会卡到进程超时）。所以这里一看到 </html> 就主动结束，不再傻等进程退出；
//   拿到的 DOM 是完整的，后续解析结果不受影响。
function runBrowser(browser, args, timeoutMs) {
  return new Promise(function (resolve) {
    var cp = spawn(browser, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    var out = ''
    var err = ''
    var done = false
    var timer = null
    function finish(reason) {
      if (done) return
      done = true
      if (timer) { try { clearTimeout(timer) } catch (_) {} }
      try { cp.kill() } catch (_) {}
      setTimeout(function () {
        resolve({ stdout: out, stderr: err, reason: reason })
      }, 30)
    }
    cp.stdout.on('data', function (d) {
      out += d
      if (out.indexOf('</html>') >= 0) finish('complete')
    })
    cp.stderr.on('data', function (d) { err += d })
    cp.on('error', function (e) { err += String(e && e.message); finish('error') })
    cp.on('exit', function () { finish('exit') })
    timer = setTimeout(function () { finish('timeout') }, timeoutMs)
  })
}

function main() {
  console.log('\n══ UI 话布 · 自适应缩放 / 图层列 / 待改 / Ctrl+S / 导出提示（真实浏览器）══')
  const browser = findBrowser()
  ok(!!browser, '找到真实浏览器（Edge/Chrome；可用 CCV_BROWSER 指定）')
  if (!browser) {
    console.log('\n  通过 ' + pass + ' 项，失败 ' + fail + ' 项')
    process.exit(1)
  }
  console.log('  浏览器：' + browser)

  const themePath = findThemeCss()
  ok(!!themePath, '加载真实主题 token 表（design-platform.css）')
  const themeCss = themePath ? fs.readFileSync(themePath, 'utf8') : ''

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv-fit-'))
  fs.copyFileSync(path.join(ROOT, 'lib', 'ui', 'ui-canvas.js'), path.join(dir, 'ui-canvas.js'))
  fs.copyFileSync(path.join(ROOT, 'lib', 'ui', 'ui-view.js'), path.join(dir, 'ui-view.js'))
  const pagePath = path.join(dir, 'fit.html')
  fs.writeFileSync(pagePath, buildPage(themeCss), 'utf8')

  const profile = path.join(dir, 'profile')
  const url = 'file:///' + pagePath.replace(/\\/g, '/')
  const args = [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--force-device-scale-factor=1',
    '--user-data-dir=' + profile,
    '--window-size=1700,1250',
    '--virtual-time-budget=9000',
    '--dump-dom', url
  ]

  const t0 = Date.now()
  return runBrowser(browser, args, 45000).then(function (r) {
    console.log('  （真实浏览器耗时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's，结束原因 ' + r.reason + '）')
    browserResult(r, dir)
  })
}

function browserResult(r, dir) {
  const out = String(r.stdout || '') + '\n' + String(r.stderr || '')
  const m = out.match(/<script type="application\/json" id="fit-out">([\s\S]*?)<\/script>/)
  ok(!!m, '真实浏览器返回测量结果（结束原因 ' + r.reason + '）')
  if (!m) {
    console.log('  浏览器输出片段：' + out.split(/\r?\n/).filter(function (l) { return l.trim() }).slice(-4).join(' | ').slice(0, 500))
    console.log('\n  通过 ' + pass + ' 项，失败 ' + fail + ' 项')
    process.exit(1)
  }
  let res
  try { res = JSON.parse(m[1]) } catch (e) {
    ok(false, '测量结果可 JSON 解析（' + e.message + '）')
    console.log('\n  通过 ' + pass + ' 项，失败 ' + fail + ' 项')
    process.exit(1)
  }
  if (res.fatal) ok(false, '页面脚本没有致命异常（' + res.fatal + '）')
  if (res.values && res.values.err) ok(false, '页面运行无 JS 错误（' + res.values.err + '）')
  const checks = res.checks || []
  ok(checks.length >= 20, '页面内实际执行了 ' + checks.length + ' 条测量断言（≥20）')
  checks.forEach(function (c) { ok(c.ok, c.name + (c.detail ? '：' + c.detail : '')) })

  // 关键数值再在 Node 侧独立断言一遍（不只看页面里的 ok 标记）
  const V = res.values || {}
  ok(V.stageW === 380, '测量值：380 面板的 stage clientWidth = 380（实际 ' + V.stageW + '）')
  ok(typeof V.cardW === 'number' && V.cardW < 380, '测量值：缩放后卡片宽 < 380（实际 ' + V.cardW + '）')
  ok(V.pct && V.pct !== '100%' && V.pct === V.expectPct, '测量值：缩放百分比 <100% 且与卡片实宽一致（' + V.pct + ' / ' + V.expectPct + '）')
  ok(V.overflow && V.overflow.scrollWidth > V.overflow.clientWidth, '测量值：原始大小溢出（' + JSON.stringify(V.overflow) + '）')
  ok(V.layerW === '320px' && V.layerWMin === '160px', '测量值：图层列拖拽 320px 上限 / 160px 下限（' + V.layerW + ' / ' + V.layerWMin + '）')
  ok(V.minFont >= 11, '测量值：chrome 最小字号 ' + V.minFont + 'px ≥ 11px')
  console.log('  关键实测：stage=' + V.stageW + 'px，卡片=' + Math.round(V.cardW) + 'px，缩放=' + V.pct +
    '，溢出=' + JSON.stringify(V.overflow) + '，图层列=' + V.layerW + '/' + V.layerWMin +
    '，chrome 最小字号=' + V.minFont + 'px')

  if (process.env.CCV_FIT_KEEP) console.log('  页面与结果保留：' + dir)
  else try { fs.rmSync(dir, { recursive: true, force: true }) } catch (_) {}
  console.log('\n  ────────────────────────')
  console.log('    缩放/交互回归：' + pass + ' 通过 / ' + fail + ' 失败')
  console.log('    通过 ' + pass + ' 项，失败 ' + fail + ' 项')
  process.exit(fail ? 1 : 0)
}

main()
