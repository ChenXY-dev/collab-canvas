#!/usr/bin/env node
// UI 话布 v2 · 客户端回归（src/client/features/ui-canvas-v2.js）
//   node tools/test-ui-v2-client.cjs
//
// 为什么要有这一份：
//   v2 数据层（/api/canvas/ui/v2/*）和 v2 视图（lib/ui/ui-view2.js）各有自己的测试，
//   但"接起来"这一层最容易安静地坏，而且坏法都很像"看起来正常"：
//     · ping 失败时不回落 → 老宿主上整页空白 ✗
//     · page.size=null 没折算就交给视图 → 402×0 的怪画布 ✗
//     · 防抖队列没把回包 rev 当成下一笔 baseRev → 自己撞自己 409 ✗
//     · 409 直接静默丢弃改动 → 用户以为存上了 ✗
//     · 导出 HTML 只渲染第一页 → 项目里其它页消失 ✗
//   → 这一份把**整份客户端零件**塞进 new Function（假 React + 假 fetch + 假视图句柄），
//     对上面每一条做可观测断言；不碰 lib/ui/**、不碰宿主、零依赖。
//
// 覆盖（任务书 ①~⑧）：
//   ① /v2/ping 失败 → 回落 v1（不报错、不拉项目）；成功 → 用 v2 组件
//   ② 项目列表渲染 + 选项目 → /pages + /page/get → mount 视图（断言传参/折算）
//   ③ 新建项目内联表单：平板 → POST /v2/project 体 = {name,size:[768,1024],platform}
//   ④ onPatch 300ms 防抖 + 单飞；回包 rev 成为第二笔 baseRev；onReplace 带 baseRev
//   ⑤ 409 → 拉最新页 + view.refresh + DOM 提示；「重试我的改动」把用户改动叠回去
//   ⑥ ＋页面 / 重命名 / 删除 / 排序 → 对应接口被调用，并重新拉列表
//   ⑦ 导出 JSON/HTML：请求参数正确；HTML 的 section 数 = 项目页数
//   ⑧ 没有改动就绝不发写请求（也不乱挂 beforeunload）
//   · 模块加载：渲染器与视图 URL 都带同一个 v=EXPECT_VIEW2_VERSION（2026-12-05：防旧 renderer 缓存）
//
// 环境变量 CCV_UI2_SRC：指向另一份源码（默认本仓库那份）。
//   用途：拿空文件跑同一份断言，证明这些断言对"没有实现"是真会红的（红→绿证据）。
'use strict'

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const SRC_FILE = process.env.CCV_UI2_SRC
  ? path.resolve(process.env.CCV_UI2_SRC)
  : path.join(ROOT, 'src/client/features/ui-canvas-v2.js')

let pass = 0
let fail = 0
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); return true }
  fail++
  console.log('  ✗ ' + name + (extra != null ? ('\n      ' + String(extra).slice(0, 600)) : ''))
  return false
}
function eq(a, b, name) {
  return ok(name, JSON.stringify(a) === JSON.stringify(b), '实际 ' + JSON.stringify(a) + '，期望 ' + JSON.stringify(b))
}
function section(title) { console.log('\n══ ' + title + ' ══') }
// CCV_UI2_TRACE=1：把「写队列 / 409」实际发出去的 body 打出来（给验收留实测输出，平时不吵）
const TRACE = !!process.env.CCV_UI2_TRACE
function trace(label, value) {
  if (!TRACE) return
  console.log('  · ' + label + ' = ' + ((typeof value === 'string') ? value : JSON.stringify(value)))
}

let SRC = ''
try { SRC = fs.readFileSync(SRC_FILE, 'utf8') } catch (e) { SRC = '' }
console.log('源码：' + SRC_FILE + (SRC ? ('（' + SRC.length + ' 字符）') : '（读不到 → 全部断言应红）'))

const WANT = [
  'CcvUiCanvasV2View', 'CcvUiCanvasTabV2', 'ccvUi2MakeWriteQueue', 'ccvUi2BuildExportHtml',
  'ccvUi2FoldPage', 'ccvUi2ApplyOps', 'ccvUi2Ping', 'ccvUi2MakeUnloadGuard',
]

/* ══════════════════════════════════════════════════════════════════════
   一、通用小工具
   ══════════════════════════════════════════════════════════════════════ */
function tick(n) {
  let p = Promise.resolve()
  for (let i = 0; i < (n || 4); i++) p = p.then(function () { return new Promise(function (r) { setImmediate(r) }) })
  return p
}
function flat(node, out) {
  out = out || []
  if (node == null || node === false || node === true) return out
  if (Array.isArray(node)) {
    for (const n of node) flat(n, out)
    return out
  }
  if (typeof node !== 'object') return out
  out.push(node)
  const kids = (node.children || []).concat(
    node.props && node.props.children != null ? [].concat(node.props.children) : []
  )
  for (const c of kids) flat(c, out)
  return out
}
function textOf(node) {
  if (node == null || node === true || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node !== 'object') return ''
  const kids = (node.children || []).concat(
    node.props && node.props.children != null ? [].concat(node.props.children) : []
  )
  return kids.map(textOf).join('')
}
function allText(node) { return flat(node).map(function (n) { return textOf(n) }).join(' | ') }
function nodesOf(tree, pred) { return flat(tree).filter(pred) }
function byAttr(tree, attr) {
  return nodesOf(tree, function (n) { return n && n.props && n.props[attr] != null })[0] || null
}
function byText(tree, text) {
  return nodesOf(tree, function (n) {
    return n && (n.type === 'button' || n.type === 'div' || n.type === 'span') && textOf(n).trim() === text
  })[0] || null
}
function hasText(tree, needle) { return allText(tree).indexOf(needle) >= 0 }
function reqOf(env, suffix) {
  return env.rec.requests.filter(function (r) { return r.url.split('?')[0].slice(-suffix.length) === suffix })
}
function lastReq(env, suffix) {
  const list = reqOf(env, suffix)
  return list.length ? list[list.length - 1] : null
}
// 交互面板数据源（全项目 spec）：只数 /v2/page/get
function getReqs(env) {
  return env.rec.requests.filter(function (r) {
    return /\/api\/canvas\/ui\/v2\/page\/get$/.test(String(r.url).split('?')[0])
  })
}
function specsKeys(mount) {
  const ps = mount && mount.opts ? mount.opts.pageSpecs : null
  if (!ps || typeof ps !== 'object' || Array.isArray(ps)) return null
  return Object.keys(ps).sort()
}
// 抓 console.warn（失败降级只该留一条 warn）
function captureWarn() {
  const old = console.warn
  const list = []
  console.warn = function () { list.push(Array.prototype.map.call(arguments, String).join(' ')) }
  return { list: list, restore: function () { console.warn = old } }
}

/* ── 假时钟（保存防抖 / 下载回收都走它）── */
function makeClock() {
  let t = 0
  let seq = 1
  let timers = []
  return {
    now: function () { return t },
    setTimeout: function (fn, ms) {
      const h = { id: seq++, at: t + Math.max(0, ms || 0), fn: fn }
      timers.push(h)
      return h.id
    },
    clearTimeout: function (id) { timers = timers.filter(function (x) { return x.id !== id }) },
    pending: function () { return timers.length },
    tick: async function (ms) {
      t += Math.max(0, ms || 0)
      for (let guard = 0; guard < 50; guard++) {
        const due = timers.filter(function (x) { return x.at <= t })
        if (!due.length) break
        timers = timers.filter(function (x) { return x.at > t })
        due.sort(function (a, b) { return a.at - b.at })
        for (const h of due) { try { h.fn() } catch (_) {} }
        await tick(3)
      }
    },
  }
}

/* ── 假 React：状态/引用/effect 都按 hook 调用顺序登记 ── */
function makeReactRuntime() {
  const states = []
  const refs = []
  const effects = []
  const pending = []
  let si = 0
  let ri = 0
  let ei = 0
  const React = {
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
    useEffect: function (fn, deps) {
      const i = ei++
      pending.push({ i: i, fn: fn, deps: deps })
    },
  }
  function runPending() {
    const list = pending.splice(0)
    for (const p of list) {
      const prev = effects[p.i]
      let changed = !prev
      if (prev && Array.isArray(p.deps) && Array.isArray(prev.deps)) {
        changed = p.deps.length !== prev.deps.length ||
          p.deps.some(function (d, k) { return d !== prev.deps[k] })
      } else if (prev) changed = true
      if (!changed) continue
      if (prev && typeof prev.cleanup === 'function') { try { prev.cleanup() } catch (_) {} }
      const cleanup = p.fn()
      effects[p.i] = { deps: p.deps, cleanup: (typeof cleanup === 'function') ? cleanup : null }
    }
  }
  return {
    React: React,
    render: function (comp) {
      si = 0; ri = 0; ei = 0
      const tree = comp()
      runPending()
      return tree
    },
    cleanupAll: function () {
      for (const e of effects) { if (e && typeof e.cleanup === 'function') { try { e.cleanup() } catch (_) {} } }
      effects.length = 0
    },
  }
}

/* ══════════════════════════════════════════════════════════════════════
   二、假环境：window / document / fetch / v2 视图句柄
   ══════════════════════════════════════════════════════════════════════ */
function pageOf(id, name, text, extra) {
  const page = {
    version: 2, id: id, name: name, size: null, platform: null, paper: 'light', notes: [],
    root: { type: 'col', id: 'root', children: [{ type: 'text', id: 't1', text: text || ('内容 ' + id) }] },
  }
  return Object.assign(page, extra || {})
}

/* ── 极简 DOM 桩（只服务「项目选择器画进视图表头槽」这一条）──────────
   · 为什么客户端要自己画 DOM：表头槽是 lib/ui/ui-view2.js 建的普通节点，
     塞不进 React 渲染树；把 React 渲染出来的节点搬走又会在卸载时让 React
     removeChild 报错。所以项目条改成 document.createElement 画（见任务书「关键接缝」）。
   · 这里实现够用的 appendChild / 属性 / 事件冒泡 / querySelector。 */
function matchToken(el, tok) {
  const t = String(tok)
  if (!t) return false
  if (t.charAt(0) === '[') {
    const m = t.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/)
    if (!m) return false
    const v = el.getAttribute(m[1])
    if (m[2] == null) return v != null
    return v === m[2]
  }
  if (t.charAt(0) === '.') {
    return String(el.getAttribute('class') || '').split(/\s+/).indexOf(t.slice(1)) >= 0
  }
  if (t.charAt(0) === '#') return el.getAttribute('id') === t.slice(1)
  if (t === '*') return true
  return el.tagName === t.toUpperCase()
}
function elMatch(el, sel) {
  const parts = String(sel).trim().split(/\s+/).filter(function (x) { return !!x })
  if (!parts.length) return false
  return parts.every(function (tok) { return matchToken(el, tok) })
}
function queryAllIn(root, sel) {
  const out = []
  function walk(node) {
    for (const c of node.children) {
      if (elMatch(c, sel)) out.push(c)
      walk(c)
    }
  }
  walk(root)
  return out
}
function makeElStub(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    attrs: {}, children: [], parentNode: null, _text: '', _html: '', _listeners: {},
    style: { cssText: '' }, value: '', disabled: false, checked: false, _doc: null,
    setAttribute: function (k, v) { el.attrs[String(k)] = String(v) },
    getAttribute: function (k) {
      return Object.prototype.hasOwnProperty.call(el.attrs, String(k)) ? el.attrs[String(k)] : null
    },
    removeAttribute: function (k) { delete el.attrs[String(k)] },
    hasAttribute: function (k) { return Object.prototype.hasOwnProperty.call(el.attrs, String(k)) },
    appendChild: function (c) {
      if (!c) return c
      if (c.parentNode && c.parentNode.children) {
        const i = c.parentNode.children.indexOf(c)
        if (i >= 0) c.parentNode.children.splice(i, 1)
      }
      c.parentNode = el
      el.children.push(c)
      return c
    },
    removeChild: function (c) {
      const i = el.children.indexOf(c)
      if (i >= 0) { el.children.splice(i, 1); c.parentNode = null }
      return c
    },
    remove: function () { if (el.parentNode) el.parentNode.removeChild(el) },
    addEventListener: function (t, fn) { (el._listeners[t] = el._listeners[t] || []).push(fn) },
    removeEventListener: function (t, fn) {
      const a = el._listeners[t]
      if (!a) return
      const i = a.indexOf(fn)
      if (i >= 0) a.splice(i, 1)
    },
    fire: function (type, extra) {
      const ev = extra || {}
      if (!ev.target) ev.target = el
      if (!ev.preventDefault) ev.preventDefault = function () { this.defaultPrevented = true }
      if (!ev.stopPropagation) ev.stopPropagation = function () { this._stop = true }
      let node = el
      while (node) {
        const arr = (node._listeners && node._listeners[type] ? node._listeners[type] : []).slice()
        for (const fn of arr) { fn.call(node, ev); if (ev._stop) return ev }
        node = node.parentNode || null
      }
      const dl = (el._doc && el._doc._listeners) || []
      for (const l of dl.slice()) {
        if (l.type === type) { l.fn(ev); if (ev._stop) return ev }
      }
      return ev
    },
    click: function () { return el.fire('click') },
    focus: function () {}, blur: function () {},
    getBoundingClientRect: function () { return { top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 } },
    querySelector: function (sel) { return queryAllIn(el, sel)[0] || null },
    querySelectorAll: function (sel) { return queryAllIn(el, sel) },
  }
  Object.defineProperty(el, 'textContent', {
    get: function () {
      let s = el._text || ''
      for (const c of el.children) s += c.textContent
      return s
    },
    set: function (v) { el._text = String(v == null ? '' : v); el.children = [] },
  })
  Object.defineProperty(el, 'innerHTML', {
    get: function () { return el._html },
    set: function (v) { el._html = String(v == null ? '' : v); el.children = []; el._text = '' },
  })
  return el
}

/* 自动刷新 watch 的回包（任务书④~⑨）：默认一套稳定指纹，用例改哪个字段就传哪个 */
function watchPayload(over) {
  return Object.assign({
    ok: true, project: 'pj-a',
    projectRev: 'pr1', pagesRev: 'ps1', pageRev: 'pv1',
    order: ['p-1', 'p-2'], ids: ['p-1', 'p-2'],
  }, over || {})
}

function makeEnv(opt) {
  opt = opt || {}
  const clock = makeClock()
  const rec = {
    requests: [],
    patches: [],
    replaces: [],
    creates: [],
    renames: [],
    deletes: [],
    reorders: [],
    projects: [],
    downloads: [],
    blobs: {},
    events: [],
    registered: null,
    registeredCards: 0,
    mounts: [],
    mountErrors: [],
    liveMount: null,
    projectRenames: [],
    projectDeletes: [],
    pageDuplicates: [],
    watch: [],            // 自动刷新轮询：每次 GET /v2/watch 的查询参数
  }
  const projectList = (opt.projects || [
    { id: 'pj-1', name: 'pj-a', size: [400, 900], platform: 'web', pages: 2, updatedAt: 't' },
    { id: 'pj-2', name: 'pj-b', size: [768, 1024], platform: 'ios', pages: 1, updatedAt: 't' },
  ]).map(function (p) { return Object.assign({}, p) })
  const pagesByProject = opt.pagesByProject || {
    'pj-a': [
      { id: 'p-1', name: '首页', size: null, platform: null, paper: 'light', rev: 'r1' },
      { id: 'p-2', name: '设置', size: [1200, 900], platform: 'web', paper: 'dark', rev: 'r2' },
    ],
    'pj-b': [
      { id: 'p-3', name: 'B 页', size: null, platform: null, paper: 'light', rev: 'r3' },
    ],
  }
  const pagesData = opt.pagesData || {
    'p-1': pageOf('p-1', '首页', '服务器内容'),
    'p-2': pageOf('p-2', '设置', '设置内容', { size: [1200, 900], platform: 'web', paper: 'dark' }),
    'p-3': pageOf('p-3', 'B 页', 'B 内容'),
  }
  const revs = {}
  Object.keys(pagesByProject).forEach(function (pj) {
    (pagesByProject[pj] || []).forEach(function (p) { revs[p.id] = p.rev || 'r0' })
  })

  const docListeners = []
  function fireDoc(type, extra) {
    const ev = extra || {}
    if (!ev.preventDefault) ev.preventDefault = function () { this.defaultPrevented = true }
    if (!ev.stopPropagation) ev.stopPropagation = function () { this._stop = true }
    for (const l of docListeners.slice()) {
      if (l.type === type) l.fn(ev)
    }
    return ev
  }

  const hostEl = makeElStub('div')
  hostEl.clientWidth = 800
  hostEl.clientHeight = 600

  const blobSeq = { n: 0 }
  const win = {
    addEventListener: function (t) { rec.events.push(['add', t]) },
    removeEventListener: function (t) { rec.events.push(['remove', t]) },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    __ccvFeatures: { views: {} },
    __v2Mount: function (el, opts) {
      // 真视图会自己建 .ccv2-projslot 并调用 renderProjectBar(slot)；桩照做一遍，
      //   让「客户端把项目选择器画进槽里」这件事在测试里是可观测的。
      const slot = makeElStub('div')
      slot._doc = documentStub
      slot.setAttribute('data-fake-projslot', '1')
      const handle = {
        el: el, opts: opts || {}, projSlot: slot, refreshCalls: [], destroyCount: 0,
        setSaveCalls: [], closeMenusCalls: 0,
        refresh: function (p) { this.refreshCalls.push(p) },
        destroy: function () {
          this.destroyCount++
          if (rec.liveMount === handle) rec.liveMount = null
        },
        getPage: function () { return this.opts.page },
        setZoom: function () {},
        setSaveState: function (st, title) { this.setSaveCalls.push([st, title || '']) },
        closeMenus: function () { this.closeMenusCalls++ },
      }
      rec.mounts.push(handle)
      rec.liveMount = handle
      if (typeof handle.opts.renderProjectBar === 'function') {
        try { handle.opts.renderProjectBar(slot) } catch (e) { rec.mountErrors.push((e && e.message) || String(e)) }
      }
      return handle
    },
  }
  win.Blob = function (parts) { this._text = (parts || []).join('') }
  win.URL = {
    createObjectURL: function (b) {
      const u = 'blob:mock-' + (++blobSeq.n)
      rec.blobs[u] = b && b._text != null ? b._text : ''
      return u
    },
    revokeObjectURL: function () {},
  }

  // 假 v1 视图：只要被渲染，就留下 data-v1 标记（回落断言用它）
  const v1 = function CcvUiCanvasV1Stub() { return { type: 'div', props: { 'data-v1': '' }, children: ['v1 视图'] } }
  win.__ccvFeatures.views.ui = v1

  const documentStub = {
    _listeners: docListeners,
    visibilityState: 'visible',   // 自动刷新轮询只在可见时跑；用例可改成 hidden 再触发事件
    createElement: function (tag) {
      const el = makeElStub(tag)
      el._doc = documentStub
      if (String(tag).toLowerCase() === 'a') {
        // 下载桩：点一下就把 href/download 记进 rec.downloads
        el.click = function () {
          el.clicked = true
          rec.downloads.push({ filename: el.download || el.attrs.download, href: el.href || el.attrs.href })
        }
      }
      return el
    },
    body: makeElStub('body'),
    addEventListener: function (t, fn) { docListeners.push({ type: t, fn: fn }) },
    removeEventListener: function (t, fn) {
      for (let i = 0; i < docListeners.length; i++) {
        if (docListeners[i].type === t && docListeners[i].fn === fn) { docListeners.splice(i, 1); return }
      }
    },
  }

  function jsonRes(status, body) {
    const text = (typeof body === 'string') ? body : JSON.stringify(body)
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status: status,
      text: function () { return Promise.resolve(text) },
      json: function () { return Promise.resolve(typeof body === 'string' ? JSON.parse(body) : body) },
    })
  }

  let patchSeq = 0
  function nextPatchRev() { return 'rev-' + (++patchSeq) }

  function findPageMeta(project, id) {
    const list = pagesByProject[project] || []
    for (const p of list) if (p.id === id) return p
    return null
  }

  function fetchStub(url, o) {
    const u = String(url)
    const method = String((o && o.method) || 'GET').toUpperCase()
    const body = (function () { try { return o && o.body ? JSON.parse(o.body) : null } catch (_) { return null } })()
    rec.requests.push({ url: u, method: method, body: body })

    // 模块源码（按契约从两个路由加载；真实浏览器里由宿主发）
    if (u.indexOf('/api/canvas/ui/ui-canvas.js') === 0) {
      if (opt.rendererSource) return Promise.resolve({ ok: true, status: 200, text: function () { return Promise.resolve(opt.rendererSource) } })
      return Promise.resolve({
        ok: true, status: 200,
        text: function () {
          return Promise.resolve('window.__ccvUi = { renderScreen: function (spec) { return { ok: true, html: '
            + '"<div data-rendered=\\"" + String(spec.screen) + "\\" style=\\"color:var(--dsw-alias-label-primary,#1c1f23)\\">" + String(spec.screen) + "</div>" } } };')
        },
      })
    }
    if (u.indexOf('/api/canvas/ui/ui-view2.js') === 0) {
      if (opt.view2Source) return Promise.resolve({ ok: true, status: 200, text: function () { return Promise.resolve(opt.view2Source) } })
      // 视图桩的版本跟着源码里的 EXPECT_VIEW2_VERSION 走（红→绿阶段都能真挂载；
      //   版本常量本身由 ② 的 `v=v2-…` 请求断言锁住）
      const srcVer = (SRC.match(/EXPECT_VIEW2_VERSION\s*=\s*'([^']+)'/) || [])[1]
      const ver = opt.view2Version || srcVer || 'v2-2026-11-26'
      const src = 'window.__ccvUi2 = { VIEW2_VERSION: ' + JSON.stringify(ver)
        + ', mount: function (el, opts) { return window.__v2Mount(el, opts) },'
        + ' destroy: function () {}, refresh: function () {} };'
      return Promise.resolve({ ok: true, status: 200, text: function () { return Promise.resolve(src) } })
    }

    // 探活
    if (u.indexOf('/api/canvas/ui/v2/ping') === 0) {
      if (typeof opt.ping === 'function') return opt.ping()
      return jsonRes(200, { ok: true, version: 2 })
    }
    // 自动刷新：GET /v2/watch 轻量指纹
    //   默认 404 = 老宿主/没实现 → 客户端必须静默失败（不弹红条、不刷屏），
    //   这样老用例的请求计数不会被轮询污染；需要自动刷新用例时传 opt.watch。
    if (/\/api\/canvas\/ui\/v2\/watch$/.test(u.split('?')[0]) && method === 'GET') {
      const q = {}
      const qi = u.indexOf('?')
      if (qi >= 0) {
        u.slice(qi + 1).split('&').forEach(function (kv) {
          if (!kv) return
          const at = kv.indexOf('=')
          const k = at < 0 ? kv : kv.slice(0, at)
          const v = at < 0 ? '' : kv.slice(at + 1)
          q[decodeURIComponent(k)] = decodeURIComponent(v)
        })
      }
      rec.watch.push(q)
      if (typeof opt.watch === 'function') {
        const r = opt.watch(q, rec)
        if (r && typeof r === 'object' &&
          (Object.prototype.hasOwnProperty.call(r, 'json') || Object.prototype.hasOwnProperty.call(r, 'status'))) {
          return jsonRes(r.status || 200, r.json || {})
        }
        return jsonRes(200, r || {})
      }
      return jsonRes(404, { ok: false, error: '测试桩没实现 watch（老宿主）' })
    }

    // 项目列表
    if (u.indexOf('/api/canvas/ui/v2/projects') >= 0) {
      rec.projects.push(true)
      return jsonRes(200, { ok: true, projects: projectList.slice() })
    }
    // 新建项目
    if (/\/api\/canvas\/ui\/v2\/project$/.test(u.split('?')[0]) && method === 'POST') {
      const r = (typeof opt.projectResponse === 'function')
        ? opt.projectResponse(body)
        : { status: 200, json: { ok: true, project: { name: body && body.name, size: body && body.size, platform: body && body.platform } } }
      if (r && r.json && r.json.ok) {
        projectList.push({
          id: 'pj-new', name: r.json.project.name, size: r.json.project.size,
          platform: r.json.project.platform, pages: 0, updatedAt: 't',
        })
        pagesByProject[r.json.project.name] = []
      }
      return jsonRes((r && r.status) || 200, (r && r.json) || {})
    }
    // 项目重命名（新契约 POST /v2/project/rename {project,name}）
    if (/\/api\/canvas\/ui\/v2\/project\/rename$/.test(u.split('?')[0]) && method === 'POST') {
      rec.projectRenames.push(body)
      const r = (typeof opt.projectRenameResponse === 'function')
        ? opt.projectRenameResponse(body)
        : { status: 200, json: { ok: true, project: body && body.name } }
      if (r && r.status === 200 && r.json && r.json.ok) {
        const oldName = body && body.project
        const newName = r.json.project
        const pj = projectList.find(function (p) { return p.name === oldName })
        if (pj) pj.name = newName
        pagesByProject[newName] = pagesByProject[oldName] || []
        delete pagesByProject[oldName]
      }
      return jsonRes((r && r.status) || 200, (r && r.json) || {})
    }
    // 项目删除（新契约 POST /v2/project/delete {project} → 移到 .trash）
    if (/\/api\/canvas\/ui\/v2\/project\/delete$/.test(u.split('?')[0]) && method === 'POST') {
      rec.projectDeletes.push(body)
      const r = (typeof opt.projectDeleteResponse === 'function')
        ? opt.projectDeleteResponse(body)
        : { status: 200, json: { ok: true, project: body && body.project, trashedTo: '.trash/' + (body && body.project) } }
      if (r && r.status === 200 && r.json && r.json.ok) {
        const oldName = body && body.project
        const at = projectList.findIndex(function (p) { return p.name === oldName })
        if (at >= 0) projectList.splice(at, 1)
        delete pagesByProject[oldName]
      }
      return jsonRes((r && r.status) || 200, (r && r.json) || {})
    }
    // 页面复制（新契约 POST /v2/page/duplicate {project,id,name?} → 新页）
    if (/\/api\/canvas\/ui\/v2\/page\/duplicate$/.test(u.split('?')[0]) && method === 'POST') {
      rec.pageDuplicates.push(body)
      const r = (typeof opt.duplicateResponse === 'function')
        ? opt.duplicateResponse(body)
        : { status: 200, json: null }
      if (r && r.status === 200) {
        const srcId = body && body.id
        const src = pagesData[srcId]
        const newId = (opt.duplicatePageId || 'p-copy')
        const name = (body && body.name) || ((src && src.name) || '页面') + ' 副本'
        const copy = pageOf(newId, name, src && src.root && src.root.children && src.root.children[0]
          ? src.root.children[0].text : '复制内容')
        if (src) {
          copy.size = src.size
          copy.platform = src.platform
          copy.paper = src.paper
          copy.root = JSON.parse(JSON.stringify(src.root))
        }
        pagesData[newId] = copy
        revs[newId] = 'rd1'
        pagesByProject[body.project] = (pagesByProject[body.project] || []).concat([
          { id: newId, name: name, size: copy.size, platform: copy.platform, paper: copy.paper, rev: 'rd1' },
        ])
        return jsonRes(200, { ok: true, page: copy, rev: 'rd1' })
      }
      return jsonRes((r && r.status) || 200, (r && r.json) || {})
    }
    // 页面清单
    if (/\/api\/canvas\/ui\/v2\/pages$/.test(u.split('?')[0]) && method === 'POST') {
      const pj = body && body.project
      return jsonRes(200, { ok: true, project: pj, pages: (pagesByProject[pj] || []).slice() })
    }
    // 整页读取（409 之后也走这里拉最新；交互面板的「全项目 spec」也走它）
    if (/\/api\/canvas\/ui\/v2\/page\/get$/.test(u.split('?')[0]) && method === 'POST') {
      const id = body && body.id
      const respond = function () {
        if (typeof opt.pageGetResponse === 'function') {
          const r = opt.pageGetResponse(body)
          if (r) return jsonRes(r.status || 200, r.json || {})
        }
        const page = pagesData[id]
        if (!page) return jsonRes(404, { ok: false, error: '页面不存在' })
        return jsonRes(200, { ok: true, page: page, rev: revs[id] || 'r0' })
      }
      // pageGetGate：把回包挂住（证明「先 mount、后台补 spec」确实没等）
      const gate = (typeof opt.pageGetGate === 'function') ? opt.pageGetGate(body) : null
      return gate ? Promise.resolve(gate).then(respond) : respond()
    }
    // 写盘：patch / replace
    if (/\/api\/canvas\/ui\/v2\/page\/(patch|replace)$/.test(u.split('?')[0]) && method === 'POST') {
      const isReplace = /replace$/.test(u.split('?')[0])
      if (isReplace) rec.replaces.push(body)
      else rec.patches.push(body)
      const r = isReplace
        ? ((typeof opt.replaceResponse === 'function') ? opt.replaceResponse(body, env) : { status: 200, json: { ok: true, rev: nextPatchRev() } })
        : ((typeof opt.patchResponse === 'function') ? opt.patchResponse(body, env) : { status: 200, json: { ok: true, rev: nextPatchRev() } })
      // 支持返回 Promise（自动刷新用例要挂住写请求，模拟"队列 busy"）
      return Promise.resolve(r).then(function (rr) {
        if (rr && rr.status === 200 && rr.json && rr.json.ok && rr.json.rev) revs[body.id] = rr.json.rev
        return jsonRes((rr && rr.status) || 200, (rr && rr.json) || {})
      })
    }
    // 建页
    if (/\/api\/canvas\/ui\/v2\/page\/create$/.test(u.split('?')[0]) && method === 'POST') {
      rec.creates.push(body)
      const pj = body && body.project
      const id = (opt.newPageId || 'p-9')
      const page = pageOf(id, '页面 1', '新页面')
      pagesData[id] = page
      revs[id] = 'rc1'
      pagesByProject[pj] = (pagesByProject[pj] || []).concat([{ id: id, name: page.name, size: null, platform: null, paper: 'light', rev: 'rc1' }])
      return jsonRes(200, { ok: true, page: page, rev: 'rc1' })
    }
    // 改名
    if (/\/api\/canvas\/ui\/v2\/page\/rename$/.test(u.split('?')[0]) && method === 'POST') {
      rec.renames.push(body)
      const meta = findPageMeta(body.project, body.id)
      if (meta) meta.name = body.name
      if (pagesData[body.id]) pagesData[body.id].name = body.name
      return jsonRes(200, { ok: true, id: body.id, name: body.name, rev: 'rn1' })
    }
    // 删除
    if (/\/api\/canvas\/ui\/v2\/page\/delete$/.test(u.split('?')[0]) && method === 'POST') {
      rec.deletes.push(body)
      pagesByProject[body.project] = (pagesByProject[body.project] || []).filter(function (p) { return p.id !== body.id })
      delete pagesData[body.id]
      return jsonRes(200, { ok: true, id: body.id, deleted: true })
    }
    // 排序
    if (/\/api\/canvas\/ui\/v2\/page\/reorder$/.test(u.split('?')[0]) && method === 'POST') {
      rec.reorders.push(body)
      const byId = {}
      ;(pagesByProject[body.project] || []).forEach(function (p) { byId[p.id] = p })
      pagesByProject[body.project] = (body.order || []).map(function (id) { return byId[id] }).filter(Boolean)
      return jsonRes(200, { ok: true, order: body.order, rev: 'ro1' })
    }
    // 导出
    if (u.indexOf('/api/canvas/ui/v2/export') >= 0) {
      const format = (function () { const m = /[?&]format=([^&]*)/.exec(u); return m ? m[1] : 'json' })()
      const pj = (function () { const m = /[?&]project=([^&]*)/.exec(u); return m ? decodeURIComponent(m[1]) : '' })()
      if (format === 'json') {
        const bundle = {
          version: 2,
          project: { name: pj, size: [400, 900], platform: 'web' },
          pages: (pagesByProject[pj] || []).map(function (p) { return pagesData[p.id] }),
        }
        return jsonRes(200, JSON.stringify(bundle))
      }
      const pages = (pagesByProject[pj] || []).map(function (p) {
        return {
          id: p.id, name: p.name,
          size: p.size == null ? [400, 900] : p.size,
          paper: p.paper, html: null, spec: pagesData[p.id],
        }
      })
      return jsonRes(200, {
        ok: true, format: 'html',
        project: { name: pj, size: [400, 900], platform: 'web' },
        pages: pages,
      })
    }
    return jsonRes(404, { ok: false, error: '测试桩没实现：' + u })
  }

  function h(tag, props) {
    const p = Object.assign({}, props || {})
    if (p.ref && typeof p.ref === 'object') p.ref.current = hostEl
    return { type: tag, props: p, children: Array.prototype.slice.call(arguments, 2) }
  }

  const rt = makeReactRuntime()
  const env = {
    clock: clock,
    rec: rec,
    win: win,
    document: documentStub,
    hostEl: hostEl,
    rt: rt,
    h: h,
    fetch: fetchStub,
    v1: v1,
    projectList: projectList,
    pagesByProject: pagesByProject,
    pagesData: pagesData,
    revs: revs,
    api: null,
    comp: null,
    tree: null,
  }
  env.render = function () { env.tree = rt.render(env.comp); return env.tree }
  env.lastMount = function () { return rec.mounts[rec.mounts.length - 1] || null }
  env.liveMount = function () { return rec.liveMount || null }
  env.fireDoc = fireDoc
  env.docListenerCount = function () { return docListeners.length }
  // 项目选择器当前所在位置：视图挂着时在表头槽里，没挂时在 React 的兜底行里
  env.projSel = function () {
    const live = rec.liveMount
    if (live && live.projSlot) {
      const el = live.projSlot.querySelector('[data-ccv-v2-project]')
      return el ? { el: el, dom: true, value: el.value } : null
    }
    const node = byAttr(env.tree, 'data-ccv-v2-project')
    return node ? { el: node, dom: false, value: node.props && node.props.value } : null
  }
  env.elIn = function (selector) {
    const live = rec.liveMount
    if (!live || !live.projSlot) return null
    return live.projSlot.querySelector(selector)
  }
  env.load = function () {
    const tail = '\n; return {' + WANT.map(function (n) {
      return n + ': (typeof ' + n + ' === "function" ? ' + n + ' : null)'
    }).join(', ') + '}'
    const fn = new Function(
      'window', 'document', 'React', 'h', 'ccvLog', 'ccvRegisterFeature', 'fetch',
      SRC + tail
    )
    env.api = fn(
      win, documentStub, rt.React, h,
      function () {},
      function (def) {
        rec.registered = def || null
        if (def && def.id === 'ui' && def.view) {
          win.__ccvFeatures.views.ui = def.view
          if (def.card) rec.registeredCards++
        }
      },
      fetchStub
    )
    return env.api
  }
  return env
}

/* 切页/异步之后让 promise 链跑完再重绘 */
async function settle(env, n, ms) {
  global.window = env.win
  await tick(n || 20)
  if (ms != null) { await env.clock.tick(ms); await tick(8) }
  env.render()
  return env.tree
}

async function bootInner(opt) {
  const env = makeEnv(opt)
  const api = env.load()
  if (!api || !api.CcvUiCanvasV2View) throw new Error('客户端里没有 CcvUiCanvasV2View')
  env.comp = api.CcvUiCanvasV2View
  global.window = env.win
  env.render()
  await settle(env, 24)
  return env
}

/* ══════════════════════════════════════════════════════════════════════
   三、用例
   ══════════════════════════════════════════════════════════════════════ */
async function main() {
  /* ── ① 直接注册 v2（v1 已删除，没有回落层）──────────────────────── */
  section('① 直接注册 v2 组件 + 首页卡片')
  try {
    const env = makeEnv({})
    const api = env.load()
    ok('客户端导出 v2 视图组件 CcvUiCanvasV2View', typeof api.CcvUiCanvasV2View === 'function')
    const srcText = fs.readFileSync(path.join(ROOT, 'src/client/features/ui-canvas-v2.js'), 'utf8')
    ok('不再有 v1 回落包装（CcvUiCanvasTabV2 / CCV_UI_V1_VIEW 已移除）',
      typeof api.CcvUiCanvasTabV2 !== 'function' && srcText.indexOf('CCV_UI_V1_VIEW') < 0)
    ok('注册了 UI 话布标签页（id = ui）', !!env.rec.registered && env.rec.registered.id === 'ui')
    ok('同时登记了首页卡片（v1 删掉后首页不能少一张卡）',
      !!(env.rec.registered && env.rec.registered.card) && env.rec.registered.card.title === 'UI 话布')
    env.comp = api.CcvUiCanvasV2View
    global.window = env.win
    env.render()
    await settle(env, 24)
    ok('渲染不抛错、进入 v2 主流程', !byAttr(env.tree, 'data-ccv-v2-error'))
    env.rt.cleanupAll()
  } catch (e) { ok('用例 ① 不抛错', false, e && e.stack) }

  /* ── ② 项目列表 + 选项目 → pages + page/get → mount ───────────── */
  section('② 项目列表 + 选项目 → /pages + /page/get → mount 视图')
  let base = null
  try {
    const env = await bootInner({})
    base = env
    ok('客户端导出了 CcvUiCanvasV2View', typeof env.api.CcvUiCanvasV2View === 'function')
    const m = env.lastMount()
    const slot = m && m.projSlot
    ok('挂载时视图调用 renderProjectBar(slot)（表头左侧槽交出来了）',
      !!(m && typeof m.opts.renderProjectBar === 'function' && slot))
    const selEl = slot ? slot.querySelector('[data-ccv-v2-project]') : null
    ok('客户端把项目选择器画进了槽（不是自己再占一整行）', !!selEl)
    ok('React 树里不再有独立一整行项目条', !byAttr(env.tree, 'data-ccv-v2-projectbar'),
      allText(env.tree).slice(0, 200))
    ok('原来的「项目「…」· N 个页面 · 已保存」状态行已删掉（信息进表头）',
      !byAttr(env.tree, 'data-ccv-v2-status'))
    const opts = selEl ? selEl.children.filter(function (c) { return c.tagName === 'OPTION' }) : []
    ok('下拉里有 2 个项目', opts.length === 2, '实际 ' + opts.length)
    ok('首屏默认选中第一个项目', selEl && selEl.value === 'pj-a', selEl && selEl.value)
    ok('选项里带页面数（pj-a（2 页））',
      opts.some(function (o) { return /pj-a（2 页）/.test(o.textContent) }),
      opts.map(function (o) { return o.textContent }).join(' | '))
    ok('「＋新建项目」「⋯」也在同一排里',
      !!slot.querySelector('[data-ccv-v2-project-new]') && !!slot.querySelector('[data-ccv-v2-project-menu]'))
    ok('模块按契约顺序加载：先 ui-canvas.js 再 ui-view2.js',
      (function () {
        const a = env.rec.requests.findIndex(function (r) { return r.url.indexOf('/api/canvas/ui/ui-canvas.js') === 0 })
        const b = env.rec.requests.findIndex(function (r) { return r.url.indexOf('/api/canvas/ui/ui-view2.js') === 0 })
        return a >= 0 && b > a
      })())
    ok('v2 视图模块请求带了期望版本参数 v=v2-2026-12-15（视图版本常量）',
      !!env.rec.requests.find(function (r) { return r.url.indexOf('/ui-view2.js') >= 0 && r.url.indexOf('v=v2-2026-12-15') >= 0 }))
    // 2026-12-05 主人报「渲染层没实现 x/y」→ 实为浏览器缓存了旧 renderer：
    //   渲染器请求以前不带版本参数（视图带了），老浏览器 fetch 命中内存缓存继续用旧 ui-canvas.js。
    //   锁死：渲染器 URL 必须带 v=，而且与视图同一个版本号（发版后浏览器一定拿到新 renderer）。
    ok('渲染器模块请求也带版本参数 v=，且与视图同一版本号（防浏览器缓存旧 renderer）',
      (function () {
        const verOf = function (u) { const m = /[?&]v=([^&]*)$/.exec(String(u)); return m ? m[1] : '' }
        const viewReq = env.rec.requests.find(function (r) { return r.url.indexOf('/ui-view2.js') >= 0 })
        const renReq = env.rec.requests.find(function (r) { return r.url.indexOf('/ui-canvas.js') >= 0 })
        return !!(viewReq && renReq && verOf(viewReq.url) && verOf(renReq.url) === verOf(viewReq.url))
      })(),
      (function () {
        const renReq = env.rec.requests.find(function (r) { return r.url.indexOf('/ui-canvas.js') >= 0 })
        return '渲染器请求：' + (renReq ? renReq.url : '无')
      })())

    ok('挂载了视图', !!m && m.el === env.hostEl)
    ok('mount 传 project.name = pj-a', m && m.opts.project && m.opts.project.name === 'pj-a')
    ok('mount 传 project.size = [400,900]', m && JSON.stringify(m.opts.project.size) === '[400,900]')
    ok('mount 传 pages 列表（2 页）', m && Array.isArray(m.opts.pages) && m.opts.pages.length === 2)
    ok('mount 传的 page.size 已折算成实际值 [400,900]（null 继承项目，视图不折算）',
      m && JSON.stringify(m.opts.page.size) === '[400,900]', m && JSON.stringify(m.opts.page.size))
    ok('mount 传的 page.platform 已折算成 web', m && m.opts.page.platform === 'web')
    ok('mount 传的 page.root 原样带过去', m && m.opts.page.root && m.opts.page.root.type === 'col')
    const cbNames = ['onPatch', 'onReplace', 'onNavigate', 'onCreatePage', 'onRenamePage',
      'onDeletePage', 'onReorderPages', 'onExport', 'onDirtyChange', 'onDuplicatePage']
    ok('mount 传了全部 10 个回调', m && cbNames.every(function (k) { return typeof m.opts.callbacks[k] === 'function' }),
      m ? cbNames.filter(function (k) { return typeof m.opts.callbacks[k] !== 'function' }).join(',') : 'no mount')
    ok('mount 多传一个 onMenuOpen（视图开菜单时让客户端收起 ⋯ 菜单，互斥）',
      m && typeof m.opts.callbacks.onMenuOpen === 'function')

    // 选第二个项目（直接操作槽里的 <select>，和真人点下拉一样发 change）
    selEl.value = 'pj-b'
    selEl.fire('change', { target: selEl })
    await settle(env, 24)
    const pagesReq = lastReq(env, '/v2/pages')
    eq(pagesReq && pagesReq.body, { project: 'pj-b' }, '切项目后 POST /v2/pages 体 = {project:pj-b}')
    const getReq = lastReq(env, '/v2/page/get')
    eq(getReq && getReq.body, { project: 'pj-b', id: 'p-3' }, '切项目后 POST /v2/page/get 取第一页')
    const m2 = env.lastMount()
    ok('新项目重新挂载了视图', m2 && m2 !== m)
    ok('新项目的 pages 已传给视图（1 页）', m2 && m2.opts.pages.length === 1 && m2.opts.pages[0].id === 'p-3')
    ok('pj-b 的页面尺寸继承项目 [768,1024]', m2 && JSON.stringify(m2.opts.page.size) === '[768,1024]')
    ok('pj-b 的平台继承项目 ios', m2 && m2.opts.page.platform === 'ios')
    const sel2 = m2 && m2.projSlot ? m2.projSlot.querySelector('[data-ccv-v2-project]') : null
    eq(sel2 && sel2.value, 'pj-b', '新槽里的选择器跟着切到 pj-b')
  } catch (e) { ok('用例 ② 不抛错', false, e && e.stack) }
  if (base) base.rt.cleanupAll()

  /* ── ③ 新建项目浮层：平板 768×1024 ─────────────────────────────── */
  section('③ 新建项目浮层（表头「＋」）：选平板 → POST /v2/project 体 = {name,size:[768,1024],platform}')
  try {
    const env = await bootInner({})
    const newBtn = env.elIn('[data-ccv-v2-project-new]')
    ok('表头槽里有「＋新建项目」按钮', !!newBtn)
    if (newBtn) newBtn.fire('click')
    env.render()
    ok('点「＋」出现浮层表单（不是 prompt、也不另占一排）', !!env.elIn('[data-ccv-v2-project-form]'))
    const nameIn = env.elIn('[data-ccv-v2-project-name]')
    ok('表单里有项目名输入框', !!nameIn)
    if (nameIn) { nameIn.value = '新项目'; nameIn.fire('input', { target: nameIn }) }
    env.render()
    const sizeSel = env.elIn('[data-ccv-v2-project-size]')
    ok('表单里有尺寸选择（手机/平板/网页/自定义）',
      !!sizeSel && sizeSel.children.filter(function (c) { return c.tagName === 'OPTION' }).length === 4)
    if (sizeSel) { sizeSel.value = 'tablet'; sizeSel.fire('change', { target: sizeSel }) }
    env.render()
    const createBtn = env.elIn('[data-ccv-v2-project-create]')
    ok('表单里有「创建」按钮', !!createBtn)
    if (createBtn) createBtn.fire('click')
    await settle(env, 24)
    const projectReq = env.rec.requests.find(function (r) {
      return /\/api\/canvas\/ui\/v2\/project$/.test(r.url.split('?')[0])
    })
    eq(projectReq && projectReq.body, { name: '新项目', size: [768, 1024], platform: 'web' },
      'POST /v2/project 体 = {name,size:[768,1024],platform}')
    const selNow = env.projSel()
    ok('创建成功后自动选中新项目', !!selNow && selNow.value === '新项目', selNow && selNow.value)
    ok('新项目没有页面 → 显示空态', hasText(env.tree, '还没有页面'))
    ok('空态里有「＋ 页面」按钮', !!byAttr(env.tree, 'data-ccv-v2-page-create'))
    ok('切到新项目后立刻拉了页面清单',
      !!env.rec.requests.find(function (r) { return r.url.indexOf('/v2/pages') >= 0 && r.body && r.body.project === '新项目' }))
    env.rt.cleanupAll()
  } catch (e) { ok('用例 ③ 不抛错', false, e && e.stack) }

  /* ── ④ onPatch 防抖 + baseRev 接力 ─────────────────────────────── */
  section('④ onPatch 300ms 防抖 + 单飞；回包 rev 成为下一笔 baseRev')
  try {
    const env = await bootInner({})
    const cb = env.lastMount().opts.callbacks
    cb.onPatch([{ path: 'root.children[0].text', value: '甲' }])
    await env.clock.tick(200)
    ok('改动后 200ms 内没发请求（防抖生效）', env.rec.patches.length === 0, '实际 ' + env.rec.patches.length)
    ok('有未保存改动时挂上了 beforeunload', env.rec.events.some(function (e) { return e[0] === 'add' && e[1] === 'beforeunload' }))
    await env.clock.tick(150)
    await tick(10)
    ok('300ms 后发出 1 次 patch', env.rec.patches.length === 1, '实际 ' + env.rec.patches.length)
    const first = env.rec.patches[0]
    eq(first && first.ops, [{ path: 'root.children[0].text', value: '甲' }], 'patch body.ops 正确')
    ok('patch body 带 project/id', first && first.project === 'pj-a' && first.id === 'p-1')
    ok('第一笔带上了页面首读的 rev 作 baseRev', first && first.baseRev === 'r1', first && first.baseRev)
    trace('POST /v2/page/patch #1', first)

    cb.onPatch([{ path: 'root.children[0].text', value: '乙' }])
    await env.clock.tick(400)
    await tick(10)
    ok('第二次改动又只发 1 次 patch（单飞 + 防抖）', env.rec.patches.length === 2, '实际 ' + env.rec.patches.length)
    ok('第二次 baseRev = 第一次回包的 rev（自己不再撞自己）',
      env.rec.patches[1] && env.rec.patches[1].baseRev === 'rev-1',
      env.rec.patches[1] && env.rec.patches[1].baseRev)
    ok('保存成功后摘掉 beforeunload', env.rec.events.some(function (e) { return e[0] === 'remove' && e[1] === 'beforeunload' }))
    trace('POST /v2/page/patch #2', env.rec.patches[1])

    // onReplace 也带 baseRev，且 spec 原样发出去
    const spec = {
      id: 'p-1', name: '首页', size: [400, 900], platform: 'web', paper: 'light', notes: [],
      root: { type: 'col', id: 'root', children: [{ type: 'text', id: 't1', text: '整页替换' }] },
    }
    cb.onReplace(spec)
    await env.clock.tick(400)
    await tick(10)
    const rep = env.rec.replaces[0]
    ok('onReplace → POST /v2/page/replace', !!rep)
    ok('replace 带 baseRev（上一笔回包 rev-2）', rep && rep.baseRev === 'rev-2', rep && rep.baseRev)
    ok('replace body.spec.root 完整', rep && rep.spec && rep.spec.root && rep.spec.root.children[0].text === '整页替换')
    trace('POST /v2/page/replace', rep)
    env.rt.cleanupAll()
  } catch (e) { ok('用例 ④ 不抛错', false, e && e.stack) }

  /* ── ⑤ 409 → 刷新 + 提示 + 重试我的改动 ────────────────────────── */
  section('⑤ 409 → 拉最新页 + view.refresh + 顶部提示（用户改动不丢）')
  try {
    let patchCount = 0
    const env = await bootInner({
      patchResponse: function (body, e) {
        patchCount++
        if (patchCount === 1) {
          e.revs['p-1'] = 'r9'
          e.pagesData['p-1'].root.children[0].text = '服务器内容'
          return { status: 409, json: { ok: false, code: 'conflict', error: '页面已被修改', current: { rev: 'r9' } } }
        }
        return { status: 200, json: { ok: true, rev: 'rev-ok' } }
      },
    })
    const m = env.lastMount()
    const cb = m.opts.callbacks
    cb.onPatch([{ path: 'root.children[0].text', value: '我的改动' }])
    await env.clock.tick(350)
    await settle(env, 12)
    ok('第一笔试着写盘', env.rec.patches.length === 1)
    trace('POST /v2/page/patch（会收到 409）', env.rec.patches[0])
    ok('收到 409 后又拉了最新页（POST /v2/page/get）',
      env.rec.requests.filter(function (r) { return r.url.indexOf('/v2/page/get') >= 0 }).length >= 2)
    ok('用最新页刷新了视图（handle.refresh）', m.refreshCalls.length === 1, '实际 ' + m.refreshCalls.length)
    trace('409 之后 view.refresh(latest)', m.refreshCalls[0])
    ok('刷新的是磁盘上的最新内容',
      m.refreshCalls[0] && m.refreshCalls[0].root.children[0].text === '服务器内容',
      m.refreshCalls[0] && JSON.stringify(m.refreshCalls[0].root))
    env.render()
    ok('DOM 上出现冲突提示（页面已被 AI 修改，已刷新）', hasText(env.tree, '页面已被 AI 修改，已刷新'))
    ok('提示里有「重试我的改动」按钮', !!byAttr(env.tree, 'data-ccv-v2-retry-ops'))
    ok('没有把 409 当成普通失败弹红条（走提示条而不是错误条）',
      !env.tree.children.some(function (c) { return c && c.props && c.props['data-ccv-v2-error'] }))

    byAttr(env.tree, 'data-ccv-v2-retry-ops').props.onClick()
    await settle(env, 12, 50)
    ok('重试时把用户改动叠回了最新页（视图里又能看到「我的改动」）',
      m.refreshCalls.length === 2 && m.refreshCalls[1].root.children[0].text === '我的改动',
      m.refreshCalls[1] && JSON.stringify(m.refreshCalls[1].root))
    const retryPatch = env.rec.patches[env.rec.patches.length - 1]
    trace('POST /v2/page/patch（重试我的改动）', retryPatch)
    ok('重试的 patch 用最新 rev 当 baseRev（r9）', retryPatch && retryPatch.baseRev === 'r9', retryPatch && retryPatch.baseRev)
    ok('重试的 patch 仍是用户的改动',
      retryPatch && retryPatch.ops && retryPatch.ops[0] && retryPatch.ops[0].value === '我的改动')
    env.render()
    ok('重试后提示消失', !byAttr(env.tree, 'data-ccv-v2-notice'))
    env.rt.cleanupAll()
  } catch (e) { ok('用例 ⑤ 不抛错', false, e && e.stack) }

  /* ── ⑥ 页面操作：创建 / 改名 / 删除 / 排序 ─────────────────────── */
  section('⑥ ＋页面 / 重命名 / 删除 / 排序 → 对应接口 + 重新拉列表')
  try {
    // 空项目 → ＋页面
    const empty = await bootInner({
      projects: [{ id: 'pj-e', name: 'pj-e', size: [400, 900], platform: 'web', pages: 0, updatedAt: 't' }],
      pagesByProject: { 'pj-e': [] },
      pagesData: {},
    })
    ok('空项目显示「还没有页面」', hasText(empty.tree, '还没有页面'))
    byAttr(empty.tree, 'data-ccv-v2-page-create').props.onClick()
    await settle(empty, 24)
    eq(empty.rec.creates[0], { project: 'pj-e' }, 'POST /v2/page/create 体 = {project}')
    ok('建页后重新拉了页面清单', !!lastReq(empty, '/v2/pages'))
    ok('建页后读取了新页并挂载视图', !!lastReq(empty, '/v2/page/get') && !!empty.lastMount())
    ok('建页后不再显示空态', !hasText(empty.tree, '还没有页面'))
    empty.rt.cleanupAll()

    // 已有项目：改名 / 删除 / 排序
    const env = await bootInner({})
    const cb = env.lastMount().opts.callbacks
    cb.onRenamePage('p-1', '首页改')
    await settle(env, 24)
    eq(lastReq(env, '/v2/page/rename').body, { project: 'pj-a', id: 'p-1', name: '首页改' },
      'POST /v2/page/rename 体正确')
    ok('改名后重新拉了页面清单', reqOf(env, '/v2/pages').length >= 2)
    ok('改名后重新读取并挂载了当前页',
      reqOf(env, '/v2/page/get').length >= 2 && lastReq(env, '/v2/page/get').body.id === 'p-1')

    cb.onDeletePage('p-2')
    await settle(env, 24)
    eq(lastReq(env, '/v2/page/delete').body, { project: 'pj-a', id: 'p-2' }, 'POST /v2/page/delete 体正确')
    ok('删除后重新拉了页面清单',
      !!env.rec.requests.find(function (r) { return r.url.indexOf('/v2/pages') >= 0 && JSON.stringify(r.body) === JSON.stringify({ project: 'pj-a' }) }))

    cb.onReorderPages(['p-1'])
    await settle(env, 24)
    eq(lastReq(env, '/v2/page/reorder').body, { project: 'pj-a', order: ['p-1'] }, 'POST /v2/page/reorder 体正确')
    ok('排序后视图仍在（页面没丢）', !!env.liveMount())
    env.rt.cleanupAll()
  } catch (e) { ok('用例 ⑥ 不抛错', false, e && e.stack) }

  /* ── ⑦ 导出 JSON / HTML ────────────────────────────────────────── */
  section('⑦ 导出 JSON/HTML：请求正确；HTML section 数 = 项目页数')
  try {
    const env = await bootInner({})
    const cb = env.lastMount().opts.callbacks
    cb.onExport('json')
    await settle(env, 12, 1100)
    const jsonReq = env.rec.requests.find(function (r) {
      return r.url.indexOf('/v2/export') >= 0 && r.url.indexOf('format=json') >= 0
    })
    ok('JSON 导出请求带 project + format=json',
      !!jsonReq && jsonReq.url.indexOf('project=pj-a') >= 0 && jsonReq.url.indexOf('format=json') >= 0,
      jsonReq && jsonReq.url)
    const d1 = env.rec.downloads[env.rec.downloads.length - 1]
    eq(d1 && d1.filename, 'ui-pj-a.json', 'JSON 下载文件名 = ui-pj-a.json')
    const jsonText = env.rec.blobs[d1 && d1.href] || ''
    ok('JSON 下载内容是可解析的项目 bundle',
      (function () { try { const j = JSON.parse(jsonText); return j.pages.length === 2 } catch (_) { return false } })(),
      String(jsonText).slice(0, 120))

    cb.onExport('html')
    await settle(env, 12, 1100)
    const htmlReq = env.rec.requests.find(function (r) {
      return r.url.indexOf('/v2/export') >= 0 && r.url.indexOf('format=html') >= 0
    })
    ok('HTML 导出请求带 project + format=html',
      !!htmlReq && htmlReq.url.indexOf('project=pj-a') >= 0 && htmlReq.url.indexOf('format=html') >= 0,
      htmlReq && htmlReq.url)
    const d2 = env.rec.downloads[env.rec.downloads.length - 1]
    eq(d2 && d2.filename, 'ui-pj-a.html', 'HTML 下载文件名 = ui-pj-a.html')
    const htmlText = env.rec.blobs[d2 && d2.href] || ''
    const sections = (htmlText.match(/<section class="page"/g) || []).length
    eq(sections, 2, 'HTML 里 section 数 = 项目页数（2）')
    ok('HTML 里有每页的名字（首页/设置）', htmlText.indexOf('首页') >= 0 && htmlText.indexOf('设置') >= 0)
    ok('HTML 顶部有页面切换 nav（2 个按钮）',
      (htmlText.match(/data-goto="page-\d"/g) || []).length === 2)
    ok('HTML 里的渲染结果来自 renderScreen（含 data-rendered 标记）', htmlText.indexOf('data-rendered') >= 0)
    env.rt.cleanupAll()
  } catch (e) { ok('用例 ⑦ 不抛错', false, e && e.stack) }

  /* ── ⑧ 没有改动就不发写请求 ────────────────────────────────────── */
  section('⑧ 没有未保存改动时绝不发写请求')
  try {
    const env = await bootInner({})
    // 自动刷新会周期性 GET /v2/watch（只读）：计数时把它排掉，本用例只关心写请求
    const requestCount = function () {
      return env.rec.requests.filter(function (r) {
        return !/\/api\/canvas\/ui\/v2\/watch$/.test(String(r.url).split('?')[0])
      }).length
    }
    const before = requestCount()
    await env.clock.tick(2000)
    await tick(12)
    env.render()
    const writes = env.rec.requests.filter(function (r) {
      return /\/page\/(patch|replace|create|rename|delete|reorder)(\?|$)/.test(r.url)
    })
    eq(writes.length, 0, '2 秒内没有任何写请求')
    ok('没有改动时没挂 beforeunload',
      !env.rec.events.some(function (e) { return e[0] === 'add' && e[1] === 'beforeunload' }))
    const cb = env.lastMount().opts.callbacks
    cb.onDirtyChange(false)
    await env.clock.tick(1000)
    await tick(10)
    ok('onDirtyChange(false) 也不触发任何请求', requestCount() === before,
      '多了 ' + (requestCount() - before) + '（watch 轮询不计）')
    env.rt.cleanupAll()
  } catch (e) { ok('用例 ⑧ 不抛错', false, e && e.stack) }

  /* ── ⑨ 版本不符要看得见（不静默）──────────────────────────────── */
  section('⑨ 视图版本不符 → 可读错误（不许静默）')
  try {
    const env = makeEnv({ view2Version: 'v2-1999-01-01' })
    env.load()
    env.comp = env.api.CcvUiCanvasV2View
    global.window = env.win
    env.render()
    await settle(env, 24)
    ok('版本不符时界面显示可读错误', hasText(env.tree, 'v2 视图版本不符') && hasText(env.tree, 'v2-2026-12-15'),
      allText(env.tree).slice(0, 240))
    ok('版本不符不会去拉项目数据（停在错误态）', reqOf(env, '/v2/projects').length === 0)
    env.rt.cleanupAll()
  } catch (e) { ok('用例 ⑨ 不抛错', false, e && e.stack) }

  /* ── ⑩ 纯函数单测：折算 / 导出 / ops 叠回 ─────────────────────── */
  section('⑩ 纯函数：page 折算、导出 HTML、409 后 ops 叠回')
  try {
    const env = makeEnv({})
    const api = env.load()
    if (api && api.ccvUi2FoldPage) {
      const f1 = api.ccvUi2FoldPage({ id: 'x', name: 'x', size: null, platform: null }, { size: [400, 900], platform: 'ios' })
      ok('size=null → 继承项目尺寸', JSON.stringify(f1.size) === '[400,900]')
      ok('platform=null → 继承项目平台', f1.platform === 'ios')
      const f2 = api.ccvUi2FoldPage({ id: 'y', name: 'y', size: [1200, 900], platform: 'web' }, { size: [400, 900], platform: 'ios' })
      ok('页面自己的 size/platform 覆盖项目', JSON.stringify(f2.size) === '[1200,900]' && f2.platform === 'web')
      const f3 = api.ccvUi2FoldPage({ id: 'z', name: 'z', paper: 'dark' }, { size: 'bad' })
      ok('坏的项目尺寸回落到 [400,900]', JSON.stringify(f3.size) === '[400,900]' && f3.paper === 'dark')
    } else ok('ccvUi2FoldPage 存在', false)

    if (api && api.ccvUi2ApplyOps) {
      const page = { id: 'p', root: { type: 'col', children: [{ type: 'text', text: '旧' }] } }
      const r = api.ccvUi2ApplyOps(page, [
        { path: 'root.children[0].text', value: '新' },
        { path: 'root.children[0].hidden', value: true },
      ])
      ok('ops 按路径写进页面副本', r.ok && r.spec.root.children[0].text === '新' && r.spec.root.children[0].hidden === true)
      ok('不改原对象（返回新副本）', page.root.children[0].text === '旧')
      const bad = api.ccvUi2ApplyOps(page, [{ path: 'root.children[9].text', value: 'x' }])
      ok('非法路径 → ok:false + 明确错误', !bad.ok && String(bad.error).indexOf('路径不存在') >= 0)
    } else ok('ccvUi2ApplyOps 存在', false)

    if (api && api.ccvUi2BuildExportHtml) {
      const fakeUi = { renderScreen: function (spec) { return { ok: true, html: '<div>' + spec.screen + '</div>' } } }
      const html = api.ccvUi2BuildExportHtml(fakeUi, { name: 'P', size: [400, 900] }, [
        { name: '一', spec: { name: '一', root: { type: 'col', children: [] } } },
        { name: '二', spec: { name: '二', root: { type: 'col', children: [] } } },
        { name: '三', spec: { name: '三', root: { type: 'col', children: [] } } },
      ])
      eq((html.match(/<section class="page"/g) || []).length, 3, '导出 HTML section 数 = 传入页数')
      ok('导出 HTML 文件名标题含项目名', html.indexOf('<title>P</title>') >= 0)
      ok('渲染失败的页也保留 section（页数不缩水）',
        (function () {
          const h2 = api.ccvUi2BuildExportHtml({ renderScreen: function () { return { ok: false, error: '炸了' } } },
            { name: 'P' }, [{ name: '一', spec: { name: '一', root: {} } }])
          return (h2.match(/<section class="page"/g) || []).length === 1 && h2.indexOf('这一页渲染失败') >= 0
        })())
    } else ok('ccvUi2BuildExportHtml 存在', false)
    env.rt.cleanupAll()
  } catch (e) { ok('用例 ⑩ 不抛错', false, e && e.stack) }

  /* ── ⑪ 项目 ⋯ 菜单：重命名 / 删除；菜单互斥；页面 ⧉ 复制 ─────────── */
  section('⑪ 项目 ⋯ 菜单（重命名/删除）+ 菜单互斥 + 页面复制 ⧉')
  try {
    // 重命名成功 → POST /v2/project/rename + 刷新列表 + 保持选中
    const env = await bootInner({})
    const menuBtn = env.elIn('[data-ccv-v2-project-menu]')
    ok('表头槽里有「⋯」按钮', !!menuBtn)
    if (menuBtn) menuBtn.fire('click')
    env.render()
    ok('点「⋯」出现菜单面板', !!env.elIn('[data-ccv-v2-project-menu-panel]'))
    ok('菜单里有「重命名项目…」和「删除项目…」',
      !!env.elIn('[data-ccv-v2-project-rename]') && !!env.elIn('[data-ccv-v2-project-delete]'))
    const renameItem = env.elIn('[data-ccv-v2-project-rename]')
    if (renameItem) renameItem.fire('click')
    env.render()
    const renameInput = env.elIn('[data-ccv-v2-project-rename-input]')
    ok('点「重命名项目…」出现输入框（初值 = 当前项目名）',
      !!renameInput && renameInput.value === 'pj-a', renameInput && renameInput.value)
    if (renameInput) { renameInput.value = 'pj-a2'; renameInput.fire('input', { target: renameInput }) }
    env.render()
    const renameOk = env.elIn('[data-ccv-v2-project-rename-ok]')
    if (renameOk) renameOk.fire('click')
    await settle(env, 24)
    eq(env.rec.projectRenames.length ? env.rec.projectRenames[0] : null, { project: 'pj-a', name: 'pj-a2' },
      'POST /v2/project/rename 体 = {project,name}')
    ok('重命名成功后重新拉项目列表', env.rec.projects.length >= 2, '实际 ' + env.rec.projects.length)
    const renamedSel = env.projSel()
    ok('重命名后仍选中改名后的项目', !!renamedSel && renamedSel.value === 'pj-a2', renamedSel && renamedSel.value)
    ok('重命名后页面清单也按新名重新拉取',
      !!env.rec.requests.find(function (r) { return r.url.indexOf('/v2/pages') >= 0 && r.body && r.body.project === 'pj-a2' }))
    // 菜单互斥 + 点别处/Esc 收起
    const live = env.liveMount()
    const closeCallsBefore = live.closeMenusCalls
    env.elIn('[data-ccv-v2-project-menu]').fire('click')
    env.render()
    ok('⋯ 菜单可以打开', !!env.elIn('[data-ccv-v2-project-menu-panel]'))
    eq(live.closeMenusCalls, closeCallsBefore + 1, '开项目 ⋯ 菜单 → 调视图 handle.closeMenus()（反向互斥）')
    live.opts.callbacks.onMenuOpen('export')
    env.render()
    ok('视图开菜单 → 客户端 ⋯ 菜单自动收起（互斥）', !env.elIn('[data-ccv-v2-project-menu-panel]'))
    env.elIn('[data-ccv-v2-project-menu]').fire('click')
    env.render()
    env.fireDoc('click')
    env.render()
    ok('点别处收起 ⋯ 菜单', !env.elIn('[data-ccv-v2-project-menu-panel]'))
    env.elIn('[data-ccv-v2-project-menu]').fire('click')
    env.render()
    env.fireDoc('keydown', { key: 'Escape' })
    env.render()
    ok('Esc 收起 ⋯ 菜单', !env.elIn('[data-ccv-v2-project-menu-panel]'))
    // 关掉面板后 document 监听要摘干净（visibilitychange 是自动刷新常驻的，不算）
    const transientDoc = env.document._listeners.filter(function (l) { return l.type !== 'visibilitychange' }).length
    ok('面板全收起后没留 document 监听', transientDoc === 0, '实际 ' + transientDoc)
    env.rt.cleanupAll()

    // 重命名失败（409 重名）→ 浮层里就地红字
    const bad = await bootInner({
      projectRenameResponse: function () {
        return { status: 409, json: { ok: false, code: 'conflict', error: '项目名称已存在' } }
      },
    })
    bad.elIn('[data-ccv-v2-project-menu]').fire('click')
    bad.render()
    bad.elIn('[data-ccv-v2-project-rename]').fire('click')
    bad.render()
    const badInput = bad.elIn('[data-ccv-v2-project-rename-input]')
    if (badInput) { badInput.value = 'pj-b'; badInput.fire('input', { target: badInput }) }
    bad.render()
    bad.elIn('[data-ccv-v2-project-rename-ok]').fire('click')
    await settle(bad, 20)
    const errNode = bad.elIn('[data-ccv-v2-project-err]')
    ok('rename 409 → 浮层里就地显示中文原因', !!errNode && /409|重复|已存在/.test(errNode.textContent),
      errNode && errNode.textContent)
    bad.rt.cleanupAll()

    // 删除项目：二次确认（提示回收站）→ 调 delete → 选中下一个项目
    const del = await bootInner({})
    del.elIn('[data-ccv-v2-project-menu]').fire('click')
    del.render()
    del.elIn('[data-ccv-v2-project-delete]').fire('click')
    del.render()
    const confirm = del.elIn('[data-ccv-v2-project-delete-confirm]')
    ok('删除前二次确认，写明「会移到回收站 .trash，可人工恢复」',
      !!confirm && /回收站/.test(confirm.textContent) && /\.trash/.test(confirm.textContent), confirm && confirm.textContent)
    del.elIn('[data-ccv-v2-project-delete-ok]').fire('click')
    await settle(del, 24)
    eq(del.rec.projectDeletes.length ? del.rec.projectDeletes[0] : null, { project: 'pj-a' },
      '确认删除 → POST /v2/project/delete {project}')
    const delSel = del.projSel()
    ok('删除成功后刷新列表并选中下一个项目（pj-b）', !!delSel && delSel.value === 'pj-b', delSel && delSel.value)
    del.rt.cleanupAll()

    // 页面复制 ⧉ → duplicate → 刷新 pages → 选中新页
    const dup = await bootInner({})
    const cb = dup.lastMount().opts.callbacks
    cb.onDuplicatePage('p-1')
    await settle(dup, 24)
    eq(dup.rec.pageDuplicates.length ? dup.rec.pageDuplicates[0] : null, { project: 'pj-a', id: 'p-1' },
      'POST /v2/page/duplicate 体 = {project,id}')
    ok('复制成功后重新拉页面清单', reqOf(dup, '/v2/pages').length >= 2)
    ok('复制成功后读取并选中新页（p-copy）',
      !!dup.rec.requests.find(function (r) { return r.url.indexOf('/v2/page/get') >= 0 && r.body && r.body.id === 'p-copy' }) &&
      dup.lastMount().opts.page.id === 'p-copy',
      dup.lastMount() && dup.lastMount().opts.page && dup.lastMount().opts.page.id)
    dup.rt.cleanupAll()
  } catch (e) { ok('用例 ⑪ 不抛错', false, e && e.stack) }

  /* ── ⑫ 保存圆点同步 + destroy/cleanup 摘监听 ───────────────────── */
  section('⑫ 保存圆点跟着保存状态走；cleanup 摘掉项目栏 document 监听')
  try {
    const env = await bootInner({})
    const live = env.liveMount()
    ok('挂载后立刻同步了一次保存状态（handle.setSaveState）', live.setSaveCalls.length >= 1,
      '实际 ' + live.setSaveCalls.length)
    ok('初始同步的是 saved', live.setSaveCalls[0] && live.setSaveCalls[0][0] === 'saved',
      JSON.stringify(live.setSaveCalls))
    const cb = live.opts.callbacks
    cb.onDirtyChange(true)
    await settle(env, 8)
    ok('有未保存改动 → setSaveState(dirty)', live.setSaveCalls.some(function (c) { return c[0] === 'dirty' }),
      JSON.stringify(live.setSaveCalls.slice(-3)))
    cb.onPatch([{ path: 'root.children[0].text', value: '圆点' }])
    env.render()
    ok('改动进写队列（dirty）→ 仍报 dirty', live.setSaveCalls.some(function (c) { return c[0] === 'dirty' }))
    await env.clock.tick(400)
    await tick(10)
    env.render()
    const lastSave = live.setSaveCalls[live.setSaveCalls.length - 1]
    ok('保存成功后 → setSaveState(saved)（圆点回到绿色）', !!lastSave && lastSave[0] === 'saved',
      JSON.stringify(live.setSaveCalls.slice(-3)))
    ok('圆点 title 带上保存时间（已保存 · hh:mm:ss）', !!lastSave && /已保存 · \d{2}:\d{2}:\d{2}/.test(lastSave[1]),
      lastSave && lastSave[1])
    // 打开 ⋯ 菜单（会挂 document 监听）后 cleanup，监听必须摘干净
    env.elIn('[data-ccv-v2-project-menu]').fire('click')
    env.render()
    ok('菜单打开时挂了 document 监听', env.docListenerCount() > 0, '实际 ' + env.docListenerCount())
    env.rt.cleanupAll()
    ok('cleanup 后项目栏 document 监听已摘掉', env.docListenerCount() === 0, '实际 ' + env.docListenerCount())
  } catch (e) { ok('用例 ⑫ 不抛错', false, e && e.stack) }

  /* ── ⑬ 交互面板数据源：mount 时并行拉全项目 spec 并传 pageSpecs ─── */
  section('⑬ 全项目整页 spec：mount 时并行请求所有页 + pageSpecs 传进视图（2 页都在）')
  try {
    const env = await bootInner({})
    const m = env.lastMount()
    ok('挂载了视图', !!m)
    ok('mount 参数里有 pageSpecs（整页 spec 表，不是 page 的别名）',
      !!(m && m.opts.pageSpecs && typeof m.opts.pageSpecs === 'object' && !Array.isArray(m.opts.pageSpecs)),
      m && Object.prototype.toString.call(m.opts.pageSpecs))
    eq(specsKeys(m), ['p-1', 'p-2'], 'pageSpecs 含当前项目两页（含当前挂载页 p-1）')
    const ps = (m && m.opts && m.opts.pageSpecs) || {}
    ok('pageSpecs[p-1] 是整页 spec（带 root + 名字）',
      !!(ps['p-1'] && ps['p-1'].root && ps['p-1'].name === '首页'),
      JSON.stringify(ps['p-1'] && { name: ps['p-1'].name, hasRoot: !!ps['p-1'].root }))
    ok('pageSpecs[p-2] 是**别的页**的整页 spec（带 root，来自 /page/get）',
      !!(ps['p-2'] && ps['p-2'].root))
    const gets = getReqs(env)
    eq(gets.map(function (r) { return r.body.id }).sort(), ['p-1', 'p-2'],
      '两页各拉 1 次 /v2/page/get（当前页不重复拉）')
    ok('整页 spec 请求都带当前项目 pj-a',
      gets.every(function (r) { return r.body.project === 'pj-a' }))
    // 已缓存的直接用：改名 p-2 → 切到 p-2 重挂，p-1 不该再拉一次
    m.opts.callbacks.onRenamePage('p-2', '设置改')
    await settle(env, 24)
    const m2 = env.lastMount()
    eq(specsKeys(m2), ['p-1', 'p-2'], '重挂后的 pageSpecs 仍是全项目两页')
    eq(getReqs(env).filter(function (r) { return r.body.id === 'p-1' }).length, 1,
      'p-1 只被拉过 1 次（第二次 mount 用的是缓存）')
    env.rt.cleanupAll()
  } catch (e) { ok('用例 ⑬ 不抛错', false, e && e.stack) }

  /* ── ⑭ 失败降级：1 页拉不到 → 仍 mount、少列 1 页、一条 warn ────── */
  section('⑭ 失败降级：3 页里 1 页 spec 拉不到 → 不阻塞、pageSpecs 2 页、console.warn 一条')
  try {
    const cap = captureWarn()
    let env = null
    try {
      env = await bootInner({
        pagesByProject: {
          'pj-a': [
            { id: 'p-1', name: '首页', size: null, platform: null, paper: 'light', rev: 'r1' },
            { id: 'p-2', name: '设置', size: null, platform: null, paper: 'light', rev: 'r2' },
            { id: 'p-3', name: '坏页', size: null, platform: null, paper: 'light', rev: 'r3' },
          ],
        },
        pagesData: {
          'p-1': pageOf('p-1', '首页', '一'),
          'p-2': pageOf('p-2', '设置', '二'),
          'p-3': pageOf('p-3', '坏页', '三'),
        },
        pageGetResponse: function (b) {
          if (b && b.id === 'p-3') return { status: 500, json: { ok: false, error: '宿主炸了' } }
          return null
        },
      })
    } finally { cap.restore() }
    const m = env.lastMount()
    ok('有页拉不到也照常挂载（不阻塞首屏）', !!m)
    eq(specsKeys(m), ['p-1', 'p-2'], 'pageSpecs 只有拉到的 2 页（不含拉不到的 p-3）')
    ok('界面没有弹红条（失败只降级，不当作操作错误）',
      !byAttr(env.tree, 'data-ccv-v2-error'), allText(env.tree).slice(0, 160))
    eq(cap.list.length, 1, '只记一条 console.warn（不刷屏）')
    ok('warn 里点名了拉不到的那页（p-3）', cap.list[0] && cap.list[0].indexOf('p-3') >= 0, cap.list[0])
    env.rt.cleanupAll()
  } catch (e) { ok('用例 ⑭ 不抛错', false, e && e.stack) }

  /* ── ⑮ patch 成功 → 缓存更新；下次 mount 的 pageSpecs 是新 spec ─── */
  section('⑮ patch 写盘成功 → 整页缓存更新（下次 mount 的 pageSpecs 带新内容，不重拉）')
  try {
    const env = await bootInner({})
    const cb = env.lastMount().opts.callbacks
    cb.onPatch([{ path: 'root.children[0].text', value: '缓存里的新值' }])
    await env.clock.tick(400)
    await tick(10)
    ok('patch 已写盘', env.rec.patches.length === 1, '实际 ' + env.rec.patches.length)
    // 改名 p-2 → 选中 p-2 → remount：p-1 不会再拉，pageSpecs 只能来自缓存
    cb.onRenamePage('p-2', '设置改')
    await settle(env, 24)
    const m2 = env.lastMount()
    eq(m2 && m2.opts.page.id, 'p-2', 'remount 后当前页是 p-2')
    ok('pageSpecs[p-1] 已是 patch 后的新内容（缓存被更新）',
      !!(m2 && m2.opts.pageSpecs && m2.opts.pageSpecs['p-1'] &&
        m2.opts.pageSpecs['p-1'].root.children[0].text === '缓存里的新值'),
      m2 && JSON.stringify(m2.opts.pageSpecs && m2.opts.pageSpecs['p-1'] && m2.opts.pageSpecs['p-1'].root))
    eq(getReqs(env).filter(function (r) { return r.body.id === 'p-1' }).length, 1,
      'p-1 没有被重新拉取（证明是内存缓存里的新值）')
    eq(specsKeys(m2), ['p-1', 'p-2'], 'pageSpecs 仍是全项目两页')
    env.rt.cleanupAll()
  } catch (e) { ok('用例 ⑮ 不抛错', false, e && e.stack) }

  /* ── ⑯ 切项目：只加载新项目的页；切回用缓存（不串项目）────────── */
  section('⑯ 切项目：只加载新项目的整页 spec（不串项目）；切回 pj-a 复用缓存')
  try {
    const env = await bootInner({})
    const mA = env.lastMount()
    eq(specsKeys(mA), ['p-1', 'p-2'], 'pj-a 的 pageSpecs = 两页')
    const sel = env.projSel().el
    const beforeSwitch = getReqs(env).length
    sel.value = 'pj-b'
    sel.fire('change', { target: sel })
    await settle(env, 24)
    const mB = env.lastMount()
    ok('切到 pj-b 后重新挂载', !!mB && mB.opts.project.name === 'pj-b', mB && mB.opts.project.name)
    eq(specsKeys(mB), ['p-3'], 'pj-b 的 pageSpecs 只有 p-3（没有 pj-a 的页）')
    const switched = getReqs(env).slice(beforeSwitch)
    eq(switched.map(function (r) { return r.body.id }), ['p-3'],
      '切项目后只为 pj-b 的页发 page/get（不拉 pj-a 的页）')
    ok('切项目后的整页请求都带 project=pj-b',
      switched.every(function (r) { return r.body.project === 'pj-b' }))
    const beforeBack = getReqs(env).length
    const selB = env.projSel().el
    selB.value = 'pj-a'
    selB.fire('change', { target: selB })
    await settle(env, 24)
    const mA2 = env.lastMount()
    eq(specsKeys(mA2), ['p-1', 'p-2'], '切回 pj-a 的 pageSpecs 两页齐全')
    eq(getReqs(env).slice(beforeBack).map(function (r) { return r.body.id }), ['p-1'],
      '切回 pj-a 只拉当前页 p-1（p-2 用缓存）')
    env.rt.cleanupAll()
  } catch (e) { ok('用例 ⑯ 不抛错', false, e && e.stack) }

  /* ── ⑰ 大项目 60 页：先 mount 不阻塞首屏；后台补齐 ─────────────── */
  section('⑰ 大项目 60 页：先 mount（不等 spec）；后台补齐后下一次 mount 带全 60 页')
  try {
    const metas = []
    const data = {}
    for (let i = 1; i <= 60; i++) {
      const id = 'big-' + i
      metas.push({ id: id, name: '页' + i, size: null, platform: null, paper: 'light', rev: 'r' + i })
      data[id] = pageOf(id, '页' + i, '内容' + i)
    }
    let release = null
    const gate = new Promise(function (r) { release = r })
    const env = await bootInner({
      projects: [{ id: 'pj-big', name: 'big', size: [400, 900], platform: 'web', pages: 60, updatedAt: 't' }],
      pagesByProject: { big: metas },
      pagesData: data,
      pageGetGate: function (b) { return (b && b.id === 'big-1') ? null : gate },
    })
    const m = env.lastMount()
    ok('60 页也先 mount 了（没等后台 spec 全回来）', !!m)
    eq(specsKeys(m), ['big-1'], 'mount 时 pageSpecs 只有已加载的当前页')
    const fired = getReqs(env)
    eq(fired.length, 60, '后台把 60 页的 /page/get 全发出去了（≤200 不分片）')
    ok('请求覆盖整个项目（首尾都有）',
      fired.some(function (r) { return r.body.id === 'big-1' }) &&
      fired.some(function (r) { return r.body.id === 'big-60' }))
    release()
    await settle(env, 40)
    ok('后台补齐后界面没报错', !byAttr(env.tree, 'data-ccv-v2-error'))
    env.lastMount().opts.callbacks.onRenamePage('big-1', '首页改')
    await settle(env, 40)
    const m2 = env.lastMount()
    eq(m2 && m2.opts.pageSpecs ? Object.keys(m2.opts.pageSpecs).length : null, 60,
      '后台补齐后下一次 mount 的 pageSpecs = 60 页')
    ok('补进来的页有完整 root',
      !!(m2 && m2.opts.pageSpecs && m2.opts.pageSpecs['big-60'] && m2.opts.pageSpecs['big-60'].root))
    env.rt.cleanupAll()
  } catch (e) { ok('用例 ⑰ 不抛错', false, e && e.stack) }

  /* ── ⑱ 自动刷新（任务书④~⑨）：watch 轮询 → 静默重拉；busy 不覆盖；隐藏/卸载停表 ── */
  section('⑱ 自动刷新 watch：1.5 秒轮询 → 三种指纹静默重拉；busy 不覆盖；隐藏/卸载停表')
  try {
    // ④ 挂载后 ≤1.5 秒发出第一次 watch（先打基线），之后每 1.5 秒一轮
    {
      const env = await bootInner({ watch: function () { return watchPayload() } })
      eq(env.rec.watch.length, 0, 'W0 定时器已排上但还没到点（settle 不推进假时钟）')
      await env.clock.tick(1500)
      await tick(8)
      ok('W1 挂载后 1.5 秒内发出了第一次 watch 请求', env.rec.watch.length >= 1)
      eq(env.rec.watch[0] && { project: env.rec.watch[0].project, page: env.rec.watch[0].page },
        { project: 'pj-a', page: 'p-1' }, 'W2 watch 带当前项目 + 当前页')
      const n1 = env.rec.watch.length
      await env.clock.tick(1500)
      await tick(8)
      ok('W3 之后每 1.5 秒继续轮询（不是只拉一次）', env.rec.watch.length > n1)
      env.rt.cleanupAll()
    }

    // ⑤ pageRev 变 → 只静默重拉当前页（view.refresh 保缩放/滚动），不重拉项目列表
    {
      let rev = 'pv1'
      const env = await bootInner({ watch: function () { return watchPayload({ pageRev: rev }) } })
      await env.clock.tick(0)
      await tick(6)   // 先建立基线
      const m = env.lastMount()
      const getsBefore = getReqs(env).length
      const projectsBefore = env.rec.projects.length
      const mountsBefore = env.rec.mounts.length
      rev = 'pv2'
      await env.clock.tick(1500)
      await tick(10)
      eq(getReqs(env).length, getsBefore + 1, 'W4 pageRev 变 → 重拉当前页（page/get +1）')
      eq(lastReq(env, '/v2/page/get').body, { project: 'pj-a', id: 'p-1' }, 'W5 重拉的就是当前页 p-1')
      eq(env.rec.projects.length, projectsBefore, 'W6 pageRev 变不重拉项目列表')
      eq(env.rec.mounts.length, mountsBefore, 'W7 走 view.refresh 不重建视图（mount 次数不变）')
      eq(m.refreshCalls.length, 1, 'W8 view.refresh 被调用（缩放/滚动由视图自己保住）')
      eq(env.rec.patches.length, 0, 'W9 自动刷新只读，绝不发写请求')
      env.rt.cleanupAll()
    }

    // ⑥ order / pagesRev 变 → 重拉页面列表；当前页被删 → 自动选第一页
    {
      let order = ['p-1', 'p-2']
      let ids = ['p-1', 'p-2']
      let pagesRev = 'ps1'
      const env = await bootInner({
        watch: function () { return watchPayload({ order: order, ids: ids, pagesRev: pagesRev }) },
      })
      await env.clock.tick(0)
      await tick(6)
      const pagesBefore = reqOf(env, '/v2/pages').length
      // 别处把两页顺序换了
      order = ['p-2', 'p-1']
      pagesRev = 'ps2'
      env.pagesByProject['pj-a'] = [env.pagesByProject['pj-a'][1], env.pagesByProject['pj-a'][0]]
      await env.clock.tick(1500)
      await tick(12)
      eq(reqOf(env, '/v2/pages').length, pagesBefore + 1, 'W10 order 变 → 重拉页面列表（/v2/pages +1）')
      eq(env.lastMount() && env.lastMount().opts.page.id, 'p-1', 'W11 当前页还在 → 仍是 p-1，不跳页')
      // 再模拟当前页被别处删掉 → 自动落到第一页
      env.pagesByProject['pj-a'] = [env.pagesByProject['pj-a'][0]]
      delete env.pagesData['p-1']
      order = ['p-2']
      ids = ['p-2']
      pagesRev = 'ps3'
      await env.clock.tick(1500)
      await tick(16)
      eq(env.lastMount() && env.lastMount().opts.page.id, 'p-2', 'W12 当前页被删 → 自动选第一页 p-2')
      env.rt.cleanupAll()
    }

    // ⑥b projectRev 变 → 刷新项目信息 + 页面列表（项目尺寸改了，当前页折算跟着变）
    {
      let projectRev = 'pr1'
      const env = await bootInner({ watch: function () { return watchPayload({ projectRev: projectRev }) } })
      await env.clock.tick(0)
      await tick(6)
      const projectsBefore = env.rec.projects.length
      const pagesBefore = reqOf(env, '/v2/pages').length
      projectRev = 'pr2'
      env.projectList[0].size = [420, 860]
      await env.clock.tick(1500)
      await tick(12)
      eq(env.rec.projects.length, projectsBefore + 1, 'W13b projectRev 变 → 重拉项目信息（/projects +1）')
      eq(reqOf(env, '/v2/pages').length, pagesBefore + 1, 'W14b projectRev 变 → 同时重拉页面列表')
      const m = env.lastMount()
      ok('W15b 项目新尺寸已折算进刷新的页面（当前页 size=null → [420,860]）',
        !!(m && m.refreshCalls.length && JSON.stringify(m.refreshCalls[m.refreshCalls.length - 1].size) === '[420,860]'),
        m && JSON.stringify(m.refreshCalls.length ? m.refreshCalls[m.refreshCalls.length - 1].size : null))
      env.rt.cleanupAll()
    }

    // ⑦ 有未保存队列时收到变化 → 不覆盖；队列清空后补一次 + toast
    {
      let pageRev = 'pv1'
      let patchStarted = false
      let releasePatch = null
      const gate = new Promise(function (r) { releasePatch = r })
      const env = await bootInner({
        watch: function () { return watchPayload({ pageRev: pageRev }) },
        patchResponse: function () {
          patchStarted = true
          return gate.then(function () { return { status: 200, json: { ok: true, rev: 'rev-w1' } } })
        },
      })
      await env.clock.tick(0)
      await tick(6)
      const cb = env.lastMount().opts.callbacks
      cb.onPatch([{ path: 'root.children[0].text', value: '用户正在改' }])
      await env.clock.tick(350)   // 写请求发出（被 gate 挂住 → 队列 busy、unsaved>0）
      await tick(6)
      ok('W13 用户改动已发出（在飞，队列 busy）', patchStarted)
      const getsBefore = getReqs(env).length
      pageRev = 'pv2'             // 此时别处也改了同一页
      await env.clock.tick(1500)
      await tick(10)
      eq(getReqs(env).length, getsBefore, 'W14 队列 busy 时收到变化 → 不立即覆盖（不拉页）')
      releasePatch()
      await tick(24)              // 写请求完成 → onState(saved) → 补一次刷新
      await env.clock.tick(0)
      await tick(16)
      eq(getReqs(env).length, getsBefore + 1, 'W15 队列清空后补一次当前页刷新（正好 +1）')
      env.render()
      ok('W16 刷新后显示轻量 toast「已同步 AI 的改动」', hasText(env.tree, '已同步 AI 的改动'))
      env.rt.cleanupAll()
    }

    // ⑦b 面板外的输入框（比如聊天框）聚焦不阻塞自动刷新
    {
      let rev = 'pv1'
      const env = await bootInner({ watch: function () { return watchPayload({ pageRev: rev }) } })
      await env.clock.tick(0)
      await tick(6)
      env.document.activeElement = { tagName: 'TEXTAREA', parentNode: null, isContentEditable: false }
      const getsBefore = getReqs(env).length
      rev = 'pv2'
      await env.clock.tick(1500)
      await tick(10)
      eq(getReqs(env).length, getsBefore + 1, 'W31 焦点在面板外（聊天框）→ 不阻塞自动刷新')
      env.document.activeElement = null
      env.rt.cleanupAll()
    }

    // ⑦c 面板内输入框聚焦 → 先不覆盖；失焦后下一轮补刷新
    {
      let rev = 'pv1'
      const env = await bootInner({ watch: function () { return watchPayload({ pageRev: rev }) } })
      await env.clock.tick(0)
      await tick(6)
      const input = env.document.createElement('input')
      env.hostEl.appendChild(input)
      env.document.activeElement = input
      const getsBefore = getReqs(env).length
      rev = 'pv2'
      await env.clock.tick(1500)
      await tick(10)
      eq(getReqs(env).length, getsBefore, 'W32 面板内输入框聚焦 → 变化先不覆盖（不拉页）')
      env.document.activeElement = null
      await env.clock.tick(1500)
      await tick(12)
      eq(getReqs(env).length, getsBefore + 1, 'W33 失焦后下一轮补刷新（正好 +1）')
      env.rt.cleanupAll()
    }

    // ⑧ visibilitychange：隐藏停轮询；恢复可见立即补一次并继续
    {
      const env = await bootInner({ watch: function () { return watchPayload() } })
      await env.clock.tick(0)
      await tick(6)
      const n1 = env.rec.watch.length
      env.document.visibilityState = 'hidden'
      env.fireDoc('visibilitychange')
      await env.clock.tick(6000)
      await tick(8)
      eq(env.rec.watch.length, n1, 'W17 标签页隐藏 → 轮询停掉（6 秒内没有新 watch）')
      env.document.visibilityState = 'visible'
      env.fireDoc('visibilitychange')
      await env.clock.tick(0)
      await tick(8)
      eq(env.rec.watch.length, n1 + 1, 'W18 恢复可见 → 立即补拉一次')
      await env.clock.tick(1500)
      await tick(8)
      ok('W19 恢复后继续每 1.5 秒轮询', env.rec.watch.length >= n1 + 2)
      env.rt.cleanupAll()
    }

    // ⑨ 卸载不泄漏定时器；切项目时旧定时器不再触发
    {
      const env = await bootInner({ watch: function () { return watchPayload() } })
      await env.clock.tick(0)
      await tick(6)
      const n1 = env.rec.watch.length
      env.rt.cleanupAll()
      await env.clock.tick(10000)
      await tick(8)
      eq(env.rec.watch.length, n1, 'W20 卸载后 10 秒内 watch 次数不再增长（定时器没泄漏）')
      eq(env.clock.pending(), 0, 'W21 卸载后假时钟里没有遗留定时器')
      eq(env.docListenerCount(), 0, 'W22 卸载后 visibilitychange 监听也摘干净')
    }
    {
      const env = await bootInner({ watch: function () { return watchPayload() } })
      await env.clock.tick(0)
      await tick(6)
      const sel = env.projSel().el
      sel.value = 'pj-b'
      sel.fire('change', { target: sel })
      await settle(env, 24)
      const oldBefore = env.rec.watch.filter(function (w) { return w.project === 'pj-a' }).length
      await env.clock.tick(4500)
      await tick(8)
      const oldAfter = env.rec.watch.filter(function (w) { return w.project === 'pj-a' }).length
      eq(oldAfter, oldBefore, 'W23 切项目后旧项目 pj-a 不再被轮询（旧定时器已清）')
      ok('W24 新项目 pj-b 开始轮询', env.rec.watch.some(function (w) { return w.project === 'pj-b' }))
      env.rt.cleanupAll()
    }
    {
      // 轮询失败：静默跳过；连续 3 次降级 5 秒；恢复成功后回到 1.5 秒
      let failWatch = true
      const env = await bootInner({
        watch: function () {
          return failWatch
            ? { status: 500, json: { ok: false, error: '宿主炸了' } }
            : watchPayload()
        },
      })
      await env.clock.tick(0)
      await tick(6)
      eq(env.rec.watch.length, 1, 'W25 第一轮失败也静默（没有红条，只发 1 次请求）')
      await env.clock.tick(1500)
      await tick(6)
      await env.clock.tick(1500)
      await tick(6)
      eq(env.rec.watch.length, 3, 'W26 连续失败 3 次（前两轮仍是 1.5 秒间隔）')
      await env.clock.tick(3000)
      await tick(6)
      eq(env.rec.watch.length, 3, 'W27 失败 3 次后降级：3 秒时还没到下一轮（要等 5 秒）')
      await env.clock.tick(2000)
      await tick(6)
      eq(env.rec.watch.length, 4, 'W28 降级后第 5 秒才再拉一次')
      failWatch = false
      await env.clock.tick(5000)
      await tick(6)
      eq(env.rec.watch.length, 5, 'W29 宿主恢复后成功拉一次')
      await env.clock.tick(1500)
      await tick(6)
      eq(env.rec.watch.length, 6, 'W30 成功后回到 1.5 秒一轮')
      env.rt.cleanupAll()
    }
  } catch (e) { ok('用例 ⑱ 不抛错', false, e && e.stack) }

/* ── ⑩ P0 数据丢失：/pages 先更新 rev 时，写盘 baseRev 仍用「视图内容版本」── */
section('⑩ P0：/pages 先更新 rev 时，写盘 baseRev 仍用「视图内容版本」')
try {
  let phase = 0
  let gateResolve = null
  let gateOn = false
  const env = await bootInner({
    watch: function () { return watchPayload(phase >= 1 ? { pagesRev: "ps-ext" } : {}) },
    pageGetGate: function (b) {
      if (!gateOn || !b || b.id !== "p-1") return null
      return new Promise(function (resolve) { gateResolve = function () { resolve(null) } })
    },
  })
  const cb = env.lastMount().opts.callbacks
  env.document.activeElement = null   // 面板里没有输入焦点（否则 watch 会等焦点离开）
  // 先建立 watch 基线（否则第一轮就把新指纹当基线，永远"无变化"）
  await env.clock.tick(0)
  await tick(6)
  const pagesCalls0 = env.rec.requests.filter(function (r) { return r.url.indexOf("/v2/page/get") >= 0 }).length
  // 模拟「AI 改了稿」：磁盘 rev 变、节点多一个；页面清单先返回新 rev，页面内容被 gate 挂住（还没进视图）
  gateOn = true
  phase = 1
  env.revs["p-1"] = "r-ext"
  env.pagesByProject["pj-a"][0].rev = "r-ext"
  env.pagesData["p-1"].root.children.push({ type: "text", id: "ai", text: "AI 加的节点" })
  await env.clock.tick(1600)
  await tick(10)
  const pagesCalls1 = env.rec.requests.filter(function (r) { return r.url.indexOf("/v2/page/get") >= 0 }).length
  ok("watch 发现 pagesRev 变化 → 先刷新页面清单（rev 已更新）再拉内容（被 gate 挂住）", pagesCalls1 > pagesCalls0, "watch=" + env.rec.watch.length + " get=" + pagesCalls0 + "→" + pagesCalls1)
  cb.onPatch([{ path: "root.children[0].text", value: "用户改的" }])
  await env.clock.tick(400)
  await tick(10)
  const writeInWindow = env.rec.patches[env.rec.patches.length - 1]
  ok("关键：清单已把 rev 变成 r-ext，但写盘 baseRev 仍是 r1（视图内容版本，不会被放行覆盖）",
    writeInWindow && writeInWindow.baseRev === "r1", writeInWindow && writeInWindow.baseRev)
  // 假宿主的 patch 回包会把 revs 改成 rev-1；这里恢复成"磁盘上 AI 改动后的 rev"
  env.revs["p-1"] = "r-ext"
  if (gateResolve) gateResolve()
  await tick(20)
  cb.onPatch([{ path: "root.children[0].text", value: "再改一次" }])
  await env.clock.tick(400)
  await tick(10)
  const writeAfter = env.rec.patches[env.rec.patches.length - 1]
  ok("刷新拿到最新内容后，baseRev 跟到 r-ext", writeAfter && writeAfter.baseRev === "r-ext", "实际=" + (writeAfter && writeAfter.baseRev) + " patches=" + env.rec.patches.length)
  env.rt.cleanupAll()
} catch (e) { ok("用例 ⑩ 不抛错", false, e && e.stack) }

  console.log('\n' + '─'.repeat(36))
  console.log('  UI 话布 v2 客户端：' + pass + ' 通过 / ' + fail + ' 失败')
  process.exit(fail ? 1 : 0)
}

main().catch(function (e) {

  console.log('\n✗ 测试自身崩了：' + (e && (e.stack || e.message)))
  process.exit(1)
})
