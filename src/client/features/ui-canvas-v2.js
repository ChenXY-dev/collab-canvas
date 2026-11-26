    // ══════════════════════════════════════════════════════════════════
    //  功能 · UI 话布 v2 客户端（src/client/features/ui-canvas-v2.js）
    //
    //  定位：v1（ui-canvas.js）**一行不动**，本文件并存并接管「UI 话布」标签页：
    //    · 标签页注册处按 GET /api/canvas/ui/v2/ping 选组件：
    //        ping 成功 → v2 组件（驱动 lib/ui/ui-view2.js + /api/canvas/ui/v2/*）
    //        ping 失败 → 原样渲染 v1 组件（老宿主没有 v2 数据层也照样能用）
    //    · 界面只有两层：项目 → 页面（没有「文档」这一层）
    //
    //  v2 视图契约见 lib/ui/ui-view2.js 顶部注释（必须照它调用，别自己发明）：
    //    window.__ccvUi2.mount(el, { project, pages, page, callbacks })
    //      → { refresh(page), destroy(), getPage(), setZoom(v) }
    //    视图只交回调、不发请求、不落盘；写盘与冲突处理全在这里。
    //    回调：onPatch / onReplace / onNavigate / onCreatePage / onRenamePage /
    //          onDeletePage / onReorderPages / onExport / onDirtyChange /
    //          onDuplicatePage（左栏页面行「⧉」→ POST /v2/page/duplicate）
    //
    //  项目级操作（项目行「⋯」菜单，2026-11-26 补）：
    //    rename → POST /v2/project/rename {project,name}（成功后刷新列表并保持选中）
    //    delete → POST /v2/project/delete {project}（二次确认；宿主移到 .trash，可人工恢复）
    //
    //  数据流（唯一写盘路径）：
    //    视图本地编辑态 ──onPatch(ops)/onReplace(spec)──▶ 写队列（300ms 防抖 + 单飞）
    //      ──POST /v2/page/patch|replace {project,id,ops|spec,baseRev}──▶ 宿主
    //    回包 rev → 下一笔 baseRev；409 → 拉最新页 + view.refresh + 顶部提示（改动留在
    //    「重试我的改动」里，不静默丢）；其它失败 → 常驻中文错误条 + 重试。
    //
    //  模块按需加载（沿用 v1 的 loadModule + 版本校验套路）：
    //    先 /api/canvas/ui/ui-canvas.js（渲染器，view2 依赖它）
    //    再 /api/canvas/ui/ui-view2.js（window.__ccvUi2.VIEW2_VERSION 必须 === EXPECT_VIEW2_VERSION）
    //
    //  铁律：
    //    · 不碰 v1 的状态、不读 md、不出现「文档」入口
    //    · 视图契约里的 page.size / page.platform 由这里**折成实际值**（null 继承项目）
    //    · 任何错误都要在界面上看得见（红条 + 重试），绝不只在 console 里咽掉
    // ══════════════════════════════════════════════════════════════════

    var EXPECT_VIEW2_VERSION = 'v2-2026-11-26'
    var UI2_API_BASE = '/api/canvas/ui/v2'
    var UI2_RENDERER_URL = '/api/canvas/ui/ui-canvas.js'
    var UI2_VIEW_URL = '/api/canvas/ui/ui-view2.js'
    var UI2_SAVE_DEBOUNCE_MS = 300
    var UI2_PLATFORMS = ['web', 'ios', 'android']
    var UI2_PLATFORM_LABEL = { web: 'web（网页）', ios: 'ios（iOS）', android: 'android（Android）' }
    var UI2_SIZE_PRESETS = [
      { key: 'phone', label: '手机 400×900', size: [400, 900] },
      { key: 'tablet', label: '平板 768×1024', size: [768, 1024] },
      { key: 'web', label: '网页 1200×900', size: [1200, 900] },
      { key: 'custom', label: '自定义…', size: null },
    ]

    function ccvUi2Log(msg) {
      try { ccvLog('[ui话布v2] ' + msg) } catch (_) {}
    }

    // ── 请求层：所有 /v2 请求都从这里走（错误对象带 status/data/conflict 三个字段）──
    function ccvUi2Fetch(url, opts) {
      var f = null
      try { f = (typeof fetch === 'function') ? fetch : (window && window.fetch) } catch (_) { f = null }
      if (typeof f !== 'function') return Promise.reject(new Error('当前环境没有 fetch'))
      try { return Promise.resolve(f(url, opts)) } catch (e) { return Promise.reject(e) }
    }

    function ccvUi2AssetUrl(url, ver) {
      var v = String(ver == null ? '' : ver)
      if (!v) return url
      return url + (url.indexOf('?') < 0 ? '?' : '&') + 'v=' + encodeURIComponent(v)
    }

    function ccvUi2ReadJson(r) {
      return Promise.resolve().then(function () { return r.text() }).then(function (text) {
        var data = null
        try { data = text ? JSON.parse(text) : null } catch (_) { data = null }
        if (r.ok && data && data.ok !== false) return data
        var err = new Error((data && data.error) || ('HTTP ' + r.status))
        err.status = Number(r.status) || 0
        err.data = data
        err.conflict = !!(err.status === 409 || (data && data.code === 'conflict'))
        throw err
      })
    }

    function ccvUi2GetJson(url) {
      return ccvUi2Fetch(url, { cache: 'no-store' }).then(ccvUi2ReadJson)
    }

    function ccvUi2PostJson(path, body) {
      return ccvUi2Fetch(UI2_API_BASE + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
        cache: 'no-store',
      }).then(ccvUi2ReadJson)
    }

    function ccvUi2Ping() {
      return ccvUi2Fetch(UI2_API_BASE + '/ping', { cache: 'no-store' }).then(function (r) {
        if (!r || !r.ok) return false
        return r.json().then(function (j) {
          return !!(j && j.ok === true && Number(j.version) === 2)
        }, function () { return false })
      }, function () { return false })
    }

    function ccvUi2FriendlyError(e) {
      if (!e) return '未知错误'
      if (e.friendly) return String(e.friendly)
      var status = Number(e.status || 0)
      var data = e.data || null
      if (data && data.error) return String(data.error)
      var msg = String(e.message || e || '')
      if (/Failed to fetch|NetworkError|Load failed|fetch failed|ERR_NETWORK/i.test(msg)) {
        return '网络断了，改动还没存到磁盘（恢复后点「重试」）'
      }
      if (status === 409) return '这一页已被别处改动（409 冲突）'
      if (status === 404) return '找不到目标（404，可能已被删除）'
      if (status === 400) return msg || '请求不合法（400）'
      if (status >= 500) return '宿主出错了（' + status + '）：' + msg
      return msg || '未知错误'
    }

    // 项目级操作的错误文案：409 重名 / 400 非法名 / 404 找不到 都要说人话
    function ccvUi2ProjectError(e, action) {
      var status = Number((e && e.status) || 0)
      var data = (e && e.data) || null
      var detail = data && data.error ? String(data.error) : ''
      var verb = action === 'delete' ? '删除' : (action === 'rename' ? '改名' : '操作')
      if (status === 409) return '项目名重复了（409），换一个名字再试' + (detail ? '：' + detail : '')
      if (status === 400) return '项目名不合法（400）' + (detail ? '：' + detail : '，换个名字试试')
      if (status === 404) return '要' + verb + '的项目找不到了（404），可能已被删除'
      return ccvUi2FriendlyError(e)
    }

    // ── 纯工具 ───────────────────────────────────────────────────────
    function ccvUi2Esc(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    }

    // 导出的 HTML 要脱离宿主也能看：把 var(--x,fallback) 换成字面色值
    function ccvUi2FlattenVars(html) {
      return String(html == null ? '' : html).replace(/var\(--[^,)]+,([^)]+)\)/g, function (m, fallback) {
        return String(fallback).trim()
      })
    }

    function ccvUi2Clone(v) {
      if (v === undefined) return undefined
      try { return JSON.parse(JSON.stringify(v)) } catch (_) { return v }
    }

    function ccvUi2IsInt(v) {
      var n = Number(v)
      return isFinite(n) && Math.floor(n) === n
    }

    function ccvUi2SizeOk(size) {
      return Array.isArray(size) && size.length === 2 &&
        ccvUi2IsInt(size[0]) && ccvUi2IsInt(size[1]) &&
        size[0] >= 8 && size[0] <= 4000 && size[1] >= 8 && size[1] <= 4000
    }

    function ccvUi2SizeOfPreset(key) {
      for (var i = 0; i < UI2_SIZE_PRESETS.length; i++) {
        if (UI2_SIZE_PRESETS[i].key === String(key)) {
          return UI2_SIZE_PRESETS[i].size ? UI2_SIZE_PRESETS[i].size.slice() : null
        }
      }
      return null
    }

    // ★ 关键：视图**不做折算** —— page.size / page.platform 为 null 时在这里继承项目
    function ccvUi2FoldPage(page, project) {
      page = page || {}
      project = project || {}
      var psize = ccvUi2SizeOk(project.size) ? [Number(project.size[0]), Number(project.size[1])] : [400, 900]
      var size = ccvUi2SizeOk(page.size) ? [Number(page.size[0]), Number(page.size[1])] : psize
      var platform = (UI2_PLATFORMS.indexOf(page.platform) >= 0) ? page.platform
        : (UI2_PLATFORMS.indexOf(project.platform) >= 0 ? project.platform : 'web')
      return {
        id: String(page.id || ''),
        name: String(page.name || '未命名页面'),
        size: size,
        platform: platform,
        paper: page.paper === 'dark' ? 'dark' : 'light',
        notes: Array.isArray(page.notes) ? page.notes.slice() : [],
        root: page.root || { type: 'col', id: 'root', children: [] },
      }
    }

    // 路径语法：root.children[2].text / root.children[0].children[1] / name
    function ccvUi2PathParts(path) {
      var parts = []
      String(path == null ? '' : path).replace(/([^.[\]]+)|\[(\d+)\]/g, function (m, name, idx) {
        parts.push(idx != null ? Number(idx) : name)
        return m
      })
      return parts
    }

    // 把 ops 应用到一个页面副本上（409 后「重试我的改动」用它把用户改动叠回最新页）
    function ccvUi2ApplyOps(target, ops) {
      var out = ccvUi2Clone(target)
      if (!out || typeof out !== 'object') return { ok: false, error: '页面不是对象', spec: out }
      var list = Array.isArray(ops) ? ops : []
      for (var i = 0; i < list.length; i++) {
        var op = list[i] || {}
        var parts = ccvUi2PathParts(op.path)
        if (!parts.length) return { ok: false, error: '空的改动路径', spec: out }
        var cur = out
        for (var j = 0; j < parts.length - 1; j++) {
          if (cur == null || typeof cur !== 'object') return { ok: false, error: '路径不存在：' + op.path, spec: out }
          cur = cur[parts[j]]
        }
        if (cur == null || typeof cur !== 'object') return { ok: false, error: '路径不存在：' + op.path, spec: out }
        var last = parts[parts.length - 1]
        if (op.value === null || op.value === undefined) {
          if (Array.isArray(cur) && typeof last === 'number') cur.splice(last, 1)
          else delete cur[last]
        } else {
          cur[last] = ccvUi2Clone(op.value)
        }
      }
      return { ok: true, spec: out }
    }

    // 导出 HTML：每页一个 section + 顶部页面切换（宿主 /export?format=html 只回 spec，
    //   渲染 DOM 是客户端的事 —— renderScreen 在窗口里，宿主 require 不到）
    function ccvUi2BuildExportHtml(ui, project, pages) {
      var list = Array.isArray(pages) ? pages : []
      var projectName = String((project && project.name) || '')
      var nav = []
      var sections = []
      for (var i = 0; i < list.length; i++) {
        var row = list[i] || {}
        var page = row.spec || row
        var name = String(page.name || row.name || ('页面 ' + (i + 1)))
        var size = ccvUi2SizeOk(page.size) ? page.size
          : (ccvUi2SizeOk(row.size) ? row.size
            : (ccvUi2SizeOk(project && project.size) ? project.size : [400, 900]))
        var spec = {
          screen: name,
          platform: (UI2_PLATFORMS.indexOf(page.platform) >= 0) ? page.platform
            : ((UI2_PLATFORMS.indexOf(project && project.platform) >= 0) ? project.platform : 'web'),
          size: [Number(size[0]), Number(size[1])],
          root: page.root || { type: 'col', id: 'root', children: [] },
          notes: page.notes || [],
        }
        var r = null
        try {
          r = (ui && typeof ui.renderScreen === 'function') ? ui.renderScreen(spec, { scale: 1 }) : null
        } catch (e) {
          r = { ok: false, error: (e && e.message) || String(e) }
        }
        var paper = ((page.paper || row.paper) === 'dark') ? 'dark' : 'light'
        nav.push('<button type="button" data-goto="page-' + i + '">' + ccvUi2Esc(name) + '</button>')
        sections.push(
          '<section class="page" id="page-' + i + '" data-page="' + ccvUi2Esc(name) + '" data-paper="' + paper + '">'
          + '<div class="cap">' + ccvUi2Esc(name) + '　' + spec.size[0] + '×' + spec.size[1] + '</div>'
          + (r && r.ok ? ccvUi2FlattenVars(r.html)
            : '<div class="err">这一页渲染失败：' + ccvUi2Esc((r && r.error) || '缺少渲染器') + '</div>')
          + '</section>')
      }
      var title = projectName || 'UI 话布'
      return [
        '<!doctype html>',
        '<html lang="zh-CN"><head><meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width,initial-scale=1">',
        '<title>' + ccvUi2Esc(title) + '</title>',
        '<style>',
        'body{margin:0;background:#eef1f5;font:13px/1.5 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}',
        'nav{position:sticky;top:0;display:flex;flex-wrap:wrap;gap:6px;padding:8px 12px;background:#fff;border-bottom:1px solid #e3e6ea;z-index:10}',
        'nav button{height:26px;padding:0 10px;border:1px solid #cfd5dd;border-radius:6px;background:#fff;cursor:pointer;font:12px/1 system-ui,sans-serif}',
        '.page{margin:18px auto;width:max-content;max-width:100%;background:#fff;border-radius:10px;overflow:hidden;box-shadow:0 8px 24px rgba(16,24,40,.10)}',
        '.page[data-paper="dark"]{background:#1c1f23}',
        '.page .cap{padding:6px 10px;background:#fafbfc;border-bottom:1px solid #eceef1;color:#8b9199;font-size:11px}',
        '.err{padding:14px;color:#b91c1c;font-size:12px}',
        '[data-ui-path]{position:relative}',
        '[data-go]{cursor:pointer}',
        '</style></head><body>',
        '<nav>' + nav.join('') + '</nav>',
        sections.join('\n'),
        '<script>',
        'document.addEventListener("click",function(e){',
        '  var t=e.target;',
        '  if(t&&t.getAttribute&&t.getAttribute("data-goto")){',
        '    var el=document.getElementById(t.getAttribute("data-goto"));',
        '    if(el&&el.scrollIntoView)el.scrollIntoView({behavior:"smooth",block:"start"});',
        '  }',
        '});',
        '</script></body></html>',
      ].join('\n')
    }

    // 下载：优先 Blob URL，取不到就退 data URI（测试桩里两条都能验）
    function ccvUi2Download(win, doc, filename, text, mime) {
      try {
        var d = doc || (typeof document !== 'undefined' ? document : null)
        if (!d || typeof d.createElement !== 'function') return false
        var a = d.createElement('a')
        var url = ''
        try {
          if (win && win.URL && typeof win.URL.createObjectURL === 'function' && typeof win.Blob === 'function') {
            url = win.URL.createObjectURL(new win.Blob([String(text)], { type: String(mime || 'application/octet-stream') + ';charset=utf-8' }))
            a.__ccvRevoke = url
          }
        } catch (_) { url = '' }
        if (!url) url = 'data:' + String(mime || 'application/octet-stream') + ';charset=utf-8,' + encodeURIComponent(String(text))
        try { a.href = url } catch (_) {}
        try { a.download = String(filename || 'download') } catch (_) {}
        if (typeof a.setAttribute === 'function') {
          a.setAttribute('href', url)
          a.setAttribute('download', String(filename || 'download'))
        }
        if (typeof a.click === 'function') a.click()
        else if (d.body && typeof d.body.appendChild === 'function') d.body.appendChild(a)
        if (a.__ccvRevoke) {
          var later = (win && win.setTimeout) || setTimeout
          try { later(function () { try { win.URL.revokeObjectURL(a.__ccvRevoke) } catch (_) {} }, 1000) } catch (_) {}
        }
        return true
      } catch (e) {
        ccvUi2Log('下载失败：' + (e && e.message))
        return false
      }
    }

    // ── 写队列：300ms 防抖 + 单飞 + 回包 rev 当下一次 baseRev ──────────
    //  · 同一时刻只有 1 个 in-flight；期间的新改动合并进待发条目（同一页按最新状态发）
    //  · 整页替换（onReplace）优先：spec 已经包含之前的改动 → 先发 replace，再发其后的 patch
    //  · 409 不自动重发（界面拉最新页 + 提示 + 「重试我的改动」由人决定）
    //  · 其它失败保留快照 → 「重试」用同一份内容再发一次
    function ccvUi2MakeWriteQueue(o) {
      o = o || {}
      var debounceMs = (o.debounceMs == null) ? UI2_SAVE_DEBOUNCE_MS : Number(o.debounceMs)
      var setT = o.setTimeout || function (fn, ms) { return setTimeout(fn, ms) }
      var clrT = o.clearTimeout || function (id) { try { clearTimeout(id) } catch (_) {} }
      var post = o.post || function () { return Promise.reject(new Error('没有 post 实现')) }
      var now = o.now || function () { return Date.now() }
      var entries = {}
      var order = []
      var inflight = null
      var timer = null
      var failed = null
      var lastSavedAt = null
      var lastError = ''
      var revs = {}
      var stats = { patches: 0, replaces: 0, conflicts: 0, failures: 0 }
      var dead = false

      function keyOf(project, id) {
        return String(project == null ? '' : project) + '\u0000' + String(id == null ? '' : id)
      }
      function revOf(key) { var v = revs[key]; return v == null ? '' : String(v) }
      function setRev(key, rev) { if (rev != null && rev !== '') revs[key] = String(rev) }
      function count() {
        var n = 0
        for (var k in entries) if (Object.prototype.hasOwnProperty.call(entries, k)) n += entries[k].changes
        if (inflight) n += inflight.changes
        return n
      }
      function state() {
        var status = 'saved'
        if (inflight) status = 'saving'
        else if (order.length) status = 'dirty'
        else if (failed) status = failed.conflict ? 'conflict' : 'error'
        return {
          status: status,
          unsaved: count(),
          error: lastError,
          savedAt: lastSavedAt,
          conflicts: stats.conflicts,
          failures: stats.failures,
          stats: { patches: stats.patches, replaces: stats.replaces, conflicts: stats.conflicts, failures: stats.failures },
        }
      }
      function emit() {
        if (dead) return
        try { if (o.onState) o.onState(state()) } catch (_) {}
      }
      function clearTimer() {
        if (timer != null) {
          try { clrT(timer) } catch (_) {}
          timer = null
        }
      }
      function schedule(ms) {
        clearTimer()
        if (dead || inflight || !order.length) return
        timer = setT(function () { timer = null; pump() }, Math.max(0, ms == null ? debounceMs : Number(ms)))
      }
      function entryFor(project, id) {
        var key = keyOf(project, id)
        if (!entries[key]) {
          entries[key] = { key: key, project: project, id: id, ops: [], spec: null, changes: 0 }
          order.push(key)
        }
        return entries[key]
      }
      function pushPatch(project, id, ops) {
        if (dead || !Array.isArray(ops) || !ops.length) return
        var e = entryFor(project, id)
        e.ops = e.ops.concat(ccvUi2Clone(ops))
        e.changes += ops.length
        if (!inflight) schedule()
        emit()
      }
      function pushReplace(project, id, spec) {
        if (dead || !spec || typeof spec !== 'object') return
        var e = entryFor(project, id)
        e.spec = ccvUi2Clone(spec)
        e.ops = []              // 整页 spec 已包含之前所有改动
        e.changes++
        if (!inflight) schedule()
        emit()
      }
      function dropEntry(key) {
        delete entries[key]
        var pos = order.indexOf(key)
        if (pos >= 0) order.splice(pos, 1)
      }
      function pump() {
        if (dead || inflight || !order.length) { emit(); return }
        clearTimer()
        var key = order[0]
        var e = entries[key]
        if (!e) { order.shift(); pump(); return }
        var kind = e.spec ? 'replace' : 'patch'
        var snapshot = {
          project: e.project,
          id: e.id,
          kind: kind,
          ops: ccvUi2Clone(e.ops),
          spec: kind === 'replace' ? ccvUi2Clone(e.spec) : null,
          changes: e.changes,
        }
        if (kind === 'replace') { e.spec = null; e.ops = [] } else { e.ops = [] }
        e.changes = 0
        var body = { project: snapshot.project, id: snapshot.id }
        if (kind === 'replace') body.spec = snapshot.spec
        else body.ops = snapshot.ops
        var baseRev = revOf(key)
        if (baseRev) body.baseRev = baseRev
        inflight = snapshot
        if (kind === 'replace') stats.replaces++
        else stats.patches++
        emit()
        Promise.resolve().then(function () { return post(body) }).then(function (res) {
          inflight = null
          if (res && res.rev != null) setRev(key, res.rev)
          lastSavedAt = now()
          lastError = ''
          if (failed && failed.key === key) failed = null
          if (!e.ops.length && !e.spec) dropEntry(key)
          emit()
          if (order.length) schedule(0)
        }, function (err) {
          inflight = null
          var msg = ccvUi2FriendlyError(err)
          failed = {
            key: key, project: snapshot.project, id: snapshot.id,
            kind: snapshot.kind, ops: snapshot.ops, spec: snapshot.spec,
            conflict: !!err.conflict, error: msg,
          }
          lastError = msg
          if (err.conflict) stats.conflicts++
          else stats.failures++
          if (err.conflict && err.data && err.data.current && err.data.current.rev != null) {
            setRev(key, err.data.current.rev)
          }
          dropEntry(key)
          emit()
          try { if (o.onError) o.onError(err) } catch (_) {}
          if (err.conflict) {
            try {
              if (o.onConflict) {
                o.onConflict({
                  project: snapshot.project, id: snapshot.id, kind: snapshot.kind,
                  ops: snapshot.ops, spec: snapshot.spec,
                  current: (err.data && err.data.current) || null,
                  error: msg,
                })
              }
            } catch (_) {}
          }
        })
      }
      function flush() {
        if (dead) return
        clearTimer()
        if (!inflight && order.length) pump()
        else emit()
      }
      function retry() {
        if (dead || inflight || !failed) return false
        var f = failed
        failed = null
        lastError = ''
        var e = entryFor(f.project, f.id)
        e.ops = e.ops.concat(f.ops || [])
        if (f.spec) e.spec = ccvUi2Clone(f.spec)
        e.changes = Math.max(1, e.ops.length + (e.spec ? 1 : 0))
        emit()
        schedule(0)
        return true
      }
      // 409 之后由界面显式重发（新 baseRev 已由 setRev 记下）
      function requeue(project, id, opts2) {
        if (dead) return false
        var e = entryFor(project, id)
        if (opts2 && opts2.spec) {
          e.spec = ccvUi2Clone(opts2.spec)
          e.ops = []
        } else if (opts2 && Array.isArray(opts2.ops) && opts2.ops.length) {
          e.ops = e.ops.concat(ccvUi2Clone(opts2.ops))
        }
        e.changes = Math.max(1, e.ops.length + (e.spec ? 1 : 0))
        emit()
        schedule(0)
        return true
      }
      function dispose() {
        dead = true
        clearTimer()
        inflight = null
        entries = {}
        order = []
      }
      return {
        keyOf: keyOf,
        revOf: revOf,
        setRev: setRev,
        pushPatch: pushPatch,
        pushReplace: pushReplace,
        flush: flush,
        retry: retry,
        requeue: requeue,
        state: state,
        dispose: dispose,
      }
    }

    // 有未落盘改动才挂 beforeunload（没有改动就绝不打扰）
    function ccvUi2MakeUnloadGuard(win, isDirty) {
      var installed = false
      function handler(e) {
        var msg = '还有改动没保存，确定离开吗？'
        try {
          if (e) { e.preventDefault(); e.returnValue = msg }
        } catch (_) {}
        return msg
      }
      function sync() {
        var want = false
        try { want = !!isDirty() } catch (_) {}
        if (want && !installed) {
          try { win.addEventListener('beforeunload', handler) } catch (_) {}
          installed = true
        } else if (!want && installed) {
          try { win.removeEventListener('beforeunload', handler) } catch (_) {}
          installed = false
        }
      }
      function off() {
        if (!installed) return
        try { win.removeEventListener('beforeunload', handler) } catch (_) {}
        installed = false
      }
      return { sync: sync, off: off, isOn: function () { return installed } }
    }

    // ── 界面样式（全部内联；不吃 ui-view2 的 class，避免互相影响）────────
    var UI2_STYLE = {
      root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, width: '100%' },
      status: {
        flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: '8px',
        padding: '6px 10px', borderBottom: '1px solid rgba(127,127,127,.18)',
        font: '12px/1.5 system-ui,sans-serif', opacity: '.92',
      },
      bar: {
        flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: '8px',
        padding: '6px 10px', flexWrap: 'wrap', borderBottom: '1px solid rgba(127,127,127,.12)',
      },
      field: {
        height: '26px', borderRadius: '6px', border: '1px solid rgba(127,127,127,.4)',
        background: 'transparent', color: 'inherit', font: '12px/1.4 system-ui,sans-serif',
        padding: '0 6px',
      },
      btn: {
        height: '26px', padding: '0 10px', borderRadius: '6px', cursor: 'pointer',
        border: '1px solid rgba(127,127,127,.4)', background: 'transparent',
        color: 'inherit', font: '12px/1 system-ui,sans-serif',
      },
      btnPrim: {
        height: '28px', padding: '0 14px', borderRadius: '6px', cursor: 'pointer',
        border: '1px solid rgba(59,130,246,.6)', background: 'rgba(59,130,246,.12)',
        color: 'inherit', font: '12px/1 system-ui,sans-serif', fontWeight: 600,
      },
      notice: {
        flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap',
        padding: '7px 10px', background: 'rgba(217,119,6,.10)',
        borderBottom: '2px solid #d97706', color: '#92400e', font: '12px/1.6 system-ui,sans-serif',
      },
      error: {
        flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap',
        padding: '7px 10px', background: 'rgba(220,38,38,.07)',
        borderBottom: '2px solid #dc2626', color: '#b91c1c', font: '12px/1.6 system-ui,sans-serif',
      },
      host: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', width: '100%' },
      card: {
        flex: '0 0 auto', margin: '14px', padding: '16px', borderRadius: '10px',
        border: '1px dashed rgba(127,127,127,.45)', display: 'flex', flexDirection: 'column',
        alignItems: 'flex-start', gap: '8px', font: '12px/1.6 system-ui,sans-serif',
      },
      form: {
        display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap',
        padding: '6px', borderRadius: '8px', background: 'rgba(127,127,127,.08)',
      },
      formErr: { color: '#b91c1c', fontSize: '12px' },
      menuWrap: { position: 'relative', display: 'inline-flex', alignItems: 'center' },
      menu: {
        position: 'absolute', top: '30px', left: '0', zIndex: 30, minWidth: '168px',
        display: 'flex', flexDirection: 'column', gap: '2px', padding: '4px',
        borderRadius: '8px', border: '1px solid rgba(127,127,127,.35)',
        background: 'var(--dsw-alias-bg-layer-0, #ffffff)', color: 'inherit',
        boxShadow: '0 10px 28px rgba(16,24,40,.18)',
      },
      menuItem: {
        display: 'flex', alignItems: 'center', gap: '6px', width: '100%', textAlign: 'left',
        padding: '6px 10px', border: '0', borderRadius: '6px', background: 'transparent',
        color: 'inherit', font: '12px/1.4 system-ui,sans-serif', cursor: 'pointer',
      },
      menuItemDanger: { color: '#dc2626' },
      inlineErr: { color: '#b91c1c', fontSize: '12px', maxWidth: '360px' },
      confirmRow: {
        display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap',
        padding: '6px 10px', borderRadius: '8px', background: 'rgba(220,38,38,.07)',
        border: '1px solid rgba(220,38,38,.35)', font: '12px/1.6 system-ui,sans-serif',
      },
      small: { fontSize: '11px', opacity: '.7' },
    }

    function ccvUi2InitialForm() {
      return { open: false, name: '', preset: 'phone', w: '400', h: '900', platform: 'web', err: '' }
    }

    function ccvUi2InitialState() {
      return {
        phase: 'load',               // load | ready | empty | noProject | error
        msg: '',
        projects: [],
        project: '',
        projectInfo: { name: '', size: [400, 900], platform: 'web' },
        pages: [],
        pageId: '',
        rev: '',
        save: { status: 'saved', unsaved: 0, error: '', savedAt: null },
        viewDirty: false,
        error: '',                   // 常驻错误条（操作/保存失败）
        notice: '',                  // 顶部提示（409）
        conflict: null,
        form: ccvUi2InitialForm(),
        projUI: { menu: false, rename: false, del: false, name: '', err: '' },
        busy: false,
      }
    }

    function ccvUi2MakeCtl() {
      return {
        dead: false,
        project: '',
        projectInfo: { name: '', size: [400, 900], platform: 'web' },
        projects: [],
        pages: [],
        page: null,
        pageFolded: null,
        pageId: '',
        handle: null,
        ui: null,
        ui2: null,
        queue: null,
        guard: null,
        viewDirty: false,
        lastPage: {},
        conflict: null,
      }
    }

    function CcvUiCanvasV2View() {
      var st = React.useState(ccvUi2InitialState)
      var state = st[0]
      var setSt = st[1]
      var box = React.useRef(null)
      var ctlRef = React.useRef(null)
      if (!ctlRef.current) ctlRef.current = ccvUi2MakeCtl()
      var C = ctlRef.current

      function upd(patch) {
        if (C.dead) return
        setSt(function (prev) { return Object.assign({}, prev, patch) })
      }
      function fail(msg) {
        var text = String(msg || '未知错误')
        ccvUi2Log('载入失败：' + text)
        upd({ phase: 'error', msg: text, error: text })
      }
      function destroyView() {
        if (C.handle && typeof C.handle.destroy === 'function') {
          try { C.handle.destroy() } catch (_) {}
        }
        C.handle = null
      }
      function saveLabel(s) {
        var q = s.save || {}
        if (q.status === 'saving') return '保存中…'
        if (q.unsaved > 0 || s.viewDirty) return '未保存' + (q.unsaved > 0 ? '（' + q.unsaved + ' 处）' : '')
        if (q.status === 'conflict') return '有冲突（见上方提示）'
        if (q.status === 'error') return '保存失败'
        if (q.savedAt) {
          var d = new Date(q.savedAt)
          var hh = ('0' + d.getHours()).slice(-2)
          var mm = ('0' + d.getMinutes()).slice(-2)
          var ss = ('0' + d.getSeconds()).slice(-2)
          return '已保存 · ' + hh + ':' + mm + ':' + ss
        }
        return '已保存'
      }

      // ── 模块加载（先渲染器、后 v2 视图；版本不符给可读错误）──
      function loadModule(url, ver) {
        return ccvUi2Fetch(ccvUi2AssetUrl(url, ver), { cache: 'no-store' }).then(function (r) {
          if (!r || !r.ok) throw new Error(url + ' → HTTP ' + (r && r.status))
          return r.text()
        })
      }
      function execModule(src, label) {
        try { (0, eval)(String(src)) } catch (e) {
          throw new Error(label + '执行失败：' + ((e && e.message) || e))
        }
      }
      function loadStack() {
        return Promise.all([
          loadModule(UI2_RENDERER_URL, ''),
          loadModule(UI2_VIEW_URL, EXPECT_VIEW2_VERSION),
        ]).then(function (arr) {
          execModule(arr[0], '渲染器 ui-canvas.js ')
          execModule(arr[1], 'v2 视图 ui-view2.js ')
          var ui = (typeof window !== 'undefined') ? window.__ccvUi : null
          if (!ui || typeof ui.renderScreen !== 'function') {
            throw new Error('渲染器没挂到 window.__ccvUi（ui-canvas.js 加载失败？）')
          }
          var v2 = (typeof window !== 'undefined') ? window.__ccvUi2 : null
          if (!v2 || typeof v2.mount !== 'function') {
            throw new Error('v2 视图没挂到 window.__ccvUi2（ui-view2.js 加载失败？）')
          }
          if (v2.VIEW2_VERSION !== EXPECT_VIEW2_VERSION) {
            throw new Error('v2 视图版本不符：期望 ' + EXPECT_VIEW2_VERSION + '，实际 ' + v2.VIEW2_VERSION
              + '。请 Ctrl+Shift+R 强制刷新')
          }
          return { ui: ui, ui2: v2 }
        })
      }

      function postWrite(body) {
        var path = (body && body.spec) ? '/page/replace' : '/page/patch'
        return ccvUi2PostJson(path, body)
      }

      // ── 项目 / 页面读取 ──
      function loadProjects(opts) {
        opts = opts || {}
        return ccvUi2GetJson(UI2_API_BASE + '/projects').then(function (res) {
          if (C.dead) return null
          var list = (res && res.projects) || []
          C.projects = list
          upd({ projects: list })
          var pick = ''
          if (opts.selectIndex != null && list.length) {
            // 删除项目后：按原位置选「下一个」，删的是最后一个就退回上一个
            var at = Math.floor(Number(opts.selectIndex))
            if (!isFinite(at) || at < 0) at = 0
            if (at > list.length - 1) at = list.length - 1
            pick = list[at] && list[at].name ? list[at].name : ''
          } else {
            var want = C.project
            for (var i = 0; i < list.length; i++) {
              if (list[i] && list[i].name === want) { pick = want; break }
            }
            if (!pick && list.length) pick = list[0].name
          }
          if (!pick) {
            C.project = ''
            C.pages = []
            C.page = null
            C.pageFolded = null
            C.pageId = ''
            destroyView()
            upd({ phase: 'noProject', project: '', pages: [], pageId: '', projects: list })
            return null
          }
          if (opts.autoSelect === false) return null
          return selectProject(pick)
        })
      }

      function selectProject(name) {
        name = String(name || '')
        if (!name) return Promise.resolve()
        if (C.project && C.project !== name && C.queue) {
          try { C.queue.flush() } catch (_) {}
        }
        var info = { name: name, size: [400, 900], platform: 'web' }
        var list = C.projects || []
        for (var i = 0; i < list.length; i++) {
          var p = list[i]
          if (p && p.name === name) {
            info.size = ccvUi2SizeOk(p.size) ? [Number(p.size[0]), Number(p.size[1])] : info.size
            info.platform = (UI2_PLATFORMS.indexOf(p.platform) >= 0) ? p.platform : info.platform
            break
          }
        }
        C.project = name
        C.projectInfo = info
        C.pages = []
        C.page = null
        C.pageFolded = null
        C.pageId = ''
        destroyView()
        upd({
          phase: 'load', project: name, projectInfo: info, pages: [], pageId: '',
          error: '', notice: '', conflict: null, form: ccvUi2InitialForm(),
          projUI: { menu: false, rename: false, del: false, name: '', err: '' },
        })
        return loadPages({ select: C.lastPage[name] || '' })
      }

      function loadPages(opts) {
        opts = opts || {}
        var project = C.project
        if (!project) return Promise.resolve()
        return ccvUi2PostJson('/pages', { project: project }).then(function (res) {
          if (C.dead || C.project !== project) return null
          var pages = (res && res.pages) || []
          C.pages = pages
          if (C.queue) {
            for (var i = 0; i < pages.length; i++) {
              if (pages[i] && pages[i].id && pages[i].rev != null) {
                C.queue.setRev(C.queue.keyOf(project, pages[i].id), pages[i].rev)
              }
            }
          }
          upd({ pages: pages })
          if (!pages.length) {
            destroyView()
            upd({ phase: 'empty', pages: [], pageId: '', rev: '' })
            return null
          }
          var want = String(opts.select || C.lastPage[project] || '')
          var found = ''
          for (var j = 0; j < pages.length; j++) {
            if (pages[j] && pages[j].id === want) { found = want; break }
          }
          if (!found) found = (pages[0] && pages[0].id) || ''
          if (!found) {
            upd({ phase: 'empty', pages: pages })
            return null
          }
          return loadPage(found)
        })
      }

      // opts.refresh=true：切页时走 view.refresh(page)（视图自己维护页面列表）
      // 缺省：重新 mount（页面增删改排后 pages 列表变了，必须重建）
      function loadPage(id, opts) {
        opts = opts || {}
        var project = C.project
        id = String(id || '')
        if (!project || !id) return Promise.resolve()
        return ccvUi2PostJson('/page/get', { project: project, id: id }).then(function (res) {
          if (C.dead || C.project !== project) return null
          var page = (res && res.page) || null
          if (!page) throw new Error('宿主没有返回页面数据')
          C.page = page
          C.pageId = page.id
          C.lastPage[project] = page.id
          C.conflict = null
          if (C.queue && res.rev != null) C.queue.setRev(C.queue.keyOf(project, page.id), res.rev)
          upd({
            phase: 'ready', pageId: page.id,
            rev: res.rev == null ? '' : String(res.rev),
            error: '', notice: '', conflict: null,
          })
          var folded = ccvUi2FoldPage(page, C.projectInfo)
          C.pageFolded = folded
          if (opts.refresh === true && C.handle) {
            try { C.handle.refresh(folded) } catch (e) {
              ccvUi2Log('视图 refresh 失败，改为重挂：' + (e && e.message))
              mountView(folded)
            }
          } else {
            mountView(folded)
          }
          return page
        })
      }

      function mountView(folded) {
        var host = box.current
        if (!host) {
          fail('视图宿主没挂到页面上（组件已卸载？）')
          return
        }
        destroyView()
        var info = C.projectInfo || { name: C.project, size: [400, 900], platform: 'web' }
        var pages = (C.pages || []).map(function (m) {
          return {
            id: m.id, name: m.name,
            size: m.size == null ? null : m.size,
            platform: m.platform == null ? null : m.platform,
            paper: m.paper,
          }
        })
        try {
          C.handle = C.ui2.mount(host, {
            project: { name: info.name, size: info.size.slice(), platform: info.platform },
            pages: pages,
            page: folded,
            callbacks: makeCallbacks(),
          }) || null
        } catch (e) {
          C.handle = null
          fail('挂载 v2 视图失败：' + ((e && e.message) || e))
        }
      }

      function makeCallbacks() {
        return {
          onPatch: function (ops) {
            if (!C.project || !C.pageId || !C.queue) return
            C.queue.pushPatch(C.project, C.pageId, ops)
          },
          onReplace: function (spec) {
            if (!C.project || !C.pageId || !C.queue || !spec) return
            // 只允许替换**当前页**：视图给错 id 时宁可不写，也绝不把 A 页内容写进 B 页
            if (spec.id && String(spec.id) !== String(C.pageId)) {
              ccvUi2Log('忽略整页替换：spec.id=' + spec.id + ' ≠ 当前页 ' + C.pageId)
              return
            }
            C.queue.pushReplace(C.project, C.pageId, spec)
          },
          onNavigate: function (id) {
            id = String(id || '')
            if (!id || id === C.pageId) return
            if (C.queue) {
              try { C.queue.flush() } catch (_) {}
            }
            loadPage(id, { refresh: true }).catch(function (e) {
              upd({ error: ccvUi2FriendlyError(e) })
            })
          },
          onCreatePage: function () { createPage() },
          onRenamePage: function (id, name) { renamePage(id, name) },
          onDeletePage: function (id) { deletePage(id) },
          onReorderPages: function (ids) { reorderPages(ids) },
          onExport: function (format) { exportProject(format) },
          onDuplicatePage: function (id) { duplicatePage(id) },
          onDirtyChange: function (dirty) {
            C.viewDirty = !!dirty
            upd({ viewDirty: !!dirty })
            if (C.guard) {
              try { C.guard.sync() } catch (_) {}
            }
          },
        }
      }

      // ── 页面操作：成功后重新拉列表 + 重建视图 ──
      function createPage() {
        var project = C.project
        if (!project) return Promise.resolve()
        if (C.queue) { try { C.queue.flush() } catch (_) {} }
        upd({ busy: true, error: '' })
        return ccvUi2PostJson('/page/create', { project: project }).then(function (res) {
          if (C.dead) return null
          var id = res && res.page && res.page.id
          if (id) C.lastPage[project] = id
          return loadPages({ select: id || '' })
        }).then(function () {
          upd({ busy: false })
        }, function (e) {
          upd({ busy: false, error: ccvUi2FriendlyError(e) })
        })
      }

      function renamePage(id, name) {
        var project = C.project
        if (!project || !id) return Promise.resolve()
        var next = String(name == null ? '' : name).trim()
        if (!next) { upd({ error: '页面名不能为空' }); return Promise.resolve() }
        if (C.queue) { try { C.queue.flush() } catch (_) {} }
        upd({ busy: true, error: '' })
        return ccvUi2PostJson('/page/rename', { project: project, id: id, name: next }).then(function () {
          if (C.dead) return null
          C.lastPage[project] = id
          return loadPages({ select: id })
        }).then(function () {
          upd({ busy: false })
        }, function (e) {
          upd({ busy: false, error: ccvUi2FriendlyError(e) })
        })
      }

      function deletePage(id) {
        var project = C.project
        if (!project || !id) return Promise.resolve()
        if (C.queue) { try { C.queue.flush() } catch (_) {} }
        upd({ busy: true, error: '' })
        return ccvUi2PostJson('/page/delete', { project: project, id: id }).then(function () {
          if (C.dead) return null
          if (C.pageId === id) {
            C.pageId = ''
            C.lastPage[project] = ''
          }
          return loadPages({ select: C.lastPage[project] || '' })
        }).then(function () {
          upd({ busy: false })
        }, function (e) {
          upd({ busy: false, error: ccvUi2FriendlyError(e) })
        })
      }

      function duplicatePage(id) {
        var project = C.project
        id = String(id || '')
        if (!project || !id) return Promise.resolve()
        if (C.queue) { try { C.queue.flush() } catch (_) {} }
        upd({ busy: true, error: '' })
        return ccvUi2PostJson('/page/duplicate', { project: project, id: id }).then(function (res) {
          if (C.dead) return null
          var page = (res && res.page) || null
          var newId = page && page.id ? String(page.id) : ''
          if (newId) C.lastPage[project] = newId
          return loadPages({ select: newId || '' })
        }).then(function () {
          upd({ busy: false })
        }, function (e) {
          upd({ busy: false, error: ccvUi2FriendlyError(e) })
        })
      }

      // ── 项目「⋯」菜单：重命名 / 删除（删除 = 移到 .trash，可人工恢复）──
      function patchProjUI(p) {
        setSt(function (prev) {
          return Object.assign({}, prev, { projUI: Object.assign({}, prev.projUI, p) })
        })
      }
      function openProjectMenu() {
        if (C.dead || !C.project) return
        patchProjUI({ menu: !state.projUI.menu, rename: false, del: false, err: '' })
      }
      function startProjectRename() {
        if (!C.project) return
        patchProjUI({ menu: false, rename: true, del: false, name: C.project, err: '' })
      }
      function startProjectDelete() {
        if (!C.project) return
        patchProjUI({ menu: false, rename: false, del: true, err: '' })
      }
      function cancelProjectUI() {
        patchProjUI({ menu: false, rename: false, del: false, err: '' })
      }
      function submitProjectRename(raw) {
        var oldName = C.project
        var name = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim()
        if (!oldName) return Promise.resolve()
        if (!name) { patchProjUI({ err: '项目名不能为空' }); return Promise.resolve() }
        if (name === oldName) { cancelProjectUI(); return Promise.resolve() }
        if (C.queue) { try { C.queue.flush() } catch (_) {} }
        upd({ busy: true })
        return ccvUi2PostJson('/project/rename', { project: oldName, name: name }).then(function (res) {
          if (C.dead) return null
          var pj = res && res.project
          var newName = typeof pj === 'string' ? pj : (pj && pj.name ? String(pj.name) : name)
          var last = C.lastPage[oldName] || ''
          delete C.lastPage[oldName]
          C.lastPage[newName] = last
          C.project = newName
          cancelProjectUI()
          // 刷新项目列表并保持选中（新名字）：先只拉列表，再按新名字进项目
          return loadProjects({ autoSelect: false }).then(function () {
            if (C.dead) return null
            return selectProject(newName)
          })
        }).then(function () {
          if (C.dead) return
          upd({ busy: false })
        }, function (e) {
          if (C.dead) return
          upd({ busy: false })
          patchProjUI({ err: ccvUi2ProjectError(e, 'rename') })
        })
      }
      function confirmProjectDelete() {
        var project = C.project
        if (!project) return Promise.resolve()
        var at = -1
        for (var i = 0; i < (C.projects || []).length; i++) {
          if (C.projects[i] && C.projects[i].name === project) { at = i; break }
        }
        if (C.queue) { try { C.queue.flush() } catch (_) {} }
        upd({ busy: true })
        return ccvUi2PostJson('/project/delete', { project: project }).then(function () {
          if (C.dead) return null
          delete C.lastPage[project]
          C.project = ''
          C.pages = []
          C.page = null
          C.pageFolded = null
          C.pageId = ''
          destroyView()
          cancelProjectUI()
          // 刷新列表：选中原位置的下一个项目；没有项目就进空态
          return loadProjects({ selectIndex: at < 0 ? 0 : at })
        }).then(function () {
          if (C.dead) return
          upd({ busy: false })
        }, function (e) {
          if (C.dead) return
          upd({ busy: false })
          patchProjUI({ err: ccvUi2ProjectError(e, 'delete') })
        })
      }

      function reorderPages(ids) {
        var project = C.project
        if (!project || !Array.isArray(ids) || !ids.length) return Promise.resolve()
        if (C.queue) { try { C.queue.flush() } catch (_) {} }
        upd({ busy: true, error: '' })
        return ccvUi2PostJson('/page/reorder', { project: project, order: ids }).then(function () {
          if (C.dead) return null
          return loadPages({ select: C.pageId || '' })
        }).then(function () {
          upd({ busy: false })
        }, function (e) {
          upd({ busy: false, error: ccvUi2FriendlyError(e) })
        })
      }

      // ── 导出 ──
      function exportProject(format) {
        var f = String(format || '').toLowerCase()
        var project = C.project
        if (!project) { upd({ error: '还没有选中项目，没法导出' }); return Promise.resolve() }
        if (C.queue) { try { C.queue.flush() } catch (_) {} }
        if (f === 'json') return exportJson(project)
        if (f === 'html') return exportHtml(project)
        upd({ error: '不认识的导出格式：' + format })
        return Promise.resolve()
      }
      function exportJson(project) {
        var url = UI2_API_BASE + '/export?project=' + encodeURIComponent(project) + '&format=json'
        upd({ busy: true, error: '' })
        return ccvUi2Fetch(url, { cache: 'no-store' }).then(function (r) {
          if (!r || !r.ok) throw new Error('导出失败：HTTP ' + (r && r.status))
          return r.text()
        }).then(function (text) {
          if (C.dead) return
          if (!ccvUi2Download(window, document, 'ui-' + project + '.json', text, 'application/json')) {
            throw new Error('下载没起来（浏览器拦了）——可在新窗口打开 ' + url)
          }
          upd({ busy: false })
        }).catch(function (e) {
          upd({ busy: false, error: ccvUi2FriendlyError(e) })
        })
      }
      function exportHtml(project) {
        var url = UI2_API_BASE + '/export?project=' + encodeURIComponent(project) + '&format=html'
        upd({ busy: true, error: '' })
        return ccvUi2GetJson(url).then(function (res) {
          if (C.dead) return
          var pages = (res && res.pages) || []
          var html = ccvUi2BuildExportHtml(
            C.ui,
            { name: project, size: C.projectInfo.size, platform: C.projectInfo.platform },
            pages
          )
          if (!ccvUi2Download(window, document, 'ui-' + project + '.html', html, 'text/html')) {
            throw new Error('下载没起来（浏览器拦了）——可在新窗口打开 ' + url)
          }
          upd({ busy: false })
        }).catch(function (e) {
          upd({ busy: false, error: ccvUi2FriendlyError(e) })
        })
      }

      // ── 409：拉最新页 → 刷新视图 → 顶部提示（用户改动留在「重试我的改动」里）──
      function handleConflict(c) {
        if (C.dead || !c) return
        var project = C.project
        var id = c.id
        ccvUi2Log('保存冲突 409：' + id + '（外部 rev ' + (c.current && c.current.rev) + '）')
        C.conflict = { project: project, id: id, kind: c.kind, ops: c.ops || [], spec: c.spec || null }
        upd({
          notice: '这一页已被别处改动，已刷新',
          conflict: { project: project, id: id, kind: c.kind, ops: c.ops || [], spec: c.spec || null },
          busy: true,
        })
        ccvUi2PostJson('/page/get', { project: project, id: id }).then(function (res) {
          if (C.dead) return
          // 冲突请求在飞的时候用户可能已经切到别的页 —— 别把旧页刷到新页的画布上
          if (String(C.pageId) !== String(id)) { upd({ busy: false }); return }
          var page = res && res.page
          if (!page) throw new Error('宿主没有返回最新页面')
          C.page = page
          if (C.queue && res.rev != null) C.queue.setRev(C.queue.keyOf(project, id), res.rev)
          var folded = ccvUi2FoldPage(page, C.projectInfo)
          C.pageFolded = folded
          if (C.handle) {
            try { C.handle.refresh(folded) } catch (e) { mountView(folded) }
          }
          upd({ busy: false, rev: res.rev == null ? '' : String(res.rev), viewDirty: false })
        }).catch(function (e) {
          upd({ busy: false, error: '拉取最新页面失败：' + ccvUi2FriendlyError(e) })
        })
      }

      function retryConflict() {
        var c = C.conflict
        if (!c || !C.queue) return
        // 冲突提示属于某一页；用户切页后旧提示不能再把改动写到新页上
        if (String(c.id) !== String(C.pageId)) {
          upd({ error: '这一页已不是当前页，冲突提示已过期；重新打开这一页再试' })
          return
        }
        var next = C.page
        if (c.kind === 'replace' && c.spec) {
          next = ccvUi2Clone(c.spec)
        } else if (c.ops && c.ops.length) {
          var r = ccvUi2ApplyOps(C.page, c.ops)
          if (!r.ok) {
            upd({ error: '没法把上次改动叠回去：' + r.error + '（页面结构已被外部改动）' })
            return
          }
          next = r.spec
        }
        var folded = ccvUi2FoldPage(next, C.projectInfo)
        C.pageFolded = folded
        C.page = next
        if (C.handle) {
          try { C.handle.refresh(folded) } catch (e) { mountView(folded) }
        }
        if (c.kind === 'replace') C.queue.requeue(C.project, C.pageId, { spec: next })
        else C.queue.requeue(C.project, C.pageId, { ops: c.ops })
        C.conflict = null
        C.viewDirty = true
        upd({ notice: '', conflict: null, error: '', viewDirty: true })
      }

      function dismissNotice() {
        C.conflict = null
        upd({ notice: '', conflict: null })
      }

      function retrySave() {
        upd({ error: '' })
        if (C.queue) C.queue.retry()
      }

      // ── 项目表单 ──
      function patchForm(p) {
        setSt(function (prev) {
          return Object.assign({}, prev, { form: Object.assign({}, prev.form, p) })
        })
      }
      function openForm() {
        patchForm(Object.assign(ccvUi2InitialForm(), { open: true }))
      }
      function closeForm() {
        patchForm(Object.assign(ccvUi2InitialForm(), { open: false }))
      }
      function createProject() {
        var f = state.form
        var name = String(f.name || '').trim()
        var size = (f.preset === 'custom') ? [Number(f.w), Number(f.h)] : ccvUi2SizeOfPreset(f.preset)
        var platform = (UI2_PLATFORMS.indexOf(f.platform) >= 0) ? f.platform : 'web'
        if (!name) { patchForm({ err: '项目名不能为空' }); return Promise.resolve() }
        if (!ccvUi2SizeOk(size)) {
          patchForm({ err: '尺寸要是 8–4000 的整数（宽 × 高）' })
          return Promise.resolve()
        }
        upd({ busy: true })
        return ccvUi2PostJson('/project', { name: name, size: [size[0], size[1]], platform: platform }).then(function () {
          if (C.dead) return null
          upd({ busy: false })
          return loadProjects({ autoSelect: false }).then(function () {
            if (C.dead) return null
            return selectProject(name)
          })
        }).catch(function (e) {
          if (C.dead) return
          upd({ busy: false })
          patchForm({ err: ccvUi2FriendlyError(e) })
        })
      }
      function onProjectChange(e) {
        var v = e && e.target ? e.target.value : ''
        if (!v || v === C.project) return
        selectProject(v).catch(function (err) {
          upd({ error: ccvUi2FriendlyError(err) })
        })
      }

      // ── 渲染 ──
      function renderForm() {
        var f = state.form
        var sizeRow = []
        sizeRow.push(h('select', {
          key: 'preset', value: f.preset, 'data-ccv-v2-project-size': '', style: UI2_STYLE.field,
          onChange: function (e) { patchForm({ preset: e.target.value, err: '' }) },
        }, UI2_SIZE_PRESETS.map(function (p) {
          return h('option', { key: p.key, value: p.key }, p.label)
        })))
        if (f.preset === 'custom') {
          sizeRow.push(h('input', {
            key: 'w', type: 'number', min: '8', max: '4000', value: f.w,
            'data-ccv-v2-project-w': '', style: Object.assign({}, UI2_STYLE.field, { width: '72px' }),
            onChange: function (e) { patchForm({ w: e.target.value, err: '' }) },
          }))
          sizeRow.push(h('span', { key: 'x' }, '×'))
          sizeRow.push(h('input', {
            key: 'h', type: 'number', min: '8', max: '4000', value: f.h,
            'data-ccv-v2-project-h': '', style: Object.assign({}, UI2_STYLE.field, { width: '72px' }),
            onChange: function (e) { patchForm({ h: e.target.value, err: '' }) },
          }))
        }
        return h('div', { 'data-ccv-v2-project-form': '', style: UI2_STYLE.form },
          h('input', {
            key: 'name', placeholder: '项目名', value: f.name, 'data-ccv-v2-project-name': '',
            style: Object.assign({}, UI2_STYLE.field, { width: '140px' }),
            onChange: function (e) { patchForm({ name: e.target.value, err: '' }) },
          }),
          sizeRow,
          h('select', {
            key: 'plat', value: f.platform, 'data-ccv-v2-project-platform': '', style: UI2_STYLE.field,
            onChange: function (e) { patchForm({ platform: e.target.value, err: '' }) },
          }, UI2_PLATFORMS.map(function (p) {
            return h('option', { key: p, value: p }, UI2_PLATFORM_LABEL[p] || p)
          })),
          h('button', {
            key: 'ok', type: 'button', 'data-ccv-v2-project-create': '', style: UI2_STYLE.btnPrim,
            onClick: function () { createProject() },
          }, '创建'),
          h('button', {
            key: 'cancel', type: 'button', 'data-ccv-v2-cancel': '', style: UI2_STYLE.btn,
            onClick: closeForm,
          }, '取消'),
          f.err ? h('span', { key: 'err', 'data-ccv-v2-form-err': '', style: UI2_STYLE.formErr }, f.err) : null
        )
      }

      function renderProjectRow() {
        var s = state
        var ui = s.projUI || { menu: false, rename: false, del: false, name: '', err: '' }
        var options = []
        if (!s.projects.length) {
          options.push(h('option', { key: 'none', value: '' }, '（还没有项目）'))
        }
        for (var i = 0; i < s.projects.length; i++) {
          var p = s.projects[i]
          options.push(h('option', { key: p.name, value: p.name },
            p.name + '（' + (Number(p.pages) || 0) + ' 页）'))
        }
        var errNode = ui.err
          ? h('span', { key: 'err', 'data-ccv-v2-project-err': '', style: UI2_STYLE.inlineErr }, ui.err)
          : null
        // 项目「⋯」菜单：重命名 / 删除（页面复制在视图左栏的「⧉」里）
        var menu = null
        if (s.project) {
          menu = h('div', { key: 'menu', style: UI2_STYLE.menuWrap },
            h('button', {
              key: 'dots', type: 'button', title: '项目操作（重命名 / 删除）',
              'data-ccv-v2-project-menu': '', style: UI2_STYLE.btn, onClick: openProjectMenu,
            }, '⋯'),
            ui.menu
              ? h('div', { key: 'panel', 'data-ccv-v2-project-menu-panel': '', style: UI2_STYLE.menu },
                h('button', {
                  key: 'rename', type: 'button', 'data-ccv-v2-project-rename': '',
                  style: UI2_STYLE.menuItem, onClick: startProjectRename,
                }, '重命名项目…'),
                h('button', {
                  key: 'delete', type: 'button', 'data-ccv-v2-project-delete': '',
                  style: Object.assign({}, UI2_STYLE.menuItem, UI2_STYLE.menuItemDanger),
                  onClick: startProjectDelete,
                }, '删除项目…'))
              : null
          )
        }
        var editor = null
        if (ui.rename) {
          editor = h('div', { key: 'ren', 'data-ccv-v2-project-rename-box': '', style: UI2_STYLE.form },
            h('span', { key: 'l' }, '项目新名'),
            h('input', {
              key: 'in', value: ui.name, 'data-ccv-v2-project-rename-input': '',
              style: Object.assign({}, UI2_STYLE.field, { width: '160px' }),
              onChange: function (e) { patchProjUI({ name: e.target.value, err: '' }) },
              onKeyDown: function (e) {
                if (e && e.key === 'Enter') {
                  if (e.preventDefault) e.preventDefault()
                  submitProjectRename(ui.name)
                } else if (e && e.key === 'Escape') { cancelProjectUI() }
              },
            }),
            h('button', {
              key: 'ok', type: 'button', 'data-ccv-v2-project-rename-ok': '',
              style: UI2_STYLE.btnPrim, onClick: function () { submitProjectRename(ui.name) },
            }, '保存'),
            h('button', { key: 'cancel', type: 'button', style: UI2_STYLE.btn, onClick: cancelProjectUI }, '取消'),
            errNode)
        } else if (ui.del) {
          editor = h('div', { key: 'del', 'data-ccv-v2-project-delete-box': '', style: UI2_STYLE.confirmRow },
            h('span', { key: 't', 'data-ccv-v2-project-delete-confirm': '' },
              '删除项目「' + s.project + '」？会移到回收站 .trash，可人工恢复。'),
            h('button', {
              key: 'ok', type: 'button', 'data-ccv-v2-project-delete-ok': '',
              style: UI2_STYLE.btnPrim, onClick: confirmProjectDelete,
            }, '确认删除'),
            h('button', { key: 'cancel', type: 'button', style: UI2_STYLE.btn, onClick: cancelProjectUI }, '取消'),
            errNode)
        } else if (errNode) {
          editor = errNode
        }
        return h('div', { 'data-ccv-v2-projectbar': '', style: UI2_STYLE.bar },
          h('span', { key: 'l' }, '项目'),
          h('select', {
            key: 'sel', value: s.project, 'data-ccv-v2-project': '', style: UI2_STYLE.field,
            onChange: onProjectChange,
          }, options),
          menu,
          h('button', {
            key: 'new', type: 'button', 'data-ccv-v2-project-new': '', style: UI2_STYLE.btn,
            onClick: openForm,
          }, '＋ 新建项目…'),
          s.busy ? h('span', { key: 'busy', style: UI2_STYLE.small }, '处理中…') : null,
          s.form.open ? renderForm() : null,
          editor
        )
      }

      function renderEmpty() {
        return h('div', { 'data-ccv-v2-empty': '', style: UI2_STYLE.card },
          h('div', { key: '1', style: { fontWeight: 600 } }, '还没有页面'),
          h('div', { key: '2', style: { opacity: '.75' } }, '点下面的按钮，给这个项目建第一页。'),
          h('button', {
            key: '3', type: 'button', 'data-ccv-v2-page-create': '', style: UI2_STYLE.btnPrim,
            onClick: function () { createPage() },
          }, '＋ 页面')
        )
      }

      function renderNoProject() {
        return h('div', { 'data-ccv-v2-noproject': '', style: UI2_STYLE.card },
          h('div', { key: '1', style: { fontWeight: 600 } }, '还没有任何项目'),
          h('div', { key: '2', style: { opacity: '.75' } }, '点上方「＋ 新建项目…」建第一个项目，再点「＋ 页面」。')
        )
      }

      function renderTree() {
        var s = state
        var kids = []
        kids.push(h('div', { key: 'status', 'data-ccv-v2-status': '', style: UI2_STYLE.status },
          h('span', { key: 't' },
            '项目「' + (s.project || '未选') + '」 · ' + s.pages.length + ' 个页面 · ' + saveLabel(s))
        ))
        if (s.notice) {
          kids.push(h('div', { key: 'notice', 'data-ccv-v2-notice': '', style: UI2_STYLE.notice },
            h('span', { key: 'n' }, s.notice),
            h('button', {
              key: 'retry', type: 'button', 'data-ccv-v2-retry-ops': '', style: UI2_STYLE.btn,
              onClick: retryConflict,
            }, '重试我的改动'),
            h('button', {
              key: 'ok', type: 'button', 'data-ccv-v2-dismiss-notice': '', style: UI2_STYLE.btn,
              onClick: dismissNotice,
            }, '知道了')
          ))
        }
        var errText = s.error || ((s.save && s.save.status === 'error') ? s.save.error : '')
        if (errText) {
          kids.push(h('div', { key: 'err', 'data-ccv-v2-error': '', style: UI2_STYLE.error },
            h('span', { key: 'e' }, errText),
            h('button', {
              key: 'r', type: 'button', 'data-ccv-v2-retry': '', style: UI2_STYLE.btn,
              onClick: retrySave,
            }, '重试')
          ))
        }
        kids.push(renderProjectRow())
        if (s.phase === 'noProject') kids.push(renderNoProject())
        if (s.phase === 'empty') kids.push(renderEmpty())
        if (s.phase === 'error' && s.msg) {
          kids.push(h('div', { key: 'fatal', 'data-ccv-v2-fatal': '', style: UI2_STYLE.card },
            h('div', { key: '1', style: { fontWeight: 600 } }, 'UI 话布（v2）载入失败'),
            h('div', { key: '2', style: { color: '#b91c1c' } }, s.msg),
            h('div', { key: '3', style: { opacity: '.75' } },
              '可以先在右上角刷新页面；一直失败说明宿主没升级到 v2 数据层（/api/canvas/ui/v2/ping）。')
          ))
        }
        // ⚠️ 视图宿主**任何 phase 都必须留在树上**（v1 出过"宿主被摘掉 → 画布永远空白"）
        kids.push(h('div', { key: 'host', ref: box, 'data-ccv-v2-host': '', style: UI2_STYLE.host }))
        return h('div', { 'data-ccv-v2': '', style: UI2_STYLE.root }, kids)
      }

      // ── 生命周期 ──
      function boot() {
        C.dead = false
        C.guard = ccvUi2MakeUnloadGuard(window, function () {
          var qs = C.queue ? C.queue.state() : null
          return !!C.viewDirty || !!(qs && (qs.status === 'saving' || qs.status === 'dirty' || qs.unsaved > 0))
        })
        loadStack().then(function (stack) {
          if (C.dead) return null
          C.ui = stack.ui
          C.ui2 = stack.ui2
          C.queue = ccvUi2MakeWriteQueue({
            debounceMs: UI2_SAVE_DEBOUNCE_MS,
            setTimeout: function (fn, ms) { return window.setTimeout(fn, ms) },
            clearTimeout: function (id) { try { window.clearTimeout(id) } catch (_) {} },
            post: postWrite,
            onState: function (s) {
              if (C.dead) return
              upd({ save: s })
              if (C.guard) {
                try { C.guard.sync() } catch (_) {}
              }
            },
            onError: function (err) {
              if (C.dead || (err && err.conflict)) return
              upd({ error: ccvUi2FriendlyError(err) })
            },
            onConflict: handleConflict,
          })
          return loadProjects()
        }).then(function () {
          if (C.dead) return
          if (C.guard) {
            try { C.guard.sync() } catch (_) {}
          }
        }).catch(function (e) {
          if (C.dead) return
          fail((e && e.message) || e)
        })
      }

      function cleanup() {
        C.dead = true
        try {
          if (C.queue) {
            C.queue.flush()
            C.queue.dispose()
          }
        } catch (_) {}
        try { if (C.guard) C.guard.off() } catch (_) {}
        destroyView()
      }

      React.useEffect(function () {
        boot()
        return cleanup
      }, [])

      return renderTree()
    }

    // ══════════════════════════════════════════════════════════════════
//  标签页注册（2026-11-26：v1 客户端已删除，直接注册 v2，不再探测/回落）
//    · 首页卡片在这里一起登记（v1 那张卡随文件删掉了）
// ══════════════════════════════════════════════════════════════════
try {
  if (typeof ccvRegisterFeature === 'function') {
    ccvRegisterFeature({
      id: 'ui',
      view: CcvUiCanvasV2View,
      card: {
        order: 20,
        view: 'ui',
        icon: '🎨',
        title: 'UI 话布',
        desc: '项目 → 页面：点选/拖动/吸附/属性；数据存 JSON，可导出'
      }
    })
    ccvUi2Log('UI 话布 v2 已注册（含首页卡片）')
  }
} catch (e) {
  ccvUi2Log('UI 话布 v2 注册失败：' + (e && e.message))
}
