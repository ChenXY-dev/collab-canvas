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