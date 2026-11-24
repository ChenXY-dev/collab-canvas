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
    //
    //  ★ 2026-11-23 「项目」（目录即项目）★
    //  宿主把 canvas-docs/ 的一级子目录当一个项目（根目录 = 默认项目 project ''），
    //  这里补界面这一半：项目下拉 + 内联新建项目 + chips 按项目过滤。
    //  两个**写盘正确性**要点（错了会静默写错文件，界面上看不出来 ✗）：
    //    · 项目内文档的 path 一律带 "项目/" 前缀（两个 概述.md 同名，ui-view 只认 d.path）
    //    · /save 与 /backups 必须带 project（不带 = 写到根目录 / 列出根目录的备份）
    //  行数/行为的回归：tools/test-ui-proj-ui.cjs（①~⑥）+ tools/test-ui-save.cjs（旧行为）。
    //
    //  ★ 2026-11-23 「重命名文档」★
    //  主人：「我想把这几个改名，没有改名功能」→ chips 上补一个悬停出现的「✎」：
    //  点 ✎ → chip 就地变输入框（预填当前名，不含 .md）→ Enter 提交 / Esc 取消 / 失焦提交。
    //  宿主接口 POST /api/canvas/ui/rename { from, to }（from/to 都是文档 path，项目内带前缀）。
    //  三个**不显眼但会坏**的点（都有 tools/test-ui-rename-ui.cjs 的行为断言）：
    //    · 当前打开的就是这篇 → 改名后不许跳走：先换 ctl.current.docs 里的 path 再刷新列表，
    //      loadList 因此在新 path 上 refresh（不然 planSelection 找不到 → 重挂 → 回第一篇 ✗）
    //    · 队列里有这篇没落盘的改动 → 先 flush 再改名（否则旧队列会把旧文件名重新写出来 ✗）
    //    · 外部探测表（rev 基线）里旧 path 要换成新 path（不然新文件的基线丢了，外部改动发现不了）
    //  为什么是"往 ui-view 的 chips 上挂件"：chips 由 lib/ui/ui-view.js 画（本组铁律不许改它），
    //  所以 ✎ / 输入框都是我们在 .uiv-chip 旁边增删自己的节点，ui-view 重建 chips 时用
    //  MutationObserver 自动补挂 —— 见 ccvUiMakeRenameChips。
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

    // ══════════════════════════════════════════════════════════════════
    //  「项目」（2026-11-23 · 目录即项目）
    //    宿主侧数据模型：canvas-docs/ 的一级子目录 = 一个项目；根目录 .md 属于默认项目（project ''）。
    //    本文件只做界面这一半（业务与写盘全在宿主 src/features/ui-canvas/）：
    //      · 项目下拉（全部项目 / 各项目 / ＋新建项目…）+ 内联新建输入（不用 window.prompt）
    //      · chips 按当前项目过滤（"全部项目"时每篇标题带项目前缀 → 同名文档分得清）
    //      · 保存 / 备份 / 外部探测一律带上当前项目 —— 不带 project 会写到根目录（= 写错文件 ✗）
    //    ⚠️ 为什么文档 path 带 "项目/" 前缀：项目里的 概述.md 与根目录的 概述.md 同名，
    //       而 ui-view 只认 d.path（onSave(path, …)）→ 不带前缀就会写错文件 / 备份串项目 ✗
    // ══════════════════════════════════════════════════════════════════
    var UI_PROJECT_ALL = ''            // '' = 全部项目（任务书口径：currentProject === '' 即全部）
    var UI_PROJECT_ROOT = ':default'   // 「未分组」（根目录）的内部值：真实项目名不许含 : → 撞不上
    var UI_PROJECT_NEW = ':new'        // 下拉里的「＋ 新建项目…」（同样不可能是真实项目名）
    var UI_PROJECT_DEFAULT_TITLE = '未分组'
    var UI_PROJECT_OVERVIEW = '概述.md'

    // 当前选择值 → 请求里的 project 参数（'' = 根目录 / 默认项目）
    //   全部项目（''）在这里也归到 ''：只有"当前明确选了某个项目"才需要这个参数
    function ccvUiProjectParam(sel) {
      if (sel === UI_PROJECT_ROOT) return ''
      if (sel === UI_PROJECT_NEW) return ''
      return String(sel == null ? '' : sel)
    }
    function ccvUiDocPath(project, name) {
      var p = String(project == null ? '' : project)
      var n = String(name == null ? '' : name)
      return p ? (p + '/' + n) : n
    }
    function ccvUiSplitDocPath(path) {
      var s = String(path == null ? '' : path)
      var i = s.indexOf('/')
      if (i <= 0) return { project: '', name: s }
      return { project: s.slice(0, i), name: s.slice(i + 1) }
    }
    // 项目显示名：根目录那组叫「未分组」；其余用 /projects 给的 title（= 目录名）
    function ccvUiProjectTitle(name, projects) {
      var n = String(name == null ? '' : name)
      if (!n) return UI_PROJECT_DEFAULT_TITLE
      var list = projects || []
      for (var i = 0; i < list.length; i++) {
        if (list[i] && String(list[i].name == null ? '' : list[i].name) === n) {
          return String(list[i].title || n)
        }
      }
      return n
    }
    // 下拉选项：全部项目（默认）→ 每个项目（title + 文档数）→ ＋ 新建项目…
    //   纯数据（不碰 React）：tools/test-ui-proj-ui.cjs ① 直接钉它
    function ccvUiProjectOptions(projects, sel) {
      var cur = (sel == null ? UI_PROJECT_ALL : String(sel))
      var list = []
      var hasDefault = false
      ;(projects || []).forEach(function (p) {
        if (!p) return
        if (String(p.name == null ? '' : p.name) === '') hasDefault = true
        list.push(p)
      })
      // 接口挂了 / 空清单时至少给「默认项目」——不能让下拉变成一个空盒子
      if (!hasDefault) list.unshift({ name: '', title: UI_PROJECT_DEFAULT_TITLE, count: 0 })
      var out = [{ value: UI_PROJECT_ALL, label: '全部项目', count: null, selected: cur === UI_PROJECT_ALL }]
      list.forEach(function (p) {
        var name = String(p.name == null ? '' : p.name)
        var val = (name === '') ? UI_PROJECT_ROOT : name
        var cnt = Number(p.count || 0) || 0
        out.push({
          value: val,
          // 不显示篇数：宿主 count 统计所有 .md（含没有 ui 块的），与 chips 条目对不上 → 容易误会
          // 根目录那组一律叫「未分组」（宿主 title 还叫「默认项目」，别让它盖掉）
          label: (name === '' ? UI_PROJECT_DEFAULT_TITLE : String(p.title || name || UI_PROJECT_DEFAULT_TITLE)),
          count: cnt,
          hasUi: !!p.hasUi,
          selected: cur === val,
        })
      })
      out.push({ value: UI_PROJECT_NEW, label: '＋ 新建项目…', count: null, selected: false })
      return out
    }
    // 交给 ui-view 的文档 = 「当前项目」范围内的文档（chips 就是按这个列表画的）
    //   全部项目：默认项目 + 各项目，标题加「项目名 · 」前缀（否则两个 概述.md 分不清）
    //   某个项目：只留这个项目的文档，标题原样（前缀只在全部模式有用）
    function ccvUiProjectDocs(docs, sel, projects) {
      var all = (sel === UI_PROJECT_ALL)
      var want = ccvUiProjectParam(sel)
      var out = []
      ;(docs || []).forEach(function (d) {
        if (!d) return
        var proj = String(d.project == null ? '' : d.project)
        if (!all && proj !== want) return
        var title = String(d.title || d.name || '')
        // 只有真实项目才加前缀；默认项目（根目录）的文档标题原样 —— 否则每篇都顶着
        // 「默认项目 ·」看起来像"每篇文档各自是一个项目" ✗（主人 2026-11-23 指出）
        if (all && proj) title = ccvUiProjectTitle(proj, projects) + ' · ' + title
        out.push(Object.assign({}, d, { title: title }))
      })
      return out
    }
    // 宿主 /docs 的一条 → 客户端文档（path 唯一 = 保存 / 备份 / 外部探测的 key）
    function ccvUiDocFromHost(x) {
      var raw = x || {}
      var name = String(raw.name || raw.title || '')
      var project = String(raw.project == null ? '' : raw.project)
      var md = String(raw.md == null ? '' : raw.md)
      var hasUi = (typeof raw.hasUi === 'boolean') ? raw.hasUi : (md.indexOf('```ui') >= 0)
      var path = ccvUiDocPath(project, name)
      return {
        id: path,
        path: path,
        name: name,
        project: project,
        title: raw.title || name.replace(/\.md$/i, ''),
        md: md,
        rev: raw.rev,
        hasUi: hasUi,
      }
    }
    // 从视图**实际渲染出来的** chips 读"当前选中文档"。
    //   为什么读 DOM：ui-view 对外只有 refresh()/undo()/…，没有"当前是哪篇"的接口，
    //   而它按**索引**记当前文档 → 列表一变（新增/删除）索引就指到别的文档上 ✗
    //   读不到（首帧 / 测试里没有真 DOM）就返回 ''，调用方一律退化成"按索引 refresh"的旧行为。
    function ccvUiSelectedChipIndex(host) {
      try {
        if (!host || typeof host.querySelectorAll !== 'function') return -1
        var chips = host.querySelectorAll('.uiv-chip') || []
        for (var i = 0; i < chips.length; i++) {
          var c = chips[i]
          var v = (c && typeof c.getAttribute === 'function') ? c.getAttribute('aria-selected') : ''
          if (v === 'true') return i
        }
      } catch (_) {}
      return -1
    }
    function ccvUiReadSelectedPath(host, docs) {
      var i = ccvUiSelectedChipIndex(host)
      if (i < 0) return ''
      var d = (docs || [])[i]
      return d ? String(d.path || d.id || '') : ''
    }
    // 把选中文档放回原来的索引位（其余文档保持相对顺序）
    function ccvUiPinSelected(docs, path, idx) {
      var list = (docs || []).slice()
      var want = String(path == null ? '' : path)
      if (!list.length) return list
      var from = -1
      for (var i = 0; i < list.length; i++) {
        if (list[i] && String(list[i].path || list[i].id || '') === want) { from = i; break }
      }
      if (from < 0) return list
      var to = Number(idx)
      if (!isFinite(to)) return list
      to = Math.max(0, Math.min(Math.floor(to), list.length - 1))
      if (from === to) return list
      var item = list.splice(from, 1)[0]
      list.splice(to, 0, item)
      return list
    }
    // 列表刷新后"选中谁"的决策（纯逻辑；组件只负责执行）
    //   返回 { mode:'refresh'|'remount'|'empty', docs, idx }
    //     refresh = 索引还有效 → view.refresh()（保住撤销栈/滚动位置）
    //     remount = 选中文档没了 / 索引越界 → 重挂 → 落在第一篇（任务书 ④）
    //     empty   = 没有文档（走空态卡片）
    function ccvUiPlanSelection(next, prevSel, prevIdx) {
      var list = (next || []).slice()
      if (!list.length) return { mode: 'empty', docs: list, idx: -1 }
      var want = String(prevSel == null ? '' : prevSel)
      if (!want) return { mode: 'refresh', docs: list, idx: -1 }
      var at = -1
      for (var i = 0; i < list.length; i++) {
        if (list[i] && String(list[i].path || list[i].id || '') === want) { at = i; break }
      }
      if (at < 0) return { mode: 'remount', docs: list, idx: 0 }
      var idx = Number(prevIdx)
      if (!isFinite(idx) || idx < 0) return { mode: 'refresh', docs: list, idx: -1 }
      idx = Math.floor(idx)
      if (idx > list.length - 1) return { mode: 'remount', docs: list, idx: 0 }
      return { mode: 'refresh', docs: ccvUiPinSelected(list, want, idx), idx: idx }
    }
    // 新建项目（POST /api/canvas/ui/project { name }）
    //   成功 → { ok:true, project, doc:'<项目>/概述.md' }
    //   重名 409 / 非法名 400 → { ok:false, error: 宿主原文 }（就地红字，**不切换**）
    function ccvUiMakeProjectActions(o) {
      o = o || {}
      function finish(done, r) {
        try { if (typeof done === 'function') done(r.ok ? null : r, r) } catch (_) {}
        return r
      }
      function create(input, done) {
        var name = String(input == null ? '' : input).trim()
        if (!name) return finish(done, { ok: false, status: 0, error: '项目名不能为空' })
        if (typeof o.post !== 'function') {
          return finish(done, { ok: false, status: 0, error: '没有新建项目的通道' })
        }
        return Promise.resolve().then(function () {
          return o.post(name)
        }).then(function (out) {
          var res = (out && out.json) || {}
          var status = (out && out.status) || 0
          if (res.ok === true && res.project) {
            var p = String(res.project)
            return finish(done, {
              ok: true, status: status, project: p,
              // 新建项目只建目录 → doc 为 null（没有文档可开，交给空态）
              doc: res.doc ? String(res.doc) : null,
            })
          }
          // 409/400 是**用户能改**的问题（重名/名字不合法）→ 原样显示宿主的中文说明
          var raw = res.error
          var msg = (raw && (status === 409 || status === 400))
            ? String(raw)
            : ccvUiFriendlyError(raw || ('新建项目失败（HTTP ' + status + '）'))
          return finish(done, { ok: false, status: status, error: msg })
        }, function (e) {
          // 走动网络错误时 ccvUiFriendlyError 说的是"改动还没存到磁盘"——这里不是保存，
          // 换成"新建项目没成功"，不把两件事混成一句话 ✗
          var s = ccvUiFriendlyError(e)
          if (s.indexOf('改动还没存到磁盘') >= 0) s = '网络断了，新建项目没成功（恢复后再点一次「创建」）'
          return finish(done, { ok: false, status: 0, error: s })
        })
      }
      return { create: create }
    }

    // ══════════════════════════════════════════════════════════════════
    //  「重命名文档」（2026-11-23）
    //    宿主契约：POST /api/canvas/ui/rename { from, to }
    //      200 { ok:true, from, to, path, rev }；404 文档不存在；409 同名已存在；400 非法名/跨项目
    //    from / to 都是**文档 path**（项目内带 "项目/" 前缀）——与保存、备份、外部探测同一个 key。
    //    客户端先校验一次（任务书 3）：空 / 路径分隔符 / Windows 非法字符 / 首尾点。
    //      宿主一定也会拒，但来回一趟要 1 秒、输入框早已失焦 → 就地提示更快也更好懂。
    //    ⚠️ 名字里的 `.` 只挡**开头/结尾**：`方案 v1.2` 是合法文件名（Windows 也允许中间点），
    //       一律禁点只会把人逼回"改名失败但不知道为什么"（以 `.` 开头是隐藏文件，必须挡）。
    //    行为回归：tools/test-ui-rename-ui.cjs（①~⑧）。
    // ══════════════════════════════════════════════════════════════════
    var UI_RENAME_BAD_CHARS = '/\\:*?"<>|'
    function ccvUiRenameValidate(input) {
      var name = String(input == null ? '' : input).trim()
      if (!name) return { ok: false, error: '名字不能为空' }
      // 用户把 .md 一起打进来也认（不重复补后缀）
      if (/\.md$/i.test(name)) name = name.replace(/\.md$/i, '').trim()
      if (!name) return { ok: false, error: '名字不能只有 .md 后缀' }
      if (name === '.' || name === '..') return { ok: false, error: '名字不能是「.」或「..」' }
      for (var i = 0; i < name.length; i++) {
        var ch = name.charAt(i)
        if (UI_RENAME_BAD_CHARS.indexOf(ch) >= 0) {
          return { ok: false, error: '名字里不能有 ' + ch + '（/ \\ : * ? " < > | 都不行）' }
        }
        if (ch.charCodeAt(0) < 32) return { ok: false, error: '名字里不能有控制字符' }
      }
      if (name.charAt(0) === '.') return { ok: false, error: '名字不能以 . 开头' }
      if (name.charAt(name.length - 1) === '.') return { ok: false, error: '名字不能以 . 结尾' }
      if (name.length > 120) return { ok: false, error: '名字太长了（最多 120 个字符）' }
      return { ok: true, name: name, file: name + '.md', error: '' }
    }
    // from path + 用户输入 → 宿主 body
    //   to 必须与 from 同目录（宿主：跨项目移动一律 400）→ 项目前缀原样带过去
    function ccvUiRenamePlan(fromPath, input) {
      var from = String(fromPath == null ? '' : fromPath)
      if (!from) return { ok: false, error: '不知道要改哪一篇（先刷新列表再试）' }
      var v = ccvUiRenameValidate(input)
      if (v.ok !== true) return v
      var parts = ccvUiSplitDocPath(from)
      var to = ccvUiDocPath(parts.project, v.file)
      if (to === from) return { ok: false, error: '新名字和现在一样', same: true }
      return {
        ok: true, from: from, to: to, project: parts.project,
        name: v.file, base: v.name, error: '',
      }
    }
    // 重命名动作（依赖注入 → 测试不碰网络即可驱动）
    //   o.post(from, to) → Promise<{ status, json }>
    //   o.flush(from)    → Promise<{ idle:true } | { blocked:true, error }>：先落盘再改名（任务书 5）
    function ccvUiMakeRenameActions(o) {
      o = o || {}
      function finish(done, r) {
        try { if (typeof done === 'function') done(r.ok ? null : r, r) } catch (_) {}
        return r
      }
      function errText(status, res) {
        var raw = (res && res.error) ? String(res.error) : ''
        // 400/404/409 是**用户能理解/能改**的问题（名字不合法 / 文档没了 / 重名）→ 原样显示宿主中文
        if (status === 400 || status === 404 || status === 409) {
          if (raw) return raw
          if (status === 404) return '这篇文档已经不在磁盘上了（可能被删掉/改名），先刷新列表'
          if (status === 409) return '同名文档已存在，换一个名字'
          return '这个名字不能用（含 / \\ : * ? " < > | 或以 . 开头/结尾）'
        }
        return ccvUiFriendlyError(raw || ('改名失败（HTTP ' + status + '）'))
      }
      function rename(fromPath, input, done) {
        var plan = ccvUiRenamePlan(fromPath, input)
        if (plan.ok !== true) return Promise.resolve(finish(done, plan))
        if (typeof o.post !== 'function') {
          return Promise.resolve(finish(done, { ok: false, status: 0, error: '没有重命名的通道' }))
        }
        return Promise.resolve().then(function () {
          // 先把这篇没落盘的改动写完：改名后队列仍按旧 path 发 → 会把旧文件重新写出来 ✗
          return (typeof o.flush === 'function') ? o.flush(plan.from) : null
        }).then(function (f) {
          if (f && f.blocked) {
            return finish(done, {
              ok: false, status: 0,
              error: f.error || '这篇文章还有改动没存住，先重试保存再改名',
            })
          }
          return Promise.resolve(o.post(plan.from, plan.to)).then(function (out) {
            var res = (out && out.json) || {}
            var status = (out && out.status) || 0
            if (status >= 200 && status < 300 && res.ok !== false) {
              // 宿主回的 to/path/rev 才是准的；旧宿主没回全就退回客户端算出来的
              return finish(done, {
                ok: true, status: status,
                from: String(res.from || plan.from),
                to: String(res.to || plan.to),
                path: String(res.path || res.to || plan.to),
                rev: (res.rev == null ? null : res.rev),
              })
            }
            return finish(done, { ok: false, status: status, error: errText(status, res) })
          }, function (e) {
            // 断网：别把"改动还没存到磁盘"贴到改名这件事上（那是保存的文案）
            var s = ccvUiFriendlyError(e)
            if (s.indexOf('改动还没存到磁盘') >= 0) s = '网络断了，改名没成功（恢复后再试一次）'
            return finish(done, { ok: false, status: 0, error: s })
          })
        })
      }
      return { rename: rename, validate: ccvUiRenameValidate, plan: ccvUiRenamePlan }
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
      // whenIdle() 的等待者：重命名前"先 flush 再改名"靠它等"真的落盘了"（任务书 5）
      var idleWaiters = []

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
      // 队列空 = 没有待发（inflight 也算"没完"）；failed 不算：它已经失败了，不会再自己发
      function idleNow() { return !inflight && !order.length }
      function settleIdle() {
        if (!idleNow()) return
        var ws = idleWaiters
        idleWaiters = []
        for (var i = 0; i < ws.length; i++) { try { ws[i](null) } catch (_) {} }
      }
      function emit() {
        try { if (o.onState) o.onState(state()) } catch (_) {}
        settleIdle()
      }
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
      // 这篇有没有尚未落盘的改动（重命名前决定到底要不要先 flush）
      function pendingFor(name) {
        name = String(name || '')
        if (!name) return false
        if (inflight && inflight.name === name) return true
        return !!entries[name]
      }
      // 等到"队列里所有改动都发完"（含正在飞的那一个）。超时 → { idle:false }，
      //   调用方据此**不改名**（宁可让用户等一下，也不要在改动没落盘时改掉文件名 ✗）
      function whenIdle(ms) {
        if (idleNow()) return Promise.resolve({ idle: true })
        return new Promise(function (resolve) {
          var done = false
          var timerId = null
          function fin(v) {
            if (done) return
            done = true
            if (timerId != null) { try { clrT(timerId) } catch (_) {} }
            resolve(v)
          }
          idleWaiters.push(function () { fin({ idle: true }) })
          var wait = (ms == null) ? (UI_SAVE_TIMEOUT_MS + 1000) : Number(ms)
          if (isFinite(wait) && wait > 0) {
            timerId = setT(function () { timerId = null; fin({ idle: false }) }, wait)
          }
        })
      }
      // 改名成功后把队列里的旧路径换成新路径：
      //   否则「重试」或下一次编辑会把改动写回**旧文件名** → 旧文件被重新创建出来 ✗
      function rekey(from, to) {
        from = String(from || '')
        to = String(to || '')
        if (!from || !to || from === to) return false
        var moved = false
        if (inflight && inflight.name === from) { inflight.name = to; moved = true }
        if (entries[from]) {
          var e = entries[from]
          delete entries[from]
          e.name = to
          if (entries[to]) {
            // 极端时序：新名字上居然已有待发改动 → 合并（内容取最新，改动数相加，别丢 done）
            var prev = entries[to]
            prev.md = e.md
            prev.changes += (e.changes || 1)
            prev.waiters = (prev.waiters || []).concat(e.waiters || [])
            order = order.filter(function (x) { return x !== from })
          } else {
            entries[to] = e
            order = order.map(function (x) { return x === from ? to : x })
          }
          moved = true
        } else if (order.indexOf(from) >= 0) {
          order = order.map(function (x) { return x === from ? to : x })
          moved = true
        }
        if (failed && failed.name === from) { failed.name = to; moved = true }
        if (moved) emit()
        return moved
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
        pendingFor: pendingFor, whenIdle: whenIdle, rekey: rekey,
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
          // path 优先：项目内文档的 name 只是文件名，两个项目都有 概述.md 时会互相覆盖 ✗
          note(d.path || d.name, d.rev)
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
            var n = String(d.path || d.name || '')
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
      // 重命名后把基线从旧 path 搬到新 path（任务书 5）
      //   不搬的后果：旧 key 消失（不报，正常）+ 新 key 首次出现（也算"新文档"，不报）
      //   —— 看着没事，但基线丢了：新文件之后被外部改一次，就再也发现不了（或误报一次）
      function rename(from, to, rev) {
        from = String(from || '')
        to = String(to || '')
        if (!from || !to || from === to) return false
        var has = (from in known)
        var base = has ? known[from] : null
        if (rev != null && rev !== '') base = String(rev)
        if (!has && base == null) return false
        known[to] = base
        if (has) delete known[from]
        return true
      }
      return {
        note: note, seed: seed, check: check, start: start, stop: stop, rename: rename,
        intervalMs: intervalMs,
        known: function () {
          var c = {}
          for (var k in known) c[k] = known[k]
          return c
        },
      }
    }

    // ══════════════════════════════════════════════════════════════════
    //  chips 上的改名入口（2026-11-23）
    //    为什么是"往 ui-view 的 DOM 上挂附件"而不是直接改渲染：
    //      chips 由 lib/ui/ui-view.js 画（本组铁律：一行都不改它），它也没有 onRename 之类的口子
    //      → 只能在 .uiv-chip 上挂一个 ✎。挂件只增删**我们自己的**节点，绝不动 chip 的文本/属性。
    //    ui-view 每次 renderAll 都会 chips.innerHTML='' 重建（点文档、改字段都会重建）→
    //      用 MutationObserver 盯着宿主：一变就补挂（幂等：已挂过的不再挂，不会自己触发自己）。
    //    编辑中：chip 隐藏、原位插输入框（预填当前名，不带 .md）；
    //      Enter 提交 / Esc 取消 / 失焦提交（值没变 = 取消，不发请求）。
    //    失败：收起输入框、chip 恢复原名 + 就地红字（宿主 400/409/404 原文）。
    //    为什么输入框是 chip 的**兄弟节点**：<button> 里嵌 <input> 是非法 HTML，
    //      而且点输入框会冒泡到 chip 的 click → 悄悄切到别的文档 ✗
    // ══════════════════════════════════════════════════════════════════
    function ccvUiMakeRenameChips(o) {
      o = o || {}
      var host = o.host || null
      var docsNow = (typeof o.docs === 'function') ? o.docs : function () { return o.docs || [] }
      var createEl = o.createElement || function (tag) { return document.createElement(tag) }
      var setT = o.setTimeout || function (fn, ms) { return setTimeout(fn, ms) }
      var editing = null        // { chip, input, err, busy, display }：同一时刻只开一个
      var mo = null
      var started = false
      var queued = false

      function chipsNow() {
        var out = []
        try {
          if (!host || typeof host.querySelectorAll !== 'function') return out
          var list = host.querySelectorAll('.uiv-chip') || []
          for (var i = 0; i < list.length; i++) if (list[i]) out.push(list[i])
        } catch (_) {}
        return out
      }
      function chipIndex(chip) {
        var chips = chipsNow()
        for (var i = 0; i < chips.length; i++) if (chips[i] === chip) return i
        return -1
      }
      function docAt(i) { var list = docsNow() || []; return list[i] || null }
      function docForChip(chip) {
        var i = chipIndex(chip)
        return i < 0 ? null : docAt(i)
      }
      // chip 上显示的当前名字（去目录、去 .md）
      function baseName(doc) {
        var s = String((doc && (doc.name || doc.path || doc.id)) || '')
        var i = s.lastIndexOf('/')
        if (i >= 0) s = s.slice(i + 1)
        return s.replace(/\.md$/i, '')
      }
      function detach(el) {
        try { if (el && el.parentNode) el.parentNode.removeChild(el) } catch (_) {}
      }
      function makeBtn() {
        var b = createEl('span')
        try {
          b.setAttribute('data-ccv-ui-rename', '1')
          b.setAttribute('role', 'button')
          b.setAttribute('title', '重命名这篇文档（Enter 确认 / Esc 取消）')
        } catch (_) {}
        b.textContent = '✎'
        // 默认藏起来：鼠标移到 chip 上才出现（任务书 1）
        try {
          b.style.cssText = 'opacity:0;margin-left:5px;padding:0 2px;font-size:11px;line-height:1;cursor:pointer;'
        } catch (_) {}
        return b
      }
      function attach(chip) {
        try {
          if (chip.getAttribute && chip.getAttribute('data-ccv-ui-rename-deco') === '1') return false
        } catch (_) {}
        var btn = makeBtn()
        try { if (chip.setAttribute) chip.setAttribute('data-ccv-ui-rename-deco', '1') } catch (_) {}
        function show() { try { btn.style.opacity = '1' } catch (_) {} }
        function hide() {
          try {
            if (editing && editing.chip === chip) return
            btn.style.opacity = '0'
          } catch (_) {}
        }
        try {
          if (chip.addEventListener) {
            chip.addEventListener('mouseenter', show)
            chip.addEventListener('mouseleave', hide)
            chip.addEventListener('focusin', show)
          }
        } catch (_) {}
        try {
          if (btn.addEventListener) {
            // 点 ✎ 不能顺带"切换文档"：chip 自己的 click 会换篇 → 必须挡住冒泡
            btn.addEventListener('mousedown', function (e) {
              try { if (e && e.stopPropagation) e.stopPropagation() } catch (_) {}
            })
            btn.addEventListener('click', function (e) {
              try { if (e && e.preventDefault) e.preventDefault() } catch (_) {}
              try { if (e && e.stopPropagation) e.stopPropagation() } catch (_) {}
              startEdit(chip)
            })
          }
        } catch (_) {}
        try { if (chip.appendChild) chip.appendChild(btn) } catch (_) {}
        return true
      }
      function decorate() {
        var chips = chipsNow()
        for (var i = 0; i < chips.length; i++) {
          // 老测试/异常 DOM 里 chip 可能只是个鸭子类型对象 → 挂不上就算了，不许整块面板炸掉
          try { attach(chips[i]) } catch (_) {}
        }
        return chips.length
      }
      function setErr(msg) {
        try { if (editing && editing.err) editing.err.textContent = msg ? String(msg) : '' } catch (_) {}
      }
      function cancel() {
        var e = editing
        editing = null
        if (!e) return false
        detach(e.input)
        detach(e.err)
        try { if (e.chip) e.chip.style.display = e.display } catch (_) {}
        return true
      }
      // 宿主拒绝（409/400/404）：**收起输入框、chip 恢复原名**，红字留在原地（任务书 2）
      //   为什么不把输入框留着让人改：宿主说的是"这个名字别人占了"，名字本身要重新想，
      //   留着输入框反而挡住 chips；红字 + toast 一样能说清楚（再点一次 ✎ 就能重试）。
      function failEditing(msg) {
        var e = editing
        editing = null
        if (!e) return false
        detach(e.input)
        try { if (e.chip) e.chip.style.display = e.display } catch (_) {}
        try { if (e.err) e.err.textContent = msg ? String(msg) : '改名失败' } catch (_) {}
        // err 节点留着（就地红字）；ui-view 下一次重建 chips 时自然清掉
        return true
      }
      function changed(raw, base) {
        return String(raw == null ? '' : raw).trim() !== String(base == null ? '' : base)
      }
      function startEdit(chip) {
        try { if (editing) cancel() } catch (_) {}
        var idx = chipIndex(chip)
        if (idx < 0) return false
        var doc = docAt(idx)
        var parent = chip.parentNode
        if (!doc || !parent || typeof parent.insertBefore !== 'function') return false
        // 上一轮失败留下的红字先清掉（同一行里不该堆两条）
        try {
          var stale = (typeof parent.querySelectorAll === 'function')
            ? (parent.querySelectorAll('[data-ccv-ui-rename-err]') || []) : []
          for (var si = 0; si < stale.length; si++) detach(stale[si])
        } catch (_) {}
        var input = createEl('input')
        try {
          input.setAttribute('type', 'text')
          input.setAttribute('data-ccv-ui-rename-input', '1')
          input.setAttribute('title', '新名字（不含 .md）· Enter 确认 / Esc 取消')
        } catch (_) {}
        input.value = baseName(doc)
        try {
          input.style.cssText = 'flex:0 0 auto;width:132px;height:24px;padding:0 6px;border-radius:6px;'
            + 'border:1px solid rgba(127,127,127,.55);background:transparent;color:inherit;'
            + 'font:12px/1 system-ui,sans-serif;'
        } catch (_) {}
        var err = createEl('span')
        try { err.setAttribute('data-ccv-ui-rename-err', '1') } catch (_) {}
        try {
          err.style.cssText = 'flex:0 0 auto;max-width:240px;color:#b91c1c;'
            + 'font:11px/1.4 system-ui,sans-serif;'
        } catch (_) {}
        var display = ''
        try { display = String(chip.style.display == null ? '' : chip.style.display) } catch (_) {}
        editing = { chip: chip, input: input, err: err, busy: false, display: display }
        try { parent.insertBefore(input, chip) } catch (_) {}
        try { parent.insertBefore(err, chip) } catch (_) {}
        try { chip.style.display = 'none' } catch (_) {}
        try {
          input.addEventListener('keydown', function (e) {
            var k = e && e.key
            if (k === 'Enter') {
              try { if (e.preventDefault) e.preventDefault() } catch (_) {}
              try { if (e.stopPropagation) e.stopPropagation() } catch (_) {}
              submit()
            } else if (k === 'Escape') {
              try { if (e.preventDefault) e.preventDefault() } catch (_) {}
              try { if (e.stopPropagation) e.stopPropagation() } catch (_) {}
              cancel()
            }
          })
          input.addEventListener('blur', function () {
            if (!editing || editing.input !== input || editing.busy) return
            // 值没变 = 只是点开又点走 → 不发请求（任务书 1）
            if (!changed(input.value, baseName(docForChip(chip)))) { cancel(); return }
            submit()
          })
        } catch (_) {}
        try { if (input.focus) input.focus() } catch (_) {}
        try { if (input.select) input.select() } catch (_) {}
        return true
      }
      function submit() {
        var e = editing
        if (!e || e.busy) return Promise.resolve(null)
        var raw = String(e.input.value == null ? '' : e.input.value)
        if (!changed(raw, baseName(docForChip(e.chip)))) {
          cancel()
          return Promise.resolve({ ok: false, cancelled: true })
        }
        // 客户端先挡一次：非法名不发请求（任务书 3）
        var v = (typeof o.validate === 'function') ? o.validate(raw) : { ok: true }
        if (v && v.ok !== true) {
          setErr((v && v.error) || '这个名字不能用')
          return Promise.resolve({ ok: false, error: (v && v.error) || '这个名字不能用' })
        }
        var idx = chipIndex(e.chip)
        if (idx < 0) { cancel(); return Promise.resolve({ ok: false, error: '这篇文档已经不在列表里了' }) }
        e.busy = true
        setErr('')
        return Promise.resolve(
          (typeof o.onSubmit === 'function') ? o.onSubmit(idx, raw) : null
        ).then(function (r) {
          if (!editing || editing !== e) return r        // 期间列表已重建 → 挂件已收干净
          if (r && r.ok === true) { cancel(); return r }
          // 失败：chip 恢复原名 + 就地红字显示宿主原文（409/400/404 由 actions 原样透出）
          e.busy = false
          failEditing((r && r.error) || '改名失败')
          return r
        }, function (err) {
          if (!editing || editing !== e) return null
          e.busy = false
          failEditing(ccvUiFriendlyError(err))
          return null
        })
      }
      // ui-view 重建 chips 会把输入框一起冲掉 → 发现 chip 已不在树上就收状态（不留孤儿输入框）
      function sync() {
        if (editing) {
          var chips = chipsNow()
          var alive = false
          for (var i = 0; i < chips.length; i++) if (chips[i] === editing.chip) { alive = true; break }
          if (!alive) cancel()
        }
        return decorate()
      }
      function start() {
        started = true
        decorate()
        try {
          var MO = o.MutationObserver || ((typeof window !== 'undefined') ? window.MutationObserver : null)
          if (MO && host) {
            mo = new MO(function () {
              if (queued) return
              queued = true
              // MutationObserver 回调里立刻改 DOM 会再触发自己 → 排到下一个任务（仍是一次批处理）
              setT(function () {
                queued = false
                if (started) sync()
              }, 0)
            })
            mo.observe(host, { childList: true, subtree: true })
          }
        } catch (_) { mo = null }
        return true
      }
      function stop() {
        started = false
        try { if (mo && mo.disconnect) mo.disconnect() } catch (_) {}
        mo = null
        cancel()
      }
      return {
        start: start, stop: stop, decorate: decorate, sync: sync,
        startEdit: startEdit, submit: submit, cancel: cancel,
        editingIndex: function () { return editing ? chipIndex(editing.chip) : -1 },
        chips: chipsNow,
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
    //   第三个参数 = 当前项目显示名（'' = 全部项目）：空态文案必须**点名项目**，
    //   否则用户不知道「插入示例屏」到底会写进哪个项目（任务书 ⑥）
    function ccvUiEmptySpec(kind, docName, projectName) {
      var noDocs = (kind === 'no-docs')
      var name = String(docName || '').trim()
      var proj = String(projectName || '').trim()
      var code = [
        '```ui',
        '{"screen":"示例屏","platform":"web","size":[400,900],"root":{"type":"col","children":[]}}',
        '```',
      ].join('\n')
      return {
        kind: noDocs ? 'no-docs' : 'no-blocks',
        title: noDocs ? '还没有任何文档' : '这篇文档还没有 ```ui 块',
        desc: noDocs
          ? ((proj ? ('「' + proj + '」项目') : 'canvas-docs/')
            + '里一个 .md 都还没有。点「插入示例屏」会在**这个项目**里自动新建一篇，写完立刻能在这里看到。')
          : ((proj ? ('「' + proj + '」项目里《' + (name || '当前文档') + '》') : ('《' + (name || '当前文档') + '》'))
            + '没有可渲染的 ```ui 块。可以插入一屏示例，也可以把提示词复制给 AI 让它按规范写。'),
        code: code,
        docName: name,
        project: proj,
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
        // 优先用 path（项目内文档是 "项目/文件名"）—— 用 name 会写回根目录（写错项目 ✗）
        var name = (t && (t.path || t.name)) || o.defaultName || '示例屏-初始.md'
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
        // 「项目」（2026-11-23）：当前选择 + 宿主清单 + 内联新建项目的输入/错误/忙碌态
        projects: [], project: UI_PROJECT_ALL,
        newProjectOpen: false, newProjectName: '', newProjectErr: '', newProjectBusy: false,
      })
      var state = st[0]
      var setState = st[1]
      var box = React.useRef(null)
      // 挂载出来的视图句柄 + 当前 docs + 队列/守卫/探测器（句柄与定时器不进 React state）
      //   ⚠️ view 不进 state：DOM 句柄进 state 只会带来无意义的 re-render ✗
      var ctl = React.useRef({
        docs: [], allDocs: [], view: null,
        q: null, guard: null, watcher: null, chips: null,
        alive: true, toastTimer: null, reload: null, remount: null,
        // 「项目」：当前项目选择 / 宿主清单 / 视图宿主节点 / 新建项目后要打开的文档
        project: UI_PROJECT_ALL, projects: [], hostEl: null, pendingOpenPath: '',
        reloadProjects: null, newProjectName: '',
        backupProject: null,   // 备份面板当前属于哪个项目（null = 还没打开过）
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
      //   2026-11-23 再加 &project=<项目>：宿主只回那个项目目录**一层**的 .md，
      //   每篇带 project 字段 → 客户端 path 拼成 "项目/文件名"（唯一，保存不会串目录）
      function fetchDocsJson(url, ms) {
        return ccvUiFetchTimeout(url, { cache: 'no-store' }, ms || 12000).then(function (r) {
          if (!r.ok) throw new Error('/api/canvas/ui/docs → HTTP ' + r.status)
          return r.json()
        }).then(function (d) {
          var arr = (d && d.docs) || []
          return arr.map(ccvUiDocFromHost)
        })
      }
      // 一个项目的文档（project = '' 即默认项目 / 根目录）
      function fetchAllDocs(opts) {
        opts = opts || {}
        var project = (opts.project == null) ? '' : String(opts.project)
        var qs = '?all=1' + (opts.meta ? '&meta=1' : '') + '&project=' + encodeURIComponent(project)
        return fetchDocsJson('/api/canvas/ui/docs' + qs)
      }
      // 项目清单（宿主：默认项目排第一）
      function fetchProjects() {
        return ccvUiFetchTimeout('/api/canvas/ui/projects', { cache: 'no-store' }, 12000).then(function (r) {
          if (!r.ok) throw new Error('/api/canvas/ui/projects → HTTP ' + r.status)
          return r.json()
        }).then(function (d) {
          var list = (d && d.ok === true && d.projects) ? d.projects : []
          return list.map(function (p) {
            var raw = p || {}
            return {
              name: String(raw.name == null ? '' : raw.name),
              title: String(raw.title || raw.name || UI_PROJECT_DEFAULT_TITLE),
              count: Number(raw.count || 0) || 0,
              hasUi: !!raw.hasUi,
            }
          })
        })
      }
      // 当前选择需要的**全部**文档：
      //   '' （全部项目）→ 默认项目 + 每个项目（按 /projects 的顺序拼，chips 顺序稳定）
      //   具体项目       → 只拉那一个（project 参数必须带上，否则读到根目录 ✗）
      function fetchScopeDocs(sel, opts) {
        opts = opts || {}
        if (sel !== UI_PROJECT_ALL) {
          return fetchAllDocs({ meta: !!opts.meta, project: ccvUiProjectParam(sel) })
        }
        var names = []
        var list = ctl.current.projects || []
        for (var i = 0; i < list.length; i++) {
          var n = String((list[i] && list[i].name) || '')
          if (names.indexOf(n) < 0) names.push(n)
        }
        if (names.indexOf('') < 0) names.unshift('')
        return Promise.all(names.map(function (nm) {
          return fetchAllDocs({ meta: !!opts.meta, project: nm })
        })).then(function (arrs) {
          var out = []
          for (var j = 0; j < arrs.length; j++) out = out.concat(arrs[j] || [])
          return out
        })
      }

      // ── 保存：POST /api/canvas/ui/save { name, md, baseRev?, project? } ──
      //   成功 → { ok:true, rev } ｜ 冲突 → 409 { ok:false, code:'conflict', current:{ rev, md } }
      //   日常改动**不走这里直接发**：先进保存队列（防抖 + 串行），见 ccvUiMakeSaveQueue。
      //   ⚠️ name 参数这里其实是**文档 path**（"项目/文件名"）：项目里的 概述.md 与根目录同名，
      //     必须拆出 project 一起发（宿主 80-http.js 按它拼目录），否则会写进根目录 ✗
      function postSave(name, md, baseRev) {
        var parts = ccvUiSplitDocPath(name)
        var body = { name: parts.name, md: md }
        if (parts.project) body.project = parts.project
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

      // ── 「项目」动作：切项目 / 新建项目（内联输入，不用 window.prompt）──
      //   切项目 = 整份文档列表换掉 → loadList() 里会按"选中文档还在不在"决定 refresh/重挂
      function selectProject(value) {
        var want = String(value == null ? '' : value)
        if (want === UI_PROJECT_NEW) { openNewProject(); return }
        if (want === ctl.current.project) return
        ctl.current.project = want
        ctl.current.pendingOpenPath = ''
        patch({ project: want, external: null })
        var loadP = ctl.current.reloadProjects
        var loadD = ctl.current.reload
        Promise.resolve(loadP ? loadP() : null).then(function () {
          return loadD ? loadD() : null
        }).then(function () {}, function (e) {
          showToast('切换项目失败：' + ccvUiFriendlyError(e))
        })
      }
      function openNewProject() {
        ctl.current.newProjectName = ''
        patch({ newProjectOpen: true, newProjectName: '', newProjectErr: '', newProjectBusy: false })
      }
      function cancelNewProject() {
        ctl.current.newProjectName = ''
        patch({ newProjectOpen: false, newProjectName: '', newProjectErr: '', newProjectBusy: false })
      }
      function onNewProjectInput(e) {
        var v = (e && e.target && e.target.value != null) ? String(e.target.value) : ''
        ctl.current.newProjectName = v
        patch({ newProjectName: v, newProjectErr: '' })
      }
      function postProject(name) {
        return ccvUiFetchTimeout('/api/canvas/ui/project', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: name }),
          cache: 'no-store',
        }, 15000).then(function (r) {
          // 409（重名）/ 400（非法名）也是 JSON → 先解出来再判，别把状态码直接贴给用户
          return r.json().catch(function () { return null }).then(function (res) {
            return { status: r.status, json: res || {} }
          })
        })
      }
      function submitNewProject() {
        var name = String(ctl.current.newProjectName == null ? '' : ctl.current.newProjectName)
        patch({ newProjectBusy: true, newProjectErr: '' })
        ccvUiMakeProjectActions({ post: postProject }).create(name).then(function (r) {
          if (!ctl.current.alive) return
          if (!r || !r.ok) {
            // 失败：就地红字，**不切换项目**（重名/非法名这里最常见，改个名再点一次就行）
            patch({ newProjectBusy: false, newProjectErr: (r && r.error) || '新建项目失败' })
            return
          }
          // 成功：自动切到新项目 → 刷新清单/列表 → 打开它的「概述」
          ctl.current.project = String(r.project)
          ctl.current.pendingOpenPath = String(r.doc || ccvUiDocPath(r.project, UI_PROJECT_OVERVIEW))
          ctl.current.newProjectName = ''
          patch({
            newProjectBusy: false, newProjectOpen: false, newProjectErr: '', newProjectName: '',
            project: ctl.current.project, external: null,
          })
          showToast('已新建项目「' + r.project + '」')
          var loadP = ctl.current.reloadProjects
          var loadD = ctl.current.reload
          Promise.resolve(loadP ? loadP() : null).then(function () {
            return loadD ? loadD() : null
          }).then(function () {}, function (e) {
            showToast('新项目的文档列表没拉到：' + ccvUiFriendlyError(e))
          })
        })
      }

      // ── 重命名（2026-11-23）：chips 悬停 ✎ → 就地输入 → POST /api/canvas/ui/rename ──
      //   三条硬要求（任务书 2/5），每条都对应一个"错了会静默坏"的点：
      //     ① 当前打开的就是这篇 → 改名后**不许跳走**：先把 ctl.current.docs 里的 path 换掉，
      //        再刷新列表 —— loadList 从 chips 读选中索引、从 docs 读 path，planSelection 就会
      //        在新 path 上 refresh（不重挂，撤销栈/滚动都还在，也不回第一篇）
      //     ② 队列里有这篇没落盘的改动 → 先 flush 再 rename（否则队列随后会把旧文件重新写出来 ✗）
      //     ③ 外部探测表把旧 path 换成新 path（不换 = 新文件基线丢了，之后的外部改动发现不了）
      function postRename(from, to) {
        return ccvUiFetchTimeout('/api/canvas/ui/rename', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // 中文 / 空格 / emoji 一律走 JSON body（只有 query 才该 encodeURIComponent）
          body: JSON.stringify({ from: from, to: to }),
          cache: 'no-store',
        }, 15000).then(function (r) {
          // 404/409/400 也是 JSON → 先解出来再判，别把状态码直接贴给用户
          return r.json().catch(function () { return null }).then(function (res) {
            return { status: r.status, json: res || {} }
          })
        })
      }
      // 先把这篇没落盘的改动写完再改名（任务书 5）
      function flushForRename(path) {
        var q = ctl.current.q
        if (!q || typeof q.whenIdle !== 'function') return Promise.resolve({ idle: true })
        if (typeof q.pendingFor === 'function' && !q.pendingFor(path)) return Promise.resolve({ idle: true })
        q.flushNow()
        return q.whenIdle(UI_SAVE_TIMEOUT_MS + 2000).then(function (r) {
          if (r && r.idle === false) {
            return { blocked: true, error: '这篇文章还有改动在保存，等它存完（或点「重试」）再改名' }
          }
          return { idle: true }
        })
      }
      // 改名成功后把本地状态一起搬过去
      //   ⚠️ 必须在 loadList **之前**：loadList 从 ctl.current.docs 读"当前是哪篇"，
      //      还是旧 path 就找不到 → 重挂 → 跳回第一篇 ✗
      function applyRenameLocal(from, to, rev) {
        var swap = function (d) {
          if (!d) return d
          var p = String(d.path || d.id || '')
          if (p !== from) return d
          var parts = ccvUiSplitDocPath(to)
          // 「全部项目」模式下标题带「项目名 · 」前缀（ccvUiProjectDocs 加的）→ 改名时保留
          var pref = ''
          var oldTitle = String(d.title || '')
          var at = oldTitle.indexOf(' · ')
          if (at >= 0) pref = oldTitle.slice(0, at + 3)
          return Object.assign({}, d, {
            id: to,
            path: to,
            name: parts.name,
            project: parts.project,
            title: pref + parts.name.replace(/\.md$/i, ''),
            rev: (rev == null || rev === '') ? d.rev : rev,
          })
        }
        ctl.current.docs = (ctl.current.docs || []).map(swap)
        ctl.current.allDocs = (ctl.current.allDocs || []).map(swap)
        // 版本表：旧 key 作废，新 key 用宿主回的新 rev（下一次保存就带它，不会拿旧基线撞 409）
        try { delete docRev[from] } catch (_) {}
        if (rev != null && rev !== '') docRev[to] = rev
        try { if (ctl.current.watcher) ctl.current.watcher.rename(from, to, rev) } catch (_) {}
        // 队列里若还留着旧路径的条目（flush 失败/极端时序）→ 换成新路径，别让它把旧文件写回来
        try { if (ctl.current.q && ctl.current.q.rekey) ctl.current.q.rekey(from, to) } catch (_) {}
      }
      function renameAt(idx, rawName) {
        var list = ctl.current.docs || []
        var doc = list[idx]
        var from = String((doc && (doc.path || doc.id)) || '')
        var actions = ccvUiMakeRenameActions({ post: postRename, flush: flushForRename })
        return actions.rename(from, rawName).then(function (r) {
          if (!r || r.ok !== true) {
            if (r && r.error) showToast('改名失败：' + r.error)
            return r
          }
          var to = String(r.to || r.path || '')
          applyRenameLocal(String(r.from || from), to, r.rev)
          ccvLog('[ui话布] 已改名 ' + from + ' → ' + to + '（rev ' + r.rev + '）')
          showToast('已改名为「' + (to.split('/').pop() || to) + '」')
          // 刷新列表：宿主的 to/path 才是准的（别人也可能同时动了磁盘）
          var reload = ctl.current.reload
          return Promise.resolve(reload ? reload() : null).then(function () {
            return r
          }, function (e) {
            // 列表没拉回来也不能让 chips 停在旧名字：用本地已替换过 path 的列表重画一次
            try {
              if (ctl.current.view && ctl.current.view.refresh) {
                ctl.current.view.refresh((ctl.current.docs || []).slice())
              }
            } catch (_) {}
            showToast('改名成功，但列表没刷新：' + ccvUiFriendlyError(e))
            return r
          })
        })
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
      //   2026-11-23：备份按**项目**取（?project=）。项目里的 .ui-save-backup 在项目目录下，
      //   不带 project 会列根目录的备份 → 看到的是别的项目的版本，恢复还会写错地方 ✗
      //   「全部项目」模式下列的是**默认项目**的备份（备份按项目隔离，没法一次列全）——
      //   面板标题会写清楚是哪个项目的。
      function openBackups() {
        var proj = ccvUiProjectParam(ctl.current.project)
        var url = '/api/canvas/ui/backups' + (proj ? ('?project=' + encodeURIComponent(proj)) : '')
        ctl.current.backupProject = proj
        patch({ backupOpen: true, backupBusy: true, backupErr: '', backups: null })
        ccvUiFetchTimeout(url, { cache: 'no-store' }, 12000).then(function (r) {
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
        // 备份列表属于哪个项目，恢复就写回哪个项目（docName 只是文件名，不带目录）
        //   ⚠️ 必须用 "== null" 判：'' 也是**合法值**（默认项目/根目录）——
        //     写成 `backupProject || 当前项目` 会在"打开备份后切了项目"时写错目录 ✗
        var proj = (ctl.current.backupProject == null)
          ? ccvUiProjectParam(ctl.current.project)
          : String(ctl.current.backupProject)
        var docPath = ccvUiDocPath(proj, docName)
        // 默认 false：确认不了就不动（恢复是覆盖当前内容的动作，不能靠"猜用户同意"）
        var ok = false
        try {
          ok = window.confirm('用备份「' + when + '」覆盖《' + docName + '》的当前内容？\n\n'
            + (unsaved > 0 ? ('注意：你还有 ' + unsaved + ' 处没保存的改动，恢复会把它们丢掉。\n\n') : '')
            + '恢复前宿主还会把当前内容备份一份（在列表里还能选回来）。')
        } catch (_) {}
        if (!ok) return
        patch({ backupBusy: true, backupErr: '' })
        saveDoc(docPath, md, true).then(function (r) {
          if (!r.ok) {
            // 恢复失败 → 队列原封不动，用户的未保存改动还在（重试/复制都还能用）
            patch({
              backupBusy: false,
              backupErr: r.conflict ? '文件刚被外部改过，请关掉版本面板重新打开再试' : (r.error || '恢复失败'),
            })
            return
          }
          // 落盘成功后才丢掉这一篇的待发改动，免得它随后把刚恢复的内容又盖回去
          if (q) q.drop(docPath)
          try { if (ctl.current.watcher) ctl.current.watcher.note(docPath, r.rev) } catch (_) {}
          patch({ backupBusy: false, backupOpen: false, backups: null })
          showToast('已从备份恢复 ✓')
          // 画布上还是旧内容 → 重新拉列表并 refresh（保持当前文档索引）
          refreshList().then(function () {}, function () {})
        }, function (e) {
          patch({ backupBusy: false, backupErr: ccvUiFriendlyError(e) })
        })
      }

      // ── 空态卡片动作 ──
      //   空态里"示例屏写哪一篇"= 当前项目第一篇没有 ui 块的文档；
      //   一篇都没有 → 在**当前项目**里新建（defaultName 带项目前缀，不带就会写到根目录 ✗）
      function emptyActions() {
        var proj = ccvUiProjectParam(ctl.current.project)
        return ccvUiMakeEmptyActions({
          docs: function () { return ctl.current.allDocs || [] },
          defaultName: ccvUiDocPath(proj, '示例屏-初始.md'),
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
        ctl.current.hostEl = host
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
            // 按**当前项目**探测（切项目后这句话自然跟着变）：别的项目的改动不该在这里弹提示
            return fetchScopeDocs(ctl.current.project, { meta: true }).then(function (list) {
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
        // ④ chips 上的改名入口（2026-11-23）：悬停 ✎ → 就地输入 → POST /api/canvas/ui/rename
        //   挂在宿主 DOM 上（ui-view 的画法一行不动），ui-view 每回重建 chips 时自动补挂
        var chips = ccvUiMakeRenameChips({
          host: host,
          docs: function () { return ctl.current.docs },
          validate: ccvUiRenameValidate,
          onSubmit: function (idx, name) { return renameAt(idx, name) },
          setTimeout: function (fn, ms) { return window.setTimeout(fn, ms) },
          clearTimeout: function (id) { try { window.clearTimeout(id) } catch (_) {} },
          MutationObserver: window.MutationObserver,
        })
        ctl.current.chips = chips
        chips.start()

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
          // 刚挂出来的 chips 补挂改名入口（✎）
          try { if (ctl.current.chips) ctl.current.chips.decorate() } catch (_) {}
          return view
        }
        function remountView(list) {
          if (dead) return
          try { if (view && view.destroy) view.destroy() } catch (_) {}
          view = null
          ctl.current.view = null
          makeView(list)
        }
        // 有文档：按"选中文档还在不在"决定 refresh（保住索引 = 保住当前文档）还是重挂（回退第一篇）
        //   prevSel/prevIdx = 刷新前视图里选中的那篇（从 chips 的 aria-selected 读；读不到 = '' / -1）
        //   为什么不能只靠 refresh：ui-view 只按**索引**记当前文档，列表新增/删除一篇就会指错 ✗
        function showDocs(list, prevSel, prevIdx) {
          docs = (list || []).slice()
          ctl.current.docs = docs
          if (!docs.length) { renderEmpty(); return }
          upd({ phase: 'ready', msg: '', emptyKind: '', emptyDoc: '' })
          // 新建项目后要"打开它的概述"：排在第一位再重挂（视图挂载后 docIdx = 0）
          var openPath = String(ctl.current.pendingOpenPath || '')
          if (openPath) {
            ctl.current.pendingOpenPath = ''
            for (var i = 0; i < docs.length; i++) {
              if (String((docs[i] && docs[i].path) || '') === openPath) {
                ctl.current.docs = docs
                remountView(ccvUiPinSelected(docs, openPath, 0))
                return
              }
            }
          }
          var plan = ccvUiPlanSelection(docs, prevSel, prevIdx)
          ctl.current.docs = plan.docs
          if (plan.mode === 'remount') { remountView(plan.docs); return }
          if (view && typeof view.refresh === 'function') {
            try {
              view.refresh(plan.docs)
              // refresh 会重建 chips → 重新补挂 ✎
              try { if (ctl.current.chips) ctl.current.chips.decorate() } catch (_) {}
              return
            } catch (e) {
              ccvLog('[ui话布] 视图 refresh 失败，退回重挂：' + (e && e.message))
            }
          }
          makeView(plan.docs)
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
            emptyDoc: noBlocks ? (noBlocks.path || noBlocks.name || '') : '',
            msg: '',
          })
          try { if (view && view.destroy) view.destroy() } catch (_) {}
          view = null
          ctl.current.view = null
          ctl.current.docs = []
          try { host.innerHTML = '' } catch (_) {}
        }
        // 项目清单（/projects）：拉不到就退回"只有默认项目"，面板不许因此打不开
        function loadProjects() {
          return fetchProjects().then(function (list) {
            if (dead) return list
            ctl.current.projects = list.slice()
            upd({ projects: list.slice() })
            return list
          }, function (e) {
            if (dead) return []
            ctl.current.projects = []
            upd({ projects: [] })
            ccvLog('[ui话布] 项目清单拉取失败：' + ccvUiFriendlyError(e))
            return []
          })
        }
        function loadList(opts) {
          // 刷新前先记下"当前选中的是哪一篇"（从视图实际渲染的 chips 读；读不到就退化成按索引）
          var prevIdx = ccvUiSelectedChipIndex(host)
          var prevSel = (prevIdx >= 0 && ctl.current.docs[prevIdx])
            ? String(ctl.current.docs[prevIdx].path || '') : ''
          return fetchScopeDocs(ctl.current.project).then(function (list) {
            if (dead) return list
            ctl.current.allDocs = list.slice()
            seedDocRev(list)                     // B-08：首屏就把 rev 记下来，第一次保存就带 baseRev
            // chips = 当前项目范围内的文档（"全部项目"时标题带项目前缀 → 同名文档分得清）
            var scoped = ccvUiProjectDocs(list, ctl.current.project, ctl.current.projects)
            var onlyUi = []
            for (var i = 0; i < scoped.length; i++) {
              if (scoped[i] && scoped[i].hasUi !== false) onlyUi.push(scoped[i])
            }
            watcher.seed(list)                   // 探测按 path 做 key（项目内文档不与根目录撞车）
            showDocs(onlyUi, prevSel, prevIdx)
            watcher.start()
            return list
          })
        }
        ctl.current.reload = loadList
        ctl.current.reloadProjects = loadProjects
        ctl.current.remount = remountView

        Promise.all([
          loadModule('/api/canvas/ui/ui-canvas.js'),
          loadModule('/api/canvas/ui/ui-view.js'),
        ]).then(function (arr) {
          if (dead) return
          try { (0, eval)(arr[0]); (0, eval)(arr[1]) } catch (e) { return fail('模块执行失败：' + e.message) }
          if (!window.__ccvUiView) return fail('视图模块没挂到 window')
          // 先拿项目清单（决定"全部项目"要聚合哪几个目录），再拉当前范围的文档
          return loadProjects().then(function () { return loadList() })
        }).catch(function (e) { fail(e && e.message) })

        return function () {
          dead = true
          ctl.current.alive = false
          ctl.current.remount = null
          ctl.current.reload = null
          ctl.current.reloadProjects = null
          ctl.current.hostEl = null
          try { q.dispose() } catch (_) {}
          try { guard.off() } catch (_) {}
          try { watcher.stop() } catch (_) {}
          try { if (ctl.current.chips) ctl.current.chips.stop() } catch (_) {}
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
            // 备份按项目取：把"这是哪个项目的备份"写在标题里，免得看错目录
            h('span', { style: { opacity: '.65' } }, '（' + (
              String(ctl.current.backupProject || '')
                ? ('项目：' + ctl.current.backupProject)
                : '默认项目'
            ) + '）'),
            h('span', { style: { flex: '1 1 auto' } }),
            h('button', { type: 'button', onClick: openBackups, style: MINI_BTN }, '刷新'),
            h('button', { type: 'button', onClick: closeBackups, style: MINI_BTN }, '关闭')
          ),
          rows
        )
      }

      // ── 项目条（2026-11-23）：项目下拉 + ＋新建项目… / 内联输入 ──
      //   为什么放在 ui-view 宿主的**上方**：chips 是 lib/ui/ui-view.js 画的，而那条铁律
      //   不许我们动它（同组同事在改）→ 项目条只能独占一行，但紧贴画布/表头，视觉上就在 chips 那一带。
      //   全部项目 = 默认项目 + 各项目；每个项目后面显示文档数（宿主 /projects 给的 count）。
      function currentProjectLabel() {
        var sel = ctl.current.project
        if (sel === UI_PROJECT_ALL) return ''
        return ccvUiProjectTitle(ccvUiProjectParam(sel), ctl.current.projects)
      }
      function renderProjectBar() {
        var opts = ccvUiProjectOptions(state.projects, state.project)
        var sel = h('select', {
          'data-ccv-ui-project': '1',
          title: '项目 = canvas-docs 下的一级目录；「全部项目」= 默认项目 + 所有项目',
          value: state.project,
          onChange: function (e) { selectProject(e && e.target ? e.target.value : '') },
          style: {
            flex: '0 0 auto', maxWidth: '240px', height: '22px', borderRadius: '5px',
            border: '1px solid rgba(127,127,127,.4)', background: 'transparent',
            color: 'inherit', font: '11px/1 system-ui,sans-serif',
          },
        }, opts.map(function (o) {
          return h('option', { key: o.value, value: o.value }, o.label)
        }))
        var kids = [
          h('span', { key: 'lb', style: { flex: '0 0 auto', opacity: '.8' } }, '项目'),
          sel,
        ]
        if (!state.newProjectOpen) {
          kids.push(h('button', {
            key: 'new', type: 'button', 'data-ccv-ui-project-new': '1',
            title: '在 canvas-docs/ 下新建一个项目目录（并生成它的「概述.md」）',
            onClick: openNewProject, style: MINI_BTN,
          }, '＋ 新建项目…'))
        } else {
          kids.push(h('input', {
            key: 'in', type: 'text', 'data-ccv-ui-project-name': '1',
            value: state.newProjectName || '',
            placeholder: '新项目名（回车或点「创建」）',
            onChange: onNewProjectInput,
            onKeyDown: function (e) {
              var k = e && e.key
              if (k === 'Enter') {
                try { if (e.preventDefault) e.preventDefault() } catch (_) {}
                submitNewProject()
              } else if (k === 'Escape') {
                cancelNewProject()
              }
            },
            style: {
              flex: '1 1 auto', minWidth: '120px', maxWidth: '260px', height: '22px',
              padding: '0 7px', borderRadius: '5px', border: '1px solid rgba(127,127,127,.5)',
              background: 'var(--dsw-alias-bg-layer-1,#fff)', color: 'inherit',
              font: '11px/1 system-ui,sans-serif',
            },
          }))
          kids.push(h('button', {
            key: 'ok', type: 'button', 'data-ccv-ui-project-create': '1',
            disabled: !!state.newProjectBusy,
            onClick: submitNewProject,
            style: state.newProjectBusy
              ? Object.assign({}, MINI_BTN, { opacity: '.5', cursor: 'default' })
              : Object.assign({}, MINI_BTN, { fontWeight: 600 }),
          }, state.newProjectBusy ? '创建中…' : '创建'))
          kids.push(h('button', { key: 'no', type: 'button', onClick: cancelNewProject, style: MINI_BTN }, '取消'))
        }
        if (state.newProjectErr) {
          kids.push(h('span', {
            key: 'err', 'data-ccv-ui-project-err': '1',
            // 就地红字：重名/非法名是**用户能改**的问题，不弹 alert、也不切换项目
            style: { flex: '1 1 auto', minWidth: 0, color: '#b91c1c', wordBreak: 'break-word' },
          }, state.newProjectErr))
        }
        return h('div', {
          'data-ccv-ui-projbar': '1',
          style: {
            flex: 'none', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap',
            padding: '4px 10px', borderBottom: '1px solid rgba(127,127,127,.2)',
            color: 'var(--dsw-alias-label-secondary,#6b7280)', font: '11px/1.6 system-ui,sans-serif',
          },
        }, kids)
      }

      function renderEmptyCard() {
        var spec = ccvUiEmptySpec(state.emptyKind, state.emptyDoc, currentProjectLabel())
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
        renderProjectBar(),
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
