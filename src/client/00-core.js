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
