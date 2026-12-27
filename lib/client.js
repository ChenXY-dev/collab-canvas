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
      // 「最近打开的那篇文档」——删的正好是它时，自动打开同组下一篇并提示（任务书第 4 条）
      var ccvLastOpenedDoc = null
      // 轻提示条（统一从公共件取；取不到就静默 —— 提示失败不能影响回收本身）
      function ccvToast(msg, id) {
        try { if (window.__ccvKit && window.__ccvKit.toast) window.__ccvKit.toast(msg, id) } catch (_) {}
      }
      function ccvOpenDoc(absPath, title, sessionId, docId) {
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
          // 记住「最近打开的」是哪一篇：回收它时要自动打开同组下一篇并提示（任务书第 4 条）
          if (docId) ccvLastOpenedDoc = { id: String(docId), path: p, title: title || '', sid: sessionId || '', at: Date.now() }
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
        // 回收确认条：null = 正常行；{ busy } = 就地确认。**不用 window.confirm**（任务书）
        var cfBox = React.useState(null)
        var cf = cfBox[0], setCf = cfBox[1]
        var delErrBox = React.useState('')
        var delErr = delErrBox[0], setDelErr = delErrBox[1]
        var stopEv = function (e) {
          try { e.stopPropagation(); e.preventDefault() } catch (_) {}
        }
        var startDel = function (e) {
          stopEv(e)
          setDelErr('')
          setCf({ busy: false })
        }
        var cancelDel = function (e) {
          stopEv(e)
          setCf(null)
          setDelErr('')
        }
        // 真删：POST /api/canvas/delete —— 宿主负责移回收站 / 外部文件只注销
        var doDel = function (e) {
          stopEv(e)
          if (cf && cf.busy) return
          setCf({ busy: true })
          var delTitle = c.title || c.id || ''
          fetch('/api/canvas/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: c.id }),
            cache: 'no-store',
          })
            .then(function (r) {
              return r.json().then(function (d) { return { status: r.status, d: d } })
            })
            .then(function (x) {
              var d = x && x.d
              if (!d || d.ok !== true) {
                var msg = (d && d.error) || ('宿主返回 HTTP ' + (x && x.status))
                setCf({ busy: false })
                setDelErr(String(msg))
                ccvLog('回收失败 ✗ ' + delTitle + ' ｜ ' + msg)
                return
              }
              ccvLog('已回收：' + delTitle + ' ｜ ' + (d.movedTo ? ('移到 ' + d.movedTo) : (d.fileKept ? '外部文件只注销（原文件保留）' : '只注销登记')))
              try { draftDrop(c.id) } catch (_) {}
              setCf(null)
              // 成功 → 交给清单层：清缓存 + 立刻从当前数据里摘掉 + 刷新
              if (props && typeof props.onDeleted === 'function') props.onDeleted(c, d, props.groupSid || '')
            })
            .catch(function (e2) {
              setCf({ busy: false })
              setDelErr('请求失败：' + ((e2 && e2.message) || '网络错误'))
              ccvLog('回收请求失败 ✗ ' + delTitle + ' ｜ ' + ((e2 && e2.message) || ''))
            })
        }
        // 就地确认条：点 ✕ 后这一行自己变成确认条，不再弹窗 ✓
        //   文案必须说清文件去哪了：内部文件 → canvas-docs/.trash/；
        //   外部文件 → 只注销登记，**不会删除原文件**（任务书第 5 条）
        if (cf) {
          // ★ 2026-11-30 主人：「按钮/文案要叫『回收』—— 文件是移进回收站，不是真删」
          //   内部文件说清去哪（canvas-docs/.trash/）+ 能在回收站恢复；
          //   外部文件说清只注销登记、**不会删除原文件**（任务书第 5 条）
          var confirmText = (c.external === true)
            ? ('回收《' + (c.title || c.id) + '》？这是外部文件：只注销登记，不会删除原文件')
            : ('回收《' + (c.title || c.id) + '》？文件会移到 canvas-docs/.trash/，可在回收站恢复')
          return h('div', {
            'data-ccv-doc-delete-box': c.id,
            style: Object.assign({}, CCV_ROW_BASE, {
              flexWrap: 'wrap', rowGap: '4px',
              background: 'var(--dsw-alias-bg-layer-2,rgba(128,128,128,.10))',
            }),
            onClick: function (e) { try { e.stopPropagation() } catch (_) {} },
          },
            h('span', {
              style: { flex: '1 1 100%', minWidth: 0, fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-label-primary,#1a1a1a)' },
            }, confirmText),
            delErr ? h('span', {
              'data-ccv-doc-delete-error': c.id,
              style: { flex: '1 1 100%', fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-error-primary,#d33)' },
            }, '回收失败：' + delErr) : null,
            h('button', {
              type: 'button', 'data-ccv-doc-delete-ok': c.id,
              disabled: !!cf.busy,
              onClick: doDel,
              style: {
                marginLeft: 'auto', flex: 'none',
                height: '22px', padding: '0 10px',
                fontSize: '12px', lineHeight: '22px',
                color: 'var(--dsw-alias-bg-overlay,#fff)',
                background: 'var(--dsw-alias-state-error-primary,#d33)',
                border: 'none', borderRadius: 'var(--dsw-radius-sm,4px)',
                cursor: cf.busy ? 'default' : 'pointer', opacity: cf.busy ? 0.6 : 1,
              },
            }, cf.busy ? '回收中…' : '回收'),
            h('button', {
              type: 'button', 'data-ccv-doc-delete-cancel': c.id,
              onClick: cancelDel,
              style: {
                flex: 'none', height: '22px', padding: '0 10px',
                fontSize: '12px', lineHeight: '22px',
                color: 'var(--dsw-alias-label-primary,#1a1a1a)',
                background: '0 0',
                border: '.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.4))',
                borderRadius: 'var(--dsw-radius-sm,4px)', cursor: 'pointer',
              },
            }, '取消'))
        }
        return h('div', {
          onClick: canOpen ? function () { ccvOpenDoc(fp, c.title, sessionId, c.id) } : undefined,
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
          }, c.title || c.id),
          // ★ 回收入口（2026-11-30）：悬停才现 ✕ ✓ 点它就地变成确认条（任务书第 1、2 条）★
          //   ⚠️ 口径是「回收」不是「删除」：文件只是移进 canvas-docs/.trash/，能恢复
          //   opacity 跟随 hover —— 常显会盖住标题、还会让"点行打开"变难点
          h('button', {
            type: 'button',
            'data-ccv-doc-delete': c.id,
            title: '移到回收站',
            'aria-label': '回收《' + (c.title || c.id) + '》',
            onClick: startDel,
            style: {
              marginLeft: 'auto', flex: 'none',
              width: '20px', height: '20px', padding: 0,
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              background: '0 0', border: 'none', cursor: 'pointer',
              borderRadius: 'var(--dsw-radius-sm,4px)',
              color: 'var(--dsw-alias-label-tertiary,#6b7280)',
              fontSize: '13px', lineHeight: 1,
              opacity: hv ? 1 : 0,          // 悬停才出现 ✓
              pointerEvents: hv ? 'auto' : 'none',
              transition: 'opacity .12s',
            },
            onMouseEnter: function (e) {
              try { e.currentTarget.style.color = 'var(--dsw-alias-state-error-primary,#d33)' } catch (_) {}
            },
            onMouseLeave: function (e) {
              try { e.currentTarget.style.color = 'var(--dsw-alias-label-tertiary,#6b7280)' } catch (_) {}
            },
          }, '✕'))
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

    // 从一份 list?scope=groups 数据里摘掉某篇：回收成功后**立刻**从界面消失。
    //   ⚠️ 服务端已经删了，这里只是把"本地这一份"同步掉 —— 随后还会强制刷新拿权威数据。
    function ccvDropDoc(data, id) {
      if (!data || !id) return data
      var canvases = (data.canvases || []).filter(function (x) { return x && x.id !== id })
      var groups = (data.groups || []).map(function (g) {
        var ids = (g.ids || []).filter(function (x) { return x !== id })
        var activeId = (g.activeId === id) ? (ids[0] || null) : (g.activeId || null)
        return Object.assign({}, g, { ids: ids, activeId: activeId })
      })
      return Object.assign({}, data, {
        canvases: canvases,
        groups: groups,
        activeId: data.activeId === id ? null : data.activeId,
      })
    }
    // 同组里的「下一篇」：优先后面那篇，没有就前面那篇；都没有 → null
    function ccvNextDocInGroup(model, sid, id) {
      var groups = (model && model.groups) || []
      for (var i = 0; i < groups.length; i++) {
        var g = groups[i]
        if (!g || g.sid !== sid) continue
        var items = g.items || []
        for (var k = 0; k < items.length; k++) {
          if (!items[k] || items[k].id !== id) continue
          return items[k + 1] || items[k - 1] || null
        }
      }
      return null
    }

    // ─── 回收站视图（2026-11-30 主人：「点叉进回收站，回收站里能恢复、永久删除、清空」）──
    //   数据：GET /api/canvas/trash
    //   宿主把两种条目一起返回，用 kind 区分。界面必须**说清**两种永久删除的后果完全不同：
    //     · 内部文件（真的被搬进了 .trash）→ 文件将不能恢复
    //     · 外部文件（原文件一直在原地没动）→ 只移除回收站记录，原文件（路径）不会被删
    function ccvTrashTime(s) {
      var d = new Date(String(s || ''))
      if (isNaN(d.getTime())) return String(s || '')
      var p = function (n) { return String(n).padStart(2, '0') }
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
        + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
    }
    function ccvTrashSize(n) {
      n = Number(n) || 0
      if (n < 1024) return n + ' B'
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
      return (n / 1024 / 1024).toFixed(1) + ' MB'
    }
    // 回收站里的小按钮（与清单里回收确认条的视觉一致；不引入新样式依赖）
    function ccvTrashBtnStyle(danger) {
      return {
        flex: 'none', height: '22px', padding: '0 10px',
        fontSize: '12px', lineHeight: '22px',
        color: danger ? 'var(--dsw-alias-bg-overlay,#fff)' : 'var(--dsw-alias-label-primary,#1a1a1a)',
        background: danger ? 'var(--dsw-alias-state-error-primary,#d33)' : '0 0',
        border: danger ? 'none' : '.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.4))',
        borderRadius: 'var(--dsw-radius-sm,4px)', cursor: 'pointer',
      }
    }
    function CcvTrashRow(props) {
      var it = (props && props.item) || {}
      var key = String(it.key || '')
      var title = String(it.title || key)
      var isExternal = (it.kind === 'external')
      var cfBox = React.useState(false)        // 永久删除的就地二次确认（不用 window.confirm）
      var cf = cfBox[0], setCf = cfBox[1]
      var busyBox = React.useState('')         // '' | 'restore' | 'purge'
      var busy = busyBox[0], setBusy = busyBox[1]
      var errBox = React.useState('')
      var err = errBox[0], setErr = errBox[1]
      var stopEv = function (e) {
        try { e.stopPropagation(); e.preventDefault() } catch (_) {}
      }
      var done = function (action, d) {
        setBusy('')
        setCf(false)
        setErr('')
        if (props && typeof props.onDone === 'function') props.onDone(action, it, d)
      }
      var fail = function (x) {
        var d = x && x.d
        var msg = (d && d.error) || ('宿主返回 HTTP ' + (x && x.status))
        setBusy('')
        setErr(String(msg))
        ccvLog('回收站操作失败 ✗ ' + title + ' ｜ ' + msg)
      }
      var doRestore = function (e) {
        stopEv(e)
        if (busy) return
        setErr('')
        setBusy('restore')
        fetch('/api/canvas/trash/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: key }),
          cache: 'no-store',
        })
          .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d } }) })
          .then(function (x) {
            if (!x || !x.d || x.d.ok !== true) { fail(x); return }
            done('restore', x.d)
          })
          .catch(function (e2) { fail({ status: 0, d: { error: (e2 && e2.message) || '网络错误' } }) })
      }
      var startPurge = function (e) {
        stopEv(e)
        if (busy) return
        setErr('')
        setCf(true)
      }
      var cancelPurge = function (e) {
        stopEv(e)
        setCf(false)
        setErr('')
      }
      var doPurge = function (e) {
        stopEv(e)
        if (busy) return
        setErr('')
        setBusy('purge')
        fetch('/api/canvas/trash/purge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: key }),
          cache: 'no-store',
        })
          .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d } }) })
          .then(function (x) {
            if (!x || !x.d || x.d.ok !== true) { fail(x); return }
            done('purge', x.d)
          })
          .catch(function (e2) { fail({ status: 0, d: { error: (e2 && e2.message) || '网络错误' } }) })
      }
      if (cf) {
        // 文案按 kind 分开：内部是真删；外部绝不碰原文件，还要把路径摊开给主人看
        var confirmText = isExternal
          ? ('永久删除《' + title + '》？只会移除回收站记录，原文件（' + (it.absPath || '外部文件') + '）不会被删')
          : ('永久删除《' + title + '》？文件将不能恢复')
        return h('div', {
          'data-ccv-doc-trash-confirm': key,
          style: Object.assign({}, CCV_ROW_BASE, {
            flexWrap: 'wrap', rowGap: '4px',
            background: 'var(--dsw-alias-bg-layer-2,rgba(128,128,128,.10))',
          }),
        },
          h('span', { style: { flex: '1 1 100%', fontSize: '12px', lineHeight: 1.5 } }, confirmText),
          err ? h('span', {
            'data-ccv-doc-trash-error': key,
            style: { flex: '1 1 100%', fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-error-primary,#d33)' },
          }, '操作失败：' + err) : null,
          h('button', {
            type: 'button', 'data-ccv-doc-trash-purge-ok': key,
            disabled: busy === 'purge',
            onClick: doPurge,
            style: Object.assign(ccvTrashBtnStyle(true), { marginLeft: 'auto', opacity: busy === 'purge' ? 0.6 : 1 }),
          }, busy === 'purge' ? '删除中…' : '永久删除'),
          h('button', {
            type: 'button', 'data-ccv-doc-trash-purge-cancel': key,
            onClick: cancelPurge,
            style: ccvTrashBtnStyle(false),
          }, '取消'))
      }
      return h('div', {
        'data-ccv-doc-trash-row': key,
        style: Object.assign({}, CCV_ROW_BASE, { flexWrap: 'wrap', rowGap: '2px' }),
      },
        h('span', { style: { display: 'flex', flex: 'none', color: 'var(--dsw-alias-label-tertiary,#6b7280)' } },
          h(CcvFileGlyph, { size: 16 })),
        h('span', {
          title: title,
          style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        }, title),
        h('span', {
          style: {
            flex: 'none', marginLeft: '6px', padding: '0 5px',
            fontSize: '11px', lineHeight: '16px', borderRadius: '3px',
            color: isExternal
              ? 'var(--dsw-alias-state-warning-primary,#b45309)'
              : 'var(--dsw-alias-label-secondary,#6b7280)',
            background: isExternal ? 'rgba(180,83,9,.10)' : 'rgba(128,128,128,.10)',
            border: '.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.4))',
          },
        }, isExternal ? '外部' : '内部'),
        h('span', {
          style: {
            flex: 'none', paddingLeft: '8px', fontSize: '12px',
            color: 'var(--dsw-alias-label-tertiary,#6b7280)',
          },
        }, ccvTrashTime(it.deletedAt) + ' · ' + ccvTrashSize(it.size)),
        err ? h('span', {
          'data-ccv-doc-trash-error': key,
          style: { flex: '1 1 100%', fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-error-primary,#d33)' },
        }, '操作失败：' + err) : null,
        h('button', {
          type: 'button', 'data-ccv-doc-trash-restore': key,
          title: '恢复：文件回到原来位置，并重新登记成话布文档（删除前属于哪个分组就放回哪个）',
          disabled: !!busy,
          onClick: doRestore,
          style: Object.assign(ccvTrashBtnStyle(false), { marginLeft: 'auto', opacity: busy ? 0.6 : 1 }),
        }, busy === 'restore' ? '恢复中…' : '恢复'),
        h('button', {
          type: 'button', 'data-ccv-doc-trash-purge': key,
          title: isExternal ? '只移除回收站记录，不删原文件' : '永久删除文件（不可恢复）',
          disabled: !!busy,
          onClick: startPurge,
          style: Object.assign(ccvTrashBtnStyle(true), { opacity: busy ? 0.6 : 1 }),
        }, '永久删除'))
    }

    function CcvDocsView(props) {
      var sessionId = (props && props.sessionId) || ''
      // 初始就吃缓存 ✓（第二次进二级页 = 立刻有内容 ✓ 不用等 ✓）
      var st = React.useState({
        loading: !ccvGroupsCache.data, err: ccvGroupsCache.err,
        data: ccvGroupsCache.data, open: ccvDocOpenState, rev: 0,
        // ★ 回收站（2026-11-30）：清单标题栏「🗑 回收站（N）」→ 回收站视图
        //   trashN 是条目数（0 时入口禁用）；trashView 打开时清单区域整块换成回收站
        trash: [], trashN: 0, trashView: false, trashLoading: false, trashErr: '',
        trashRev: 0, emptyAsk: false, emptyBusy: false, emptyErr: '',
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
      // ★ 回收站列表（2026-11-30）★
      //   进标签页就拉一次（标题栏要显示 N）；打开回收站与每次操作后靠 trashRev 再拉。
      //   失败不阻塞清单：只在回收站视图里显示红字，标题栏计数保持上一次的值。
      React.useEffect(function () {
        var alive = true
        fetch('/api/canvas/trash', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (d) {
            if (!alive) return
            var items = (d && d.ok !== false && Array.isArray(d.items)) ? d.items : []
            setS(function (p) {
              return Object.assign({}, p, {
                trash: items, trashN: items.length, trashLoading: false,
                trashErr: (d && d.ok === false) ? (d.error || '读不到') : '',
              })
            })
            ccvLog('回收站：' + items.length + ' 条' + ((d && d.ok === false) ? (' ✗ ' + (d.error || '')) : ''))
          })
          .catch(function (e) {
            if (!alive) return
            setS(function (p) {
              return Object.assign({}, p, { trashLoading: false, trashErr: (e && e.message) || '读不到' })
            })
          })
        return function () { alive = false }
      }, [s.trashRev])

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
        // ★ 回收成功后的收尾（2026-11-30 主人：「缺少删除文档的功能」）★
        //   ① 清缓存：下一次一定真拉 —— 否则 20 秒缓存里那篇"删了还在"
        //   ② 先把 id 从当前数据里摘掉：**立刻**从清单消失（不等网络往返）
        //   ③ 回收的正是「最近打开的那篇」→ 打开同组下一篇 / 退回清单，并提示「已回收《标题》」
        var onDocDeleted = function (c, r, groupSid) {
          var id = (c && c.id) || ''
          var title = (c && c.title) || id
          ccvGroupsCache = { at: 0, data: null, err: '' }
          setS(function (p) {
            return Object.assign({}, p, { data: ccvDropDoc(p.data, id), rev: (p.rev || 0) + 1 })
          })
          ccvLog('回收完成：' + title + ' ｜ ' + (r && r.movedTo ? ('回收站 ' + r.movedTo) : (r && r.fileKept ? '外部文件保留，只注销登记' : '只注销登记')))
          var wasOpen = !!(ccvLastOpenedDoc && ccvLastOpenedDoc.id === id)
          if (!wasOpen) { ccvToast('已回收《' + title + '》', 'ccv-doc-deleted'); return }
          var next = ccvNextDocInGroup(model, groupSid, id)
          if (next && next.filePath) {
            ccvToast('已回收《' + title + '》，已打开下一篇《' + (next.title || next.id) + '》', 'ccv-doc-deleted')
            ccvOpenDoc(next.filePath, next.title, sessionId, next.id)
          } else {
            ccvToast('已回收《' + title + '》，已切回清单', 'ccv-doc-deleted')
          }
        }
        // ★ 回收站交互（2026-11-30）★
        //   进入回收站 = 清单区域整块替换；操作成功先本地摘行、计数减一，再后台刷新一次。
        var openTrash = function () {
          if (!s.trashN) return
          setS(function (p) {
            return Object.assign({}, p, {
              trashView: true, trashLoading: true, emptyAsk: false, emptyErr: '',
              trashRev: (p.trashRev || 0) + 1,
            })
          })
        }
        var closeTrash = function () {
          setS(function (p) { return Object.assign({}, p, { trashView: false, emptyAsk: false, emptyErr: '' }) })
        }
        // 单行操作成功：移除该行 + 计数减 1；恢复成功顺带作废清单缓存（回去就能看到它）
        var onTrashDone = function (action, item, d) {
          var key = (item && item.key) || ''
          var title = (item && item.title) || key
          setS(function (p) {
            var left = (p.trash || []).filter(function (x) { return x && x.key !== key })
            return Object.assign({}, p, {
              trash: left, trashN: left.length, emptyAsk: false,
              trashRev: (p.trashRev || 0) + 1,
            })
          })
          ccvGroupsCache = { at: 0, data: null, err: '' }
          setS(function (p) { return Object.assign({}, p, { rev: (p.rev || 0) + 1 }) })
          if (action === 'restore') {
            // ★ 2026-11-30：恢复后应回到原会话组（宿主按删除时记下的 sess 插回）。
            //   历史条目 / 原会话文件已删 → sessRestored:false，界面必须**说清**没找回分组，
            //   不能让主人以为它还在原来的组里（它会在「未归属」里，能看见）
            var backToGroup = !(d && d.sessRestored === false)
            ccvToast(backToGroup
              ? ('已恢复《' + title + '》')
              : ('已恢复《' + title + '》（未找回原分组）'), 'ccv-doc-restored')
            ccvLog('回收站恢复：' + title + ' → ' + ((d && d.path) || '')
              + (backToGroup ? '' : ' ｜ 未找回原分组（历史条目或原会话文件已不在）'))
          } else {
            ccvToast('已永久删除《' + title + '》', 'ccv-doc-purged')
            ccvLog('回收站永久删除：' + title + ' ｜ 原文件' + (d && d.deletedFile ? '已删除' : '未删除'))
          }
        }
        var startEmpty = function () {
          setS(function (p) { return Object.assign({}, p, { emptyAsk: true, emptyErr: '' }) })
        }
        var cancelEmpty = function () {
          setS(function (p) { return Object.assign({}, p, { emptyAsk: false, emptyErr: '' }) })
        }
        var doEmptyTrash = function () {
          if (s.emptyBusy) return
          setS(function (p) { return Object.assign({}, p, { emptyBusy: true, emptyErr: '' }) })
          fetch('/api/canvas/trash/empty', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ confirm: true }),
            cache: 'no-store',
          })
            .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d } }) })
            .then(function (x) {
              var d = x && x.d
              if (!d || d.ok !== true) {
                var msg = (d && d.error) || ('宿主返回 HTTP ' + (x && x.status))
                setS(function (p) { return Object.assign({}, p, { emptyBusy: false, emptyErr: String(msg) }) })
                ccvLog('清空回收站失败 ✗ ' + msg)
                return
              }
              ccvGroupsCache = { at: 0, data: null, err: '' }
              setS(function (p) {
                return Object.assign({}, p, {
                  trash: [], trashN: 0, trashLoading: false, emptyAsk: false, emptyBusy: false,
                  emptyErr: '', trashRev: (p.trashRev || 0) + 1, rev: (p.rev || 0) + 1,
                })
              })
              ccvToast('已清空回收站', 'ccv-doc-trash-empty')
              ccvLog('清空回收站：' + ((d && d.removed) || 0) + ' 条')
            })
            .catch(function (e) {
              setS(function (p) {
                return Object.assign({}, p, { emptyBusy: false, emptyErr: '请求失败：' + ((e && e.message) || '网络错误') })
              })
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
                  return h(CcvRow, { key: c.id, canvas: c, sessionId: sessionId, groupSid: g.sid, onDeleted: onDocDeleted })   // ← 组件调用 ✓
                })))
          })
          // 正文内容：回收站视图整块替换清单（返回清单的按钮在表头上，文案「←」）
          var bodyKids
          if (s.trashView) {
            bodyKids = [
              h('div', {
                key: 'trash-top',
                style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '3px 10px 6px' },
              },
                h('span', {
                  style: { flex: '1 1 auto', minWidth: 0, fontSize: '12px', color: 'var(--dsw-alias-label-tertiary,#6b7280)' },
                }, s.trashLoading ? '读取中…' : (s.trashN + ' 项 · 回收的文件会先放在这里')),
                h('button', {
                  type: 'button',
                  'data-ccv-doc-trash-empty': s.emptyAsk ? 'confirm' : 'start',
                  disabled: !s.trashN || s.emptyBusy,
                  onClick: s.emptyAsk ? doEmptyTrash : startEmpty,
                  title: '永久清空回收站',
                  style: Object.assign(ccvTrashBtnStyle(true), {
                    opacity: (!s.trashN || s.emptyBusy) ? 0.55 : 1,
                  }),
                }, s.emptyBusy ? '清空中…' : '清空回收站')),
              s.emptyAsk ? h('div', {
                key: 'trash-empty-ask',
                'data-ccv-doc-trash-empty-ask': '1',
                style: Object.assign({}, CCV_ROW_BASE, {
                  flexWrap: 'wrap', rowGap: '4px',
                  background: 'var(--dsw-alias-bg-layer-2,rgba(128,128,128,.10))',
                }),
              },
                h('span', { style: { flex: '1 1 100%', fontSize: '12px', lineHeight: 1.5 } },
                  '清空回收站？回收站里的文件会被永久删除（外部文件的原文件不受影响）'),
                s.emptyErr ? h('span', {
                  'data-ccv-doc-trash-error': 'empty',
                  style: { flex: '1 1 100%', fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-error-primary,#d33)' },
                }, '清空失败：' + s.emptyErr) : null,
                h('button', {
                  type: 'button', 'data-ccv-doc-trash-empty-ok': '1',
                  disabled: s.emptyBusy,
                  onClick: doEmptyTrash,
                  style: Object.assign(ccvTrashBtnStyle(true), {
                    marginLeft: 'auto', opacity: s.emptyBusy ? 0.6 : 1,
                  }),
                }, s.emptyBusy ? '清空中…' : '清空'),
                h('button', {
                  type: 'button', 'data-ccv-doc-trash-empty-cancel': '1',
                  onClick: cancelEmpty,
                  style: ccvTrashBtnStyle(false),
                }, '取消')) : null,
              s.trashErr ? h('div', {
                key: 'trash-err',
                style: { padding: '3px 10px', fontSize: '12px', color: 'var(--dsw-alias-state-error-primary,#d33)' },
              }, '读回收站失败：' + s.trashErr) : null,
              h('div', { key: 'trash-list', 'data-ccv-doc-trash-view': '1' },
                (s.trash || []).map(function (it, idx) {
                  return h(CcvTrashRow, { key: (it && it.key) || ('trash-' + idx), item: it, onDone: onTrashDone })
                })),
              !s.trashLoading && !s.trashN ? h('div', {
                key: 'trash-empty',
                'data-ccv-doc-trash-empty-state': '1',
                style: { padding: '3px 10px', fontSize: '12px', color: 'var(--dsw-alias-label-tertiary,#6b7280)' },
              }, '回收站是空的') : null,
            ]
          } else {
            bodyKids = [
              !sessionId ? h('div', { key: 'sid-warn', style: { padding: '3px 10px', fontSize: '12px', color: 'var(--dsw-alias-state-error-primary,#d33)' } },
                '⚠ 这个标签页没拿到 sessionId，点了会打不开（已记日志）') : null,
              s.err ? h('div', { key: 'list-err', style: { padding: '3px 10px', fontSize: '12px', color: 'var(--dsw-alias-state-error-primary,#d33)' } },
                '读清单失败：' + s.err) : null,
              // 官方 .note：没有内容时的说明行 ✓
              !s.loading && !model.total ? h('div', { key: 'list-empty', style: { padding: '3px 10px', fontSize: '12px', color: 'var(--dsw-alias-label-tertiary,#6b7280)' } },
                '还没有话布文档') : null,
              rows,
            ]
          }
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
                onClick: function () { if (s.trashView) { closeTrash(); return } go('home') },
                title: s.trashView ? '返回清单' : '返回功能页',
                // 官方 .tool：28×28 / 圆角 sm / 悬停才有底色 ✓
                style: {
                  width: s.trashView ? 'auto' : '28px', height: '28px', flex: 'none',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  padding: s.trashView ? '0 6px 0 2px' : '6px', lineHeight: 1,
                  background: '0 0', border: 'none', cursor: 'pointer',
                  borderRadius: 'var(--dsw-radius-sm,4px)',
                  color: 'var(--dsw-alias-label-secondary,#8b8b8b)',
                  fontSize: s.trashView ? '13px' : '15px',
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
              }, s.trashView ? '← 返回清单' : '‹'),
              h('span', { style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                s.trashView ? '回收站' : '话布文档'),
              // ★ 清单标题栏右侧：🗑 回收站（N）—— 0 条时禁用/灰（2026-11-30）★
              //   回收站视图里位置换成条目数，不再重复放入口
              s.trashView
                ? h('span', {
                  style: {
                    marginLeft: 'auto', paddingRight: '4px', flex: 'none',
                    fontSize: '12px', color: 'var(--dsw-alias-label-tertiary,#6b7280)',
                  },
                }, s.trashLoading ? '读取中…' : (s.trashN + ' 项'))
                : [
                  h('span', {
                    key: 'doc-count',
                    style: {
                      marginLeft: 'auto', paddingRight: '6px', flex: 'none',
                      fontSize: '12px', color: 'var(--dsw-alias-label-tertiary,#6b7280)',
                    },
                  }, (s.loading ? '读取中…' : (model.total + ' 篇'))),
                  h('button', {
                    key: 'trash-entry',
                    type: 'button',
                    'data-ccv-doc-trash-open': '1',
                    disabled: !s.trashN,
                    onClick: openTrash,
                    title: s.trashN ? '打开回收站（恢复 / 永久删除 / 清空）' : '回收站是空的',
                    style: {
                      flex: 'none', height: '24px', padding: '0 8px',
                      display: 'inline-flex', alignItems: 'center',
                      background: '0 0',
                      border: '.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.4))',
                      borderRadius: 'var(--dsw-radius-sm,4px)',
                      color: s.trashN ? 'var(--dsw-alias-label-primary,#1a1a1a)' : 'var(--dsw-alias-label-tertiary,#6b7280)',
                      fontSize: '12px', lineHeight: '22px',
                      cursor: s.trashN ? 'pointer' : 'default',
                      opacity: s.trashN ? 1 : 0.55,
                    },
                    onMouseEnter: function (e) {
                      try { if (s.trashN) e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))' } catch (_) {}
                    },
                    onMouseLeave: function (e) {
                      try { e.currentTarget.style.background = '0 0' } catch (_) {}
                    },
                  }, '🗑 回收站（' + s.trashN + '）'),
                ]),
            // ── 正文（官方 .body ✓ 内缩 8px，行自己带 5px 10px 内距）──
            h('div', {
              style: {
                flex: 'auto', minHeight: 0, overflow: 'auto',
                marginRight: '2px', padding: '8px 0 8px 8px',
                scrollbarGutter: 'stable',
              },
            }, bodyKids))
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
    //  功能 · UI 话布 v2 客户端（src/client/features/ui-canvas-v2.js）
    //
    //  定位：v1（ui-canvas.js）**一行不动**，本文件并存并接管「UI 话布」标签页：
    //    · 标签页注册处按 GET /api/canvas/ui/v2/ping 选组件：
    //        ping 成功 → v2 组件（驱动 lib/ui/ui-view2.js + /api/canvas/ui/v2/*）
    //        ping 失败 → 原样渲染 v1 组件（老宿主没有 v2 数据层也照样能用）
    //    · 界面只有两层：项目 → 页面（没有「文档」这一层）
    //
    //  v2 视图契约见 lib/ui/ui-view2.js 顶部注释（必须照它调用，别自己发明）：
    //    window.__ccvUi2.mount(el, { project, pages, page, renderProjectBar, callbacks })
    //      → { refresh(page), destroy(), getPage(), setZoom(v), setSaveState(state,title), closeMenus() }
    //    视图只交回调、不发请求、不落盘；写盘与冲突处理全在这里。
    //    回调：onPatch / onReplace / onNavigate / onCreatePage / onRenamePage /
    //          onDeletePage / onReorderPages / onExport / onDirtyChange /
    //          onDuplicatePage（左栏页面行「⧉」→ POST /v2/page/duplicate）/
    //          onMenuOpen（视图开了导出/缩放下拉 → 这里收起项目 ⋯ 菜单）
    //
    //  顶栏一排（2026-11-28 主人选 C「一排 + 图标化」）：
    //    · 视图(ui-view2) 在表头最左留 .ccv2-projslot，建好后调 opts.renderProjectBar(slot)
    //    · 这里把「项目选择器 + ＋ + ⋯」用纯 DOM 画进那个槽（renderProjectBar），
    //      不再自己渲染一整行项目条；没有视图（空项目/无项目）时才退回 React 兜底项目行
    //    · 保存状态由写队列 → handle.setSaveState() 同步到表头那颗小圆点
    //
    //  项目级操作（项目「⋯」菜单，2026-11-26 补；2026-11-28 起菜单挂在表头槽里）：
    //    rename → POST /v2/project/rename {project,name}（成功后刷新列表并保持选中）
    //    delete → POST /v2/project/delete {project}（二次确认；宿主移到 .trash，可人工恢复）
    //
    //  数据流（唯一写盘路径）：
    //    视图本地编辑态 ──onPatch(ops)/onReplace(spec)──▶ 写队列（300ms 防抖 + 单飞）
    //      ──POST /v2/page/patch|replace {project,id,ops|spec,baseRev}──▶ 宿主
    //    回包 rev → 下一笔 baseRev；409 → 拉最新页 + view.refresh + 顶部提示（改动留在
    //    「重试我的改动」里，不静默丢）；其它失败 → 常驻中文错误条 + 重试。
    //
    //  交互面板数据源（2026-11-30 Q 档）：
    //    视图是离线的，交互面板只能扫它手里的整页 spec。这里在 mount / 切项目 / 切页后
    //    并行拉项目内所有页 /v2/page/get → C.specCache[project][pageId]，mount 时以
    //    opts.pageSpecs 传给视图（含当前页）。≤24 页等齐再 mount（面板一开就列全）；
    //    更大先 mount 当前页、其余后台补（视图没有 setPageSpecs 入口，补的结果在
    //    下一次 mount 时生效，不重建当前视图）。拉不到的页只 console.warn 一条。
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

var EXPECT_VIEW2_VERSION = 'v2-2026-12-15'
    var UI2_API_BASE = '/api/canvas/ui/v2'
    var UI2_RENDERER_URL = '/api/canvas/ui/ui-canvas.js'
    var UI2_VIEW_URL = '/api/canvas/ui/ui-view2.js'
    var UI2_SAVE_DEBOUNCE_MS = 300
    // 自动感知（2026-12-05）：面板可见时轮询 /v2/watch 轻量指纹
    //   · 正常 1.5 秒一轮；连续失败 3 次 → 降级 5 秒，成功后回到 1.5 秒
    //   · 宿主只 stat 文件（mtime+size），不读整页 JSON → 高频轮询也很便宜
    var UI2_WATCH_MS = 1500
    var UI2_WATCH_SLOW_MS = 5000
    var UI2_WATCH_MAX_FAILS = 3
    var UI2_WATCH_TOAST_MS = 2000
    // 交互面板数据源（2026-11-30）：整项目整页 spec 的缓存/加载策略
    var UI2_SPEC_CHUNK = 200        // 单批并发上限：≤200 页直接并发，更多分片拉
    var UI2_SPEC_EAGER_MAX = 24     // ≤24 页等 spec 齐了再 mount（面板一开就列全）
    var UI2_SPEC_WAIT_MS = 1500     // 但首屏最多等 1.5s，个别页卡住也不能顶住面板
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

    // 降级一律走 console.warn（不弹红条）：面板少列几页，但界面照常能编辑
    function ccvUi2Warn(msg) {
      try {
        if (typeof console !== 'undefined' && console && typeof console.warn === 'function') {
          console.warn('[ui话布v2] ' + msg)
        }
      } catch (_) {}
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

    // 内存 spec 缓存 → 传给视图的 pageSpecs（{ [pageId]: 整页 spec }）
    //   · 只带**当前项目的当前页面清单**里的页：删掉的页不残留，别的项目绝不串进来
    //   · 没缓存到的页直接跳过（视图只列它见过的页，绝不编造）
    function ccvUi2PageSpecsOf(cache, project, pages) {
      var out = {}
      var map = (cache && project) ? cache[String(project)] : null
      if (!map) return out
      var list = Array.isArray(pages) ? pages : []
      for (var i = 0; i < list.length; i++) {
        var id = String((list[i] && list[i].id) || '')
        if (!id) continue
        var spec = map[id]
        if (spec && spec.root) out[id] = spec
      }
      return out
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
      // ★ P0 修复（2026-12-10，数据丢失）：specRev =「视图当前显示的内容」来自哪个 rev。
      //   写盘 baseRev 必须用它；revs 是"最新已知 rev"，会被 /pages 列表提前刷新 ——
      //   用它当 baseRev 会在「列表已新、内容还没拉到」的窗口里放行旧 spec，覆盖掉 AI 新加的节点。
      var specRevs = {}
      var stats = { patches: 0, replaces: 0, conflicts: 0, failures: 0 }
      var dead = false

      function keyOf(project, id) {
        return String(project == null ? '' : project) + '\u0000' + String(id == null ? '' : id)
      }
      function revOf(key) { var v = revs[key]; return v == null ? '' : String(v) }
      function setRev(key, rev) { if (rev != null && rev !== '') revs[key] = String(rev) }
      function specRevOf(key) { var v = specRevs[key]; return v == null ? '' : String(v) }
      function setSpecRev(key, rev) { if (rev != null && rev !== '') specRevs[key] = String(rev) }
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
        // ★ P0：baseRev 必须绑定「视图内容版本」，不能用最新已知 rev
        var baseRev = specRevOf(key)
        if (baseRev) body.baseRev = baseRev
        inflight = snapshot
        if (kind === 'replace') stats.replaces++
        else stats.patches++
        emit()
        Promise.resolve().then(function () { return post(body) }).then(function (res) {
          inflight = null
          if (res && res.rev != null) setRev(key, res.rev)
          if (res && res.rev != null) setSpecRev(key, res.rev)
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
            setSpecRev(key, err.data.current.rev)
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
        specRevOf: specRevOf,
        setSpecRev: setSpecRev,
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
      root: { position: 'relative', display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, width: '100%' },
      status: {
        flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: '8px',
        padding: '6px 10px', borderBottom: '1px solid rgba(127,127,127,.18)',
        font: '12px/1.5 system-ui,sans-serif', opacity: '.92',
      },
      bar: {
        flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: '8px',
        padding: '6px 10px', flexWrap: 'wrap', borderBottom: '1px solid rgba(127,127,127,.12)',
      },
      // 2026-11-28（计划 C）：项目条画进视图表头的槽里，只占表头里的一段，不再自己一排
      pbar: { display: 'flex', alignItems: 'center', gap: '6px', position: 'relative', minWidth: '0' },
      pbfield: {
        height: '26px', borderRadius: '6px', border: '1px solid rgba(127,127,127,.4)',
        background: 'transparent', color: 'inherit', font: '12px/1.4 system-ui,sans-serif',
        padding: '0 6px', minWidth: '0',
      },
      pbicon: {
        width: '26px', height: '26px', padding: '0', borderRadius: '6px', cursor: 'pointer',
        border: '1px solid rgba(127,127,127,.4)', background: 'transparent', color: 'inherit',
        font: '13px/1 system-ui,sans-serif', display: 'inline-flex',
        alignItems: 'center', justifyContent: 'center', flex: '0 0 auto',
      },
      pbsmall: { fontSize: '11px', opacity: '.7', whiteSpace: 'nowrap' },
      pop: {
        position: 'absolute', top: '32px', left: '0', zIndex: '60', minWidth: '236px',
        display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px',
        borderRadius: '8px', border: '1px solid rgba(127,127,127,.35)',
        background: 'var(--dsw-alias-bg-layer-0, #ffffff)', color: 'inherit',
        boxShadow: '0 10px 28px rgba(16,24,40,.18)',
      },
      popRow: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' },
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
      // 自动刷新成功的轻量提示（右下角小浮层，2 秒自己消失；不挡操作）
      watchToast: {
        position: 'absolute', right: '16px', bottom: '16px', zIndex: '80',
        padding: '6px 12px', borderRadius: '999px', pointerEvents: 'none',
        background: 'rgba(16,24,40,.82)', color: '#fff',
        font: '12px/1.5 system-ui,sans-serif', boxShadow: '0 6px 18px rgba(16,24,40,.24)',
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

    // ── 项目条：纯 DOM（画进视图表头左侧的 .ccv2-projslot）──────────────
    //   为什么不用 React：槽是 lib/ui/ui-view2.js 建的普通节点，塞不进 React 渲染树；
    //   把 React 渲染出来的节点搬进槽，卸载时 React 会去原父节点 removeChild 而崩。
    //   所以项目条自己 createElement、自己重画；重画时机由外层的 useEffect 依赖控制
    //   （只在「浮层开合 / 项目或页数变了 / 保存态变了」时重画，纯输入不重画 → 不丢焦点）。
    function ccvUi2CssOf(obj) {
      var out = []
      for (var k in obj) {
        if (!Object.prototype.hasOwnProperty.call(obj, k)) continue
        var v = obj[k]
        if (v == null || v === '') continue
        out.push(String(k).replace(/[A-Z]/g, function (m) { return '-' + m.toLowerCase() }) + ':' + v)
      }
      return out.join(';')
    }

    function ccvUi2PbEl(doc, tag, attrs, text) {
      var el = doc.createElement(tag)
      if (attrs) {
        for (var k in attrs) {
          if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue
          var v = attrs[k]
          if (v == null || v === false) continue
          if (k === 'style') el.setAttribute('style', ccvUi2CssOf(v))
          else if (k === 'text') el.textContent = String(v)
          else el.setAttribute(k, String(v))
        }
      }
      if (text != null) el.textContent = String(text)
      return el
    }

    // 保存状态 → 视图表头那颗圆点的 data-state
    function ccvUi2DotState(s, viewDirty) {
      var q = (s && s.save) || {}
      if (q.status === 'saving') return 'saving'
      if (q.status === 'conflict') return 'conflict'
      if (q.status === 'error') return 'error'
      if (Number(q.unsaved) > 0 || viewDirty) return 'dirty'
      return 'saved'
    }

    // s = 整份客户端 state；act = 行为回调（组件里注入，测试/预览可传空的）
    function ccvUi2BuildProjBar(doc, s, act) {
      act = act || {}
      s = s || {}
      var ui = s.projUI || { menu: false, rename: false, del: false, name: '', err: '' }
      var form = s.form || ccvUi2InitialForm()
      var projects = Array.isArray(s.projects) ? s.projects : []
      var wrap = ccvUi2PbEl(doc, 'div', { 'data-ccv-v2-projectbar': '', style: UI2_STYLE.pbar })

      function stop(ev) {
        try { if (ev && ev.stopPropagation) ev.stopPropagation() } catch (_) {}
      }
      function panel(attrs) {
        var p = ccvUi2PbEl(doc, 'div', Object.assign({ style: UI2_STYLE.pop }, attrs || {}))
        p.addEventListener('click', stop)
        return p
      }
      function btn(attrs, label, fn, baseStyle) {
        var b = ccvUi2PbEl(doc, 'button',
          Object.assign({ type: 'button', style: baseStyle || UI2_STYLE.btn }, attrs || {}), label)
        b.addEventListener('click', function (ev) {
          stop(ev)
          if (ev && ev.preventDefault) ev.preventDefault()
          if (fn) fn()
        })
        return b
      }
      function errLine(attr) {
        var attrs = { style: UI2_STYLE.formErr }
        if (attr) attrs[attr] = ''
        return ccvUi2PbEl(doc, 'span', attrs, String(ui.err || form.err || ''))
      }

      // ① 项目选择器（名字 + 页数都在 option 里，主界面不再重复显示）
      var sel = ccvUi2PbEl(doc, 'select', {
        'data-ccv-v2-project': '', title: '切换项目', 'aria-label': '项目', style: UI2_STYLE.pbfield,
      })
      if (!projects.length) sel.appendChild(ccvUi2PbEl(doc, 'option', { value: '' }, '（还没有项目）'))
      for (var i = 0; i < projects.length; i++) {
        var p = projects[i] || {}
        sel.appendChild(ccvUi2PbEl(doc, 'option', { value: String(p.name || '') },
          String(p.name || '') + '（' + (Number(p.pages) || 0) + ' 页）'))
      }
      sel.value = String(s.project || '')
      sel.addEventListener('change', function (ev) {
        if (act.select) act.select(ev && ev.target ? ev.target.value : sel.value)
      })
      wrap.appendChild(sel)

      // ② ＋ 新建项目（图标；表单是浮层，不占第二排）
      var newBtn = ccvUi2PbEl(doc, 'button', {
        type: 'button', 'data-ccv-v2-project-new': '', title: '新建项目', 'aria-label': '新建项目',
        'aria-expanded': form.open ? 'true' : 'false', style: UI2_STYLE.pbicon,
      }, '＋')
      newBtn.addEventListener('click', function (ev) { stop(ev); if (act.newProject) act.newProject() })
      wrap.appendChild(newBtn)

      // ③ ⋯ 项目操作（重命名 / 删除）
      var menuBtn = ccvUi2PbEl(doc, 'button', {
        type: 'button', 'data-ccv-v2-project-menu': '', title: '项目操作（重命名 / 删除）',
        'aria-label': '项目操作', 'aria-expanded': ui.menu ? 'true' : 'false', style: UI2_STYLE.pbicon,
      }, '⋯')
      menuBtn.addEventListener('click', function (ev) { stop(ev); if (act.menu) act.menu() })
      wrap.appendChild(menuBtn)

      if (s.busy) wrap.appendChild(ccvUi2PbEl(doc, 'span', { style: UI2_STYLE.pbsmall, title: '处理中…' }, '处理中…'))

      // ④ 浮层：同一时刻只开一个
      if (form.open) {
        var fp = panel({ 'data-ccv-v2-project-form': '' })
        var row1 = ccvUi2PbEl(doc, 'div', { style: UI2_STYLE.popRow })
        var nameIn = ccvUi2PbEl(doc, 'input', {
          'data-ccv-v2-project-name': '', placeholder: '项目名',
          style: Object.assign({}, UI2_STYLE.pbfield, { width: '150px' }),
        })
        nameIn.value = String(form.name || '')
        nameIn.addEventListener('input', function (ev) {
          if (act.newName) act.newName(ev && ev.target ? ev.target.value : nameIn.value)
        })
        nameIn.addEventListener('keydown', function (ev) {
          if (ev && ev.key === 'Enter' && act.create) {
            if (ev.preventDefault) ev.preventDefault()
            stop(ev)
            act.create()
          }
        })
        row1.appendChild(nameIn)
        fp.appendChild(row1)

        var row2 = ccvUi2PbEl(doc, 'div', { style: UI2_STYLE.popRow })
        var sizeSel = ccvUi2PbEl(doc, 'select', { 'data-ccv-v2-project-size': '', style: UI2_STYLE.pbfield })
        for (var pi = 0; pi < UI2_SIZE_PRESETS.length; pi++) {
          sizeSel.appendChild(ccvUi2PbEl(doc, 'option', { value: UI2_SIZE_PRESETS[pi].key }, UI2_SIZE_PRESETS[pi].label))
        }
        sizeSel.value = String(form.preset || 'phone')
        sizeSel.addEventListener('change', function (ev) {
          if (act.newPreset) act.newPreset(ev && ev.target ? ev.target.value : sizeSel.value)
        })
        row2.appendChild(sizeSel)
        if (form.preset === 'custom') {
          var wIn = ccvUi2PbEl(doc, 'input', {
            type: 'number', min: '8', max: '4000', 'data-ccv-v2-project-w': '',
            style: Object.assign({}, UI2_STYLE.pbfield, { width: '72px' }),
          })
          wIn.value = String(form.w == null ? '' : form.w)
          wIn.addEventListener('input', function (ev) {
            if (act.newW) act.newW(ev && ev.target ? ev.target.value : wIn.value)
          })
          var hIn = ccvUi2PbEl(doc, 'input', {
            type: 'number', min: '8', max: '4000', 'data-ccv-v2-project-h': '',
            style: Object.assign({}, UI2_STYLE.pbfield, { width: '72px' }),
          })
          hIn.value = String(form.h == null ? '' : form.h)
          hIn.addEventListener('input', function (ev) {
            if (act.newH) act.newH(ev && ev.target ? ev.target.value : hIn.value)
          })
          row2.appendChild(wIn)
          row2.appendChild(ccvUi2PbEl(doc, 'span', {}, '×'))
          row2.appendChild(hIn)
        }
        fp.appendChild(row2)

        var row3 = ccvUi2PbEl(doc, 'div', { style: UI2_STYLE.popRow })
        var platSel = ccvUi2PbEl(doc, 'select', { 'data-ccv-v2-project-platform': '', style: UI2_STYLE.pbfield })
        for (var pl = 0; pl < UI2_PLATFORMS.length; pl++) {
          platSel.appendChild(ccvUi2PbEl(doc, 'option', { value: UI2_PLATFORMS[pl] },
            UI2_PLATFORM_LABEL[UI2_PLATFORMS[pl]] || UI2_PLATFORMS[pl]))
        }
        platSel.value = String(form.platform || 'web')
        platSel.addEventListener('change', function (ev) {
          if (act.newPlatform) act.newPlatform(ev && ev.target ? ev.target.value : platSel.value)
        })
        row3.appendChild(platSel)
        fp.appendChild(row3)

        var row4 = ccvUi2PbEl(doc, 'div', { style: UI2_STYLE.popRow })
        row4.appendChild(btn({ 'data-ccv-v2-project-create': '' }, '创建', act.create, UI2_STYLE.btnPrim))
        row4.appendChild(btn({ 'data-ccv-v2-project-cancel': '' }, '取消', act.closeForm))
        fp.appendChild(row4)
        if (form.err) fp.appendChild(errLine('data-ccv-v2-form-err'))
        wrap.appendChild(fp)
      } else if (ui.menu) {
        var mp = panel({ 'data-ccv-v2-project-menu-panel': '' })
        mp.appendChild(btn({ 'data-ccv-v2-project-rename': '', style: UI2_STYLE.menuItem },
          '重命名项目…', act.rename))
        mp.appendChild(btn({ 'data-ccv-v2-project-delete': '',
          style: Object.assign({}, UI2_STYLE.menuItem, UI2_STYLE.menuItemDanger) }, '删除项目…', act.remove))
        wrap.appendChild(mp)
      } else if (ui.rename) {
        var rp = panel({ 'data-ccv-v2-project-rename-box': '' })
        rp.appendChild(ccvUi2PbEl(doc, 'span', {}, '项目新名'))
        var rIn = ccvUi2PbEl(doc, 'input', {
          'data-ccv-v2-project-rename-input': '',
          style: Object.assign({}, UI2_STYLE.pbfield, { width: '170px' }),
        })
        rIn.value = String(ui.name || s.project || '')
        rIn.addEventListener('input', function (ev) {
          if (act.renameName) act.renameName(ev && ev.target ? ev.target.value : rIn.value)
        })
        rIn.addEventListener('keydown', function (ev) {
          if (!ev) return
          if (ev.key === 'Enter' && act.renameOK) {
            if (ev.preventDefault) ev.preventDefault()
            stop(ev)
            act.renameOK(rIn.value)
          } else if ((ev.key === 'Escape' || ev.key === 'Esc') && act.cancel) {
            if (ev.preventDefault) ev.preventDefault()
            stop(ev)
            act.cancel()
          }
        })
        rp.appendChild(rIn)
        var rRow = ccvUi2PbEl(doc, 'div', { style: UI2_STYLE.popRow })
        rRow.appendChild(btn({ 'data-ccv-v2-project-rename-ok': '' }, '保存',
          function () { if (act.renameOK) act.renameOK(rIn.value) }, UI2_STYLE.btnPrim))
        rRow.appendChild(btn({ 'data-ccv-v2-project-cancel': '' }, '取消', act.cancel))
        rp.appendChild(rRow)
        if (ui.err) rp.appendChild(errLine('data-ccv-v2-project-err'))
        wrap.appendChild(rp)
      } else if (ui.del) {
        var dp = panel({ 'data-ccv-v2-project-delete-box': '' })
        dp.appendChild(ccvUi2PbEl(doc, 'span', { 'data-ccv-v2-project-delete-confirm': '' },
          '删除项目「' + String(s.project || '') + '」？会移到回收站 .trash，可人工恢复。'))
        var dRow = ccvUi2PbEl(doc, 'div', { style: UI2_STYLE.popRow })
        dRow.appendChild(btn({ 'data-ccv-v2-project-delete-ok': '' }, '确认删除', act.delOK, UI2_STYLE.btnPrim))
        dRow.appendChild(btn({ 'data-ccv-v2-project-cancel': '' }, '取消', act.cancel))
        dp.appendChild(dRow)
        if (ui.err) dp.appendChild(errLine('data-ccv-v2-project-err'))
        wrap.appendChild(dp)
      } else if (ui.err) {
        var ep = panel({ 'data-ccv-v2-project-err-box': '' })
        ep.appendChild(errLine('data-ccv-v2-project-err'))
        ep.appendChild(btn({ 'data-ccv-v2-project-err-ok': '' }, '知道了', act.dismissErr))
        wrap.appendChild(ep)
      }
      return wrap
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
        watchToast: '',              // 自动同步成功的轻量提示（2 秒自清）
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
        projSlot: null,        // 视图表头左侧槽（renderProjectBar 给的）
        pbAway: null,          // 项目浮层的「点别处 / Esc」document 监听
        projBarSig: '',        // 上次画项目条时的状态签名（相同就不重画，保住输入焦点）
        lastState: null,       // 最近一次已提交的 state（异步链路里用）
        specCache: {},         // 交互面板数据源：project → { pageId: 整页 spec }
        specInflight: null,    // { project, promise }：同一项目同时只跑一批整页 spec 拉取
        // ── 自动感知（轮询 /v2/watch）状态 ──
        watchTimer: null,      // 当前轮询 setTimeout；null = 没排
        watchLast: null,       // 上次已消化的指纹（null = 还没建基线）
        watchPending: null,    // 检测到变化但队列忙 → 等空闲再刷
        watchBusy: false,      // watch 请求在飞（防止叠请求）
        watchRefreshing: false,// 静默重拉在跑（期间跳过轮询刷新）
        watchFails: 0,         // 连续失败次数（≥3 降级 5 秒）
        watchIgnorePage: false,// 下一次 pageRev 变化是本端刚写盘的回声 → 只更新基线
        watchVis: null,        // visibilitychange 监听函数（卸载要摘）
        watchToastTimer: null, // toast 自动消失定时器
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
      // 渲染期把"最新已提交 state"记在 C 上：异步链路（拉页面 → 挂视图 → 画项目条）
      //   里要用它，而组件又**不能**再加 hook（test-client-split 锁着恰好 4 个 hook）
      C.lastState = state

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
        C.projSlot = null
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

      function docOf() {
        try {
          if (typeof document !== 'undefined' && document) return document
          if (typeof window !== 'undefined' && window && window.document) return window.document
        } catch (_) {}
        return null
      }

      // ── 自动感知 AI 改动：轮询 /v2/watch 轻量指纹（2026-12-05）─────────
      //   问题：别的会话用 ui_* 工具改了设计稿，面板必须刷新整个 DSH 页面才看得到。
      //   做法：面板可见时每 1.5 秒拉一次 watch（宿主只 stat 文件，不读整页 JSON），
      //         指纹变了就静默重拉，全程不弹确认框、不打断当前页。
      //   三条刷新策略：
      //     · pageRev 变          → 静默重拉当前页（走 loadPage+view.refresh，保留缩放/滚动）
      //     · pagesRev / order 变 → 重拉页面列表；当前页被删 → 自动选第一页
      //     · projectRev 变       → 先刷新项目信息，再重拉页面列表
      //   不覆盖正在输入的内容：写队列有未保存改动 / 输入框聚焦 → 记 pending，
      //     等队列空闲（queue.onState）再补一次，刷新成功后 toast「已同步 AI 的改动」。
      //   不泄漏定时器：卸载 / 切项目 / 标签页隐藏都会 clearTimeout。
      function watchVisible() {
        try {
          var d = docOf()
          var v = d ? d.visibilityState : null
          return v !== 'hidden'   // 没有 visibilityState 的环境（测试桩/老浏览器）按可见处理
        } catch (_) { return true }
      }
      function watchSnap(res, project, pageId) {
        return {
          project: String(project == null ? '' : project),
          pageId: String(pageId == null ? '' : pageId),
          projectRev: (res && res.projectRev != null) ? String(res.projectRev) : '',
          pagesRev: (res && res.pagesRev != null) ? String(res.pagesRev) : '',
          pageRev: (res && res.pageRev != null) ? String(res.pageRev) : '',
          order: (res && Array.isArray(res.order)) ? res.order.slice() : [],
          ids: (res && Array.isArray(res.ids)) ? res.ids.slice() : [],
        }
      }
      function watchDiff(a, b) {
        return {
          project: a.projectRev !== b.projectRev,
          pages: a.pagesRev !== b.pagesRev || JSON.stringify(a.ids) !== JSON.stringify(b.ids),
          order: JSON.stringify(a.order) !== JSON.stringify(b.order),
          page: a.pageRev !== b.pageRev,
        }
      }
      function stopWatch() {
        if (C.watchTimer != null) {
          try { window.clearTimeout(C.watchTimer) } catch (_) {}
          C.watchTimer = null
        }
      }
      function scheduleWatch(ms) {
        if (C.dead) return
        stopWatch()
        var wait = (ms == null)
          ? (C.watchFails >= UI2_WATCH_MAX_FAILS ? UI2_WATCH_SLOW_MS : UI2_WATCH_MS)
          : Math.max(0, Number(ms) || 0)
        C.watchTimer = window.setTimeout(function () { C.watchTimer = null; watchTick() }, wait)
      }
      function startWatch(delay) {
        if (C.dead) return
        if (!watchVisible()) { stopWatch(); return }
        scheduleWatch(delay == null ? 0 : delay)
      }
      function resetWatch() {
        stopWatch()
        C.watchLast = null
        C.watchPending = null
        C.watchIgnorePage = false
        C.watchFails = 0
      }
      function queueUnsaved() {
        if (!C.queue) return 0
        try {
          var qs = C.queue.state()
          return (qs && Number(qs.unsaved) > 0) ? Number(qs.unsaved) : 0
        } catch (_) { return 0 }
      }
      // 只有「焦点在 UI 话布面板里」才算正在编辑：用户在聊天框/别处输入时，
      //   面板照样该自动刷新（全局 activeElement 一律当忙会让 AI 改动永远进不来）
      function insidePanel(ae) {
        var host = box.current
        var slot = C.projSlot
        var node = ae
        for (var i = 0; node && i < 200; i++) {
          if (node === host || node === slot) return true
          node = node.parentNode || null
        }
        return false
      }
      function inputFocused() {
        try {
          var d = docOf()
          var ae = d && d.activeElement
          if (!ae) return false
          if (!insidePanel(ae)) return false
          if (ae.isContentEditable) return true
          var tag = String(ae.tagName || '').toUpperCase()
          return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
        } catch (_) { return false }
      }
      function watchBusy() { return queueUnsaved() > 0 || inputFocused() }

      function toastAutoSync() {
        upd({ watchToast: '已同步 AI 的改动' })
        if (C.watchToastTimer != null) {
          try { window.clearTimeout(C.watchToastTimer) } catch (_) {}
        }
        C.watchToastTimer = window.setTimeout(function () {
          C.watchToastTimer = null
          if (!C.dead) upd({ watchToast: '' })
        }, UI2_WATCH_TOAST_MS)
      }

      // 项目属性/尺寸被改 → 只刷新项目信息，不重选项目（否则会清空当前页/重建视图）
      function refreshProjectInfo(project) {
        return ccvUi2GetJson(UI2_API_BASE + '/projects').then(function (res) {
          if (C.dead || C.project !== project) return
          var list = (res && res.projects) || []
          C.projects = list
          var info = C.projectInfo || { name: project, size: [400, 900], platform: 'web' }
          for (var i = 0; i < list.length; i++) {
            var p = list[i]
            if (p && p.name === project) {
              info = {
                name: project,
                size: ccvUi2SizeOk(p.size) ? [Number(p.size[0]), Number(p.size[1])] : info.size,
                platform: (UI2_PLATFORMS.indexOf(p.platform) >= 0) ? p.platform : info.platform,
              }
              break
            }
          }
          C.projectInfo = info
          upd({ projects: list, projectInfo: info })
        })
      }

      // 把「检测到但还没刷」的变化落地；完成后更新基线并 toast。
      //   刷新失败 → 不更新基线，下一轮轮询会再试（不静默丢）。
      function applyWatchPending() {
        var p = C.watchPending
        if (!p || C.dead || C.watchRefreshing) return
        if (watchBusy()) return
        if (C.project !== p.project || String(C.pageId) !== String(p.pageId)) { C.watchPending = null; return }
        C.watchPending = null
        C.watchRefreshing = true
        var done = function (ok) {
          C.watchRefreshing = false
          if (C.dead || C.project !== p.project) return
          if (ok === false) return
          C.watchLast = p.snap
          toastAutoSync()
          if (p.ch.pages || p.ch.order || p.ch.project) warmProjectSpecs(p.project)
        }
        var work
        if (p.ch.pages || p.ch.order || p.ch.project) {
          work = (p.ch.project ? refreshProjectInfo(p.project) : Promise.resolve()).then(function () {
            if (C.dead || C.project !== p.project) return null
            // keepPage：当前页还在就用 view.refresh（保留缩放/滚动）；被删则 loadPage 选第一页
            return loadPages({ select: C.pageId || '', keepPage: true })
          })
        } else if (p.ch.page) {
          work = C.pageId ? loadPage(C.pageId, { refresh: true }) : loadPage(p.pageId)
        } else {
          work = Promise.resolve()
        }
        Promise.resolve(work).then(function () { done(true) }, function (e) {
          ccvUi2Log('自动刷新失败（下一轮重试）：' + ((e && e.message) || e))
          done(false)
        })
      }

      // 消化一次 watch 回包：建基线 / 只更新基线 / 记 pending 或立刻刷新
      function handleWatch(res, project, pageId) {
        var snap = watchSnap(res, project, pageId)
        var last = C.watchLast
        if (!last || last.project !== project || last.pageId !== pageId) {
          C.watchLast = snap
          C.watchIgnorePage = false
          return
        }
        var ch = watchDiff(last, snap)
        if (!ch.project && !ch.pages && !ch.order && !ch.page) return
        // 自己刚写盘的回声：只有 pageRev 变 → 记下新基线，绝不重拉（不然每次保存完白刷一次）
        if (C.watchIgnorePage && !ch.project && !ch.pages && !ch.order && ch.page) {
          C.watchLast = snap
          C.watchIgnorePage = false
          return
        }
        C.watchIgnorePage = false
        C.watchPending = { project: project, pageId: pageId, snap: snap, ch: ch }
        if (watchBusy()) return   // 等队列空闲（queue.onState）再补
        applyWatchPending()
      }

      function watchTick() {
        if (C.dead) return
        if (!C.project) { scheduleWatch(); return }
        if (!watchVisible()) return   // 隐藏期间不轮询；恢复可见时 visibilitychange 立即拉一次
        if (C.watchBusy || C.watchRefreshing) { scheduleWatch(); return }
        if (!C.queue) { scheduleWatch(); return }   // 模块还没加载完，等下一轮
        var project = C.project
        var pageId = C.pageId
        C.watchBusy = true
        var url = UI2_API_BASE + '/watch?project=' + encodeURIComponent(project)
        if (pageId) url += '&page=' + encodeURIComponent(pageId)
        ccvUi2GetJson(url).then(function (res) {
          C.watchBusy = false
          if (C.dead || C.project !== project) return
          C.watchFails = 0
          handleWatch(res, project, pageId)
          scheduleWatch()   // 恢复回 1.5 秒
        }, function (e) {
          C.watchBusy = false
          if (C.dead || C.project !== project) return
          C.watchFails++
          // 静默跳过本轮（不弹红条、不 console.warn 刷屏）；
          // 连续失败 3 次以上自动降级成 5 秒一次，成功后 scheduleWatch() 回到 1.5 秒
          ccvUi2Log('watch 轮询失败（第 ' + C.watchFails + ' 次）：' + ((e && e.message) || e))
          scheduleWatch()
        })
      }

      // ── 项目条：画进视图表头左侧的槽（renderProjectBar 交出来的那个元素）──
      function drawProjBar(s) {
        if (C.dead) return
        var host = C.projSlot
        if (!host || typeof host.appendChild !== 'function') return
        var d = docOf()
        if (!d || typeof d.createElement !== 'function') return
        var view = s || C.lastState || {}
        // 挂载发生在 setState 之后、下一次 render 之前 —— 这时用最近一次 render 的 state
        //   可能还没有项目列表；用 C 上的最新值兜一下，避免表头闪一下「还没有项目」
        if (!(view.projects && view.projects.length) && (C.projects || []).length) {
          view = Object.assign({}, view, {
            projects: C.projects,
            project: C.project || view.project || '',
            phase: view.phase || 'ready',
          })
        }
        try {
          if ('innerHTML' in host || host.innerHTML !== undefined) host.innerHTML = ''
          var bar = ccvUi2BuildProjBar(d, view, projBarAct())
          if (bar) host.appendChild(bar)
        } catch (e) {
          ccvUi2Log('项目条绘制失败：' + ((e && e.message) || e))
          return
        }
        syncProjDocListeners(view)
      }

      // 只有「项目条该变」的字段变了才重画；输入框里的纯文字不在签名里
      //   → 打字时不会重画 → 不丢焦点（test-client-split 也锁着组件恰好 4 个 hook，不能加 effect）
      function projBarSig(s) {
        var names = []
        var list = (s && s.projects) || []
        for (var i = 0; i < list.length; i++) {
          var p = list[i] || {}
          names.push(String(p.name || '') + ':' + (Number(p.pages) || 0))
        }
        var u = (s && s.projUI) || {}
        var f = (s && s.form) || {}
        return [s && s.phase, s && s.project, names.join(','), u.menu, u.rename, u.del, u.err,
          f.open, f.preset, f.err, s && s.busy].join('\u0001')
      }
      function syncProjBar(s) {
        if (!C.projSlot) return
        var sig = projBarSig(s)
        if (sig === C.projBarSig) return
        C.projBarSig = sig
        drawProjBar(s)
      }

      function projPopoverOpen(s) {
        var u = (s && s.projUI) || {}
        return !!((s && s.form && s.form.open) || u.menu || u.rename || u.del)
      }

      // 项目浮层开着才挂「点别处 / Esc 收起」；关掉就摘（destroy/cleanup 也会摘）
      function syncProjDocListeners(s) {
        var d = docOf()
        if (!d || typeof d.addEventListener !== 'function') return
        var open = projPopoverOpen(s || C.lastState)
        if (open && !C.pbAway) {
          C.pbAway = {
            click: function () { closeProjPopovers() },
            key: function (ev) {
              if (ev && (ev.key === 'Escape' || ev.key === 'Esc')) closeProjPopovers()
            },
          }
          d.addEventListener('click', C.pbAway.click)
          d.addEventListener('keydown', C.pbAway.key)
        } else if (!open && C.pbAway) {
          try { d.removeEventListener('click', C.pbAway.click) } catch (_) {}
          try { d.removeEventListener('keydown', C.pbAway.key) } catch (_) {}
          C.pbAway = null
        }
      }

      function closeProjPopovers() {
        setSt(function (prev) {
          var pu = prev.projUI || {}
          if (!(prev.form && prev.form.open) && !pu.menu && !pu.rename && !pu.del) return prev
          return Object.assign({}, prev, {
            form: Object.assign({}, prev.form, { open: false }),
            projUI: Object.assign({}, prev.projUI, { menu: false, rename: false, del: false }),
          })
        })
      }

      // 菜单互斥的另一半：客户端要开自己的浮层前，先把视图的导出/缩放下拉收起
      function closeViewMenus() {
        if (C.handle && typeof C.handle.closeMenus === 'function') {
          try { C.handle.closeMenus() } catch (_) {}
        }
      }

      // 把写队列状态同步到视图表头那颗保存圆点
      function syncSaveDot(s) {
        var h = C.handle
        if (!h || typeof h.setSaveState !== 'function') return
        var v = s || C.lastState || {}
        if (C.queue) {
          try { v = Object.assign({}, v, { save: C.queue.state() }) } catch (_) {}
        }
        try { h.setSaveState(ccvUi2DotState(v, v.viewDirty), saveLabel(v)) } catch (_) {}
      }

      function projBarAct() {
        return {
          select: function (v) { onProjectChange({ target: { value: v } }) },
          newProject: openForm,
          menu: openProjectMenu,
          rename: startProjectRename,
          remove: startProjectDelete,
          cancel: cancelProjectUI,
          renameName: function (v) { patchProjUI({ name: String(v == null ? '' : v), err: '' }) },
          renameOK: function (v) { submitProjectRename(v) },
          delOK: confirmProjectDelete,
          dismissErr: function () { patchProjUI({ err: '' }) },
          newName: function (v) { patchForm({ name: String(v == null ? '' : v), err: '' }) },
          newPreset: function (v) { patchForm({ preset: String(v || 'phone'), err: '' }) },
          newW: function (v) { patchForm({ w: String(v == null ? '' : v), err: '' }) },
          newH: function (v) { patchForm({ h: String(v == null ? '' : v), err: '' }) },
          newPlatform: function (v) { patchForm({ platform: String(v || 'web'), err: '' }) },
          create: createProject,
          closeForm: closeForm,
        }
      }

      // ── 模块加载（先渲染器、后 v2 视图；版本不符给可读错误）──
      //   两个模块都带同一个版本参数 v=EXPECT_VIEW2_VERSION：
      //   2026-12-05 主人报「渲染层没实现 x/y」实为浏览器缓存了旧 renderer ——
      //   渲染器 URL 以前不带 v=（视图带了），老浏览器 fetch 命中内存缓存继续用旧 ui-canvas.js。
      //   带 v= 后发版换版本号 → URL 变 → 浏览器一定重新拉新渲染器。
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
          loadModule(UI2_RENDERER_URL, EXPECT_VIEW2_VERSION),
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
        return ccvUi2PostJson(path, body).then(function (res) {
          // 写盘成功 → 缓存跟上：面板下次拿 pageSpecs 时就是新内容（失败不动缓存）
          rememberWrittenSpec(body && body.project, body && body.id, body)
          return res
        })
      }

      // ── 交互面板数据源：整个项目所有页的整页 spec ───────────────────
      //  为什么：视图不联网（铁律），「别的页有什么动作」只能由客户端喂；
      //    以前只喂当前页 → 面板一打开只有当前页 / 翻过的页的动作。
      //  缓存：C.specCache[project][pageId] = page/get 回来的整页 spec（含 root）
      //    · 成功拉过就复用；页面删除 / 项目删除要清，项目改名要跟着搬
      //    · patch/replace 成功 → 就地更新缓存项（不重新拉整页）
      //  首屏：≤ UI2_SPEC_EAGER_MAX 页等 spec 齐再 mount（面板一开就列全）；
      //    更多就先 mount 当前页，其余后台补（补完在下一次 mount 时带上 ——
      //    视图没有 setPageSpecs 入口，不重建当前视图，免得丢选中/撤销/预览态）。
      function specCacheOf(project) {
        project = String(project == null ? '' : project)
        if (!project) return null
        if (!C.specCache[project]) C.specCache[project] = {}
        return C.specCache[project]
      }
      function rememberSpec(project, page) {
        if (C.dead || !page || typeof page !== 'object' || !page.id) return
        var map = specCacheOf(project)
        if (map) map[String(page.id)] = page
      }
      function forgetSpec(project, id) {
        var map = C.specCache[String(project == null ? '' : project)]
        if (map && id != null) delete map[String(id)]
      }
      function pageSpecsNow() {
        return ccvUi2PageSpecsOf(C.specCache, C.project, C.pages)
      }
      // 写盘成功 → 更新缓存项（replace：整页；patch：把 ops 叠到缓存副本上）
      function rememberWrittenSpec(project, id, body) {
        if (!project || id == null || !body) return
        var map = specCacheOf(project)
        if (!map) return
        id = String(id)
        if (body.spec && body.spec.root) {
          var spec = ccvUi2Clone(body.spec)
          if (spec && !spec.id) spec.id = id
          if (spec && spec.root) map[id] = spec
          return
        }
        var cur = map[id]
        if (!cur || !cur.root || !Array.isArray(body.ops) || !body.ops.length) return
        var r = ccvUi2ApplyOps(cur, body.ops)
        if (r && r.ok && r.spec && r.spec.root) map[id] = r.spec
      }
      function fetchOneSpec(project, id) {
        return ccvUi2PostJson('/page/get', { project: project, id: id }).then(function (res) {
          if (C.dead || C.project !== project) return true
          var page = (res && res.page) || null
          if (!page) return false
          rememberSpec(project, page)
          return true
        }, function (err) {
          if (C.dead || C.project !== project) return true
          ccvUi2Log('整页 spec 拉取失败 ' + id + '：' + ((err && err.message) || err))
          return false
        })
      }
      function loadSpecBatches(project, ids) {
        var failed = []
        var at = 0
        function next() {
          if (C.dead || C.project !== project || at >= ids.length) return Promise.resolve()
          // ≤200 页直接并发；更多按 200 一片依次拉（不一口气压死宿主）
          var batch = ids.slice(at, at + UI2_SPEC_CHUNK)
          at += UI2_SPEC_CHUNK
          return Promise.all(batch.map(function (id) { return fetchOneSpec(project, id) }))
            .then(function (rows) {
              for (var i = 0; i < batch.length; i++) if (rows[i] === false) failed.push(batch[i])
              return next()
            })
        }
        return next().then(function () {
          if (C.dead || C.project !== project || !failed.length) return
          // 失败降级：面板少列这几页，其余照常；只记一条 warn，绝不弹红条
          ccvUi2Warn(failed.length + ' 页的整页 spec 没拉到，交互面板会少列这几页：' + failed.join(', '))
        })
      }
      function ensureProjectSpecs(project, pages) {
        project = String(project == null ? '' : project)
        if (C.dead || !project) return Promise.resolve()
        if (C.specInflight && C.specInflight.project === project) return C.specInflight.promise
        var map = specCacheOf(project)
        var ids = []
        var list = Array.isArray(pages) ? pages : []
        for (var i = 0; i < list.length; i++) {
          var id = String((list[i] && list[i].id) || '')
          if (id && map && !map[id]) ids.push(id)
        }
        if (!ids.length) return Promise.resolve()
        var p = loadSpecBatches(project, ids).then(function () {
          if (C.specInflight && C.specInflight.promise === p) C.specInflight = null
        }, function () {
          if (C.specInflight && C.specInflight.promise === p) C.specInflight = null
        })
        C.specInflight = { project: project, promise: p }
        return p
      }
      function waitProjectSpecs(project, pages) {
        // mount 前等 spec，但最多 UI2_SPEC_WAIT_MS：个别页卡住也不顶住首屏
        return new Promise(function (resolve) {
          var done = false
          var timer = null
          function finish() {
            if (done) return
            done = true
            if (timer != null) { try { window.clearTimeout(timer) } catch (_) {} }
            resolve()
          }
          try { timer = window.setTimeout(finish, UI2_SPEC_WAIT_MS) } catch (_) { timer = null }
          ensureProjectSpecs(project, pages).then(finish, finish)
        })
      }
      function warmProjectSpecs(project) {
        project = String(project || '')
        if (!project) return
        ensureProjectSpecs(project, C.pages).then(null, function () {})
      }
      function mountViewWithSpecs(folded) {
        if (C.dead) return Promise.resolve()
        var project = C.project
        var pages = C.pages || []
        if (pages.length <= UI2_SPEC_EAGER_MAX) {
          return waitProjectSpecs(project, pages).then(function () {
            if (C.dead || C.project !== project) return
            mountView(folded)
          })
        }
        // 大项目：先把当前页挂上（不拖慢首屏），其余页 spec 后台补
        mountView(folded)
        warmProjectSpecs(project)
        return Promise.resolve()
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
        resetWatch()   // 切项目：先停旧定时器 + 清基线，页面列表拉完再重启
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
        return loadPages({ select: C.lastPage[name] || '' }).then(function (r) {
          if (!C.dead) startWatch(0)
          return r
        })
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
          // keepPage（自动刷新 watch 用）：当前页还在 → 走 view.refresh，保住缩放/滚动；
          //   当前页被别处删了 → found 已是第一页，loadPage 重新挂载（符合"自动选第一页"）
          return loadPage(found, (opts.keepPage === true && found === want) ? { refresh: true } : undefined)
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
          if (C.queue && res.rev != null) {
            C.queue.setRev(C.queue.keyOf(project, page.id), res.rev)
            // ★ P0：页面内容刚拉过 → 视图所示内容就是这个 rev
            C.queue.setSpecRev(C.queue.keyOf(project, page.id), res.rev)
          }
          rememberSpec(project, page)   // 当前页也进整页缓存（交互面板要含当前页）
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
              return mountViewWithSpecs(folded).then(function () { return page })
            }
            // 切页后仍要保证整个项目的 spec 都在缓存里（大项目 / 新增页 → 后台补）
            warmProjectSpecs(project)
          } else {
            return mountViewWithSpecs(folded).then(function () { return page })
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
            // 交互面板数据源（2026-11-30）：别的页的整页 spec，缓存里有就带上；
            //   视图不联网 —— 不给它，面板就只能列当前页 / 翻过的页
            pageSpecs: pageSpecsNow(),
            // 关键接缝（2026-11-28）：视图在表头最左侧留 .ccv2-projslot，建好后调它；
            //   客户端把自己的项目选择器 DOM 画进这个槽 → 顶栏只有一排
            renderProjectBar: function (slotEl) {
              C.projSlot = slotEl || null
              C.projBarSig = ''
              drawProjBar(C.lastState)
              syncSaveDot(C.lastState)
            },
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
          // 视图开了表头菜单（导出 / 缩放）→ 收起客户端的项目 ⋯ 菜单（两个菜单互斥）
          onMenuOpen: function () { closeProjPopovers() },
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
          forgetSpec(project, id)   // 页没了，交互面板也不该再列它的动作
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
        closeViewMenus()
        setSt(function (prev) {
          var open = !prev.projUI.menu
          return Object.assign({}, prev, {
            form: Object.assign({}, prev.form, { open: false }),
            projUI: Object.assign({}, prev.projUI, { menu: open, rename: false, del: false, err: '' }),
          })
        })
      }
      function startProjectRename() {
        if (!C.project) return
        closeViewMenus()
        patchProjUI({ menu: false, rename: true, del: false, name: C.project, err: '' })
      }
      function startProjectDelete() {
        if (!C.project) return
        closeViewMenus()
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
          // 整页 spec 缓存跟着项目改名搬（不搬的话交互面板要重新拉一遍全项目）
          if (C.specCache[oldName]) {
            C.specCache[newName] = C.specCache[oldName]
            delete C.specCache[oldName]
          }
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
          delete C.specCache[project]   // 项目都没了，整页 spec 缓存一并清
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
          notice: '页面已被 AI 修改，已刷新；你的这次改动未写入，请重做一次',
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
          rememberSpec(project, page)   // 409 之后拉到的最新页也更新缓存（面板别列旧动作）
          if (C.queue && res.rev != null) {
            C.queue.setRev(C.queue.keyOf(project, id), res.rev)
            C.queue.setSpecRev(C.queue.keyOf(project, id), res.rev)
          }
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
        if (C.dead) return
        closeViewMenus()
        setSt(function (prev) {
          return Object.assign({}, prev, {
            form: Object.assign(ccvUi2InitialForm(), { open: true }),
            projUI: Object.assign({}, prev.projUI, { menu: false, rename: false, del: false, err: '' }),
          })
        })
      }
      function closeForm() {
        setSt(function (prev) {
          return Object.assign({}, prev, { form: ccvUi2InitialForm() })
        })
      }
      function createProject() {
        var f = (C.lastState && C.lastState.form) || ccvUi2InitialForm()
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
        // 渲染期同步「项目条」和「保存圆点」：只动视图自己建的 DOM（React 不管那块），
        //   不加 hook（组件 hook 数被 test-client-split 锁着）；纯打字不在签名里 → 不重画
        C.lastState = s
        syncSaveDot(s)
        syncProjBar(s)
        // 2026-11-28（计划 C）：视图挂着时，项目名 / 页数 / 保存状态都在视图表头那一排里
        //   （项目选择器由 renderProjectBar 画进表头槽）——不再单独渲染状态行 + 项目行。
        //   没有视图（空项目 / 无项目 / 载入失败）时才退回兜底项目行，否则连项目都切不了。
        var viewLive = !!(C.handle && s.phase === 'ready')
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
        if (!viewLive) kids.push(renderProjectRow())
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
        // 自动同步成功的轻量提示（2 秒自己消失，不挡操作）
        if (s.watchToast) {
          kids.push(h('div', {
            key: 'watchToast', 'data-ccv-v2-watch-toast': '', style: UI2_STYLE.watchToast,
          }, s.watchToast))
        }
        // ⚠️ 视图宿主**任何 phase 都必须留在树上**（v1 出过"宿主被摘掉 → 画布永远空白"）
        kids.push(h('div', { key: 'host', ref: box, 'data-ccv-v2-host': '', style: UI2_STYLE.host }))
        return h('div', { 'data-ccv-v2': '', style: UI2_STYLE.root }, kids)
      }

      // ── 生命周期 ──
      function boot() {
        C.dead = false
        // 自动感知：标签页隐藏 → 停轮询；恢复可见 → 立即补拉一次并继续
        C.watchVis = function () {
          if (C.dead) return
          if (watchVisible()) startWatch(0)
          else stopWatch()
        }
        try {
          var wd = docOf()
          if (wd && typeof wd.addEventListener === 'function') wd.addEventListener('visibilitychange', C.watchVis)
        } catch (_) {}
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
              // 队列已经「全部落盘」时，视图那边遗留的 dirty 标记也该放下了 ——
              //   否则表头圆点保存成功后还一直显示「未保存」（旧的 status 行同病）
              var savedClean = !!(s && s.status === 'saved' && !(Number(s.unsaved) > 0))
              if (savedClean) C.viewDirty = false
              // 本端刚写盘成功 → 下一次 pageRev 变化是"自己的回声"：只更新基线，
              //   不当成 AI 的改动重拉（否则每保存一次就白刷一次视图）
              var wrote = Number(s && s.stats && ((s.stats.patches || 0) + (s.stats.replaces || 0))) || 0
              if (savedClean && wrote > (C.watchWriteCount || 0)) {
                C.watchWriteCount = wrote
                C.watchIgnorePage = true
              }
              upd(savedClean ? { save: s, viewDirty: false } : { save: s })
              // 队列从 busy 回到 idle → 把「等队列空闲」的自动刷新补上（任务书⑦）
              if (savedClean && C.watchPending) applyWatchPending()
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
          startWatch(0)   // 首轮 watch 建立指纹基线（发现变化后下一轮才重拉）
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
        // 自动感知的定时器/监听一律在卸载时清掉（不能泄漏 setTimeout）
        stopWatch()
        C.watchPending = null
        C.watchRefreshing = false
        if (C.watchToastTimer != null) {
          try { window.clearTimeout(C.watchToastTimer) } catch (_) {}
          C.watchToastTimer = null
        }
        try {
          var wd = docOf()
          if (C.watchVis && wd && typeof wd.removeEventListener === 'function') {
            wd.removeEventListener('visibilitychange', C.watchVis)
          }
        } catch (_) {}
        C.watchVis = null
        try {
          if (C.queue) {
            C.queue.flush()
            C.queue.dispose()
          }
        } catch (_) {}
        try { if (C.guard) C.guard.off() } catch (_) {}
        // 项目浮层的 document 监听在卸载时**必须**摘掉（不能只在关面板时摘）
        try {
          var d = docOf()
          if (C.pbAway && d && typeof d.removeEventListener === 'function') {
            d.removeEventListener('click', C.pbAway.click)
            d.removeEventListener('keydown', C.pbAway.key)
          }
        } catch (_) {}
        C.pbAway = null
        destroyView()
      }

      // 项目条重画 + 保存圆点同步在 renderTree() 里做（不加 hook：hook 数被 test-client-split 锁着）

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
