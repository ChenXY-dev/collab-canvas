#!/usr/bin/env node
// UI 话布 · 「项目」界面回归（2026-11-23 · 目录即项目）
//   node tools/test-ui-proj-ui.cjs
//
// 为什么要有这一份：
//   宿主侧的「项目」接口（tools/test-ui-projects.cjs）只证明**接口**对；
//   真正会让人丢数据的是**客户端接错**这一层，而且错得非常安静：
//     · 项目里的 概述.md 与根目录的 概述.md 同名 → 保存不带 project 就写进根目录，
//       界面照样显示"已保存 ✓"，刷新才发现文件写错了地方 ✗
//     · ui-view 只按**索引**记当前文档 → 列表新增/删除一篇，画面就悄悄换到另一篇 ✗
//     · 新建项目失败（重名/非法名）如果弹 alert 或直接切换 → 用户不知道发生了什么 ✗
//   → 这一份用**桩 fetch + 桩 DOM + 假 React** 把 src/client/features/ui-canvas.js 整份跑起来，
//     断言"保存 / 备份 / 外部探测 / 空态写入"都跟着**当前项目**走，不是"看起来对"。
//
// 覆盖（任务书 ①~⑥）：
//   ① 项目下拉渲染：全部项目 + 各项目（title + 篇数）+ ＋ 新建项目…
//   ② 选项目后 chips 只剩该项目文档；保存 / 备份 / 外部探测都带上 project
//   ③ 新建项目成功 → 自动切换 + 打开「概述」+ chips 更新
//   ④ 新建失败（409 重名 / 400 非法名）→ 就地红字、不切换
//   ⑤ 刷新列表：选中文档还在就留在原地；被删则回退第一篇
//   ⑥ 空态：文案点名项目；「插入示例屏」写进**当前项目**（根目录仍不带 project）
//
// 做法（与 tools/test-ui-save.cjs 同一套）：
//   · 客户端：整份源码塞进 new Function，注入 假React / h / window / fetch
//   · 假 ui-view：只有 refresh/destroy + 自己维护 chips（aria-selected）——
//     正好用来验"从 chips 读选中文档"这条真实链路
//   · 零依赖（只用 node 内置模块）；不动 lib/**、不碰宿主
//
// 环境变量 CCV_UI_SRC：指向另一份 ui-canvas.js（默认本仓库那份）。
//   用途：拿 HEAD 版源码跑同一份断言，证明这些断言对旧代码是真会红的（红→绿证据）。
'use strict'

const fs = require('fs')
const os = require('os')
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
  console.log('  ✗ ' + name + (extra != null ? ('\n      ' + String(extra).slice(0, 500)) : ''))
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
  ['projectOptions', 'ccvUiProjectOptions'],
  ['projectDocs', 'ccvUiProjectDocs'],
  ['projectParam', 'ccvUiProjectParam'],
  ['docPath', 'ccvUiDocPath'],
  ['splitDocPath', 'ccvUiSplitDocPath'],
  ['docFromHost', 'ccvUiDocFromHost'],
  ['planSelection', 'ccvUiPlanSelection'],
  ['pinSelected', 'ccvUiPinSelected'],
  ['selectedChipIndex', 'ccvUiSelectedChipIndex'],
  ['readSelectedPath', 'ccvUiReadSelectedPath'],
  ['emptySpec', 'ccvUiEmptySpec'],
  ['makeEmptyActions', 'ccvUiMakeEmptyActions'],
  ['makeProjectActions', 'ccvUiMakeProjectActions'],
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
  return fn({}, {}, {}, function (tag, props) {
    return { type: tag, props: props || {}, children: Array.prototype.slice.call(arguments, 2) }
  }, function () {}, function (def) { return def })
}
const A = loadApi(SRC)

/* ── 通用小工具 ─────────────────────────────────────────────────── */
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
// 归一化：优先用被测源码自己的 ccvUiDocFromHost；旧源码没有它时只补 path（红也能跑完）
function normDoc(project, name, opt) {
  const raw = docRaw(project, name, opt)
  if (A.docFromHost) return A.docFromHost(raw)
  return Object.assign({}, raw, { path: project ? (project + '/' + name) : name })
}
// 假时钟：只做"能推进"的定时器队列（保存队列的 300ms 防抖 / 8 秒探测都靠它）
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
// h() 树 → 节点数组（数组孩子会被 React 摊平，这里同样递归摊平）
function flat(node, out) {
  out = out || []
  if (node == null || node === false || node === true) return out
  if (Array.isArray(node)) {
    for (const n of node) flat(n, out)
    return out
  }
  if (typeof node !== 'object') return out
  out.push(node)
  const kids = node.children || []
  for (const c of kids) flat(c, out)
  return out
}
function textOf(node) {
  if (node == null || node === true || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node !== 'object') return ''
  return (node.children || []).map(textOf).join('')
}
function nodesOf(tree, pred) { return flat(tree).filter(pred) }
function byAttr(tree, attr) {
  return nodesOf(tree, function (n) { return n && n.props && n.props[attr] != null })[0] || null
}
function byText(tree, text) {
  return nodesOf(tree, function (n) {
    return n && n.type === 'button' && textOf(n) === text
  })[0] || null
}
function allText(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(allText).join(' | ')
  if (!node || typeof node !== 'object') return ''
  return (node.children || []).map(allText).join(' | ')
}
function projectOfUrl(u) {
  const m = /[?&]project=([^&]*)/.exec(String(u || ''))
  if (!m) return null
  try { return decodeURIComponent(m[1]) } catch (_) { return m[1] }
}

/* ══════════════════════════════════════════════════════════════════════
   假 React（只为这一个组件：1 个 useState + 1 个 useRef + 1 个 useEffect）
     · setState 会真的改单元格 → 再 render() 就能看到新界面
     · 不模拟调度：测试在 await 之后显式 render()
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
   boot：把组件跑起来（真 effect），拿到 ctl 句柄 + 每次 render 的树
   opt = { projects, docs, projectResponse, afterCreateProject, backups }
   ══════════════════════════════════════════════════════════════════════ */
async function boot(opt) {
  opt = opt || {}
  const clock = makeClock()
  const projectsFeed = (opt.projects || []).slice()
  const docsFeed = opt.docs || {}
  const rec = { docsUrls: [], saveBodies: [], projectBodies: [], backupUrls: [] }

  function docsOf(project) {
    try {
      const v = (typeof docsFeed === 'function') ? docsFeed(project) : docsFeed[project]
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
      rec.projectBodies.push(safeJson(o && o.body) || {})
      const r = (typeof opt.projectResponse === 'function')
        ? opt.projectResponse(rec.projectBodies.length - 1)
        : { status: 200, json: { ok: true, project: 'proj-new', doc: 'proj-new/概述.md' } }
      if (r && r.json && r.json.ok === true && r.json.project) {
        if (typeof opt.afterCreateProject === 'function') opt.afterCreateProject(r.json, projectsFeed)
      }
      return jsonRes((r && r.json) || {}, (r && r.status) || 200)
    }
    if (u.indexOf('/api/canvas/ui/docs') >= 0) {
      rec.docsUrls.push(u)
      return jsonRes({ ok: true, docs: docsOf(projectOfUrl(u) == null ? '' : projectOfUrl(u)) })
    }
    if (u.indexOf('/api/canvas/ui/save') >= 0) {
      rec.saveBodies.push(safeJson(o && o.body) || {})
      return jsonRes({ ok: true, rev: 'rev-saved-' + rec.saveBodies.length })
    }
    if (u.indexOf('/api/canvas/ui/backups') >= 0) {
      rec.backupUrls.push(u)
      const b = (typeof opt.backups === 'function') ? opt.backups() : (opt.backups || { dir: 'stub/.ui-save-backup', docs: [] })
      return jsonRes(Object.assign({ ok: true }, b))
    }
    // 两个视图模块的源码（本份不做真渲染 → 空注释足够）
    return Promise.resolve({
      ok: true, status: 200,
      text: function () { return Promise.resolve('/* stub */') },
      json: function () { return Promise.resolve({}) },
    })
  }

  const hostEl = {
    innerHTML: '',
    appendChild: function () {},
    querySelector: function () { return null },
    querySelectorAll: function () { return [] },
  }
  // 关键：h 必须把 ref 指到宿主节点（组件靠 box.current 找 ui-view 宿主）
  function h(tag, props) {
    const p = props || {}
    if (p.ref && typeof p.ref === 'object') p.ref.current = hostEl
    return { type: tag, props: p, children: Array.prototype.slice.call(arguments, 2) }
  }
  const viewLog = { mounts: [], refreshes: [], destroys: 0 }
  let lastView = null
  function paintChips(el, v) {
    const chips = (v.docs || []).map(function (d, i) {
      return {
        getAttribute: function (k) {
          if (k === 'aria-selected') return i === v.selected ? 'true' : 'false'
          if (k === 'class') return 'uiv-chip'
          return null
        },
        textContent: d.title || d.path,
        index: i,
      }
    })
    el.querySelectorAll = function (sel) { return sel === '.uiv-chip' ? chips : [] }
    v.chips = chips
  }
  const win = {
    addEventListener: function () {},
    removeEventListener: function () {},
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    confirm: function () { return true },
  }
  win.__ccvUiView = {
    VIEW_VERSION: 'v11-22-rewrite',
    mount: function (el, opts) {
      const v = {
        opts: opts || {},
        docs: ((opts && opts.docs) || []).slice(),
        selected: 0,
        refresh: function (list) {
          if (list) this.docs = list.slice()
          this.opts = Object.assign({}, this.opts, { docs: this.docs })
          viewLog.refreshes.push(this.docs.map(function (d) { return d.path }))
          paintChips(el, this)
        },
        destroy: function () { viewLog.destroys++ },
        select: function (i) { this.selected = i; paintChips(el, this) },
      }
      viewLog.mounts.push({ el: el, opts: opts || {}, docs: v.docs.map(function (d) { return d.path }) })
      paintChips(el, v)
      lastView = v
      return v
    },
  }

  const rt = makeReactRuntime()
  const comp = new Function(
    'window', 'document', 'React', 'h', 'ccvLog', 'ccvRegisterFeature', 'fetch',
    SRC + '\n; return CcvUiCanvasView'
  )(win, {}, rt.React, h, function () {}, function (def) { return def }, fakeFetch)

  const env = {
    clock: clock,
    rec: rec,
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
  env.render()
  if (rt.effects.length !== 1) throw new Error('CcvUiCanvasView 的 effect 数量 = ' + rt.effects.length)
  env.cleanup = rt.effects[0]()
  env.ctl = rt.refs[1] && rt.refs[1].current
  if (!env.ctl) throw new Error('拿不到组件句柄（useRef 顺序变了？）')
  await tick(16)
  env.render()
  return env
}
function selectProjectValue(env, value) {
  env.render()
  const sel = byAttr(env.tree, 'data-ccv-ui-project')
  if (!sel) throw new Error('界面里找不到项目下拉（data-ccv-ui-project）')
  sel.props.onChange({ target: { value: value } })
  return env.render()
}
function clickNewProject(env) {
  env.render()
  const b = byAttr(env.tree, 'data-ccv-ui-project-new')
  if (!b) throw new Error('找不到「＋ 新建项目…」按钮')
  b.props.onClick()
  return env.render()
}
function typeProjectName(env, value) {
  env.render()
  const i = byAttr(env.tree, 'data-ccv-ui-project-name')
  if (!i) throw new Error('找不到新建项目的输入框')
  i.props.onChange({ target: { value: value } })
  return env.render()
}
function clickCreateProject(env) {
  env.render()
  const b = byAttr(env.tree, 'data-ccv-ui-project-create')
  if (!b) throw new Error('找不到「创建」按钮')
  b.props.onClick()
  return true
}
function clickInsertSample(env) {
  env.render()
  const b = byText(env.tree, '插入示例屏')
  if (!b) throw new Error('空态卡片里找不到「插入示例屏」')
  b.props.onClick()
  return true
}
function switchProject(env, value) {
  selectProjectValue(env, value)
  return tick(18).then(function () { env.render() })
}

/* ══════════════════════════════════════════════════════════════════════
   真宿主 /save（端到端）：把客户端真实发出的 body 喂进去，看文件落哪个目录
     —— "项目内保存不会写错目录"最硬的证据：不再只信客户端的 JSON，落到磁盘上验
   载入办法与 tools/test-ui-projects.cjs 一致（00-bind + 10-save + 20-projects + 80-http）
   ══════════════════════════════════════════════════════════════════════ */
function loadHostRoutes(docsDir) {
  const HOST_DIR = path.join(ROOT, 'src/features/ui-canvas')
  const files = ['00-bind.js', '10-save.js', '20-projects.js', '80-http.js']
    .filter(function (f) { return fs.existsSync(path.join(HOST_DIR, f)) })
  const routes = {}
  const fakeWS = {
    register: function (def) { routes[def.path] = def.handler; return { dispose: function () {} } },
  }
  const ctx = {
    effect: function (cb) {
      const d = cb()
      return { dispose: function () { try { if (d && d.dispose) d.dispose() } catch (_) {} } }
    },
    get: function () { return null },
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
    paths: { docsDir: function () { return docsDir } },
    http: { httpJson: httpJson, httpError: httpError, httpReadJson: httpReadJson },
  }
  const src = files.map(function (f) {
    return fs.readFileSync(path.join(HOST_DIR, f), 'utf8')
  }).join('\n') + '\n; return { initUiHttp: (typeof initUiHttp === "function" ? initUiHttp : null) }'
  const safeSrc = src.replace(/import\.meta\.url/g, JSON.stringify('file:///stub/dist/host.js'))
  const api = new Function('ctx', 'k', 'nodefs', 'path', 'console', safeSrc)(ctx, k, fs, path, console)
  if (api && api.initUiHttp) api.initUiHttp(ctx, fakeWS)
  return routes
}
function invokeRoute(routes, routePath, url, method, body) {
  return new Promise(function (resolve) {
    const handler = routes[routePath]
    if (typeof handler !== 'function') { resolve({ status: 0, body: '', json: null, missing: true }); return }
    const res = {
      status: 0,
      body: '',
      writeHead: function (s) { this.status = s },
      end: function (b) {
        this.body = String(b == null ? '' : b)
        resolve({ status: this.status, body: this.body, json: safeJson(this.body) })
      },
    }
    let req
    if (body !== undefined) {
      req = require('stream').Readable.from([Buffer.from(JSON.stringify(body), 'utf8')])
      req.url = url
      req.method = method || 'POST'
    } else {
      req = { url: url, method: method || 'GET', on: function () {}, destroy: function () {} }
    }
    try {
      Promise.resolve(handler(req, res)).catch(function (e) {
        resolve({ status: 0, error: String(e && e.message), json: null })
      })
    } catch (e) {
      resolve({ status: 0, error: String(e && e.message), json: null })
    }
  })
}
// body 用**客户端真实记录的**那份；只去掉 baseRev（首次写盘，baseRev 只管冲突判定，与目录无关）
async function projectSaveRoundTrip(clientBody) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ccv-proj-ui-'))
  const docsDir = path.join(base, 'canvas-docs')
  fs.mkdirSync(path.join(docsDir, 'proj-a'), { recursive: true })
  const routes = loadHostRoutes(docsDir)
  const body = Object.assign({}, clientBody)
  delete body.baseRev
  const out = await invokeRoute(routes, '/api/canvas/ui/save', '/api/canvas/ui/save', 'POST', body)
  const projectFile = path.join(docsDir, 'proj-a', '概述.md')
  const rootFile = path.join(docsDir, '概述.md')
  const result = {
    status: out.status,
    json: out.json,
    projectFileText: fs.existsSync(projectFile) ? fs.readFileSync(projectFile, 'utf8') : null,
    rootFileExists: fs.existsSync(rootFile),
    docsDir: docsDir,
  }
  try { fs.rmSync(base, { recursive: true, force: true }) } catch (_) {}
  return result
}

const PROJECTS = [
  { name: '', title: '默认项目', count: 2, hasUi: true },
  { name: 'proj-a', title: 'proj-a', count: 2, hasUi: true },
  { name: 'proj-b', title: 'proj-b', count: 1, hasUi: false },
  { name: 'proj-c', title: 'proj-c', count: 0, hasUi: false },
]

/* ══════════════════════════════════════════════════════════════════════
   ① 项目下拉渲染
   ══════════════════════════════════════════════════════════════════════ */
async function group1() {
  section('① 项目下拉：全部项目 + 默认项目 + 三个项目（title+篇数）+ ＋新建项目…')
  ok('①项目下拉逻辑存在（ccvUiProjectOptions）', !!A.projectOptions, '函数没找到')
  if (!A.projectOptions) return

  const opts = A.projectOptions(PROJECTS, '')
  ok('①选项 = 全部 + 默认项目 + 3 个项目 + 新建 = 6 项',
    !!opts && opts.length === 6, '实际 ' + (opts && opts.length))
  if (!opts || opts.length !== 6) return
  ok('①第一项是「全部项目」且默认选中（currentProject === ""）',
    opts[0].value === '' && opts[0].label === '全部项目' && opts[0].selected === true)
  ok('①每个项目显示 title + 文档数',
    opts[1].label === '默认项目（2 篇）' && opts[2].label === 'proj-a（2 篇）' &&
    opts[3].label === 'proj-b（1 篇）' && opts[4].label === 'proj-c（0 篇）',
    JSON.stringify(opts.map(function (o) { return o.label })))
  ok('①最后一项是「＋ 新建项目…」',
    opts[5].value === ':new' && opts[5].label === '＋ 新建项目…', JSON.stringify(opts[5]))
  ok('①默认项目用内部值 :default（空串已经是“全部”，不能一值两用）',
    opts[1].value === ':default')
  const picked = A.projectOptions(PROJECTS, 'proj-a')
  ok('①选中某项目时该选项标记 selected', picked[2].selected === true && picked[0].selected === false)
  ok('①项目清单为空时也至少有「默认项目」（下拉不许是空盒子）',
    A.projectOptions([], '').length === 3,
    JSON.stringify(A.projectOptions([], '')))

  // 真渲染：组件首帧 + /projects 回来之后
  const env = await boot({
    projects: PROJECTS,
    docs: {
      '': [docRaw('', 'd1.md'), docRaw('', 'd2.md')],
      'proj-a': [docRaw('proj-a', '概述.md'), docRaw('proj-a', '需求.md')],
      'proj-b': [docRaw('proj-b', 'b1.md', { hasUi: false })],
      'proj-c': [],
    },
  })
  const sel = byAttr(env.tree, 'data-ccv-ui-project')
  ok('①界面里真的渲染出项目下拉', !!sel && sel.type === 'select', sel && sel.type)
  if (sel) {
    const optionNodes = nodesOf(sel, function (n) { return n && n.type === 'option' })
    ok('①下拉里有 6 个 option（含新建项）', optionNodes.length === 6, '实际 ' + optionNodes.length)
    ok('①首项「全部项目」、末项「＋ 新建项目…」',
      textOf(optionNodes[0]) === '全部项目' && textOf(optionNodes[5]) === '＋ 新建项目…',
      JSON.stringify(optionNodes.map(textOf)))
    ok('①初始选中「全部项目」（currentProject === ""）', sel.props.value === '')
  }
  const bar = byAttr(env.tree, 'data-ccv-ui-projbar')
  const hostNode = nodesOf(env.tree, function (n) {
    return n && n.props && n.props.ref && n.props.ref.current === env.hostEl
  })[0]
  const order = flat(env.tree)
  ok('①项目条与 ui-view 宿主同一棵树，且排在宿主之前（表头/chips 紧邻）',
    !!bar && !!hostNode && order.indexOf(bar) < order.indexOf(hostNode))
  ok('①新建项目是内联输入，源码里没有 window.prompt( 调用',
    SRC.indexOf('window.prompt(') < 0 && SRC.indexOf('data-ccv-ui-project-new') >= 0)
}

/* ══════════════════════════════════════════════════════════════════════
   ② chips 按项目过滤 + 保存/备份/探测带 project
   ══════════════════════════════════════════════════════════════════════ */
async function group2() {
  section('② 选项目后 chips 只剩该项目；保存 / 备份 / 外部探测都带上 project')
  if (!A.projectDocs) { ok('②chips 过滤逻辑存在（ccvUiProjectDocs）', false); return }
  const docs = {
    '': [docRaw('', 'd1.md', { rev: 'r1' })],
    'proj-a': [
      docRaw('proj-a', '概述.md', { rev: 'ra1' }),
      docRaw('proj-a', '需求.md', { rev: 'ra2' }),
    ],
    'proj-b': [docRaw('proj-b', 'b1.md', { rev: 'rb1' })],
  }
  // 单元：过滤 + 前缀
  const normalized = []
  for (const p of ['', 'proj-a', 'proj-b']) {
    for (const d of docs[p]) normalized.push(normDoc(p, d.name, { rev: d.rev }))
  }
  const allView = A.projectDocs(normalized, '', PROJECTS)
  ok('②「全部项目」时 chips 含所有项目的文档（4 篇）', allView.length === 4, '实际 ' + allView.length)
  // 2026-11-23 主人指出：每篇都顶默认项目前缀，看着像每篇各自是一个项目 → 只有真实项目才加前缀
  const titles = allView.map(function (d) { return String(d.title || '') })
  ok(titles.some(function (x) { return x.indexOf('proj-a · ') === 0 }), '真实项目（proj-a）的文档带项目前缀')
  ok(!titles.some(function (x) { return x.indexOf('未分组 · ') === 0 }), '未分组的文档不再加前缀（不会看着像每篇一个项目）')
  const onlyA = A.projectDocs(normalized, 'proj-a', PROJECTS)
  ok('②选中 proj-a 只留该项目 2 篇', onlyA.length === 2 &&
    onlyA[0].path === 'proj-a/概述.md' && onlyA[1].path === 'proj-a/需求.md',
    JSON.stringify(onlyA.map(function (d) { return d.path })))
  ok('②单项目模式标签不再加前缀', onlyA[0].title === '概述',
    JSON.stringify(onlyA.map(function (d) { return d.title })))

  const env = await boot({
    projects: PROJECTS,
    docs: docs,
    // 备份面板里放一份「概述.md」的备份：用来验"恢复写回备份所属的项目"
    backups: {
      dir: 'stub/proj-a/.ui-save-backup',
      docs: [{
        name: '概述.md',
        backups: [{ at: '2026-11-23 10:00:00.000', bytes: 42, rev: 'rbk', md: '# 备份版\n' }],
      }],
    },
  })
  ok('②首屏「全部项目」挂上 4 篇 chips',
    !!env.lastMount() && env.lastMount().docs.length === 4,
    JSON.stringify(env.lastMount() && env.lastMount().docs))

  await switchProject(env, 'proj-a')
  ok('②选项目后视图里只剩该项目文档（chips 只剩 2 篇）',
    !!env.lastMount() && env.lastMount().docs.length === 2 &&
    env.lastMount().docs[0] === 'proj-a/概述.md',
    JSON.stringify(env.lastMount() && env.lastMount().docs))

  // 项目内保存：ui-view 调 onSave(path) → 队列 → POST /save（必须带 project）
  const mountA = env.lastMount()
  const errs = []
  env.rec.saveBodies.length = 0
  mountA.opts.onSave('proj-a/概述.md', 'md-new', function (e) { if (e) errs.push(e) })
  await env.clock.tick(300)
  await tick(10)
  const body = env.rec.saveBodies[0]
  ok('②项目内保存：body.name 只有文件名（宿主要求纯 xxx.md）',
    !!body && body.name === '概述.md', JSON.stringify(body))
  ok('②项目内保存：body.project = proj-a（**不带就会写进根目录** ✗）',
    !!body && body.project === 'proj-a', JSON.stringify(body))
  ok('②项目内保存：baseRev 用列表里的 rev（同名文件不会互相覆盖）',
    !!body && body.baseRev === 'ra1', JSON.stringify(body && body.baseRev))
  ok('②项目内保存：落盘后 ui-view 的 done 收到成功', errs.length === 0)

  // 备份：必须按项目取（项目里的 .ui-save-backup 在项目目录下）
  env.rec.backupUrls.length = 0
  env.render()
  const verBtn = byText(env.tree, '版本')
  ok('②版本入口在界面上（查备份）', !!verBtn)
  if (verBtn) {
    verBtn.props.onClick()
    await tick(10)
    ok('②备份列表带上 ?project=proj-a',
      env.rec.backupUrls.length === 1 && env.rec.backupUrls[0].indexOf('project=proj-a') >= 0,
      JSON.stringify(env.rec.backupUrls))
  }

  // 外部探测：只盯当前项目
  env.rec.docsUrls.length = 0
  const iv = env.clock.intervals()[0]
  ok('②外部探测按 8000ms 起（既有能力不变）', !!iv && iv.ms === 8000, iv && iv.ms)
  if (iv) {
    iv.fn()
    await tick(12)
    const metaUrls = env.rec.docsUrls.filter(function (u) { return u.indexOf('meta=1') >= 0 })
    ok('②外部探测按当前项目拉（meta 请求带 project=proj-a）',
      metaUrls.length > 0 && metaUrls[metaUrls.length - 1].indexOf('project=proj-a') >= 0,
      JSON.stringify(metaUrls))
  }

  // 默认项目（根目录）：旧行为不变 —— 不带 project
  await switchProject(env, ':default')
  const rootMount = env.lastMount()
  ok('②切回「默认项目」后 chips 是根目录文档（1 篇）',
    !!rootMount && rootMount.docs.length === 1 && rootMount.docs[0] === 'd1.md',
    JSON.stringify(rootMount && rootMount.docs))

  // 恢复：备份属于 proj-a → 必须写回 proj-a，哪怕面板开着时切到了「默认项目」
  env.rec.saveBodies.length = 0
  env.render()
  const restoreBtn = byText(env.tree, '恢复')
  ok('②备份面板里每个版本有「恢复」按钮', !!restoreBtn)
  if (restoreBtn) {
    restoreBtn.props.onClick()
    await tick(12)
    const rb = env.rec.saveBodies[0]
    ok('②恢复写回备份所属的项目（proj-a），不是"当前选中的默认项目"',
      !!rb && rb.name === '概述.md' && rb.project === 'proj-a', JSON.stringify(rb))
    ok('②恢复的正文 = 备份正文', !!rb && String(rb.md).indexOf('# 备份版') === 0)
  }

  if (rootMount) {
    env.rec.saveBodies.length = 0
    rootMount.opts.onSave('d1.md', 'md-root', function () {})
    await env.clock.tick(300)
    await tick(10)
    const rootBody = env.rec.saveBodies[0]
    ok('②默认项目保存：body 里没有 project（与旧版请求一致，老宿主也能收）',
      !!rootBody && rootBody.name === 'd1.md' && !('project' in rootBody), JSON.stringify(rootBody))
  }

  // 路径工具（保存/备份能拆对目录的前提）
  if (A.docPath && A.splitDocPath) {
    ok('②文档 path 编码：项目内 = "项目/文件名"',
      A.docPath('proj-a', '概述.md') === 'proj-a/概述.md' && A.docPath('', 'd1.md') === 'd1.md')
    ok('②文档 path 解码：拆回 project + 纯文件名',
      JSON.stringify(A.splitDocPath('proj-a/概述.md')) === JSON.stringify({ project: 'proj-a', name: '概述.md' }))
    ok('②默认项目 path 解码：project 为空', A.splitDocPath('d1.md').project === '')
  }

  // ②端到端：客户端真实发出的 body → 真宿主 /save → 文件到底落在哪个目录
  //   这是"项目内保存不会写错目录"最硬的证据（只信客户端 JSON 不够：宿主也得认 project）
  try {
    const e2e = await projectSaveRoundTrip({ name: '概述.md', project: 'proj-a', md: '# 项目内正文\n' })
    ok('②端到端：真宿主收下客户端那份 body（HTTP 200 + ok）',
      e2e.status === 200 && !!e2e.json && e2e.json.ok === true,
      JSON.stringify({ status: e2e.status, json: e2e.json }))
    ok('②端到端：文件落进 canvas-docs/proj-a/概述.md',
      e2e.projectFileText === '# 项目内正文\n', String(e2e.projectFileText))
    ok('②端到端：根目录**没有**同名文件（写错目录的话这里会出现一份）',
      e2e.rootFileExists === false)
  } catch (e) {
    ok('②端到端：宿主 /save 往返（读不到宿主源码？）', false, e && (e.stack || e.message))
  }
}

/* ══════════════════════════════════════════════════════════════════════
   ③ 新建项目成功
   ══════════════════════════════════════════════════════════════════════ */
async function group3() {
  section('③ 新建项目成功 → 自动切到新项目 + 打开「概述」+ chips 更新')
  const env = await boot({
    projects: PROJECTS,
    docs: function (p) {
      if (p === 'proj-new') return [docRaw('proj-new', '需求.md'), docRaw('proj-new', '概述.md')]
      if (p === 'proj-a') return [docRaw('proj-a', 'a1.md')]
      return [docRaw('', 'd1.md')]
    },
    projectResponse: function () {
      return { status: 200, json: { ok: true, project: 'proj-new', doc: 'proj-new/概述.md' } }
    },
    afterCreateProject: function (json, feed) {
      feed.push({ name: json.project, title: json.project, count: 2, hasUi: true })
    },
  })
  ok('③首屏「＋ 新建项目…」按钮在界面上', !!byAttr(env.tree, 'data-ccv-ui-project-new'))
  clickNewProject(env)
  ok('③点开后**原地**出现输入框（内联；不用 window.prompt）',
    !!byAttr(env.tree, 'data-ccv-ui-project-name'))
  typeProjectName(env, 'proj-new')
  const createBtn = byAttr(env.tree, 'data-ccv-ui-project-create')
  ok('③输入框旁有「创建」按钮', !!createBtn && textOf(createBtn) === '创建')
  if (!createBtn) return
  createBtn.props.onClick()
  await tick(20)
  env.render()

  ok('③POST /api/canvas/ui/project { name:"proj-new" }',
    env.rec.projectBodies.length === 1 && env.rec.projectBodies[0].name === 'proj-new',
    JSON.stringify(env.rec.projectBodies))

  const sel = byAttr(env.tree, 'data-ccv-ui-project')
  ok('③成功后自动切到新项目（下拉值 = proj-new）',
    !!sel && sel.props.value === 'proj-new', sel && sel.props.value)
  const optTexts = sel ? nodesOf(sel, function (n) { return n && n.type === 'option' }).map(textOf) : []
  ok('③下拉里出现新项目且篇数已刷新（proj-new（2 篇））',
    optTexts.indexOf('proj-new（2 篇）') >= 0, JSON.stringify(optTexts))

  const last = env.lastMount()
  ok('③自动打开它的「概述」：重挂后第一篇 = proj-new/概述.md',
    !!last && last.docs[0] === 'proj-new/概述.md', JSON.stringify(last && last.docs))
  ok('③chips 更新成新项目的文档（2 篇）', !!last && last.docs.length === 2,
    JSON.stringify(last && last.docs))
  ok('③成功后输入框收起、错误清空',
    !byAttr(env.tree, 'data-ccv-ui-project-name') && !byAttr(env.tree, 'data-ccv-ui-project-err'))
  // 新项目里保存概述 → 也必须带 project（写进新项目目录，不是根目录）
  if (last) {
    env.rec.saveBodies.length = 0
    last.opts.onSave('proj-new/概述.md', 'md-overview', function () {})
    await env.clock.tick(300)
    await tick(10)
    ok('③新项目文档保存：body.project = proj-new',
      env.rec.saveBodies.length === 1 && env.rec.saveBodies[0].project === 'proj-new',
      JSON.stringify(env.rec.saveBodies))
  }
}

/* ══════════════════════════════════════════════════════════════════════
   ④ 新建项目失败
   ══════════════════════════════════════════════════════════════════════ */
async function group4() {
  section('④ 新建失败（409 重名 / 400 非法名）→ 就地红字、不切换')
  let resp = { status: 409, json: { ok: false, error: '项目已存在' } }
  const env = await boot({
    projects: PROJECTS,
    docs: {
      '': [docRaw('', 'd1.md')],
      'proj-a': [docRaw('proj-a', 'a1.md')],
    },
    projectResponse: function () { return resp },
  })
  await switchProject(env, 'proj-a')
  const mountsBefore = env.viewLog.mounts.length

  clickNewProject(env)
  typeProjectName(env, 'proj-a')
  clickCreateProject(env)
  await tick(20)
  env.render()

  ok('④409：没有切换项目（下拉仍是 proj-a）',
    byAttr(env.tree, 'data-ccv-ui-project').props.value === 'proj-a',
    byAttr(env.tree, 'data-ccv-ui-project').props.value)
  const err = byAttr(env.tree, 'data-ccv-ui-project-err')
  ok('④409：就地显示宿主原文「项目已存在」', !!err && textOf(err) === '项目已存在',
    err && textOf(err))
  ok('④409：红字（#b91c1c），不是 alert / 不弹窗',
    !!err && err.props.style && err.props.style.color === '#b91c1c')
  ok('④409：输入框还在（能改个名再点一次）', !!byAttr(env.tree, 'data-ccv-ui-project-name'))
  ok('④409：没有把视图换到新项目（还是 proj-a 那篇）',
    env.viewLog.mounts.length === mountsBefore &&
    env.lastMount().docs[0] === 'proj-a/a1.md',
    JSON.stringify(env.lastMount().docs))

  // 400 非法名
  resp = { status: 400, json: { ok: false, error: '项目名不能包含路径分隔符（/ 或 \\）' } }
  typeProjectName(env, 'a/b')
  clickCreateProject(env)
  await tick(20)
  env.render()
  const err2 = byAttr(env.tree, 'data-ccv-ui-project-err')
  ok('④400：就地显示宿主原文（路径分隔符）',
    !!err2 && textOf(err2).indexOf('路径分隔符') >= 0, err2 && textOf(err2))
  ok('④400：仍然没有切换项目',
    byAttr(env.tree, 'data-ccv-ui-project').props.value === 'proj-a')
  ok('④失败时不弹窗（源码里没有 window.prompt( / window.alert()',
    SRC.indexOf('window.prompt(') < 0 && SRC.indexOf('window.alert(') < 0)

  // 单元：错误映射（空名不发请求；409/400 保留中文原文；网络错走说人话）
  if (A.makeProjectActions) {
    const sent = []
    const acts = A.makeProjectActions({
      post: function (n) { sent.push(n); return Promise.resolve({ status: 409, json: { ok: false, error: '项目已存在' } }) },
    })
    const empty = await acts.create('   ')
    ok('④单元：空名字直接报错、不发请求',
      empty.ok === false && empty.error === '项目名不能为空' && sent.length === 0,
      JSON.stringify({ empty: empty, sent: sent }))
    const conflict = await acts.create('dup')
    ok('④单元：409 原样透出「项目已存在」',
      conflict.ok === false && conflict.error === '项目已存在', JSON.stringify(conflict))
    const netActs = A.makeProjectActions({ post: function () { return Promise.reject(new Error('Failed to fetch')) } })
    const net = await netActs.create('x')
    ok('④单元：断网时说人话（不把 Failed to fetch 直接贴给用户）',
      net.ok === false && net.error.indexOf('网络') >= 0, JSON.stringify(net))
  } else {
    ok('④新建项目动作工厂存在（ccvUiMakeProjectActions）', false)
  }
}

/* ══════════════════════════════════════════════════════════════════════
   ⑤ 列表刷新后的选中保持
   ══════════════════════════════════════════════════════════════════════ */
async function group5() {
  section('⑤ 刷新列表：选中文档还在就留在原地；被删则回退第一篇')
  if (!A.planSelection) { ok('⑤选中保持逻辑存在（ccvUiPlanSelection）', false); return }
  const d = function (n) { return normDoc('', n) }
  const three = [d('a.md'), d('b.md'), d('c.md')]
  const keep = A.planSelection(three, 'b.md', 1)
  ok('⑤选中文档还在 → refresh（不重挂，撤销栈/滚动都还在）',
    keep.mode === 'refresh' && keep.idx === 1, JSON.stringify(keep.mode + '/' + keep.idx))
  const four = [d('0-new.md')].concat(three)
  const pin = A.planSelection(four, 'b.md', 1)
  ok('⑤前面多了一篇 → 把选中的 b 放回索引 1（视图只按索引记当前文档）',
    pin.mode === 'refresh' && pin.docs[1].path === 'b.md',
    JSON.stringify(pin.docs.map(function (x) { return x.path })))
  const gone = A.planSelection([d('a.md'), d('c.md')], 'b.md', 1)
  ok('⑤选中的被删 → remount，落在第一篇',
    gone.mode === 'remount' && gone.idx === 0 && gone.docs[0].path === 'a.md',
    JSON.stringify(gone.mode))
  const oob = A.planSelection([d('a.md')], 'a.md', 3)
  ok('⑤索引越界（后面几篇被删）→ remount 第一篇', oob.mode === 'remount' && oob.idx === 0)
  ok('⑤读不到 chips 时退化成按索引 refresh（旧行为，不猜）',
    A.planSelection(three, '', -1).mode === 'refresh')
  if (A.selectedChipIndex && A.readSelectedPath) {
    const list = three
    const fakeHost = {
      querySelectorAll: function () {
        return [
          { getAttribute: function (k) { return k === 'aria-selected' ? 'false' : null } },
          { getAttribute: function (k) { return k === 'aria-selected' ? 'true' : null } },
          { getAttribute: function (k) { return k === 'aria-selected' ? 'false' : null } },
        ]
      },
    }
    ok('⑤能从 chips 的 aria-selected 读出当前索引', A.selectedChipIndex(fakeHost) === 1)
    ok('⑤能把它映射回文档 path（b.md）', A.readSelectedPath(fakeHost, list) === 'b.md',
      A.readSelectedPath(fakeHost, list))
  } else {
    ok('⑤从 chips 读选中状态的两个工具存在', false)
  }

  // 组件级：真 effect + 假 ui-view（chips 带 aria-selected）
  let feed = [docRaw('', 'a.md'), docRaw('', 'b.md'), docRaw('', 'c.md')]
  const env = await boot({ projects: [PROJECTS[0]], docs: function () { return feed } })
  ok('⑤首屏挂上 3 篇', !!env.lastMount() && env.lastMount().docs.length === 3,
    JSON.stringify(env.lastMount() && env.lastMount().docs))
  env.selectChip(1)                                  // 用户点了第 2 个 chip（b.md）
  const mountsBefore = env.viewLog.mounts.length
  const refreshesBefore = env.viewLog.refreshes.length
  feed = [docRaw('', '0-new.md')].concat(feed)       // 磁盘上前面多了一篇
  await env.ctl.reload()
  await tick(10)
  env.render()
  ok('⑤刷新走 refresh（不重挂，当前文档状态不丢）',
    env.viewLog.mounts.length === mountsBefore && env.viewLog.refreshes.length === refreshesBefore + 1,
    'mounts ' + mountsBefore + '→' + env.viewLog.mounts.length)
  const refreshed = env.viewLog.refreshes[env.viewLog.refreshes.length - 1] || []
  ok('⑤刷新后仍停在 b.md（被放回索引 1）', refreshed[1] === 'b.md', JSON.stringify(refreshed))

  feed = [docRaw('', '0-new.md'), docRaw('', 'a.md'), docRaw('', 'c.md')]  // 选中的 b.md 被删了
  await env.ctl.reload()
  await tick(10)
  env.render()
  ok('⑤选中的文档被删 → 重挂视图', env.viewLog.mounts.length > mountsBefore,
    'mounts ' + env.viewLog.mounts.length)
  ok('⑤回退第一篇（0-new.md）', env.lastMount().docs[0] === '0-new.md',
    JSON.stringify(env.lastMount().docs))
}

/* ══════════════════════════════════════════════════════════════════════
   ⑥ 空态：点名项目 + 插入示例屏写进当前项目
   ══════════════════════════════════════════════════════════════════════ */
async function group6() {
  section('⑥ 空态：文案点名项目，「插入示例屏」写进**当前项目**（根目录仍不带 project）')
  if (!A.emptySpec) { ok('⑥空态文案函数存在', false); return }
  const nodocs = A.emptySpec('no-docs', '', 'proj-a')
  ok('⑥空态文案点名项目（no-docs）', nodocs.desc.indexOf('proj-a') >= 0, nodocs.desc)
  const noblocks = A.emptySpec('no-blocks', 'x.md', 'proj-b')
  ok('⑥空态文案点名项目（no-blocks）',
    noblocks.desc.indexOf('proj-b') >= 0 && noblocks.desc.indexOf('x.md') >= 0, noblocks.desc)
  ok('⑥没有项目名时文案保持旧口径（canvas-docs/）',
    A.emptySpec('no-docs').desc.indexOf('canvas-docs/') >= 0)

  const env = await boot({
    projects: PROJECTS,
    docs: function (p) {
      if (p === 'proj-a') return []
      if (p === 'proj-b') return [docRaw('proj-b', 'x.md', { hasUi: false, md: '# 现有正文\n' })]
      return []
    },
  })
  // 项目 A：一篇文档都没有
  await switchProject(env, 'proj-a')
  const cardText = allText(env.tree)
  ok('⑥空态标题 = 「还没有任何文档」', cardText.indexOf('还没有任何文档') >= 0)
  ok('⑥空态文案点名当前项目「proj-a」', cardText.indexOf('proj-a') >= 0, cardText.slice(0, 300))
  clickInsertSample(env)
  await tick(12)
  env.render()
  const body = env.rec.saveBodies[0]
  ok('⑥项目为空时「插入示例屏」写进当前项目（body.project = proj-a）',
    !!body && body.project === 'proj-a', JSON.stringify(body))
  ok('⑥文件名不带路径（宿主 /save 要求纯 xxx.md）',
    !!body && body.name === '示例屏-初始.md', JSON.stringify(body && body.name))
  ok('⑥写入的正文是合法 ui 块（能渲染）',
    !!body && /```ui\r?\n\{/.test(String(body.md)))

  // 项目 B：有文档但都没有 ui 块 → 追加到这一篇，也带 project
  env.rec.saveBodies.length = 0
  await switchProject(env, 'proj-b')
  ok('⑥第二种空态（这篇没块）也点名「proj-b」', allText(env.tree).indexOf('proj-b') >= 0)
  clickInsertSample(env)
  await tick(12)
  env.render()
  const body2 = env.rec.saveBodies[0]
  ok('⑥这篇没块时写回这一篇（x.md）且带 project = proj-b',
    !!body2 && body2.name === 'x.md' && body2.project === 'proj-b', JSON.stringify(body2))
  ok('⑥追加而不是覆盖（原文还在）', !!body2 && String(body2.md).indexOf('# 现有正文') === 0)

  // 默认项目（根目录）：旧行为不变
  env.rec.saveBodies.length = 0
  await switchProject(env, ':default')
  clickInsertSample(env)
  await tick(12)
  env.render()
  const body3 = env.rec.saveBodies[0]
  ok('⑥默认项目空态：写入的是根目录（body 里没有 project，老宿主也收）',
    !!body3 && body3.name === '示例屏-初始.md' && !('project' in body3), JSON.stringify(body3))
}

/* ══════════════════════════════════════════════════════════════════════ */
;(async function () {
  console.log('\n══ UI 话布 · 「项目」界面回归（2026-11-23）══')
  console.log('  客户端源码：' + (process.env.CCV_UI_SRC ? SRC_FILE : CLIENT_REL)
    + '（' + SRC.split('\n').length + ' 行）')
  for (const [name, fn] of [
    ['①', group1], ['②', group2], ['③', group3],
    ['④', group4], ['⑤', group5], ['⑥', group6],
  ]) {
    try { await fn() } catch (e) {
      ok(name + '组异常', false, e && (e.stack || e.message))
    }
  }
  console.log('\n  ────────────────────────')
  console.log('  项目界面：' + pass + ' 通过 / ' + fail + ' 失败')
  process.exit(fail ? 1 : 0)
})()
