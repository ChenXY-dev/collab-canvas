    // ══════════════════════════════════════════════════════════════════
    //  功能 · UI 话布（src/client/features/ui-canvas.js）
    //
    //  从 src/client/editor-panel.js 的 1115–1338 行整段搬出（注释 / docRev / 组件）。
    //  职责只有四件：挂载 / 卸载 / 出错要看得见 / 保存冲突要看得见。
    //  业务全在 lib/ui/ui-view.js；这里只管存盘与提示条。
    //
    //  自注册：ccvRegisterFeature({ id: 'ui', view: CcvUiCanvasView, card })
    //  壳通过 ccvViewOf('ui') 查表挂载 —— 壳里原来那个 if (view === 'ui') 已删除。
    //
    //  ⚠️ 本文件是**零件**：没有模块包装、不许 require 别的功能；被拼进唯一那个闭包。
    //     它与话布文档功能零引用（tools/test-client-split.cjs 第 3 条断言守着）。
    //
    //  ★ 2026-11-22 保存可靠性改造（P0-1 / P0-2 / P0-3 入口 / P0-4 / P1-6）★
    //  评审实测（docs/review/C-异常与数据安全.md）三条根源，全在这一个文件里：
    //    ① 每次改动直接 POST、没有队列 → 慢网下自己撞自己，409 刷的是"外部修改"，
    //       而那个"外部版本"其实是自己上一次保存（C2：限速 400ms、182ms 内连改两处即踩）
    //    ② 保存失败只留表头一行小字，刷新/关标签即静默丢改动，没有 beforeunload（C1）
    //    ③ 空态只有一句话、没有下一步（A-05/A-06）；外部改动永不刷新（C6）
    //  改法（每条都有 tools/test-ui-save.cjs 的行为断言，不靠"看起来对"）：
    //    · 300ms 防抖 + 单飞串行队列：连改合并成 1 次 POST；用回包 rev 当下一版 baseRev
    //    · 顶部状态条：编辑中 / 保存中 / 已保存 HH:MM / 未保存 ●N 处 / 保存失败（常驻+重试+复制）
    //    · beforeunload 只在真有未落盘改动时挂（不打扰，但关标签/刷新一定拦一次）
    //    · 断网/500/超时一律说人话（不再把 Failed to fetch 直接贴给用户）
    //    · 空态卡片：两种空态分开 + 插入示例屏 + 复制给 AI 的提示词 + 三行块格式
    //    · 每 8 秒一次 meta-only 的 rev 比对，外部改了给「重新载入」（refresh 保当前索引）
    //    · 「版本」弹层：列 .ui-save-backup 里的备份 + 二次确认恢复（恢复也走 /save → 可再撤）
    //  铁律：一行都不改 lib/ui/ui-view.js（同组另一位同事在改它）；新接口只加在宿主侧
    //        src/features/ui-canvas/ 下（本文件只调 /api/canvas/ui/docs|save|backups）。
    // ══════════════════════════════════════════════════════════════════

    // ── 文档版本表（2026-11-20 第 2 批存盘改造）──
    //   /api/canvas/ui/docs 的 rev 拿不到（liveSource 只透出 id/path/title/md）✗
    //   所以这里自己记一张表：首次保存不带 baseRev ✓ 成功后把服务端回的 rev 记进来 ✓
    //   之后每次保存都带上 ✓ 宿主据此判断"你读到之后别人写过没有" ✓
    //   ⚠️ 只是内存表（刷新页面即清空）—— 它不是版本真相，只是"我上次存的是哪版"；
    //     真相在宿主（409 = 你读之后别人写过）→ 冲突时**绝不静默覆盖** ✗
    var docRev = {}
    // B-08：首屏就把列表里的 rev 记下来 → 第一次保存也能带 baseRev（不然首屏那次仍可能覆盖外部改动）
    function seedDocRev(docs) {
      try {
        (docs || []).forEach(function (d) {
          if (d && d.path && d.rev != null && d.rev !== '') docRev[d.path] = d.rev
        })
      } catch (_) {}
    }

    // ── 保存可靠性参数（行为就在这几个数上；tools/test-ui-save.cjs 钉着它们）──
    var UI_SAVE_DEBOUNCE_MS = 300     // 改动后等 300ms 再发：连改 5 处 = 1 次 POST
    var UI_SAVE_MAX_WAIT_MS = 1500    // 一直不停地打字也不许超过 1.5s 不落盘
    var UI_SAVE_TIMEOUT_MS = 15000    // 单次保存超过 15s 视为失败（否则队列永远 in-flight）
    var UI_EXTERNAL_POLL_MS = 8000    // 外部改动探测间隔（验收：10 秒内看到提示）
    var UI_UNLOAD_TEXT = '还有改动没存到磁盘，现在离开会丢掉它们。'

    // ── 错误文案说人话（C1：断网时表头原样显示英文 Failed to fetch）──
    //   宿主给的中文错误原样透出；只有浏览器抛的英文（fetch 失败/超时）才翻译。
    function ccvUiFriendlyError(raw) {
      var s = ''
      try { s = String((raw && raw.message) || raw || '').trim() } catch (_) {}
      if (!s) return '保存失败（原因未知）'
      if (/failed to fetch|networkerror|load failed|fetch failed|network error/i.test(s)) {
        return '网络断了，改动还没存到磁盘（恢复后点「重试」）'
      }
      if (/abort|timed? ?out/i.test(s)) return '保存超时（服务器 15 秒没回应），改动还在，点「重试」'
      if (/HTTP 50\d/.test(s)) return '服务端出错（' + s + '），改动还没存到磁盘'
      return s
    }

    // fetch 加超时：断网/黑洞时 fetch 可能一直挂着 → 队列永远 in-flight、改动再也存不上。
    //   没有 AbortController 就退回普通 fetch（老浏览器仍然能保存，只是没有超时保护）。
    function ccvUiFetchTimeout(url, opts, ms) {
      if (typeof AbortController === 'undefined') return fetch(url, opts)
      var ctrl = new AbortController()
      var timer = setTimeout(function () { try { ctrl.abort() } catch (_) {} }, ms || UI_SAVE_TIMEOUT_MS)
      var o = Object.assign({}, opts || {})
      o.signal = ctrl.signal
      return fetch(url, o).then(function (r) {
        try { clearTimeout(timer) } catch (_) {}
        return r
      }, function (e) {
        try { clearTimeout(timer) } catch (_) {}
        throw e
      })
    }

    // ── 保存队列（P0-2）────────────────────────────────────────────
    //  为什么必须串行：宿主按 baseRev 判冲突，而 baseRev 只有"上一次保存的响应回来"才有新值。
    //  旧代码每次改动立刻 POST → 第二次带着**旧** rev 发出 → 宿主判 409，而那个"外部版本"
    //  其实就是自己上一次保存（评审 C2 的实测：限速 400ms、182ms 内连改两处就踩）。
    //  规则：
    //    · 同一时刻只有 1 个 in-flight；期间的改动进队列（同一篇按**最新 md** 合并）
    //    · 防抖 300ms（连改合并成 1 次 POST）；超过 1.5s 一直改也会强制发一次
    //    · 成功后把回包 rev 记进 docRev → 下一次 baseRev 就是它（自己不再撞自己）
    //    · 仍收到 409 且当前磁盘内容是本端写过的版本 → 静默带新 rev 重发一次（不打扰人）
    //    · 其它失败：保留最后一份 md 与"未保存 ●N 处"，等「重试」或下一次编辑
    //  所有外部依赖（post / 定时器 / rev 表 / 状态回调）都从 o 注入 → 测试能脱离浏览器驱动。
    function ccvUiMakeSaveQueue(o) {
      o = o || {}
      var debounceMs = (o.debounceMs == null) ? UI_SAVE_DEBOUNCE_MS : o.debounceMs
      var maxWaitMs = (o.maxWaitMs == null) ? UI_SAVE_MAX_WAIT_MS : o.maxWaitMs
      var setT = o.setTimeout || function (fn, ms) { return setTimeout(fn, ms) }
      var clrT = o.clearTimeout || function (id) { try { clearTimeout(id) } catch (_) {} }
      var nowFn = o.now || function () { return Date.now() }
      var timer = null
      var inflight = null       // 正在发的条目（同一时刻最多一个）
      var entries = {}          // name → 待发条目
      var order = []            // 待发顺序（FIFO；按 name 合并）
      var failed = null         // 最后一次失败的条目（重试用；conflict=true 表示等用户裁决）
      var lastSavedAt = null
      var lastError = ''
      var written = []          // 本端写进磁盘的 md（最多 8 份）→ 识别"自己造成的 409"
      var stats = { posts: 0, merges: 0, conflicts: 0, retries: 0, failures: 0 }

      function getRev(name) {
        try {
          var v = o.getRev ? o.getRev(name) : ''
          return (v == null ? '' : String(v))
        } catch (_) { return '' }
      }
      function setRev(name, rev) {
        try { if (o.setRev) o.setRev(name, (rev == null ? null : rev)) } catch (_) {}
      }
      function noteWritten(md) {
        var s = String(md == null ? '' : md)
        if (written.indexOf(s) >= 0) return
        written.push(s)
        if (written.length > 8) written.shift()
      }
      function notify(entry, err) {
        var ws = (entry && entry.waiters) || []
        if (entry) entry.waiters = []
        for (var i = 0; i < ws.length; i++) {
          try { if (typeof ws[i] === 'function') ws[i](err || null) } catch (_) {}
        }
      }
      function unsavedCount() {
        var n = 0, i
        for (i = 0; i < order.length; i++) {
          var e = entries[order[i]]
          if (e) n += e.changes
        }
        if (inflight) n += inflight.changes
        if (failed && order.indexOf(failed.name) < 0) n += failed.changes
        return n
      }
      // 状态**推导**而不是维护：少一处漏改就少一个"界面说已保存、磁盘其实没有"的假象
      function status() {
        if (inflight) return 'saving'
        if (order.length) return 'dirty'
        if (failed) return failed.conflict ? 'conflict' : 'error'
        return 'saved'
      }
      function state() {
        return {
          status: status(),
          unsaved: unsavedCount(),
          error: lastError,
          savedAt: lastSavedAt,
          pendingDocs: order.length,
          stats: {
            posts: stats.posts, merges: stats.merges, conflicts: stats.conflicts,
            retries: stats.retries, failures: stats.failures,
          },
        }
      }
      function emit() { try { if (o.onState) o.onState(state()) } catch (_) {} }
      function clearTimer() {
        if (timer != null) {
          try { clrT(timer) } catch (_) {}
          timer = null
        }
      }
      function schedule() {
        clearTimer()
        if (inflight || !order.length) return
        timer = setT(function () { timer = null; pump() }, debounceMs)
      }
      function againSoon() {
        clearTimer()
        if (inflight || !order.length) return
        timer = setT(function () { timer = null; pump() }, 0)
      }
      // 这是"自己造成的 409"吗：磁盘现内容是本端写过的版本 → 覆盖它没有伤到别人
      function selfConflict(cur) {
        try {
          if (cur && typeof cur.md === 'string' && written.indexOf(cur.md) >= 0) return true
        } catch (_) {}
        return false
      }
      function pump() {
        if (inflight) return
        clearTimer()
        if (!order.length) { emit(); return }
        var name = order.shift()
        var entry = entries[name]
        if (!entry) { pump(); return }
        delete entries[name]
        inflight = entry
        var baseRev = getRev(name)
        stats.posts++
        emit()
        Promise.resolve().then(function () {
          return o.post(name, entry.md, baseRev)
        }).then(function (r) {
          inflight = null
          // ── 成功 ──
          if (r && r.ok === true) {
            noteWritten(entry.md)
            setRev(name, r.rev)
            lastSavedAt = nowFn()
            lastError = ''
            notify(entry, null)
            if (failed && failed.name === name) failed = null
            emit()
            if (order.length) againSoon()
            return
          }
          // ── 冲突（409）──
          if (r && r.conflict) {
            if (!entry._selfRetried && selfConflict(r.current)) {
              entry._selfRetried = true
              stats.retries++
              setRev(name, r.current.rev)
              entries[name] = entry
              order.unshift(name)
              emit()
              againSoon()
              return
            }
            stats.conflicts++
            failed = entry
            failed.conflict = true
            lastError = '文件已被外部修改，你的这次改动没有落盘'
            notify(entry, new Error(lastError))
            try { if (o.onConflict) o.onConflict({ name: name, md: entry.md, current: r.current || {} }) } catch (_) {}
            emit()
            return
          }
          // ── 其它失败（断网 / 500 / 超时）──
          stats.failures++
          failed = entry
          failed.conflict = false
          lastError = ccvUiFriendlyError(r && (r.message || r.error))
          notify(entry, new Error(lastError))
          try { if (o.onError) o.onError(lastError, name) } catch (_) {}
          emit()
        }, function (e) {
          inflight = null
          stats.failures++
          failed = entry
          failed.conflict = false
          lastError = ccvUiFriendlyError(e)
          notify(entry, new Error(lastError))
          try { if (o.onError) o.onError(lastError, name) } catch (_) {}
          emit()
        })
      }
      function flushNow() {
        clearTimer()
        if (!inflight) pump()
        else emit()
      }
      // 外部调用：ui-view 每次改动都调它（path, md, done）。done 在**真正落盘之后**才回调，
      //   所以 ui-view 的"保存中…"会一直挂到结果出来 —— 这正是我们要的（不再假成功）。
      function push(name, md, done) {
        name = String(name || '')
        if (!name) {
          try { if (done) done(new Error('缺文档名，无法保存')) } catch (_) {}
          return { queued: false }
        }
        var text = String(md == null ? '' : md)
        // 同一份内容又来一次 = 用户按了「保存」/ Ctrl+S：别等防抖，立刻发
        if (inflight && inflight.name === name && inflight.md === text) {
          if (typeof done === 'function') inflight.waiters.push(done)
          return { queued: true, joined: true }
        }
        var entry = entries[name]
        if (entry && entry.md === text) {
          if (typeof done === 'function') entry.waiters.push(done)
          stats.merges++
          emit()
          flushNow()
          return { queued: true, manual: true }
        }
        if (entry) {
          entry.md = text
          entry.changes++
          if (typeof done === 'function') entry.waiters.push(done)
          stats.merges++
        } else if (failed && failed.name === name && failed.conflict) {
          // 冲突没裁决前不再自动发（发了还是 409）：改动并进"未保存"，等用户选
          failed.md = text
          failed.changes = (failed.changes || 1) + 1
          lastError = '有冲突待处理：先选「重载外部版本」或「仍然覆盖」'
          if (typeof done === 'function') { try { done(new Error(lastError)) } catch (_) {} }
          emit()
          return { queued: false, blockedByConflict: true }
        } else if (failed && failed.name === name) {
          // 失败后又改：把失败条目并回来（改动数累加，别把"未保存 N 处"算丢）
          entry = { name: name, md: text, changes: (failed.changes || 1) + 1, waiters: [], t0: nowFn(), _selfRetried: false }
          if (typeof done === 'function') entry.waiters.push(done)
          entries[name] = entry
          order.push(name)
          failed = null
        } else {
          entry = { name: name, md: text, changes: 1, waiters: [], t0: nowFn(), _selfRetried: false }
          if (typeof done === 'function') entry.waiters.push(done)
          entries[name] = entry
          order.push(name)
        }
        // 一直改不歇：超过 maxWait 强制发一次，别把改动无限攒在内存里
        if (entry && (nowFn() - entry.t0) >= maxWaitMs) {
          flushNow()
          return { queued: true, flushed: true }
        }
        schedule()
        emit()
        return { queued: true }
      }
      function retry() {
        if (!failed) return false
        if (failed.conflict) { emit(); return false }
        var e = failed
        failed = null
        e.waiters = []
        e._selfRetried = false
        entries[e.name] = e
        order.push(e.name)
        lastError = ''
        flushNow()
        return true
      }
      function drop(name) {
        name = String(name || '')
        delete entries[name]
        order = order.filter(function (x) { return x !== name })
        if (failed && failed.name === name) failed = null
        if (!order.length && !failed && !inflight) lastError = ''
        clearTimer()
        if (order.length) schedule()
        emit()
      }
      function dropAll() {
        entries = {}
        order = []
        failed = null
        lastError = ''
        clearTimer()
        emit()
      }
      function markSaved(name, md, rev) {
        noteWritten(md)
        delete entries[name]
        order = order.filter(function (x) { return x !== name })
        if (failed && failed.name === name) failed = null
        setRev(name, rev)
        lastSavedAt = nowFn()
        lastError = ''
        emit()
      }
      function failedEntry() {
        return failed ? { name: failed.name, md: failed.md, conflict: !!failed.conflict } : null
      }
      function dispose() { clearTimer() }
      return {
        push: push, flushNow: flushNow, retry: retry, drop: drop, dropAll: dropAll,
        markSaved: markSaved, failedEntry: failedEntry, state: state, dispose: dispose,
      }
    }

    // ── 关页保护（P0-1）────────────────────────────────────────────
    //  只在真有未落盘改动时挂 beforeunload：没有改动就绝不打扰（没人喜欢无缘无故被拦）。
    //  handler 单独暴露给测试 —— 断言它返回提示语、并且真的设了 returnValue。
    function ccvUiMakeUnloadGuard(win, hasUnsaved, text) {
      var msg = text || UI_UNLOAD_TEXT
      var on = false
      function need() {
        try { return !!hasUnsaved() } catch (_) { return true }
      }
      function handler(e) {
        if (!need()) return undefined
        // preventDefault 与 returnValue 分开兜：老浏览器/合成事件的 preventDefault
        // 不一定存在，别因为这一步抛错而漏掉 returnValue（那样就拦不住关标签了）
        try { if (e && typeof e.preventDefault === 'function') e.preventDefault() } catch (_) {}
        try { if (e) e.returnValue = msg } catch (_) {}
        return msg
      }
      function sync() {
        var want = need()
        if (want === on) return on
        try {
          if (want) win.addEventListener('beforeunload', handler)
          else win.removeEventListener('beforeunload', handler)
        } catch (_) {}
        on = want
        return on
      }
      function off() {
        if (!on) return false
        try { win.removeEventListener('beforeunload', handler) } catch (_) {}
        on = false
        return false
      }
      return { sync: sync, off: off, handler: handler, active: function () { return on }, text: msg }
    }

    // ── 外部改动探测（P1-6 / C6）──────────────────────────────────
    //  面板开着时 AI/别人改了文件，旧版永不刷新（评审实测等 3 秒仍是旧内容）。
    //  这里只做**轻量比对**：拉 meta-only 的 /docs（不带正文），比 rev 不看内容；
    //  发现变化只出提示条，绝不自动覆盖用户画面。
    //  本端保存成功后 note() 把基线推到新 rev → 不会把自己的保存误报成"外部更新"。
    function ccvUiMakeRevWatcher(o) {
      o = o || {}
      var intervalMs = o.intervalMs || UI_EXTERNAL_POLL_MS
      var setIv = o.setInterval || function (fn, ms) { return setInterval(fn, ms) }
      var clrIv = o.clearInterval || function (id) { try { clearInterval(id) } catch (_) {} }
      var known = {}
      var timer = null
      var stopped = false
      var busy = false
      function note(name, rev) {
        name = String(name || '')
        if (!name) return
        known[name] = (rev == null || rev === '') ? null : String(rev)
      }
      function seed(list) {
        (list || []).forEach(function (d) {
          if (!d) return
          note(d.name || d.path, d.rev)
        })
      }
      function check() {
        if (stopped || busy) return Promise.resolve({ checked: false })
        busy = true
        return Promise.resolve().then(function () {
          return o.fetchList()
        }).then(function (list) {
          busy = false
          var changed = []
          var arr = list || []
          for (var i = 0; i < arr.length; i++) {
            var d = arr[i]
            if (!d) continue
            var n = String(d.name || d.path || '')
            if (!n) continue
            var rev = (d.rev == null || d.rev === '') ? null : String(d.rev)
            if (!(n in known)) { known[n] = rev; continue }   // 新文档不算"外部更新"
            if (known[n] != null && rev != null && rev !== known[n]) {
              changed.push({ name: n, rev: rev, prev: known[n] })
            }
          }
          if (changed.length) {
            for (var j = 0; j < changed.length; j++) known[changed[j].name] = changed[j].rev
            try { if (o.onExternal) o.onExternal(changed) } catch (_) {}
          }
          return { checked: true, changed: changed }
        }, function (e) {
          busy = false
          return { checked: false, error: ccvUiFriendlyError(e) }
        })
      }
      function start() {
        if (stopped || timer != null) return
        timer = setIv(function () { check() }, intervalMs)
      }
      function stop() {
        stopped = true
        if (timer != null) {
          try { clrIv(timer) } catch (_) {}
          timer = null
        }
      }
      return {
        note: note, seed: seed, check: check, start: start, stop: stop,
        intervalMs: intervalMs,
        known: function () {
          var c = {}
          for (var k in known) c[k] = known[k]
          return c
        },
      }
    }

    // ── 空态（P0-4）───────────────────────────────────────────────
    //  评审 A-05/A-06：整页只有一句"还没有含 ui 块的 md 文档"，没有按钮、没有示例，
    //  而且"没有文档"和"这篇没有块"两种状态文案一模一样 —— 新用户第一分钟就卡死。
    function ccvUiSampleSpec() {
      return {
        screen: '示例屏',
        platform: 'web',
        size: [400, 900],
        notes: '这是 UI 话布插入的示例屏：可以点选微调，也可以整块删掉让 AI 重写。',
        root: {
          type: 'col', pad: 16, gap: 10,
          children: [
            { type: 'text', id: 'ttl', text: '示例屏', role: 'h2' },
            { type: 'text', id: 'sub', text: '这块是 AI 写的界面草稿，点它就能改字。', role: 'body' },
            { type: 'input', id: 'kw', label: '关键词', hint: '随便输点什么…' },
            { type: 'row', justify: 'space-between', children: [
              { type: 'text', id: 'tip', text: '开关', role: 'caption' },
              { type: 'switch', id: 'sw', label: '', on: true },
            ] },
            { type: 'button', id: 'go', text: '主要按钮', variant: 'primary', full: true },
          ],
        },
      }
    }
    function ccvUiSampleBlock() {
      return ['```ui', JSON.stringify(ccvUiSampleSpec(), null, 2), '```'].join('\n')
    }
    // 往已有正文追加一屏：空文档给完整骨架（页面清单 + 交付说明），非空只追加这一屏
    function ccvUiAppendSample(base, block) {
      var b = String(base == null ? '' : base)
      var blk = String(block || ccvUiSampleBlock())
      var note = [
        '### 交付说明',
        '- 组件映射：text → 文本；input → 单行输入；switch → 开关；button → 主按钮',
        '- 交互：主按钮点击 = 提交；开关切换即生效',
        '- 边界态：关键词为空时主按钮置灰',
      ].join('\n')
      if (!b.trim()) {
        return [
          '## 页面清单',
          '',
          '| id | 标题 | origin | 尺寸 | 状态 | 说明 |',
          '|----|------|--------|------|------|------|',
          '| demo | 示例屏 | new | [400,900] | 有稿 | UI 话布插入的示例 |',
          '',
          '## 一、示例屏',
          '',
          blk,
          '',
          note,
          '',
        ].join('\n')
      }
      return b.replace(/\s+$/, '') + '\n\n## 示例屏\n\n' + blk + '\n\n' + note + '\n'
    }
    // 直接给 AI 的提示词（复制到剪贴板 → 粘给任意会话就能出稿）
    function ccvUiAiPrompt() {
      return [
        '请给我写一屏 UI 话布设计稿（写进 canvas-docs/ 里任意一篇 .md，没有就新建一篇）。',
        '',
        '规则（完整版见 canvas-docs/UI-设计规范.md）：',
        '1. 一屏一个 ```ui 代码块，块内是 JSON；顶层必须有 screen / platform / size / root。',
        '2. 根容器通常是 col；只用这些控件：col / row / card / list / text / button / input / image / icon / divider / switch / badge / avatar。',
        '3. 颜色一律用 token（bg / bg-layer / fg / fg-secondary / fg-hint / border / accent / danger），字号写 role（h1 / h2 / h3 / title / subtitle / body / caption / hint）。',
        '4. 布局只用 col/row + gap/pad，不要写绝对坐标（pin 由人拖出来）。',
        '5. 每屏后面补一段 ### 交付说明：组件映射 + 交互 + 边界态。',
        '6. 文档开头给一张页面清单表格（id / 标题 / origin / 尺寸 / 状态 / 说明）。',
        '',
        '块长这样（三行就能看出来）：',
        '```ui',
        '{"screen":"首页","platform":"web","size":[400,900],"root":{"type":"col","children":[]}}',
        '```',
        '',
        '写完告诉我写进了哪个文件、屏名是什么。',
      ].join('\n')
    }
    // 两种空态各自的文案与三行块示例（kind: 'no-docs' | 'no-blocks'）
    function ccvUiEmptySpec(kind, docName) {
      var noDocs = (kind === 'no-docs')
      var name = String(docName || '').trim()
      var code = [
        '```ui',
        '{"screen":"示例屏","platform":"web","size":[400,900],"root":{"type":"col","children":[]}}',
        '```',
      ].join('\n')
      return {
        kind: noDocs ? 'no-docs' : 'no-blocks',
        title: noDocs ? '还没有任何文档' : '这篇文档还没有 ```ui 块',
        desc: noDocs
          ? 'canvas-docs/ 里一个 .md 都还没有。点「插入示例屏」会自动新建一篇，写完立刻能在这里看到。'
          : ('《' + (name || '当前文档') + '》里没有可渲染的 ```ui 块。可以插入一屏示例，也可以把提示词复制给 AI 让它按规范写。'),
        code: code,
        docName: name,
      }
    }
    // 空态卡片的两个动作（依赖注入：docs / save / copy）→ 测试能直接驱动它
    function ccvUiMakeEmptyActions(o) {
      o = o || {}
      function docsNow() {
        try {
          var v = (typeof o.docs === 'function') ? o.docs() : o.docs
          return v || []
        } catch (_) { return [] }
      }
      function target() {
        var list = docsNow()
        for (var i = 0; i < list.length; i++) {
          var d = list[i]
          if (d && d.hasUi === false && (d.name || d.path)) return d
        }
        return null
      }
      function insertSample(done) {
        var t = target()
        var name = (t && (t.name || t.path)) || o.defaultName || '示例屏-初始.md'
        var base = (t && typeof t.md === 'string') ? t.md : ''
        var md = ccvUiAppendSample(base, ccvUiSampleBlock())
        if (typeof o.save !== 'function') {
          var err = new Error('没有保存通道')
          try { if (done) done(err) } catch (_) {}
          return Promise.reject(err)
        }
        return Promise.resolve().then(function () {
          return o.save(name, md)
        }).then(function (r) {
          if (r && r.ok === false) {
            var e2 = new Error(r.error || '示例屏写入失败')
            try { if (done) done(e2) } catch (_) {}
            throw e2
          }
          try { if (done) done(null) } catch (_) {}
          return r
        }, function (e) {
          try { if (done) done(e) } catch (_) {}
          throw e
        })
      }
      function copyPrompt(done) {
        var text = ccvUiAiPrompt()
        return Promise.resolve().then(function () {
          if (typeof o.copy === 'function') return o.copy(text)
          return text
        }).then(function () {
          try { if (done) done(null, text) } catch (_) {}
          return text
        }, function (e) {
          try { if (done) done(e) } catch (_) {}
          throw e
        })
      }
      return { target: target, insertSample: insertSample, copyPrompt: copyPrompt, prompt: ccvUiAiPrompt }
    }

    // 时间戳 → HH:MM（"已保存 ✓ 21:51" 用；宿主时区，与 ui-view 的口径一致）
    function ccvUiClock(ts) {
      try {
        if (!ts) return ''
        return new Date(ts).toTimeString().slice(0, 5)
      } catch (_) { return '' }
    }
    function ccvUiBytes(n) {
      var v = Number(n) || 0
      if (v < 1024) return v + ' B'
      if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB'
      return (v / 1024 / 1024).toFixed(1) + ' MB'
    }

    // ── UI 话布视图组件（2026-11-06，2026-11-22 加保存可靠性）──
    //   职责只有四件：挂载 / 卸载 / 出错要看得见 / 保存冲突要看得见 ✓
    //   业务全在 lib/ui/ui-view.js ✓ 这里只管存盘与提示条 ✓
    //   用官方 router 的同一套 hooks（本组件固定 4 个 hook，tools/test-client-split.cjs 钉着数量）
    //   ⚠️ 新增队列/探测器/守卫**一律不新增 hook**：全挂在已有的那 3 个句柄上。
    function CcvUiCanvasView() {
      var st = React.useState({
        phase: 'loading', msg: '',
        conflict: null, save: null, external: null,
        emptyKind: '', emptyDoc: '',
        backupOpen: false, backups: null, backupBusy: false, backupErr: '',
        toast: '',
      })
      var state = st[0]
      var setState = st[1]
      var box = React.useRef(null)
      // 挂载出来的视图句柄 + 当前 docs + 队列/守卫/探测器（句柄与定时器不进 React state）
      //   ⚠️ view 不进 state：DOM 句柄进 state 只会带来无意义的 re-render ✗
      var ctl = React.useRef({
        docs: [], allDocs: [], view: null,
        q: null, guard: null, watcher: null,
        alive: true, toastTimer: null, reload: null, remount: null,
      })

      // ── 小工具 ──
      function patch(p) {
        if (!ctl.current.alive) return
        setState(function (prev) { return Object.assign({}, prev, p) })
      }
      function showToast(msg) {
        patch({ toast: msg })
        try { if (ctl.current.toastTimer) clearTimeout(ctl.current.toastTimer) } catch (_) {}
        try {
          ctl.current.toastTimer = setTimeout(function () {
            try {
              setState(function (prev) {
                if (!ctl.current.alive) return prev
                return Object.assign({}, prev, { toast: '' })
              })
            } catch (_) {}
          }, 4500)
        } catch (_) {}
      }
      function fallbackCopy(text, okMsg) {
        try {
          var ta = document.createElement('textarea')
          ta.value = text
          ta.style.position = 'fixed'
          ta.style.left = '-9999px'
          document.body.appendChild(ta)
          ta.select()
          try { document.execCommand('copy') } catch (_) {}
          ta.remove()
        } catch (_) {}
        showToast(okMsg || '已复制 ✓')
      }
      function copyText(text, okMsg) {
        try {
          if (navigator && navigator.clipboard && navigator.clipboard.writeText) {
            return navigator.clipboard.writeText(text).then(function () {
              showToast(okMsg || '已复制 ✓')
            }, function () {
              fallbackCopy(text, okMsg)
            })
          }
        } catch (_) {}
        fallbackCopy(text, okMsg)
        return Promise.resolve()
      }

      // ── 列表：?all=1 连"没有 ui 块"的文档一起拿（空态要区分两种状态）──
      //   ?meta=1 不带正文（外部探测每 8 秒用一次，别每回都拖整篇）
      function fetchAllDocs(opts) {
        opts = opts || {}
        var qs = '?all=1' + (opts.meta ? '&meta=1' : '')
        return ccvUiFetchTimeout('/api/canvas/ui/docs' + qs, { cache: 'no-store' }, 12000).then(function (r) {
          if (!r.ok) throw new Error('/api/canvas/ui/docs → HTTP ' + r.status)
          return r.json()
        }).then(function (d) {
          var arr = (d && d.docs) || []
          return arr.map(function (x) {
            var name = String((x && (x.name || x.title)) || '')
            var md = String((x && x.md) == null ? '' : x.md)
            var hasUi = (x && typeof x.hasUi === 'boolean') ? x.hasUi : (md.indexOf('```ui') >= 0)
            return {
              id: name,
              path: name,
              title: (x && x.title) || name.replace(/\.md$/i, ''),
              md: md,
              rev: (x && x.rev),
              hasUi: hasUi,
            }
          })
        })
      }

      // ── 保存：POST /api/canvas/ui/save { name, md, baseRev? } ──
      //   成功 → { ok:true, rev } ｜ 冲突 → 409 { ok:false, code:'conflict', current:{ rev, md } }
      //   日常改动**不走这里直接发**：先进保存队列（防抖 + 串行），见 ccvUiMakeSaveQueue。
      function postSave(name, md, baseRev) {
        var body = { name: name, md: md }
        // rev 是宿主算的**字符串**指纹（"<字符数>-<djb2 8 位十六进制>"），别按数字判 ✗
        if (baseRev != null && baseRev !== '') body.baseRev = String(baseRev)
        return ccvUiFetchTimeout('/api/canvas/ui/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          cache: 'no-store',
        }, UI_SAVE_TIMEOUT_MS).then(function (r) {
          // 409 也是 JSON ✓ 先解出来再判断（宿主约定：{ ok:false, code:'conflict', current:{ rev, md } }）
          return r.json().catch(function () { return null }).then(function (res) {
            return { status: r.status, res: res || {} }
          })
        }).then(function (out) {
          var res = out.res
          var isConflict = out.status === 409 || res.code === 'conflict' || res.conflict === true
          if (isConflict) {
            var cur = res.current || {}
            return {
              ok: false, conflict: true, error: '文件已被外部修改（HTTP 409）',
              current: {
                rev: (cur.rev == null ? null : cur.rev),
                md: String(cur.md == null ? '' : cur.md),
              },
            }
          }
          if (res.ok !== true) {
            return {
              ok: false, conflict: false,
              error: ccvUiFriendlyError(res.error || ('保存失败（HTTP ' + out.status + '）')),
            }
          }
          // 兼容宿主旧字段名 version（任务书约定是 rev；值是字符串，原样回传）
          var rev = (res.rev != null && res.rev !== '') ? res.rev
            : ((res.version != null && res.version !== '') ? res.version : null)
          if (rev != null && rev !== '') docRev[name] = rev
          return { ok: true, rev: rev }
        }, function (e) {
          return { ok: false, conflict: false, error: ccvUiFriendlyError(e) }
        })
      }
      // 需要"绕过队列、立刻写"的场合（仍然覆盖 / 从备份恢复 / 空态插入示例）用它
      function saveDoc(name, md, force) {
        var base = force ? null : ((docRev[name] == null) ? null : docRev[name])
        return postSave(name, md, base)
      }
      // ui-view 每次改动都调它；done 在**真正落盘之后**才回调（不再假成功）
      function onSave(path, md, done) {
        var q = ctl.current.q
        if (!q) {
          try { if (done) done(new Error('保存通道还没准备好，请稍等一秒再试')) } catch (_) {}
          return
        }
        q.push(path, md, done)
      }

      // ── 用户动作：重试 / 复制我的版本 / 检查更新 / 重新载入 ──
      function retrySave() {
        var q = ctl.current.q
        if (!q) return
        if (!q.retry()) showToast('当前没有可重试的失败保存')
        else showToast('正在重试保存…')
      }
      function copyMyVersion() {
        var q = ctl.current.q
        var f = (q && typeof q.failedEntry === 'function') ? q.failedEntry() : null
        if (!f) { showToast('没有待保存的改动可复制'); return }
        copyText(f.md, '已复制未保存的正文（' + f.name + '），可以贴进新文件救命')
      }
      function checkNow() {
        var w = ctl.current.watcher
        if (!w) return
        showToast('正在检查外部改动…')
        w.check().then(function (r) {
          if (!r || !r.checked) { showToast('检查失败：' + ((r && r.error) || '稍后再试')); return }
          if (!(r.changed && r.changed.length)) showToast('没有外部改动 ✓')
        }, function (e) { showToast('检查失败：' + ccvUiFriendlyError(e)) })
      }
      function refreshList() {
        var f = ctl.current.reload
        if (!f) return Promise.resolve(null)
        return Promise.resolve().then(function () { return f() }).then(null, function (e) {
          showToast('刷新列表失败：' + ccvUiFriendlyError(e))
          throw e
        })
      }
      // 重新载入磁盘版本：先确认（有未保存就一定问），再整表重拉（view.refresh 保持当前文档索引）
      function reloadServer() {
        var q = ctl.current.q
        var s = q ? q.state() : { unsaved: 0 }
        if (s.unsaved > 0) {
          // 默认 false：确认框都弹不出来时（被浏览器策略挡住/异常）就**不动**，
          //   宁可这次不重载，也不能静默把没落盘的改动丢掉。
          var ok = false
          try {
            ok = window.confirm('重新载入会用磁盘上的版本，丢掉你这次没保存的 ' + s.unsaved + ' 处改动。\n\n'
              + '想保住自己这份？先去「保存失败」那行点「重试」或复制正文。\n\n继续重新载入？')
          } catch (_) {}
          if (!ok) return
        }
        refreshList().then(function () {
          if (q) q.dropAll()
          patch({ external: null })
          showToast('已载入磁盘上的最新版本 ✓')
        }, function () {})
      }

      // ── 冲突条的两个动作 ──
      //   "重载外部版本"：用 409 带回来的 current.md 更新视图（refresh 保当前文档索引，不再跳第一篇）
      function reloadExternal() {
        var c = state.conflict
        if (!c) return
        var q = ctl.current.q
        var s = q ? q.state() : null
        if (s && s.unsaved > 0) {
          var ok = false
          try {
            ok = window.confirm('重载外部版本会丢掉你这次没保存的改动（' + s.unsaved + ' 处）。\n\n'
              + '想保住自己这份？点「仍然覆盖」（写盘前宿主会先备份外部版本）。\n\n继续重载？')
          } catch (_) {}
          if (!ok) return
        }
        var next = (ctl.current.docs || []).map(function (d) {
          if (d && (d.path === c.name || d.id === c.name)) return Object.assign({}, d, { md: c.current.md })
          return d
        })
        ctl.current.docs = next
        if (c.current.rev != null && c.current.rev !== '') {
          docRev[c.name] = c.current.rev
          try { if (ctl.current.watcher) ctl.current.watcher.note(c.name, c.current.rev) } catch (_) {}
        }
        var v = ctl.current.view
        if (v && typeof v.refresh === 'function') {
          try { v.refresh(next) } catch (e) { ccvLog('[ui话布] 重载外部版本失败 ' + (e && e.message)) }
        } else if (ctl.current.remount) {
          try { ctl.current.remount(next) } catch (e) { ccvLog('[ui话布] 重载外部版本失败 ' + (e && e.message)) }
        }
        // 画面已经换成外部版本了，这时才丢掉队列里"我这份"的待发改动（避免它随后又覆盖回去）
        if (q) q.drop(c.name)
        patch({ conflict: null })
      }
      //   "仍然覆盖"：不带 baseRev 再 POST 一次 ✓（宿主覆盖前会备份被覆盖的外部版本）
      function overwriteNow() {
        var c = state.conflict
        if (!c) return
        patch({ conflict: Object.assign({}, c, { busy: true, err: '' }) })
        saveDoc(c.name, c.md, true).then(function (r) {
          if (r.ok) {
            ccvLog('[ui话布] 已强制覆盖 ' + c.name + ' rev=' + r.rev)
            var q = ctl.current.q
            if (q) q.markSaved(c.name, c.md, r.rev)
            try { if (ctl.current.watcher) ctl.current.watcher.note(c.name, r.rev) } catch (_) {}
            patch({ conflict: null })
            showToast('已用你这份覆盖并写入磁盘 ✓')
            return
          }
          patch({
            conflict: Object.assign({}, c, {
              current: r.current || c.current,
              busy: false,
              err: r.conflict ? '又被改了一次 —— 请重新选择' : (r.error || '覆盖失败'),
            }),
          })
        }, function (e) {
          patch({ conflict: Object.assign({}, c, { busy: false, err: ccvUiFriendlyError(e) }) })
        })
      }

      // ── 版本（备份）弹层 ──
      function openBackups() {
        patch({ backupOpen: true, backupBusy: true, backupErr: '', backups: null })
        ccvUiFetchTimeout('/api/canvas/ui/backups', { cache: 'no-store' }, 12000).then(function (r) {
          if (!r.ok) throw new Error('备份列表 → HTTP ' + r.status)
          return r.json()
        }).then(function (d) {
          if (!d || d.ok !== true) throw new Error((d && d.error) || '备份列表读取失败')
          patch({ backupBusy: false, backups: d })
        }, function (e) {
          patch({ backupBusy: false, backupErr: ccvUiFriendlyError(e) })
        })
      }
      function closeBackups() { patch({ backupOpen: false }) }
      function restoreBackup(docName, b) {
        var when = (b && b.at) || (b && b.file) || '该版本'
        var md = String((b && b.md) == null ? '' : b.md)
        var q = ctl.current.q
        var unsaved = q ? q.state().unsaved : 0
        // 默认 false：确认不了就不动（恢复是覆盖当前内容的动作，不能靠"猜用户同意"）
        var ok = false
        try {
          ok = window.confirm('用备份「' + when + '」覆盖《' + docName + '》的当前内容？\n\n'
            + (unsaved > 0 ? ('注意：你还有 ' + unsaved + ' 处没保存的改动，恢复会把它们丢掉。\n\n') : '')
            + '恢复前宿主还会把当前内容备份一份（在列表里还能选回来）。')
        } catch (_) {}
        if (!ok) return
        patch({ backupBusy: true, backupErr: '' })
        saveDoc(docName, md, true).then(function (r) {
          if (!r.ok) {
            // 恢复失败 → 队列原封不动，用户的未保存改动还在（重试/复制都还能用）
            patch({
              backupBusy: false,
              backupErr: r.conflict ? '文件刚被外部改过，请关掉版本面板重新打开再试' : (r.error || '恢复失败'),
            })
            return
          }
          // 落盘成功后才丢掉这一篇的待发改动，免得它随后把刚恢复的内容又盖回去
          if (q) q.drop(docName)
          try { if (ctl.current.watcher) ctl.current.watcher.note(docName, r.rev) } catch (_) {}
          patch({ backupBusy: false, backupOpen: false, backups: null })
          showToast('已从备份恢复 ✓')
          // 画布上还是旧内容 → 重新拉列表并 refresh（保持当前文档索引）
          refreshList().then(function () {}, function () {})
        }, function (e) {
          patch({ backupBusy: false, backupErr: ccvUiFriendlyError(e) })
        })
      }

      // ── 空态卡片动作 ──
      function emptyActions() {
        return ccvUiMakeEmptyActions({
          docs: function () { return ctl.current.allDocs || [] },
          defaultName: '示例屏-初始.md',
          save: function (name, md) { return saveDoc(name, md, false) },
          copy: function (text) { return copyText(text, '提示词已复制，粘贴给 AI 即可 ✓') },
        })
      }
      function insertSample() {
        emptyActions().insertSample().then(function (r) {
          if (!r || r.ok !== true) {
            showToast('示例屏写入失败：' + ((r && r.error) || '未知原因'))
            return
          }
          ccvLog('[ui话布] 已插入示例屏 rev=' + r.rev)
          showToast('示例屏已写入，正在打开…')
          refreshList().then(function () {}, function () {})
        }, function (e) {
          showToast('示例屏写入失败：' + ccvUiFriendlyError(e))
        })
      }
      function copyPrompt() {
        emptyActions().copyPrompt().then(function () {}, function (e) {
          showToast('复制失败：' + ccvUiFriendlyError(e))
        })
      }

      // ── 挂了：加载两个模块 → 拉列表 → 装视图；同时起队列/守卫/探测器 ──
      React.useEffect(function () {
        var host = box.current
        if (!host) return
        var dead = false
        ctl.current.alive = true
        var view = null
        var docs = []
        function upd(p) {
          if (dead) return
          setState(function (prev) { return Object.assign({}, prev, p) })
        }
        function fail(m) {
          if (dead) return
          upd({ phase: 'error', msg: String(m || '未知错误') })
        }
        // 期望的视图版本：与 lib/ui/ui-view.js 的 VIEW_VERSION 必须一致
        var EXPECT_VIEW_VERSION = 'v11-22-rewrite'
        // 加载模块时带上期望版本（避免浏览器/中间层拿缓存旧文件 ✗）
        function loadModule(url) {
          var u = url + (url.indexOf('?') < 0 ? '?' : '&') + 'v=' + encodeURIComponent(EXPECT_VIEW_VERSION)
          return fetch(u, { cache: 'no-store' }).then(function (r) {
            if (!r.ok) throw new Error(url + ' → HTTP ' + r.status)
            return r.text()
          })
        }
        // ① 保存队列：防抖 + 串行 + 静默识别"自己造成的 409"
        var q = ccvUiMakeSaveQueue({
          debounceMs: UI_SAVE_DEBOUNCE_MS,
          maxWaitMs: UI_SAVE_MAX_WAIT_MS,
          // 定时器一律走 window（不是裸 setTimeout）：浏览器里行为一样，
          //   但在测试里可以注入假时钟 → 防抖/串行这些时序行为才测得出来。
          setTimeout: function (fn, ms) { return window.setTimeout(fn, ms) },
          clearTimeout: function (id) { try { window.clearTimeout(id) } catch (_) {} },
          getRev: function (name) { return docRev[name] },
          setRev: function (name, rev) {
            if (rev != null && rev !== '') docRev[name] = rev
            try { if (watcher) watcher.note(name, rev) } catch (_) {}
          },
          post: function (name, md, baseRev) { return postSave(name, md, baseRev) },
          onState: function (s) {
            if (dead) return
            upd({ save: s })
            try { if (guard) guard.sync() } catch (_) {}
          },
          onConflict: function (c) {
            if (dead) return
            ccvLog('[ui话布] 保存冲突 409：' + c.name + '（外部 rev ' + (c.current && c.current.rev) + '）')
            upd({ conflict: { name: c.name, md: c.md, current: c.current || {}, busy: false, err: '' } })
          },
          onError: function (msg, name) {
            if (dead) return
            ccvLog('[ui话布] 保存失败：' + name + ' → ' + msg)
          },
        })
        // ② 关页保护：只在真有未落盘改动时挂
        var guard = ccvUiMakeUnloadGuard(window, function () {
          var s = q.state()
          return s.unsaved > 0 || s.status !== 'saved'
        })
        // ③ 外部改动探测：只比 rev，不动画面
        var watcher = ccvUiMakeRevWatcher({
          intervalMs: UI_EXTERNAL_POLL_MS,
          setInterval: function (fn, ms) { return window.setInterval(fn, ms) },
          clearInterval: function (id) { try { window.clearInterval(id) } catch (_) {} },
          fetchList: function () {
            return fetchAllDocs({ meta: true }).then(function (list) {
              // 只盯"会显示在面板里"的文档：没有 ui 块的 md 被改也不该弹"外部已更新"
              return (list || []).filter(function (d) { return d && d.hasUi !== false })
            })
          },
          onExternal: function (changed) {
            if (dead) return
            var names = []
            for (var i = 0; i < (changed || []).length; i++) names.push(changed[i].name)
            ccvLog('[ui话布] 检测到外部改动：' + names.join(', '))
            upd({ external: { name: names[0] || '', rev: (changed[0] && changed[0].rev) || '', all: changed || [] } })
          },
        })
        ctl.current.q = q
        ctl.current.guard = guard
        ctl.current.watcher = watcher

        // 装视图（首次 mount / 版本校验）
        function makeView(list) {
          if (dead) return null
          if (!window.__ccvUiView) { fail('视图模块没挂到 window'); return null }
          var gotVer = window.__ccvUiView && window.__ccvUiView.VIEW_VERSION
          if (gotVer !== EXPECT_VIEW_VERSION) {
            fail('视图代码版本不符：期望 ' + EXPECT_VIEW_VERSION + '，实际 ' + gotVer + '。请 Ctrl+Shift+R 强制刷新')
            return null
          }
          try { if (view && view.destroy) view.destroy() } catch (_) {}
          view = window.__ccvUiView.mount(host, { docs: (list || []).slice(), onSave: onSave })
          ctl.current.view = view
          ctl.current.docs = (list || []).slice()
          return view
        }
        // 有文档：首次 mount，之后一律 refresh（保当前文档索引，不跳回第一篇）
        function showDocs(list) {
          docs = (list || []).slice()
          ctl.current.docs = docs
          if (!docs.length) { renderEmpty(); return }
          upd({ phase: 'ready', msg: '', emptyKind: '', emptyDoc: '' })
          if (view && typeof view.refresh === 'function') {
            try { view.refresh(docs); return } catch (e) {
              ccvLog('[ui话布] 视图 refresh 失败，退回重挂：' + (e && e.message))
            }
          }
          makeView(docs)
        }
        // 没文档 / 这篇没块：两种空态分开（P0-4）
        function renderEmpty() {
          var noBlocks = null
          for (var i = 0; i < (ctl.current.allDocs || []).length; i++) {
            var d = ctl.current.allDocs[i]
            if (d && d.hasUi === false) { noBlocks = d; break }
          }
          upd({
            phase: 'empty',
            emptyKind: (ctl.current.allDocs || []).length ? 'no-blocks' : 'no-docs',
            emptyDoc: noBlocks ? (noBlocks.name || noBlocks.path || '') : '',
            msg: '',
          })
          try { if (view && view.destroy) view.destroy() } catch (_) {}
          view = null
          ctl.current.view = null
          try { host.innerHTML = '' } catch (_) {}
        }
        function loadList(opts) {
          return fetchAllDocs().then(function (list) {
            if (dead) return list
            ctl.current.allDocs = list.slice()
            seedDocRev(list)                     // B-08：首屏就把 rev 记下来，第一次保存就带 baseRev
            var onlyUi = []
            for (var i = 0; i < list.length; i++) {
              if (list[i] && list[i].hasUi !== false) onlyUi.push(list[i])
            }
            watcher.seed(list)
            showDocs(onlyUi)
            watcher.start()
            return list
          })
        }
        ctl.current.reload = loadList
        ctl.current.remount = function (list) {
          if (dead) return
          try { if (view && view.destroy) view.destroy() } catch (_) {}
          view = null
          makeView(list)
        }

        Promise.all([
          loadModule('/api/canvas/ui/ui-canvas.js'),
          loadModule('/api/canvas/ui/ui-view.js'),
        ]).then(function (arr) {
          if (dead) return
          try { (0, eval)(arr[0]); (0, eval)(arr[1]) } catch (e) { return fail('模块执行失败：' + e.message) }
          if (!window.__ccvUiView) return fail('视图模块没挂到 window')
          return loadList()
        }).catch(function (e) { fail(e && e.message) })

        return function () {
          dead = true
          ctl.current.alive = false
          ctl.current.remount = null
          ctl.current.reload = null
          try { q.dispose() } catch (_) {}
          try { guard.off() } catch (_) {}
          try { watcher.stop() } catch (_) {}
          try { if (ctl.current.toastTimer) clearTimeout(ctl.current.toastTimer) } catch (_) {}
          try { if (view && view.destroy) view.destroy() } catch (_) {}
        }
      }, [])

      // ── 渲染小件（全部内联样式；不用 ui-view 的 class，避免动别人的 CSS）──
      var MINI_BTN = {
        flex: '0 0 auto', height: '20px', padding: '0 7px', borderRadius: '5px', cursor: 'pointer',
        border: '1px solid rgba(127,127,127,.4)', background: 'transparent',
        color: 'inherit', font: '11px/1 system-ui,sans-serif',
      }
      var MINI_BTN_DANGER = Object.assign({}, MINI_BTN, { color: '#b91c1c', borderColor: 'rgba(185,28,28,.55)' })
      var STRIP = {
        flex: 'none', display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 10px',
        borderBottom: '1px solid rgba(127,127,127,.2)', color: 'var(--dsw-alias-label-secondary,#6b7280)',
        font: '11px/1.5 system-ui,sans-serif', background: 'transparent',
      }

      function renderStatusBar() {
        var s = state.save || { status: 'saved', unsaved: 0, error: '', savedAt: 0 }
        var kind = s.status
        var color = '#1a7f37'
        var text = s.savedAt ? ('已保存 ✓ ' + ccvUiClock(s.savedAt)) : '就绪'
        if (kind === 'saving') { color = '#b45309'; text = '保存中…' }
        else if (kind === 'dirty') { color = '#b45309'; text = '编辑中 · 未保存 ● ' + s.unsaved + ' 处' }
        else if (kind === 'error') { color = '#b91c1c'; text = '保存失败 · 未保存 ● ' + s.unsaved + ' 处' }
        else if (kind === 'conflict') { color = '#b91c1c'; text = '有冲突待处理 · 未保存 ● ' + s.unsaved + ' 处' }
        var dot = h('span', {
          style: {
            flex: '0 0 auto', width: '7px', height: '7px', borderRadius: '50%',
            background: color, display: 'inline-block',
          },
        })
        var row = h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 } },
          dot,
          h('span', {
            style: {
              flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis',
              whiteSpace: 'nowrap', color: color,
            },
          }, text),
          state.toast ? h('span', {
            style: { flex: '0 0 auto', color: '#1a7f37', maxWidth: '220px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          }, state.toast) : null,
          h('button', {
            type: 'button', title: '列出宿主备份（.ui-save-backup），可恢复', onClick: openBackups, style: MINI_BTN,
          }, '版本'),
          h('button', {
            type: 'button', title: '立刻检查磁盘上的外部改动', onClick: checkNow, style: MINI_BTN,
          }, '检查更新')
        )
        if (kind !== 'error') return h('div', { style: STRIP }, row)
        // 失败：常驻红条（评审 C1：这里以前只有一行可能被裁掉的小字）
        return h('div', {
          style: {
            flex: 'none', padding: '4px 10px 6px', borderBottom: '2px solid rgba(220,38,38,.75)',
            background: 'rgba(220,38,38,.07)', font: '11px/1.5 system-ui,sans-serif', color: '#b91c1c',
          },
        },
          row,
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' } },
            h('span', { style: { flex: '1 1 auto', minWidth: 0, wordBreak: 'break-word' } }, s.error || '保存失败（原因未知）'),
            h('button', { type: 'button', onClick: retrySave, style: MINI_BTN_DANGER }, '重试'),
            h('button', { type: 'button', onClick: copyMyVersion, style: MINI_BTN }, '复制我的版本')
          )
        )
      }

      function renderExternalBar() {
        var e = state.external || {}
        return h('div', {
          style: {
            flex: 'none', display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 10px',
            background: 'rgba(234,179,8,.13)', borderBottom: '1px solid rgba(234,179,8,.5)',
            color: '#92400e', font: '11px/1.5 system-ui,sans-serif',
          },
        },
          h('span', { style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
            '磁盘上的文档被外部改过：' + (e.name || '当前文档') + '（rev ' + (e.rev || '?') + '）'),
          h('button', { type: 'button', onClick: reloadServer, style: MINI_BTN }, '重新载入'),
          h('button', {
            type: 'button', onClick: function () { patch({ external: null }) }, style: MINI_BTN,
          }, '先不管')
        )
      }

      function renderBackupPanel() {
        var d = state.backups
        var rows = []
        if (state.backupBusy && !d) rows.push(h('div', { key: 'loading', style: { opacity: '.7' } }, '正在读取备份…'))
        if (state.backupErr) rows.push(h('div', { key: 'err', style: { color: '#b91c1c' } }, '备份读取失败：' + state.backupErr))
        if (d && d.dir) rows.push(h('div', {
          key: 'dir',
          style: { opacity: '.65', font: '10px/1.5 ui-monospace,Consolas,monospace', wordBreak: 'break-all' },
        }, '备份目录：' + d.dir))
        var docsOut = (d && d.docs) || []
        if (d && !docsOut.length) rows.push(h('div', { key: 'none', style: { opacity: '.75' } }, '还没有备份（每次覆盖前会自动生成一份）。'))
        docsOut.forEach(function (doc, di) {
          rows.push(h('div', { key: 'doc' + di, style: { marginTop: '6px', fontWeight: 600 } }, doc.name))
          ;(doc.backups || []).forEach(function (b, bi) {
            var md = String(b.md == null ? '' : b.md)
            var lines = md ? (md.split('\n').length + ' 行') : '空'
            rows.push(h('div', {
              key: 'b' + di + '-' + bi,
              style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '1px 0' },
            },
              h('span', {
                style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
              }, (b.at || b.file) + ' · ' + ccvUiBytes(b.bytes) + ' · ' + lines),
              h('button', {
                type: 'button', style: MINI_BTN,
                onClick: function () { restoreBackup(doc.name, b) },
              }, '恢复')
            ))
          })
        })
        return h('div', {
          style: {
            flex: 'none', maxHeight: '240px', overflowY: 'auto', padding: '8px 10px',
            borderBottom: '1px solid rgba(127,127,127,.2)', background: 'rgba(127,127,127,.06)',
            font: '11px/1.6 system-ui,sans-serif',
          },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
            h('b', null, '版本 · 从备份恢复'),
            h('span', { style: { flex: '1 1 auto' } }),
            h('button', { type: 'button', onClick: openBackups, style: MINI_BTN }, '刷新'),
            h('button', { type: 'button', onClick: closeBackups, style: MINI_BTN }, '关闭')
          ),
          rows
        )
      }

      function renderEmptyCard() {
        var spec = ccvUiEmptySpec(state.emptyKind, state.emptyDoc)
        return h('div', {
          style: {
            // 空态卡片是画布**上方**的一张卡：不抢占/不替换下方那个 ui-view 宿主 div
            flex: '0 1 auto', minHeight: 0, maxHeight: '70%', overflowY: 'auto', padding: '16px',
            display: 'flex', flexDirection: 'column', gap: '10px', font: '12px/1.7 system-ui,sans-serif',
          },
        },
          h('div', { style: { fontSize: '14px', fontWeight: 600 } }, spec.title),
          h('div', { style: { opacity: '.8' } }, spec.desc),
          h('pre', {
            style: {
              margin: 0, padding: '10px 12px', background: 'rgba(127,127,127,.10)',
              borderRadius: '8px', whiteSpace: 'pre-wrap', wordBreak: 'break-all',
              font: '11px/1.6 ui-monospace,Consolas,monospace',
            },
          }, spec.code),
          h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            h('button', {
              type: 'button', onClick: insertSample,
              style: {
                height: '26px', padding: '0 12px', borderRadius: '6px', cursor: 'pointer',
                border: '1px solid rgba(59,130,246,.6)', background: 'rgba(59,130,246,.12)',
                color: 'inherit', font: '12px/1 system-ui,sans-serif', fontWeight: 600,
              },
            }, '插入示例屏'),
            h('button', {
              type: 'button', onClick: copyPrompt,
              style: Object.assign({}, MINI_BTN, { height: '26px', padding: '0 12px', font: '12px/1 system-ui,sans-serif' }),
            }, '复制给 AI 的提示词'),
            h('button', {
              type: 'button', onClick: function () { refreshList().then(function () {}, function () {}) },
              style: Object.assign({}, MINI_BTN, { height: '26px', padding: '0 12px', font: '12px/1 system-ui,sans-serif' }),
            }, '重新检查'),
            h('button', {
              type: 'button', onClick: openBackups,
              style: Object.assign({}, MINI_BTN, { height: '26px', padding: '0 12px', font: '12px/1 system-ui,sans-serif' }),
            }, '从备份恢复')
          ),
        )
      }

      function renderErrorCard() {
        return h('div', {
          style: {
            flex: 'none', padding: '16px', fontSize: '12px', color: '#e5484d', lineHeight: 1.7,
          },
        }, 'UI 话布载入失败：' + state.msg)
      }

      // 冲突提示条（红色、置顶、内联样式）—— 直接用 React 状态 + h() 渲染 ✓
      //   ⚠️ 绝不 innerHTML / textContent 覆写 React 节点（2026-10 出过整片白屏事故）
      var bar = null
      if (state.conflict) {
        var c = state.conflict
        var btn = {
          height: '26px', padding: '0 10px', borderRadius: '6px', cursor: 'pointer',
          border: '1px solid rgba(220,38,38,.5)', background: 'var(--dsw-alias-bg-layer-1,#fff)',
          color: '#b91c1c', font: '12px/1 system-ui,sans-serif',
        }
        var btnOff = Object.assign({}, btn, { opacity: '.5', cursor: 'default' })
        bar = h('div', {
          style: {
            flex: 'none', padding: '8px 12px',
            background: 'rgba(220,38,38,.07)', borderBottom: '2px solid #dc2626', color: '#b91c1c',
            font: '12px/1.6 system-ui,sans-serif',
          },
        },
          h('div', { style: { fontWeight: 600 } }, '文件已被外部修改，你的这次改动未保存'),
          h('div', { style: { opacity: '.85' } },
            '文档：' + c.name
            + (c.current && c.current.rev != null && c.current.rev !== ''
              ? ('（外部版本 rev ' + c.current.rev + '）') : '')),
          h('div', { style: { opacity: '.75', marginTop: '2px' } },
            '想保住自己这份：点「仍然覆盖」（写盘前宿主会先备份外部版本）。'),
          c.err ? h('div', { style: { marginTop: '4px' } }, c.err) : null,
          h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px' } },
            h('button', {
              type: 'button', disabled: !!c.busy, onClick: reloadExternal,
              style: c.busy ? btnOff : btn,
            }, '重载外部版本'),
            h('button', {
              type: 'button', disabled: !!c.busy, onClick: overwriteNow,
              style: c.busy ? btnOff : btn,
            }, '仍然覆盖')
          )
        )
      }
      return h('div', {
        style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', width: '100%' },
      },
        renderStatusBar(),
        state.external ? renderExternalBar() : null,
        bar,
        state.phase === 'error' ? renderErrorCard() : null,
        state.phase === 'empty' ? renderEmptyCard() : null,
        state.backupOpen ? renderBackupPanel() : null,
        // ⚠️ 这个 div 是 ui-view 的宿主，**任何 phase 都必须留在树上**。
        //   以前 error/empty 是提前 return 另一棵树 → 宿主被卸载 → box.current 指向
        //   已经从文档里摘掉的节点 → 插入示例屏后画布会是空白（2026-11-22 自查抓到的坑）。
        //   所以空态/错误态一律做成"宿主上面的卡片"，绝不替换宿主。
        h('div', {
          ref: box,
          style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', width: '100%' },
        })
      )
    }

    // ─── 功能自注册（壳只查表；卡片的 key/view 都是 'ui'）───
    ccvRegisterFeature({
      id: 'ui',
      view: CcvUiCanvasView,
      card: {
        order: 20,
        view: 'ui',
        icon: '🎨',
        title: 'UI 话布',
        desc: 'AI 生成界面 · 点选微调 · 导出 HTML',
      },
    })
