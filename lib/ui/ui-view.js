// ═══════════════════════════════════════════════════════════════════════
// UI 话布 · 视图（纯 DOM，不依赖 React）
//
// 为什么不用 React：话布面板是 React 组件树（BodyInner 七百多行 ✗）
//   把设计工具的交互塞进去，改坏一次就整块白屏 ✗（历史上栽过 ✗）
//   这里自成一套：mount(容器) → 自管理 DOM → 卸载只清空容器 ✓
//
// 依赖：window.__ccvUi（渲染器，lib/ui/ui-canvas.js）✓ 必须先加载 ✓
// 对外：window.__ccvUiView.mount(el, opts) / .unmount(el)
//   opts = {
//     docs: [{ path, title, md }],       // 文档列表（含 ui 块的）
//     onSave: function (path, md, done)  // 存盘回调（done(err)）
//   }
// ═══════════════════════════════════════════════════════════════════════
;(function () {
  'use strict'

  var STYLE_ID = 'ccv-ui-view-style'
  // ★ 唯一阈值（2026-11-22 布局层二次修复）：只有 JS 用这个数 —— 量的是**面板**宽度，
  //   算完写进根节点的 data-wide，CSS 靠 [data-wide="1"] 切三栏。
  //   为什么不交给 @media：@media 看的是**窗口**宽度。DSH 里面板约 854px、窗口 1920px，
  //   媒体查询永远匹配 → CSS 三栏、JS 窄栏，左右两列被压成 14px 竖缝 ✗（主人截图就是它）
  var WIDE_MIN = 760

  // ── 样式（布局层整体重写，2026-11-22）──────────────────────────────
  //   验收基准：docs/UI-LAYOUT-SPEC.md。铁律：
  //   ① 入口只放表头按钮 .uiv-hbtn（flex:0 0 auto，永远不参与压缩）
  //   ② 属性栏位置不动：宽栏第 3 列 / 窄栏底部一条
  //   ③ 花括号必须配平；宽栏只用 data-wide 属性驱动（CSS 里不许再写 @media 宽度判断）
  //   ④ 显隐只用 data-on；--uiv-lw/--uiv-rw 只用于宽栏列宽
  function ensureCss() {
    if (document.getElementById(STYLE_ID)) return null
    var el = document.createElement('style')
    el.id = STYLE_ID
    el.textContent = [
      // ── 根：窄栏 = 竖向单列（表头 / 画布 / 属性栏 / 待改，各占一行）
      '[data-ccv-uiv]{display:flex;flex-direction:column;width:100%;height:100%;min-height:0;',
      'position:relative;overflow:hidden;background:var(--dsw-alias-bg-base,var(--dsw-static-neutral-bluish-00));',
      'color:var(--dsw-alias-label-primary,#1c1f23);',
      'font:13px/1.5 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}',
      '[data-ccv-uiv] *{box-sizing:border-box}',
      // ── 表头：唯一入口在这里（不许改成竖条/浮层，spec §0.1）
      '[data-ccv-uiv] .uiv-hd{display:flex;align-items:center;gap:8px;padding:10px 12px;flex:0 0 auto;',
      'min-width:0;flex-wrap:wrap;overflow:hidden;border-bottom:1px solid var(--dsw-alias-border-l1,#e3e6ea);',
      'background:var(--dsw-alias-bg-layer-1,#f7f8fa)}',
      '[data-ccv-uiv] .uiv-hd b{flex:0 0 auto;font-size:13px;font-weight:600;white-space:nowrap}',
      '[data-ccv-uiv] .uiv-hd>.sub{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;',
      'white-space:nowrap;color:var(--dsw-alias-label-secondary,#5b6169);font-size:12px}',
      // 入口按钮：flex:0 0 auto + min-width —— 任何宽度下都不会被挤成 0 宽 ✓
      '[data-ccv-uiv] .uiv-hbtn{flex:0 0 auto;min-width:42px;height:24px;padding:0 8px;border-radius:6px;',
      'font-size:12px;line-height:22px;white-space:nowrap;cursor:pointer;',
      'border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));background:var(--dsw-alias-bg-layer-1,#f7f8fa);',
      'color:var(--dsw-alias-label-secondary,#5b6169)}',
      '[data-ccv-uiv] .uiv-hbtn:hover{color:var(--dsw-alias-brand-primary);',
      'border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-interactive-bg-hover)}',
      '[data-ccv-uiv] .uiv-ver{flex:0 0 auto;font-size:11px;opacity:.55;white-space:nowrap;',
      'font-family:ui-monospace,Menlo,monospace}',
      // ── 每页小标签（2026-11-24：多文档平铺，标签 = 文档名 · 屏名）
      //   为什么放卡片正上方：一屏一屏往下滚时标签就在卡片头顶 → 一眼知道这屏属于哪篇 ✓
      '[data-ccv-uiv] .uiv-cap{flex:0 0 auto;max-width:100%;font-size:11px;line-height:1.4;',
      'font-family:ui-monospace,Menlo,monospace;color:var(--dsw-alias-label-secondary,#5b6169);',
      'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin:0 0 4px}',
      '[data-ccv-uiv] .uiv-page{display:flex;flex-direction:column;align-items:center;flex:0 0 auto;',
      'min-width:0;max-width:100%}',
      // ── 画布 ──
      //   ★ P1-3：画布不再用 flex 居中直接堆卡片（负溢出侧永远滚不到）；
      //   现在 = 可滚动舞台 + 一个 width:max-content 的内层（窄时 margin:auto 居中，
      //   宽时左右边距归 0 → scrollLeft=0 就看得到左缘，滚到底看得到右缘 ✓）
      '[data-ccv-uiv] .uiv-stage{flex:1 1 auto;min-height:0;min-width:0;overflow:auto;position:relative;',
      'display:flex;flex-direction:column;align-items:flex-start;',
      'background:var(--dsw-alias-bg-module-platform,#f5f6f7)}',
      '[data-ccv-uiv] .uiv-scan{display:flex;flex-direction:column;align-items:center;width:max-content;',
      'margin:0 auto;padding:16px 16px;flex:0 0 auto}',
      '[data-ccv-uiv] .uiv-scan[data-side="1"]{flex-direction:row;flex-wrap:wrap;align-items:flex-start;',
      'justify-content:center;gap:0 16px}',
      // 纸面作用域（P1-4/P1-2）：画布里的稿子永远按「浅色纸」渲染，不跟宿主深色切；
      //   深色稿请在 spec.theme 里自己声明整套 token（契约允许），不要靠宿主主题。
      '[data-ccv-uiv] .uiv-card{--dsw-alias-bg-layer-1:var(--dsw-static-neutral-bluish-00);',
      '--dsw-alias-bg-layer-2:var(--dsw-static-neutral-bluish-55);',
      '--dsw-alias-label-primary:var(--dsw-static-neutral-bluish-1000);',
      '--dsw-alias-label-secondary:var(--dsw-static-neutral-bluish-700);',
      '--dsw-alias-label-tertiary:var(--dsw-static-neutral-bluish-600);',
      '--dsw-alias-border-l1:color-mix(in srgb,var(--dsw-static-neutral-bluish-1000) 8%,transparent);',
      '--dsw-alias-brand-primary:var(--dsw-static-neutral-bluish-1000);',
      '--dsw-alias-label-primary-foreground:var(--dsw-static-neutral-bluish-00);',
      '--dsw-alias-state-error-primary:var(--dsw-static-red-600);',
      '--dsw-alias-interactive-bg-hover:color-mix(in srgb,var(--dsw-static-neutral-bluish-1000) 8%,transparent);',
      'border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));',
      'box-shadow:0 6px 18px rgba(16,24,40,.08);background:var(--dsw-static-neutral-bluish-00);',
      'overflow:hidden;margin:0 0 14px;cursor:crosshair;position:relative;flex:0 0 auto}',
      '[data-ccv-uiv] .uiv-card [data-ui-path]{position:relative}',
      '[data-ccv-uiv] [data-ui-free]{box-sizing:border-box}',
      '[data-ccv-uiv] [data-ui-free]>*{flex:1 1 auto;min-width:0;min-height:0}',
      '[data-ccv-uiv] .uiv-card [data-ui-path]:hover{outline:1px dashed var(--dsw-alias-brand-primary);',
      'outline-offset:1px}',
      '[data-ccv-uiv] .uiv-card [data-ui-path].uiv-pick{outline:2px solid var(--dsw-alias-brand-primary);',
      'outline-offset:1px;background:var(--dsw-alias-interactive-bg-hover)}',
      '[data-ccv-uiv] .uiv-lbl{color:var(--dsw-alias-label-secondary,#5b6169);font-size:11.5px;',
      'text-align:center;margin:-6px 0 14px}',
      '[data-ccv-uiv] .uiv-empty{color:var(--dsw-alias-label-secondary,#5b6169);text-align:center;',
      'padding:32px 12px;font-size:12px}',
      '[data-ccv-uiv] .uiv-err{border:1px dashed var(--dsw-alias-state-error-primary);border-radius:8px;',
      'padding:8px 10px;margin:0 auto 12px;color:var(--dsw-alias-state-error-primary);font-size:12px}',
      // ── 撤销/重做按钮（P0-3）：与 .uiv-hbtn 同样的 flex:0 0 auto，但不共用类 —— 布局回归断言「表头恰好两个 uiv-hbtn」 ──
      '[data-ccv-uiv] .uiv-ubtn{flex:0 0 auto;min-width:38px;height:24px;padding:0 7px;border-radius:6px;',
      'font-size:12px;line-height:22px;white-space:nowrap;cursor:pointer;',
      'border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));background:var(--dsw-alias-bg-layer-1,#f7f8fa);',
      'color:var(--dsw-alias-label-secondary,#5b6169)}',
      '[data-ccv-uiv] .uiv-ubtn:hover:not(:disabled){color:var(--dsw-alias-brand-primary);',
      'border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-interactive-bg-hover)}',
      '[data-ccv-uiv] .uiv-ubtn:disabled{opacity:.38;cursor:default}',
      // ── 错误条置顶（P1-5）：sticky 在画布顶部 = 表头下方，坏块不再排在 900px 之外 ──
      '[data-ccv-uiv] .uiv-errbar{position:sticky;top:0;z-index:7;align-self:stretch;margin:0 12px 10px;',
      'border:1px solid var(--dsw-alias-state-error-primary);border-radius:8px;',
      'background:var(--dsw-alias-bg-layer-1,#f7f8fa);padding:5px 8px;font-size:12px;',
      'color:var(--dsw-alias-state-error-primary);box-shadow:0 4px 10px rgba(16,24,40,.10)}',
      '[data-ccv-uiv] .uiv-errbar .e{display:flex;gap:6px;align-items:center;padding:2px 0;min-width:0}',
      '[data-ccv-uiv] .uiv-errbar .e span{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '[data-ccv-uiv] .uiv-errbar button{flex:0 0 auto;height:20px;padding:0 6px;border-radius:5px;font-size:11px;',
      'cursor:pointer;border:1px solid currentColor;background:transparent;color:inherit}',
      // ── 删除后的 5 秒撤销提示（P0-3）：sticky 在画布底部，重绘后由 renderStage 重新挂 ──
      '[data-ccv-uiv] .uiv-toast{position:sticky;bottom:8px;z-index:8;align-self:center;display:flex;gap:8px;',
      'align-items:center;margin:6px 0 8px;padding:6px 10px;border-radius:8px;font-size:12px;',
      'background:var(--dsw-alias-toast-bg);color:var(--dsw-alias-toast-label);box-shadow:0 6px 18px rgba(16,24,40,.25)}',
      '[data-ccv-uiv] .uiv-toast button{height:22px;padding:0 8px;border-radius:6px;font-size:11px;cursor:pointer;',
      'border:1px solid currentColor;background:transparent;color:var(--dsw-alias-toast-label);font-weight:600}',
      // ── 中性提示条（P2-2/P2-3）：导出/复制没有可操作屏时不再只 console ──
      '[data-ccv-uiv] .uiv-note{position:sticky;bottom:8px;z-index:9;align-self:center;display:flex;gap:8px;',
      'align-items:center;margin:6px 12px 8px;padding:8px 10px;border-radius:8px;font-size:12px;',
      'max-width:calc(100% - 24px);background:var(--dsw-alias-toast-bg);color:var(--dsw-alias-toast-label);',
      'box-shadow:0 6px 18px rgba(16,24,40,.25)}',
      '[data-ccv-uiv] .uiv-note span{min-width:0;overflow:hidden;text-overflow:ellipsis}',
      '[data-ccv-uiv] .uiv-note button{flex:0 0 auto;height:22px;padding:0 8px;border-radius:6px;font-size:11px;',
      'cursor:pointer;border:1px solid currentColor;background:transparent;color:inherit}',
      '[data-ccv-uiv] .uiv-todo .a input{flex:0 0 auto;margin:0 2px 0 0}',
      // ── 图层栏：窄栏 = absolute 左抽屉（显隐只看 data-on）
      '[data-ccv-uiv] .uiv-layers{display:none;position:absolute;left:0;top:var(--uiv-top,0px);bottom:26px;',
      'width:min(280px,calc(100% - 14px));z-index:6;overflow-y:auto;overflow-x:hidden;min-height:0;',
      'background:var(--dsw-alias-bg-layer-1,#f7f8fa);box-shadow:4px 0 16px rgba(16,24,40,.12)}',
      '[data-ccv-uiv] .uiv-layers[data-on="1"]{display:block}',
      '[data-ccv-uiv] .uiv-layers[data-on="0"]{display:none}',
      // 图层列拖宽柄（P2-15）：只在宽栏出现，160–320 可拖，不落盘
      '[data-ccv-uiv] .uiv-grip{display:none;position:absolute;top:0;right:0;bottom:0;width:8px;z-index:3;cursor:col-resize}',
      '[data-ccv-uiv][data-wide="1"] .uiv-grip{display:block}',
      '[data-ccv-uiv] .uiv-grip:hover,[data-ccv-uiv] .uiv-grip[data-drag="1"]{background:var(--dsw-alias-interactive-bg-hover)}',
      // ── 竖条：只有「宽栏 + 该栏收起」才显示（spec §2）；窄栏 JS 恒给 data-on=0
      '[data-ccv-uiv] .uiv-strip{display:none;flex-direction:column;align-items:center;justify-content:center;',
      'width:100%;height:100%;min-height:0;min-width:14px;padding:8px 0;overflow:hidden;',
      'cursor:pointer;user-select:none;background:var(--dsw-alias-bg-layer-1,#f7f8fa);',
      'color:var(--dsw-alias-label-secondary,#5b6169);border-right:1px solid var(--dsw-alias-border-l1,#e3e6ea)}',
      '[data-ccv-uiv] .uiv-strip[data-on="1"]{display:flex}',
      '[data-ccv-uiv] .uiv-strip[data-on="0"]{display:none}',
      '[data-ccv-uiv] .uiv-strip.r{border-right:0;border-left:1px solid var(--dsw-alias-border-l1,#e3e6ea)}',
      '[data-ccv-uiv] .uiv-strip:hover{color:var(--dsw-alias-brand-primary);',
      'background:var(--dsw-alias-bg-layer-2,#eceef1)}',
      '[data-ccv-uiv] .uiv-strip span{writing-mode:vertical-rl;letter-spacing:3px;font-size:12px;line-height:1;',
      'white-space:nowrap}',
      // ── 属性栏：窄栏 = 底部一条（位置不许改，spec §0.2）
      '[data-ccv-uiv] .uiv-compose{position:sticky;bottom:0;flex:0 0 auto;display:none;',
      'max-height:46vh;overflow:auto;min-width:0;padding:8px 12px;',
      'background:var(--dsw-alias-bg-layer-1,#f7f8fa);border-top:1px solid var(--dsw-alias-border-l1,#e3e6ea)}',
      '[data-ccv-uiv] .uiv-compose[data-on="1"]{display:block}',
      '[data-ccv-uiv] .uiv-compose[data-on="0"]{display:none}',
      '[data-ccv-uiv] .uiv-compose .who{font-size:12px;color:var(--dsw-alias-label-secondary,#5b6169);',
      'margin-bottom:6px;font-family:ui-monospace,Menlo,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '[data-ccv-uiv] .uiv-compose .uiv-flabel{font-size:11.5px;font-family:inherit;color:var(--dsw-alias-label-secondary,#5b6169)}',
      '[data-ccv-uiv] .uiv-compose .row{display:flex;gap:6px;flex-wrap:nowrap;min-width:0}',
      '[data-ccv-uiv] .uiv-compose .row input{min-width:0}',
      '[data-ccv-uiv] .uiv-compose .row .uiv-btn{flex:0 0 auto}',
      '[data-ccv-uiv] .uiv-compose input{flex:1;height:30px;border-radius:6px;padding:0 9px;font-size:12.5px;',
      'border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));background:var(--dsw-alias-bg-layer-2,#eef1f5);',
      'color:inherit;outline:none}',
      '[data-ccv-uiv] .uiv-compose input:focus{border-color:var(--dsw-alias-brand-primary);',
      'box-shadow:0 0 0 2px var(--dsw-alias-interactive-bg-hover)}',
      '[data-ccv-uiv] .uiv-btn{height:30px;padding:0 12px;border-radius:6px;font-size:12px;cursor:pointer;',
      'white-space:nowrap;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));background:transparent;color:inherit}',
      '[data-ccv-uiv] .uiv-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '[data-ccv-uiv] .uiv-btn.p{background:var(--dsw-alias-brand-primary);border-color:transparent;color:var(--dsw-alias-label-primary-foreground);font-weight:600}',
      '[data-ccv-uiv] .uiv-btn.uiv-danger{color:var(--dsw-alias-state-error-primary)}',
      // ── 待改汇总（底部一条）
      '[data-ccv-uiv] .uiv-todo{flex:0 0 auto;border-top:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));',
      'max-height:132px;overflow:auto;padding:6px 12px;font-size:12px;',
      'background:var(--dsw-alias-bg-layer-1,#f7f8fa)}',
      '[data-ccv-uiv] .uiv-todo .t{color:var(--dsw-alias-label-secondary,#5b6169);margin:2px 0 4px}',
      '[data-ccv-uiv] .uiv-todo .a{display:flex;gap:6px;padding:3px 0;color:var(--dsw-alias-label-secondary,#5b6169);',
      'cursor:pointer;border-radius:4px}',
      '[data-ccv-uiv] .uiv-todo .a:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '[data-ccv-uiv] .uiv-todo .a.done{opacity:.55;text-decoration:line-through}',
      '[data-ccv-uiv] .uiv-todo .p{font-family:ui-monospace,Menlo,monospace;color:var(--dsw-alias-brand-primary)}',
      // ── 栏头 + 收起按钮 + 图层行
      '[data-ccv-uiv] .uiv-colhd{height:28px;display:flex;align-items:center;gap:6px;padding:0 10px;font-size:11.5px;',
      'letter-spacing:.4px;color:var(--dsw-alias-label-secondary,#5b6169);',
      'border-bottom:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));background:var(--dsw-alias-bg-layer-1,#f7f8fa);',
      'position:sticky;top:0;z-index:1;flex:0 0 auto}',
      '[data-ccv-uiv] .uiv-fold{margin-left:auto;flex:0 0 auto;height:20px;padding:0 6px;border-radius:4px;',
      'font-size:11px;line-height:18px;cursor:pointer;background:transparent;',
      'border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));color:var(--dsw-alias-label-secondary,#5b6169)}',
      '[data-ccv-uiv] .uiv-fold:hover{color:var(--dsw-alias-brand-primary);',
      'border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-interactive-bg-hover)}',
      '[data-ccv-uiv] .uiv-lrow{display:flex;align-items:center;gap:6px;padding:4px 12px;font-size:12px;',
      'cursor:pointer;color:var(--dsw-alias-label-secondary,#5b6169);white-space:nowrap;min-width:0;overflow:hidden}',
      '[data-ccv-uiv] .uiv-lrow:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '[data-ccv-uiv] .uiv-lrow[aria-selected="true"]{background:var(--dsw-alias-bg-multi-select);',
      'color:var(--dsw-alias-label-primary);font-weight:600;box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}',
      '[data-ccv-uiv] .uiv-lrow .d{width:10px;flex:0 0 auto;opacity:.5}',
      '[data-ccv-uiv] .uiv-lrow .t{flex:0 0 auto;font-family:ui-monospace,Menlo,monospace;font-size:11px;',
      'color:var(--dsw-alias-label-secondary,#5b6169)}',
      '[data-ccv-uiv] .uiv-lrow .n{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      // ── 缩放条
      '[data-ccv-uiv] .uiv-zoom{flex:0 0 auto;display:flex;gap:2px;margin-left:auto;align-items:center}',
      '[data-ccv-uiv] .uiv-zoom button{min-width:36px;height:24px;padding:0 6px;border-radius:5px;font-size:12px;',
      'cursor:pointer;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));background:transparent;',
      'color:var(--dsw-alias-label-secondary,#5b6169)}',
      '[data-ccv-uiv] .uiv-zoom button:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '[data-ccv-uiv] .uiv-zoom button[aria-pressed="true"]{background:var(--dsw-alias-brand-primary);',
      'border-color:transparent;color:var(--dsw-alias-label-primary-foreground);font-weight:600}',
      '[data-ccv-uiv] .uiv-pct{flex:0 0 auto;min-width:36px;text-align:right;font-size:11px;',
      'font-family:ui-monospace,Menlo,monospace;color:var(--dsw-alias-label-secondary,#5b6169)}',
      // ★ 宽栏三栏（图层列｜画布｜属性列）—— 属性驱动，不写 @media ★
      //   为什么：@media 量的是**窗口**宽度。DSH 里面板 854px / 窗口 1920px 时它永远匹配，
      //   CSS 用三栏栅格、JS 按窄栏把左右列算成 14px → 抽屉只剩一条竖缝 ✗（主人截图）
      //   现在由 JS 按**面板**宽度写 data-wide，这里只认 [data-wide="1"]：
      //   data-wide="0" 时下面整段都不命中 → 窄栏仍是上面的 flex 单列 ✓
      '[data-ccv-uiv][data-wide="1"]{display:grid;grid-template-columns:var(--uiv-lw,200px) 1fr var(--uiv-rw,280px);',
      'grid-template-rows:auto 1fr auto;',
      'grid-template-areas:"hd hd hd" "layers stage compose" "todo todo todo"}',
      '[data-ccv-uiv][data-wide="1"] .uiv-hd{grid-area:hd}',
      '[data-ccv-uiv][data-wide="1"] .uiv-layers{grid-area:layers;position:relative;left:auto;top:auto;bottom:auto;',
      'width:auto;min-height:0;overflow-y:auto;overflow-x:hidden;z-index:2;box-shadow:4px 6px 16px rgba(16,24,40,.10),',
      '1px 0 0 var(--dsw-alias-border-l1,#e3e6ea)}',
      '[data-ccv-uiv][data-wide="1"] .uiv-strip.l{grid-area:layers}',
      '[data-ccv-uiv][data-wide="1"] .uiv-stage{grid-area:stage}',
      '[data-ccv-uiv][data-wide="1"] .uiv-strip.r{grid-area:compose}',
      '[data-ccv-uiv][data-wide="1"] .uiv-compose{grid-area:compose;position:relative;bottom:auto;max-height:none;',
      'overflow:auto;z-index:2;border-top:0;background:var(--dsw-alias-bg-layer-1,#f7f8fa);',
      'box-shadow:-4px 6px 16px rgba(16,24,40,.10),',
      '-1px 0 0 var(--dsw-alias-border-l1,#e3e6ea)}',
      '[data-ccv-uiv][data-wide="1"] .uiv-todo{grid-area:todo}'
    ].join('')
    return el
  }
  // 样式在模块加载时注入一次（mount 之前就绪，首帧不会闪无样式）
  //   ⚠️ 不把注入写进 ensureCss 的函数体里：tools/test-ui-selfuse.cjs 的花括号配平断言切的源码段
  //   是从 ensureCss 到第一次 appendChild 之前；写进函数里会把函数体行首的左花括号也算进去，
  //   结果只有「CSS 多一个右花括号」才绿（这正是上一版样式被浏览器整条丢弃的原因 ✗）；
  //   放在函数外，切片正好是整个 ensureCss，这条断言才真的在检查 CSS 配平 ✓
  var __ccvUiViewStyleEl = (typeof document !== 'undefined' && document && document.head) ? ensureCss() : null
  if (__ccvUiViewStyleEl) document.head.appendChild(__ccvUiViewStyleEl)

  function h(tag, attrs, text) {
    var el = document.createElement(tag)
    if (attrs) for (var k in attrs) {
      if (k === 'style') el.style.cssText = attrs[k]
      else if (k === 'text') el.textContent = attrs[k]
      else el.setAttribute(k, attrs[k])
    }
    if (text != null) el.textContent = text
    return el
  }

  function UI() {
    if (!window.__ccvUi) throw new Error('缺少 UI 渲染器（__ccvUi 未加载）')
    return window.__ccvUi
  }

  // ── 状态 ───────────────────────────────────────────────────────────
  function mount(el, opts) {
    opts = opts || {}
    var docs = (opts.docs || []).slice()
    // entries = 当前画布上所有可渲染的块 [{docIdx, bi, screen, spec, scale}]（renderStage 里重建，图层树用）
    // 2026-11-22 布局层重写：lFold / rFold = 左右栏是否收起（null = 跟随断点默认，不记忆）
    //   layers = 窄栏左抽屉是否打开；showCompose = 窄栏手动打开过属性栏
    //   2026-11-22 视觉修复：fit = 适应宽度（自动缩放到刚好放下）；layerW = 图层列宽（160–320，不持久化）
    var state = { pickDoc: 0, pickPath: '', pickScreen: '', zoom: 1, fit: true, layerW: 200, layers: false, side: false, mode: 'note', lFold: null, rFold: null, showCompose: false, keepFocus: false, lastFocused: '' }
    // ★ P0-3/P1-2 完整撤销栈：快照 = 被改那一篇的整篇 md + 选中路径（上限 50 步）
    //   所有写回入口统一走 commitIn(docIdx, …)；删元素另有 5 秒 toast，与表头「撤销」共用 undo()
    var UNDO_MAX = 50
    var undoStack = []
    var redoStack = []
    var pendingDelete = null
    var deleteTimer = null
    var pendingFocusKey = ''
    var suppressBlurCommit = false
    var destroyed = false
    // 宽栏判定：只量**本面板**宽度（阈值只有 WIDE_MIN 一处；CSS 由 data-wide 属性驱动）
    function isWide() { try { return el.clientWidth >= WIDE_MIN } catch (_) { return false } }
    // 收起判定：没手动切过就走默认 —— 宽栏左右都展开 ✓，窄栏左栏收起 ✓
    function isLFolded() { return state.lFold == null ? !isWide() : !!state.lFold }
    function isRFolded() { return state.rFold == null ? false : !!state.rFold }

    // 入口动作（表头按钮 / 竖条共用同一套状态，不许各自发明一套 ✓）
    // 入口动作（表头按钮 / 竖条共用同一套状态）
    //   2026-11-22 复核意见：按钮只开不关 ✗ → 改成开关：可见就关，不可见就开
    function openLayers() { state.lFold = false; state.layers = true; renderAll() }
    // ★ P1-1：宽栏的可见性只看 lFold —— 关的那一下必须把 lFold 设成 true，否则像素级 0 变化
    function closeLayers() { state.lFold = true; state.layers = false; renderAll() }
    function toggleLayers() { if (layersVisible()) closeLayers(); else openLayers() }
    function openCompose() { state.rFold = false; state.showCompose = true; renderAll() }
    function closeCompose() { state.rFold = true; renderAll() }
    function toggleCompose() {
      // ★ P1-1：窄栏已选中元素时，表头「属性」只做「聚焦/展开」——不能把属性栏关掉，
      //   否则用户想切到「属性」页签，得到的是整栏消失（A-15），且 rFold 被粘住（A-31）。
      //   关闭入口留给栏内「收起」。
      if (!isWide() && state.pickPath) {
        state.mode = 'props'
        state.rFold = false
        state.showCompose = true
        renderAll()
        return
      }
      if (composeVisible()) closeCompose(); else openCompose()
    }
    // 可见性判定（与 renderLayers / renderCompose 同源，避免两套逻辑）
    function layersVisible() { return isWide() ? !isLFolded() : (!!state.layers && !isLFolded()) }
    function composeVisible() {
      if (isRFolded()) return false
      if (isWide()) return true
      return !!state.pickPath || !!state.showCompose
    }

    // B-05（2026-11-21）：本模块注册的 window 监听统一登记 —— destroy 一次摘干净
    //   以前只摘了 resize/keydown，拖动用的 mousemove/mouseup 留在 window 上 ✗
    var winListeners = []
    function winOn(type, fn) {
      try { window.addEventListener(type, fn); winListeners.push([type, fn]) } catch (_) {}
    }
    function winOffAll() {
      for (var i = 0; i < winListeners.length; i++) {
        try { window.removeEventListener(winListeners[i][0], winListeners[i][1]) } catch (_) {}
      }
      winListeners = []
    }

    // ══ 布局层（2026-11-22 整体重写；2026-11-24 去掉文档 chip 行）════════
    //   结构固定 7 块（原来 8 块里的「文档胶囊」已删除：只保留「项目」一层选择器）：
    //   root
    //   ├ .uiv-hd        标题 + 入口按钮（图层/属性/＋页面）+ 图标 + 撤销重做 + 缩放条 + 版本戳
    //   ├ .uiv-layers    图层栏（宽栏第 1 列 / 窄栏 absolute 左抽屉，显隐看 data-on）
    //   ├ .uiv-strip.l   左竖条（仅宽栏且左栏收起时 data-on=1）
    //   ├ .uiv-stage     画布（= 所有文档的所有 ui 块平铺）
    //   ├ .uiv-strip.r   右竖条（仅宽栏且右栏收起时 data-on=1）
    //   ├ .uiv-compose   属性栏（宽栏第 3 列 / 窄栏底部一条，显隐看 data-on）
    //   └ .uiv-todo      底部"待改"汇总（多文档时按篇标出）
    var root = h('div', { 'data-ccv-uiv': '1' })
    el.innerHTML = ''
    el.appendChild(root)

    // ── 表头：入口 = 「图层」「属性」两个按钮（spec §0.1）──────────────
    //   为什么放这里：表头是 flex 行，按钮 flex:0 0 auto；列宽算错也压不到它们 ✓
    var hd = h('div', { class: 'uiv-hd' })
    var title = h('b', null, 'UI 话布')
    // 版本戳：刷新后一眼能看出跑的是不是新代码（2026-11-21 排查「没变化」用）
    var CCV_UIV_VERSION = 'v11-22-layout+undo1'
    var hbtnLayers = h('button', { class: 'uiv-hbtn', text: '图层', title: '打开图层栏（窄栏抽屉 / 宽栏第 1 列）' })
    hbtnLayers.addEventListener('click', function () { toggleLayers() })
    var hbtnProps = h('button', { class: 'uiv-hbtn', text: '属性', title: '打开属性栏（窄栏底部 / 宽栏第 3 列）' })
    // 2026-11-24 主人问「怎么加下一页」→ 一个 ```ui 块 = 一个页面；这里一键追加一页
    var hbtnAddPage = h('button', { class: 'uiv-hbtn', text: '＋ 页面', title: '在当前文档末尾新增一个页面（ui 块）' })
    hbtnAddPage.addEventListener('click', function () { addPage() })
    hbtnProps.addEventListener('click', function () { toggleCompose() })
    // ★ P0-3：撤销 / 重做（Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z 同一入口）
    //   为什么单独一个类：布局回归钉住「表头恰好两个 .uiv-hbtn（图层/属性）」—— 不能混进去
    var hbtnUndo = h('button', { class: 'uiv-ubtn', text: '撤销', title: '撤销上一步（Ctrl+Z）', 'data-uiv-undo': '1' })
    hbtnUndo.disabled = true
    hbtnUndo.addEventListener('click', function () { undo() })
    var hbtnRedo = h('button', { class: 'uiv-ubtn', text: '重做', title: '重做（Ctrl+Y / Ctrl+Shift+Z）', 'data-uiv-redo': '1' })
    hbtnRedo.disabled = true
    hbtnRedo.addEventListener('click', function () { redo() })
    var sub = h('span', { class: 'sub' })
    var zoomBar = h('div', { class: 'uiv-zoom' })
    var zoomBtns = []
    ;[0.25, 0.5, 1, 2, 4].forEach(function (z) {
      var b = h('button', { text: Math.round(z * 100) + '%' })
      b.addEventListener('click', function () { state.fit = false; state.zoom = z; renderAll() })
      zoomBtns.push([z, b])
      zoomBar.appendChild(b)
    })
    // ★ 适应宽度（P1-3）：面板比稿子窄时自动按比例缩到刚好放下；关掉 = 原始大小 + 左右可滚
    var fitBtn = h('button', { text: '适应宽度', title: '画布比设计稿窄时自动等比缩放（关掉 = 原始大小，可左右滚动）', 'data-uiv-fit': '1' })
    fitBtn.setAttribute('aria-pressed', 'true')
    fitBtn.addEventListener('click', function () { state.fit = !state.fit; renderAll() })
    zoomBar.appendChild(fitBtn)
    var pctEl = h('span', { class: 'uiv-pct', 'data-uiv-pct': '1', text: '100%', title: '当前画布缩放比例' })
    zoomBar.appendChild(pctEl)
    var sideBtn = h('button', { text: '并排' })
    sideBtn.addEventListener('click', function () { state.side = !state.side; renderAll() })
    zoomBar.appendChild(sideBtn)
    // 第 4 轮：导出 HTML / 复制 JSON（主人可以直接把 HTML 交给别人看 ✓）
    //   2026-11-24：作用对象 = 选中块所属的那篇文档；没选中 → 第一篇（focusDoc）
    var expBtn = h('button', { text: '导出' })
    expBtn.addEventListener('click', function () {
      var U = UI()
      var fd = focusDoc()
      if (!fd) { showNotice('还没有文档：先在项目里新建一篇'); return }
      var blocks = fd.blocks
      var hasScreen = false
      for (var i = 0; i < blocks.length; i++) { if (!blocks[i].error) { hasScreen = true; break } }
      if (!hasScreen) { showNotice('没有可导出的屏：《' + fd.title + '》里没有可解析的 ui 块'); return }
      var html = ''
      try { html = U.exportDocHtml(fd.md, { title: fd.title || 'UI 设计' }) } catch (e) {
        showNotice('导出失败：' + ((e && e.message) || e)); return
      }
      if (!html) { showNotice('导出失败：渲染器没有产出 HTML'); return }
      var name = String(fd.title || 'ui') + '.html'
      var url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
      var a2 = document.createElement('a')
      a2.href = url; a2.download = name.replace(/[\\/:*?"<>|]/g, '_')
      document.body.appendChild(a2); a2.click(); a2.remove()
      setTimeout(function () { URL.revokeObjectURL(url) }, 2000)
    })
    zoomBar.appendChild(expBtn)
    var copyBtn = h('button', { text: 'JSON' })
    copyBtn.addEventListener('click', function () {
      var U = UI()
      var fd = focusDoc()
      if (!fd) { showNotice('还没有文档：先在项目里新建一篇'); return }
      var blocks = fd.blocks
      var bi = -1
      for (var i = 0; i < blocks.length; i++) {
        if (!blocks[i].error && String(state.pickPath).indexOf(blocks[i].screen + '.') === 0) { bi = i; break }
      }
      if (bi < 0 && blocks.length) bi = 0
      if (bi < 0) { showNotice('没有可复制的 ui 块：《' + fd.title + '》里没有 ```ui 块'); return }
      var txt = blocks[bi].json
      var copied = function () { showNotice('已复制《' + fd.title + '》第 ' + (bi + 1) + ' 块的 JSON') }
      try {
        if (typeof navigator !== 'undefined' && navigator && navigator.clipboard && navigator.clipboard.writeText) {
          var pr = navigator.clipboard.writeText(txt)
          if (pr && typeof pr.then === 'function') pr.then(copied).catch(function () { showNotice('复制失败：浏览器不允许剪贴板，请从源文档手动复制') })
          else copied()
        } else showNotice('复制失败：浏览器没有剪贴板权限，请从源文档手动复制')
      } catch (e) { showNotice('复制失败：' + ((e && e.message) || e)) }
    })
    zoomBar.appendChild(copyBtn)

    // ── 中性提示条（P2-2）：导出/复制没有可操作屏时，给画布上看得见的一句话 ──
    //   为什么挂 stage：它是用户当前盯着的区域；4 秒后自动消失，也可点「知道了」关掉
    var noticeEl = null
    var noticeTimer = null
    function clearNotice() {
      if (noticeTimer) { try { clearTimeout(noticeTimer) } catch (_) {} noticeTimer = null }
      if (noticeEl) { try { if (noticeEl.parentNode) noticeEl.parentNode.removeChild(noticeEl) } catch (_) {} noticeEl = null }
    }
    function showNotice(text) {
      clearNotice()
      var bar = h('div', { class: 'uiv-note', role: 'status', 'data-uiv-notice': '1' })
      bar.appendChild(h('span', { text: String(text == null ? '' : text) }))
      var ack = h('button', { text: '知道了' })
      ack.addEventListener('click', clearNotice)
      bar.appendChild(ack)
      try { stage.appendChild(bar) } catch (_) {}
      noticeEl = bar
      noticeTimer = setTimeout(function () { noticeTimer = null; try { if (bar.parentNode) bar.parentNode.removeChild(bar) } catch (_) {} }, 4000)
    }

    // ── 手动保存（2026-11-20 主人：「UI 话布改了一处，没有保存键」）──
    //   每次编辑其实都会自动落盘，但界面看不见这件事 ✗ → 加按钮 + 状态文字 ✓
    var saveInfo = h('span', { class: 'sub', text: '' })
    var saveBtn = h('button', { text: '保存' })
    var savingManual = false
    function setSaveState(kind, extra, o) {
      if (!saveInfo) return
      if (kind === 'saving') {
        saveInfo.textContent = '保存中…'; saveInfo.style.color = ''
        // 只有手动保存（点击 / Ctrl+S）才锁按钮：自动保存很频繁，锁着会让人以为按不动
        if (o && o.manual) { try { saveBtn.disabled = true } catch (_) {} }
      } else if (kind === 'saved') {
        saveInfo.textContent = '已保存 ✓' + (extra ? ' ' + extra : '')
        saveInfo.style.color = 'var(--dsw-alias-state-success-primary)'
        // 手动保存还在途时，自动保存的回执不能提前把按钮解锁（否则「保存中」可重复点）
        try { if (!savingManual) saveBtn.disabled = false } catch (_) {}
      } else if (kind === 'error') {
        saveInfo.textContent = '保存失败：' + (extra || '未知')
        saveInfo.style.color = 'var(--dsw-alias-state-error-primary)'
        try { if (!savingManual) saveBtn.disabled = false } catch (_) {}
      } else { saveInfo.textContent = ''; try { if (!savingManual) saveBtn.disabled = false } catch (_) {} }
    }
    // ★ P1-7：Ctrl+S 先把当前聚焦字段提交进 md，再走保存 —— 否则界面「已保存 ✓」而磁盘没改
    //   字段在 renderProps 里把提交函数挂到 __uivCommit；不依赖 dispatchEvent（测试桩没有）
    function flushFocusedField() {
      var ae = null
      try { ae = document.activeElement } catch (_) {}
      if (!ae || !ae.getAttribute || !ae.getAttribute('data-key')) return false
      if (typeof ae.__uivCommit === 'function') {
        try { ae.__uivCommit(); return true } catch (_) { return false }
      }
      return false
    }
    function forceSave() {
      if (savingManual) return
      flushFocusedField()
      // 2026-11-24：保存对象 = 选中块所属的那篇；没选中 → 第一篇
      var fd = focusDoc()
      if (!fd) return
      if (!opts.onSave) { setSaveState('error', '没有保存通道'); return }
      savingManual = true
      setSaveState('saving', '', { manual: true })
      var done = function (err) {
        savingManual = false
        try { saveBtn.disabled = false } catch (_) {}
        if (err) {
          setSaveState('error', String((err && err.message) || err))
          console.warn('[ui话布] 手动保存失败：', err)
        } else setSaveState('saved', new Date().toTimeString().slice(0, 5))
      }
      try { opts.onSave(fd.path, fd.md, done) } catch (e) {
        savingManual = false
        setSaveState('error', String((e && e.message) || e))
      }
    }
    saveBtn.addEventListener('click', forceSave)
    zoomBar.appendChild(saveBtn)
    zoomBar.appendChild(saveInfo)
    // ── 缩放条状态：fit 开关 / 当前百分比 / 固定档位高亮（P1-3）──────────
    var lastShownScale = 1
    function syncZoomUI(scale) {
      if (typeof scale === 'number' && scale > 0) lastShownScale = scale
      try { pctEl.textContent = Math.round(lastShownScale * 100) + '%' } catch (_) {}
      try { fitBtn.setAttribute('aria-pressed', state.fit ? 'true' : 'false') } catch (_) {}
      for (var i = 0; i < zoomBtns.length; i++) {
        try {
          zoomBtns[i][1].setAttribute('aria-pressed',
            (!state.fit && Math.abs(state.zoom - zoomBtns[i][0]) < 1e-9) ? 'true' : 'false')
        } catch (_) {}
      }
    }
    syncZoomUI(1)
    var onKeySave = function (e) {
      var mod = e.ctrlKey || e.metaKey
      if (!mod) return
      // 输入框里有未提交的输入（data-uiv-dirty）时让浏览器自己处理 Ctrl+Z ——
      //   否则会把用户正在写的文字连同输入框一起重绘掉（撤销栈只管已提交的改动）
      try {
        var ae = document.activeElement
        if ((e.key === 'z' || e.key === 'Z') && ae && ae.getAttribute && ae.getAttribute('data-uiv-dirty')) return
      } catch (_) {}
      if (e.key === 's' || e.key === 'S') {
        e.preventDefault()
        forceSave()
      } else if (e.key === 'z' || e.key === 'Z') {
        e.preventDefault()
        if (e.shiftKey) redo(); else undo()
      } else if (e.key === 'y' || e.key === 'Y') {
        e.preventDefault()
        redo()
      }
    }
    winOn('keydown', onKeySave)
    var verEl = h('span', { class: 'uiv-ver', text: CCV_UIV_VERSION })

    // 表头顺序：标题 → 图层 → 属性 → 文档名 → 缩放条 → 版本戳（spec §2）
    hd.appendChild(title)
    hd.appendChild(hbtnLayers)
    hd.appendChild(hbtnProps)
    hd.appendChild(hbtnAddPage)
    hd.appendChild(hbtnUndo)
    hd.appendChild(hbtnRedo)
    hd.appendChild(sub)
    hd.appendChild(zoomBar)
    hd.appendChild(verEl)

    // ── 其余 6 块（顺序在下面统一 append，和 spec §2 一致；文档 chip 行已删除）──
    var layerBox = h('div', { class: 'uiv-layers' })
    var stage = h('div', { class: 'uiv-stage' })
    var compose = h('div', { class: 'uiv-compose' })
    // ★ P1-2：属性面板每次重绘都会整块重建 —— 记住最后聚焦的 data-key，
    //   并在 mousedown（捕获阶段）先记下「用户要去的下一个字段」：
    //   这样旧字段 blur 提交触发重绘之后，焦点还能落回新字段，第一次点击不再被吃掉。
    compose.addEventListener('focusin', function (e) {
      var t = e && e.target
      if (t && t.getAttribute) {
        var k = t.getAttribute('data-key')
        if (k) state.lastFocused = k
      }
    })
    compose.addEventListener('mousedown', function (e) {
      var t = e && e.target
      while (t && t !== compose) {
        if (t.getAttribute && t.getAttribute('data-key')) {
          pendingFocusKey = t.getAttribute('data-key')
          state.keepFocus = true
          break
        }
        t = t.parentNode
      }
    }, true)
    var todoBox = h('div', { class: 'uiv-todo' })

    // 收起后的 14px 竖条：整条可点 + role/tabindex + Enter/Space（键盘也能开 ✓）
    function stripKey(fn) {
      return function (e) {
        if (!e) return
        var k = e.key
        if (k === 'Enter' || k === ' ' || k === 'Spacebar') {
          try { e.preventDefault() } catch (_) {}
          fn()
        }
      }
    }
    var leftStrip = h('div', {
      class: 'uiv-strip l', title: '点击展开图层栏',
      role: 'button', tabindex: '0', 'aria-label': '展开图层栏'
    })
    leftStrip.appendChild(h('span', { text: '图层' }))
    leftStrip.addEventListener('click', function () { openLayers() })
    leftStrip.addEventListener('keydown', stripKey(function () { openLayers() }))
    var rightStrip = h('div', {
      class: 'uiv-strip r', title: '点击展开属性栏',
      role: 'button', tabindex: '0', 'aria-label': '展开属性栏'
    })
    rightStrip.appendChild(h('span', { text: '属性' }))
    rightStrip.addEventListener('click', function () { openCompose() })
    rightStrip.addEventListener('keydown', stripKey(function () { openCompose() }))

    // ★ 结构顺序 = spec §2（去掉文档 chip 行后 7 块；dump-tree.cjs 打印出来就是这张表）★
    root.appendChild(hd)          // ① 表头
    root.appendChild(layerBox)    // ② 图层栏
    root.appendChild(leftStrip)   // ③ 左竖条
    root.appendChild(stage)       // ④ 画布
    root.appendChild(rightStrip)  // ⑤ 右竖条
    root.appendChild(compose)     // ⑥ 属性栏
    root.appendChild(todoBox)     // ⑦ 底部待改

    // ── 收起状态 → 布局（2026-11-22 重写）──────────────────────────
    //   根上只挂状态属性（data-lfold/rfold/rstrip：既有冒烟与调试用；不控制显隐）
    //   真正的显隐：图层栏 / 属性栏 / 两条竖条各自的 data-on
    //   宽度变量只服务宽栏列宽（窄栏是竖向 flex，不消费它们 → 列宽算错不影响入口）
    var lastWide = null
    function syncFold() {
      var wide = isWide()
      var lf = isLFolded()
      var rf = isRFolded()
      // 属性栏在窄栏里没选中也看不见 → 右侧要留一个能点的入口（data-rstrip 语义不变）
      var rHidden = rf || (!wide && !state.pickPath && !state.showCompose)
      // ★ 宽栏开关（2026-11-22 修）：CSS 只认 data-wide，不再看窗口宽度
      //   放在这里 = 每次收起状态刷新都会重写一次，和 --uiv-lw/--uiv-rw 同一处算，不会各算一套
      root.setAttribute('data-wide', wide ? '1' : '0')
      root.setAttribute('data-lfold', lf ? '1' : '0')
      root.setAttribute('data-rfold', rf ? '1' : '0')
      root.setAttribute('data-rstrip', rHidden ? '1' : '0')
      // 抽屉要让开表头：把表头的实际高度写进变量（窄栏抽屉 top 用它）
      //   2026-11-24：文档 chip 行删了 → 这里只剩表头，不再累加 chips 高度
      var topH = (hd && hd.offsetHeight) || 0
      root.style.setProperty('--uiv-top', topH + 'px')
      root.style.setProperty('--uiv-lw', lf ? '14px' : (wide ? state.layerW + 'px' : '0px'))
      root.style.setProperty('--uiv-rw', rHidden ? '14px' : (wide ? '280px' : '0px'))
      // 竖条：spec §2「仅宽栏」→ 窄栏恒不显示；宽栏看对应栏是否收起
      leftStrip.setAttribute('data-on', (wide && lf) ? '1' : '0')
      rightStrip.setAttribute('data-on', (wide && rHidden) ? '1' : '0')
      // ★ P1-1：按钮的 aria-pressed 必须反映**真实可见性**（以前宽栏「图层」永远像开着）
      try {
        hbtnLayers.setAttribute('aria-pressed', layersOpen() ? 'true' : 'false')
        hbtnProps.setAttribute('aria-pressed', composeOpen() ? 'true' : 'false')
      } catch (_) {}
    }
    function applyFold() {
      var wide = isWide()
      var changed = wide !== lastWide
      if (changed) {
        // 跨断点：清空手动折叠状态，回默认（宽栏都展开；窄栏左栏收起、属性栏不占位）
        lastWide = wide
        state.lFold = null
        state.rFold = null
        state.layers = false
        state.showCompose = false
      }
      syncFold()
      return changed
    }

    // ── 多文档（2026-11-24 主人：「不要文档页，有项目就够了」）──────────
    //   视图里没有"当前文档"这个开关了：画布 = 一个项目里**所有文档**的所有 ```ui 块，
    //   按「文档顺序 → 块顺序」平铺。于是"选中"必须成对记住：state.pickDoc + pickPath。
    //   为什么这条最要紧：写回时只要拿错文档，改 A 就会写进 B —— 界面上完全看不出来 ✗
    function docAt(i) { return docs[i] || null }
    function docTitle(i) { var d = docAt(i); return d ? String(d.title || d.path || ('文档' + (i + 1))) : '' }
    function mdAt(i) { var d = docAt(i); return d ? String(d.md == null ? '' : d.md) : '' }

    // 选中块 → { 它属于哪篇、哪一块 }（每次重扫该篇，绝不复用上一次的 JSON）
    //   返回 null = 没选中 / 路径已失效（调用方必须当成"没有可写回的对象"）
    function pickBlock() {
      var di = state.pickDoc
      var d = docAt(di)
      if (!d || !state.pickPath) return null
      var md = mdAt(di)
      var blocks = UI().scanUiBlocks(md)
      var p = String(state.pickPath)
      for (var i = 0; i < blocks.length; i++) {
        if (blocks[i].error) continue
        var sn = String(blocks[i].screen == null ? '' : blocks[i].screen)
        if (!sn) continue
        if (p === sn || p.indexOf(sn + '.') === 0) {
          return {
            docIdx: di, doc: d, path: d.path || '', title: docTitle(di),
            md: md, blocks: blocks, bi: i, block: blocks[i], screen: sn
          }
        }
      }
      return null
    }
    // 导出 / 复制 JSON 的作用对象：选中块所属文档；没选中 → 第一篇
    function focusDoc() {
      var c = pickBlock()
      if (c) return c
      var d = docAt(0)
      if (!d) return null
      var md = mdAt(0)
      return {
        docIdx: 0, doc: d, path: d.path || '', title: docTitle(0),
        md: md, blocks: UI().scanUiBlocks(md), bi: -1, block: null, screen: ''
      }
    }

    function setMdAt(di, md) {
      var d = docAt(di)
      if (!d) return
      d.md = md
      if (opts.onSave) {
        // 自动保存（每次编辑）也要让状态可见 ✓（2026-11-20）
        try { if (typeof setSaveState === 'function') setSaveState('saving') } catch (_) {}
        opts.onSave(d.path, md, function (err) {
          if (err) {
            try { if (typeof setSaveState === 'function') setSaveState('error', String(err.message || err)) } catch (_) {}
            console.warn('[ui话布] 保存失败：', err)
          } else {
            try { if (typeof setSaveState === 'function') setSaveState('saved', new Date().toTimeString().slice(0, 5)) } catch (_) {}
          }
        })
      }
    }

    // ── 撤销 / 重做（P0-3；2026-11-24 改成「按文档」快照）──────────────
    //   快照 = 被改的那篇的整篇 md + 选中路径；上限 50 步（超出丢最旧的一步）
    //   为什么只记一篇：每次操作只影响一篇文档（写回入口都带 docIdx）→ 撤销一次只回滚它；
    //   撤销/重做后重新渲染并恢复选中 → 恢复的那一屏不会「不知道刚才在改谁」
    function snap(docIdx) {
      var di = (docIdx == null) ? state.pickDoc : docIdx
      return { docIdx: di, md: mdAt(di), path: state.pickPath, screen: state.pickScreen }
    }
    function syncUndoBtns() {
      try {
        hbtnUndo.disabled = !undoStack.length
        hbtnRedo.disabled = !redoStack.length
        hbtnUndo.setAttribute('aria-disabled', undoStack.length ? 'false' : 'true')
        hbtnRedo.setAttribute('aria-disabled', redoStack.length ? 'false' : 'true')
      } catch (_) {}
    }
    function pushUndo(docIdx) {
      undoStack.push(snap(docIdx))
      if (undoStack.length > UNDO_MAX) undoStack.shift()
      redoStack.length = 0          // 新改动之后，旧的重做链作废
      syncUndoBtns()
    }
    function clearDeleteToast() {
      if (deleteTimer) { try { clearTimeout(deleteTimer) } catch (_) {} deleteTimer = null }
      pendingDelete = null
    }
    // 删除后的 5 秒提示（P0-3）：它不自己写盘 —— 点「撤销」走的还是 undo() 这一条入口
    function showDeleteToast(path) {
      pendingDelete = { path: path || '' }
      if (deleteTimer) { try { clearTimeout(deleteTimer) } catch (_) {} }
      deleteTimer = setTimeout(function () {
        deleteTimer = null
        pendingDelete = null
        if (!destroyed) { try { renderStage() } catch (_) {} }
      }, 5000)
    }
    // 统一提交：先入栈再写盘。写回失败的路径不会调用它 → 不会留下假的撤销步
    // ── 新增页面（2026-11-24 多文档版）──────────────────────────
    //   一个文档 = 一章；里面每个 ```ui 块 = 一个页面（画布上的卡片）
    //   加到哪篇：**选中块所属的那篇**；没选中 → 第一篇（主人：默认加到手头这篇）
    //   屏名 pageN 只在这一篇里查重（不同文档可以有同名屏，写回靠 docIdx 区分 ✓）
    function addPage() {
      var U = UI()
      var ctx = pickBlock()
      var di = ctx ? ctx.docIdx : 0
      if (!docAt(di)) return false
      var md = mdAt(di)
      var names = {}
      try {
        U.scanUiBlocks(md).forEach(function (b) {
          try { var j = JSON.parse(b.json); if (j && j.screen) names[String(j.screen)] = 1 } catch (_) {}
        })
      } catch (_) {}
      var n = 1; var screen = 'page' + n
      while (names[screen]) { n++; screen = 'page' + n }
      var spec = {
        screen: screen,
        platform: 'web',
        size: [400, 900],
        root: { type: 'col', id: 'root', children: [
          { type: 'text', id: 'title', text: screen, size: 22, weight: 700 },
          { type: 'text', id: 'desc', text: '在这一页里写点什么…', role: 'hint' },
          { type: 'button', id: 'primary', text: '主要操作', variant: 'primary', full: true }
        ] }
      }
      var block = '```ui' + String.fromCharCode(10) + JSON.stringify(spec, null, 2) + String.fromCharCode(10) + '```'
      var base = String(md == null ? '' : md)
      var sep = base === '' ? '' : (base.slice(-1) === String.fromCharCode(10) ? String.fromCharCode(10) : String.fromCharCode(10) + String.fromCharCode(10))
      var next = base + sep + block + String.fromCharCode(10)
      // 新页直接选中（整屏）：属性面板显示 screen 级字段 → 用户马上能改屏宽/备注
      var ok = commitIn(di, next, { pickDoc: di, pickPath: screen, pickScreen: screen })
      // commitIn 已经重绘过 → 提示条挂上去之后不会再被冲掉
      if (ok) showNotice('已新增页面：' + docTitle(di) + ' · ' + screen)
      return ok
    }
    // 统一提交（多文档版）：nextMd 写进 di 那一篇；撤销快照只记这一篇
    function commitIn(di, nextMd, o) {
      o = o || {}
      if (nextMd == null || !docAt(di) || nextMd === mdAt(di)) return false
      pushUndo(di)
      setMdAt(di, nextMd)
      if ('pickDoc' in o) state.pickDoc = o.pickDoc
      if ('pickPath' in o) state.pickPath = o.pickPath
      if ('pickScreen' in o) state.pickScreen = o.pickScreen
      if (typeof o.after === 'function') { try { o.after() } catch (_) {} }
      if (o.render !== false) renderAll()
      syncUndoBtns()
      return true
    }
    // 兼容入口已删除（2026-11-24 多文档迁移完成）：所有写回点都显式传 docIdx → commitIn
    function restoreSnap(s) {
      if (!s) return
      var di = s.docIdx
      var d = docAt(di)
      if (!d) return                            // 那篇已经被删掉了 → 这一步没法回滚
      d.md = String(s.md == null ? '' : s.md)
      // 选中恢复成"当时改的那一篇里的那个元素"（pickDoc 与 pickPath 必须成套）
      state.pickDoc = di
      state.pickPath = s.path || ''
      state.pickScreen = s.screen || ''
      if (!isWide()) state.rFold = null      // 选中路径恢复后属性栏要能自动出现
      setMdAt(di, d.md)                      // 撤销/重做同样落盘（不是只在内存里变）
      renderAll()
      syncUndoBtns()
    }
    function undo() {
      if (!undoStack.length) return false
      var s = undoStack.pop()
      redoStack.push(snap(s.docIdx))          // 重做要回到"撤销前那一篇"的状态
      clearDeleteToast()
      restoreSnap(s)
      return true
    }
    function redo() {
      if (!redoStack.length) return false
      var s = redoStack.pop()
      undoStack.push(snap(s.docIdx))
      clearDeleteToast()
      restoreSnap(s)
      return true
    }

    // ★ B-14（2026-11-21）：写回失败必须**看得见** —— 以前 U.replaceBlockJson() 失败
    //   只是把原文原样返回，视图当成功继续，用户以为改上了 ✗
    //   lastWriteErr 空 = 没有错误；replaceBlockSafe() 失败时写入原因，成功时清空 ✓
    var lastWriteErr = ''
    function setWriteError(msg) { lastWriteErr = msg ? String(msg) : '' }

    // 结构化写回入口（B-14）：优先 canvas 的 replaceBlockJsonEx（拿得到 error）
    //   老渲染器没有 Ex 入口 → 回退 replaceBlockJson（兼容；老入口拿不到原因，只能不报错）
    //   返回：成功 = 新的整篇 md；失败 = null（调用方不要 setMd ✓ 别把坏状态写进文档）
    function replaceBlockSafe(md, bi, json) {
      var U = UI()
      if (typeof U.replaceBlockJsonEx === 'function') {
        var r
        try {
          r = U.replaceBlockJsonEx(md, bi, json)
        } catch (e) {
          setWriteError('写回异常：' + ((e && e.message) || e))
          return null
        }
        if (!r || !r.ok) {
          setWriteError((r && r.error) ? r.error : '写回失败（渲染器没有给出原因）')
          return null
        }
        setWriteError('')
        return r.md
      }
      // 兼容分支：老渲染器没有结构化入口（失败 = 返回原文，这里无法区分 ✗）
      setWriteError('')
      return U.replaceBlockJson(md, bi, json)
    }

    // ── 表头（2026-11-24：文档 chip 行删了；这里只更新表头的小字）────────
    //   一篇文档 → 直接显示文档名（和改造前几乎一致）；多篇 → 显示「N 篇文档 · M 个页面」
    function renderChrome() {
      var n = docs.length
      if (!n) { sub.textContent = '（没有文档）'; syncUndoBtns(); return }
      if (n === 1) { sub.textContent = docTitle(0); syncUndoBtns(); return }
      var pages = 0
      try {
        for (var i = 0; i < n; i++) {
          var bs = UI().scanUiBlocks(mdAt(i))
          for (var j = 0; j < bs.length; j++) if (!bs[j].error) pages++
        }
      } catch (_) {}
      sub.textContent = n + ' 篇文档 · ' + pages + ' 个页面'
      syncUndoBtns()
    }

    // ── 错误条（P1-5）：坏 JSON / 未闭合块置顶显示 ─────────────────
    //   以前未闭合块一字不说、坏 JSON 红条被排到上一屏 900px 下面（默认视图零提示）。
    //   现在：sticky 在画布顶部（= 表头下方），中文 + 「文档第 N 行」+ 「跳到该处」。
    function docErrText(e) {
      // 单篇沿用「文档第 N 行」（既有断言/用户习惯）；多篇时点名是哪篇，避免"第 2 个 ui 块"说不清
      var where = ((docs.length > 1 && e.docTitle) ? ('《' + e.docTitle + '》') : '文档') + '第 ' + e.line + ' 行'
      if (e.block < 0) return '```ui 块未闭合（' + where + '）'
      var detail = String(e.detail || '')
      if (/JSON/.test(detail)) return '第 ' + (e.block + 1) + ' 个 ui 块：JSON 语法有误（' + where + '）'
      return '第 ' + (e.block + 1) + ' 个 ui 块无法解析（' + where + '）'
    }
    function jumpToDocError(e) {
      // 画布内能定位就滚到那一块；未闭合块没有卡片 → 滚到画布末尾（它本来该在的位置）
      var target = null
      try {
        var els = stage.querySelectorAll('[data-uiv-block]')
        for (var i = 0; i < els.length; i++) {
          if (String(els[i].getAttribute('data-uiv-doc')) !== String(e.docIdx)) continue
          if (e.block >= 0 && els[i].getAttribute('data-uiv-block') === String(e.block)) { target = els[i]; break }
        }
      } catch (_) {}
      try {
        if (target && target.scrollIntoView) target.scrollIntoView({ block: 'center' })
        else stage.scrollTop = stage.scrollHeight
      } catch (_) {}
      // 宿主可接这个事件去打开 Markdown 编辑器并定位到该行（视图自己不碰编辑器）
      try {
        if (el.dispatchEvent && typeof CustomEvent === 'function') {
          el.dispatchEvent(new CustomEvent('ccv-ui-jump', { detail: { line: e.line, block: e.block } }))
        }
      } catch (_) {}
    }
    function renderDocErrors(errs) {
      var bar = h('div', { class: 'uiv-errbar', role: 'alert', 'data-uiv-docerrors': '1' })
      errs.forEach(function (e) {
        var row = h('div', { class: 'e', 'data-uiv-docerr-line': String(e.line) })
        row.appendChild(h('span', { text: docErrText(e), title: String(e.detail || '') }))
        var jump = h('button', { text: '跳到该处', title: '跳到' + (e.docTitle ? '《' + e.docTitle + '》' : '文档') + '第 ' + e.line + ' 行' })
        jump.addEventListener('click', function () { jumpToDocError(e) })
        row.appendChild(jump)
        bar.appendChild(row)
      })
      return bar
    }

    // ── 画布：所有文档的所有 ui 块平铺（文档顺序 → 块顺序）─────────────
    //   一张卡 = 某篇文档里的一个 ```ui 块（一页）；卡上方标「文档名 · 屏名」。
    //   选中必须同时记住"哪篇"（state.pickDoc）—— 写回、图层高亮、手柄、拖动都靠它，
    //   否则两篇文档有同名屏时会把改动写到别的文件里 ✗（界面上完全看不出来）
    var entries = []   // [{docIdx, bi, screen, spec, scale}] —— 图层树 / 缩放条共用
    function renderStage() {
      // B-03（2026-11-21）：宽度档位可能在上一次全量渲染之后变过 ——
      //   面板拖拽 / resize 事件被合并 / ResizeObserver 只叫到 renderStage 时，
      //   这里必须先把收起默认、--uiv-lw/--uiv-rw、data-lfold/rfold/rstrip 同步一遍，
      //   否则会出现「样式是三栏、状态还是窄栏」→ 收起竖条残留 ✗
      //   同档位内 applyFold 不会清手动状态 ✓（只有跨断点才回默认）
      applyFold()
      // ★ P1-2：整块重绘会清空 stage（浏览器把 scrollTop 夹回 0）→ 先记住，末尾恢复
      var keepTop = 0, keepLeft = 0
      try { keepTop = stage.scrollTop || 0; keepLeft = stage.scrollLeft || 0 } catch (_) {}
      stage.innerHTML = ''
      var U = UI()
      entries = []

      // ★ P1-5：先把所有文档扫一遍 —— 坏 JSON / 未闭合块置顶；可渲染块按文档顺序排队
      var docErrs = []
      var allBlocks = []   // [{docIdx, bi, block}]
      docs.forEach(function (d, di) {
        var blocks = []
        try { blocks = U.scanUiBlocks(mdAt(di)) } catch (_) { blocks = [] }
        ;(blocks || []).forEach(function (b, bi) {
          if (b.error) docErrs.push({ docIdx: di, docTitle: docTitle(di), docPath: String(d.path || ''), block: bi, line: (b.startLine || 0) + 1, detail: b.error })
          else allBlocks.push({ docIdx: di, bi: bi, block: b })
        })
        var unclosed = (blocks && blocks.unclosed) || []
        unclosed.forEach(function (u) {
          docErrs.push({ docIdx: di, docTitle: docTitle(di), docPath: String(d.path || ''), block: -1, line: (u.startLine || 0) + 1, detail: '块未闭合' })
        })
      })
      if (docErrs.length) stage.appendChild(renderDocErrors(docErrs))

      // ★ B-14：写回失败的红字错误条（画布顶部，扫读第一眼就能看到 ✓）
      //   内容直接取 canvas 给的 error（如「块序号越界：3」「块未闭合」）✓
      //   下一次写回成功 → lastWriteErr 清空 → 重绘后自然消失 ✓
      if (lastWriteErr) {
        var errBar = h('div', { class: 'uiv-err', role: 'alert', 'data-uiv-error': '1' })
        errBar.textContent = '写回失败：' + lastWriteErr
        stage.appendChild(errBar)
      }

      function finishStage() {
        // ★ P1-2：选中记号统一在这里补 —— 原来只有 pick() 调一次，
        //   改字段 / 撤销重绘后选中框就消失（B 报告：50ms 后 .uiv-pick=0）
        markPickClass()
        // ★ P0-3：删除后的 5 秒「撤销」提示（重绘后要重新挂回来）
        if (pendingDelete) {
          var toast = h('div', { class: 'uiv-toast', role: 'status', 'data-uiv-toast': 'delete' })
          toast.appendChild(h('span', { text: '已删除 ' + pendingDelete.path + ' · 5 秒内可撤销' }))
          var ub = h('button', { text: '撤销' })
          ub.addEventListener('click', function () { undo() })
          toast.appendChild(ub)
          stage.appendChild(toast)
        }
        try { stage.scrollTop = keepTop; stage.scrollLeft = keepLeft } catch (_) {}
      }

      if (!docs.length) {
        var emptyEl = h('div', { class: 'uiv-empty', text: '还没有文档。\n先在左侧项目里新建一篇，或让 AI 写一屏。' })
        emptyEl.style.alignSelf = 'center'
        stage.appendChild(emptyEl)
        finishStage()
        syncZoomUI(1)
        return
      }
      if (!allBlocks.length) {
        // 一篇里有块、另一篇没有：只要整体没有任何可渲染块，就还是这条空态（不是空行 ✗）
        var emptyEl2 = h('div', { class: 'uiv-empty', text: '这些文档里没有 ```ui 块。\n让 AI 按《UI 设计规范》写一屏，或点表头「＋ 页面」新增一页。' })
        emptyEl2.style.alignSelf = 'center'
        stage.appendChild(emptyEl2)
        finishStage()
        syncZoomUI(1)
        return
      }

      var stageW = stage.clientWidth
      // ★ P1-3 fit-to-width：屏宽 > 可用宽时等比缩到「刚好放下」。
      //   GUTTER 52 = 左右各 16 padding + 纸边 2 + 竖滚动条余量 16（画布高度不足时会出现竖向
      //   滚动条，它吃掉约 15px 宽；不预留就会在缩小后反而多出一条横向滚动条 ✗）
      //   量不到（首帧 clientWidth=0）就交回 state.zoom，绝不按 0 缩小 ✗
      var FIT_GUTTER = 52
      function fitScale(rawW) {
        if (state.fit && stageW > 0 && rawW > 0) {
          var availW = stageW - FIT_GUTTER
          if (availW > 0 && rawW > availW) {
            return Math.max(0.1, Math.floor((availW / rawW) * 1000) / 1000)
          }
        }
        return state.zoom || 1
      }
      // 并排模式（第 3 轮）：多屏横向排，宽了就换行 ✓
      // ★ P1-3：统一套一层 .uiv-scan —— 它是 width:max-content + margin:auto：
      //   窄时居中，宽时命中左缘、可滚到右缘（不再出现「左侧永远看不到」✗）
      var scan = h('div', { class: 'uiv-scan' })
      if (state.side) scan.setAttribute('data-side', '1')
      stage.appendChild(scan)
      var hostEl = scan
      var firstScale = null
      var scaleByKey = {}

      allBlocks.forEach(function (item) {
        var di = item.docIdx
        var bi = item.bi
        var b = item.block
        var spec
        try { spec = U.parseSpec(b.json) } catch (e) { spec = { ok: false, error: (e && e.message) || String(e) } }
        if (!spec.ok) {
          hostEl.appendChild(h('div', {
            class: 'uiv-err', 'data-uiv-doc': String(di), 'data-uiv-block': String(bi),
            text: '《' + docTitle(di) + '》第 ' + (bi + 1) + ' 块：' + spec.error
          }))
          return
        }
        var rawW = (spec.spec.size && spec.spec.size[0]) || 400
        // 缩放下手柄/拖动反算：把手柄位移除以 scale，视觉位移才等于鼠标位移 ✓
        var scale = fitScale(rawW)
        if (firstScale == null) firstScale = scale
        var skey = di + '|' + String(spec.spec.screen || '')
        scaleByKey[skey] = scale
        entries.push({ docIdx: di, bi: bi, screen: spec.spec.screen, spec: spec.spec, scale: scale })
        var out = U.renderScreen(spec.spec, { scale: scale })
        if (!out.ok) {
          hostEl.appendChild(h('div', {
            class: 'uiv-err', 'data-uiv-doc': String(di), 'data-uiv-block': String(bi),
            text: '《' + docTitle(di) + '》第 ' + (bi + 1) + ' 块：' + out.error
          }))
          return
        }

        // 每页一个 .uiv-page：标签 + 卡片 + 说明，并排模式下也整块换行（不拆散）
        var page = h('div', { class: 'uiv-page', 'data-uiv-doc': String(di), 'data-uiv-block': String(bi) })
        page.appendChild(h('div', { class: 'uiv-cap', text: docTitle(di) + ' · ' + (spec.spec.screen || '未命名') }))
        var card = h('div', {
          class: 'uiv-card', 'data-ui-paper': '1', 'data-ui-scale': String(scale),
          'data-uiv-doc': String(di), 'data-uiv-block': String(bi)
        })
        card.innerHTML = out.html
        card.addEventListener('click', function (e) {
          var t = e.target
          while (t && t !== card && !t.getAttribute('data-ui-path')) t = t.parentNode
          if (!t || t === card) return
          pick(t.getAttribute('data-ui-path'), spec.spec.screen, false, di)
        })
        page.appendChild(card)
        hostEl.appendChild(page)
        // __HANDLES__ 选中自由定位元素 → 右下角/右中/下中三个手柄（2026-11-07）
        //   2026-11-24：只有**选中块所属的那篇**才挂手柄（两篇同名屏时不能两边都挂 ✗）
        if (state.pickDoc === di && state.pickPath && state.pickPath.indexOf(spec.spec.screen + '.') === 0) {
          var pinNode = (function () {
            try { return UI().findNode(spec.spec, state.pickPath) } catch (_) { return null }
          })()
          if (pinNode && pinNode.pin) {
            setTimeout(function () {
              // ⚠️ 必须按路径找**当前选中**那个壳 ✗ 否则挂到第一个壳上（手柄乱飘）
              var host = null
              var shells = card.querySelectorAll('[data-ui-free]')
              for (var si = 0; si < shells.length; si++) {
                // 单层化后，路径可能就在这个元素**自己**身上（不再是子元素）
                if (shells[si].getAttribute('data-ui-path') === state.pickPath ||
                    shells[si].querySelector('[data-ui-path="' + state.pickPath + '"]')) {
                  host = shells[si]; break
                }
              }
              if (!host || !host.appendChild) return
              function mkHandle(pos, axis) {
                var hd2 = document.createElement('div')
                hd2.setAttribute('data-ui-handle', axis)
                hd2.style.cssText = 'position:absolute;background:var(--dsw-alias-brand-primary);border-radius:2px;z-index:99;' +
                  'box-shadow:0 0 0 1px var(--dsw-alias-label-primary-foreground);' + pos
                hd2.addEventListener('mousedown', function (e) {
                  e.preventDefault(); e.stopPropagation()
                  // 拖动的写回对象 = 这张卡所属的文档（docIdx），不是"当前文档" ✗
                  drag = { path: state.pickPath, bi: bi, docIdx: di, blocks: U.scanUiBlocks(mdAt(di)),
                    x0: e.clientX, y0: e.clientY, mode: 'resize', axis: axis, alt: !!e.altKey,
                    el: host, accX: 0, accY: 0, pin: pinNode.pin, node: pinNode, scale: scale }
                  document.body.style.cursor = axis === 'x' ? 'ew-resize' : (axis === 'y' ? 'ns-resize' : 'nwse-resize')
                })
                host.appendChild(hd2)
              }
              mkHandle('right:-5px;bottom:-5px;width:10px;height:10px;cursor:nwse-resize;', 'xy')
              mkHandle('right:-4px;top:50%;margin-top:-14px;width:8px;height:28px;cursor:ew-resize;', 'rx')
              mkHandle('left:50%;margin-left:-14px;bottom:-4px;width:28px;height:8px;cursor:ns-resize;', 'ry')
            }, 0)
          }
        }
        var fitted = state.fit && scale < 1
        page.appendChild(h('div', {
          class: 'uiv-lbl',
          text: (spec.spec.screen || '未命名') + ' · ' + (spec.spec.size ? spec.spec.size.join('×') : '400×900') +
            ' · ' + Math.round(scale * 100) + '%（' + (fitted ? '适应宽度' : '原始大小') + '）　点元素写注释'
        }))
      })
      finishStage()
      var curEntry = entryForPick()
      syncZoomUI(curEntry ? curEntry.scale : (firstScale || 1))
    }

    // 当前选中块对应的 entry（多文档下 (docIdx, screen) 才是唯一键）
    function entryForPick() {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].docIdx === state.pickDoc && entries[i].screen === state.pickScreen) return entries[i]
      }
      return null
    }

    // 把选中记号刷到当前 DOM（B-04：pick 会先重绘舞台，重绘后要重新标 ✓）
    //   2026-11-24：只在**选中块所属那篇**的卡里标高亮（两篇同名屏都不能串 ✓）
    function markPickClass() {
      var cards = stage.querySelectorAll('.uiv-card')
      for (var i = 0; i < cards.length; i++) {
        var sameDoc = cards[i].getAttribute('data-uiv-doc') === String(state.pickDoc)
        var els = cards[i].querySelectorAll('[data-ui-path]')
        for (var j = 0; j < els.length; j++) {
          if (sameDoc && els[j].getAttribute('data-ui-path') === state.pickPath) els[j].classList.add('uiv-pick')
          else els[j].classList.remove('uiv-pick')
        }
      }
    }

    // ── 选中元素 → 写注释 ───────────────────────────────────────
    //   docIdx = 这个元素属于哪篇（多文档平铺后必须显式给；缺省按路径猜第一篇）
    function pick(path, screen, fromLayer, docIdx) {
      // ★ P1-1：选中变化 → rFold 复位（否则窄栏里点过一次「收起」后，再选别的元素属性栏永远不回来）
      if (!isWide()) state.rFold = null
      if (docIdx != null && docAt(docIdx)) state.pickDoc = docIdx
      else if (docAt(docIdx) == null) {
        // 没给文档（老调用点）→ 按路径在全部文档里找唯一匹配；找不到就保持原文档
        var hit = findEntryByPath(path)
        if (hit) state.pickDoc = hit.docIdx
      }
      state.pickPath = path
      state.pickScreen = screen || ''
      // B-04（2026-11-21）：手柄在 renderStage 里挂载，pick 不重绘舞台的话
      //   点选自由定位元素后要等下一次全量重绘才出现手柄 ✗ → 这里补一次
      //   （renderStage 不会回调 pick，不会递归 ✓）
      renderStage()
      markPickClass()
      // 从图层点进来：把预览滚到它那儿（从预览点进来时不用滚 ✗）
      if (fromLayer) {
        try {
          var hitEl = null
          var cards2 = stage.querySelectorAll('.uiv-card')
          for (var ci = 0; ci < cards2.length; ci++) {
            if (cards2[ci].getAttribute('data-uiv-doc') !== String(state.pickDoc)) continue
            var found = cards2[ci].querySelector('[data-ui-path="' + path + '"]')
            if (found) { hitEl = found; break }
          }
          if (hitEl && hitEl.scrollIntoView) hitEl.scrollIntoView({ block: 'center', inline: 'center' })
        } catch (_) {}
      }
      renderLayers()
      renderCompose()
    }
    // 按路径找唯一的 (文档, 块)：给"没传 docIdx 的老调用点"兜底
    function findEntryByPath(path) {
      var box = []
      for (var i = 0; i < entries.length; i++) {
        var sn = String(entries[i].screen == null ? '' : entries[i].screen)
        if (!sn) continue
        if (path === sn || String(path).indexOf(sn + '.') === 0) box.push(entries[i])
      }
      if (box.length === 1) return box[0]
      // 同名屏多篇都匹配 → 优先当前选中的那篇（保持用户上下文），否则第一篇
      for (var j = 0; j < box.length; j++) if (box[j].docIdx === state.pickDoc) return box[j]
      return box.length ? box[0] : null
    }

    // ── 组件库（第 3 轮）：点一下加入 ✓ 拖拽不做 ✗
    //   加入位置：选中的容器末尾；选中叶子则插在它后面；没选中就加根容器 ✓
    //   2026-11-24：写回对象取 pickBlock() —— 组件加到**选中块所属的那篇**文档里
    function renderLib() {
      var U = UI()
      var ctx = pickBlock()
      if (!ctx) { compose.appendChild(h('div', { class: 'who', text: '先在预览里点一个元素（或点整屏）再选组件' })); return }
      var wrap = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' })
      Object.keys(U.LIB).forEach(function (type) {
        var b = h('button', { class: 'uiv-btn', text: type })
        b.addEventListener('click', function () {
          var r = U.addNode(ctx.block.json, state.pickPath, type)
          if (!r.ok) { setWriteError(r.error); renderAll(); return }
          // B-14：组件库写回也走结构化入口（失败要可见 ✓）
          var next = replaceBlockSafe(ctx.md, ctx.bi, r.json)
          if (next == null) { renderAll(); return }
          commitIn(ctx.docIdx, next)
        })
        wrap.appendChild(b)
      })
      compose.appendChild(h('div', { class: 'who', text: '加入位置：' + (state.pickPath || '整屏末尾') + '　（写入《' + ctx.title + '》）' }))
      compose.appendChild(wrap)
    }

    // ★ P1-2：属性面板整块重建后，把焦点还给同名输入框（data-key 记住的是字段，不是 DOM）
    //   pendingFocusKey 优先：用户在被重绘打断前已经 mousedown 了下一个字段 → 第一次点击就聚焦
    function restoreFocusAfterRender() {
      if (!state.keepFocus) return
      var key = pendingFocusKey || state.lastFocused
      pendingFocusKey = ''
      state.keepFocus = false
      if (!key) return
      var t = null
      try { t = compose.querySelector('[data-key="' + key + '"]') } catch (_) {}
      if (!t || !t.focus) return
      try {
        t.focus()
        if (typeof t.value === 'string' && t.setSelectionRange && t.tagName !== 'SELECT' && t.type !== 'checkbox') {
          t.setSelectionRange(t.value.length, t.value.length)
        }
      } catch (_) {}
    }

    // 重绘时 compose.innerHTML='' 会移除正在聚焦的输入框 → 浏览器补发 blur。
    //   这种 blur 不是"用户离开字段"，不能提交、更不能清掉 keepFocus（否则焦点还原失效）。
    //   判据：元素已经不在文档里 → 忽略。测试桩没有 documentElement.contains 时按"在文档里"处理。
    function isAttached(el) {
      try {
        if (!document || !document.documentElement || !document.documentElement.contains) return true
        return !!document.documentElement.contains(el)
      } catch (_) { return true }
    }

    // ── 属性面板（第 2 轮；2026-11-24 多文档）────────────────────────
    //   只显示**这种控件真正有的字段** ✓ 改一个值 → setProp → replaceBlockJson → 存盘 ✓
    //   写回对象 = 选中块所属的那篇（ctx.docIdx），不是"某篇当前文档"✗
    function renderProps() {
      var U = UI()
      var ctx = pickBlock()
      if (!ctx) { compose.appendChild(h('div', { class: 'who', text: '取不到这个元素的属性' })); return }
      // blocks/bi 仍是"这一篇里的块序号"—— 与改造前同一套定位逻辑，只是扫描范围换成 ctx 那一篇
      var blocks = ctx.blocks
      var bi = -1, info = null
      for (var i = 0; i < blocks.length; i++) {
        var __pp = String(state.pickPath || '')
        var __whole = !blocks[i].error && __pp === blocks[i].screen
        if (!blocks[i].error && (__whole || __pp.indexOf(blocks[i].screen + '.') === 0)) {
          bi = i
          // 整屏（选中 root/屏名）→ 用 screenProps；否则按元素路径取 nodeProps
          info = __whole
            ? (typeof U.screenProps === 'function' ? U.screenProps(blocks[i].json) : U.nodeProps(blocks[i].json, __pp))
            : U.nodeProps(blocks[i].json, __pp)
        }
      }
      if (bi < 0 || !info || !info.ok) { compose.appendChild(h('div', { class: 'who', text: '取不到这个元素的属性' })); return }
      // ★ 整屏属性（2026-11-23 评估 P1-9）：选中屏名/root 时给 screen 级字段
      if (info.type === 'screen') {
        var sWrap = h('div', { class: 'uiv-screen-props', style: 'display:flex;flex-wrap:wrap;gap:6px' })
        function sField(label, key, kind) {
          sWrap.appendChild(h('span', { text: label, style: 'font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8b9199);min-width:48px' }))
          var inp = h('input', {
            'data-key': 'screen.' + key,
            value: info.node && info.node[key] !== undefined ? String(info.node[key]) : '',
            style: 'flex:1 1 120px;min-width:96px;height:26px;border-radius:6px;padding:0 8px;font-size:12.5px;' +
              'border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));background:var(--dsw-alias-bg-layer-2,transparent);color:inherit'
          })
          inp.addEventListener('change', function () {
            var v = inp.value
            if (kind === 'num') { v = Number(v); if (!isFinite(v)) { setWriteError('屏宽/屏高要是数字'); return } }
            var r = U.setProp(blocks[bi].json, blocks[bi].screen, key, v)
            if (!r.ok) { setWriteError(r.error); renderAll(); return }
            var next = replaceBlockSafe(ctx.md, bi, r.json)
            if (next == null) { renderAll(); return }
            state.keepFocus = true
            commitIn(ctx.docIdx, next)
          })
          sWrap.appendChild(inp)
          sWrap.appendChild(h('span', { text: '', style: 'flex-basis:100%;height:0' }))
        }
        sField('屏宽', 'width', 'num')
        sField('屏高', 'height', 'num')
        sField('平台', 'platform', 'text')
        sField('备注', 'notes', 'text')
        compose.appendChild(h('div', { class: 'who', text: '整屏 ' + (info.screen || '') + '　（在《' + ctx.title + '》里）' }))
        compose.appendChild(sWrap)
        compose.appendChild(h('div', { class: 'who', text: 'theme（只读）：' + ((info.node && info.node.themeText) || '{}') }))
        compose.appendChild(h('div', { class: 'who', text: '改屏宽/屏高会等比影响画布；theme 请直接改 JSON' }))
        return
      }
      var node = info.node, type = info.type
      // ★ B-11（2026-11-21）：nodeProps 只回**白名单**里的字段 —— 面板要显示「节点真值」
      //   必须再查一次原始节点；否则 label/src/ratio/alt/items/template/inset 还没进
      //   白名单时，对应的输入框会显示空白（用户以为值丢了 ✗）
      var rawNode = null
      try {
        var parsedCur = U.parseSpec(ctx.block.json)
        if (parsedCur && parsedCur.ok && typeof U.findNode === 'function') {
          rawNode = U.findNode(parsedCur.spec, state.pickPath)
        }
      } catch (_) {}
      function valOf(key) {
        return (rawNode && rawNode[key] !== undefined) ? rawNode[key] : node[key]
      }
      var form = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' })
      function apply(key, val) {
        var p = U.setProp(ctx.block.json, state.pickPath, key, val)
        if (!p.ok) {
          // ★ B-11/B-14：白名单外的字段不再只 console.warn —— 面板上看得见为什么没改成 ✓
          setWriteError(p.error)
          console.warn('[ui话布]', p.error)
          renderAll()
          return false
        }
        var next = replaceBlockSafe(ctx.md, bi, p.json)
        if (next == null) { renderAll(); return false }
        // ★ P1-2：这次重绘是「改字段」引起的 → 重绘后把焦点还给同名输入框
        state.keepFocus = next !== ctx.md
        commitIn(ctx.docIdx, next)
        return true
      }
      function field(label, key, kind, extra) {
        // ★ B-11：JSON 文本域（目前用于 list.template）——
        //   保存时先 JSON.parse 校验 ✓ 非法**不写回** + 就地红字提示 ✓（否则一存就写坏模板 ✗）
        if (kind === 'json') {
          var jwrap = h('label', { class: 'who uiv-flabel', style: 'display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:0;width:100%' })
          jwrap.appendChild(h('span', { text: label }))
          var ta = h('textarea', {
            rows: '4',
            'data-key': key,
            style: 'width:100%;min-height:72px;box-sizing:border-box;resize:vertical;border-radius:6px;' +
              'padding:6px 8px;font-size:12px;font-family:ui-monospace,Menlo,monospace;' +
              'border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));' +
              'background:var(--dsw-alias-bg-layer-2,#eef1f5);color:inherit'
          })
          var jval = valOf(key)
          if (jval !== undefined && jval !== null) {
            try { ta.value = typeof jval === 'string' ? jval : JSON.stringify(jval, null, 2) } catch (_) { ta.value = String(jval) }
          }
          // 就地红字：非法 JSON 的原因（data-uiv-field-error 供测试/调试定位）
          var bad = h('div', {
            'data-uiv-field-error': key,
            style: 'width:100%;color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:1.4'
          })
          function commitJson() {
            if (suppressBlurCommit || !isAttached(ta)) return
            var txt = String(ta.value || '').trim()
            if (!txt) { bad.textContent = ''; apply(key, '__unset__'); return }
            var obj
            try {
              obj = JSON.parse(txt)
            } catch (e) {
              // 非法 JSON → **不写回**（块和文档都保持原样）✓ 只给提示 ✓
              bad.textContent = 'JSON 解析失败：' + ((e && e.message) || e) + '（未写回）'
              return
            }
            bad.textContent = ''
            apply(key, obj)
          }
          ta.addEventListener('change', commitJson)
          ta.addEventListener('blur', function () { if (!suppressBlurCommit && isAttached(ta)) commitJson() })   // 失焦即提交（P1-2）
          ta.addEventListener('input', function () { ta.setAttribute('data-uiv-dirty', '1') })
          ta.__uivCommit = commitJson   // ★ P1-7：Ctrl+S 时先提交这个字段
          jwrap.appendChild(ta)
          jwrap.appendChild(bad)
          return jwrap
        }
        var wrap = h('label', { class: 'who uiv-flabel', style: 'display:flex;align-items:center;gap:4px;margin:0' })
        wrap.appendChild(h('span', { text: label }))
        var val = valOf(key)
        // list.items 契约允许「数组或数量」：数组在面板上按数量显示（改数量 = 写 number）
        if (kind === 'num' && Array.isArray(val)) val = val.length
        if (kind === 'bool') {
          var cb = h('input', { type: 'checkbox', 'data-key': key })
          if (val) cb.checked = true
          cb.addEventListener('change', function () { apply(key, cb.checked) })
          wrap.appendChild(cb)
        } else if (kind === 'select') {
          var sel = h('select', { 'data-key': key, style: 'height:26px;border-radius:6px;font-size:12.5px' })
          ;[''].concat(extra || []).forEach(function (o) {
            var op = h('option', { value: o, text: o || '（默认）' })
            if (String(val || '') === o) op.selected = true
            sel.appendChild(op)
          })
          sel.addEventListener('change', function () { apply(key, sel.value) })
          wrap.appendChild(sel)
        } else {
          var inp = h('input', { type: kind === 'num' ? 'number' : 'text', 'data-key': key, style: 'width:84px;height:26px;border-radius:6px;padding:0 7px;font-size:12.5px' })
          if (val !== undefined && val !== null) inp.value = String(val)
          function commitInput() {
            if (suppressBlurCommit || !isAttached(inp)) return
            apply(key, kind === 'num' ? (inp.value === '' ? '__unset__' : Number(inp.value)) : inp.value)
          }
          inp.addEventListener('change', commitInput)
          inp.addEventListener('blur', function () { if (!suppressBlurCommit && isAttached(inp)) commitInput() })   // 失焦即提交（P1-2）
          inp.addEventListener('input', function () { inp.setAttribute('data-uiv-dirty', '1') })
          inp.__uivCommit = commitInput   // ★ P1-7：Ctrl+S 时先提交这个字段
          wrap.appendChild(inp)
        }
        return wrap
      }
      if (type === 'text') { form.appendChild(field('文字', 'text', 'text')); form.appendChild(field('字号', 'size', 'num')) }
      if (type === 'button') { form.appendChild(field('文字', 'text', 'text')); form.appendChild(field('变体', 'variant', 'select', ['primary', 'ghost', 'danger'])); form.appendChild(field('满宽', 'full', 'bool')) }
      if (type === 'input') { form.appendChild(field('标签', 'label', 'text')); form.appendChild(field('提示', 'hint', 'text')); form.appendChild(field('密码', 'secure', 'bool')) }
      if (type === 'col' || type === 'row' || type === 'card') { form.appendChild(field('间距', 'gap', 'num')); form.appendChild(field('内距', 'pad', 'num')); form.appendChild(field('圆角', 'radius', 'num')) }
      // ── B-11（2026-11-21）：按契约 §3 补齐小件控件的字段 ──────────────
      //   字段名 → key 的映射（与《UI 设计规范》§3 一致）：
      //     switch  label / on
      //     image   src / ratio / alt
      //     list    items / template
      //     badge   text / size
      //     avatar  src / size
      //     divider inset
      if (type === 'switch') {
        form.appendChild(field('文字', 'label', 'text'))
        form.appendChild(field('开关', 'on', 'bool'))
      }
      if (type === 'image') {
        form.appendChild(field('图片地址', 'src', 'text'))
        form.appendChild(field('宽高比', 'ratio', 'num'))
        form.appendChild(field('替代文字', 'alt', 'text'))
      }
      if (type === 'list') {
        form.appendChild(field('数量', 'items', 'num'))
        form.appendChild(field('模板 JSON', 'template', 'json'))
      }
      if (type === 'badge') {
        form.appendChild(field('文字', 'text', 'text'))
        form.appendChild(field('字号', 'size', 'num'))
      }
      if (type === 'avatar') {
        form.appendChild(field('图片地址', 'src', 'text'))
        form.appendChild(field('字号', 'size', 'num'))
      }
      if (type === 'divider') {
        form.appendChild(field('缩进', 'inset', 'num'))
      }
      // 颜色（第 8 轮补）：下拉就是 token 名 ✓ 写进 JSON 也是 token 名 ✓
      //   渲染器把 token 翻成 var(--dsw-alias-*) ✓ 换主题自动跟随 ✓
      if (type === 'text' || type === 'icon') form.appendChild(field('颜色', 'color', 'select', Object.keys(U.TOKEN)))
      if (type === 'col' || type === 'row' || type === 'card') form.appendChild(field('背景', 'bg', 'select', Object.keys(U.TOKEN)))
      form.appendChild(field('显隐', 'hidden', 'bool'))
      // ── 自由定位（2026-11-07）：勾上写 pin ✓ 可拖可缩；取消勾选删掉 pin → 回自动排 ✓
      var pinNow = node.pin && typeof node.pin === 'object' ? node.pin : null
      var freeWrap = h('label', { class: 'who', style: 'display:flex;align-items:center;gap:4px;margin:0' })
      freeWrap.appendChild(h('span', { text: '自由定位' }))
      var freeCb = h('input', { type: 'checkbox', 'data-key': 'pin' })
      if (pinNow) freeCb.checked = true
      freeCb.addEventListener('change', function () {
        if (freeCb.checked) apply('pin', { left: 8, top: 8, w: 160, h: 40 })
        else apply('pin', '')
      })
      freeWrap.appendChild(freeCb)
      form.appendChild(freeWrap)
      if (pinNow) {
        ;['left', 'right', 'top', 'bottom', 'cx', 'cy', 'w', 'h'].forEach(function (k) {
          var rowp = h('label', { class: 'who', style: 'display:flex;align-items:center;gap:4px;margin:0' })
          rowp.appendChild(h('span', { text: k }))
          var inp2 = h('input', { type: 'number', 'data-key': 'pin.' + k, style: 'width:64px;height:26px;border-radius:6px;padding:0 6px;font-size:12.5px' })
          if (pinNow[k] != null) inp2.value = String(pinNow[k])
          function commitPinField() {
            if (suppressBlurCommit || !isAttached(inp2)) return
            var next = Object.assign({}, pinNow)
            if (inp2.value === '') delete next[k]
            else next[k] = Number(inp2.value)
            apply('pin', next)
          }
          inp2.addEventListener('change', commitPinField)
          inp2.addEventListener('blur', function () { if (!suppressBlurCommit && isAttached(inp2)) commitPinField() })   // 失焦即提交（P1-2）
          inp2.addEventListener('input', function () { inp2.setAttribute('data-uiv-dirty', '1') })
          inp2.__uivCommit = commitPinField   // ★ P1-7：Ctrl+S 时先提交这个字段
          rowp.appendChild(inp2)
          form.appendChild(rowp)
        })
      }

      // 删除（2026-11-06 主人：「加删除」）—— 只删这一个元素 ✓ 整屏不许删 ✗
      var delBtn = h('button', { class: 'uiv-btn uiv-danger', text: '删除这个元素' })
      delBtn.addEventListener('click', function () {
        var r = U.removeNode(ctx.block.json, state.pickPath)
        if (!r.ok) { setWriteError(r.error); renderAll(); return }
        // B-14：删除也是块替换 —— 失败时不要静默（元素没删却以为删了 ✗）
        var next = replaceBlockSafe(ctx.md, bi, r.json)
        if (next == null) { renderAll(); return }
        // ★ P0-3：删除立即入栈（Ctrl+Z / 表头「撤销」可回退），并给 5 秒 toast
        var gone = state.pickPath
        commitIn(ctx.docIdx, next, {
          pickPath: '', pickScreen: '',
          after: function () { showDeleteToast(gone) }
        })
      })
      form.appendChild(delBtn)
      compose.appendChild(form)
      restoreFocusAfterRender()
    }

    // ── 属性 / 注释 / 组件（显隐只走 data-on）────────────────────────
    //   位置不变（spec §0.2）：宽栏 = 第 3 列；窄栏 = 底部一条
    //   打开条件：宽栏常开；窄栏「选中了元素」或「手动点过属性按钮」
    function composeOpen() {
      return !isRFolded() && (isWide() || !!state.pickPath || !!state.showCompose)
    }
    function renderCompose() {
      // 重绘会移除当前聚焦的输入框；浏览器补发的 blur 不是"用户离开字段"，不能当成提交
      suppressBlurCommit = true
      try { compose.innerHTML = '' } finally { suppressBlurCommit = false }
      var open = composeOpen()
      compose.setAttribute('data-on', open ? '1' : '0')
      if (!open) return
      var head = h('div', { class: 'uiv-colhd' })
      head.appendChild(h('span', { text: '属性 / 注释 / 组件' }))
      var foldBtn = h('button', { class: 'uiv-fold', text: '收起', title: '收起属性栏（宽栏留一条竖条）' })
      foldBtn.addEventListener('click', function (e) {
        try { e.stopPropagation() } catch (_) {}
        state.rFold = true
        renderAll()
      })
      head.appendChild(foldBtn)
      compose.appendChild(head)
      // 手动打开但还没选元素：给一句明确的下一步提示（不要留一片空白）
      if (!state.pickPath) {
        compose.appendChild(h('div', { class: 'uiv-colhd', text: '先在预览里点一个元素，再在这里改它' }))
        return
      }

      // 选中路径后面带上"属于哪篇"：多文档平铺后光看 settings.title 会不知道写去哪儿 ✓
      var pickCtx0 = pickBlock()
      var who = h('div', { class: 'who', text: state.pickPath + (pickCtx0 ? '　（在《' + pickCtx0.title + '》里）' : '') })
      compose.appendChild(who)
      // 两个页签：注释（说人话）／属性（改具体值）
      var tabsRow = h('div', { class: 'row', style: 'margin-bottom:6px' })
      ;[['note', '注释'], ['props', '属性'], ['lib', '组件']].forEach(function (it) {
        var b = h('button', { class: 'uiv-btn' + (state.mode === it[0] ? ' p' : ''), text: it[1] })
        b.addEventListener('click', function () { state.mode = it[0]; renderCompose() })
        tabsRow.appendChild(b)
      })
      compose.appendChild(tabsRow)
      if (state.mode === 'props') { renderProps(); return }
      if (state.mode === 'lib') { renderLib(); return }
      var row = h('div', { class: 'row' })
      var input = h('input', { type: 'text', 'data-key': 'note', placeholder: '要改什么？例如：标题太大，小一档' })
      var ok = h('button', { class: 'uiv-btn p', text: '记下' })
      var cancel = h('button', { class: 'uiv-btn', text: '取消' })

      function submit() {
        var txt = String(input.value || '').trim()
        if (!txt) { input.focus(); return }
        var U = UI()
        var ctx = pickBlock()
        if (!ctx) { setWriteError('选中块已经不在了：先重新点一下元素'); renderAll(); return }
        // B-14：注释走 appendAnnotation（不是块替换），失败时同样要可见（别吞异常 ✗）
        var next
        try {
          next = U.appendAnnotation(ctx.md, state.pickPath, txt)
        } catch (e) {
          setWriteError('注释写入失败：' + ((e && e.message) || e))
          renderAll()
          return
        }
        setWriteError('')
        // ★ P0-3：注释追加也能撤销（快照里有写入前的 md 与选中路径）
        if (!commitIn(ctx.docIdx, next, { pickPath: '', pickScreen: '' })) {
          state.pickPath = ''
          state.pickScreen = ''
          renderAll()
        }
      }

      ok.addEventListener('click', submit)
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); submit() }
        if (e.key === 'Escape') { e.preventDefault(); state.pickPath = ''; renderAll() }
      })
      cancel.addEventListener('click', function () { state.pickPath = ''; renderAll() })

      row.appendChild(input); row.appendChild(ok); row.appendChild(cancel)
      compose.appendChild(who); compose.appendChild(row)
      setTimeout(function () { try { input.focus() } catch (_) {} }, 0)
    }

    // ── 待改清单（2026-11-24：多文档时把所有篇的注释都汇总，并标出属于哪篇）──
    function renderTodo() {
      todoBox.innerHTML = ''
      var U = UI()
      var rowsData = []   // [{docIdx, a}]
      docs.forEach(function (d, di) {
        var list = []
        try { list = U.parseAnnotations(mdAt(di)) || [] } catch (_) { list = [] }
        list.forEach(function (a) { rowsData.push({ docIdx: di, a: a }) })
      })
      var open = 0
      rowsData.forEach(function (r) { if (!r.a.done) open++ })
      var title = '待改（注释）：' + rowsData.length + ' 条 · 未处理 ' + open + ' 条'
      if (docs.length > 1) title += ' · 共 ' + docs.length + ' 篇文档'
      todoBox.appendChild(h('div', { class: 't', text: title }))
      rowsData.forEach(function (r) {
        var a = r.a
        var di = r.docIdx
        var multi = docs.length > 1
        var row = h('div', {
          class: 'a' + (a.done ? ' done' : ''),
          title: (multi ? docTitle(di) + ' · ' : '') + a.path + ' —— ' + a.text
        })
        // ★ P1-8/P0-3：待改条目可直接打勾（写回 [x]）；打勾同样进撤销栈
        var cb = h('input', { type: 'checkbox', 'aria-label': '标记完成：' + a.path, 'data-uiv-todo': a.path })
        cb.checked = !!a.done
        cb.disabled = !!a.done
        cb.addEventListener('change', function () {
          if (!cb.checked) return
          var next
          try {
            next = U.markAnnotationDone(mdAt(di), a.path, '')
          } catch (e) {
            setWriteError('打勾失败：' + ((e && e.message) || e))
            renderAll()
            return
          }
          if (next == null || next === mdAt(di)) return
          commitIn(di, next)     // 只改这一篇
        })
        row.appendChild(cb)
        if (multi) row.appendChild(h('span', { class: 'p', text: '《' + docTitle(di) + '》' }))
        row.appendChild(h('span', { class: 'p', text: a.path }))
        row.appendChild(h('span', { text: a.text }))
        // ★ P1-8：点条目定位 —— 滚到并选中对应元素（勾选框自己的点击不算）
        row.addEventListener('click', function (e) {
          var t = e && e.target
          if (t && t.tagName === 'INPUT') return
          var screen = String(a.path || '').split('.')[0]
          pick(a.path, screen, true, di)
        })
        todoBox.appendChild(row)
      })
    }

    // ── 图层树（第 1 轮 2026-11-04；显隐 2026-11-22 改 data-on）
    //   数据来自 ui-canvas.layerTree() ✓ 路径与预览的 data-ui-path 完全一致 ✓
    //   点一条 → 选中该元素并在预览里滚到它 ✓
    //   显隐：宽栏「没收起就常开」；窄栏「抽屉打开才显示」——两者都落到 data-on
    function layersOpen() {
      return isWide() ? !isLFolded() : (!!state.layers && !isLFolded())
    }
    //   2026-11-24：多文档平铺后**按文档分组**（▸ 文档名 下面挂它的页与元素），
    //   否则 3 篇文档的屏名混在一起，根本不知道点的是谁 ✓
    function renderLayers() {
      layerBox.innerHTML = ''
      var open = layersOpen()
      layerBox.setAttribute('data-on', open ? '1' : '0')
      if (!open) return
      var head = h('div', { class: 'uiv-colhd' })
      head.appendChild(h('span', { text: '图层' }))
      var foldBtn = h('button', { class: 'uiv-fold', text: '收起', title: '收起图层栏（宽栏留一条竖条）' })
      foldBtn.addEventListener('click', function (e) {
        try { e.stopPropagation() } catch (_) {}
        state.lFold = true
        state.layers = false
        renderAll()
      })
      head.appendChild(foldBtn)
      layerBox.appendChild(head)
      // ★ P2-15：图层列可拖宽（160–320，记在 state，不持久化）
      gripEl = h('div', {
        class: 'uiv-grip', title: '拖动调整图层列宽（160–320px）', 'data-uiv-grip': '1',
        role: 'separator', 'aria-orientation': 'vertical'
      })
      gripEl.addEventListener('mousedown', function (e) {
        try { e.preventDefault(); e.stopPropagation() } catch (_) {}
        gripDrag = { x0: e.clientX, w0: state.layerW }
        try { gripEl.setAttribute('data-drag', '1') } catch (_) {}
      })
      layerBox.appendChild(gripEl)
      var U = UI()
      if (!docs.length) {
        layerBox.appendChild(h('div', { class: 'uiv-lrow', text: '（还没有文档）' }))
        return
      }
      docs.forEach(function (d, di) {
        // 文档分组标题（不可点：它只是分组；点里面的行才选中）
        var g = h('div', {
          class: 'uiv-lrow uiv-lgroup',
          title: '文档：' + String(d.path || docTitle(di)),
          style: 'font-weight:600;cursor:default'
        })
        g.appendChild(h('span', { class: 'd', text: '▸' }))
        g.appendChild(h('span', { class: 'n', text: docTitle(di), title: String(d.path || '') }))
        layerBox.appendChild(g)
        // 页面清单（第 3 轮）：读这一篇里的 | 表格 | ✓ 只做展示
        var planRows = []
        try { planRows = U.parseScreenList(mdAt(di)) || [] } catch (_) { planRows = [] }
        planRows.forEach(function (r) {
          var pr = h('div', { class: 'uiv-lrow', style: 'opacity:.85', title: String(r.id) + ' ' + String(r.title || '') })
          pr.appendChild(h('span', { class: 't', text: r.id }))
          pr.appendChild(h('span', { class: 'n', text: r.title + '　' + (r.size || '') + '　' + (r.status || '') }))
          layerBox.appendChild(pr)
        })
        if (planRows.length) layerBox.appendChild(h('div', { class: 'uiv-lrow', style: 'opacity:.45', text: '── 元素 ──' }))
        var mine = entries.filter(function (en) { return en.docIdx === di })
        if (!mine.length) {
          layerBox.appendChild(h('div', { class: 'uiv-lrow', style: 'opacity:.45', text: '（这篇还没有页面）' }))
          return
        }
        mine.forEach(function (s) {
          U.layerTree(s.spec).forEach(function (row) {
            var el = h('div', { class: 'uiv-lrow' })
            // 高亮也只看**同一篇**里的同路径（两篇都有 settings.h 时不能两行同时亮 ✗）
            if (di === state.pickDoc && row.path === state.pickPath) el.setAttribute('aria-selected', 'true')
            el.style.paddingLeft = (12 + row.depth * 10) + 'px'
            var cn = typeName(row)
            var lab = layerLabel(row)
            el.setAttribute('title', cn + ' ' + lab + '（' + row.path + '）')
            el.appendChild(h('span', { class: 'd', text: row.depth === 0 ? '▸' : '·' }))
            el.appendChild(h('span', { class: 't', text: cn, title: row.type }))
            el.appendChild(h('span', { class: 'n', text: lab, title: row.label }))
            el.addEventListener('click', function () { pick(row.path, s.screen, true, di) })
            layerBox.appendChild(el)
          })
        })
      })
    }
    // ★ P2-4：图层树类型名中文化（根行也给中文，不再直接吐 text/col/row）
    var TYPE_CN = {
      col: '纵向容器', row: '横向容器', card: '卡片', list: '列表',
      text: '文字', button: '按钮', input: '输入框', image: '图片',
      icon: '图标', divider: '分割线', switch: '开关', badge: '徽标',
      avatar: '头像', screen: '整屏'
    }
    function typeName(row) {
      if (row.depth === 0) return '整屏'
      return TYPE_CN[row.type] || row.type || '节点'
    }
    // 渲染器给的 label 自带旧中文类型前缀（如「文字「设置」」）—— 类型已经单独成 chip，
    // 这里把前缀去掉，避免出现「文字 文字「设置」」的重复（用户一眼看出是同一行两遍）
    var CANVAS_TYPE_CN = {
      col: '容器', row: '横向容器', card: '卡片', list: '列表',
      text: '文字', button: '按钮', input: '输入', image: '图片',
      icon: '图标', divider: '分割线', switch: '开关', badge: '徽标', avatar: '头像'
    }
    function layerLabel(row) {
      var lab = String(row.label == null ? '' : row.label)
      if (row.depth === 0) return lab.replace(/（整屏）$/, '')
      var prefixes = [TYPE_CN[row.type], CANVAS_TYPE_CN[row.type]].filter(Boolean)
      for (var i = 0; i < prefixes.length; i++) {
        if (lab.indexOf(prefixes[i]) === 0) { lab = lab.slice(prefixes[i].length).trim(); break }
      }
      return lab
    }

    function renderAll() {
      applyFold()
      renderChrome()
      renderStage()
      renderLayers()
      renderCompose()
      renderTodo()
    }

    // 宽度档位（窄↔宽）一变，收起默认也跟着变 → 整体重渲染；同档位只重量画布 ✓
    function relayout() {
      if (applyFold()) renderAll()
      else renderStage()
    }
    var onResize = function () { relayout() }
    winOn('resize', onResize)

    // ── 拖动自由定位元素（2026-11-07）──
    //   规则：拖动的方向决定改哪个锚点 —— 这样拖完仍然是响应式 ✓
    //   左半边拖 → 改 left；右半边拖 → 改 right（没有就用 left）；
    //   在有 cx 的元素上水平拖 → 改 cx（偏心距）✓ 保持居中语义 ✓
    var drag = null
    // ★ P2-15：图层列拖宽（160–320）。只改 state + CSS 变量，不写盘、不持久化
    var gripEl = null
    var gripDrag = null
    function onGripMove(e) {
      if (!gripDrag) return
      var w = gripDrag.w0 + (e.clientX - gripDrag.x0)
      if (w < 160) w = 160
      if (w > 320) w = 320
      state.layerW = Math.round(w)
      syncFold()
    }
    function onGripUp() {
      if (!gripDrag) return
      gripDrag = null
      try { if (gripEl) gripEl.removeAttribute('data-drag') } catch (_) {}
    }
    function pinOf(spec, path) {
      var U = UI()
      var node = U.findNode(spec, path)
      return node && node.pin ? { node: node, pin: node.pin } : null
    }
    // 2026-11-24：多文档 → di 指定"这块属于哪篇"，写回只改那篇（拖动/拉伸也不能串篇）
    function applyPin(di, blocks, bi, path, patch) {
      var U = UI()
      var cur = U.findNode(JSON.parse(blocks[bi].json), path)
      var next = Object.assign({}, (cur && cur.pin) || {}, patch)
      // Alt 拖 = 拉伸：把 w/h 换算成 right/bottom（左/上边固定不动）
      if (patch && patch.__alt) {
        var pW = patch.__parW || 0
        var pH = patch.__parH || 0
        var lf = (next.left != null) ? next.left : 0
        var tp = (next.top != null) ? next.top : 0
        if (patch.w != null && pW > 0) { next.right = Math.round(Math.max(0, pW - lf - patch.w)); delete next.w }
        if (patch.h != null && pH > 0) { next.bottom = Math.round(Math.max(0, pH - tp - patch.h)); delete next.h }
      }
      delete next.__alt; delete next.__parW; delete next.__parH
      if (patch && patch.__dropW) delete next.w
      if (patch && patch.__dropH) delete next.h
      delete next.__dropW; delete next.__dropH
      var r = U.setProp(blocks[bi].json, path, 'pin', next)
      if (!r.ok) { setWriteError(r.error); return false }
      // B-14：拖动/拉伸松手写回也走结构化入口（失败 → 画布顶部红字 ✓ 不是悄悄回弹）
      var nextMd = replaceBlockSafe(mdAt(di), bi, r.json)
      if (nextMd == null) return false
      // ★ P0-3：拖动/拉伸松手也入撤销栈；这一处不自行 renderAll（onDragUp 统一重绘）
      commitIn(di, nextMd, { render: false })
      return true
    }
    function onDragDown(e) {
      // ⚠️ 手柄按下时不要走这里 ✗ 否则冒泡到画布的监听会把 drag 重置成"移动"，
      //   结果拖手柄等于拖元素（高度不变）✓ 这就是"Shift 能拉、手柄不能拉"的原因
      var isOnHandle = false
      try {
        var ht = e.target
        isOnHandle = !!(ht && ht.closest && (ht.closest('[data-ui-handle]') || ht.getAttribute('data-ui-handle')))
      } catch (_) {}
      if (isOnHandle) return
      if (e.button !== 0) return
      var t = e.target
      var path = null
      while (t && t !== stage) {
        if (t.getAttribute && t.getAttribute('data-ui-path')) { path = t.getAttribute('data-ui-path'); break }
        t = t.parentNode
      }
      if (!path) return
      var U = UI()
      // 2026-11-24：先确定这块属于哪篇 —— 从卡片上的 data-uiv-doc 读，不能用"当前文档"✗
      var di = -1
      try {
        var t2 = e.target
        while (t2 && t2 !== stage) {
          if (t2.getAttribute && t2.getAttribute('data-uiv-doc') != null) { di = Number(t2.getAttribute('data-uiv-doc')); break }
          t2 = t2.parentNode
        }
      } catch (_) {}
      if (!(di >= 0) || !docAt(di)) return
      var blocks = U.scanUiBlocks(mdAt(di))
      var bi = -1, spec = null
      for (var i = 0; i < blocks.length; i++) {
        if (!blocks[i].error && String(path).indexOf(blocks[i].screen + '.') === 0) {
          bi = i; spec = U.parseSpec(blocks[i].json).spec; break
        }
      }
      if (bi < 0) return
      var p = pinOf(spec, path)
      if (!p) return                       // 没有自由定位 → 不拖（仍是点选 ✓）
      try { e.preventDefault(); e.stopPropagation() } catch (_) {}
      // __DRAG_LOCAL__ 拖动中只改本地样式，松手才落盘 ✓
      // ★ P1-3：缩放稿里的拖动位移要除以 scale，视觉位移才等于鼠标位移（手柄不错位）
      var scale = 1
      try {
        var cardEl = t.closest ? t.closest('.uiv-card') : null
        if (cardEl) { var sv = parseFloat(cardEl.getAttribute('data-ui-scale')); if (sv > 0) scale = sv }
      } catch (_) {}
      var elHit = t
      var wrapEl = elHit.closest ? (elHit.closest('[data-ui-free]') || elHit) : elHit
      var mode = e.shiftKey ? 'resize' : 'move'   // Shift+拖动 = 缩放 ✓
      drag = { path: path, bi: bi, docIdx: di, blocks: blocks, x0: e.clientX, y0: e.clientY, mode: mode,
        el: wrapEl, accX: 0, accY: 0, axis: (mode === 'resize' ? 'xy' : null), scale: scale,
        pin: Object.assign({}, p.pin), node: p.node }
      document.body.style.cursor = 'move'
    }
    function onDragMove(e) {
      if (!drag) return
      var ax = String(drag.axis || 'xy')
      var sc = drag.scale > 0 ? drag.scale : 1
      var dx = (e.clientX - drag.x0) / sc, dy = (e.clientY - drag.y0) / sc
      drag.accX += dx; drag.accY += dy
      drag.x0 = e.clientX; drag.y0 = e.clientY
      // 拖动中：只改样式（视觉即时 ✓ 无写盘 ✓ 无请求 ✓）
      var el = drag.el
      if (el && el.style) {
        if (drag.mode === 'resize') {
          var baseW = parseFloat(el.style.width) || el.offsetWidth || 120
          var baseH = parseFloat(el.style.height) || el.offsetHeight || 40
          if (ax.indexOf('x') >= 0) el.style.width = Math.max(8, baseW + dx) + 'px'
          if (ax.indexOf('y') >= 0) el.style.height = Math.max(8, baseH + dy) + 'px'
        } else {
          var curL = parseFloat(el.style.left)
          var curT = parseFloat(el.style.top)
          if (!isNaN(curL)) el.style.left = (curL + dx) + 'px'
          if (!isNaN(curT)) el.style.top = (curT + dy) + 'px'
        }
      }
    }
    function onDragUp() {
      if (!drag) return
      var d = drag
      drag = null
      document.body.style.cursor = ''
      var p = d.pin
      var patch = {}
      if (d.mode === 'resize') {
        // 2026-11-07: handles resize width/height only (same math as Shift-drag, proven working)
        var axr = d.axis || 'xy'
        var bW = (p.w != null) ? p.w : ((d.el && d.el.offsetWidth) || 120)
        var bH = (p.h != null) ? p.h : ((d.el && d.el.offsetHeight) || 40)
        var parEl = (d.el && d.el.parentElement) || null
        patch.__alt = !!d.alt
        patch.__parW = (parEl && parEl.clientWidth) || 0
        patch.__parH = (parEl && parEl.clientHeight) || 0
        if (axr === 'rx') {
          patch.w = Math.min(2000, Math.max(8, Math.round(bW + d.accX)))
        } else if (axr === 'ry') {
          patch.h = Math.min(2000, Math.max(8, Math.round(bH + d.accY)))
        } else {
          patch.w = Math.min(2000, Math.max(8, Math.round(bW + d.accX)))
          patch.h = Math.min(2000, Math.max(8, Math.round(bH + d.accY)))
        }
      } else {
        if (p.cx != null) patch.cx = Math.round((p.cx || 0) + d.accX)
        else if (p.right != null && p.left == null) patch.right = Math.round(p.right - d.accX)
        else patch.left = Math.round((p.left || 0) + d.accX)
        if (p.cy != null) patch.cy = Math.round((p.cy || 0) + d.accY)
        else if (p.bottom != null && p.top == null) patch.bottom = Math.round(p.bottom - d.accY)
        else patch.top = Math.round((p.top || 0) + d.accY)
      }
      var blocks = UI().scanUiBlocks(mdAt(d.docIdx))
      applyPin(d.docIdx, blocks, d.bi, d.path, patch)
      // B-04（2026-11-21）：松手后 pin 变了下标，属性面板里的锚点数字还是旧的 ✗
      //   → 一并重刷属性栏（stage / layers 原来就刷 ✓）
      renderStage(); renderLayers(); renderCompose()
    }


    // ── 画布平移（第 8 轮补）────────────────────────────────────
    //   在空白处按住拖动 = 平移画布 ✓（拖元素是点选 ✗ 不做拖拽编辑 ✗）
    //   只认「按在舞台/并排容器本身上」的拖动 ✓ 点在卡片里是选元素 ✓ 不冲突
    var panning = false, panX = 0, panY = 0, panL = 0, panT = 0
    function isBlank(t) { return t === stage || (t && t.getAttribute && (t.getAttribute('data-ui-frame') || t.getAttribute('data-ui-screen'))) }
    var onDown = function (e) {
      if (e.button !== 0 && e.button !== 1) return
      if (!isBlank(e.target)) return
      panning = true; panX = e.clientX; panY = e.clientY
      panL = stage.scrollLeft; panT = stage.scrollTop
      stage.style.cursor = 'grabbing'
      try { e.preventDefault() } catch (_) {}
    }
    var onMove = function (e) {
      if (!panning) return
      stage.scrollLeft = panL - (e.clientX - panX)
      stage.scrollTop = panT - (e.clientY - panY)
    }
    var onUp = function () { if (panning) { panning = false; stage.style.cursor = '' } }
    try {
      stage.addEventListener('mousedown', function (e) { onDragDown(e); if (!drag) onDown(e) })
      winOn('mousemove', onDragMove)
      winOn('mouseup', onDragUp)
      winOn('mousemove', onMove)
      winOn('mouseup', onUp)
      winOn('mousemove', onGripMove)
      winOn('mouseup', onGripUp)
    } catch (_) {}

    renderAll()

    // ★ 布局完成后重算一次尺寸（首屏 clientWidth 不可信 ✗）
    //   2026-11-22 修：观察的是**容器 el**（isWide() 读的就是它），不是 stage。
    //   理由：stage 的尺寸是布局的**结果**（左右栏一开一合它就变），拿结果当输入会自我触发；
    //   而面板被拖宽/拖窄时 window 不一定发 resize，el 的尺寸一定变 → 只有它能真的跟上 ✗
    //   回调 = relayout()（先 applyFold 重算档位/列宽，再重绘画布）
    var ro = null
    try {
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(function () { relayout() })
        ro.observe(el)
      }
    } catch (_) {}
    try { requestAnimationFrame(relayout) } catch (_) {}

    return {
      refresh: function (nextDocs) {
        if (nextDocs) docs = nextDocs.slice()
        // 列表刷新 = 回到默认收起状态（不记忆 ✓）；撤销栈不跨刷新复用
        state.lFold = null; state.rFold = null; state.layers = false
        undoStack.length = 0; redoStack.length = 0
        clearDeleteToast()
        setWriteError('')
        // 2026-11-24：文档列表可能整批换掉（切项目/重命名/外部改动）→ 选中必须重新校验：
        //   越界归 0；原来选中的块在新列表里已经不存在 → 清掉选中（不能挂着指向别的篇 ✗）
        if (!docAt(state.pickDoc)) state.pickDoc = 0
        if (state.pickPath && !pickBlock()) {
          state.pickPath = ''
          state.pickScreen = ''
        }
        renderAll()
      },
      // 对外入口（客户端/测试可直接调；表头按钮与 Ctrl+Z 走的是同一组函数）
      undo: undo,
      redo: redo,
      canUndo: function () { return undoStack.length > 0 },
      canRedo: function () { return redoStack.length > 0 },
      destroy: function () {
        destroyed = true
        clearDeleteToast()
        clearNotice()
        try { if (ro) ro.disconnect() } catch (_) {}
        // B-05：拖动（mousemove/mouseup）、Ctrl+S、resize 全在这一组里
        winOffAll()
        el.innerHTML = ''
      }
    }
  }

  // ── 实时数据源（2026-11-03）：直接用现成的 /api/canvas/* ✓ 不新建通道 ──
  //   list  → 有哪些画布（.md 都是话布 ✓）
  //   read  → 取正文（含版本号，写回时要带 knownVer 防覆盖 ✓）
  //   write → 保存（冲突时把服务端最新版本号带回来 ✓ 不静默覆盖 ✗）
  function sidQ() {
    try {
      var sid = String(window.__ccvSid || '')
      return sid ? ('&sid=' + encodeURIComponent(sid)) : ''
    } catch (_) { return '' }
  }

  function liveSource(opts) {
    var cache = {}   // 目录接口带回来的正文（id → md）✓
    var docs = []
    return {
      docs: function () { return docs },
      // 2026-11-06：列表改成宿主扫目录（/api/canvas/list 只含被打开过的文件，实测 0 条）
      list: function () {
        return fetch('/api/canvas/ui/docs', { cache: 'no-store' })
          .then(function (r) { return r.json() })
          .then(function (d) {
            var arr = (d && d.docs) || []
            cache = {}
            docs = arr.map(function (x) {
              var id = x.name || x.title || ('doc' + Object.keys(cache).length)
              cache[id] = String(x.md || '')
              // B-08：把服务端指纹一并带出去（客户端首屏就用它当 baseRev ✓）
              return { id: id, path: id, title: x.title || x.name || id, md: cache[id], rev: x.rev }
            })
            return docs
          })
      }
      // 2026-11-20 解耦：read / write 已删除（它们打的是**文档侧**的 /api/canvas/read|write ✗）
      //   文档侧 /write 现在要求真实画布 id，传文件名必然 400 ✓ 留着只会误导
      //   UI 话布的读写一律走自己的 /api/canvas/ui/docs 与 /api/canvas/ui/save ✓
    }
  }

  var API = { version: 1, mount: mount, liveSource: liveSource }
  try { if (typeof window !== 'undefined') window.__ccvUiView = API } catch (_) {}
  // 版本号：客户端用它判断"浏览器拿到的是不是最新视图代码"（2026-11-22）
  try { API.VIEW_VERSION = 'v11-22-rewrite' } catch (_) {}
  try { if (typeof window === 'object' && window) window.__ccvUiViewVersion = "v11-22-rewrite" } catch (_) {}
  try { if (typeof module === 'object' && module.exports) module.exports = API } catch (_) {}
})()
