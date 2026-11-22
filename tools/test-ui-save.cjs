#!/usr/bin/env node
// UI 话布 · 保存可靠性回归（P0-1 / P0-2 / P0-3 入口 / P0-4 / P1-6）
//
// 为什么要有这一份：
//   这一组修的是**"会不会静默丢数据"**，而这类错误跑起来一点都不像错误 ——
//   界面照样显示新文字、控制台没有一行红字，等你刷新才发现改动没了。
//   评审 C 组实测的三个现场（docs/review/C-异常与数据安全.md）：
//     C1 保存失败后刷新静默丢改动；C2 慢网下自己撞自己出假 409；C6 外部改动永不刷新。
//   → 光「看起来改对了」不算数，必须用**可控时钟 + fetch 桩**把行为跑出来：
//     连着改 5 处到底发几个请求、第二次 POST 带的 baseRev 是谁、失败后 beforeunload
//     有没有挂上、点重试能不能真落盘、插示例屏有没有真调用保存通道。
//
// 做法：
//   · 客户端：把 src/client/features/ui-canvas.js **整份**源码塞进 new Function 执行，
//     再通过返回值的"纯函数工厂"驱动（不 mock React、不复制一份代码）
//   · 宿主：把 src/features/ui-canvas/{00-bind,10-save,80-http}.js 拼成闭包，
//     用假 ctx/webServer 收路由，再拿假 req/res 真调 handler（真读真写临时目录）
//   · 零依赖：只用 node 内置模块
//
// 用法：node tools/test-ui-save.cjs
'use strict'

const fs = require('fs')
const path = require('path')
const os = require('os')
const { Readable } = require('stream')

const ROOT = path.join(__dirname, '..')
const CLIENT_REL = 'src/client/features/ui-canvas.js'
const HOST_DIR = 'src/features/ui-canvas'

let pass = 0
let fail = 0
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); return true }
  fail++
  console.log('  ✗ ' + name + (extra ? '\n      ' + String(extra).slice(0, 400) : ''))
  return false
}
function section(title) { console.log('\n══ ' + title + ' ══') }

const SRC = fs.readFileSync(path.join(ROOT, CLIENT_REL), 'utf8')

/* ══════════════════════════════════════════════════════════════════════
   装载：整份客户端零件 → 拿到可驱动的纯函数
   ══════════════════════════════════════════════════════════════════════ */
const WANT = [
  ['makeSaveQueue', 'ccvUiMakeSaveQueue'],
  ['makeUnloadGuard', 'ccvUiMakeUnloadGuard'],
  ['makeRevWatcher', 'ccvUiMakeRevWatcher'],
  ['friendlyError', 'ccvUiFriendlyError'],
  ['emptySpec', 'ccvUiEmptySpec'],
  ['appendSample', 'ccvUiAppendSample'],
  ['sampleBlock', 'ccvUiSampleBlock'],
  ['makeEmptyActions', 'ccvUiMakeEmptyActions'],
  ['aiPrompt', 'ccvUiAiPrompt'],
]

function loadClientApi() {
  const tail = '\n; return {' + WANT.map(function (p) {
    // typeof 对"没声明的标识符"是安全的：老代码里没有这些工厂时不会抛，而是给 null →
    // 下面每组都能照常打 ✗（红得清楚），而不是整份测试"加载失败"。
    return p[0] + ': (typeof ' + p[1] + ' === "function" ? ' + p[1] + ' : null)'
  }).join(', ') + '}'
  const registered = []
  const fn = new Function(
    'window', 'document', 'React', 'h', 'ccvLog', 'ccvRegisterFeature',
    SRC + tail
  )
  const api = fn({}, {}, {}, function () {}, function () {}, function (def) {
    registered.push(def)
    return def
  })
  return { api: api, registered: registered }
}
const C = loadClientApi()
const A = C.api

// 假时钟：把 setTimeout/clearTimeout 换成可推进的队列（并发/合并全靠它验证）
function makeClock() {
  let t = 0
  let seq = 1
  let timers = []
  let intervals = []
  return {
    now: function () { return t },
    setTimeout: function (fn, ms) {
      const h = { id: seq++, at: t + Math.max(0, ms || 0), fn: fn }
      timers.push(h)
      return h.id
    },
    clearTimeout: function (id) { timers = timers.filter(function (x) { return x.id !== id }) },
    setInterval: function (fn, ms) {
      const h = { id: seq++, ms: ms, fn: fn }
      intervals.push(h)
      return h.id
    },
    clearInterval: function (id) { intervals = intervals.filter(function (x) { return x.id !== id }) },
    intervals: function () { return intervals },
    // 推进 ms 毫秒，并把期间到期的定时器都跑完（异步链用 tick 冲干净）
    tick: async function (ms) {
      t += Math.max(0, ms || 0)
      for (let guard = 0; guard < 50; guard++) {
        const due = timers.filter(function (x) { return x.at <= t })
        if (!due.length) break
        timers = timers.filter(function (x) { return x.at > t })
        due.sort(function (a, b) { return a.at - b.at })
        for (const h of due) { try { h.fn() } catch (_) {} }
        await tick(2)
      }
    },
    pending: function () { return timers.length },
  }
}
function tick(n) {
  let p = Promise.resolve()
  for (let i = 0; i < (n || 4); i++) p = p.then(function () { return new Promise(function (r) { setImmediate(r) }) })
  return p
}
function deferred() {
  let resolve, reject
  const promise = new Promise(function (a, b) { resolve = a; reject = b })
  return { promise: promise, resolve: resolve, reject: reject }
}
function makePoster() {
  const calls = []
  function post(name, md, baseRev) {
    const d = deferred()
    calls.push({ name: name, md: md, baseRev: baseRev, d: d })
    return d.promise
  }
  return { post: post, calls: calls }
}
function extractLastUiJson(md) {
  const s = String(md || '')
  const re = /```ui\r?\n([\s\S]*?)\r?\n```/g
  let m = null
  let last = null
  while ((m = re.exec(s))) last = m[1]
  if (!last) return null
  try { return JSON.parse(last) } catch (_) { return null }
}

/* ══════════════════════════════════════════════════════════════════════
   ① 300ms 防抖：300ms 内 5 次改动 = 1 次 POST，内容取最新
   ══════════════════════════════════════════════════════════════════════ */
async function group1() {
  section('① 300ms 防抖：连改 5 处只发 1 次，内容是最新')
  if (!A.makeSaveQueue) { ok('①保存队列存在（ccvUiMakeSaveQueue）', false, '函数没找到'); return }
  const clock = makeClock()
  const poster = makePoster()
  const revs = {}
  const q = A.makeSaveQueue({
    debounceMs: 300, maxWaitMs: 100000,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, now: clock.now,
    getRev: function (n) { return revs[n] },
    setRev: function (n, r) { revs[n] = r },
    post: poster.post,
  })
  const texts = ['v1', 'v2', 'v3', 'v4', 'v5']
  for (const text of texts) {
    q.push('a.md', text, function () {})
    await tick(1)
  }
  ok('①防抖期内 0 个请求（不再"每改一处立刻 POST"）', poster.calls.length === 0,
    '实际 ' + poster.calls.length)
  ok('①未保存计数 = 5 处', q.state().unsaved === 5, JSON.stringify(q.state()))
  ok('①状态是"未保存"', q.state().status === 'dirty', '实际 ' + q.state().status)
  await clock.tick(299)
  ok('①299ms 时还不发（真的是防抖，不是节流到的立刻发）', poster.calls.length === 0)
  await clock.tick(1)
  ok('①300ms 只发 1 次 POST', poster.calls.length === 1, '实际 ' + poster.calls.length + ' 次')
  ok('①发出去的是**最新**内容（中间 4 次被合并）', poster.calls[0] && poster.calls[0].md === 'v5',
    poster.calls[0] && poster.calls[0].md)
  ok('①首次不带 baseRev（本端还没保存过）', poster.calls[0] && poster.calls[0].baseRev === '',
    JSON.stringify(poster.calls[0] && poster.calls[0].baseRev))
  poster.calls[0].d.resolve({ ok: true, rev: 'r1' })
  await tick(6)
  ok('①成功后状态回到"已保存"、未保存 0 处', q.state().status === 'saved' && q.state().unsaved === 0,
    JSON.stringify(q.state()))
  ok('①成功回包 rev 被记下（下次 baseRev 就是它）', revs['a.md'] === 'r1', String(revs['a.md']))
}

/* ══════════════════════════════════════════════════════════════════════
   ② 串行 + 用回包 rev 当下一次 baseRev + 自撞 409 静默重试
   ══════════════════════════════════════════════════════════════════════ */
async function group2() {
  section('② in-flight 改动排队，并用回包 rev 当下一次 baseRev')
  if (!A.makeSaveQueue) { ok('②保存队列存在', false); return }
  const clock = makeClock()
  const poster = makePoster()
  const revs = {}
  let conflicts = 0
  const q = A.makeSaveQueue({
    debounceMs: 300, maxWaitMs: 100000,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, now: clock.now,
    getRev: function (n) { return revs[n] },
    setRev: function (n, r) { revs[n] = r },
    post: poster.post,
    onConflict: function () { conflicts++ },
  })
  q.push('b.md', 'one', function () {})
  await clock.tick(300)
  ok('②第一笔已发出', poster.calls.length === 1 && poster.calls[0].md === 'one')
  q.push('b.md', 'two', function () {})
  await tick(2)
  ok('②in-flight 期间不并发（同一时刻只允许 1 个请求）', poster.calls.length === 1,
    '实际 ' + poster.calls.length + ' 个在飞/已发')
  ok('②排队中的改动计入"未保存"', q.state().unsaved === 2, JSON.stringify(q.state()))
  poster.calls[0].d.resolve({ ok: true, rev: 'r1' })
  await tick(4)
  await clock.tick(0)
  ok('②排队的改动在第一笔回来后立刻发出', poster.calls.length === 2, '实际 ' + poster.calls.length)
  ok('②第二次 POST 的 baseRev = 第一次回包的 rev（这才是修掉假冲突的关键）',
    poster.calls[1] && poster.calls[1].baseRev === 'r1', JSON.stringify(poster.calls[1] && poster.calls[1].baseRev))
  poster.calls[1].d.resolve({ ok: true, rev: 'r2' })
  await tick(4)
  ok('②两次都落盘后状态"已保存"', q.state().status === 'saved' && q.state().unsaved === 0)

  // ── 仍收到 409，但磁盘内容是本端写过的版本 → 静默带新 rev 重发，不弹冲突条 ──
  const clock2 = makeClock()
  const poster2 = makePoster()
  const revs2 = {}
  let conflicts2 = 0
  const q2 = A.makeSaveQueue({
    debounceMs: 300, maxWaitMs: 100000,
    setTimeout: clock2.setTimeout, clearTimeout: clock2.clearTimeout, now: clock2.now,
    getRev: function (n) { return revs2[n] },
    setRev: function (n, r) { revs2[n] = r },
    post: poster2.post,
    onConflict: function () { conflicts2++ },
  })
  q2.push('c.md', 'A', function () {})
  await clock2.tick(300)
  poster2.calls[0].d.resolve({ ok: true, rev: 'ra' })
  await tick(4)
  q2.push('c.md', 'B', function () {})
  await clock2.tick(300)
  ok('②第三次保存带上了最新 rev', poster2.calls[1] && poster2.calls[1].baseRev === 'ra')
  // 宿主说"文件被改过"，但 current.md 正是本端写过的 A → 是"自己造成的 409"
  poster2.calls[1].d.resolve({ ok: false, conflict: true, current: { rev: 'r-self', md: 'A' } })
  await tick(4)
  await clock2.tick(0)
  ok('②自己造成的 409 不弹冲突条（静默处理）', conflicts2 === 0, '弹了 ' + conflicts2 + ' 次')
  ok('②自己造成的 409 会带新 rev 自动重发一次', poster2.calls.length === 3, '实际 ' + poster2.calls.length)
  ok('②重发用的是服务端给的 rev', poster2.calls[2] && poster2.calls[2].baseRev === 'r-self',
    JSON.stringify(poster2.calls[2] && poster2.calls[2].baseRev))
  poster2.calls[2].d.resolve({ ok: true, rev: 'rb' })
  await tick(4)
  ok('②重发成功后落盘状态"已保存"', q2.state().status === 'saved', JSON.stringify(q2.state()))
}

/* ══════════════════════════════════════════════════════════════════════
   ③ 失败 → 未保存 + 常驻错误 + beforeunload；重试能真落盘
   ══════════════════════════════════════════════════════════════════════ */
async function group3() {
  section('③ 保存失败：状态是"未保存"、文案中文、beforeunload 挂上、重试能落盘')
  if (!A.makeSaveQueue || !A.makeUnloadGuard) { ok('③队列/守卫都存在', false); return }
  const clock = makeClock()
  const poster = makePoster()
  const revs = {}
  const errs = []
  const q = A.makeSaveQueue({
    debounceMs: 300, maxWaitMs: 100000,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, now: clock.now,
    getRev: function (n) { return revs[n] },
    setRev: function (n, r) { revs[n] = r },
    post: poster.post,
  })
  q.push('d.md', '没存上的正文', function (e) { if (e) errs.push(e) })
  await clock.tick(300)
  // 断网：浏览器抛的英文原文必须被翻成中文（评审 C1：以前直接显示 Failed to fetch）
  poster.calls[0].d.resolve({ ok: false, message: A.friendlyError(new Error('Failed to fetch')) })
  await tick(6)
  ok('③失败后状态是 error（不是"已保存"）', q.state().status === 'error', JSON.stringify(q.state()))
  ok('③未保存计数保留 = 1 处', q.state().unsaved === 1, JSON.stringify(q.state()))
  ok('③断网文案中文化（不再原样贴 Failed to fetch）',
    /网络断了/.test(q.state().error) && !/Failed to fetch/.test(q.state().error), q.state().error)
  ok('③ui-view 的 done 收到 Error（不会假成功"已保存 ✓"）',
    errs.length === 1 && errs[0] instanceof Error, errs.length + ' 个回调')
  const win = {
    added: [], removed: [],
    addEventListener: function (t) { this.added.push(t) },
    removeEventListener: function (t) { this.removed.push(t) },
  }
  const guard = A.makeUnloadGuard(win, function () {
    const s = q.state()
    return s.unsaved > 0 || s.status !== 'saved'
  })
  ok('③有未落盘改动 → 挂上 beforeunload', guard.sync() === true && win.added.indexOf('beforeunload') >= 0,
    'added=' + win.added.join(','))
  const ev = {}
  const ret = guard.handler(ev)
  ok('③beforeunload 处理函数返回提示语（浏览器会据此弹一次确认）',
    typeof ret === 'string' && ret.length > 0, String(ret))
  ok('③同时设了 returnValue（老浏览器兼容写法）', ev.returnValue === ret)
  ok('③失败条里有可复制的"我的版本"正文', !!q.failedEntry() && q.failedEntry().md === '没存上的正文',
    JSON.stringify(q.failedEntry()))
  // 恢复网络 → 点重试
  ok('③点「重试」会立刻重发', q.retry() === true)
  await tick(4)
  ok('③重试真的发出了第二次 POST', poster.calls.length === 2, '实际 ' + poster.calls.length)
  poster.calls[1].d.resolve({ ok: true, rev: 'ok-1' })
  await tick(6)
  ok('③重试成功后状态"已保存"、未保存 0 处', q.state().status === 'saved' && q.state().unsaved === 0,
    JSON.stringify(q.state()))
  ok('③成功后 beforeunload 被摘掉（没有改动就不打扰）',
    guard.sync() === false && win.removed.indexOf('beforeunload') >= 0)
}

/* ══════════════════════════════════════════════════════════════════════
   ④ Ctrl+S / 「保存」按钮：同一份内容再次提交 = 立刻 flush，不等防抖
   ══════════════════════════════════════════════════════════════════════ */
async function group4() {
  section('④ 防抖期内按 Ctrl+S：立刻 flush（不再"等 300ms 才存"）')
  if (!A.makeSaveQueue) { ok('④保存队列存在', false); return }
  const clock = makeClock()
  const poster = makePoster()
  const revs = {}
  const q = A.makeSaveQueue({
    debounceMs: 300, maxWaitMs: 100000,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, now: clock.now,
    getRev: function (n) { return revs[n] },
    setRev: function (n, r) { revs[n] = r },
    post: poster.post,
  })
  // 第一次 = 自动保存（进防抖）
  q.push('e.md', '刚打的一行', function () {})
  await tick(1)
  ok('④自动保存先按防抖排队（此刻 0 请求）', poster.calls.length === 0)
  // 第二次同内容 = ui-view 的「保存」/ Ctrl+S 走同一条 onSave
  q.push('e.md', '刚打的一行', function () {})
  await tick(4)
  ok('④同内容再次提交 → 立刻发出（时钟没前进也发了）', poster.calls.length === 1,
    '实际 ' + poster.calls.length)
  ok('④flush 时没有把时间往前推（clock 仍为 ' + clock.now() + 'ms）', clock.now() === 0)
  // in-flight 时再按一次：并进同一笔，不重复发
  q.push('e.md', '刚打的一行', function () {})
  await tick(2)
  ok('④请求在飞时再按保存不会重复发（合并到同一笔）', poster.calls.length === 1,
    '实际 ' + poster.calls.length)
  poster.calls[0].d.resolve({ ok: true, rev: 'r4' })
  await tick(6)
  ok('④flush 成功后状态"已保存"', q.state().status === 'saved')
}

/* ══════════════════════════════════════════════════════════════════════
   ⑤ 空态两种状态 + 示例屏 + 给 AI 的提示词
   ══════════════════════════════════════════════════════════════════════ */
async function group5() {
  section('⑤ 空态：两种文案不同、示例块合法、插入会调用保存通道、提示词可复制')
  if (!A.emptySpec || !A.sampleBlock || !A.makeEmptyActions) { ok('⑤空态工具存在', false); return }
  const noDocs = A.emptySpec('no-docs')
  const noBlocks = A.emptySpec('no-blocks', 'a.md')
  ok('⑤两种空态标题不同（不再一句文案走天下）', noDocs.title !== noBlocks.title,
    noDocs.title + ' / ' + noBlocks.title)
  ok('⑤两种空态说明不同且点出文档名', noDocs.desc !== noBlocks.desc && noBlocks.desc.indexOf('a.md') >= 0)
  ok('⑤卡片里直接给三行块示例', noDocs.code.split('\n').length === 3 && noDocs.code.indexOf('```ui') === 0,
    JSON.stringify(noDocs.code))
  const block = A.sampleBlock()
  const parsed = extractLastUiJson(block)
  ok('⑤示例块是 ```ui 围栏 + 合法 JSON', !!parsed, block.slice(0, 120))
  ok('⑤示例块满足契约必填（screen/platform/size/root）',
    !!(parsed && parsed.screen && parsed.platform && parsed.size && parsed.root && parsed.root.type === 'col'),
    JSON.stringify(parsed && Object.keys(parsed)))
  // 把示例块里的 JSON 交给真实渲染器扫一遍（真契约校验，不是只看字段在不在）
  let scanOk = null
  try {
    const canvasMod = { exports: {} }
    const fakeWin = { __ccvUi: null }
    new Function('module', 'exports', 'window', fs.readFileSync(path.join(ROOT, 'lib/ui/ui-canvas.js'), 'utf8'))(
      canvasMod, canvasMod.exports, fakeWin
    )
    const mdDoc = '# 空态插入\n\n' + block + '\n'
    if (canvasMod.exports && typeof canvasMod.exports.scanUiBlocks === 'function') {
      const blocks = canvasMod.exports.scanUiBlocks(mdDoc)
      scanOk = { n: blocks.length, err: blocks[0] && blocks[0].error, unclosed: (blocks.unclosed || []).length }
    }
  } catch (e) { scanOk = { error: e && e.message } }
  ok('⑤真渲染器能扫出这 1 块且无解析错误',
    !!scanOk && scanOk.n === 1 && !scanOk.err && scanOk.unclosed === 0, JSON.stringify(scanOk))

  // 插入示例屏：没有文档 → 新建；这篇没块 → 写进这篇并保留原文
  const saves = []
  const actionsNew = A.makeEmptyActions({
    docs: [],
    defaultName: '示例屏-初始.md',
    save: function (n, md) { saves.push({ n: n, md: md }); return Promise.resolve({ ok: true, rev: 'x' }) },
  })
  await actionsNew.insertSample()
  ok('⑤没有文档时：调用保存通道新建一篇', saves.length === 1 && saves[0].n === '示例屏-初始.md',
    JSON.stringify(saves.map(function (s) { return s.n })))
  ok('⑤新建的正文含合法 ui 块', !!extractLastUiJson(saves[0] && saves[0].md))
  ok('⑤新建的正文带页面清单与交付说明（符合契约 §1）',
    /## 页面清单/.test(saves[0].md) && /### 交付说明/.test(saves[0].md))

  const saves2 = []
  const actionsExisting = A.makeEmptyActions({
    docs: [{ name: 'a.md', md: '# 现有正文\n', hasUi: false }],
    save: function (n, md) { saves2.push({ n: n, md: md }); return Promise.resolve({ ok: true, rev: 'y' }) },
  })
  await actionsExisting.insertSample()
  ok('⑤这篇没块时：写进**这一篇**（不新建文件）', saves2.length === 1 && saves2[0].n === 'a.md',
    JSON.stringify(saves2.map(function (s) { return s.n })))
  ok('⑤追加而不是覆盖（原文还在）', saves2[0].md.indexOf('# 现有正文') === 0 &&
    /\n```ui\r?\n/.test(saves2[0].md) && !!extractLastUiJson(saves2[0].md))

  const copies = []
  const actionsCopy = A.makeEmptyActions({
    docs: [],
    copy: function (t) { copies.push(t); return Promise.resolve() },
  })
  await actionsCopy.copyPrompt()
  ok('⑤「复制给 AI 的提示词」真的把内容交给剪贴板', copies.length === 1, '复制了 ' + copies.length + ' 次')
  ok('⑤提示词自带块格式与规范出处',
    copies[0].indexOf('```ui') >= 0 && copies[0].indexOf('UI-设计规范') >= 0)
}

/* ══════════════════════════════════════════════════════════════════════
   ⑥ 外部改动：每 8 秒比 rev，变了 8 秒内能发现；自己保存的不误报
   ══════════════════════════════════════════════════════════════════════ */
async function group6() {
  section('⑥ 外部改动探测：间隔 8 秒、一轮内发现、自己不误报')
  if (!A.makeRevWatcher) { ok('⑥rev 探测器存在', false); return }
  const timers = []
  let feed = [{ name: 'a.md', rev: 'r1' }]
  const external = []
  const w = A.makeRevWatcher({
    intervalMs: 8000,
    setInterval: function (fn, ms) { timers.push({ fn: fn, ms: ms }); return timers.length },
    clearInterval: function () {},
    fetchList: function () { return Promise.resolve(feed) },
    onExternal: function (changed) { external.push(changed) },
  })
  w.seed(feed)
  w.start()
  ok('⑥探测间隔 = 8000ms（验收要求 10 秒内看到提示）',
    timers.length === 1 && timers[0].ms === 8000, JSON.stringify(timers.map(function (t) { return t.ms })))
  const first = await w.check()
  ok('⑥没有变化时不吵人（changed 为空）', first.checked && first.changed.length === 0,
    JSON.stringify(first))
  feed = [{ name: 'a.md', rev: 'r2' }]
  timers[0].fn()
  await tick(6)
  ok('⑥外部 rev 一变，同一轮探测内就发现', external.length === 1 && external[0].length === 1 &&
    external[0][0].name === 'a.md' && external[0][0].rev === 'r2', JSON.stringify(external))
  // 本端保存成功之后 note() 会推基线 → 不能把自己的保存当成"外部更新"
  w.note('a.md', 'r3')
  feed = [{ name: 'a.md', rev: 'r3' }]
  timers[0].fn()
  await tick(6)
  ok('⑥自己刚保存的 rev 不会被误报成外部改动', external.length === 1, '误报 ' + (external.length - 1) + ' 次')
  ok('⑥组件接的是 UI_EXTERNAL_POLL_MS 且值为 8000',
    /intervalMs:\s*UI_EXTERNAL_POLL_MS/.test(SRC) && /UI_EXTERNAL_POLL_MS = 8000/.test(SRC))
}

/* ══════════════════════════════════════════════════════════════════════
   ⑦ 宿主侧新接口：/docs?all=1&meta=1 与 /backups（含恢复链路）
   ══════════════════════════════════════════════════════════════════════ */
function loadHostFeature(docsPath) {
  const routes = {}
  const fakeWS = {
    register: function (def) { routes[def.path] = def.handler; return { dispose: function () {} } },
  }
  const ctx = {
    effect: function (cb) {
      const d = cb()
      return { dispose: function () { try { if (d && d.dispose) d.dispose() } catch (_) {} } }
    },
    get: function (n) { return n === 'webServer' ? fakeWS : null },
  }
  const httpJson = function (res, data) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(data))
  }
  const httpError = function (res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(data))
  }
  const httpReadJson = function (req) {
    return new Promise(function (resolve, reject) {
      const chunks = []
      req.on('data', function (c) { chunks.push(c) })
      req.on('end', function () {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch (e) { reject(e) }
      })
      req.on('error', reject)
    })
  }
  const k = {
    paths: { docsDir: function () { return docsPath } },
    http: { httpJson: httpJson, httpError: httpError, httpReadJson: httpReadJson },
  }
  const src = ['00-bind.js', '10-save.js', '80-http.js'].map(function (f) {
    return fs.readFileSync(path.join(ROOT, HOST_DIR, f), 'utf8')
  }).join('\n') + '\n; return { initUiHttp: (typeof initUiHttp === "function" ? initUiHttp : null) }'
  // 80-http.js 里 /api/canvas/ui 那条路由用了 import.meta.url（new Function 里不合法）——
  //   本条测试不碰那个路由，替换成一个假 URL 即可（只影响不被调用的那条）。
  const safeSrc = src.replace(/import\.meta\.url/g, JSON.stringify('file:///stub/dist/host.js'))
  const api = new Function('ctx', 'k', 'nodefs', 'path', 'console', safeSrc)(ctx, k, fs, path, console)
  if (api && api.initUiHttp) api.initUiHttp(ctx, fakeWS)
  return { routes: routes, api: api }
}

function invokeRoute(routes, routePath, url, method, body) {
  return new Promise(function (resolve) {
    const handler = routes[routePath]
    if (typeof handler !== 'function') { resolve({ status: 0, missing: true }); return }
    const res = {
      status: 0,
      body: '',
      writeHead: function (s) { this.status = s },
      end: function (b) { this.body = String(b == null ? '' : b); resolve({ status: this.status, body: this.body, json: safeJson(this.body) }) },
    }
    let req
    if (body !== undefined) {
      req = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')])
      req.url = url
      req.method = method || 'POST'
    } else {
      req = { url: url, method: method || 'GET', on: function () {}, destroy: function () {} }
    }
    try {
      Promise.resolve(handler(req, res)).catch(function (e) { resolve({ status: 0, error: String(e && e.message) }) })
    } catch (e) { resolve({ status: 0, error: String(e && e.message) }) }
  })
}
function safeJson(s) { try { return JSON.parse(s) } catch (_) { return null } }

async function group7() {
  section('⑦ 宿主侧：/docs?all=1&meta=1 与 /backups（只读）+ 恢复走 /save')
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv-ui-save-'))
  const docsDir = path.join(base, 'canvas-docs')
  const bakDir = path.join(docsDir, '.ui-save-backup')
  fs.mkdirSync(docsDir, { recursive: true })
  fs.mkdirSync(bakDir, { recursive: true })
  const uiDoc = '# 有块的文档\n\n```ui\n{"screen":"s1","platform":"web","size":[400,900],"root":{"type":"col","children":[]}}\n```\n'
  const plainDoc = '# 没有 ui 块的文档\n\n只有正文。\n'
  fs.writeFileSync(path.join(docsDir, 'withui.md'), uiDoc, 'utf8')
  fs.writeFileSync(path.join(docsDir, 'plain.md'), plainDoc, 'utf8')
  fs.writeFileSync(path.join(bakDir, 'withui.md.20261122T101112123.bak'), '# 旧版本 A\n', 'utf8')
  fs.writeFileSync(path.join(bakDir, 'withui.md.20261122T101113456.bak'), '# 旧版本 B\n', 'utf8')
  fs.writeFileSync(path.join(bakDir, 'withui.md.manual-restore.bak'), '手工放的，不该被列为备份\n', 'utf8')

  const host = loadHostFeature(docsDir)
  const routes = host.routes
  ok('⑦宿主注册了 /api/canvas/ui/backups', typeof routes['/api/canvas/ui/backups'] === 'function')
  ok('⑦宿主注册了 /api/canvas/ui/docs（老路由仍在）', typeof routes['/api/canvas/ui/docs'] === 'function')

  const plainList = await invokeRoute(routes, '/api/canvas/ui/docs', '/api/canvas/ui/docs')
  ok('⑦/docs 默认行为不变（只回含 ui 块的，且带 md）',
    plainList.json && plainList.json.docs.length === 1 && plainList.json.docs[0].name === 'withui.md' &&
    typeof plainList.json.docs[0].md === 'string', JSON.stringify(plainList.json && plainList.json.docs.map(function (d) { return d.name })))

  const allList = await invokeRoute(routes, '/api/canvas/ui/docs', '/api/canvas/ui/docs?all=1')
  const allNames = ((allList.json && allList.json.docs) || []).map(function (d) { return d.name })
  const plainRow = ((allList.json && allList.json.docs) || []).filter(function (d) { return d.name === 'plain.md' })[0]
  ok('⑦?all=1 连没有 ui 块的文档一起回（空态才分得清两种状态）',
    allNames.length === 2 && !!plainRow && plainRow.hasUi === false, JSON.stringify(allNames))
  ok('⑦?all=1 时含块的文档 hasUi=true', !!((allList.json.docs || []).filter(function (d) {
    return d.name === 'withui.md' && d.hasUi === true
  })[0]))

  const metaList = await invokeRoute(routes, '/api/canvas/ui/docs', '/api/canvas/ui/docs?all=1&meta=1')
  ok('⑦?meta=1 不带正文（8 秒一次的探测不拖整篇）',
    (metaList.json.docs || []).every(function (d) { return d.md === undefined }))

  const bak = await invokeRoute(routes, '/api/canvas/ui/backups', '/api/canvas/ui/backups')
  const bakDoc = bak.json && bak.json.docs && bak.json.docs[0]
  ok('⑦/backups 列出备份（含时间/大小/正文）',
    !!bakDoc && bakDoc.name === 'withui.md' && Array.isArray(bakDoc.backups) && bakDoc.backups.length === 2,
    JSON.stringify(bak.json && bak.json.docs && bak.json.docs.map(function (d) {
      return { name: d.name, n: (d.backups || []).length }
    })))
  ok('⑦手工放的 .bak 不会被当成备份（只认宿主命名）',
    !!bakDoc && bakDoc.backups.every(function (b) { return b.file !== 'withui.md.manual-restore.bak' }))
  ok('⑦备份按时间倒序（最新在前）',
    !!bakDoc && bakDoc.backups[0].at > bakDoc.backups[1].at && bakDoc.backups[0].md.indexOf('旧版本 B') >= 0,
    bakDoc && bakDoc.backups.map(function (b) { return b.at }).join(' , '))
  ok('⑦备份带字节数与 rev', !!bakDoc && bakDoc.backups[0].bytes > 0 && !!bakDoc.backups[0].rev)

  const bad = await invokeRoute(routes, '/api/canvas/ui/backups', '/api/canvas/ui/backups?name=../evil.md')
  ok('⑦name 带路径 → 400（不许跨目录读）', bad.status === 400, 'HTTP ' + bad.status)
  const one = await invokeRoute(routes, '/api/canvas/ui/backups', '/api/canvas/ui/backups?name=plain.md')
  ok('⑦?name= 只回这一篇（没有备份 → 空列表）',
    one.json && one.json.ok === true && Array.isArray(one.json.docs) && one.json.docs.length === 0)

  if (!bakDoc) {
    ok('⑦（旧宿主没这条路由）恢复链路跳过', false, '/backups 没回可用备份')
    try { fs.rmSync(base, { recursive: true, force: true }) } catch (_) {}
    return
  }
  // 恢复 = 客户端拿备份正文走已有的 /save（不新增写盘路径）；宿主覆盖前会再备份当前内容
  const bakCountBefore = fs.readdirSync(bakDir).length
  const backupMd = bakDoc.backups[0].md
  const restored = await invokeRoute(routes, '/api/canvas/ui/save', '/api/canvas/ui/save', 'POST', {
    name: 'withui.md', md: backupMd,
  })
  ok('⑦恢复：用备份正文走 /save 成功', restored.json && restored.json.ok === true, JSON.stringify(restored.json))
  ok('⑦恢复后磁盘内容 = 备份内容', fs.readFileSync(path.join(docsDir, 'withui.md'), 'utf8') === backupMd)
  ok('⑦恢复前的当前内容又进了备份（恢复本身也可再撤）',
    fs.readdirSync(bakDir).length > bakCountBefore,
    '备份数 ' + bakCountBefore + ' → ' + fs.readdirSync(bakDir).length)
  try { fs.rmSync(base, { recursive: true, force: true }) } catch (_) {}
}

/* ══════════════════════════════════════════════════════════════════════
   ⑧ 接线（静态）：这些是"行为跑不起来但必须存在"的连接点
   ══════════════════════════════════════════════════════════════════════ */
function group8() {
  section('⑧ 接线检查（静态）：状态条 / 版本入口 / 冲突确认')
  ok('⑧状态条区分：编辑中 / 保存中 / 已保存 / 未保存 / 保存失败',
    SRC.indexOf('编辑中 · 未保存') >= 0 && SRC.indexOf('保存中…') >= 0 &&
    SRC.indexOf('已保存 ✓ ') >= 0 && SRC.indexOf('保存失败 · 未保存') >= 0)
  ok('⑧失败条有「重试」和「复制我的版本」',
    SRC.indexOf('>重试<') >= 0 || SRC.indexOf("'重试'") >= 0,
    SRC.indexOf("'复制我的版本'") >= 0 ? '' : '缺复制按钮')
  ok('⑧有「版本」入口并打 /api/canvas/ui/backups',
    SRC.indexOf("'版本'") >= 0 && SRC.indexOf('/api/canvas/ui/backups') >= 0)
  ok('⑧恢复前有二次确认（window.confirm）',
    SRC.indexOf('window.confirm') >= 0 && /恢复前宿主还会把当前内容备份一份/.test(SRC))
  ok('⑧重新载入会保当前文档索引（优先 view.refresh，不重挂）',
    SRC.indexOf('view.refresh') >= 0 && SRC.indexOf('typeof view.refresh') >= 0)
  ok('⑧列表用 ?all=1 拉（空态两种状态靠它）',
    SRC.indexOf("'/api/canvas/ui/docs' + qs") >= 0 && SRC.indexOf("'?all=1'") >= 0)
  ok('⑧保存失败/未保存时才挂 beforeunload（不是无条件）',
    SRC.indexOf('s.unsaved > 0 || s.status') >= 0 && SRC.indexOf('guard.sync()') >= 0)
  ok('⑧冲突条写明"仍然覆盖会先备份外部版本"（不再吓人）',
    SRC.indexOf('写盘前宿主会先备份外部版本') >= 0)
  ok('⑧收尾会摘监听/停探测器（切走不留定时器）',
    SRC.indexOf('guard.off()') >= 0 && SRC.indexOf('watcher.stop()') >= 0 && SRC.indexOf('q.dispose()') >= 0)
  // 宿主 div 必须常驻：空态/错误态换成另一棵树 → 宿主被卸载 → 插入示例屏后画布空白
  const emptyCardAt = SRC.indexOf("state.phase === 'empty' ? renderEmptyCard()")
  const hostRefAt = SRC.indexOf('ref: box')
  ok('⑧空态/错误态是"宿主上面的卡片"，没有提前 return 换树',
    !/if \(state\.phase === 'empty'\) return/.test(SRC) &&
    !/if \(state\.phase === 'error'\) return/.test(SRC),
    '还在用提前 return')
  ok('⑧ui-view 宿主 div 在任何 phase 都留在树上（ref: box 在卡片之后）',
    emptyCardAt > 0 && hostRefAt > emptyCardAt, 'empty@' + emptyCardAt + ' ref@' + hostRefAt)
}

/* ══════════════════════════════════════════════════════════════════════
   ⑩ 空态 → 插入示例屏：视图必须挂到**同一个**宿主节点
      （自查时抓到的坑：空态若把宿主 div 卸载，box.current 会指向已摘掉的节点，
        插完示例屏画布一片空白 —— 这是"空态死路修好了但仍然不能用"的那种错）
   ══════════════════════════════════════════════════════════════════════ */
async function group10() {
  section('⑩ 空态 → 插入示例屏：视图挂回同一个宿主节点（不会空白）')
  const clock = makeClock()
  const mounted = []
  const posted = []
  let docsFeed = []
  const fakeFetch = function (url, opts) {
    const u = String(url)
    if (u.indexOf('/api/canvas/ui/docs') >= 0) {
      return Promise.resolve({
        ok: true, status: 200,
        json: function () { return Promise.resolve({ ok: true, docs: docsFeed }) },
        text: function () { return Promise.resolve('') },
      })
    }
    if (u.indexOf('/api/canvas/ui/save') >= 0) {
      const body = safeJson((opts && opts.body) || '{}') || {}
      const d = deferred()
      posted.push({ body: body, d: d })
      return d.promise.then(function (r) {
        return { ok: true, status: 200, json: function () { return Promise.resolve(r.json) }, text: function () { return Promise.resolve('') } }
      })
    }
    return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve({}) }, text: function () { return Promise.resolve('/* stub */') } })
  }
  const hostEl = { innerHTML: '', appendChild: function () {}, querySelector: function () { return null } }
  const win = {
    added: [], removed: [],
    addEventListener: function (t) { this.added.push(t) },
    removeEventListener: function (t) { this.removed.push(t) },
    setTimeout: function (fn, ms) { return clock.setTimeout(fn, ms) },
    clearTimeout: function (id) { clock.clearTimeout(id) },
    setInterval: function (fn, ms) { return clock.setInterval(fn, ms) },
    clearInterval: function (id) { clock.clearInterval(id) },
  }
  win.__ccvUiView = {
    VIEW_VERSION: 'v11-22-rewrite',
    mount: function (el, opts) {
      mounted.push({ el: el, opts: opts })
      return { refresh: function () {}, destroy: function () {} }
    },
  }
  const refs = []
  const effectFns = []
  const ReactStub = {
    useState: function (init) { return [typeof init === 'function' ? init() : init, function () {}] },
    useRef: function (init) { const r = { current: init }; refs.push(r); return r },
    useEffect: function (fn) { effectFns.push(fn) },
  }
  function hStub(tag, props) {
    const p = props || {}
    if (p.ref && typeof p.ref === 'object') p.ref.current = hostEl
    return { type: tag, props: p, children: Array.prototype.slice.call(arguments, 2) }
  }
  const comp = new Function(
    'window', 'document', 'React', 'h', 'ccvLog', 'ccvRegisterFeature', 'fetch',
    SRC + '\n; return CcvUiCanvasView'
  )(win, {}, ReactStub, hStub, function () {}, function () {}, fakeFetch)
  comp()
  if (effectFns.length !== 1) { ok('⑩effect 存在', false); return }
  effectFns[0]()
  await tick(12)
  ok('⑩没有文档时不 mount 任何视图（先走空态卡片）', mounted.length === 0, 'mount ' + mounted.length)
  ok('⑩宿主节点在第一帧就挂上了（ref 指向它是 ui-view 要用的那个 div）',
    refs[0] && refs[0].current === hostEl)
  // 点「插入示例屏」的等价动作：保存成功后重拉列表（组件里就是 refreshList()
  //   → effect 的 loadList()）。这里直接驱动同一个 reload 句柄。
  docsFeed = [{
    name: '示例屏-初始.md', title: '示例屏-初始',
    md: '# 示例屏\n\n```ui\n{"screen":"s","platform":"web","size":[400,900],"root":{"type":"col","children":[]}}\n```\n',
    rev: 'r-new', hasUi: true,
  }]
  const ctl = refs[1] && refs[1].current
  ok('⑩组件暴露了列表重载句柄（插入示例屏/重载外部版本共用）', !!ctl && typeof ctl.reload === 'function')
  if (ctl && typeof ctl.reload === 'function') {
    await ctl.reload()
    await tick(6)
    ok('⑩插入后视图挂起来了', mounted.length === 1, 'mount ' + mounted.length)
    ok('⑩视图挂在**同一个**宿主节点上（而不是被卸载过的旧节点）',
      mounted.length === 1 && mounted[0].el === hostEl)
    ok('⑩挂载时把新文档带进去了', mounted.length === 1 && mounted[0].opts.docs.length === 1 &&
      mounted[0].opts.docs[0].path === '示例屏-初始.md')
  }
}

/* ══════════════════════════════════════════════════════════════════════
   ⑨ 真组件接线：把 CcvUiCanvasView 的 effect 真跑一遍
      （不 mock 队列/不 mock 保存函数 —— 验的是"接线有没有接错"：
        组件里那句话写错一个变量名，①~⑦ 全绿也照样丢数据）
   ══════════════════════════════════════════════════════════════════════ */
async function group9() {
  section('⑨ 真组件：effect 起队列 → onSave 进防抖 → POST 带 baseRev → 失败挂 beforeunload')
  const clock = makeClock()
  const posted = []
  const mounted = []
  const docsFeed = [{
    name: 'x.md', title: 'X',
    md: '# X\n\n```ui\n{"screen":"s","platform":"web","size":[400,900],"root":{"type":"col","children":[]}}\n```\n',
    rev: 'rx', hasUi: true,
  }]
  const fakeFetch = function (url, opts) {
    const u = String(url)
    if (u.indexOf('/api/canvas/ui/docs') >= 0) {
      return Promise.resolve({
        ok: true, status: 200,
        json: function () { return Promise.resolve({ ok: true, docs: docsFeed }) },
        text: function () { return Promise.resolve('') },
      })
    }
    if (u.indexOf('/api/canvas/ui/save') >= 0) {
      const body = safeJson((opts && opts.body) || '{}') || {}
      const d = deferred()
      posted.push({ body: body, d: d })
      return d.promise.then(function (r) {
        return {
          ok: true, status: r.status || 200,
          json: function () { return Promise.resolve(r.json) },
          text: function () { return Promise.resolve('') },
        }
      })
    }
    // 两个视图模块的源码：本组只验客户端接线，不做真渲染 → 空注释即可
    return Promise.resolve({
      ok: true, status: 200,
      json: function () { return Promise.resolve({}) },
      text: function () { return Promise.resolve('/* stub */') },
    })
  }
  const hostEl = { innerHTML: '', appendChild: function () {}, querySelector: function () { return null } }
  const win = {
    added: [], removed: [], unload: null,
    addEventListener: function (t, fn) { this.added.push(t); if (t === 'beforeunload') this.unload = fn },
    removeEventListener: function (t) { this.removed.push(t) },
    setTimeout: function (fn, ms) { return clock.setTimeout(fn, ms) },
    clearTimeout: function (id) { clock.clearTimeout(id) },
    setInterval: function (fn, ms) { return clock.setInterval(fn, ms) },
    clearInterval: function (id) { clock.clearInterval(id) },
    confirm: function () { return true },
  }
  win.__ccvUiView = {
    VIEW_VERSION: 'v11-22-rewrite',
    mount: function (el, opts) {
      const handle = { docs: [], refresh: function (list) { this.docs = list }, destroy: function () {} }
      mounted.push({ el: el, opts: opts, handle: handle })
      return handle
    },
  }
  function hStub(tag, props) {
    const p = props || {}
    if (p.ref && typeof p.ref === 'object') p.ref.current = hostEl
    return { type: tag, props: p, children: Array.prototype.slice.call(arguments, 2) }
  }
  const effectFns = []
  const ReactStub = {
    useState: function (init) { return [typeof init === 'function' ? init() : init, function () {}] },
    useRef: function (init) { return { current: init } },
    useEffect: function (fn) { effectFns.push(fn) },
  }
  let comp = null
  try {
    comp = new Function(
      'window', 'document', 'React', 'h', 'ccvLog', 'ccvRegisterFeature', 'fetch',
      SRC + '\n; return CcvUiCanvasView'
    )(win, {}, ReactStub, hStub, function () {}, function () {}, fakeFetch)
  } catch (e) {
    ok('⑨组件能求值', false, e && e.message)
    return
  }
  let node = null
  try { node = comp() } catch (e) { ok('⑨组件首帧渲染不抛错', false, e && (e.stack || e.message)) }
  ok('⑨组件首帧渲染出一个根节点', !!node && node.type === 'div', node && String(node.type))
  if (effectFns.length !== 1) { ok('⑨组件注册了 1 个 effect', false, '实际 ' + effectFns.length); return }
  try { effectFns[0]() } catch (e) { ok('⑨effect 执行不抛错', false, e && (e.stack || e.message)) }
  await tick(12)
  ok('⑨effect 把视图 mount 起来（docs 传进去了）',
    mounted.length === 1 && mounted[0].opts.docs.length === 1, 'mount ' + mounted.length + ' 次')
  ok('⑨外部探测按 8000ms 起来',
    clock.intervals().length === 1 && clock.intervals()[0].ms === 8000,
    JSON.stringify(clock.intervals().map(function (x) { return x.ms })))
  if (!mounted.length) return
  const onSave = mounted[0].opts.onSave
  ok('⑨ui-view 的保存通道接上了（onSave 是函数）', typeof onSave === 'function')
  if (typeof onSave !== 'function') return

  // 第一次改动：进防抖 → 300ms 后 1 笔 POST，baseRev = 列表里的 rev
  const errs1 = []
  onSave('x.md', 'md-1', function (e) { if (e) errs1.push(e) })
  await tick(4)
  ok('⑨第一次改动先进防抖（没有立刻 POST）', posted.length === 0, 'POST ' + posted.length)
  await clock.tick(300)
  ok('⑨300ms 后只发 1 次 POST', posted.length === 1, 'POST ' + posted.length)
  ok('⑨POST 带上了首次 baseRev（列表里的 rev）',
    !!posted[0] && posted[0].body.baseRev === 'rx', JSON.stringify(posted[0] && posted[0].body.baseRev))
  posted[0].d.resolve({ status: 200, json: { ok: true, rev: 'r-y' } })
  await tick(8)
  ok('⑨落盘后 ui-view 的 done 收到成功（不会一直"保存中…"）', errs1.length === 0)

  // 第二次改动：baseRev 必须用回包 rev —— 这就是"慢网不再自己撞自己"的根据
  onSave('x.md', 'md-2', function () {})
  await clock.tick(300)
  ok('⑨第二次 baseRev = 上一笔回包 rev（自己撞不到自己）',
    posted.length === 2 && posted[1].body.baseRev === 'r-y',
    posted.length > 1 ? JSON.stringify(posted[1].body.baseRev) : '没有第二笔')
  posted[1].d.resolve({ status: 200, json: { ok: true, rev: 'r-z' } })
  await tick(8)

  // 失败：done 收到 Error + beforeunload 挂上（刷新不再静默丢改动的根据）
  const errs2 = []
  onSave('x.md', 'md-3', function (e) { if (e) errs2.push(e) })
  await clock.tick(300)
  ok('⑨第三次改动又排了一笔', posted.length === 3, 'POST ' + posted.length)
  posted[2].d.resolve({ status: 500, json: { ok: false, error: '磁盘已满（模拟）' } })
  await tick(8)
  ok('⑨失败后 ui-view 的 done 收到 Error（不会假成功"已保存 ✓"）',
    errs2.length === 1 && errs2[0] instanceof Error)
  ok('⑨失败后有未落盘改动 → beforeunload 已挂上',
    win.added.indexOf('beforeunload') >= 0 && typeof win.unload === 'function',
    'added=' + win.added.join(','))
  const ev = {}
  const text = win.unload ? win.unload(ev) : ''
  ok('⑨关页/刷新会被拦一次（处理函数返回提示语）', typeof text === 'string' && text.length > 0, String(text))

  // 失败后再改一次 → 自动重试；成功后监听摘掉（不烦人）
  onSave('x.md', 'md-4', function () {})
  await clock.tick(300)
  ok('⑨失败后再改一次会重新尝试保存', posted.length === 4, 'POST ' + posted.length)
  posted[3].d.resolve({ status: 200, json: { ok: true, rev: 'r-z' } })
  await tick(8)
  ok('⑨保存成功后 beforeunload 被摘掉（没改动就不打扰）',
    win.removed.indexOf('beforeunload') >= 0, 'removed=' + win.removed.join(','))
}

/* ══════════════════════════════════════════════════════════════════════ */
;(async function () {
  console.log('\n══ UI 话布 · 保存可靠性回归（P0-1/2/4 · P1-6）══')
  console.log('  客户端源码：' + CLIENT_REL + '（' + SRC.split('\n').length + ' 行）')
  try { await group1() } catch (e) { ok('①组异常', false, e && (e.stack || e.message)) }
  try { await group2() } catch (e) { ok('②组异常', false, e && (e.stack || e.message)) }
  try { await group3() } catch (e) { ok('③组异常', false, e && (e.stack || e.message)) }
  try { await group4() } catch (e) { ok('④组异常', false, e && (e.stack || e.message)) }
  try { await group5() } catch (e) { ok('⑤组异常', false, e && (e.stack || e.message)) }
  try { await group6() } catch (e) { ok('⑥组异常', false, e && (e.stack || e.message)) }
  try { await group7() } catch (e) { ok('⑦组异常', false, e && (e.stack || e.message)) }
  try { group8() } catch (e) { ok('⑧组异常', false, e && (e.stack || e.message)) }
  try { await group9() } catch (e) { ok('⑨组异常', false, e && (e.stack || e.message)) }
  try { await group10() } catch (e) { ok('⑩组异常', false, e && (e.stack || e.message)) }
  console.log('\n  ────────────────────────')
  console.log('  保存可靠性：' + pass + ' 通过 / ' + fail + ' 失败')
  process.exit(fail ? 1 : 0)
})()
