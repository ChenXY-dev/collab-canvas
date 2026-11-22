    // ══════════════════════════════════════════════════════════════════
    //  功能 · UI 话布（src/client/features/ui-canvas.js）
    //
    //  从 src/client/editor-panel.js 的 1115–1338 行整段搬出（注释 / docRev / 组件）。
    //  职责只有四件：挂载 / 卸载 / 出错要看得见 / 保存冲突要看得见。
    //  业务全在 lib/ui/ui-view.js；这里只管存盘与冲突提示条。
    //
    //  自注册：ccvRegisterFeature({ id: 'ui', view: CcvUiCanvasView, card })
    //  壳通过 ccvViewOf('ui') 查表挂载 —— 壳里原来那个 if (view === 'ui') 已删除。
    //
    //  ⚠️ 本文件是**零件**：没有模块包装、不许 require 别的功能；被拼进唯一那个闭包。
    //     它与话布文档功能零引用（tools/test-client-split.cjs 第 3 条断言守着）。
    // ══════════════════════════════════════════════════════════════════

    // ── 二级页：UI 话布（2026-11-06）──
    //   官方做法：和 view==='docs' 同级的一个视图分支 ✓
    //   视图本体是纯 DOM（lib/ui/ui-view.js）→ 这里只负责挂载/卸载 ✓
    // ★ 文档版本表（2026-11-20 第 2 批存盘改造）★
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

    // ── UI 话布视图组件（2026-11-06）──
    //   职责只有四件：挂载 / 卸载 / 出错要看得见 / 保存冲突要看得见 ✓
    //   业务全在 lib/ui/ui-view.js ✓ 这里只管存盘与冲突提示条 ✓
    //   用官方 router 的同一套 hooks（React.useState / useRef / useEffect）✓
    function CcvUiCanvasView() {
      var st = React.useState({ phase: 'loading', msg: '', conflict: null })
      var state = st[0]
      var setState = st[1]
      var box = React.useRef(null)
      // 挂载出来的视图句柄 + 当前 docs（"重载外部版本"要用它们 destroy 后重建）
      //   ⚠️ view 不进 React state：DOM 句柄进 state 只会带来无意义的 re-render ✗
      var ctl = React.useRef({ docs: [], remount: null })
      // ── 保存：POST /api/canvas/ui/save { name, md, baseRev? } ──
      //   成功 → { ok:true, rev } ｜ 冲突 → 409 { ok:false, code:'conflict', current:{ rev, md } }
      //   force=true 时不带 baseRev（"仍然覆盖"用）✓
      var saveDoc = function (name, md, force) {
        var body = { name: name, md: md }
        var base = force ? null : docRev[name]
        // rev 是宿主算的**字符串**指纹（"<字符数>-<djb2 8 位十六进制>"），别按数字判 ✗
        if (base != null && base !== '') body.baseRev = base
        return fetch('/api/canvas/ui/save', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body), cache: 'no-store'
        }).then(function (r) {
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
                md: String(cur.md == null ? '' : cur.md)
              }
            }
          }
          if (res.ok !== true) {
            var e = new Error(res.error || ('保存失败（HTTP ' + out.status + '）'))
            return { ok: false, conflict: false, error: e.message, err: e }
          }
          // 兼容宿主旧字段名 version（任务书约定是 rev；值是字符串，原样回传）
          var rev = (res.rev != null && res.rev !== '') ? res.rev
            : ((res.version != null && res.version !== '') ? res.version : null)
          if (rev != null && rev !== '') docRev[name] = rev
          return { ok: true, rev: rev }
        })
      }
      // "重载外部版本"：用 409 带回来的 current.md 重建视图（destroy → mount）✓
      var reloadExternal = function () {
        var c = state.conflict
        if (!c || !ctl.current.remount) return
        var next = (ctl.current.docs || []).map(function (d) {
          if (d && (d.path === c.name || d.id === c.name)) return Object.assign({}, d, { md: c.current.md })
          return d
        })
        if (c.current.rev != null && c.current.rev !== '') docRev[c.name] = c.current.rev
        try { ctl.current.remount(next) } catch (e) { ccvLog('[ui话布] 重载外部版本失败 ' + (e && e.message)) }
        setState(function (p) { return Object.assign({}, p, { conflict: null }) })
      }
      // "仍然覆盖"：不带 baseRev 再 POST 一次 ✓
      var overwriteNow = function () {
        var c = state.conflict
        if (!c) return
        setState(function (p) { return Object.assign({}, p, { conflict: Object.assign({}, c, { busy: true, err: '' }) }) })
        saveDoc(c.name, c.md, true).then(function (r) {
          if (r.ok) {
            ccvLog('[ui话布] 已强制覆盖 ' + c.name + ' rev=' + r.rev)
            setState(function (p) { return Object.assign({}, p, { conflict: null }) })
            return
          }
          if (r.conflict) {
            setState(function (p) { return Object.assign({}, p, { conflict: Object.assign({}, c, { current: r.current, busy: false, err: '又被改了一次 —— 请重新选择' }) }) })
            return
          }
          setState(function (p) { return Object.assign({}, p, { conflict: Object.assign({}, c, { busy: false, err: r.error || '覆盖失败' }) }) })
        }).catch(function (e) {
          setState(function (p) { return Object.assign({}, p, { conflict: Object.assign({}, c, { busy: false, err: (e && e.message) || '覆盖失败' }) }) })
        })
      }
      React.useEffect(function () {
        var host = box.current
        if (!host) return
        var dead = false
        var view = null
        var docs = []
        function fail(m) {
          if (dead) return
          setState({ phase: 'error', msg: String(m || '未知错误') })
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
        // 存盘回调（ui-view 每次改完调它）—— 冲突必须**看得见** ✗ 不能只 console.warn ✗
        function onSave(path, md, done) {
          saveDoc(path, md, false).then(function (r) {
            if (dead) return
            if (r.conflict) {
              ccvLog('[ui话布] 保存冲突 409：' + path + '（外部 rev ' + r.current.rev + '）')
              setState(function (p) { return Object.assign({}, p, { conflict: { name: path, md: md, current: r.current, busy: false, err: '' } }) })
              if (done) done(new Error(r.error))
              return
            }
            if (!r.ok) {
              ccvLog('[ui话布] 保存失败：' + path + ' → ' + r.error)
              if (done) done(r.err || new Error(r.error))
              return
            }
            ccvLog('[ui话布] 保存成功：' + path + ' rev=' + r.rev)
            setState(function (p) { return p.conflict ? Object.assign({}, p, { conflict: null }) : p })
            if (done) done(null)
          }).catch(function (e) {
            if (dead) return
            ccvLog('[ui话布] 保存请求异常：' + (e && e.message))
            if (done) done(e)
          })
        }
        // 挂载 / 重挂（先 destroy 再 mount ✓ 否则两个视图叠在一起 ✗）
        function mountDocs(next) {
          if (dead) return
          docs = (next || docs || []).slice()
          if (!window.__ccvUiView) return fail('视图模块没挂到 window')
          // 版本校验（2026-11-22）：浏览器里是旧版就明说，不要装作没事 ✗
          var gotVer = window.__ccvUiView && window.__ccvUiView.VIEW_VERSION
          if (gotVer !== EXPECT_VIEW_VERSION) {
            return fail('视图代码版本不符：期望 ' + EXPECT_VIEW_VERSION + '，实际 ' + gotVer + '。请 Ctrl+Shift+R 强制刷新')
          }
          try { if (view && view.destroy) view.destroy() } catch (_) {}
          view = window.__ccvUiView.mount(host, { docs: docs, onSave: onSave })
          ctl.current.docs = docs
          ctl.current.remount = mountDocs
        }
        Promise.all([
          loadModule('/api/canvas/ui/ui-canvas.js'),
          loadModule('/api/canvas/ui/ui-view.js')
        ]).then(function (arr) {
          if (dead) return
          try { (0, eval)(arr[0]); (0, eval)(arr[1]) } catch (e) { return fail('模块执行失败：' + e.message) }
          if (!window.__ccvUiView) return fail('视图模块没挂到 window')
          // 版本校验（2026-11-22）：浏览器里是旧版就明说，不要装作没事 ✗
          var gotVer = window.__ccvUiView && window.__ccvUiView.VIEW_VERSION
          var src = window.__ccvUiView.liveSource()
          return src.list().then(function (list) {
            seedDocRev(list)   // B-08：首屏就把 rev 记下来，第一次保存就能带 baseRev
            if (dead) return
            if (!list || !list.length) {
              setState({ phase: 'empty', msg: '还没有含 ui 块的 md 文档。' })
              return
            }
            setState({ phase: 'ready', msg: '' })
            mountDocs(list)
          })
        }).catch(function (e) { fail(e && e.message) })
        return function () {
          dead = true
          ctl.current.remount = null
          try { if (view && view.destroy) view.destroy() } catch (_) {}
        }
      }, [])
      if (state.phase === 'error') {
        return h('div', {
          style: { padding: '16px', fontSize: '12px', color: '#e5484d', lineHeight: 1.7 }
        }, 'UI 话布载入失败：' + state.msg)
      }
      if (state.phase === 'empty') {
        return h('div', {
          style: { padding: '20px', fontSize: '12px', lineHeight: 1.7, opacity: '.7' }
        }, state.msg)
      }
      // 冲突提示条（红色、置顶、内联样式）—— 直接用 React 状态 + h() 渲染 ✓
      //   ⚠️ 绝不 innerHTML / textContent 覆写 React 节点（2026-10 出过整片白屏事故）
      var bar = null
      if (state.conflict) {
        var c = state.conflict
        var btn = {
          height: '26px', padding: '0 10px', borderRadius: '6px', cursor: 'pointer',
          border: '1px solid rgba(220,38,38,.5)', background: 'var(--dsw-alias-bg-layer-0,#fff)',
          color: '#b91c1c', font: '12px/1 system-ui,sans-serif'
        }
        var btnOff = Object.assign({}, btn, { opacity: '.5', cursor: 'default' })
        bar = h('div', {
          style: {
            flex: 'none', padding: '8px 12px',
            background: '#fef2f2', borderBottom: '2px solid #dc2626', color: '#b91c1c',
            font: '12px/1.6 system-ui,sans-serif'
          }
        },
          h('div', { style: { fontWeight: 600 } }, '文件已被外部修改，你的这次改动未保存'),
          h('div', { style: { opacity: '.85' } },
            '文档：' + c.name
            + (c.current && c.current.rev != null && c.current.rev !== ''
              ? ('（外部版本 rev ' + c.current.rev + '）') : '')),
          c.err ? h('div', { style: { marginTop: '4px' } }, c.err) : null,
          h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px' } },
            h('button', {
              type: 'button', disabled: !!c.busy, onClick: reloadExternal,
              style: c.busy ? btnOff : btn
            }, '重载外部版本'),
            h('button', {
              type: 'button', disabled: !!c.busy, onClick: overwriteNow,
              style: c.busy ? btnOff : btn
            }, '仍然覆盖')
          )
        )
      }
      return h('div', {
        style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', width: '100%' }
      },
        bar,
        h('div', {
          ref: box,
          style: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', width: '100%' }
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
