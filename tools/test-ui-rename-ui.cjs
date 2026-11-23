#!/usr/bin/env node
// UI 话布 · chips 重命名界面回归（2026-11-23）
//   node tools/test-ui-rename-ui.cjs
//
// 为什么要有这一份：
//   宿主接口（tools/test-ui-rename.cjs）只证明**服务端**会改名；
//   真正会让人丢数据 / 丢位置的是**客户端接错**这一层，而且错得非常安静：
//     · 改名的是"当前打开的那篇" → 刷新列表后如果按旧 path 找，planSelection 找不到
//       → 重挂视图 → 画面跳回第一篇（用户以为文件被换了内容）✗
//     · 队列里还有这篇没落盘的改动 → 先改名再保存 → 旧队列把**旧文件名**重新写出来，
//       磁盘上出现两份、用户改的东西还在旧名字里 ✗
//     · 外部探测表（path → rev 基线）不跟着改名 → 新文件的基线丢了：
//       之后别人改它再也发现不了（或误报一次外部更新）✗
//     · 409/400（重名/非法名）如果只是 console.warn → 用户看到 ✎ 点完没反应 ✗
//   → 这一份用**桩 fetch + 桩 DOM + 假 React** 把 src/client/features/ui-canvas.js 整份跑起来，
//     断言"入口 / 预填 / 提交 body / 选中不跳 / 失败可见 / 先 flush / 探测表迁移"都真的对。
//
// 覆盖（任务书 ①~⑧）：
//   ① chip 上有 ✎ 入口（悬停才出现；点了不会顺带切换文档；重复补挂不重复）
//   ② 点 ✎ → 就地输入框，预填当前名（不带 .md / 不带项目前缀）；Esc 取消；失焦且没改就不发请求
//   ③ 提交成功 → body {from, to} 正确、列表刷新、**当前选中保持在新路径**（不重挂、不跳第一篇）、
//      下一次保存用宿主回的新 rev 当 baseRev
//   ④ 409 / 400 → chip 恢复原名 + 就地红字（宿主原文）+ 选中不变
//   ⑤ 客户端先挡：空 / 路径分隔符 / 非法字符 / 首尾点 → 就地提示、**一个请求都不发**
//   ⑥ 有未落盘改动 → 先 flush（save）再 rename（用桩检查调用顺序，并确认之后没有旧路径的写回）
//   ⑦ 外部探测表把旧 path 换成新 path（不误报，之后的外部改动仍能发现）
//   ⑧ 中文 / 空格 / emoji 名字能正常提交与显示（POST body 是 JSON，不做 URL 编码）
//
// 做法（与 tools/test-ui-proj-ui.cjs 同一套）：
//   · 客户端：整份源码塞进 new Function，注入 假React / h / window / document / fetch
//   · 桩 DOM：够 ui-view 的 chips 与我们的 ✎/输入框用（appendChild/insertBefore/事件冒泡/属性）
//   · 假 ui-view：**每次重画都整行重建 chips**（真实 ui-view 就是这样）→ 顺带钉住"补挂"逻辑
//   · 零依赖（只用 node 内置模块）；不动 lib/**、不碰宿主
//
// 环境变量 CCV_UI_SRC：指向另一份 ui-canvas.js（默认本仓库那份）。
//   用途：拿 HEAD 版源码跑同一份断言，证明这些断言对旧代码是真会红的（红→绿证据）。
'use strict'

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const CLIENT_REL = 'src/client/features/ui-canvas.js'
const SRC_FILE = process.env.CCV_UI_SRC
  ? path.resolve(process.env.CCV_UI_SRC)
  : path.join(ROOT, CLIENT_REL)

let pass = 0
let fail = 0
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); return true }
  fail++
  console.log('  ✗ ' + name + (extra != null ? ('\n      ' + String(extra).slice(0, 700)) : ''))
  return false
}
function section(title) { console.log('\n══ ' + title + ' ══') }

let SRC = ''
try { SRC = fs.readFileSync(SRC_FILE, 'utf8') } catch (e) {
  console.log('  ✗ 读不到客户端源码：' + SRC_FILE + '（' + (e && e.message) + '）')
  process.exit(1)
}

/* ══════════════════════════════════════════════════════════════════════
   装载：整份客户端零件 → 纯函数工厂（不 mock React 也能单独驱动）
   ══════════════════════════════════════════════════════════════════════ */
const WANT = [
  ['renameValidate', 'ccvUiRenameValidate'],
  ['renamePlan', 'ccvUiRenamePlan'],
  ['makeRenameActions', 'ccvUiMakeRenameActions'],
  ['makeRenameChips', 'ccvUiMakeRenameChips'],
  ['makeRevWatcher', 'ccvUiMakeRevWatcher'],
  ['makeSaveQueue', 'ccvUiMakeSaveQueue'],
  ['docPath', 'ccvUiDocPath'],
  ['splitDocPath', 'ccvUiSplitDocPath'],
  ['docFromHost', 'ccvUiDocFromHost'],
  ['projectDocs', 'ccvUiProjectDocs'],
  ['planSelection', 'ccvUiPlanSelection'],
]

function loadApi(src) {
  const tail = '\n; return {' + WANT.map(function (p) {
    // typeof 对"没声明的标识符"安全：旧代码没有这些工厂时给 null → 各组会红，而不是整份加载失败
    return p[0] + ': (typeof ' + p[1] + ' === "function" ? ' + p[1] + ' : null)'
  }).join(', ') + '}'
  const fn = new Function(
    'window', 'document', 'React', 'h', 'ccvLog', 'ccvRegisterFeature',
    src + tail
  )
  return fn({}, makeDocument(), {}, function (tag, props) {
    return { type: tag, props: props || {}, children: Array.prototype.slice.call(arguments, 2) }
  }, function () {}, function (def) { return def })
}
let A = null

/* ══════════════════════════════════════════════════════════════════════
   桩 DOM：只够 chips / ✎ / 输入框用
     · textContent 语义与浏览器一致（写会清空子节点）
     · 事件会**冒泡**（这样"点 ✎ 会不会顺带切文档"才测得出）
     · querySelectorAll 只支持三种选择器：'.class'、'[attr]'、'tag'
   ══════════════════════════════════════════════════════════════════════ */
function Style() { this._css = '' }
Object.defineProperty(Style.prototype, 'cssText', {
  get: function () { return this._css },
  // 真浏览器会解析 cssText → 这里也解析，断言才能按属性读（style.opacity / style.display）
  set: function (v) {
    this._css = String(v == null ? '' : v)
    const parts = this._css.split(';')
    for (let i = 0; i < parts.length; i++) {
      const at = parts[i].indexOf(':')
      if (at <= 0) continue
      const k = parts[i].slice(0, at).trim()
      const val = parts[i].slice(at + 1).trim()
      if (!k) continue
      this[k] = val
      this[k.replace(/-([a-z])/g, function (m, c) { return c.toUpperCase() })] = val
    }
  },
})
function El(tag) {
  this.tagName = String(tag || 'div').toUpperCase()
  this.type = String(tag || 'div').toLowerCase()
  this.children = []
  this.parentNode = null
  this.style = new Style()
  this.attrs = {}
  this.listeners = {}
  this._text = ''
  this.value = ''
  this.focused = false
  this.selectedAll = false
}
Object.defineProperty(El.prototype, 'textContent', {
  get: function () { return this._text },
  set: function (v) {
    this._text = (v == null ? '' : String(v))
    this.children.length = 0
  },
})
Object.defineProperty(El.prototype, 'innerHTML', {
  get: function () { return '' },
  set: function () { this.children.length = 0; this._text = '' },
})
El.prototype.querySelectorAll = function (sel) {
  const out = []
  const s = String(sel || '')
  function match(el) {
    if (!s) return false
    if (s.charAt(0) === '.') return classOf(el) === s.slice(1)
    if (s.charAt(0) === '[') return el.getAttribute(s.slice(1, -1)) != null
    return el.type === s.toLowerCase()
  }
  function walk(el) {
    for (let i = 0; i < el.children.length; i++) {
      const c = el.children[i]
      if (match(c)) out.push(c)
      walk(c)
    }
  }
  walk(this)
  return out
}
El.prototype.querySelector = function (sel) {
  const all = this.querySelectorAll(sel)
  return all.length ? all[0] : null
}
El.prototype.appendChild = function (c) {
  if (!c) return c
  if (c.parentNode) c.parentNode.removeChild(c)
  c.parentNode = this
  this.children.push(c)
  return c
}
El.prototype.insertBefore = function (c, ref) {
  if (!c) return c
  if (c.parentNode) c.parentNode.removeChild(c)
  const i = this.children.indexOf(ref)
  if (i < 0) this.children.push(c)
  else this.children.splice(i, 0, c)
  c.parentNode = this
  return c
}
El.prototype.removeChild = function (c) {
  const i = this.children.indexOf(c)
  if (i >= 0) this.children.splice(i, 1)
  if (c) c.parentNode = null
  return c
}
El.prototype.addEventListener = function (t, fn) {
  if (typeof fn !== 'function') return
  ;(this.listeners[t] || (this.listeners[t] = [])).push(fn)
}
El.prototype.removeEventListener = function (t, fn) {
  const ls = this.listeners[t] || []
  const i = ls.indexOf(fn)
  if (i >= 0) ls.splice(i, 1)
}
El.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v) }
El.prototype.getAttribute = function (k) {
  return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null
}
El.prototype.removeAttribute = function (k) { delete this.attrs[k] }
El.prototype.focus = function () { this.focused = true }
El.prototype.select = function () { this.selectedAll = true }
El.prototype.contains = function (el) {
  let p = el
  while (p) { if (p === this) return true; p = p.parentNode }
  return false
}
function classOf(el) {
  if (!el) return ''
  if (el.attrs && el.attrs.class != null) return String(el.attrs.class)
  if (el.className != null) return String(el.className)
  return ''
}
function makeDocument() {
  return {
    createElement: function (tag) { return new El(tag) },
    body: new El('body'),
  }
}
// 事件派发（带冒泡；stopPropagation 真的能停住——"点 ✎ 不切文档"全靠它）
function fire(el, type, extra) {
  const ev = Object.assign({
    type: type,
    target: el,
    defaultPrevented: false,
    stopped: false,
  }, extra || {})
  ev.preventDefault = function () { ev.defaultPrevented = true }
  ev.stopPropagation = function () { ev.stopped = true }
  ev.stopImmediatePropagation = function () { ev.stopped = true }
  let node = el
  while (node) {
    const ls = (node.listeners && node.listeners[type]) ? node.listeners[type].slice() : []
    for (let i = 0; i < ls.length; i++) {
      try { ls[i](ev) } catch (e) { /* 桩里不吞真实错误？—— 吞掉但也记一笔 */ ev.error = e }
    }
    if (ev.stopped) break
    node = node.parentNode
  }
  return ev
}
// 可见文本（含子节点）
function domText(el) {
  if (el == null) return ''
  if (typeof el === 'string' || typeof el === 'number') return String(el)
  let s = el._text || ''
  for (let i = 0; i < (el.children || []).length; i++) s += domText(el.children[i])
  return s
}
function findAll(el, pred) {
  const out = []
  function walk(n) {
    if (!n || typeof n !== 'object') return
    if (pred(n)) out.push(n)
    for (let i = 0; i < (n.children || []).length; i++) walk(n.children[i])
  }
  walk(el)
  return out
}
function byAttr(el, attr) {
  return findAll(el, function (n) { return n.getAttribute && n.getAttribute(attr) != null })[0] || null
}
// 监听器数量（用来验证"补挂不重复"）
function countClass(el, cls) {
  return findAll(el, function (n) { return classOf(n) === cls }).length
}
function countAttr(el, attr) {
  return findAll(el, function (n) { return n.getAttribute && n.getAttribute(attr) != null }).length
}

/* ══════════════════════════════════════════════════════════════════════
   通用小工具
   ══════════════════════════════════════════════════════════════════════ */
function tick(n) {
  let p = Promise.resolve()
  for (let i = 0; i < (n || 4); i++) p = p.then(function () { return new Promise(function (r) { setImmediate(r) }) })
  return p
}
function safeJson(s) { try { return JSON.parse(s) } catch (_) { return null } }
function docRaw(project, name, opt) {
  opt = opt || {}
  return {
    name: name,
    title: String(opt.title || name).replace(/\.md$/i, ''),
    rev: opt.rev || ('r-' + (project || 'root') + '-' + name),
    hasUi: opt.hasUi !== false,
    md: (opt.md != null) ? opt.md : ('# ' + name + '\n\n```ui\n'
      + '{"screen":"s","platform":"web","size":[400,900],"root":{"type":"col","children":[]}}\n```\n'),
    project: project,
  }
}
function pathOfRaw(d) {
  const p = String((d && d.project) || '')
  const n = String((d && d.name) || '')
  return p ? (p + '/' + n) : n
}
// 宿主把文件改名后，feed 里那条也要换（模拟磁盘现状）
function applyRenameToFeed(feed, from, to, rev) {
  const parts = (A && A.splitDocPath) ? A.splitDocPath(to) : { project: '', name: String(to) }
  for (let i = 0; i < feed.length; i++) {
    if (pathOfRaw(feed[i]) !== from) continue
    feed[i] = docRaw(parts.project, parts.name, {
      rev: rev || feed[i].rev,
      title: parts.name.replace(/\.md$/i, ''),
      md: feed[i].md,
      hasUi: feed[i].hasUi,
    })
    return true
  }
  return false
}
function projectOfUrl(u) {
  const m = /[?&]project=([^&]*)/.exec(String(u || ''))
  if (!m) return null
  try { return decodeURIComponent(m[1]) } catch (_) { return m[1] }
}
// 假时钟：只做"能推进"的定时器队列（保存队列的 300ms 防抖 / 补挂的 0ms 都靠它）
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
    pending: function () { return timers.length },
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
  }
}
// 假 MutationObserver：记录 callback，测试里显式 fire()（真实浏览器会在 DOM 变化后自己回调）
function makeMO() {
  const live = []
  function MO(cb) { this.cb = cb; this.targets = [] }
  MO.prototype.observe = function (t) {
    this.targets.push(t)
    if (live.indexOf(this) < 0) live.push(this)
  }
  MO.prototype.disconnect = function () {
    this.targets = []
    const i = live.indexOf(this)
    if (i >= 0) live.splice(i, 1)
  }
  return {
    MO: MO,
    live: live,
    fire: function () {
      live.slice().forEach(function (m) { try { m.cb([], m) } catch (_) {} })
    },
  }
}

/* ══════════════════════════════════════════════════════════════════════
   假 React（只为这一个组件：1 个 useState + 1 个 useRef + 1 个 useEffect）
   ══════════════════════════════════════════════════════════════════════ */
function makeReactRuntime() {
  const states = []
  const refs = []
  const effects = []
  let si = 0
  let ri = 0
  return {
    React: {
      useState: function (init) {
        const i = si++
        if (!(i in states)) states[i] = (typeof init === 'function') ? init() : init
        return [states[i], function (v) {
          states[i] = (typeof v === 'function') ? v(states[i]) : v
        }]
      },
      useRef: function (init) {
        const i = ri++
        if (!(i in refs)) refs[i] = { current: init }
        return refs[i]
      },
      useEffect: function (fn) { effects.push(fn) },
    },
    effects: effects,
    refs: refs,
    render: function (comp) {
      si = 0
      ri = 0
      return comp()
    },
    state: function () { return states[0] },
  }
}

/* ══════════════════════════════════════════════════════════════════════
   boot：把组件跑起来（真 effect），拿到 ctl 句柄 / 每次 render 的树 / 桩 DOM
   opt = { projects, docs, renameResponse, afterRename, saveResponse }
     docs 可以是函数 (project) => 该项目的原始文档数组（宿主 shape）
   ══════════════════════════════════════════════════════════════════════ */
async function boot(opt) {
  opt = opt || {}
  const clock = makeClock()
  const mo = makeMO()
  const projectsFeed = (opt.projects || [{
    name: '', title: '默认项目', count: 1, hasUi: true,
  }]).slice()
  const rec = {
    calls: [], docsUrls: [], saveBodies: [], renameUrls: [], renameBodies: [],
    renameOpts: [], saveOpts: [],
  }
  function docsOf(project) {
    try {
      const v = (typeof opt.docs === 'function') ? opt.docs(project) : (opt.docs || {})[project]
      return v || []
    } catch (_) { return [] }
  }
  function jsonRes(obj, status) {
    const st = status || 200
    return Promise.resolve({
      ok: st >= 200 && st < 300,
      status: st,
      json: function () { return Promise.resolve(obj || {}) },
      text: function () { return Promise.resolve('') },
    })
  }
  const fakeFetch = function (url, o) {
    const u = String(url)
    const method = String((o && o.method) || 'GET').toUpperCase()
    if (u.indexOf('/api/canvas/ui/projects') >= 0) {
      return jsonRes({ ok: true, projects: projectsFeed.slice() })
    }
    if (u.indexOf('/api/canvas/ui/project') >= 0 && method === 'POST') {
      return jsonRes({ ok: true, project: 'proj-new', doc: 'proj-new/概述.md' })
    }
    if (u.indexOf('/api/canvas/ui/docs') >= 0) {
      rec.docsUrls.push(u)
      return jsonRes({ ok: true, docs: docsOf(projectOfUrl(u) == null ? '' : projectOfUrl(u)) })
    }
    if (u.indexOf('/api/canvas/ui/save') >= 0) {
      rec.calls.push('save')
      rec.saveBodies.push(safeJson(o && o.body) || {})
      rec.saveOpts.push(o || {})
      const r = (typeof opt.saveResponse === 'function')
        ? opt.saveResponse(rec.saveBodies.length - 1, safeJson(o && o.body) || {})
        : { status: 200, json: { ok: true, rev: 'rev-saved-' + rec.saveBodies.length } }
      return jsonRes((r && r.json) || {}, (r && r.status) || 200)
    }
    if (u.indexOf('/api/canvas/ui/rename') >= 0) {
      rec.calls.push('rename')
      rec.renameUrls.push(u)
      rec.renameOpts.push(o || {})
      const body = safeJson(o && o.body) || {}
      rec.renameBodies.push(body)
      const r = (typeof opt.renameResponse === 'function')
        ? opt.renameResponse(rec.renameBodies.length - 1, body)
        : { status: 200, json: { ok: true, from: body.from, to: body.to, path: body.to, rev: 'rev-renamed' } }
      if (r && r.json && r.json.ok === true && typeof opt.afterRename === 'function') {
        opt.afterRename(body, r.json)
      }
      return jsonRes((r && r.json) || {}, (r && r.status) || 200)
    }
    if (u.indexOf('/api/canvas/ui/backups') >= 0) {
      return jsonRes({ ok: true, dir: 'stub/.ui-save-backup', docs: [] })
    }
    // 两个视图模块的源码（本份不真渲染 ui-view → 空注释足够）
    return Promise.resolve({
      ok: true, status: 200,
      text: function () { return Promise.resolve('/* stub */') },
      json: function () { return Promise.resolve({}) },
    })
  }

  const hostEl = new El('div')
  // h 必须把 ref 指到宿主节点（组件靠 box.current 找 ui-view 宿主）
  function h(tag, props) {
    const p = props || {}
    if (p.ref && typeof p.ref === 'object') p.ref.current = hostEl
    return { type: tag, props: p, children: Array.prototype.slice.call(arguments, 2) }
  }
  // ── 假 ui-view：真 ui-view 每次 renderAll 都会 chips.innerHTML='' 整行重建 ──
  const viewLog = { mounts: [], refreshes: [], destroys: 0 }
  let lastView = null
  function renderChips(v) {
    const chipsEl = v.chipsEl
    // 摘掉旧 chip（真实 innerHTML='' 的效果）
    chipsEl.children.slice().forEach(function (c) { chipsEl.removeChild(c) })
    v.docs.forEach(function (d, i) {
      const chip = new El('button')
      chip.setAttribute('class', 'uiv-chip')
      chip.setAttribute('aria-selected', i === v.selected ? 'true' : 'false')
      chip.textContent = d.title || d.path
      chip.addEventListener('click', function () {
        v.selected = i
        // 换文档 = renderAll（真实 ui-view 的行为）→ chips 整行重建，挂件被冲掉
        renderChips(v)
      })
      chipsEl.appendChild(chip)
    })
  }
  const win = {
    addEventListener: function () {},
    removeEventListener: function () {},
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    MutationObserver: mo.MO,
    confirm: function () { return true },
  }
  win.__ccvUiView = {
    VIEW_VERSION: 'v11-22-rewrite',
    mount: function (el, opts) {
      const chipsEl = new El('div')
      chipsEl.setAttribute('class', 'uiv-chips')
      el.appendChild(chipsEl)
      const v = {
        el: el,
        chipsEl: chipsEl,
        opts: opts || {},
        docs: ((opts && opts.docs) || []).slice(),
        selected: 0,
        refresh: function (list) {
          if (list) this.docs = list.slice()
          this.opts = Object.assign({}, this.opts, { docs: this.docs })
          viewLog.refreshes.push(this.docs.map(function (d) { return d.path }))
          renderChips(this)
        },
        destroy: function () {
          viewLog.destroys++
          this.el.innerHTML = ''
        },
        select: function (i) { this.selected = i; renderChips(this) },
      }
      renderChips(v)
      viewLog.mounts.push({ el: el, opts: opts || {}, docs: v.docs.map(function (d) { return d.path }) })
      lastView = v
      return v
    },
  }

  const rt = makeReactRuntime()
  const comp = new Function(
    'window', 'document', 'React', 'h', 'ccvLog', 'ccvRegisterFeature', 'fetch',
    SRC + '\n; return CcvUiCanvasView'
  )(win, makeDocument(), rt.React, h, function () {}, function (def) { return def }, fakeFetch)

  const env = {
    clock: clock,
    rec: rec,
    mo: mo,
    win: win,
    hostEl: hostEl,
    viewLog: viewLog,
    rt: rt,
    comp: comp,
    tree: null,
    ctl: null,
  }
  env.render = function () { env.tree = rt.render(comp); return env.tree }
  env.lastMount = function () { return viewLog.mounts[viewLog.mounts.length - 1] || null }
  env.lastView = function () { return lastView }
  env.selectChip = function (i) { if (lastView) lastView.select(i) }
  // 当前 chips（每次都用宿主的真实 DOM 查，重挂后也对）
  env.chips = function () { return hostEl.querySelectorAll('.uiv-chip') }
  env.chip = function (i) { return env.chips()[i] || null }
  // 等 MutationObserver 的补挂落地（真实浏览器是 DOM 变化后自动的）
  env.settleDom = async function () {
    mo.fire()
    await clock.tick(0)
    await tick(3)
    return env.render()
  }
  env.render()
  if (rt.effects.length !== 1) throw new Error('CcvUiCanvasView 的 effect 数量 = ' + rt.effects.length)
  env.cleanup = rt.effects[0]()
  env.ctl = rt.refs[1] && rt.refs[1].current
  if (!env.ctl) throw new Error('拿不到组件句柄（useRef 顺序变了？）')
  await tick(16)
  env.render()
  return env
}

/* ── 与 chips 交互的小工具（全部走真实 DOM 路径：查节点 → 派发事件）── */
function editBtnOf(chip) {
  return findAll(chip, function (n) {
    return n.getAttribute && n.getAttribute('data-ccv-ui-rename') != null
  })[0] || null
}
function openEdit(env, idx) {
  const chip = env.chip(idx)
  if (!chip) throw new Error('找不到第 ' + idx + ' 个 chip')
  const btn = editBtnOf(chip)
  if (!btn) throw new Error('第 ' + idx + ' 个 chip 上没有 ✎')
  fire(btn, 'click')
  env.render()
  return inputEl(env)
}
function inputEl(env) { return byAttr(env.hostEl, 'data-ccv-ui-rename-input') }
function errEl(env) { return byAttr(env.hostEl, 'data-ccv-ui-rename-err') }
function pressEnter(env) {
  const input = inputEl(env)
  if (!input) throw new Error('没有输入框')
  fire(input, 'keydown', { key: 'Enter' })
  return true
}
function pressEsc(env) {
  const input = inputEl(env)
  if (!input) throw new Error('没有输入框')
  fire(input, 'keydown', { key: 'Escape' })
  return true
}
function blurInput(env) {
  const input = inputEl(env)
  if (!input) throw new Error('没有输入框')
  fire(input, 'blur')
  return true
}
function typeName(env, name) {
  const input = inputEl(env)
  if (!input) throw new Error('没有输入框')
  input.value = name
  return input
}

/* ══════════════════════════════════════════════════════════════════════
   ① chip 上有 ✎ 入口（结构断言 + 悬停出现 + 点了不切文档）
   ══════════════════════════════════════════════════════════════════════ */
async function group1() {
  section('① chip 上有 ✎ 入口：悬停才出现、点了不切文档、重复补挂不重复')
  ok('①重命名纯函数都在（validate / plan / actions / chips 工厂）',
    !!A.renameValidate && !!A.renamePlan && !!A.makeRenameActions && !!A.makeRenameChips,
    JSON.stringify({ v: !!A.renameValidate, p: !!A.renamePlan, a: !!A.makeRenameActions, c: !!A.makeRenameChips }))

  const feed = [docRaw('', 'a.md'), docRaw('', 'b.md'), docRaw('', 'c.md')]
  const env = await boot({ docs: function (p) { return p === '' ? feed : [] } })
  ok('①首屏挂上 3 篇 chips', env.chips().length === 3, env.chips().length)

  const chips = env.chips()
  const btn = chips[0] ? editBtnOf(chips[0]) : null
  ok('①每个 chip 里都挂了 ✎ 按钮（结构断言）', !!btn && chips.every(function (c) { return !!editBtnOf(c) }))
  ok('①✎ 的文本是「✎」', !!btn && btn._text === '✎', btn && btn._text)
  ok('①✎ 带可发现性属性（role=button + title 说明）',
    !!btn && btn.getAttribute('role') === 'button'
    && String(btn.getAttribute('title') || '').indexOf('重命名') >= 0,
    btn && JSON.stringify(btn.attrs))
  ok('①默认藏着（opacity:0）——只有鼠标移到 chip 上才出现',
    !!btn && btn.style.opacity === '0', btn && JSON.stringify(btn.style))

  if (chips[0]) fire(chips[0], 'mouseenter')
  ok('①悬停 chip → ✎ 出现（opacity:1）', !!btn && btn.style.opacity === '1', btn && btn.style.opacity)
  if (chips[0]) fire(chips[0], 'mouseleave')
  ok('①移开 → ✎ 又藏起来', !!btn && btn.style.opacity === '0', btn && btn.style.opacity)

  // 点 ✎ 不能顺带切文档：chip 自己是 <button>，它的 click 会换篇 → ✎ 必须挡住冒泡
  ok('①点 ✎ 之前选中是第 0 篇（a.md）', env.lastView().selected === 0, env.lastView().selected)
  const before = env.lastView().selected
  const btn1 = env.chip(1) ? editBtnOf(env.chip(1)) : null
  if (btn1) fire(btn1, 'click')
  ok('①点第 2 个 chip 的 ✎ 没有切换到那篇（stopPropagation 生效）',
    env.lastView().selected === before, '选中变成 ' + env.lastView().selected)
  ok('①点 ✎ 进入输入框（没有切文档、也没有重建 chips）',
    !!inputEl(env) && env.lastView().selected === before, !!inputEl(env))
  if (inputEl(env)) pressEsc(env)

  // 补挂幂等：连补三次，每个 chip 仍然只有一个 ✎
  const deco = (env.ctl && env.ctl.chips && typeof env.ctl.chips.decorate === 'function')
    ? env.ctl.chips.decorate : null
  ok('①组件把改名挂件挂上了（ctl.chips，不是只在测试里）', !!deco)
  if (deco) { deco(); deco(); deco() }
  ok('①重复补挂不会给同一个 chip 挂两个 ✎',
    countAttr(env.hostEl, 'data-ccv-ui-rename') === 3,
    countAttr(env.hostEl, 'data-ccv-ui-rename'))

  // ui-view 重建 chips（用户点文档/改字段都会）→ MutationObserver 把 ✎ 补回来
  env.selectChip(0)
  ok('①（真实行为）chips 重建后 ✎ 会短暂消失', countAttr(env.hostEl, 'data-ccv-ui-rename') === 0,
    countAttr(env.hostEl, 'data-ccv-ui-rename'))
  await env.settleDom()
  ok('①重建后 ✎ 自动补挂回来（不靠用户再点一次）',
    countAttr(env.hostEl, 'data-ccv-ui-rename') === 3,
    countAttr(env.hostEl, 'data-ccv-ui-rename'))

  ok('①源码里有重命名端点与结构标记（不是只写在测试里）',
    SRC.indexOf('/api/canvas/ui/rename') >= 0
    && SRC.indexOf('data-ccv-ui-rename-input') >= 0
    && SRC.indexOf('window.prompt(') < 0 && SRC.indexOf('window.alert(') < 0)
}

/* ══════════════════════════════════════════════════════════════════════
   ② 点 ✎ → 就地输入框，预填当前名（不带 .md / 不带项目前缀）
   ══════════════════════════════════════════════════════════════════════ */
async function group2() {
  section('② 就地输入框：预填当前名（无 .md / 无项目前缀）；Esc 取消；失焦没改不发请求')
  const feed = [docRaw('', 'a.md'), docRaw('', 'b.md')]
  const projectFeed = [docRaw('proj-a', '概述.md')]
  const env = await boot({
    projects: [
      { name: '', title: '默认项目', count: 2, hasUi: true },
      { name: 'proj-a', title: 'proj-a', count: 1, hasUi: true },
    ],
    docs: function (p) { return p === '' ? feed : (p === 'proj-a' ? projectFeed : []) },
  })
  // 「全部项目」= 默认项目 2 篇 + proj-a 1 篇
  ok('②首屏 3 个 chips（根目录 2 + 项目 1）', env.chips().length === 3, env.chips().length)

  const input = openEdit(env, 1)
  ok('②点 ✎ 后 chip 就地变输入框（存在 data-ccv-ui-rename-input）', !!input)
  ok('②输入框预填当前名，且**不带 .md 后缀**', !!input && input.value === 'b', input && input.value)
  ok('②原来的 chip 被藏起来（就地替换，不是另开一个弹层）',
    env.chip(1).style.display === 'none', env.chip(1).style.display)
  ok('②输入框拿到焦点并全选（进来就能直接改）',
    !!input && input.focused === true && input.selectedAll === true)

  const before = env.rec.renameBodies.length
  pressEsc(env)
  ok('②Esc 取消：输入框消失、chip 恢复显示',
    !inputEl(env) && env.chip(1).style.display !== 'none', env.chip(1).style.display)
  ok('②Esc 取消：不发请求', env.rec.renameBodies.length === before)

  // 失焦但值没变 → 当"点开又点走"，不发请求
  openEdit(env, 1)
  blurInput(env)
  await tick(10)
  ok('②失焦但值没改 → 不发请求（只收起输入框）',
    env.rec.renameBodies.length === before && !inputEl(env),
    env.rec.renameBodies.length)

  // 项目内文档：预填的是文件名，不带 "proj-a/" 前缀
  const pInput = openEdit(env, 2)
  ok('②项目内文档预填「概述」（不带 proj-a/ 前缀、不带 .md）',
    !!pInput && pInput.value === '概述', pInput && pInput.value)
  pressEsc(env)
  ok('②Esc 后项目内 chip 也恢复', env.chip(2).style.display !== 'none', env.chip(2).style.display)
}

/* ══════════════════════════════════════════════════════════════════════
   ③ 提交成功：body 正确、列表刷新、当前选中保持在新路径（不跳走）
   ══════════════════════════════════════════════════════════════════════ */
async function group3() {
  section('③ 提交成功：body{from,to} 正确 · 列表刷新 · 当前选中的那篇留在原地（新名字）')
  const feed = [docRaw('', 'a.md'), docRaw('', 'b.md'), docRaw('', 'c.md')]
  const env = await boot({
    docs: function (p) { return p === '' ? feed : [] },
    renameResponse: function (i, body) {
      return {
        status: 200,
        json: { ok: true, from: body.from, to: '新名 v1.2.md', path: '新名 v1.2.md', rev: 'rev-new-1' },
      }
    },
    afterRename: function (body, json) { applyRenameToFeed(feed, body.from, json.path, json.rev) },
  })
  // 用户先切到第 2 篇（b.md）—— 改名后必须还停在这篇
  env.selectChip(1)
  await env.settleDom()
  const mountsBefore = env.viewLog.mounts.length
  const docsFetchesBefore = env.rec.docsUrls.length

  const input = openEdit(env, 1)
  ok('③在 b.md 的 chip 上点开输入框', !!input && input.value === 'b', input && input.value)
  typeName(env, '新名 v1.2')
  pressEnter(env)
  await tick(30)
  await env.clock.tick(0)
  await tick(10)
  env.render()

  const body = env.rec.renameBodies[0]
  ok('③只发了一次改名请求', env.rec.renameBodies.length === 1, env.rec.renameBodies.length)
  ok('③body.from = 文档 path（b.md）', !!body && body.from === 'b.md', JSON.stringify(body))
  ok('③body.to = 新名 + .md（客户端自动补后缀）',
    !!body && body.to === '新名 v1.2.md', JSON.stringify(body))
  ok('③请求地址就是 /api/canvas/ui/rename（不带 query —— 名字不拼 URL）',
    env.rec.renameUrls[0] === '/api/canvas/ui/rename', env.rec.renameUrls[0])
  ok('③POST body 是 JSON、带 Content-Type',
    !!env.rec.renameOpts[0]
    && String(env.rec.renameOpts[0].headers && env.rec.renameOpts[0].headers['Content-Type']).indexOf('application/json') >= 0
    && typeof env.rec.renameOpts[0].body === 'string',
    env.rec.renameOpts[0] && JSON.stringify(env.rec.renameOpts[0].headers))
  ok('③列表刷新了（重拉 /docs）', env.rec.docsUrls.length > docsFetchesBefore,
    env.rec.docsUrls.length + ' → ' + docsFetchesBefore)
  ok('③客户端文档列表里换成了新 path',
    !!(env.ctl.docs[1] && env.ctl.docs[1].path === '新名 v1.2.md'),
    JSON.stringify((env.ctl.docs || []).map(function (d) { return d.path })))
  const lastRefresh = env.viewLog.refreshes[env.viewLog.refreshes.length - 1] || []
  ok('③ui-view 用新名字刷新（refresh 列表第 2 项 = 新 path）',
    lastRefresh[1] === '新名 v1.2.md', JSON.stringify(lastRefresh))
  ok('③当前选中仍然是第 2 篇（索引不变）', env.lastView().selected === 1,
    env.lastView().selected)
  ok('③**没有重挂视图**（重挂 = 跳回第一篇的危险路径）',
    env.viewLog.mounts.length === mountsBefore,
    env.viewLog.mounts.length + ' vs ' + mountsBefore)
  ok('③chips 上显示的是新名字（用户看得见）',
    String(domText(env.chip(1))).indexOf('新名 v1.2') >= 0, domText(env.chip(1)))
  ok('③旧名字不再出现在任何 chip 上',
    env.chips().every(function (c) { return String(domText(c)).replace(/✎/g, '').trim() !== 'b' }))
  ok('③成功后有 toast 反馈（不是静默）', allTextOk(env.tree, '已改名为'))

  // 下一次保存必须带宿主回的新 rev（否则改名后的第一次保存会拿旧基线撞 409）
  const mount = env.lastMount()
  env.rec.saveBodies.length = 0
  mount.opts.onSave('新名 v1.2.md', 'md-after-rename', function () {})
  await env.clock.tick(300)
  await tick(10)
  const saveBody = env.rec.saveBodies[0]
  ok('③改名后第一次保存用新 rev 当 baseRev（rev-new-1）',
    !!saveBody && saveBody.baseRev === 'rev-new-1', JSON.stringify(saveBody))
  ok('③改名的这篇还在新路径上保存（name/新路径一致）',
    !!saveBody && saveBody.name === '新名 v1.2.md', JSON.stringify(saveBody))

  // 更狠的一种：改名后磁盘上按新名字**重新排序**（"AAA" 会排到最前面）——
  //   如果只是"按索引 refresh"，画面会悄悄换到别的文档；必须把选中的那篇钉回原索引。
  const feed2 = [docRaw('', 'a.md'), docRaw('', 'b.md'), docRaw('', 'c.md')]
  const env2 = await boot({
    docs: function (p) { return p === '' ? feed2 : [] },
    renameResponse: function (i, body) {
      return {
        status: 200,
        json: { ok: true, from: body.from, to: 'AAA.md', path: 'AAA.md', rev: 'rev-aaa' },
      }
    },
    afterRename: function (body, json) {
      // 模拟宿主按文件名排序：改完名后这篇跑到第一位
      const renamed = docRaw('', json.path, { rev: json.rev, title: 'AAA' })
      const idx = feed2.findIndex(function (d) { return pathOfRaw(d) === body.from })
      if (idx >= 0) feed2.splice(idx, 1)
      feed2.unshift(renamed)
    },
  })
  env2.selectChip(2)                      // 站在第 3 篇（c.md）上改它的名
  await env2.settleDom()
  const mounts2 = env2.viewLog.mounts.length
  openEdit(env2, 2)
  typeName(env2, 'AAA')
  pressEnter(env2)
  await tick(30)
  await env2.clock.tick(0)
  await tick(10)
  env2.render()

  const refreshed2 = env2.viewLog.refreshes[env2.viewLog.refreshes.length - 1] || []
  ok('③列表按新名字重排也不跳走：选中的那篇被钉回原索引（第 3 位 = AAA.md）',
    env2.lastView().selected === 2 && refreshed2[2] === 'AAA.md', JSON.stringify(refreshed2))
  ok('③重排场景下也没有重挂视图（撤销栈/滚动位置都还在）',
    env2.viewLog.mounts.length === mounts2, env2.viewLog.mounts.length + ' vs ' + mounts2)
  ok('③重排场景下 chips 第二位开始才是别人的文档（没有把别人的画面顶掉）',
    refreshed2[0] !== 'AAA.md' && refreshed2[2] === 'AAA.md', JSON.stringify(refreshed2))
}

/* ══════════════════════════════════════════════════════════════════════
   ④ 409 / 400：chip 恢复原名 + 就地红字（宿主原文）+ 选中不变
   ══════════════════════════════════════════════════════════════════════ */
async function group4() {
  section('④ 失败（409 重名 / 400 非法名）：chip 恢复原名 + 就地红字 + 选中不变')
  const feed = [docRaw('', 'a.md'), docRaw('', 'b.md'), docRaw('', 'c.md')]
  let resp = { status: 409, json: { ok: false, error: '同名文档已存在' } }
  const env = await boot({
    docs: function (p) { return p === '' ? feed : [] },
    renameResponse: function () { return resp },
  })
  env.selectChip(1)
  await env.settleDom()

  openEdit(env, 1)
  typeName(env, 'dup')
  pressEnter(env)
  await tick(20)
  env.render()

  ok('④409：只发了一次请求（宿主拒绝后不再自动重试）', env.rec.renameBodies.length === 1,
    env.rec.renameBodies.length)
  ok('④409：chip 恢复原来的名字 b（输入框收起）',
    !inputEl(env) && String(domText(env.chip(1))).indexOf('b') >= 0 && env.chip(1).style.display !== 'none',
    JSON.stringify({ input: !!inputEl(env), text: domText(env.chip(1)), display: env.chip(1).style.display }))
  const err = errEl(env)
  ok('④409：就地红字显示宿主原文「同名文档已存在」',
    !!err && String(domText(err)) === '同名文档已存在', err && domText(err))
  ok('④409：红字是红色（#b91c1c），不是 alert', !!err && String(err.style.cssText).indexOf('#b91c1c') >= 0,
    err && err.style.cssText)
  ok('④409：文档列表没被改动（还是 b.md）',
    !!(env.ctl.docs[1] && env.ctl.docs[1].path === 'b.md'),
    JSON.stringify((env.ctl.docs || []).map(function (d) { return d.path })))
  ok('④409：选中不变（还是第 2 篇）', env.lastView().selected === 1, env.lastView().selected)
  ok('④409：视图没有重挂', env.viewLog.mounts.length === 1, env.viewLog.mounts.length)
  ok('④409：状态条/toast 里也能看到这句（不只藏在行内）',
    allTextOk(env.tree, '同名文档已存在'), 'toast 没显示')

  // 400：客户端校验放行、但宿主仍拒绝（例如名字里带 ..）
  resp = { status: 400, json: { ok: false, error: '文件名不能包含 ..' } }
  const input = openEdit(env, 1)
  ok('④重开输入框时上一轮的旧红字被清掉（同一行不堆两条）',
    !!input && countAttr(env.hostEl, 'data-ccv-ui-rename-err') <= 1,
    countAttr(env.hostEl, 'data-ccv-ui-rename-err'))
  typeName(env, 'a..b')
  pressEnter(env)
  await tick(20)
  env.render()
  const body = env.rec.renameBodies[env.rec.renameBodies.length - 1]
  ok('④400：这次真的发出去了（客户端没拦，交给宿主判定）',
    !!body && body.to === 'a..b.md', JSON.stringify(body))
  const err2 = errEl(env)
  ok('④400：就地红字显示宿主原文（文件名不能包含 ..）',
    !!err2 && String(domText(err2)).indexOf('文件名不能包含') >= 0, err2 && domText(err2))
  ok('④400：chip 仍是原名、选中不变、没有重挂',
    String(domText(env.chip(1))).indexOf('b') >= 0 && env.lastView().selected === 1
    && env.viewLog.mounts.length === 1)
  ok('④失败路径不弹窗（源码里没有 window.alert( / window.prompt(）',
    SRC.indexOf('window.alert(') < 0 && SRC.indexOf('window.prompt(') < 0)
}
// 树里有没有这段文字（微博：React 树上的 toast / 改成 JSON 字符串兜底）
function allTextOk(tree, text) {
  function walk(n) {
    if (n == null || n === true || n === false) return ''
    if (typeof n === 'string' || typeof n === 'number') return String(n)
    if (Array.isArray(n)) return n.map(walk).join('|')
    if (typeof n !== 'object') return ''
    return (n.children || []).map(walk).join('|')
  }
  try { return walk(tree).indexOf(text) >= 0 } catch (_) { return false }
}

/* ══════════════════════════════════════════════════════════════════════
   ⑤ 客户端先挡：非法名不发请求
   ══════════════════════════════════════════════════════════════════════ */
async function group5() {
  section('⑤ 客户端校验：空 / 路径分隔符 / 非法字符 / 首尾点 → 就地提示、一个请求都不发')
  if (!A.renameValidate || !A.renamePlan) { ok('⑤校验函数存在', false); return }

  const bad = [
    ['', '空'],
    ['   ', '全空格'],
    ['a/b', '斜杠'],
    ['a\\b', '反斜杠'],
    ['a:b', '冒号'],
    ['a*b', '星号'],
    ['a?b', '问号'],
    ['a"b', '引号'],
    ['a<b', '小于号'],
    ['.hidden', '以点开头'],
    ['name.', '以点结尾'],
    ['..', '两个点'],
    ['x'.repeat(121), '超长'],
  ]
  const badOk = bad.every(function (x) {
    const v = A.renameValidate(x[0])
    return v.ok === false && !!v.error
  })
  ok('⑤13 种非法名全部被客户端挡住（带中文理由）', badOk,
    JSON.stringify(bad.map(function (x) { return [x[1], A.renameValidate(x[0]).error] })))

  ok('⑤空名字给的是「不能为空」', A.renameValidate('  ').error.indexOf('空') >= 0)
  ok('⑤斜杠给出的是「不能有 /」', A.renameValidate('a/b').error.indexOf('/') >= 0)

  // 合法的：中文 / 空格 / emoji / 内部点（Windows 允许，不能一刀切禁掉）
  const good = ['中文 名字 😀', '方案 v1.2', '设计稿-首页', '名.md']
  ok('⑤中文/空格/emoji/内部点都放行', good.every(function (n) { return A.renameValidate(n).ok === true }),
    JSON.stringify(good.map(function (n) { return [n, A.renameValidate(n)] })))
  ok('⑤「名.md」不会变成「名.md.md」',
    A.renameValidate('名.md').file === '名.md', A.renameValidate('名.md').file)

  // plan：项目前缀原样带过去，只换文件名
  const p1 = A.renamePlan('a.md', '新名')
  ok('⑤plan：根目录 from=a.md → to=新名.md',
    p1.ok === true && p1.from === 'a.md' && p1.to === '新名.md', JSON.stringify(p1))
  const p2 = A.renamePlan('proj-a/概述.md', '新名')
  ok('⑤plan：项目内 from 带前缀 → to 同目录（不跨项目）',
    p2.ok === true && p2.to === 'proj-a/新名.md', JSON.stringify(p2))
  const p3 = A.renamePlan('a.md', 'a')
  ok('⑤plan：改成同一个名字 → 直接说清楚、不请求',
    p3.ok === false && p3.same === true, JSON.stringify(p3))

  // 组件级：非法名 → 一个 rename 请求都不发，且输入框留着让人改
  const feed = [docRaw('', 'a.md')]
  const env = await boot({ docs: function (p) { return p === '' ? feed : [] } })
  openEdit(env, 0)
  typeName(env, 'a/b')
  pressEnter(env)
  await tick(10)
  ok('⑤组件：非法名（a/b）不发请求', env.rec.renameBodies.length === 0, env.rec.renameBodies.length)
  ok('⑤组件：就地给出提示（含禁用的字符）',
    !!errEl(env) && String(domText(errEl(env))).indexOf('/') >= 0,
    errEl(env) && domText(errEl(env)))
  ok('⑤组件：输入框还在（能直接改成合法名再提交）', !!inputEl(env))

  typeName(env, '')
  pressEnter(env)
  await tick(10)
  ok('⑤组件：空名字也不发请求', env.rec.renameBodies.length === 0)
  ok('⑤组件：空名字提示「不能为空」', String(domText(errEl(env) || { children: [] })).indexOf('空') >= 0,
    domText(errEl(env)))

  pressEsc(env)
  ok('⑤组件：Esc 后恢复原名、仍然没请求',
    !inputEl(env) && env.rec.renameBodies.length === 0 && env.chips().length === 1)
}

/* ══════════════════════════════════════════════════════════════════════
   ⑥ 有未落盘改动 → 先 flush（save）再 rename
   ══════════════════════════════════════════════════════════════════════ */
async function group6() {
  section('⑥ 协同：队列里有这篇没落盘的改动 → 先 flush（save）再 rename，之后不再写回旧路径')
  const feed = [docRaw('', 'a.md')]
  const env = await boot({
    docs: function (p) { return p === '' ? feed : [] },
    renameResponse: function (i, body) {
      return { status: 200, json: { ok: true, from: body.from, to: '新名.md', path: '新名.md', rev: 'rev-r6' } }
    },
    afterRename: function (body, json) { applyRenameToFeed(feed, body.from, json.path, json.rev) },
  })
  const mount = env.lastMount()
  // ui-view 改了正文 → 进队列（防抖 300ms 还没到，磁盘上还是旧内容）
  mount.opts.onSave('a.md', 'md-edit', function () {})
  await tick(4)
  ok('⑥改动先在队列里待发（还没落盘）', env.ctl.q.pendingFor('a.md') === true,
    JSON.stringify(env.ctl.q.state()))
  env.rec.calls.length = 0
  env.rec.saveBodies.length = 0

  openEdit(env, 0)
  typeName(env, '新名')
  pressEnter(env)
  await tick(40)
  await env.clock.tick(0)
  await tick(20)
  env.render()

  ok('⑥先发 /save、再发 /rename（顺序钉死）',
    env.rec.calls.length >= 2 && env.rec.calls[0] === 'save' && env.rec.calls[1] === 'rename',
    JSON.stringify(env.rec.calls))
  ok('⑥flush 发出去的是真实改动（md-edit），不是空内容',
    !!env.rec.saveBodies[0] && env.rec.saveBodies[0].md === 'md-edit',
    JSON.stringify(env.rec.saveBodies[0]))
  ok('⑥改名 body 正确（from=a.md → to=新名.md）',
    !!env.rec.renameBodies[0] && env.rec.renameBodies[0].from === 'a.md'
    && env.rec.renameBodies[0].to === '新名.md', JSON.stringify(env.rec.renameBodies[0]))
  ok('⑥改名后队列清空（没有残留的旧路径条目）',
    env.ctl.q.pendingFor('a.md') === false && env.ctl.q.state().unsaved === 0,
    JSON.stringify(env.ctl.q.state()))

  // 防抖定时器即使到点也不该再发一次旧路径的保存（flushNow 已经把 timer 清了）
  await env.clock.tick(2000)
  await tick(20)
  ok('⑥之后没有第二次保存写回旧文件名（a.md）',
    env.rec.saveBodies.length === 1
    && env.rec.saveBodies.every(function (b) { return b.name === 'a.md' }),
    JSON.stringify(env.rec.saveBodies.map(function (b) { return b.name })))
  ok('⑥文档已经在新名字上（a.md → 新名.md）',
    !!(env.ctl.docs[0] && env.ctl.docs[0].path === '新名.md'),
    JSON.stringify((env.ctl.docs || []).map(function (d) { return d.path })))
}

/* ══════════════════════════════════════════════════════════════════════
   ⑦ 外部探测表：旧 path → 新 path
   ══════════════════════════════════════════════════════════════════════ */
async function group7() {
  section('⑦ 外部探测表把旧 path 换成新 path（不误报；之后的外部改动仍能发现）')
  if (!A.makeRevWatcher) { ok('⑦探测器工厂存在', false); return }
  let list = [
    { path: 'a.md', rev: 'r1' },
    { path: 'b.md', rev: 'r2' },
  ]
  const w = A.makeRevWatcher({
    fetchList: function () { return Promise.resolve(list) },
    setInterval: function () { return 1 },
    clearInterval: function () {},
  })
  w.seed(list)
  const moved = w.rename('a.md', '新名.md', 'r9')
  ok('⑦rename() 搬了基线（返回 true）', moved === true)
  let known = w.known()
  ok('⑦旧 path 的基线被删掉', !('a.md' in known), JSON.stringify(known))
  ok('⑦新 path 的基线 = 宿主回的新 rev', known['新名.md'] === 'r9', JSON.stringify(known))
  ok('⑦同一轮的其它文档基线没被动（b.md = r2）', known['b.md'] === 'r2', JSON.stringify(known))

  let r = await w.check()
  ok('⑦改名后第一轮探测不误报（rev 一致 → changed 0）',
    !!r && r.checked === true && r.changed.length === 0, JSON.stringify(r))

  list = [
    { path: '新名.md', rev: 'r10' },
    { path: 'b.md', rev: 'r2' },
  ]
  r = await w.check()
  ok('⑦之后外部真改了它 → 仍然能发现（报的是新 path）',
    !!r && r.changed.length === 1 && r.changed[0].name === '新名.md',
    JSON.stringify(r && r.changed))

  // 组件级：改名成功后 watcher 表里应该已经换成新 path
  const feed = [docRaw('', 'a.md'), docRaw('', 'b.md')]
  const env = await boot({
    docs: function (p) { return p === '' ? feed : [] },
    renameResponse: function (i, body) {
      return {
        status: 200,
        json: { ok: true, from: body.from, to: '新名.md', path: '新名.md', rev: 'rev-r7' },
      }
    },
    afterRename: function (body, json) { applyRenameToFeed(feed, body.from, json.path, json.rev) },
  })
  env.selectChip(0)
  await env.settleDom()
  openEdit(env, 0)
  typeName(env, '新名')
  pressEnter(env)
  await tick(30)
  await env.clock.tick(0)
  await tick(10)
  env.render()

  const knownNow = env.ctl.watcher.known()
  ok('⑦组件：改名后探测表里没有旧 path', !('a.md' in knownNow), JSON.stringify(knownNow))
  ok('⑦组件：探测表里新 path 用的是宿主回的 rev',
    knownNow['新名.md'] === 'rev-r7', JSON.stringify(knownNow))
  const check = await env.ctl.watcher.check()
  ok('⑦组件：改名后立刻探测一轮不误报',
    !!check && check.changed.length === 0, JSON.stringify(check && check.changed))
}

/* ══════════════════════════════════════════════════════════════════════
   ⑧ 中文 / 空格 / emoji：正常提交与显示（POST body 是 JSON，不做 URL 编码）
   ══════════════════════════════════════════════════════════════════════ */
async function group8() {
  section('⑧ 中文 / 空格 / emoji 名字：能提交、能显示（body 是 JSON，不做 URL 编码）')
  const feed = [docRaw('', 'a.md')]
  const NEW = '设计稿 🎨 v2'
  const env = await boot({
    docs: function (p) { return p === '' ? feed : [] },
    renameResponse: function (i, body) {
      return { status: 200, json: { ok: true, from: body.from, to: NEW + '.md', path: NEW + '.md', rev: 'rev-emoji' } }
    },
    afterRename: function (body, json) { applyRenameToFeed(feed, body.from, json.path, json.rev) },
  })
  const before = env.viewLog.mounts.length
  openEdit(env, 0)
  typeName(env, NEW)
  pressEnter(env)
  await tick(30)
  await env.clock.tick(0)
  await tick(10)
  env.render()

  const opts = env.rec.renameOpts[0] || {}
  const bodyText = String(opts.body == null ? '' : opts.body)
  ok('⑧POST body 里是原样的中文/空格/emoji（没有 %E8% 这种编码）',
    bodyText.indexOf(NEW) >= 0 && bodyText.indexOf('%') < 0, bodyText)
  const body = env.rec.renameBodies[0] || {}
  ok('⑧JSON 解出来 to = 设计稿 🎨 v2.md', body.to === NEW + '.md', JSON.stringify(body))
  ok('⑧chips 上显示中文/空格/emoji 名字',
    String(domText(env.chip(0))).indexOf(NEW) >= 0, domText(env.chip(0)))
  ok('⑧客户端文档列表里也是这个名字',
    !!(env.ctl.docs[0] && env.ctl.docs[0].path === NEW + '.md'),
    JSON.stringify((env.ctl.docs || []).map(function (d) { return d.path })))
  ok('⑧仍然没有重挂视图（当前文档没被换掉）',
    env.viewLog.mounts.length === before, env.viewLog.mounts.length + ' vs ' + before)
  ok('⑧文件名后缀只加了一次（不会变成 .md.md）',
    env.ctl.docs[0].name === NEW + '.md', env.ctl.docs[0].name)
}

/* ══════════════════════════════════════════════════════════════════════ */
;(async function () {
  console.log('\n══ UI 话布 · chips 重命名界面回归（2026-11-23）══')
  console.log('  客户端源码：' + (process.env.CCV_UI_SRC ? SRC_FILE : CLIENT_REL)
    + '（' + SRC.split('\n').length + ' 行）')
  A = loadApi(SRC)
  for (const [name, fn] of [
    ['①', group1], ['②', group2], ['③', group3], ['④', group4],
    ['⑤', group5], ['⑥', group6], ['⑦', group7], ['⑧', group8],
  ]) {
    try { await fn() } catch (e) {
      ok(name + '组异常', false, e && (e.stack || e.message))
    }
  }
  console.log('\n  ────────────────────────')
  console.log('  重命名界面：' + pass + ' 通过 / ' + fail + ' 失败')
  console.log('  通过 ' + pass + ' 项，失败 ' + fail + ' 项')
  process.exit(fail ? 1 : 0)
})()
