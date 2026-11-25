// 画布编辑器客户端模块——通过 DSH composition 客户端加载器加载
window.__ModuleLoader__.load({
  id: "collab-canvas",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    // ══════════════════════════════════════════════════════════════════
    //  客户端壳 · 公共层（src/client/00-core.js）
    //
    //  只放**所有功能都公共**的东西：日志、会话键、React 引入、__ccvKit 骨架、
    //  功能注册表；以及加载时的两步一次性副作用（侧模块引导、会话键轮询）。
    //
    //  规则：本文件不许出现任何功能专有符号（视图组件、版本表、文档转换、草稿…）
    //        —— tools/test-client-split.cjs 第 2 条断言会当场抓。
    //  功能专属能力由功能文件在加载时补进同一个 __ccvKit 对象（见 features/doc-canvas.js）。
    //
    //  ⚠️ 本文件是**零件**：没有模块加载器包装。包装只在
    //     tools/lib/client-assemble.cjs 里出现一次；本文件被拼进那唯一一个 factory 闭包，
    //     因此 require("react") / window / document 都直接可用。
    // ══════════════════════════════════════════════════════════════════

    // 独立功能模块动态挂载（源码各自单文件维护，由 host 端点提供，读盘即最新，
    // 改完刷新页面即可）。引导失败只影响对应功能，画布本体不受影响。
    try {
      if (!window.__ccvSideModulesBooted) {
        window.__ccvSideModulesBooted = true;
        // docdrop.js / doclink.js 随画布面板一起删了（2026-10-11）——它们是面板专属的：
        //   docdrop  把文件拖到**面板上**上传；doclink 把对话里的文档名链接指向**面板**。
        // 留着两个没人调的模块只会白拉两次源码 ✗
        // ⚠️ doc-model.js 必须排在 viewer-md.js **前面** ✓
        //   （A4：viewer-md 按块转换要用 window.__ccvDocModel ✓ 虽然是在渲染时才用，
        //     但先加载它能让"模型没到 → 退回老路"这个兜底尽量不触发 ✓）
        ["/api/canvas/ccv-logic.js", "/api/canvas/doc-model.js", "/api/canvas/selref.js", "/api/canvas/viewer-md.js"].forEach(function (u) {
          var name = u.slice(u.lastIndexOf("/") + 1);
          fetch(u + "?ts=" + Date.now()).then(function (r) {
            ccvLog(name + ": 源码拉取 HTTP " + r.status);
            return r.ok ? r.text() : "";
          }).then(function (src) {
            if (!src) { ccvLog(name + ": 源码为空，跳过"); return; }
            try {
              new Function(src)();
              ccvLog(name + ": 模块执行完成");
            } catch (e) { ccvLog(name + ": 模块执行失败 " + (e && e.message)); }
          }).catch(function (e) { ccvLog(name + ": 拉取失败 " + (e && e.message)); });
        });
      }
    } catch (e) { try { ccvLog("侧模块引导异常 " + (e && e.message)); } catch (_) {} }

    const React = require("react");
    const { createElement: h, useState, useEffect, useRef } = React;

    // ─── 诊断日志（排障用，可整段删除）────────────────────
    // 本环境开不了浏览器控制台，把划词链路的关键判定点发到 host，
    // 由 host 落盘到 %TEMP%/ccv-selbar.log，之后直接读文件复盘。
    // ─── 会话标识：侧边栏「当前选中会话行」的标题 ───
    // 选中行有独立的 selected 类，切会话即变、同会话稳定——比窗口标题可靠
    //（窗口标题会随视图/加载状态变成无会话名的形态，导致键漂移）
    //
    // ★ 2026-10-26 重构 P1：纯逻辑搬进 lib/ccv-logic.js ★
    //   hashStr / 地址拼装 / 分组拼装 / 旧键反查 全部在那边 ✓ 单一实现 ✓ 可被 Node 测试 ✓
    //   这里只保留**需要 DOM / window / ctx** 的部分 ✓（这些本来就测不了 ✓）
    //   ⚠️ 逻辑模块由侧模块引导异步加载 ✗ 所以用这个取值器：
    //      真正用到它时（用户点开列表 / 打开文档）早就加载完了 ✓
    //      取不到就**明确报错**并降级 ✓ 不静默 ✗
    function ccvLogic() {
      try {
        var L = window.__ccvLogic
        if (L && typeof L.buildGroups === 'function') return L
      } catch (_) {}
      ccvLog('逻辑层未加载 ✗（lib/ccv-logic.js 没到）—— 分组/地址功能会降级')
      return null
    }

    // 兜底哈希：只在逻辑层没到时用 ✓（宁可算得对但重复，也不要直接崩 ✗）
    function hashStr(s) {
      var L = ccvLogic()
      if (L) return L.hashStr(s)
      let h = 5381;
      const str = String(s == null ? '' : s)
      for (let i = 0; i < str.length; i++) { h = ((h << 5) + h + str.charCodeAt(i)) >>> 0; }
      return h.toString(36);
    }

    // 标题形如 "DeepSeek Harness - <会话名> — DeepSeek Harness"，随会话切换变化；
    // 哈希保证不同会话不同键，同会话稳定。每个会话的画布清单互相独立。
    function activeSessionTitle() {
      try {
        const row = document.querySelector('[class*="sessionRow"][class*="selected"]') ||
                    document.querySelector('[class*="sessionRow"][class*="active"]');
        if (!row) return null;
        const t = row.querySelector('[class*="title"]');
        const name = ((t || row).textContent || "").trim();
        return name || null;
      } catch (_) {}
      return null;
    }

    // ★ 2026-10-24：会话键优先用**真 sessionId** ★
    //   主人原话：「现在要准确把分组名字显示成会话的名字」
    //   老做法 = hash(会话名) ✗ 单向哈希 → 查不回会话名 → 分组只能显示乱码 ✓
    //   真 sessionId 一直拿得到：
    //     · 查看器 props.sessionId → window.__ccvSessionId（publishInput 里写的 ✓）
    //     · 话布标签页 props.sessionId → 挂载时也写进同一个全局量 ✓
    //   → 有真 id 就用真 id ✓ 没有才退回老的哈希键（不能让功能炸 ✗）
    function realSessionId() {
      try {
        const v = window.__ccvSessionId
        if (v && typeof v === 'string' && /^session-/.test(v)) return v
      } catch (_) {}
      return ''
    }

    function sessionKey() {
      const real = realSessionId()
      if (real) return real                    // ← 新行为 ✓
      const name = activeSessionTitle()        // ← 老兜底（哈希键 ✓）
      if (name) return 'sess-' + hashStr(name)
      const t = (document.title || '默认会话').trim() || '默认会话'
      return 't' + hashStr(t)
    }

    function canvasApi(path) {
      try { return path + (path.indexOf("?") >= 0 ? "&" : "?") + "sid=" + encodeURIComponent(sessionKey()); } catch (_) { return path; }
    }

    function ccvLog(msg) {
      try {
        fetch("/api/canvas/log", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lines: [String(msg)] })
        }).then(function () {}, function () {});
      } catch (_) {}
    }

    // 幂等注入一段 CSS：同一个 id 只插一次，重复调用是空操作。
    // apply 有可能被走多遍（宿主重挂插件），靠这里去重。
    function ensureStyle(id, cssText) {
      if (typeof document === 'undefined') return;
      if (document.getElementById(id)) return;   // 已注入过，不重复插
      var el = document.createElement('style');
      el.id = id;
      el.textContent = cssText;
      document.head.appendChild(el);
    }

    // ─── 子模块共用的小工具 ────────────────────────────────
    // docdrop.js / doclink.js 是「单文件、由 host 按请求供源码」的模块：改完刷新页面即生效、
    // 不用重启。代价是它们没法互相 require，只能复制代码 —— 日志、轻提示条、会话查询串
    // 因此在三处各存了一份。这里挂个全局命名空间给它们取用；取不到就各自退回自带的副本，
    // 所以加载顺序变了也不会坏。
    //
    // ★ 2026-11-21 客户端三分：这里只放**公共**件（log / React / h / toast / sidQ）。
    //   文档转换、草稿、选区编辑区那些属于话布文档功能，由 doc-canvas.js 在加载时
    //   补进同一个对象 —— 这样删掉那个功能时，壳里一句功能符号都不会剩。
    window.__ccvKit = {
      // 统一走 /api/canvas/log；tag 会前置成 [tag]
      log: function (msg, tag) {
        ccvLog(tag ? "[" + tag + "] " + msg : msg);
      },
      // React 也要借出去 —— 2026-10-04 补，这一条踩过坑：
      //   React 是本模块从**模块加载器** require("react") 拿的（见本文件开头的 React 引入），
      //   而侧模块是 host 端点供源码后 `new Function(src)()` **裸 eval** 的 ——
      //   它既没有 require，也没有 window.React。viewer-md.js 里写
      //   `window.React.createElement` 拿到的是 undefined → 组件 return null →
      //   查看器里**一片空白**（而且看不出原因，因为组件明明被调用了）。
      //   诊断日志打出 `React=没有` 才一眼定位。
      React: React,
      h: h,
      // 轻提示条。id 由调用方给：原来两处各用自己的 id、各自去重，这里保持同样口径。
      toast: function (msg, id) {
        try {
          var tid = id || "ccv-kit-toast";
          var old = document.getElementById(tid);
          if (old) old.remove();
          var t = document.createElement("div");
          t.id = tid;
          t.textContent = msg;
          t.style.cssText = "position:fixed;left:50%;bottom:96px;transform:translateX(-50%);" +
            "z-index:2147483000;background:var(--dsw-alias-label-primary,#1a1a1a);" +
            "color:var(--dsw-alias-bg-overlay,#fff);font-size:13px;padding:8px 14px;" +
            "border-radius:8px;box-shadow:0 6px 20px rgba(0,0,0,.25);pointer-events:none;" +
            "opacity:1;transition:opacity .3s";
          document.body.appendChild(t);
          setTimeout(function () { t.style.opacity = "0" }, 2200);
          setTimeout(function () { if (t.parentNode) t.remove() }, 2600);
        } catch (_) {}
      },
      // 会话查询串片段（形如 "sid=xxx"）。刻意读 window.__ccvSid 而不是直接调 sessionKey()：
      // 与子模块原来的口径完全一致（首帧 __ccvSid 还没算出来时退成 sid=default）。
      sidQ: function () {
        try { var sid = window.__ccvSid; return sid ? "sid=" + encodeURIComponent(sid) : "sid=default"; } catch (_) { return "sid=default"; }
      }
    };

    // 会话键同步：轮询当前会话键，变化时更新全局 sid（docdrop/doclink 读取）
    try {
      if (!window.__ccvSidTimer) {
        window.__ccvSidTimer = setInterval(function () {
          try {
            const k = sessionKey();
            if (window.__ccvSid !== k) {
              const first = !window.__ccvSid;
              window.__ccvSid = k;
              ccvLog("会话键" + (first ? "" : " 更新") + ": " + k + (activeSessionTitle() ? " | 侧栏选中行命中" : " | 未识别到选中会话"));
            }
          } catch (_) {}
        }, 2000);
      }
    } catch (_) {}
    // 会话键诊断：每次页面加载记录一次解析结果，便于排障
    try {
      if (!window.__ccvSessKeyLogged) {
        window.__ccvSessKeyLogged = true;
        ccvLog("会话键: " + sessionKey() + " | 窗口标题: " + (document.title || ""));
      }
    } catch (_) {}

    // 🔍 高频路径的调试日志开关。默认 false —— 因为"鼠标松开 / 划词判定 / 隐藏划词栏"
    //    这类动作一秒能触发几十次，每次都在拼调用栈并发一条网络请求写盘，属于实打实的卡顿源。
    //    平时静默；排查划词相关问题时把它改成 true，这些日志就会照旧出现。
    //    低频日志（各种 catch 里的失败原因）不受影响，永远都会记。
    var CCV_DEBUG = false;

    // client.js 的版本标记。改动后**必须**在这里 +1，否则无法从日志核对浏览器
    // 加载的是哪一版（本环境开不了控制台，日志是唯一的核对通道）。
    //   v1  2026-09-12 起：并发保护（knownVer + 冲突处理）、草稿基准版本校验、
    //      行内规则先抽出后还原、列表往返修复
    //   v2  2026-09-14：引用块带上来源 @md 路径（ccvDocMention），
    //      多行选区逐行加 ">" 引号
    //   v3  2026-09-14：@ 来源改用 host 给的真实绝对路径（含空格走 @"..." 引号形式），
    //      不再自己拼相对路径 canvas-docs/<标题>.md
    //   v4  2026-09-14：「过期草稿」提示改为只提示一次（加 notified 标记），并缩短文案
    //   v5  2026-09-14：代码围栏的语言标记不再丢失（渲染时存到 <pre data-lang>，
    //      反向转换读回）；补了往返测试用例堵住这个盲区
    //   v6  2026-09-28：接上撤销/重做（工具栏两个按钮 + Ctrl+Z/Y）。
    //      撤销栈早在 host 侧就有（history/redoStack + canvas.undo RPC），
    //      但客户端只走 HTTP、RPC 够不着，界面上等于不存在
    //   v7  2026-10-04：修「点了撤销没反应」两处 ——
    //      ① 程序性重绘后把「已同步」基线重定到 DOM 自己的序列化结果
    //         （md 往返不是无损的，拿服务端 md 当基线会误判成"用户改了字"，
    //          于是撤销前白写一步，撤掉的是刚写的同一份内容 = 看起来没反应）；
    //      ② 撤销/重做按钮不再用 disabled 属性，栈空时也照样能点并给出提示
    //   v8  2026-10-04：撤销/重做**成功之后也给提示**。
    //      原来只在失败时说话，成功时界面一片安静 —— 主人按过撤销自己也不确定，
    //      AI 那边更查不到，于是把"点了 3 次撤销"误判成了"面板覆盖文件"。
    var CCV_CLIENT_VERSION = 8;

    var ccvCtx = null;                        // 模块级 ctx：功能组件（如 ccvOpenDoc）拿不到 apply 的闭包

    // ─── 功能注册表（壳与功能之间唯一的缝）────────────────────
    //   docs/CLIENT-SPLIT-PLAN.md 第 2 节：功能文件末尾调用 ccvRegisterFeature 自注册；
    //   壳只查表（ccvViewOf / ccvCards / ccvPrefetchAll），**从不引用任何功能**。
    //   函数声明 → 提升，所以功能文件先调用也不会炸（00-core 本来就在最前面）。
    var CCV_FEATURE_VIEWS = {}     // id → React 组件
    var CCV_FEATURE_CARDS = []     // { order, view, icon, title, desc }
    var CCV_FEATURE_PREFETCH = []

    function ccvRegisterFeature(def) {          // 函数声明 → 提升，谁先调用都行
      if (!def || !def.id) { try { ccvLog('功能注册被忽略') } catch (_) {} return }
      if (def.view) CCV_FEATURE_VIEWS[def.id] = def.view
      if (def.card) CCV_FEATURE_CARDS.push(def.card)
      if (typeof def.prefetch === 'function') CCV_FEATURE_PREFETCH.push(def.prefetch)
    }
    function ccvViewOf(id) { try { return CCV_FEATURE_VIEWS[id] || null } catch (_) { return null } }
    function ccvCards() { return CCV_FEATURE_CARDS.slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0) }) }
    function ccvPrefetchAll(sid) {
      CCV_FEATURE_PREFETCH.forEach(function (fn) { try { fn(sid) } catch (e) { try { ccvLog('预取失败：' + e.message) } catch (_) {} } })
    }

    // 排障/验收用的只读镜像：删掉某个功能时 __ccvFeatures.views.<id> 就是 undefined
    try {
      window.__ccvFeatures = {
        views: CCV_FEATURE_VIEWS,
        cards: CCV_FEATURE_CARDS,
        prefetch: CCV_FEATURE_PREFETCH,
      }
    } catch (_) {}

    // ══════════════════════════════════════════════════════════════════
    //  客户端壳 · 通用 UI 件（src/client/10-kit.js）
    //
    //  CcvTabGlyph / CCV_ROW_BASE / ccvGuideColumn / CcvEntry / CcvErrorBoundary。
    //  首页与两个功能都用这几个 —— 它们是"外观件"，不含业务、不碰任何端点。
    //  CcvRow（文档清单行）与 CcvFileGlyph 属于话布文档功能，不在这里。
    //
    //  ⚠️ 本文件是**零件**：没有模块包装；被拼进唯一那个 factory 闭包。
    // ══════════════════════════════════════════════════════════════════

      function CcvTabGlyph(props) {
        var size = (props && props.size) ? props.size : 16
        return h('svg', {
          width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.6,
          strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
        },
          h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 3 }),
          h('path', { d: 'M7.5 9.5h9M7.5 13h6' }))
      }

      // ★ 清单每一行 = 官方文件树的行样式（2026-10-24 主人要求）★
      //   出处：sidebar-files/lib/client.js 的 FilesBody.module.css ✓ 逐条照抄：
      //     .row  width:100%; min-width:0; color:inherit; font:inherit; text-align:left;
      //           border-radius:var(--dsw-radius-md); cursor:pointer;
      //           background:0 0; border:0; align-items:center; gap:6px;
      //           padding:5px 10px; display:flex
      //     .row:hover  background:var(--dsw-alias-interactive-bg-hover)
      //     .icon  color:var(--dsw-alias-label-tertiary); flex:none   ← 16px svg
      //     .name  white-space:nowrap; text-overflow:ellipsis; min-width:0; overflow:hidden
      //   ⚠️ **不是卡片** ✗ —— 没有边框、没有圆角边框、没有第二行路径 ✓
      //      路径挪到 title（悬停才看）✓ 与文件树一致 ✓
      var CCV_ROW_BASE = {
        width: '100%', minWidth: 0,
        display: 'flex', alignItems: 'center', gap: '6px',
        padding: '5px 10px', textAlign: 'left',
        font: 'inherit',
        color: 'inherit',
        background: '0 0', border: 0,
        borderRadius: 'var(--dsw-radius-md,6px)',
        boxSizing: 'border-box',
      }

      // ★ 视觉风格 = 照抄官方「开始」页（2026-10-24 主人要求）★
      //   主人原话：「话布选功能的页面风格跟开始页保持一致」
      //   出处：@deepseek-ai/dsh-client-ui-sidebar-right/lib/client.js 里的
      //         GuideBody.module.css —— 我把它的关键值原样搬过来 ✓
      //     · 容器：flex 纵向 **居中**（justify-content:center / align-items:center）
      //             gap 14px / min-height 100% / padding 0 24px
      //             末尾再来一个 **flex:0 10% 的占位**（官方 .guide:after ✓ 视觉重心略上）
      //     · 卡片：宽 **380px**（max-width 100%）/ min-height 56px / padding 14px 20px
      //             display:flex / align-items:center / gap:14px / text-align:left
      //             background: var(--dsw-alias-bg-layer-1)
      //             border: **.5px** solid var(--dsw-alias-border-l3)  ← 半像素是官方的做法
      //             border-radius: var(--dsw-radius-xl)
      //             hover → var(--dsw-alias-interactive-bg-hover)
      //     · 图标：26×26 / flex:none / color var(--dsw-alias-label-secondary)
      //     · 标题：**14px** / line-height 1.4 / 不换行 + 省略号
      //     · 描述：**11px** / 不换行 + 省略号 / color var(--dsw-alias-label-tertiary)
      //   ⚠️ 这几个 token（border-l3 / label-tertiary / interactive-bg-hover /
      //      radius-xl / static-neutral-*）**不在主题目录**里 ✓
      //      但官方自己就在用 ✓ 截图里也渲染正常 ✓
      //      → 照用，但都带兜底值 ✓（拿不到也不会变成透明/黑色 ✗）
      var CCV_GUIDE_MAXW = 380
      var CCV_ENTRY_BASE = {
        boxSizing: 'border-box',
        width: CCV_GUIDE_MAXW + 'px',
        maxWidth: '100%',
        minHeight: '56px',
        display: 'flex',
        alignItems: 'center',
        gap: '14px',
        padding: '14px 20px',
        textAlign: 'left',
        // font: inherit（官方写法）→ 这里显式给一遍，免得被默认 UA 字体覆盖
        fontFamily: 'inherit',
        color: 'var(--dsw-alias-label-primary,#1a1a1a)',
        background: 'var(--dsw-alias-bg-layer-1,rgba(255,255,255,.04))',
        border: '.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.28))',
        borderRadius: 'var(--dsw-radius-xl,12px)',
      }
      var CCV_ENTRY_ICON = {
        width: '26px', height: '26px', flex: 'none',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: 'var(--dsw-alias-label-secondary,#8b8b8b)',
      }
      var CCV_ENTRY_TEXT = {
        display: 'flex', flexDirection: 'column', flex: '1 1 auto',
        gap: '3px', minWidth: 0,
      }
      var CCV_ENTRY_TITLE = {
        fontSize: '14px', lineHeight: 1.4,
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }
      var CCV_ENTRY_DESC = {
        fontSize: '11px', lineHeight: 1.4,
        color: 'var(--dsw-alias-label-tertiary,#6b7280)',
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }
      // 官方 hover 底色（拿不到就退回 bg-layer-2 ✓）
      var CCV_ENTRY_HOVER_BG = 'var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12)))'
      // 居中的纵向容器（照官方 .guide ✓）
      function ccvGuideColumn(children) {
        return h('div', {
          style: {
            boxSizing: 'border-box',
            display: 'flex', flexDirection: 'column',
            justifyContent: 'center', alignItems: 'center',
            gap: '14px', minHeight: '100%', height: '100%',
            padding: '0 24px', overflow: 'auto',
          },
        },
          children,
          // 官方 .guide:after { flex: 0 10% } ✓ 视觉重心略上（照抄 ✓）
          h('div', { style: { flex: '0 10%', minHeight: 0 } }))
      }

      // ★ 功能入口卡（一级页用）—— 结构照官方 guide 的 entry ★
      function CcvEntry(props) {
        var hover = React.useState(false)      // ← 组件顶层 ✓
        var hv = hover[0], setHv = hover[1]
        var e = props.entry || {}
        return h('div', {
          onClick: e.disabled ? undefined : e.onClick,
          onMouseEnter: e.disabled ? undefined : function () { setHv(true) },
          onMouseLeave: e.disabled ? undefined : function () { setHv(false) },
          title: e.hint || '',
          role: 'button',
          style: Object.assign({}, CCV_ENTRY_BASE, {
            cursor: e.disabled ? 'default' : 'pointer',
            opacity: e.disabled ? 0.55 : 1,
            background: (!e.disabled && hv) ? CCV_ENTRY_HOVER_BG : CCV_ENTRY_BASE.background,
          }),
        },
          h('div', { style: CCV_ENTRY_ICON }, e.icon || '·'),
          h('div', { style: CCV_ENTRY_TEXT },
            h('div', { style: CCV_ENTRY_TITLE }, e.title || ''),
            h('div', { style: CCV_ENTRY_DESC }, e.desc || '')),
          // 官方 entry 右侧没有箭头 ✗ —— 但"能点进去"这件事要有提示 ✓
          //   用小号 chevron，颜色跟描述同级 ✓ 不抢眼 ✓
          e.disabled
            ? h('div', { style: { fontSize: '11px', flex: 'none', color: 'var(--dsw-alias-label-tertiary,#6b7280)' } }, '规划中')
            : h('div', { style: { fontSize: '15px', flex: 'none', color: 'var(--dsw-alias-label-secondary,#8b8b8b)' } }, '›'))
      }

      // ★ 错误边界（2026-10-23 加，10-24 挪到外面）★
      //   上一次标签页纯空白 ✗ —— 里面一点线索都没有 ✓ 查了半天 ✓
      //   有了它：组件崩了会显示"这里出错了：<原因>"✗ 而不是空白 ✓
      //   ⚠️ React 里**只有 class 组件能做错误边界** ✗ 函数组件做不了 ✓
      //      （要 static getDerivedStateFromError / componentDidCatch ✓）
      //   ⚠️ 拿不到 React.Component → 跳过边界 ✓（不能因此再崩一次 ✗）
      var CcvErrorBoundary = null
      try {
        if (React.Component) {
          CcvErrorBoundary = class extends React.Component {
            constructor(p) { super(p); this.state = { err: null } }
            static getDerivedStateFromError(e) { return { err: e } }
            componentDidCatch(e) {
              try { ccvLog('话布标签页渲染出错: ' + ((e && e.message) || e)) } catch (_) {}
            }
            render() {
              if (this.state && this.state.err) {
                return h('div', { style: { padding: '14px', fontSize: '13px', color: 'var(--dsw-alias-state-error-primary,#d33)', wordBreak: 'break-word' } },
                  '话布标签页出错了：' + ((this.state.err && this.state.err.message) || String(this.state.err)),
                  h('div', { style: { marginTop: '6px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary,#6b7280)' } },
                    '（详情见 %TEMP%\\ccv-selbar.log）'))
              }
              return this.props.children
            }
          }
        }
      } catch (e) { ccvLog('错误边界创建失败（跳过）: ' + (e && e.message)); CcvErrorBoundary = null }

    // ══════════════════════════════════════════════════════════════════
    //  功能 · 话布文档（src/client/features/doc-canvas.js）
    //
    //  职责：markdown ↔ HTML 转换、草稿、选区编辑区、按会话分组的清单、文档视图。
    //  自注册：ccvRegisterFeature({ id: 'docs', view: CcvDocsView, card, prefetch })
    //  壳通过 ccvViewOf('docs') 查表挂载，完全不认识这里的任何符号。
    //
    //  hook 迁移（docs/CLIENT-SPLIT-PLAN.md 第 5 节）：
    //    原来数据层的 4 个 hook 里，2 个（sessionId / prefetch）上移到壳，
    //    剩下 2 个随 CcvDocsView 走（自身 state + 按 rev 拉清单）。
    //    open（分组展开态）提到模块级 ccvDocOpenState —— 视图会卸载，状态不能跟着丢。
    //
    //  ⚠️ 本文件是**零件**：没有模块包装、不许 require 别的功能；被拼进唯一那个闭包。
    // ══════════════════════════════════════════════════════════════════

    // ─── 草稿（未保存内容的本地兜底）—— 唯一实现在这里 ───
    var CCV_DRAFT_KEY = "ccv-draft-cache";    // { [canvasId]: { content, at, base } }

    var ccvLiveVer = 0;                       // 本机已知的服务端版本号（组件内 versionRef 的镜像）
    function ccvDrafts() {
      try { var o = JSON.parse(localStorage.getItem(CCV_DRAFT_KEY) || "{}"); return o && typeof o === "object" ? o : {}; } catch (_) { return {}; }
    }
    function draftGet(id) {
      if (!id) return null;
      var d = ccvDrafts()[id];
      return d && typeof d.content === "string" ? d : null;
    }
    // 大文档（画布内嵌图片时动辄几百 KB）不进 localStorage：写配额报错比丢草稿更烦人。
    var CCV_DRAFT_MAX = 400 * 1024;
    // base = 这份草稿是基于服务端哪一版写出来的。**必须记**：
    // loadCanvas 恢复草稿后会补写回服务端，若拿服务端的「当前版本」当 knownVer，
    // 一份基于旧版本的草稿就会被当成合法写入、直接覆盖新内容 ——
    // 话布优化文档两次被整段抹掉都是这个路径干的。
    function draftSet(id, content, base) {
      if (!id || typeof content !== "string") return;
      if (content.length > CCV_DRAFT_MAX) return;
      var b = (typeof base === "number") ? base : (typeof ccvLiveVer === "number" ? ccvLiveVer : null);
      // notified 每次写新草稿都归零：新内容可能又是一份会过期的草稿，该提示还得提示
      try { var all = ccvDrafts(); all[id] = { content: content, at: Date.now(), base: b, notified: false }; localStorage.setItem(CCV_DRAFT_KEY, JSON.stringify(all)); } catch (_) {}
    }
    function draftDrop(id) {
      if (!id) return;
      try { var all = ccvDrafts(); if (all[id]) { delete all[id]; localStorage.setItem(CCV_DRAFT_KEY, JSON.stringify(all)); } } catch (_) {}
    }
    // 只有「存盘成功的那一版」才清草稿：如果这期间用户又敲了新内容，草稿得更新，不能清。
    function draftDropIf(id, md) {
      var d = draftGet(id);
      if (d && d.content === md) draftDrop(id);
    }

    // 窄屏（手机/平板竖屏）：分栏拖拽没法用，话布一律全屏铺满。
    // 阈值 768 是常见断点；同时认 coarse pointer（触屏）兜底。
      // ── 建「选区编辑区」（规格：canvas-docs/话布选区编辑区方案.md）──────────
      // 点「问AI」时，除了照旧插一条引用，还把这一笔选区交给 host：
      // 开一个临时画布（编辑区），AI 改它、**从不碰主文档**；这一轮结束时自动拼回去。
      //
      // 🔴 **两个入口必须共用这一份**（面板的划词栏 / 查看器的划词按钮）——
      //    2026-10-11 主人报"我每次都是打开的老话布"：那时只有查看器接了建区 ✗，
      //    从面板点「问AI」压根不建区 → 注入没有、拼接也不会发生 ✗。
      //    两条入口做的是同一件事，写两遍必然走偏（今晚 CSS 那次就是教训）。
      //    所以这份是**唯一实现**，并挂在 __ccvKit 上给查看器用（见 lib/viewer-md.js）。
      function ccvCreateScratch(rec) {
        try {
          if (!rec || !rec.code) return;
          var path = "";
          try {
            // rec.doc.mention 是主模块按官方引号规则算好的 @"绝对路径"
            path = String((rec.doc && rec.doc.mention) || "").replace(/^@"?/, "").replace(/"$/, "");
          } catch (_) {}
          fetch("/api/canvas/scratch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              pinCode: rec.code,
              docId: (rec.doc && rec.doc.id) || "",
              docPath: path,
              quote: rec.selected || "",
              ordinal: rec.ordinal || 0,
              dupCount: rec.dupCount || 0,
            }),
          }).then(function (r) { return r.json(); })
            .then(function (d) { ccvLog("编辑区：" + JSON.stringify(d)); })
            .catch(function (e) { ccvLog("编辑区建立失败：" + (e && e.message)); });
        } catch (e) { ccvLog("编辑区建立异常：" + (e && e.message)); }
      }

    var NARROW_MAX = 768;

    // ─── Markdown ↔ HTML 转换（纯函数）────────────────────
    // 2026-09-12 从 CanvasPanel 里搬到这里。理由：这两个只依赖传进来的 DOM / 字符串，
    // 不碰任何组件状态，却被写在组件内部 —— 组件每渲染一次就重新创建一遍它们，
    // 而组件在打字时每次输入都会重渲染。搬出来同时让巨型组件少了 413 行。
    // 搬动有等价性测试守着（工作区 _md_test.js：改前改后 22 个用例的产物逐字节一致）。
    // ⚠️ 别再搬回组件里 —— 它们和组件状态无关，放回去只会重新引入上面的浪费。
    function htmlToMd(root) {
      var fnDefs = [];
      // 对齐：execCommand('justifyCenter'/'justifyRight') 会在块元素上留 align 属性
      // 或 text-align 内联样式。markdown 没有对齐语法，存成 ::: center/right 围栏，
      // 渲染端 renderBlocks 负责转回 <div style="text-align:...">
      function blockAlign(el) {
        if (!el || !el.getAttribute) return "";
        var a = (el.getAttribute("align") || "").toLowerCase();
        if (a === "center" || a === "right") return a;
        var m = (el.getAttribute("style") || "").match(/text-align\s*:\s*(center|right)/i);
        if (m) return m[1].toLowerCase();
        try { var ta = el.style && el.style.textAlign; if (ta === "center" || ta === "right") return ta; } catch (_) {}
        return "";
      }
      function withAlign(al, md) {
        if (!al) return md;
        return "::: " + al + "\n" + md.replace(/\n*$/, "\n") + ":::\n";
      }
      function withFence(kind, md) {
        return "::: " + kind + "\n" + md.replace(/\n*$/, "\n") + ":::\n";
      }
      // 编辑器里 <img>/<a> 的 src/href 是 host 读文件接口地址（插入时就要能显示）；
      // 存盘换回 attachments/ 相对路径，md 文件保持可携带、跟着画布文件夹走
      function assetMdPath(u) {
        var m = String(u).match(/^\/api\/canvas\/file\?name=([^&]+)$/);
        if (m) {
          try {
            var d = decodeURIComponent(m[1]);
            if (d.indexOf("attachments/") === 0) return d;
          } catch (_) {}
        }
        return u;
      }
      function w(n) {
        if (n.nodeType === 3) return n.nodeValue.replace(/\u00a0/g, " ");
        if (n.nodeType !== 1) return "";
        // ⚠️ 脚注区域必须在 switch 之前拦截：.footnotes 是 <div>，
        // 走 case "div" 会把它当普通正文输出，脚注定义就退化成
        // "脚注 1 的内容 [↩](#fnref-1)" 这种半 markdown 的残渣。
        if (n.classList && n.classList.contains('footnotes')) {
          var lis = n.querySelectorAll('li');
          for (var li2 = 0; li2 < lis.length; li2++) {
            var liId = lis[li2].getAttribute('id') || '';
            var liLabel = liId.indexOf('fn-') === 0 ? liId.slice(3) : '';
            if (!liLabel) continue;
            // 逐子节点序列化，跳过返回链接 ↩（href="#fnref-*"），保留其余行内格式
            var parts = [];
            var kids = lis[li2].childNodes || [];
            for (var ki = 0; ki < kids.length; ki++) {
              var kid = kids[ki];
              if (kid.nodeType === 1) {
                var kh = (kid.getAttribute && kid.getAttribute('href')) || '';
                if (kh.indexOf('#fnref-') === 0) continue;
              }
              parts.push(w(kid));
            }
            var liContent = parts.join('').replace(/\s*↩\s*$/, '').trim();
            fnDefs.push('[^' + liLabel + ']: ' + liContent);
          }
          return '';
        }
        var t = n.tagName ? n.tagName.toLowerCase() : "";
        if (t === "br") return "\n";
        var inner = Array.prototype.map.call(n.childNodes || [], w).join("");
        switch (t) {
          case "div": case "p": {
            // 高亮块：mdToHtml 渲染 ::: highlight 时打的 class，序列化回围栏
            if (t === "div" && n.classList && n.classList.contains("ccv-hl")) {
              return withFence("highlight", inner);
            }
            return withAlign(blockAlign(n), inner + "\n");
          }
          case "h1": return withAlign(blockAlign(n), "# " + inner + "\n");
          case "h2": return withAlign(blockAlign(n), "## " + inner + "\n");
          case "h3": return withAlign(blockAlign(n), "### " + inner + "\n");
          case "h4": return withAlign(blockAlign(n), "#### " + inner + "\n");
          case "h5": return withAlign(blockAlign(n), "##### " + inner + "\n");
          case "h6": return withAlign(blockAlign(n), "###### " + inner + "\n");
          case "img": {
            var iSrc = n.getAttribute && n.getAttribute("src") || "";
            var iAlt = n.getAttribute && n.getAttribute("alt") || "";
            return iSrc ? "![" + iAlt + "](" + assetMdPath(iSrc) + ")" : "";
          }
          case "ul": case "ol": return renderListMd(n, "");
          case "li": {
            var pN = n.parentNode;
            var pOrdered = pN && pN.tagName && pN.tagName.toLowerCase() === "ol";
            return serializeLi(n, pOrdered ? "1. " : "- ", "", pOrdered ? "   " : "  ");
          }
          case "strong": case "b": return inner ? "**" + inner + "**" : "";
          case "em": case "i": return inner ? "*" + inner + "*" : "";
          // markdown 没有下划线语法，用 ++文字++ 扩展标记存（渲染端 im 负责转回 <u>）。
          // 之前直接存 <u> 原始标签，mdToHtml 的 esc 会把它转义成字面文字，重开画布就露馅
          case "u": case "ins": return inner ? "++" + inner + "++" : "";
          // 高亮：==文字== ↔ <mark>
          case "mark": return inner ? "==" + inner + "==" : "";
          case "strike": case "s": case "del": return inner ? "~~" + inner + "~~" : "";
          case "code": return "`" + inner + "`";
          case "pre": {
            // 语言标记从 mdToHtml 打在 <pre data-lang> 上取回；没有就是裸围栏
            var pLang = (n.getAttribute && n.getAttribute("data-lang")) || "";
            return "\n```" + pLang + "\n" + (n.textContent || "") + "\n```\n";
          }
          case "blockquote": return inner.trim() ? inner.trim().split("\n").map(l => "> " + l).join("\n") + "\n" : "";
          case "table": {
            // <table> 必须显式序列化成 markdown 表格；走 default 会把单元格文本
            // 压成一坨（含 ` 的 code 单元格混在一起），重新打开就没格式了
            var tblTrs = n.querySelectorAll ? n.querySelectorAll("tr") : [];
            if (!tblTrs.length) return "";
            var tblRows = [], tblW = 0;
            for (var trI = 0; trI < tblTrs.length; trI++) {
              var tds = tblTrs[trI].querySelectorAll("th,td");
              if (!tds.length) continue;
              var rowArr = [];
              for (var tdI = 0; tdI < tds.length; tdI++) {
                var cellMd = Array.prototype.map.call(tds[tdI].childNodes || [], w).join("");
                cellMd = cellMd.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim();
                rowArr.push(cellMd);
              }
              if (rowArr.length > tblW) tblW = rowArr.length;
              tblRows.push(rowArr);
            }
            if (!tblRows.length) return "";
            var tblOut = [];
            for (var trJ = 0; trJ < tblRows.length; trJ++) {
              while (tblRows[trJ].length < tblW) tblRows[trJ].push("");
              tblOut.push("| " + tblRows[trJ].join(" | ") + " |");
              if (trJ === 0) {
                var sepArr = [];
                for (var scI = 0; scI < tblW; scI++) {
                  // 对齐（2026-10-15 加）：从**第一行**对应单元格的 inline text-align 读 ✓
                  //   （单元格里的块级元素也可能带 text-align —— execCommand('justifyCenter')
                  //     就是写在那上面的 ✗ 所以两处都看 ✓）
                  //   左 / 默认 → 写裸 --- ✓（左是 markdown 的默认 ✓ 文件更干净 ✓）
                  var al = "";
                  try {
                    var c0 = tblTrs[0].querySelectorAll("th,td")[scI];
                    var stA = (c0 && c0.getAttribute("style")) || "";
                    var amA = stA.match(/text-align:\s*(left|center|right)/);
                    if (!amA && c0 && c0.firstElementChild) {
                      var stB = c0.firstElementChild.getAttribute("style") || "";
                      var amB = stB.match(/text-align:\s*(left|center|right)/);
                      if (amB) amA = amB;
                    }
                    if (amA) al = amA[1];
                  } catch (_) {}
                  sepArr.push(al === "center" ? ":---:" : (al === "right" ? "---:" : "---"));
                }
                tblOut.push("| " + sepArr.join(" | ") + " |");
              }
            }
            var tblMd = "\n" + tblOut.join("\n") + "\n";
            // ── 列宽（2026-10-15 加）──────────────────────────────────
            // 拖动列边界之后 DOM 里会有 <colgroup><col style="width:40%"> ✓
            // 把它序列化成紧随表格的一行注释：<!-- ccv-table: 40,60 -->
            // mdToHtml 读它并把 <colgroup> 放回去 ✓（往返保真 ✓）
            // 全是 auto（没有 colgroup / 宽度都是 auto）就不写注释 ✓ 保持文件干净 ✓
            try {
              var colEls = n.querySelectorAll ? n.querySelectorAll("colgroup col") : [];
              var colWs = [];
              for (var ci2 = 0; ci2 < colEls.length; ci2++) {
                var st2 = colEls[ci2].getAttribute("style") || "";
                var mw = st2.match(/width:\s*([\d.]+)%/);
                colWs.push(mw ? Math.round(parseFloat(mw[1])) : 0);
              }
              var hasW = false;
              for (var wi = 0; wi < colWs.length; wi++) { if (colWs[wi] > 0) { hasW = true; break; } }
              if (hasW) tblMd += "<!-- ccv-table: " + colWs.join(",") + " -->\n";
            } catch (_) {}
            // ── 行高（2026-10-15 加）──────────────────────────────────
            // 拖过行边界之后 <tr> 上会有 style="height:32px" ✓
            // 序列化成另一行注释：<!-- ccv-table-h: 32,auto -->
            // auto = 没拖过（由内容撑开 ✓）→ 一个都没拖过就不写注释 ✓ 保持文件干净 ✓
            try {
              var trEls = n.querySelectorAll ? n.querySelectorAll("tr") : [];
              var rowHs = [];
              var hasH = false;
              for (var ri2 = 0; ri2 < trEls.length; ri2++) {
                var st3 = trEls[ri2].getAttribute("style") || "";
                var mh = st3.match(/height:\s*(\d+(?:\.\d+)?)px/);
                var hv = mh ? Math.round(parseFloat(mh[1])) : 0;
                if (hv > 0) hasH = true;
                rowHs.push(hv > 0 ? hv : "auto");
              }
              if (hasH) tblMd += "<!-- ccv-table-h: " + rowHs.join(",") + " -->\n";
            } catch (_) {}
            return tblMd;
          }
          case "a":
            var href = n.getAttribute && n.getAttribute("href") || "";
            // 脚注引用链接：<a href="#fn-label">...</a> → [^label]
            if (href.indexOf("#fn-") === 0) {
              return "[^" + href.replace("#fn-", "") + "]";
            }
            return "[" + inner + "](" + assetMdPath(href) + ")";
          case "hr": return "\n---\n";
          case "sup":
            // 脚注引用：<sup><a href="#fn-label">[label]</a></sup>
            var aTag = n.querySelector ? n.querySelector('a[href^="#fn-"]') : null;
            if (!aTag) {
              // 兼容：遍历子节点找 a
              var children = Array.prototype.slice.call(n.childNodes);
              for (var ci = 0; ci < children.length; ci++) {
                if (children[ci].nodeType === 1 && children[ci].tagName.toLowerCase() === 'a') {
                  var h = children[ci].getAttribute('href') || '';
                  if (h.indexOf('#fn-') === 0) { aTag = children[ci]; break; }
                }
              }
            }
            if (aTag) {
              var href2 = aTag.getAttribute('href') || '';
              var label = href2.replace('#fn-', '');
              return '[^' + label + ']';
            }
            return inner;
          default:
            // 脚注引用 span：<span id="fnref-label">...</span> → [^label]
            if (n.id && n.id.indexOf("fnref-") === 0) {
              return "[^" + n.id.replace("fnref-", "") + "]";
            }
            return inner;
        }
      }
      // 列表递归序列化：把 <ul>/<ol>（含嵌套子列表、任务列表复选框）还原成带缩进的 Markdown
      function renderListMd(node, pad) {
        var isOl = node.tagName.toLowerCase() === "ol";
        var unit = isOl ? "   " : "  ";
        var childPad = pad + unit;
        var liOut = [];
        var liNum = 0;
        var kids = node.childNodes || [];
        for (var x = 0; x < kids.length; x++) {
          var el = kids[x];
          if (!el || el.nodeType !== 1) continue;
          var lt = el.tagName.toLowerCase();
          if (lt === "ul" || lt === "ol") {
            // 子列表作为兄弟节点（contentEditable 偶尔这样存）→ 整体缩进并入上一级
            var sub = renderListMd(el, childPad).replace(/^\n+/, "").replace(/\n+$/, "");
            if (sub) liOut.push(sub);
            continue;
          }
          if (lt !== "li") continue;
          liNum++;
          var marker = isOl ? (liNum + ". ") : "- ";
          liOut.push(serializeLi(el, marker, pad, childPad));
        }
        if (!liOut.length) return "";
        return "\n" + liOut.join("\n") + "\n";
      }
      function serializeLi(liEl, marker, pad, childPad) {
        // 任务列表：<li> 内含 <input type="checkbox"> → 还原成 - [ ] / - [x]
        var cb = liEl.querySelector ? liEl.querySelector('input[type="checkbox"],input[type=checkbox]') : null;
        var isTask = !!cb;
        var checked = isTask && (cb.hasAttribute("checked") || cb.checked);
        var parts = [];
        var kids = liEl.childNodes || [];
        for (var k = 0; k < kids.length; k++) {
          var kid = kids[k];
          if (kid.nodeType === 1) {
            var kn = kid.tagName.toLowerCase();
            if (kn === "input") continue; // 跳过复选框本身
            if (kn === "ul" || kn === "ol") {
              parts.push("\n" + renderListMd(kid, childPad).replace(/^\n+/, "").replace(/\n+$/, ""));
              continue;
            }
          }
          parts.push(w(kid));
        }
        var inner = parts.join("").replace(/^\n+/, "").replace(/\n+$/, "");
        // 任务列表：mdToHtml 渲染成 `<input …> 内容`，跳过 input 后那个前导空格
        // 会留在文本节点里，拼出来就是 "- [ ]  内容"（两个空格）。这里吃掉它。
        if (isTask) inner = inner.replace(/^[ \t]+/, "");
        var lns = inner.split("\n");
        var out = pad + (isTask ? ("- [" + (checked ? "x" : " ") + "] ") : marker) + lns[0];
        for (var j = 1; j < lns.length; j++) {
          var ln = lns[j];
          // ⚠️ 嵌套列表已经由 renderListMd(kid, childPad) 按 childPad 缩进过了，
          //    这里再加一次 pad 会变成双倍缩进（三级列表 4 空格漂成 6 空格）。
          //    判据：已带前导空白 = 自己管好了缩进，直接原样输出；空行保持空。
          out += "\n" + (ln === "" ? "" : (/^[ \t]/.test(ln) ? ln : pad + ln));
        }
        return out;
      }
      var md = w(root).replace(/\n{3,}/g, "\n\n").trim();
      // 追加脚注定义
      if (fnDefs.length > 0) {
        md += '\n\n' + fnDefs.join('\n');
      }
      return md;
    }

    function mdToHtml(src) {
      if (!src) return "";
      function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
      // 附件相对路径（attachments/…）重写成 host 读文件接口；编辑器里才能显示。
      // 存盘的 md 始终保持相对路径，画布文件夹整个挪走/换机器都不断链
      function resolveAssetUrl(u) {
        if (/^attachments\//.test(u)) return "/api/canvas/file?name=" + encodeURIComponent(u)
        return u
      }
      function im(s) {
        // ⚠️ 行内代码必须「先抽出、后还原」。
        //    代码跨度里的 * ~ = + 等字符不是标记。若先把代码换成 <code> HTML、
        //    再跑强调规则，`\*([^*]+)\*` 会跨过 <code> 边界配对，生成非法嵌套
        //    （<em>…<code>…</em>…</code>）；浏览器纠正该 DOM 后，htmlToMd 再把它
        //    序列化回 markdown，反引号位置就错乱了 —— 文档被静默破坏。
        //    实例：**移除全部 `emit(EV.*)` 调用** 会变成 **移除全部 `emit(EV.`*`)` 调用**。
        //    做法：先把代码替换成不含标记字符的占位符，跑完全部行内规则再还原。
        var codes = []
        var body = esc(s).replace(/`([^`]+)`/g, function (_mc, code) {
          codes.push(code)
          return '\u0000C' + (codes.length - 1) + '\u0000'
        })
        var out = body
          // 兼容旧版直接存进 md 的 <u> 原始标签（已被 esc 转义成 &lt;u&gt;）→ 转回真下划线
          .replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/g, '<u>$1</u>')
          // 兼容旧版 htmlToMd 产生的 [[label]](#fn-label) 手写链接 → 转成规范脚注引用
          .replace(/\[\[([^\]]+)\]\]\(#fn-([^)]+)\)/g, '<a href="#fn-$2" id="fnref-$2" contenteditable="false" style="vertical-align:super;font-size:.75em;color:#3b82f6;cursor:pointer;text-decoration:none">[$2]</a>')
          // ⚠️ 图片必须先于链接规则处理：!\[alt\](src) 里的 [alt](src) 会被链接
          // 规则啃掉，渲染成 !<a href="src">alt</a> 这种残骸
          .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, function (_m0, alt, src) {
            return '<img src="' + resolveAssetUrl(src) + '" alt="' + alt + '" style="max-width:100%;height:auto;vertical-align:middle"/>'
          })
          .replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (_m1, txt, href) {
            // title 悬停显示 md 里写的原始地址；esc 不管引号，title 属性里自己补 &quot;
            return '<a href="' + resolveAssetUrl(href) + '" title="' + String(href).replace(/"/g, '&quot;') + '">' + txt + '</a>'
          })
          // 注：代码跨度已在上面抽走，这里的 * 只可能是真标记，不会跨界误配对
          .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
          .replace(/\*([^*]+)\*/g, "<em>$1</em>")
          .replace(/~~([^~]+)~~/g, "<del>$1</del>")
          .replace(/\+\+([^+]+)\+\+/g, "<u>$1</u>")
          .replace(/==([^=]+)==/g, "<mark>$1</mark>")
          .replace(/\[\^([^\]]+)\](?!:)/g, '<a href="#fn-$1" id="fnref-$1" contenteditable="false" style="vertical-align:super;font-size:.75em;color:#3b82f6;cursor:pointer;text-decoration:none">[$1]</a>')
        // 还原代码跨度（内容在 esc 阶段已转义，直接放回）
        return out.replace(/\u0000C(\d+)\u0000/g, function (_mr, idx) {
          return '<code>' + codes[Number(idx)] + '</code>'
        })
      }
      // 块级渲染（可递归：blockquote 内部再走一遍同样的块解析，支持引用里套表格/列表）
      function buildTable(ls) {
        var rows = [];
        for (var k = 0; k < ls.length; k++) {
          if (k === 1) continue; // 第二行是 |---|---| 分隔行
          var raw = ls[k].trim().replace(/^\|/, "").replace(/\|$/, "");
          var cells = raw.split("|").map(function (c) { return im(c.trim()); });
          rows.push(cells);
        }
        var tbl = "<table>";
        for (var k2 = 0; k2 < rows.length; k2++) {
          var tag = k2 === 0 ? "th" : "td";
          tbl += "<tr>" + rows[k2].map(function (c) { return "<" + tag + ">" + c + "</" + tag + ">"; }).join("") + "</tr>";
        }
        return tbl + "</table>";
      }
      function renderBlocks(src2) {
        var lines = String(src2).split("\n"), out = [], i = 0, inCode = false, codeBuf = [];
        // 开围栏那一行本身不进 codeBuf，但它尾巴上的语言标记（```js）必须留下 ——
        // 否则往返一次语言就没了（htmlToMd 只能输出裸围栏）。
        // 存在 <pre data-lang> 上，htmlToMd 的 case "pre" 再读回来。
        var codeLang = "";
        while (i < lines.length) {
          var l = lines[i];
          if (/^```/.test(l)) {
            if (!inCode) { inCode = true; codeBuf = []; codeLang = String(l).replace(/^```/, "").trim(); }
            else { out.push("<pre" + (codeLang ? ' data-lang="' + esc(codeLang) + '"' : "") + "><code>" + esc(codeBuf.join("\n")) + "</code></pre>"); inCode = false; codeLang = ""; }
            i++; continue;
          }
          if (inCode) { codeBuf.push(l); i++; continue; }
          var t = l.trim(); if (!t) { i++; continue; }
          var h2 = t.match(/^(#{1,6})\s+(.*)$/); if (h2) { out.push("<h" + h2[1].length + ">" + im(h2[2]) + "</h" + h2[1].length + ">"); i++; continue; }
          if (/^(-{3,}|\*{3,})$/.test(t)) { out.push("<hr/>"); i++; continue; }
          // ::: 围栏：center/right/left 对齐 + highlight 高亮块，同一套机制，
          // 支持嵌套（depth 计数），内部递归渲染，标题/列表/引用放进去都行
          var alM = t.match(/^:::\s*(center|right|left|highlight)\s*$/i);
          if (alM) {
            var alInner = [], alDepth = 1;
            i++;
            while (i < lines.length) {
              var alT = lines[i].trim();
              if (/^:::\s*$/.test(alT)) { alDepth--; if (!alDepth) { i++; break; } }
              else if (/^:::\s*(center|right|left|highlight)\s*$/i.test(alT)) alDepth++;
              alInner.push(lines[i]); i++;
            }
            var alKind = alM[1].toLowerCase();
            out.push(alKind === "highlight"
              ? '<div class="ccv-hl">' + renderBlocks(alInner.join("\n")) + "</div>"
              : '<div style="text-align:' + alKind + '">' + renderBlocks(alInner.join("\n")) + "</div>");
            continue;
          }
          // 表格：本行含 |，且下一行是 |---|---| 形式的分隔行 → 收集连续 | 行成表
          if (t.indexOf("|") >= 0 && i + 1 < lines.length) {
            var next = lines[i + 1].trim();
            if (next.indexOf("|") >= 0 && next.indexOf("-") >= 0 && /^\|?[\s:|-]+\|?$/.test(next)) {
              var tblLines = [t];
              // ⚠️ 只 i+=1：分隔行也要进 tblLines（buildTable 靠 ls[1] 是分隔行来跳过它），
              // 若在这里 i+=2 跳过分隔行，第一行正文会被 buildTable 当分隔行吃掉
              i += 1;
              while (i < lines.length && lines[i].trim() && lines[i].indexOf("|") >= 0) { tblLines.push(lines[i].trim()); i++; }
              var tblHtml = buildTable(tblLines);
              // ── 列宽（2026-10-15 加）────────────────────────────────
              // 拖过列边界的表格，紧跟一行注释：<!-- ccv-table: 40,60 -->
              // 用注释而不是内嵌 HTML 表格：**表格保持 markdown 的可读形式** ✓
              // 注释在渲染时不可见 ✓ 也不会被当成正文 ✓
              // （markdown 表格语法本身没有宽高 ✗ —— 成熟 markdown 工具也是靠外挂信息 ✓）
              var wm = (lines[i] || "").trim().match(/^<!--\s*ccv-table:\s*([\d.,\s]+?)\s*-->$/);
              if (wm) {
                var ws = wm[1].split(",").map(function (x) { return parseFloat(x) || 0; });
                if (ws.length) {
                  var cg = "<colgroup>" + ws.map(function (x) {
                    return x > 0 ? '<col style="width:' + x + '%">' : "<col>";
                  }).join("") + "</colgroup>";
                  tblHtml = tblHtml.replace("<table>", "<table>" + cg);
                  i++;   // 吃掉注释行 ✓（别让它渲染出来）
                }
              }
              // ── 行高（2026-10-15 加）────────────────────────────────
              // 同一套思路，另一个标记：<!-- ccv-table-h: 32,auto -->
              // auto = 由内容撑开（成熟产品的默认行为 ✓）→ 不写 style ✓
              var hm = (lines[i] || "").trim().match(/^<!--\s*ccv-table-h:\s*([\d.,auto\s]+?)\s*-->$/);
              if (hm) {
                var hs = hm[1].split(",").map(function (x) {
                  var v = String(x).trim();
                  return (v === "auto" || v === "" || !(parseFloat(v) > 0)) ? 0 : Math.round(parseFloat(v));
                });
                if (hs.length) {
                  var trIdx = -1;
                  tblHtml = tblHtml.replace(/<tr>/g, function () {
                    trIdx++;
                    var h = hs[trIdx] || 0;
                    return h > 0 ? '<tr style="height:' + h + 'px">' : "<tr>";
                  });
                  i++;   // 吃掉注释行 ✓
                }
              }
              // ── 单元格对齐（2026-10-15 加）──────────────────────────
              // markdown 的**分隔行自带对齐语法** ✓ —— 这是标准 markdown ✓ 不用外挂注释 ✓
              //   | :--- | :---: | ---: |   →   左 / 中 / 右
              //   （只有左是默认，所以左可以不写冒号；中间/右边必须写 ✓）
              var sepLine = String(tblLines[1] || "").trim().replace(/^\|/, "").replace(/\|$/, "");
              var aligns = sepLine.split("|").map(function (cc) {
                var s2 = cc.trim();
                var lf = s2.charAt(0) === ":";
                var rt = s2.charAt(s2.length - 1) === ":";
                return (lf && rt) ? "center" : (rt ? "right" : (lf ? "left" : ""));
              });
              var anyAlign = false;
              for (var ai3 = 0; ai3 < aligns.length; ai3++) { if (aligns[ai3]) { anyAlign = true; break; } }
              if (anyAlign) {
                var cellIdx = -1;
                tblHtml = tblHtml.replace(/<(th|td)>/g, function (m0, tag) {
                  cellIdx++;
                  var a0 = aligns[cellIdx % Math.max(1, aligns.length)];
                  return a0 ? "<" + tag + ' style="text-align:' + a0 + '">' : m0;
                });
              }
              out.push(tblHtml);
              continue;
            }
          }
          // 引用：连续 > 行合并为一个 blockquote，内部递归块渲染
          if (/^>\s?/.test(t)) {
            var bqLines = [];
            while (i < lines.length && /^\s*>\s?/.test(lines[i])) { bqLines.push(lines[i].replace(/^\s*>\s?/, "")); i++; }
            out.push("<blockquote>" + renderBlocks(bqLines.join("\n")) + "</blockquote>");
            continue;
          }
          // 列表（支持嵌套缩进 + 任务列表 - [ ]/- [x]）：连续列表项（含缩进子项）合成嵌套 <ul>/<ol>
          if (/^\s*[-*+]\s+/.test(t) || /^\s*\d+[.)]\s+/.test(t)) {
            var listLines = [];
            while (i < lines.length) {
              var lm = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
              if (lm) { listLines.push(lines[i]); i++; continue; }
              break;
            }
            out.push(parseList(listLines));
            continue;
          }
          out.push("<p>" + im(t) + "</p>"); i++;
        }
      if (inCode) out.push("<pre" + (codeLang ? ' data-lang="' + esc(codeLang) + '"' : "") + "><code>" + esc(codeBuf.join("\n")) + "</code></pre>");
      return out.join("\n");
    }
      // 列表解析：把一组列表行（含缩进子项）解析成嵌套树，再渲染成 <ul>/<ol>。
      // 支持 - * + 无序、1. 有序、以及任务列表 - [ ] / - [x]（渲染成复选框）。
      function parseList(listLines) {
        var items = [];
        for (var k = 0; k < listLines.length; k++) {
          var m = listLines[k].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
          if (!m) continue;
          var indent = m[1].replace(/\t/g, "  ").length;
          items.push({ indent: indent, ordered: /\d/.test(m[2]), content: m[3] });
        }
        if (!items.length) return "";
        // 栈式嵌套：indent 严格大于栈顶才作为子项
        var root = { children: [] };
        var stack = [{ indent: -1, node: root }];
        for (var a = 0; a < items.length; a++) {
          var it = items[a];
          while (stack.length > 1 && it.indent <= stack[stack.length - 1].indent) stack.pop();
          var parent = stack[stack.length - 1].node;
          var node = { ordered: it.ordered, content: it.content, children: [] };
          parent.children.push(node);
          stack.push({ indent: it.indent, node: node });
        }
        function renderNodes(ns) {
          if (!ns.length) return "";
          var tag = ns[0].ordered ? "ol" : "ul";
          var html = "<" + tag + ">";
          for (var i = 0; i < ns.length; i++) html += "<li>" + renderItem(ns[i]) + "</li>";
          return html + "</" + tag + ">";
        }
        function renderItem(n) {
          var inner = renderItemContent(n.content);
          if (n.children && n.children.length) inner += renderNodes(n.children);
          return inner;
        }
        function renderItemContent(content) {
          var tm = content.match(/^\[([ xX])\]\s+(.*)$/);
          if (tm) {
            var ck = tm[1].toLowerCase() === "x" ? " checked" : "";
            return '<input type="checkbox"' + ck + '> ' + im(tm[2]);
          }
          return im(content);
        }
        return renderNodes(root.children);
      }
      // 第一遍：收集脚注定义（[^label]: 内容），不进正文
      var lines0 = String(src).split("\n");
      var footnotes = {}, mainLines = [];
      var i0 = 0;
      while (i0 < lines0.length) {
        var l0 = lines0[i0];
        var fnDef = l0.match(/^\[\^([^\]]+)\]:\s*(.*)$/);
        if (fnDef) {
          var label0 = fnDef[1], content0 = fnDef[2];
          // 多行脚注定义：后续缩进行属于同一脚注
          while (i0 + 1 < lines0.length && /^\s+/.test(lines0[i0 + 1]) && !/^\[\^/.test(lines0[i0 + 1].trim())) {
            i0++;
            content0 += " " + lines0[i0].trim();
          }
          footnotes[label0] = content0;
          i0++;
          continue;
        }
        mainLines.push(l0);
        i0++;
      }
      var bodyHtml = renderBlocks(mainLines.join("\n"));
      // 渲染脚注区域
      var fnKeys = Object.keys(footnotes);
      if (fnKeys.length > 0) {
        var fnOut = ['<div class="footnotes"><hr/><ol>'];
        fnKeys.forEach(function(label, idx) {
          fnOut.push('<li id="fn-' + label + '">' + im(footnotes[label]) + ' <a href="#fnref-' + label + '" contenteditable="false">↩</a></li>');
        });
        fnOut.push('</ol></div>');
        bodyHtml += "\n" + fnOut.join("\n");
      }
      return bodyHtml;
    }

    // ─── 把话布文档专属能力挂回 __ccvKit（公共骨架在 00-core.js）───
    //   查看器（lib/viewer-md.js）按老口径取用这些函数；实现仍然只有这一份。
    //   ⚠️ 这里不许出现"壳"的逻辑：只是把本文件的函数接到公共对象上。
    try {
      if (window.__ccvKit) {
        window.__ccvKit.mdToHtml = function (md) { try { return mdToHtml(md); } catch (_) { return ""; } };
        window.__ccvKit.htmlToMd = function (el) { try { return htmlToMd(el); } catch (_) { return null; } };
        window.__ccvKit.createScratch = function (rec) { try { ccvCreateScratch(rec); } catch (_) {} };
        window.__ccvKit.draftGet = function (id) { try { return draftGet(id); } catch (_) { return null; } };
        window.__ccvKit.draftSet = function (id, content, base) { try { draftSet(id, content, base); } catch (_) {} };
        window.__ccvKit.draftDropIf = function (id, md) { try { draftDropIf(id, md); } catch (_) {} };
        window.__ccvKit.draftDrop = function (id) { try { draftDrop(id); } catch (_) {} };
      }
    } catch (_) {}

      // ─── 两行顶栏样式 ────────────────────────────
      // 上行管话布（＋新建 / 文件名切换 / 全屏），下行管当前文档（保存 / 重载 / 关闭）。
      // hover 与 disabled 用内联 style 表达不了（内联优先级还会盖掉 CSS 的 hover），
      // 所以走 className + 注入 CSS；选择器统一带 .ccv-panel 前缀提权（面板根自己的
      // class，悬浮/停靠两种摆法都命中），因此不需要 !important。
      ensureStyle('ccv-hdr2-style',
         [
          '.ccv-panel .ccv-head{display:flex;flex-direction:column;flex:0 0 auto;min-width:0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.25))}',
          '.ccv-panel .ccv-row{display:flex;align-items:center;gap:6px;padding:5px 8px;flex-wrap:nowrap;overflow:visible;min-width:0}',
          '.ccv-panel .ccv-row-top{position:relative}',
          '.ccv-panel .ccv-row-doc{border-top:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.14))}',
          '.ccv-panel .ccv-ibtn{width:26px;height:26px;display:flex;align-items:center;justify-content:center;background:transparent;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:6px;color:inherit;cursor:pointer;font-size:13px;font-family:inherit;line-height:1;padding:0;flex:0 0 auto;white-space:nowrap}',
          '.ccv-panel .ccv-ibtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.15))}',
          '.ccv-panel .ccv-ibtn:disabled{opacity:.35;cursor:default}',
          '.ccv-panel .ccv-ibtn:disabled:hover{background:transparent}',
          '.ccv-panel .ccv-tbtn{padding:4px 9px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:6px;background:transparent;color:inherit;font-size:12px;font-family:inherit;cursor:pointer;flex:0 0 auto;white-space:nowrap;line-height:1.4}',
          '.ccv-panel .ccv-tbtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.15))}',
          '.ccv-panel .ccv-tbtn:disabled{opacity:.35;cursor:default}',
          '.ccv-panel .ccv-tbtn:disabled:hover{background:transparent}',
          '.ccv-panel .ccv-chip{display:flex;align-items:center;gap:6px;padding:4px 6px 4px 8px;background:rgba(128,128,128,.08);border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.3));border-radius:7px;max-width:240px;min-width:56px;flex:0 1 auto;font-size:13px;color:inherit;cursor:pointer;user-select:none}',
          '.ccv-panel .ccv-chip:hover{filter:brightness(1.06)}',
          '.ccv-panel .ccv-chipwrap{position:relative;display:flex;min-width:0;flex:0 1 auto}',
          '.ccv-panel .ccv-chip-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1 1 auto;min-width:0}',
          '.ccv-panel .ccv-chip-caret{flex:0 0 auto;font-size:10px;line-height:1;opacity:.65}',
          '.ccv-panel .ccv-spacer{flex:1 1 0%;min-width:6px}',
          '.ccv-panel .ccv-ninput{width:150px;flex:0 1 auto;min-width:64px;padding:4px 8px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.35));border-radius:6px;background:transparent;color:inherit;font-size:13px;font-family:inherit;outline:none;line-height:1.4}',
          '.ccv-panel .ccv-drop{position:absolute;top:calc(100% + 3px);left:0;z-index:60;min-width:200px;max-width:min(260px,80vw);max-height:52vh;overflow-y:auto;background:var(--dsw-alias-bg-layer-2,#fff);border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:8px;padding:4px;box-shadow:0 4px 14px rgba(0,0,0,.12)}',
          '.ccv-panel .ccv-drop-item{display:block;width:100%;text-align:left;padding:6px 8px;border:none;background:transparent;color:inherit;font-size:13px;font-family:inherit;cursor:pointer;border-radius:5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-sizing:border-box}',
          '.ccv-panel .ccv-drop-item:hover{background:rgba(128,128,128,.12)}',
          '.ccv-panel .ccv-drop-item[data-on="1"]{font-weight:600;background:rgba(128,128,128,.1)}',
          '.ccv-panel .ccv-drop-row{display:flex;align-items:center;gap:4px}',
          '.ccv-panel .ccv-drop-row .ccv-drop-item{flex:1 1 auto;min-width:0}',
          '.ccv-panel .ccv-drop-x{flex:0 0 auto;width:20px;height:24px;border:none;background:transparent;color:inherit;opacity:.45;cursor:pointer;font-size:14px;line-height:1;border-radius:4px}',
          '.ccv-panel .ccv-drop-x:hover{opacity:1;background:rgba(128,128,128,.18)}',
          '.ccv-panel .ccv-drop-empty{padding:8px;opacity:.6;font-size:12px;text-align:center}',
          '.ccv-panel .ccv-meter{font-size:11px;opacity:0;transition:opacity .15s ease;white-space:nowrap;user-select:none;font-variant-numeric:tabular-nums;flex:0 0 auto}',
          // 脚注区域样式
          '.ccv-panel .ccv-editor .footnotes{margin-top:16px;padding-top:8px;font-size:13px;color:var(--dsw-alias-label-secondary,rgba(128,128,128,.85))}',
          '.ccv-panel .ccv-editor .footnotes hr{border:none;border-top:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.25));margin:0 0 8px}',
          '.ccv-panel .ccv-editor .footnotes ol{margin:0;padding-left:20px}',
          '.ccv-panel .ccv-editor .footnotes li{margin:4px 0;line-height:1.6}',
          '.ccv-panel .ccv-editor .footnotes a{color:#3b82f6;text-decoration:none}'
        ].join('\n')
      );
      // ─── Markdown 渲染样式（新 editor 用 .ccv-editor；旧 03-styles.js 的 .ccv-wysiwyg 已弃用）
      // ⚠️ 这份 CSS 文本要**借给查看器**用（见 lib/viewer-md.js）：
      //   面板的 markdown 样式作用域是 `.ccv-panel .ccv-editor`，而查看器的正文
      //   是 `[data-ccv-md-body]` —— 两处渲染用的是**同一个 mdToHtml**，
      //   所以差别只在样式：同一份 <table>，有边框就是表格，没边框就看起来像纯文本。
      //   2026-10-04 主人正是拿两张截图问"为什么两边显示不一样"。
      //   做法：**一份规则两处用**（换掉作用域前缀），不复制、不会漂移。
      var ccvMdCss = [
          '.ccv-panel .ccv-editor > *:first-child{margin-top:0}',
          '.ccv-panel .ccv-editor > *:last-child{margin-bottom:0}',
          '.ccv-panel .ccv-editor h1{font-size:1.6em;border-bottom:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));padding-bottom:.2em;margin:.6em 0 .4em;font-weight:600;line-height:1.3}',
          '.ccv-panel .ccv-editor h2{font-size:1.35em;margin:.7em 0 .45em;font-weight:600;line-height:1.35}',
          '.ccv-panel .ccv-editor h3{font-size:1.18em;margin:.7em 0 .45em;font-weight:600;line-height:1.35}',
          '.ccv-panel .ccv-editor h4{font-size:1.05em;margin:.7em 0 .45em;font-weight:600;line-height:1.35}',
          '.ccv-panel .ccv-editor h5{font-size:1em;margin:.7em 0 .45em;font-weight:600;line-height:1.35}',
          '.ccv-panel .ccv-editor h6{font-size:.95em;margin:.7em 0 .45em;font-weight:600;line-height:1.35;color:var(--dsw-alias-label-secondary,rgba(0,0,0,.65))}',
          '.ccv-panel .ccv-editor p{margin:.5em 0}',
          // 空段落不显示。2026-10-11 主人报「查看器里引用块行距很大」：
          //   引用块原文是带空行的（`> **依据**…` / `> ` / `> **本文件回答一件事**…`），
          //   块渲染器**每一行都变成一个 <p>**（见 renderBlocks 末尾），空行就变成空段落
          //   → 每处多出一整行 + 边距 ≈ 52px，而正常行距只有 24.5px。
          //   面板里看不出来，是因为编辑区是 contentEditable —— 浏览器会把空段落吃掉/合并；
          //   查看器是纯静态 HTML，空段落原样保留，于是全暴露出来。
          //   两条都写上：`:empty` 管 `<p></p>`，`:has(> br:only-child)` 管 `<p><br></p>`。
          '.ccv-panel .ccv-editor p:empty{display:none}',
          '.ccv-panel .ccv-editor p:has(> br:only-child){display:none}',
          '.ccv-panel .ccv-editor blockquote{border-left:3px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4));margin:.6em 0;padding:4px 12px;opacity:.9;color:var(--dsw-alias-label-secondary,rgba(0,0,0,.7))}',
          '.ccv-panel .ccv-editor blockquote > *:first-child{margin-top:0}',
          '.ccv-panel .ccv-editor blockquote > *:last-child{margin-bottom:0}',
          '.ccv-panel .ccv-editor mark{background:rgba(250,204,21,.45);color:inherit;padding:0 2px;border-radius:3px}',
          '.ccv-panel .ccv-editor .ccv-hl{background:rgba(250,204,21,.16);border-left:3px solid rgba(234,179,8,.55);border-radius:6px;padding:8px 14px;margin:.6em 0}',
          '.ccv-panel .ccv-editor .ccv-hl > *:first-child{margin-top:0}',
          '.ccv-panel .ccv-editor .ccv-hl > *:last-child{margin-bottom:0}',
          // ⚠️ 2026-10-29 主人：「现在高亮块有问题」
          //   高亮块在**查看器**里没有任何样式 ✗
          //   上面那三条规则写在"面板样式表"（ccvStyle）里 ✗
          //   而查看器拿的是 mdCss（mdCssFor → 作用域替换）✗ → .ccv-hl 变成普通 div ✓
          //   → 高亮块在右侧文档里"没底色、没左边线"，看起来就是普通段落 ✓
          //   所以这里在 **mdCss** 里再写一份（面板与查看器共用同一条规则 ✓）
          '.ccv-panel .ccv-editor .ccv-hl{background:rgba(250,204,21,.16);border-left:3px solid rgba(234,179,8,.55);border-radius:6px;padding:8px 14px;margin:.6em 0}',
          '.ccv-panel .ccv-editor .ccv-hl p{margin:.2em 0}',
          // 行内高亮（==文字== ↔ <mark>）：查看器同样没有这条规则 ✗ → 浏览器默认的
          // 纯黄底 + 黑字，在深色主题里像一块"荧光砖" ✓ 一并收进来 ✓
          '.ccv-panel .ccv-editor mark{background:rgba(250,204,21,.28);color:inherit;padding:0 3px;border-radius:3px}',
          '.ccv-panel .ccv-editor input[type="checkbox"]{cursor:pointer}',
          '.ccv-panel .ccv-editor pre{background:var(--dsw-alias-markdown-code-block,rgba(128,128,128,.12));padding:10px 12px;border-radius:6px;overflow-x:auto;white-space:pre-wrap;margin:.6em 0;font-family:var(--font-mono,ui-monospace,Menlo,monospace);font-size:.95em}',
          '.ccv-panel .ccv-editor code{background:var(--dsw-alias-markdown-inline-code,rgba(128,128,128,.16));padding:1px 4px;border-radius:3px;font-family:var(--font-mono,ui-monospace,Menlo,monospace);font-size:.95em}',
          '.ccv-panel .ccv-editor pre code{background:transparent;padding:0;border-radius:0}',
          '.ccv-panel .ccv-editor ul,.ccv-panel .ccv-editor ol{padding-left:1.6em;margin:.5em 0}',
          '.ccv-panel .ccv-editor li{margin:.25em 0}',
          '.ccv-panel .ccv-editor ul ul,.ccv-panel .ccv-editor ol ol,.ccv-panel .ccv-editor ul ol,.ccv-panel .ccv-editor ol ul{margin:.2em 0}',
          '.ccv-panel .ccv-editor li input[type="checkbox"]{margin-right:.45em;vertical-align:middle;width:1em;height:1em}',
          '.ccv-panel .ccv-editor li:has(> input[type="checkbox"]){list-style:none;margin-left:-.2em}',
          '.ccv-panel .ccv-editor table{border-collapse:separate;border-spacing:0;margin:.8em 0;width:100%;max-width:100%;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.55));border-radius:6px;overflow:hidden}',
          '.ccv-panel .ccv-editor th,.ccv-panel .ccv-editor td{border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.55));padding:8px 12px;text-align:left;vertical-align:top}',
          '.ccv-panel .ccv-editor th{background:var(--dsw-alias-interactive-bg-active,rgba(128,128,128,.18));font-weight:600}',
          // ⚠️ 2026-10-29 主人（截图）：插入表格后**正文行高度塌成一条线**、表头却很高
          //   原因：空的 <td></td> 在 contentEditable 里没有行高 ✗（有文字的 <th> 有 ✓）
          //   双重保险：① 插入时给单元格放 <br>（viewer 的 insertTableHtml 已改）
          //            ② 这里给 :empty 补一条零宽字符 —— 就算 <br> 被删掉也不会塌 ✓
          '.ccv-panel .ccv-editor td:empty::after,.ccv-panel .ccv-editor th:empty::after{content:"\\200b"}',
          '.ccv-panel .ccv-editor tr:nth-child(even){background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.08))}',
          '.ccv-panel .ccv-editor tr:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(59,130,246,.08))}',
          '.ccv-panel .ccv-editor hr{border:none;border-top:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.3));margin:1em 0}',
          '.ccv-panel .ccv-editor a{color:#3b82f6;text-decoration:underline;cursor:pointer}',
          // 脚注引用 [1] 和文末 ↩ 不是网页链接，保持无下划线、不做手型
          '.ccv-panel .ccv-editor a[href^="#fn"]{text-decoration:none;cursor:default}',
          '.ccv-panel .ccv-editor img{max-width:100%;height:auto;vertical-align:middle}',
          '.ccv-panel .ccv-editor strong{font-weight:600}',
          '.ccv-panel .ccv-editor em{font-style:italic}',
          '.ccv-panel .ccv-editor del{text-decoration:line-through;opacity:.75}'
        ].join('\n')
      ensureStyle('ccv-md-style', ccvMdCss);
      // 借给查看器：把作用域前缀换成它正文的标记，同一份规则直接复用
      try {
        if (window.__ccvKit) {
          window.__ccvKit.mdCssFor = function (scope) {
            return ccvMdCss.split('.ccv-panel .ccv-editor').join(scope);
          };
        }
      } catch (_) {}

    // ─── 文档地址 / 打开文档 / 清单行（原 ccvMakeCanvasKit 区段，逐字搬运）───
    //   只有文档功能用得到：把磁盘路径拼成 dsh-resource 地址、点行打开文档、
    //   文档清单的每一行（CcvRow）。壳与 UI 话布都不认识这些。
      // ─── 文件路径 → dsh-resource 地址（2026-10-24 重写，照官方算法）───────
      //   ⚠️ 上一版的做法是"等查看器打开过文档后把地址模板登记到 window"✗
      //     → **先有鸡还是先有蛋** ✗ 没打开过文档就永远点不动 ✓
      //       （日志实测：反复报"还没拿到 dsh-resource 地址模板"✓）
      //
      //   ★ 正路：地址可以**自己拼** ✓ 官方源码里就有现成的算法 ★
      //     出处：@deepseek-ai/dsh-client-ui-sidebar-files/lib/client.js
      //       FILE_ADDRESS_PREFIX = "dsh-resource://file/"
      //       encodeSegment(s) = encodeURIComponent(s).replace(/%3A/gi, ":")   ← 盘符冒号保留
      //       encodePath(p)    = p.split("/").map(encodeSegment).join("/")
      //       sessionFileAddress(sid, p) =
      //         PREFIX + "session/" + encodeSegment(sid) + "/" + encodePath(p)
      //       fileAddressFor(sid, cwd, path)：
      //         绝对路径且**在 workspace 根之内** → 转成【相对根】的路径 ✓
      //         否则（根未知 / 在根之外）→ **保留绝对路径** ✓
      //
      //   ★ sessionId 从哪来：不用猜 ✓
      //     官方 FilesBody 的 props 就是 { useTabInfo, sessionId, useStore, actions, … }
      //     —— 也就是说 `sidebar.right.pane.tab` 这个槽**本来就把 sessionId 传给组件** ✓
      //     我原来的 CcvFeatureTab 没接 props ✗ 所以拿不到 ✓（这是第二处疏漏 ✓）
      //
      //   ⚠️ 反斜杠一律用 split/join ✓ 不用正则字面量 ✗（2026-10-22 就是这么崩的 ✓）
      //   ⚠️ 2026-10-26：编码/拼装本体已搬进 lib/ccv-logic.js ✓ 这里只做委托
      //      好处：同一套算法有 60 条 Node 断言守着 ✓ 不再靠"看着像对的" ✓
      var CCV_FILE_PREFIX = 'dsh-resource://file/'
      function ccvSessionFileAddress(sessionId, absPath) {
        var L = ccvLogic()
        if (L) return L.sessionFileAddress(sessionId, absPath)
        // 逻辑层没到（极早期）→ 明确报错并返回空 ✓ 不静默拼错 ✗
        ccvLog('拼地址失败：逻辑层未加载 ✗')
        return ''
      }
      // 打开一篇话布文档 ✓（主人要的"点一下跳过去"✓）
      //   ⚠️ 失败必须**说出来** ✗ 不能静默 ✓（这一轮就是静默才查了半天 ✓）
      function ccvOpenDoc(absPath, title, sessionId) {
        var t0 = Date.now()
        var p = String(absPath || '').trim()
        if (!p) { ccvLog('打开失败：这篇没有磁盘路径（还没落盘）✗'); return }
        var addr = ''
        try {
          addr = ccvSessionFileAddress(sessionId, p)
        } catch (e) { ccvLog('拼地址出错: ' + (e && e.message)) }
        if (!addr) {
          ccvLog('打开失败：拿不到 sessionId ✗（这个标签页的 props.sessionId 是空的 ✓）')
          return
        }
        // ★ 先把真实地址打出来 ✓ 出问题一眼能对照官方的编码形式 ★
        ccvLog('准备打开：' + (title || '') + ' ｜ session=' + String(sessionId).slice(0, 14)
          + '… ｜ 地址=' + addr)
        try {
          ccvCtx.sidebarRight.openResource(addr)
          ccvLog('已请求打开文档 ✓ ' + (title || '') + ' ｜ 调用耗时 ' + (Date.now() - t0) + 'ms')
        } catch (e) {
          // 官方注释：地址不合法 / 没人认领 → 抛异常（那是接线错误）
          ccvLog('打开文档失败 ✗ ' + ((e && e.message) || e) + ' ｜ 地址=' + addr)
          try {
            if (window.__ccvKit && window.__ccvKit.toast) {
              window.__ccvKit.toast('打开失败：' + ((e && e.message) || '地址没被认领'), 'ccv-open-doc')
            }
          } catch (_) {}
        }
      }

      // ★ 清单每一行 = **独立子组件** ✓（2026-10-23 修空白）★
      //   ⚠️ 原来把 React.useState 写在了 .map() 回调里 ✗✗
      //     React 铁律：**Hooks 只能在组件顶层调用** ✗ 不能在循环/回调/条件里 ✓
      //     → 清单条数一变，hook 数量就变 ✗
      //     → 报「Rendered more hooks than during the previous render」✗
      //     → **这个标签页整个崩掉 → 只剩空白** ✓✓
      //   做法：抽成子组件 → 每个子组件自己管自己的 hover ✓
      //     它也是官方 dsh-client-ui-sidebar-files 的做法 ✓（树节点都是独立组件 ✓）
      // ★ 文件图标（16px，照官方文件树用 FileTypeIcon 的尺寸/颜色）★
      //   官方行里是 primitives 的 FileTypeIcon(size 16) + className fileIcon ✓
      //   我们的侧模块拿不到 primitives ✗ 所以画一个同风格的"文档纸"图标 ✓
      function CcvFileGlyph(props) {
        var size = (props && props.size) || 16
        return h('svg', {
          width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.6,
          strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
        },
          h('path', { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z' }),
          h('path', { d: 'M14 3v5h5' }))
      }

      function CcvRow(props) {
        var c = props.canvas || {}
        var sessionId = props.sessionId || ''
        // ⚠️ 清单里那个字段叫 **filePath** ✓ 不是 path ✗
        //   （host 的 canvas.list 原来只回 hasFile ✗ → 前端根本拿不到路径 ✓
        //     2026-10-22 一并补上了 filePath ✓ 见 src/host/06-rpc.js ✓）
        var fp = c.filePath || c.path || ''
        var canOpen = !!String(fp).trim()
        var hover = React.useState(false)      // ← 组件顶层 ✓ 合法 ✓
        var hv = hover[0], setHv = hover[1]
        return h('div', {
          onClick: canOpen ? function () { ccvOpenDoc(fp, c.title, sessionId) } : undefined,
          onMouseEnter: canOpen ? function () { setHv(true) } : undefined,
          onMouseLeave: canOpen ? function () { setHv(false) } : undefined,
          title: canOpen ? ('打开：' + fp + '\n（可以拖到别的分组里）') : '（还没落盘，打不开）',
          role: 'button',
          // ★ 可拖动（2026-10-24 主人要「自由拖动改分组」）★
          //   只带 id ✓ 主机端按 id 改 .sessions/*.json 的 id 数组 ✓ 文件不动 ✓
          draggable: canOpen ? 'true' : 'false',
          onDragStart: canOpen ? function (e) {
            try {
              e.dataTransfer.setData('text/plain', c.id)
              e.dataTransfer.effectAllowed = 'move'
              e.currentTarget.style.opacity = '0.5'
            } catch (_) {}
          } : undefined,
          onDragEnd: canOpen ? function (e) {
            try { e.currentTarget.style.opacity = '1' } catch (_) {}
          } : undefined,
          style: Object.assign({}, CCV_ROW_BASE, {
            cursor: canOpen ? 'pointer' : 'default',
            opacity: canOpen ? 1 : 0.55,
            background: (canOpen && hv) ? 'var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12)))' : '0 0',
          }),
        },
          h('span', { style: { display: 'flex', flex: 'none', color: 'var(--dsw-alias-label-tertiary,#6b7280)' } },
            h(CcvFileGlyph, { size: 16 })),
          h('span', {
            style: {
              whiteSpace: 'nowrap', textOverflow: 'ellipsis',
              minWidth: 0, overflow: 'hidden',
            },
          }, c.title || c.id))
      }

    // ─── 清单数据层：按会话分组 / 缓存 / 预取（原 ccvMakeCanvasTab 区段逐字搬运）───

      // ─── 右侧栏「话布」标签页（2026-10-24 改成两级）───────────────────
      //   主人原话：「这一页是话布功能选页，清单应该放到话布文档二级菜单里」
      //   → 一级页 = **功能入口**（话布文档 / 规划中的功能）
      //     二级页 = **话布文档**（文档清单 ✓ 点一下跳到那篇 ✓ + 返回）
      //   ⚠️ 用组件内一个 view 状态切页 ✓ 不需要路由 ✓ 简单可靠 ✓
      //   ⚠️ **必须接 props** ✗ —— sessionId 就在这里 ✓（官方 FilesBody 同款 ✓）
      //      我原来写成 CcvFeatureTab() 不带参数 → 永远拿不到 sessionId ✓
      //
      // ★ 2026-10-24 第二轮：清单**按会话分组** ★
      //   主人原话：「清单页做分组，按会话名来分组，把当前会话的组置顶并展开，
      //              别的会话默认收起」
      //   数据：/api/canvas/list?scope=groups ✓（本轮新增的分支 ✓）
      //         groups: [{ sid, activeId, ids }]  canvases: 全量元数据
      //   会话名：ccvCtx.sessions.list.getSnapshot().byId[sid].displayTitle ✓
      //     —— 官方里就是这么命令式读的（client.js 里到处是
      //        `ccvCtx.sessions.list.getSnapshot().byId[...]`）✓
      //     ⚠️ 不用 useSessions 那个 hook ✓ 免得在"可能不存在"的 prop 上
      //        做条件式 hook 调用（那会违反 hook 规则 ✓ 上次就是这么白的 ✓）
      //   默认展开：**只有当前会话**（s.open 里没有这个 sid 时，看它是不是当前会话 ✓）
      //     → 这样不需要在数据到达时初始化状态 ✓ 少一处时序 bug ✓
      // 把接口数据按会话分好组 ✓（当前会话置顶 ✓ 其余按最新更新倒序 ✓）
      //
      // ★ 2026-10-24：旧哈希键「反着撞一遍」★
      //   老键 = "sess-" + hash(侧栏里那行会话名) ✓ 哈希虽单向，
      //   但**名字我这儿有**（ccvCtx.sessions.list 里就有 displayTitle）✓
      //   → 对每个已知会话算一遍 hash(displayTitle)，撞上哪个旧键，那组就是它 ✓
      //   算法与输入已被日志实证（hash("DeepSeek Harness") = qberq7 ✓
      //   hash("默认会话") = 1nbvho8 ✓ 都对上了）✓
      //   撞不上的（default、老命名 xxx-hash）→ 显示「旧记录」✓ 由拖动解决 ✓
      function ccvSessionsSnapshot() {
        try {
          var snap = ccvCtx.sessions && ccvCtx.sessions.list && ccvCtx.sessions.list.getSnapshot
            ? ccvCtx.sessions.list.getSnapshot() : null
          return (snap && snap.byId) || null
        } catch (_) { return null }
      }
      function ccvSessionTitleOf(byId, sid) {
        try {
          var row = byId ? byId[sid] : null
          if (row) return row.displayTitle || row.title || ''
        } catch (_) {}
        return ''
      }
      // 旧哈希键 → 真 sessionId（用已知会话名反算）
      //   ⚠️ 2026-10-26：算法已搬进 lib/ccv-logic.js ✓ 这里只做委托
      function ccvHashKeyMap(byId) {
        var L = ccvLogic()
        return L ? L.hashKeyMap(byId) : {}
      }
      // 分组拼装（当前会话置顶 / 旧键反查合并 / 未归属垫底）
      //   ⚠️ 同样是委托 ✓ 同一套规则有 60 条 Node 断言守着 ✓
      function ccvBuildGroups(data, curSid, byId) {
        var L = ccvLogic()
        if (!L) return { groups: [], total: (data && data.canvases || []).length }
        return L.buildGroups(data, curSid, byId, function (sid) { return ccvSessionTitleOf(byId, sid) })
      }

      // ★ 清单数据缓存 + 预取（2026-10-24 修「别的会话里要十多秒」）★
      //   实测证据：
      //     当前会话 清单加载耗时   11ms ✓
      //     刚换会话 清单加载耗时 9288ms ✗（同样的 14 组 / 20 篇 ✓ 接口一样快 ✓）
      //   机制：**换会话那一刻请求被排在队尾** ✓（宿主/浏览器主线程正忙 ✓）
      //         —— 不是我们的接口慢 ✓ 也不是渲染慢 ✓
      //   但有一个事实可以利用：`?scope=groups` 的返回**与会话无关** ✓
      //     （主机端这个分支压根不看 sid ✓ 全部会话 + 全部文档 ✓）
      //   → 于是：① 进标签页就【预取】✓ 不等点开二级页
      //           ② 20 秒内再用【直接用缓存】✓ 不再发请求
      //           ③ 缓存过期也先显示旧数据 ✓ 后台静默刷新 ✓（不让人对着"读取中"✓）
      var CCV_GROUPS_TTL = 20000
      var ccvGroupsCache = { at: 0, data: null, err: '' }
      function ccvFetchGroups(force) {
        var now = Date.now()
        if (!force && ccvGroupsCache.data && (now - ccvGroupsCache.at) < CCV_GROUPS_TTL) {
          return Promise.resolve({ data: ccvGroupsCache.data, err: '', ms: 0, cached: true })
        }
        var t0 = Date.now()
        return fetch('/api/canvas/list?scope=groups', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (d) {
            var data = { canvases: (d && d.canvases) || [], groups: (d && d.groups) || [] }
            var err = (d && d.ok === false) ? (d.error || '读不到') : ''
            ccvGroupsCache = { at: Date.now(), data: data, err: err }
            return { data: data, err: err, ms: Date.now() - t0, cached: false }
          })
          .catch(function (e) {
            return { data: null, err: (e && e.message) || '读不到', ms: Date.now() - t0, cached: false }
          })
      }

    // ─── 文档视图组件（原 CcvFeatureTab 里的 docs 分支，逐字搬运）───
    //   与原实现唯一的差别：state 归自己（2 个 hook），视图切换由壳负责；
    //   open（展开态）放模块级，切回首页再进来不丢。
    var ccvDocOpenState = {}

    function CcvDocsView(props) {
      var sessionId = (props && props.sessionId) || ''
      // 初始就吃缓存 ✓（第二次进二级页 = 立刻有内容 ✓ 不用等 ✓）
      var st = React.useState({
        loading: !ccvGroupsCache.data, err: ccvGroupsCache.err,
        data: ccvGroupsCache.data, open: ccvDocOpenState, rev: 0,
      })
      var s = st[0], setS = st[1]
      // 切到二级页 + 拖动后刷新 ✓（有缓存就直接显示 ✓ 过期才真去拉 ✓）
      //   视图切换由壳负责：本组件只在 view==='docs' 时挂载 → 不再判断 s.view
      React.useEffect(function () {
          var alive = true
          var force = !!s.rev                      // 拖动后必须真拉 ✓
          ccvFetchGroups(force).then(function (r) {
            if (!alive) return
            ccvLog('清单加载耗时 ' + r.ms + 'ms' + (r.cached ? '（缓存）' : '')
              + ' ｜ 组 ' + ((r.data && r.data.groups) || []).length
              + ' 个 ｜ 文档 ' + ((r.data && r.data.canvases) || []).length + ' 篇'
              + (r.err ? (' ✗ ' + r.err) : ''))
            setS(function (p) {
              if (!r.data) return Object.assign({}, p, { loading: false, err: r.err })
              return Object.assign({}, p, { data: r.data, loading: false, err: r.err })
            })
          })
          return function () { alive = false }
      }, [s.rev])

        // ★ 拖动改分组（2026-10-24 主人要求「我要能自由拖动改分组」）★
        //   只调一个主机端点 ✓ 主机端只改 .sessions/*.json 的 id 数组 ✓
        //   **文件、路径、内容一律不碰** ✓（主人已确认这条 ✓）
        var moveTo = function (docId, toSid) {
          if (!docId) return
          ccvLog('拖动分组：' + docId + ' → ' + (toSid || '（移出所有组）'))
          fetch('/api/canvas/move-group', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: docId, toSid: toSid || '' }),
            cache: 'no-store',
          })
            .then(function (r) { return r.json() })
            .then(function (d) {
              if (d && d.ok === false) ccvLog('拖动失败 ✗ ' + (d.error || ''))
              else ccvLog('拖动完成 ✓ 从 ' + ((d && d.removed) || 0) + ' 个组移出')
              setS(function (p) { return Object.assign({}, p, { rev: (p.rev || 0) + 1 }) })
            })
            .catch(function (e) {
              ccvLog('拖动请求失败 ✗ ' + (e && e.message))
              setS(function (p) { return Object.assign({}, p, { rev: (p.rev || 0) + 1 }) })
            })
        }
        var card = { border: '1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.3))', borderRadius: '8px', padding: '10px 12px', marginBottom: '8px' }
        var dim = { color: 'var(--dsw-alias-label-secondary,#6b7280)', fontSize: '12px', lineHeight: 1.6 }
      // 返回一级页：视图切换由壳负责（onHome 就是壳给的 go）
      var go = function (view) {
        if (props && typeof props.onHome === 'function') props.onHome(view)
      }

        // ── 二级页：话布文档（清单）──
        //   ★ 骨架照官方文件树（FilesBody）★（2026-10-24 主人要求"按这个文件列表的显示风格"）
        //     root   height:100%; min-height:0; display:flex; flex-direction:column;
        //            font-size: var(--dsh-content-font-size-secondary, 13px); line-height:1.5
        //     header height:38px; border-bottom:.5px solid border-l3;
        //            align-items:center; gap:4px; padding:0 6px 0 16px; flex:none
        //     body   flex:auto; min-height:0; overflow:auto;
        //            padding:8px 0 8px 8px; margin-right:2px;
        //            scrollbar-gutter:stable   ← 滚动条出现时不跳
        //   ⚠️ 不是居中卡片列 ✗ —— 文件树是**贴左、通栏**的 ✓
          // 按会话分组 ✓（当前会话置顶 ✓ 其余默认收起 ✓）
          // ★ 构建计时（只记慢的 ✓ 不刷屏）★
          var tb0 = Date.now()
          var model = ccvBuildGroups(s.data, sessionId, ccvSessionsSnapshot())
          var buildMs = Date.now() - tb0
          if (buildMs >= 30) ccvLog('清单构建耗时 ' + buildMs + 'ms ｜ 组 ' + model.groups.length + ' 个')
          var isOpen = function (sid) {
            if (Object.prototype.hasOwnProperty.call(s.open || {}, sid)) return !!s.open[sid]
            return sid === sessionId          // 默认只展开当前会话 ✓
          }
          // open 状态提到模块级（ccvDocOpenState）：视图从首页切回来时不再丢展开态
          //（原实现挂在不卸载的 CcvFeatureTab 上；现在 CcvDocsView 会卸载 ✓）
          var toggleGroup = function (sid) {
            var nx = Object.assign({}, ccvDocOpenState)
            nx[sid] = !isOpen(sid)
            ccvDocOpenState = nx
            setS(function (p) { return Object.assign({}, p, { open: nx }) })
          }
          var rows = model.groups.map(function (g) {
            var open = isOpen(g.sid)
            var isCur = (g.sid === sessionId)
            var isOrphan = (g.sid === '__orphan__')
            // 名字：真会话名 ✓；旧键反查成功的也用真名 ✓；
            //      认不出的 → 「旧记录 · <键>」✓ 不再截断成 _Harness 那种碎片 ✗
            var title = g.title
              || (isOrphan ? '未归属' : ('旧记录 · ' + g.sid))
            // 组头：chevron + 会话名 + 篇数（当前会话那组给个标记 ✓ 一眼能认出来 ✓）
            var head = h('div', {
              key: 'h:' + g.sid,
              onClick: function () { toggleGroup(g.sid) },
              title: isOrphan ? '不属于任何会话的文档' : (g.legacy ? ('旧键：' + g.sid + '（把文档拖到别的组即可）') : ('会话：' + (g.title || g.sid))),
              role: 'button',
              // ★ 拖到这里 = 归到这一组 ✓（未归属 = 移出所有组 ✓）
              onDragOver: function (e) {
                try {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  e.currentTarget.style.background = 'var(--dsw-alias-brand-primary,rgba(59,130,246,.18))'
                  e.currentTarget.style.outline = '.5px dashed var(--dsw-alias-brand-primary,#3b82f6)'
                } catch (_) {}
              },
              onDragLeave: function (e) {
                try {
                  e.currentTarget.style.background = '0 0'
                  e.currentTarget.style.outline = 'none'
                } catch (_) {}
              },
              onDrop: function (e) {
                try {
                  e.preventDefault()
                  e.currentTarget.style.background = '0 0'
                  e.currentTarget.style.outline = 'none'
                  var id = e.dataTransfer.getData('text/plain')
                  if (!id) return
                  // ⚠️ 落盘目标优先用【真会话 id】✓（2026-10-24）
                  //   旧哈希组若已反查出真会话（g.matched），就写到真会话名下 ✓
                  //   —— 否则拖进去的文档还挂在老哈希键里 ✗ 名字永远救不回来 ✗
                  var dest
                  if (isOrphan) dest = ''                                    // 移出所有组 ✓
                  else if (g.matched || (g.sid && String(g.sid).indexOf('session-') === 0)) dest = g.sid
                  else dest = (g.key || g.sid)                               // 认不出的旧组：按原键写 ✓
                  moveTo(id, dest)
                } catch (_) {}
              },
              style: Object.assign({}, CCV_ROW_BASE, { cursor: 'pointer' }),
              onMouseEnter: function (e) {
                try { e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12)))' } catch (_) {}
              },
              onMouseLeave: function (e) {
                try { e.currentTarget.style.background = '0 0' } catch (_) {}
              },
            },
              // chevron（收起 ▸ / 展开 ▾）—— 用文字三角，跟随主题色 ✓
              h('span', {
                style: {
                  flex: 'none', width: '12px', textAlign: 'center',
                  fontSize: '10px', lineHeight: 1,
                  color: 'var(--dsw-alias-label-tertiary,#6b7280)',
                },
              }, open ? '▾' : '▸'),
              h('span', {
                style: {
                  minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  fontWeight: isCur ? 600 : 400,
                  color: g.legacy ? 'var(--dsw-alias-label-secondary,#8b8b8b)' : undefined,
                },
              }, title),
              h('span', {
                style: {
                  marginLeft: 'auto', flex: 'none', paddingLeft: '8px',
                  fontSize: '12px', color: 'var(--dsw-alias-label-tertiary,#6b7280)',
                },
              }, String(g.items.length)))
            if (!open) return head
            // 展开：组内文档（官方嵌套缩进 18px ✓）
            return h('div', { key: g.sid },
              head,
              h('div', { style: { paddingLeft: '18px' } },
                g.items.map(function (c) {
                  return h(CcvRow, { key: c.id, canvas: c, sessionId: sessionId })   // ← 组件调用 ✓
                })))
          })
          return h('div', {
            style: {
              boxSizing: 'border-box', height: '100%', minHeight: 0,
              display: 'flex', flexDirection: 'column',
              color: 'var(--dsw-alias-label-primary,#1a1a1a)',
              fontSize: 'var(--dsh-content-font-size-secondary,13px)',
              lineHeight: 1.5,
            },
          },
            // ── 表头（官方 .header ✓ 38px + 半像素下边线）──
            h('div', {
              style: {
                boxSizing: 'border-box', flex: 'none',
                display: 'flex', alignItems: 'center', gap: '4px',
                height: '38px', padding: '0 6px 0 16px',
                borderBottom: '.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.28))',
              },
            },
              h('button', {
                type: 'button',
                onClick: function () { go('home') },
                title: '返回功能页',
                // 官方 .tool：28×28 / 圆角 sm / 悬停才有底色 ✓
                style: {
                  width: '28px', height: '28px', flex: 'none',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  padding: '6px', lineHeight: 1,
                  background: '0 0', border: 'none', cursor: 'pointer',
                  borderRadius: 'var(--dsw-radius-sm,4px)',
                  color: 'var(--dsw-alias-label-secondary,#8b8b8b)',
                  fontSize: '15px',
                },
                onMouseEnter: function (e) {
                  try {
                    e.currentTarget.style.color = 'var(--dsw-alias-label-primary,#1a1a1a)'
                    e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))'
                  } catch (_) {}
                },
                onMouseLeave: function (e) {
                  try {
                    e.currentTarget.style.color = 'var(--dsw-alias-label-secondary,#8b8b8b)'
                    e.currentTarget.style.background = '0 0'
                  } catch (_) {}
                },
              }, '‹'),
              h('span', { style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, '话布文档'),
              h('span', {
                style: {
                  marginLeft: 'auto', paddingRight: '4px', flex: 'none',
                  fontSize: '12px', color: 'var(--dsw-alias-label-tertiary,#6b7280)',
                },
              }, (s.loading ? '读取中…' : (model.total + ' 篇')))),
            // ── 正文（官方 .body ✓ 内缩 8px，行自己带 5px 10px 内距）──
            h('div', {
              style: {
                flex: 'auto', minHeight: 0, overflow: 'auto',
                marginRight: '2px', padding: '8px 0 8px 8px',
                scrollbarGutter: 'stable',
              },
            },
              !sessionId ? h('div', {
                style: { padding: '3px 10px', fontSize: '12px', color: 'var(--dsw-alias-state-error-primary,#d33)' },
              }, '⚠ 这个标签页没拿到 sessionId，点了会打不开（已记日志）') : null,
              s.err ? h('div', {
                style: { padding: '3px 10px', fontSize: '12px', color: 'var(--dsw-alias-state-error-primary,#d33)' },
              }, '读清单失败：' + s.err) : null,
              // 官方 .note：没有内容时的说明行 ✓
              !s.loading && !model.total ? h('div', {
                style: { padding: '3px 10px', fontSize: '12px', color: 'var(--dsw-alias-label-tertiary,#6b7280)' },
              }, '还没有话布文档') : null,
              rows))
    }

    // ─── 预取：进标签页就拉清单（不等点开二级页）—— 由壳的 ccvPrefetchAll 调用 ───
    //   换会话那 10 秒里请求会排在队尾，所以在安静的时候先把它拿下来。
    function ccvDocsPrefetch() {
      ccvFetchGroups(false).then(function (r) {
        if (r.cached) return
        ccvLog('清单预取 ' + r.ms + 'ms' + (r.err ? (' ✗ ' + r.err) : ' ✓'))
      })
    }

    // ─── 功能自注册（壳只查表；卡片的 key/view 都是 'docs'）───
    ccvRegisterFeature({
      id: 'docs',
      view: CcvDocsView,
      card: {
        order: 10,
        view: 'docs',
        icon: '📄',
        title: '话布文档',
        desc: 'markdown：可编辑 · 自动保存 · 撤销重做 · 划词问 AI',
      },
      prefetch: ccvDocsPrefetch,
    })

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

    var EXPECT_VIEW2_VERSION = 'v2-2026-11-25'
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
          var want = C.project
          var pick = ''
          for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].name === want) { pick = want; break }
          }
          if (!pick && list.length) pick = list[0].name
          if (!pick) {
            upd({ phase: 'noProject', project: '', pages: [] })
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
        var options = []
        if (!s.projects.length) {
          options.push(h('option', { key: 'none', value: '' }, '（还没有项目）'))
        }
        for (var i = 0; i < s.projects.length; i++) {
          var p = s.projects[i]
          options.push(h('option', { key: p.name, value: p.name },
            p.name + '（' + (Number(p.pages) || 0) + ' 页）'))
        }
        return h('div', { 'data-ccv-v2-projectbar': '', style: UI2_STYLE.bar },
          h('span', { key: 'l' }, '项目'),
          h('select', {
            key: 'sel', value: s.project, 'data-ccv-v2-project': '', style: UI2_STYLE.field,
            onChange: onProjectChange,
          }, options),
          h('button', {
            key: 'new', type: 'button', 'data-ccv-v2-project-new': '', style: UI2_STYLE.btn,
            onClick: openForm,
          }, '＋ 新建项目…'),
          s.busy ? h('span', { key: 'busy', style: UI2_STYLE.small }, '处理中…') : null,
          s.form.open ? renderForm() : null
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
    //  标签页注册：ping 成功用 v2，失败回落 v1
    //    · v1 的注册（ui-canvas.js 末尾 ccvRegisterFeature）先执行 → 这里先把它抓下来
    //    · 再用同一个 id 'ui' 覆盖注册（不带 card，所以首页卡片仍是 v1 登记的那一张）
    //    · 降级构建（exclude ui-canvas.js）时本文件也不在 → 不会留下"没 v1 可回落"的壳
    // ══════════════════════════════════════════════════════════════════
    var CCV_UI_V1_VIEW = null
    try {
      if (window && window.__ccvFeatures && window.__ccvFeatures.views &&
        typeof window.__ccvFeatures.views.ui === 'function') {
        CCV_UI_V1_VIEW = window.__ccvFeatures.views.ui
      }
    } catch (_) { CCV_UI_V1_VIEW = null }

    function CcvUiCanvasTabV2(props) {
      var st = React.useState({ mode: CCV_UI_V1_VIEW ? 'probe' : 'v2' })
      var mode = (st[0] && st[0].mode) || 'v2'
      var setS = st[1]
      React.useEffect(function () {
        if (!CCV_UI_V1_VIEW) return undefined
        var alive = true
        ccvUi2Ping().then(function (ok) {
          if (!alive) return
          setS({ mode: ok ? 'v2' : 'v1' })
        })
        return function () { alive = false }
      }, [])
      if (mode === 'probe') {
        return h('div', {
          'data-ccv-v2-probing': '',
          style: { padding: '14px', font: '12px/1.6 system-ui,sans-serif', opacity: '.7' },
        }, 'UI 话布正在探测新版数据层…')
      }
      if (mode === 'v1' && CCV_UI_V1_VIEW) return h(CCV_UI_V1_VIEW, props)
      return h(CcvUiCanvasV2View, props)
    }

    try {
      if (typeof ccvRegisterFeature === 'function') {
        ccvRegisterFeature({ id: 'ui', view: CcvUiCanvasTabV2 })
        ccvUi2Log('v2 客户端已注册：/v2/ping 成功用新组件，失败回落 v1')
      }
    } catch (e) {
      ccvUi2Log('v2 客户端注册失败：' + (e && e.message))
    }

    // ══════════════════════════════════════════════════════════════════
    //  客户端壳 · 标签页与装配（src/client/20-shell.js）
    //
    //  壳只做三件事：
    //    ① CcvFeatureTab：一级页（ccvCards() 的卡片）+ 用 ccvViewOf(view) 查表挂载功能视图
    //    ② CcvCanvasTab：套一层错误边界（崩了看得见原因，不再纯空白）
    //    ③ apply(ctx)：侧模块桥接 / 全局图片限流 / 两阶段注册右侧栏标签页
    //
    //  ⚠️ 钩子顺序是命门：CcvFeatureTab **只允许 3 个 hook，且全部在任何 return 之前**。
    //  ⚠️ 壳里不许出现任何功能专有符号 —— 删除任一功能后，壳必须照样编译、照样渲染。
    //  ⚠️ 本文件是**零件**：没有模块包装；被拼进唯一那个 factory 闭包，在最后执行。
    // ══════════════════════════════════════════════════════════════════

    // 面板专属的会话服务声明（slots 之外的那些）
    //
    // 🔴 每一项都要写清**谁在用** —— 2026-10-14 我"清理未用声明"时删掉了 conversation ✗，
    //    而它是 **lib/selref.js 要的**：那个文件里 missingServices() 要
    //    sessions / conversation / inputTriggers **三个齐了**才注册引用源 ✗
    //    结果：引用源没注册 → 聊天里报
    //      「slash: no serializer for reference source "话布选区"」✗
    //    依赖在**另一个文件**里，从这个文件看不出来 ✗ —— 所以逐条注明 ✓
    //    verify-all 里也加了守卫（那三项缺一不可 ✓）
    //
    //   slots            → 主模块：把查看器正文/工具栏注册进右侧栏（__ccvViewerBoot）
    //   sessions         → lib/selref.js：由会话 id 取作用域、拿输入框句柄
    //   conversation     → lib/selref.js：同上（missingServices 三个之一 ✗ 别删）
    //   inputTriggers    → lib/selref.js：注册「话布选区」引用源
    //   sidebarRightTabs → 主模块：声明右侧栏「话布」标签类型（两阶段注册之一）
    //   sidebarRight     → **2026-10-22 起有调用点了** ✓
    //                      用它打开文档：ctx.sidebarRight.openResource(地址) ✓
    //                      契约来自官方 dsh-client-ui-sidebar-right 的 service.d.ts：
    //                        openResource(address: string, options?): void
    //                          address 必须是 `dsh-resource://<type>/…` ✓
    //                          不接受的话**会抛**（官方注释：那是接线错误，不是用户错误 ✓）
    //                      这就是主人要的"点一下跳到文档"✓
    // ⚠️ **必须写进这里，不能运行时 ctx.get 现取** —— 未声明的服务取不到。
    //    2026-09-14 实测：不加 sessions / inputTriggers 时 selref 自检报「暂缺」
    const inject = ["slots", "sessions", "conversation", "inputTriggers", "sidebarRightTabs", "sidebarRight"];

    // ★ 注册用的包装组件：一律套错误边界 ✓（崩了也看得见原因 ✓）
    function CcvCanvasTab(props) {
      var body = h(CcvFeatureTab, props)
      return CcvErrorBoundary ? h(CcvErrorBoundary, null, body) : body
    }

    // ─── 右侧栏「话布」标签页：一级页 + 视图查表 ────────────────────
    //   钩子只有 3 个（全部在 return 之前）：
    //     1) useState({ view })        ← 只剩"当前看哪个功能"
    //     2) useEffect(sessionId)      ← 把真 sessionId 挂到 window（会话键要用）
    //     3) useEffect(prefetch)       ← ccvPrefetchAll：各功能自己预热数据
    //   原来数据层的 2 个 hook 随功能走（文档功能的在 CcvDocsView 里）。
    //   视图本体不在壳里：查注册表命中就整个交给功能组件。
    function CcvFeatureTab(props) {
      var sessionId = (props && props.sessionId) || ''
      var st = React.useState({ view: 'home' })
      var view = (st[0] && st[0].view) || 'home'
      var setS = st[1]

      // ★ 把真 sessionId 挂到全局 ✓（2026-10-24）
      //   为什么需要：sessionKey() 现在优先读它 ✓
      //     写入这一侧（打开/新建文档记到哪个会话）才是真会话 ✓
      React.useEffect(function () {
        try { if (sessionId) window.__ccvSessionId = sessionId } catch (_) {}
      }, [sessionId])

      // ★ 预取（进标签页就拉 ✓ 不等点进二级页 ✓）★
      //   换会话那 10 秒里请求会排在队尾 ✗ 所以在【安静的时候】先把它拿下来 ✓
      React.useEffect(function () { ccvPrefetchAll(sessionId) }, [sessionId])

      var go = function (v) {
        setS(function (p) { return Object.assign({}, p, { view: v }) })
      }
      // 功能视图：命中注册表就整个交给它（壳不认识任何功能）
      var V = ccvViewOf(view)
      if (V) return h(V, { key: view, sessionId: sessionId, onHome: go })

      // ── 一级页：功能选页（照官方「开始」页的居中卡片布局）──
      //   卡片不写死在壳里：ccvCards() 由各功能自注册（order 决定顺序）
      var cards = ccvCards()
      return ccvGuideColumn([
        // 英雄图标（官方 .hero 是那个罗盘 ✓ 这里用话布自己的图标 ✓）
        h('div', {
          style: {
            display: 'flex', marginBottom: '16px',
            color: 'var(--dsw-alias-label-secondary,#8b8b8b)',
          },
        }, h(CcvTabGlyph, { size: 26 })),
        // ⚠️ 2026-10-24 主人：「选一个功能这几个字不要」→ 那行说明删掉 ✗
      ].concat(cards.map(function (c) {
        return h(CcvEntry, {
          key: c.view,
          entry: {
            icon: c.icon, title: c.title, desc: c.desc,
            onClick: function () { go(c.view) },
          },
        })
      })))
    }

    function apply(ctx) {
      ccvCtx = ctx;   // tab 正文是另一个组件，用的就是这个引用

      // ─── 侧模块桥接：把根上下文挂到 window ────────────────────
      // 侧模块（docdrop / doclink / selref）由 new Function(src)() 执行，
      // 作用域是全局，拿不到这里的任何局部变量 —— 只能走 window 桥。
      // 握手是双向的：apply 与侧模块加载的先后顺序不固定（两边都异步），
      //   · 这里先跑 → 直接回调侧模块挂出的 boot
      //   · 侧模块先跑 → 它自己会看到 __ccvCtx 并自举
      // 细节见 lib/selref.js 顶部说明。
      try {
        window.__ccvCtx = ctx;
        if (typeof window.__ccvSelRefBoot === 'function') window.__ccvSelRefBoot(ctx);
        // 接管 DSH 自带查看器里的 .md（侧模块 lib/viewer-md.js）：先只读，验契约
        if (typeof window.__ccvViewerBoot === 'function') window.__ccvViewerBoot(ctx);
      } catch (e) { ccvLog('侧模块桥接失败: ' + (e && e.message)); }
      // ─── 会话内容限流 ──────────────────────────────
      // DSH 的会话消息不主动给 <img> 设 max-width，AI 生成的大图 / 截图会撑破
      // 会话列宽；右侧一旦打开话布（position:fixed、高 z-index），溢出的图片
      // 就被压在话布底下看不见。在 apply 入口注入一次，按列宽缩放。
      ensureStyle('ccv-cc-constrain',

          // 全局兜底：DSH 各处都可能塞大图（AI 截图、代码块配图、Markdown 预览、
          // React Portal 灯箱等），都得按父容器宽缩放。图标通常有自己的显式
          // width/height，加这两条只对它们是"上限"，不影响已设的尺寸。
          // ⚠️ 不加 height:auto——只显式 width 没显式 height 的图标会被重置比例。
          'img{' +
            'max-width:100%!important;' +
            'max-height:100vh!important;' +
          '}' +
          // 会话列：图片按列宽缩放，长代码块横向滚动
          '[data-slot="conversation"] img,' +
          '[data-pane="conversation"] img,' +
          // 话布面板内部：话布渲染的内容里有 AI 给的 <img>，同样会撑破面板
          // 用 .ccv-panel（面板根自己的 class）而不是 #collab-canvas-panel：
          // 停靠到右侧栏时没有那个宿主 id，写死 id 会让这一整段失效。
          // 类名写两遍是故意加权重，替掉原来靠 id 提权的做法。
          '.ccv-panel.ccv-panel img,' +
          '.ccv-panel.ccv-panel .ccv-editor img{' +
            'max-width:100%!important;' +
          '}' +
          // 不让 #root / body / 浮层超出视口横向滚动
          'html,body,#root{' +
            'overflow-x:hidden!important;' +
          '}' +
          '[data-slot="conversation"] pre,' +
          '[data-pane="conversation"] pre,' +
          // 长 <pre> 也按列宽走横向滚动，避免撑破话布面板
          '.ccv-panel.ccv-panel .ccv-editor pre{' +
            'max-width:100%!important;' +
            'overflow-x:auto!important;' +
          '}'
      );
      // ─── 话布文档的样式已由 features/doc-canvas.js 在加载时注入 ───
      //   （ccv-hdr2-style / ccv-md-style / mdCssFor）壳不再持有文档侧 CSS。

      // ─── JS 终极兜底 ──────────────────────────────
      // 即使 CSS 选择器漏、即使 inline style 用了 !important (CSS 覆盖不了
      // inline !important) 都能压住。
      //
      // ⚠️ 2026-09-12 改：**不再"任何 DOM 新增都全量重扫"**。
      //    实测（600 次 DOM 变更，模拟 AI 流式输出）：旧写法每次变更都重扫全页图片，
      //    4.0ms → 93.5ms，每次多花 0.155ms、**慢 233 倍**。
      //    （同一个函数在"布局已静止"的页面上只要 0.027ms —— 差别全在布局是不是脏的：
      //     布局一旦变脏，每次读 offsetWidth 都会强制同步重排。所以静态页面测不出问题。）
      //    现在：DOM 变化只在"新增节点里确实含 <img>"时才扫，且**只扫新增的那棵子树**；
      //    另外保留每秒一次的全量扫作为安全网 —— 它专门负责"容器变窄但没加节点"这类情况
      //    （那种情况不产生任何 DOM 变化，观察者根本收不到通知）。
      //    安全网的代价：静止时每次约 0.03ms，流式时每秒约 0.15ms，都不值一提。
      //
      // ⚠️ 2026-09-12 又修两处（真机实测才发现，前面几轮静态检查全都没抓到）：
      //    ① `addEventListener("DOMContentLoaded", fix)` 会把**事件对象**当第一个实参传进去，
      //       于是 fix 收到 root=Event（不是节点），`scope.querySelectorAll` 不存在 → 扫空集合。
      //       结果：首次注入时那次修复是**哑的**，只能等 1 秒后的定时器。
      //       实测时间线：图片 2000px 溢出，DOMContentLoaded 不动，1200ms 才被压回。
      //       改成 `function(){fix()}` 后，DOMContentLoaded 当帧就压回 —— 提前约 1.2 秒。
      //    ② 图片还没解码完时 `offsetWidth`/`naturalWidth` 都是 0，量不出溢出，
      //       于是给它挂一次性 `load` 回调，解码完再量一次（属性 `__ccvLh` 防重复挂）。
      //       这条对**网络图片**才是关键（data URI 是同步解码的，测不出来）。
      //    真机三场景回归（初始 / 容器变窄 / 后续新插入）全部 100% 压住。
      //
      // ⚠️ JS 必须严格无 inline `//` 注释——下面的代码会被拼成单行，注释到 EOF
      // 行为不可靠。这里用 \n 转义序列替代源换行，并把注释放进函数体内作为可
      // 运行的字符串字面量（不是真的 JS 注释，零运行时开销）。
      if (!document.getElementById('ccv-cc-constrain-js')) {
        try {
          var js = document.createElement('script');
          js.id = 'ccv-cc-constrain-js';
          js.textContent = [
            '(function(){',
            'var one=function(img){',
            'if(!img||!img.isConnected)return;',
            'var parent=img.parentElement||document.body;',
            'var pw=parent.clientWidth;',
            'if(!pw)return;',
            'var w=img.offsetWidth||img.naturalWidth||0;',
            'if(!w){if(!img.__ccvLh){img.__ccvLh=1;img.addEventListener("load",function(){one(img)},false);}return;}',
            'if(w>pw+2){',
            'img.style.maxWidth="100%";',
            'img.style.maxHeight="100vh";',
            'img.style.width="100%";',
            'img.style.height="auto";',
            '}',
            '};',
            'var fix=function(root){',
            'var scope=(root&&root.nodeType)?root:document;',
            'if(scope.nodeType===1&&scope.tagName==="IMG"){one(scope);return;}',
            'var imgs=scope.querySelectorAll?scope.querySelectorAll("img"):[];',
            'for(var i=0;i<imgs.length;i++)one(imgs[i]);',
            '};',
            'var hasImg=function(n){',
            'if(!n||n.nodeType!==1)return false;',
            'if(n.tagName==="IMG")return true;',
            'return !!(n.querySelector&&n.querySelector("img"));',
            '};',
            'if(document.readyState!=="loading")fix();',
            'else document.addEventListener("DOMContentLoaded",function(){fix()});',
            'setInterval(fix,1000);',
            'try{',
            'new MutationObserver(function(muts){',
            'var hit=null;',
            'for(var i=0;i<muts.length;i++){',
            'var ns=muts[i].addedNodes;',
            'if(!ns||!ns.length)continue;',
            'for(var j=0;j<ns.length;j++){',
            'if(hasImg(ns[j])){hit=ns[j];break;}',
            '}',
            'if(hit)break;',
            '}',
            'if(hit)fix(hit);',
            '}).observe(document.body,{childList:true,subtree:true});',
            '}catch(e){}',
            '})();'
          ].join('\n');
          document.head.appendChild(js);
        } catch (e) {}
      }

      // ─── 右侧栏「话布」标签页：两阶段注册（照官方 sidebar-files）───
      //   ① sidebarRightTabs.register —— 声明一个"页面型"标签类型
      //   ② slots.register 到 sidebar.right.pane.tab，key 与上面 id 一致
      //   ⚠️ 这两个服务必须写回 inject 声明（不能运行时 ctx.get 现取 ✗）
      var CCV_TAB_ID = 'collab-canvas'

      try {
        ctx.effect(function () {
          return ctx.sidebarRightTabs.register({
            id: CCV_TAB_ID,
            kind: CCV_TAB_ID,
            priority: 'extension',
            title: function () { return '话布' },
            // 门厅页（右侧栏「开始」）的入口胶囊 —— 官方「工作区文件」是 order 10
            guide: [{
              order: 20,
              title: function () { return '话布' },
              description: function () { return '话布：文档与将来的可视编辑功能，都从这里进'; },
              icon: CcvTabGlyph,
            }],
          })
        }, 'collab-canvas: 右侧栏 tab 类型')
        ccvLog('右侧栏「话布」标签类型已注册（id=' + CCV_TAB_ID + '）')
      } catch (e) { ccvLog('右侧栏 tab 类型注册失败: ' + (e && e.message)) }

      try {
        ctx.slots.inject('sidebar.right.pane.tab', function () {
          return ctx.slots.register({ name: 'sidebar.right.pane.tab', key: CCV_TAB_ID }, CcvCanvasTab)
        })
        ccvLog('右侧栏「话布」标签正文已注册')
      } catch (e) { ccvLog('右侧栏 tab 正文注册失败: ' + (e && e.message)) }
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  }
});
