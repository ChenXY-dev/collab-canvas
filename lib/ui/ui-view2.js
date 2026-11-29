// ══════════════════════════════════════════════════════════════════════
// UI 话布 v2 · 新视图（原生 DOM，无框架、无依赖）
//
// 定位：只服务 v2 数据模型（一项目一目录、一页一 JSON），界面只两层：项目 → 页面。
//   · 三栏：左（页面列表 + 图层树）/ 中（画布）/ 右（属性分组）
//   · 渲染**复用** lib/ui/ui-canvas.js 的 renderScreen（不重写渲染器）：
//     整屏渲染 → 按 data-ui-path 命中 → 用同一套几何量出选中框 / 8 向手柄 / 吸附线
//   · 视图自己维护当前页的**编辑态**；所有改动只通过回调交出去，**不写盘、不保存**
//
// 对外（客户端照抄这一段）：
//   window.__ccvUi2 = {
//     mount(el, opts) → handle        // handle = { refresh(nextPage), destroy(), getPage(), setZoom(v),
//                                     //            setSaveState(state, title), closeMenus(), version }
//     refresh(nextPage)               // 刷新**当前挂载实例**（保存回包 / 外部改动）；未挂载返回 false
//     destroy()
//     VIEW2_VERSION                   // 'v2-2026-11-30'
//   }
//   opts = {
//     project: { name, size:[w,h], platform },
//     pages:   [{ id, name, size, platform, paper }],       // 按 order 排好
//     page:    { id, name, size, platform, paper, notes, root },
//     // 2026-11-30（B 档「交互面板」）：别的页面的整页 spec（只要 root，可带 id/name）。
//     //   视图不联网（铁律），拿不到别的页 spec 就只能列当前页 —— 所以这里可选地喂进来；
//     //   没给也不报错，面板会按「视图见过的页面」列（挂载页 + 每次 refresh 见到的页）。
//     pageSpecs: { 'p-b': { id:'p-b', name:'详情页', root: {...} } },
//     // 2026-11-28（计划 C「一排 + 图标化」）：表头最左侧留 .ccv2-projslot 空槽，
//     //   chrome 建好后调用 renderProjectBar(slotEl)，客户端把项目选择器 DOM 画进去。
//     //   不给就回落到视图自己的「项目名 · N 个页面」文字。
//     renderProjectBar: function (slotEl) {},
//     callbacks: { onPatch, onReplace, onNavigate, onCreatePage, onRenamePage,
//                  onDeletePage, onReorderPages, onExport, onDirtyChange,
//                  onDuplicatePage(pageId),                    // 左栏页面行「⧉」→ 请求复制整页
//                  onMenuOpen(kind) }                          // 视图开了浮层（export/zoom/actions）→ 客户端收起自己的 ⋯ 菜单
//   }
//
// 表头（一整排，高 42px）：
//   [客户端项目选择器槽] │ ＋页面 │ ⇩导出 │ ↶ ↷ │ ●保存 │ …… │ 页面小字 · [⇄ 交互] [▶ 预览] [71% ▾]
//   · 2026-11-29（方案 A）：「▶ 预览」进运行态 —— 按钮按 on.click 的动作执行、
//     开关可切、输入框可打字，**只改本地预览态**（不发 onPatch、不写盘）；
//     Esc 或再点「■ 退出预览」退出，页面数据零改动，右栏显示一条预览提示。
//   · 2026-11-30（方案 B）：
//       on.click 认五种动作：go:页面名 / back: / toggle:目标 / show:目标 / hide:目标
//       目标 = 元素 id（c1）或相对路径（root.children[1]）；解析容忍首尾空格，
//       不认识的动作 → console.warn + 原地闪一下（不假装有效）。
//       显隐只加 data-preview-hidden="1"（+ display:none），**不改 spec**，退出预览全还原；
//       back: 用预览历史栈（进预览清空，每次 go: 成功 push 当前页），栈空则忽略 + 闪光提示。
//     · 表头「⇄ 交互」：浮层面板把项目里所有动作列成行
//       「页面名 · 控件名（类型） → 跳到「X」/ 返回 / 显示 / 隐藏 / 切换」；
//       编辑态点一行 = 切到该页并选中那个元素；预览态点一行 = 视作按下那个控件。
//       与导出菜单 / 缩放下拉 / 客户端项目 ⋯ 菜单互斥（开一个收其它）。
//   · 导出菜单 / 缩放下拉 / 交互面板互斥，点别处与 Esc 收起（destroy 摘掉 document 监听）
//   · 保存状态是一个小圆点：data-state = saved / dirty / saving / error / conflict
//   · 响应式：<900px 隐藏页面小字；<700px 缩放收成图标（菜单不变）
//
// 交出去的两种形态（客户端只认这两种）：
//   ① onPatch(ops)    ops = [{ path:'root.children[2].text', value:'保存' }, …]
//                     path 用 v2 的节点路径：root.children[i] / root.children[i].children[j] / root.children[i].template
//                     value 为 null = **删掉该字段**（回到默认）；pin 整对象写入
//   ② onReplace(spec) 整页替换：增删节点、复制、改页面尺寸/平台/纸面、结构步的撤销
//
// 铁律：本文件不改渲染器、不发起网络请求、不落盘。
// ══════════════════════════════════════════════════════════════════════
;(function () {
  'use strict'

  // 视图版本：v2-2026-11-28 → v2-2026-11-29（表头加「▶ 预览」运行态）
  //           → v2-2026-11-30（B 档：back/toggle/show/hide 动作 + 表头「⇄ 交互」面板）
  var VIEW2_VERSION = 'v2-2026-11-30'
  var STYLE_ID = 'ccv2-style'

  // 控件中文名（图层树徽标用；与渲染器的 TYPE_LABEL 同源）
  var TYPE_LABEL = {
    col: '容器', row: '横向容器', card: '卡片', list: '列表', text: '文字',
    button: '按钮', input: '输入', image: '图片', icon: '图标', divider: '分割线',
    switch: '开关', badge: '徽标', avatar: '头像'
  }

  // 2026-11-30（B 档）：只有这三种控件天然有 on 字段 —— 右栏「交互」组给动作提示时按它判断
  var ON_TYPES = { button: 1, switch: 1, input: 1 }

  // 预览态动作说明（交互面板与右栏提示共用一套措辞）
  var ACTION_HELP = '可用：go:页面名 / back: / toggle:元素id / show:元素id / hide:元素id'

  // 字段 → 属性分组（字段清单本身仍由 ui-canvas 的 fieldsFor 给，不另写一份白名单）
  var GROUP_OF = {
    bg: 'appearance', radius: 'appearance', color: 'appearance', size: 'appearance',
    weight: 'appearance', role: 'appearance', variant: 'appearance', full: 'appearance',
    align: 'appearance', justify: 'appearance', wrap: 'appearance', gap: 'appearance',
    pad: 'appearance', flex: 'appearance', inset: 'appearance', ratio: 'appearance',
    text: 'content', label: 'content', hint: 'content', value: 'content', src: 'content',
    alt: 'content', name: 'content', items: 'content', template: 'content',
    times: 'content', multiline: 'content', secure: 'content',
    on: 'interaction', disabled: 'interaction', hidden: 'interaction'
  }

  var CB_NAMES = ['onPatch', 'onReplace', 'onNavigate', 'onCreatePage', 'onRenamePage',
    'onDeletePage', 'onReorderPages', 'onExport', 'onDirtyChange', 'onDuplicatePage', 'onMenuOpen']

  var PIN_MIN = 8          // pin 尺寸下限（px）
  var SNAP_PX = 6          // 吸附阈值（屏幕像素；换算到页面坐标要除以缩放）
  var MIN_UNDO = 80        // 本地操作栈上限

  // 单实例：一个容器只挂一个视图；mount 会先 destroy 掉上一个
  var S = null

  function W() { return typeof window !== 'undefined' ? window : null }
  function D() { return typeof document !== 'undefined' ? document : null }

  function noop() {}

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  }

  function clone(v) {
    if (v === undefined) return undefined
    try { return JSON.parse(JSON.stringify(v)) } catch (_) { return v }
  }

  function same(a, b) {
    try { return JSON.stringify(a) === JSON.stringify(b) } catch (_) { return a === b }
  }

  function round1(v) {
    var n = Number(v)
    if (!isFinite(n)) return 0
    return Math.round(n * 10) / 10
  }

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v) }

  function px(v) { return (Math.round(Number(v) * 100) / 100) + 'px' }

  // 渲染器：优先用宿主页面上已加载的 window.__ccvUi，其次按同目录 require（Node 测试用）
  function UI() {
    var w = W()
    if (w && w.__ccvUi) return w.__ccvUi
    try {
      if (typeof require === 'function') return require('./ui-canvas.js')
    } catch (_) {}
    return null
  }

  function isDark() {
    var d = D()
    if (!d || !d.body) return false
    try {
      if (d.body.getAttribute && d.body.getAttribute('data-ds-dark-theme') != null) return true
      if (d.body.hasAttribute && d.body.hasAttribute('data-ds-dark-theme')) return true
    } catch (_) {}
    return false
  }

  // ── DOM 小工具 ──────────────────────────────────────────────────────
  function h(tag, attrs, text) {
    var d = D()
    var el = d.createElement(tag)
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue
        var v = attrs[k]
        if (v == null || v === false) continue
        if (k === 'style') el.style.cssText = String(v)
        else if (k === 'text') el.textContent = String(v)
        else el.setAttribute(k, String(v))
      }
    }
    if (text != null) el.textContent = String(text)
    return el
  }

  function on(target, type, fn) {
    if (!target || !target.addEventListener) return
    target.addEventListener(type, fn)
    if (S) {
      S.fix.push(function () {
        try { target.removeEventListener(type, fn) } catch (_) {}
      })
    }
  }

  // ══════════════════════════════════════════════════════════════════════
  // 样式：只用真实 DSH token（--dsw-alias-*），纸面是「固定浅色孤岛」
  //   · 深色主题由 DSH 的 body[data-ds-dark-theme] 决定；token 自动换值
  //   · 画布纸面永远按页面自己的 paper 显示（不跟界面主题走），
  //     所以在纸面作用域里把 token 覆盖成纸面自己的取值（浅色 / 深色），
  //     这样控件配色与纸面始终一致、对比度有保证
  // ══════════════════════════════════════════════════════════════════════
  var CSS = [
    '.ccv2{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;',
    'background:var(--dsw-alias-bg-base,#ffffff);color:var(--dsw-alias-label-primary,#1c1f23);',
    'font:13px/1.5 -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;',
    '--ccv2-rail-l:224px;--ccv2-rail-r:288px;',
    '--ccv2-line:var(--dsw-alias-border-l1,#e3e6ea);--ccv2-line2:var(--dsw-alias-border-l2,#dfe2e7);',
    '--ccv2-surface:var(--dsw-alias-bg-layer-1,#f7f8fa);--ccv2-surface2:var(--dsw-alias-bg-layer-2,#eef1f5);',
    '--ccv2-text2:var(--dsw-alias-label-secondary,#52575e);',
    '--ccv2-hover:var(--dsw-alias-interactive-bg-hover,rgba(47,111,237,.08));',
    '--ccv2-accent:var(--dsw-alias-brand-primary,#2f6fed);',
    '--ccv2-danger:var(--dsw-alias-state-error-primary,#d92d20);',
    '--ccv2-ok:var(--dsw-alias-state-success-primary,#1a7f37);',
    '--ccv2-warn:var(--dsw-alias-state-warning-primary,#b54708)}',
    'body[data-ds-dark-theme] .ccv2{background:var(--dsw-alias-bg-base,#15181d);color:var(--dsw-alias-label-primary,#f2f4f7);',
    '--ccv2-line:var(--dsw-alias-border-l1,#333a42);--ccv2-line2:var(--dsw-alias-border-l2,#3a424b);',
    '--ccv2-surface:var(--dsw-alias-bg-layer-1,#1c2026);--ccv2-surface2:var(--dsw-alias-bg-layer-2,#242a31);',
    '--ccv2-text2:var(--dsw-alias-label-secondary,#aab2bb);',
    '--ccv2-hover:var(--dsw-alias-interactive-bg-hover,rgba(106,161,255,.14));',
    '--ccv2-accent:var(--dsw-alias-brand-primary,#6aa1ff);',
    '--ccv2-danger:var(--dsw-alias-state-error-primary,#ff6b6b);',
    '--ccv2-ok:var(--dsw-alias-state-success-primary,#4ac26b);',
    '--ccv2-warn:var(--dsw-alias-state-warning-primary,#f7b955)}',

    // 2026-11-28（主人选 C）：顶栏只剩一排，高 42px；左侧是客户端项目选择器槽
    '.ccv2-head{display:flex;align-items:center;gap:8px;flex:0 0 auto;height:42px;padding:0 12px;',
    'border-bottom:1px solid var(--ccv2-line);background:var(--ccv2-surface);box-sizing:border-box;',
    'flex-wrap:nowrap;position:relative;z-index:20}',
    '.ccv2-projslot{display:flex;align-items:center;gap:6px;min-width:0;flex:0 1 auto;position:relative}',
    '.ccv2-projslot select{min-width:0;max-width:190px}',
    '.ccv2-title{display:flex;align-items:baseline;gap:8px;min-width:0}',
    '.ccv2-proj{font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ccv2-count{font-size:12px;color:var(--ccv2-text2);white-space:nowrap}',
    '.ccv2-sep{width:1px;height:18px;background:var(--ccv2-line);flex:0 0 auto;margin:0 2px}',
    '.ccv2-actions{display:flex;align-items:center;gap:6px;flex:0 0 auto}',
    '.ccv2-hright{margin-left:auto;display:flex;align-items:center;gap:8px;min-width:0}',
    '.ccv2-btn{appearance:none;border:1px solid var(--ccv2-line2);background:var(--ccv2-surface2);',
    'color:inherit;border-radius:6px;padding:4px 9px;font:inherit;font-size:12px;line-height:1.3;cursor:pointer;box-sizing:border-box;flex:0 0 auto}',
    '.ccv2-btn:hover:not(:disabled){background:var(--ccv2-hover)}',
    '.ccv2-btn:disabled{opacity:.45;cursor:default}',
    '.ccv2-btn.p{background:var(--ccv2-accent);border-color:transparent;font-weight:600;',
    'color:var(--dsw-alias-label-primary-foreground,#ffffff)}',
    '.ccv2-iconbtn{appearance:none;border:1px solid transparent;background:transparent;color:inherit;',
    'width:28px;height:28px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;',
    'font:inherit;font-size:15px;line-height:1;padding:0;cursor:pointer;box-sizing:border-box;flex:0 0 auto}',
    '.ccv2-iconbtn:hover:not(:disabled){background:var(--ccv2-hover);border-color:var(--ccv2-line2)}',
    '.ccv2-iconbtn:disabled{opacity:.38;cursor:default}',
    '.ccv2-iconbtn[aria-expanded="true"]{background:var(--ccv2-surface2);border-color:var(--ccv2-line2)}',
    '.ccv2-menuwrap{position:relative;display:inline-flex;flex:0 0 auto}',
    '.ccv2-menu{position:absolute;left:0;top:calc(100% + 6px);z-index:40;min-width:132px;',
    'background:var(--ccv2-surface);border:1px solid var(--ccv2-line2);border-radius:8px;padding:4px;',
    'box-shadow:0 10px 28px rgba(16,24,40,.18);display:flex;flex-direction:column;gap:2px}',
    '.ccv2-menu[hidden]{display:none}',
    '.ccv2-menuit{appearance:none;border:0;background:transparent;color:inherit;font:inherit;font-size:12px;',
    'text-align:left;padding:6px 9px;border-radius:6px;cursor:pointer;white-space:nowrap}',
    '.ccv2-menuit:hover{background:var(--ccv2-hover)}',
    '.ccv2-save{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;',
    'border-radius:999px;border:1px solid var(--ccv2-line2);background:transparent;flex:0 0 auto;position:relative}',
    '.ccv2-save .ccv2-dot{width:7px;height:7px;border-radius:50%;background:var(--ccv2-ok)}',
    '.ccv2-save[data-state="dirty"] .ccv2-dot{background:var(--ccv2-warn)}',
    '.ccv2-save[data-state="saving"] .ccv2-dot{background:var(--ccv2-accent);animation:ccv2-pulse 1s ease-in-out infinite}',
    '.ccv2-save[data-state="error"] .ccv2-dot,.ccv2-save[data-state="conflict"] .ccv2-dot{background:var(--ccv2-danger)}',
    '@keyframes ccv2-pulse{0%,100%{opacity:1}50%{opacity:.35}}',
    '.ccv2-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;',
    'clip:rect(0 0 0 0);white-space:nowrap;border:0}',

    '.ccv2-body{flex:1 1 auto;display:grid;grid-template-columns:var(--ccv2-rail-l) minmax(0,1fr) var(--ccv2-rail-r);min-height:0}',
    '@media (max-width:1100px){.ccv2{--ccv2-rail-l:184px;--ccv2-rail-r:252px}}',
    '@media (max-width:780px){.ccv2{--ccv2-rail-l:156px;--ccv2-rail-r:216px}.ccv2-stage{padding:12px}}',

    '.ccv2-left,.ccv2-right{display:flex;flex-direction:column;min-height:0;background:var(--ccv2-surface);overflow:auto}',
    '.ccv2-left{border-right:1px solid var(--ccv2-line)}',
    '.ccv2-right{border-left:1px solid var(--ccv2-line)}',
    '.ccv2-sec{flex:0 0 auto;padding:7px 0 9px;border-bottom:1px solid var(--ccv2-line)}',
    '.ccv2-sec:last-child{border-bottom:0;flex:1 1 auto;min-height:0;display:flex;flex-direction:column;padding-bottom:0}',
    '.ccv2-sec-h{display:flex;align-items:center;gap:6px;padding:2px 12px 6px;font-size:11px;',
    'font-weight:600;letter-spacing:.04em;color:var(--ccv2-text2)}',
    '.ccv2-sec-h[data-ccv2-sec]{cursor:pointer}',
    '.ccv2-sec-h[data-ccv2-sec]:hover{color:var(--ccv2-accent)}',
    '.ccv2-pages{padding:0 6px;display:flex;flex-direction:column;gap:2px;max-height:38vh;overflow:auto}',
    '.ccv2-page{display:flex;align-items:center;gap:6px;padding:5px 8px;border-radius:6px;',
    'cursor:pointer;color:inherit;box-sizing:border-box;min-width:0}',
    '.ccv2-page:hover{background:var(--ccv2-hover)}',
    '.ccv2-page.is-active{background:var(--ccv2-surface2);box-shadow:inset 2px 0 0 var(--ccv2-accent);font-weight:600}',
    '.ccv2-page-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.ccv2-page-ops{display:none;gap:2px;flex:0 0 auto}',
    '.ccv2-page:hover .ccv2-page-ops,.ccv2-page.is-active .ccv2-page-ops{display:flex}',
    '.ccv2-ico{appearance:none;border:0;background:transparent;color:var(--ccv2-text2);',
    'font:inherit;font-size:12px;line-height:1;padding:3px 4px;border-radius:4px;cursor:pointer}',
    '.ccv2-ico:hover{background:var(--ccv2-hover);color:var(--ccv2-accent)}',
    '.ccv2-ico.danger:hover{color:var(--ccv2-danger)}',
    '.ccv2-confirm{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--ccv2-danger);padding:2px 8px 4px}',
    '.ccv2-confirm .ccv2-btn{padding:2px 6px;font-size:11px}',
    '.ccv2-layers{flex:1 1 auto;min-height:0;overflow:auto;padding:0 6px 10px}',
    '.ccv2-lrow{display:flex;align-items:center;gap:6px;padding:3px 8px;border-radius:6px;',
    'cursor:pointer;color:inherit;font-size:12px;white-space:nowrap;box-sizing:border-box;overflow:hidden}',
    '.ccv2-lrow:hover{background:var(--ccv2-hover)}',
    '.ccv2-lrow.is-on{background:var(--ccv2-surface2);font-weight:600;box-shadow:inset 2px 0 0 var(--ccv2-accent)}',
    '.ccv2-ltype{flex:0 0 auto;font-size:10px;color:var(--ccv2-text2);border:1px solid var(--ccv2-line2);',
    'border-radius:4px;padding:0 3px;line-height:1.5}',
    '.ccv2-lname{min-width:0;overflow:hidden;text-overflow:ellipsis}',

    '.ccv2-center{display:flex;flex-direction:column;min-width:0;min-height:0;background:var(--ccv2-surface)}',
    // 缩放控件搬进表头右侧（原来那一整排 .ccv2-zoombar 删掉，画布多出 34px）
    '.ccv2-zoomwrap{position:relative;display:inline-flex;flex:0 0 auto}',
    '.ccv2-zoom{appearance:none;border:1px solid var(--ccv2-line2);background:var(--ccv2-surface);color:inherit;',
    'font:inherit;font-size:12px;padding:3px 8px;border-radius:6px;cursor:pointer;font-variant-numeric:tabular-nums;',
    'min-width:58px;text-align:left;display:inline-flex;align-items:center;gap:4px;box-sizing:border-box}',
    '.ccv2-zoom:hover{background:var(--ccv2-hover)}',
    '.ccv2-zoom[aria-expanded="true"]{background:var(--ccv2-surface2)}',
    '.ccv2-zoom-ico{display:none}',
    // 比例清单收进下拉（主人：原来的 4 个按钮 + 适应宽度太占位置）
    '.ccv2-zoommenu{position:absolute;right:0;top:calc(100% + 6px);z-index:40;min-width:104px;',
    'background:var(--ccv2-surface);border:1px solid var(--ccv2-line2);border-radius:8px;padding:4px;',
    'box-shadow:0 8px 24px rgba(16,24,40,.18);display:flex;flex-direction:column;gap:2px}',
    '.ccv2-zoommenu[hidden]{display:none}',
    '.ccv2-zoomit{appearance:none;border:0;background:transparent;color:inherit;font:inherit;font-size:12px;',
    'text-align:left;padding:5px 8px;border-radius:6px;cursor:pointer;white-space:nowrap}',
    '.ccv2-zoomit:hover{background:var(--ccv2-hover)}',
    '.ccv2-zoomit[aria-pressed="true"]{background:var(--ccv2-surface2);font-weight:600}',
    '.ccv2-cap{font-size:11.5px;color:var(--ccv2-text2);white-space:nowrap;overflow:hidden;',
    'text-overflow:ellipsis;min-width:0}',
    // 2026-11-29（方案 A）：「▶ 预览」在表头右侧、缩放下拉左边；预览态高亮
    '.ccv2-previewbtn{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}',
    '.ccv2-previewbtn[aria-pressed="true"]{background:var(--ccv2-accent);border-color:transparent;',
    'color:var(--dsw-alias-label-primary-foreground,#ffffff);font-weight:600}',
    // 2026-11-30（方案 B）：「⇄ 交互」按钮 + 浮层动作面板（预览按钮左边）
    '.ccv2-actionswrap{position:relative;display:inline-flex;flex:0 0 auto}',
    '.ccv2-actionsbtn{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}',
    '.ccv2-actionsbtn[aria-pressed="true"]{background:var(--ccv2-surface2);border-color:var(--ccv2-accent);font-weight:600}',
    '.ccv2-actpanel{position:absolute;right:0;top:calc(100% + 6px);z-index:60;width:360px;max-height:420px;',
    'overflow:auto;box-sizing:border-box;background:var(--ccv2-surface);border:1px solid var(--ccv2-line2);',
    'border-radius:10px;padding:6px;box-shadow:0 12px 32px rgba(16,24,40,.22);',
    'display:flex;flex-direction:column;gap:2px;text-align:left}',
    '.ccv2-actpanel[hidden]{display:none}',
    '.ccv2-actpanel-h{display:flex;align-items:baseline;gap:6px;padding:4px 8px 6px;font-size:11px;',
    'font-weight:600;letter-spacing:.04em;color:var(--ccv2-text2)}',
    '.ccv2-actpanel-n{margin-left:auto;font-weight:400;font-variant-numeric:tabular-nums}',
    '.ccv2-actrow{appearance:none;border:0;background:transparent;color:inherit;font:inherit;font-size:12px;',
    'text-align:left;padding:6px 8px;border-radius:6px;cursor:pointer;display:flex;align-items:baseline;',
    'gap:6px;width:100%;box-sizing:border-box;min-width:0}',
    '.ccv2-actrow:hover{background:var(--ccv2-hover)}',
    '.ccv2-actrow.is-cur{box-shadow:inset 2px 0 0 var(--ccv2-accent)}',
    '.ccv2-actfrom{color:var(--ccv2-text2);flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.ccv2-actarrow{color:var(--ccv2-text2);flex:0 0 auto}',
    '.ccv2-actdesc{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}',
    '.ccv2-actrow.is-bad .ccv2-actdesc{color:var(--ccv2-danger)}',
    '.ccv2-actempty{padding:14px 12px;color:var(--ccv2-text2);font-size:12px;line-height:1.7}',
    // 预览态本地显隐：只加 data-preview-hidden（退出预览重绘即消失，不写 spec）
    '.ccv2-frame [data-preview-hidden="1"]{display:none!important}',
    // 预览态：不显示编辑用的 hover 虚线 / 选中框 / 手柄 / 尺寸标注；交互元素给 pointer
    '.ccv2[data-preview="1"] .ccv2-frame [data-ui-path]:hover{outline:none}',
    '.ccv2[data-preview="1"] .ccv2-overlay{display:none}',
    '.ccv2[data-preview="1"] .ccv2-lrow{cursor:default}',
    '.ccv2[data-preview="1"] .ccv2-frame [data-go],.ccv2[data-preview="1"] .ccv2-frame [data-ui-type="button"],',
    '.ccv2[data-preview="1"] .ccv2-frame [data-ui-type="switch"],.ccv2[data-preview="1"] .ccv2-frame [data-ui-type="input"]{cursor:pointer}',
    '.ccv2[data-preview="1"] .ccv2-frame [data-ui-type="input"] > div[contenteditable="true"]{cursor:text;',
    'outline:1px solid var(--ccv2-accent);outline-offset:-1px;border-radius:8px}',
    // 按钮 on:go 的目标页找不到：原地闪一下（不假装跳页）
    '@keyframes ccv2-nogo{0%,100%{transform:translateX(0)}25%{transform:translateX(-4px)}75%{transform:translateX(4px)}}',
    '.ccv2-nogo{animation:ccv2-nogo .26s ease-in-out 2}',
    // 响应式：700–900 隐藏页面小字；<700 缩放收成图标（点开还是同一份菜单）
    '@media (max-width:900px){.ccv2-cap{display:none}}',
    '@media (max-width:699px){.ccv2-zoom{min-width:0;padding:3px 7px}.ccv2-zoom-label{display:none}',
    '.ccv2-zoom-ico{display:inline}}',
    '@media (max-width:780px){.ccv2-projslot select{max-width:120px}.ccv2-sep{display:none}}',
    '.ccv2-stage{flex:1 1 auto;min-height:0;overflow:auto;padding:22px;display:flex;align-items:flex-start;',
    'justify-content:center;background:var(--ccv2-surface2)}',
    '.ccv2-paper{position:relative;flex:0 0 auto;border-radius:8px;background:#ffffff;',
    'box-shadow:0 2px 16px rgba(16,24,40,.18);',
    '--ccv2-accent:var(--dsw-alias-brand-primary,#2f6fed);',
    '--ccv2-danger:var(--dsw-alias-state-error-primary,#d92d20)}',
    '.ccv2-paper[data-paper="light"]{',
    '--dsw-alias-bg-layer-0:#ffffff;--dsw-alias-bg-layer-1:#f7f8fa;--dsw-alias-bg-layer-2:#eef1f5;',
    '--dsw-alias-label-primary:#1c1f23;--dsw-alias-label-secondary:#52575e;--dsw-alias-label-tertiary:#6b7178;',
    '--dsw-alias-label-primary-foreground:#ffffff;',
    '--dsw-alias-border-l1:#e3e6ea;--dsw-alias-border-l2:#dfe2e7;',
    '--dsw-alias-brand-primary:#2f6fed;--dsw-alias-state-error-primary:#d92d20;',
    '--dsw-alias-interactive-bg-hover:rgba(47,111,237,.09);',
    'background:#ffffff}',
    '.ccv2-paper[data-paper="dark"]{',
    '--dsw-alias-bg-layer-0:#16181d;--dsw-alias-bg-layer-1:#1e2128;--dsw-alias-bg-layer-2:#262b33;',
    '--dsw-alias-label-primary:#f2f4f7;--dsw-alias-label-secondary:#c3c9d1;--dsw-alias-label-tertiary:#98a1ab;',
    '--dsw-alias-label-primary-foreground:#16181d;',
    '--dsw-alias-border-l1:#2c323a;--dsw-alias-border-l2:#343b44;',
    '--dsw-alias-brand-primary:#6aa1ff;--dsw-alias-state-error-primary:#ff6b6b;',
    '--dsw-alias-interactive-bg-hover:rgba(106,161,255,.16);',
    'background:#16181d}',
    '.ccv2-frame{position:relative;overflow:hidden;border-radius:8px}',
    '.ccv2-frame [data-ui-path]:hover{outline:1px dashed var(--ccv2-accent);outline-offset:1px}',
    '.ccv2-overlay{position:absolute;left:0;top:0;right:0;bottom:0;pointer-events:none;overflow:visible}',
    '.ccv2-sel{position:absolute;border:1px solid var(--ccv2-accent);background:transparent;',
    'pointer-events:none;box-sizing:border-box}',
    '.ccv2-sel.is-primary{box-shadow:0 0 0 1px rgba(47,111,237,.14)}',
    '.ccv2-h{position:absolute;width:7px;height:7px;background:var(--dsw-alias-bg-layer-0,#ffffff);',
    'border:1px solid var(--ccv2-accent);border-radius:2px;pointer-events:auto;box-sizing:border-box;z-index:3}',
    '.ccv2-size{position:absolute;',
    'background:var(--ccv2-accent);color:var(--dsw-alias-label-primary-foreground,#ffffff);',
    'font-size:11px;line-height:1.45;padding:0 5px;border-radius:3px;white-space:nowrap;pointer-events:none;z-index:4}',
    '.ccv2-snap{position:absolute;background:var(--ccv2-danger);pointer-events:none;opacity:.96;z-index:2}',
    '.ccv2-snap[data-axis="x"]{width:1px}',
    '.ccv2-snap[data-axis="y"]{height:1px}',
    '.ccv2-dist{position:absolute;background:var(--ccv2-danger);',
    'color:var(--dsw-alias-label-primary-foreground,#ffffff);',
    'font-size:10.5px;line-height:1.5;padding:0 4px;border-radius:3px;white-space:nowrap;',
    'pointer-events:none;z-index:5}',
    '.ccv2-edit{position:absolute;z-index:6;margin:0;padding:2px 4px;border:1px solid var(--ccv2-accent);',
    'border-radius:4px;background:var(--dsw-alias-bg-layer-0,#ffffff);',
    'color:var(--dsw-alias-label-primary,#1c1f23);font:inherit;resize:none;outline:none;',
    'box-sizing:border-box;pointer-events:auto;box-shadow:0 2px 10px rgba(16,24,40,.18)}',
    '.ccv2-err{margin:12px;padding:10px 12px;border:1px dashed var(--ccv2-danger);border-radius:8px;',
    'color:var(--ccv2-danger);font-size:12px}',

    '.ccv2-props{flex:1 1 auto;min-height:0;overflow:auto;padding:2px 0 24px}',
    '.ccv2-group{border-bottom:1px solid var(--ccv2-line);padding:8px 12px 10px}',
    '.ccv2-group:last-child{border-bottom:0}',
    '.ccv2-group-h{font-size:11px;font-weight:600;letter-spacing:.04em;color:var(--ccv2-text2);margin-bottom:6px}',
    '.ccv2-fld{display:grid;grid-template-columns:80px minmax(0,1fr);align-items:center;gap:8px;padding:2px 0}',
    '.ccv2-fld label{font-size:12px;color:var(--ccv2-text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ccv2-fld input,.ccv2-fld select,.ccv2-fld textarea{width:100%;box-sizing:border-box;font:inherit;font-size:12px;color:inherit;',
    'background:var(--ccv2-surface2);border:1px solid var(--ccv2-line2);border-radius:6px;padding:3px 6px;min-width:0}',
    '.ccv2-fld textarea{min-height:64px;resize:vertical;line-height:1.6}',
    '.ccv2-fld input:focus,.ccv2-fld select:focus,.ccv2-fld textarea:focus{outline:none;border-color:var(--ccv2-accent);',
    'box-shadow:0 0 0 2px var(--ccv2-hover)}',
    '.ccv2-fld input[type="checkbox"]{width:auto;justify-self:start;margin:0}',
    '.ccv2-empty{padding:18px 14px;color:var(--ccv2-text2);font-size:12px;line-height:1.8}',
    '.ccv2-hint{padding:4px 0 0;color:var(--ccv2-text2);font-size:11px;line-height:1.6}',
    '.ccv2-ro{font-size:12px;color:var(--ccv2-text2);overflow-wrap:anywhere}'
  ].join('\n')

  function ensureCss() {
    var d = D()
    if (!d || !d.head || !d.createElement) return
    try { if (d.getElementById && d.getElementById(STYLE_ID)) return } catch (_) {}
    var el = d.createElement('style')
    el.setAttribute('id', STYLE_ID)
    el.textContent = CSS
    try { d.head.appendChild(el) } catch (_) {}
  }

  // ══════════════════════════════════════════════════════════════════════
  // v2 路径：root / root.children[2] / root.children[2].children[1] / root.children[2].template
  // ══════════════════════════════════════════════════════════════════════
  function parsePath(p) {
    var out = []
    var parts = String(p == null ? '' : p).split('.')
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i]
      if (!part) continue
      var m = part.match(/^([^\[]+)\[(\d+)\]$/)
      if (m) { out.push(m[1]); out.push(Number(m[2])) }
      else out.push(part)
    }
    return out
  }

  function stringifyPath(segs) {
    var out = ''
    for (var i = 0; i < segs.length; i++) {
      if (typeof segs[i] === 'number') out += '[' + segs[i] + ']'
      else out += (out ? '.' : '') + segs[i]
    }
    return out
  }

  // 父节点路径：root.children[2] → root；root.children[1].children[0] → root.children[1]
  //   注意 children[2] 是「children + 下标」两段，不能只砍最后一段（否则得到 root.children）
  function parentPathOf(path) {
    var segs = parsePath(path)
    if (segs.length <= 1) return ''
    var out = segs.slice()
    if (typeof out[out.length - 1] === 'number') {
      out.pop()
      if (out.length > 1) out.pop()
    } else {
      out.pop()
    }
    return stringifyPath(out)
  }

  // 找出 v2 路径对应的节点（root 就是页面根容器；template 指列表模板）
  //   children[2] 先落到数组、再用数字下标取元素 —— 不能把数组当节点继续走
  function resolve(path) {
    var segs = parsePath(path)
    if (!segs.length || segs[0] !== 'root') return { ok: false }
    var cur = S.page.root
    for (var i = 1; i < segs.length; i++) {
      var s = segs[i]
      if (typeof s === 'number') {
        if (!Array.isArray(cur)) return { ok: false }
        cur = cur[s]
        if (cur == null || typeof cur !== 'object') return { ok: false }
      } else {
        if (cur == null || typeof cur !== 'object') return { ok: false }
        cur = cur[s]
        if (cur == null) return { ok: false }
      }
    }
    return { ok: true, node: cur }
  }

  function pathOfNode(target) {
    if (!S || !S.page) return ''
    if (target === S.page.root) return 'root'
    var found = ''
    function walk(node, base) {
      var kids = node.children || []
      for (var i = 0; i < kids.length; i++) {
        var c = kids[i]
        if (!c) continue
        var p = base + '.children[' + i + ']'
        if (c === target) { found = p; return true }
        if (walk(c, p)) return true
      }
      if (node.type === 'list' && node.template) {
        var tp = base + '.template'
        if (node.template === target) { found = tp; return true }
      }
      return false
    }
    walk(S.page.root, 'root')
    return found
  }

  // 读 / 写 op（value === null 表示删掉该字段）
  function readPath(path) {
    var segs = parsePath(path)
    var host = S.page
    for (var i = 0; i < segs.length; i++) {
      if (host == null) return undefined
      host = host[segs[i]]
    }
    return host
  }

  function applyOp(op) {
    if (!op || !op.path) return
    var segs = parsePath(op.path)
    if (!segs.length) return
    var host = S.page
    for (var i = 0; i < segs.length - 1; i++) {
      host = host == null ? null : host[segs[i]]
      if (host == null) return
    }
    var last = segs[segs.length - 1]
    if (op.value === null || op.value === undefined) {
      try { delete host[last] } catch (_) {}
    } else {
      host[last] = clone(op.value)
    }
  }

  // 给新节点补唯一 id（缺 id 的节点在 v2 里会按路径自动生成，这里先补上更稳）
  function idsInTree(root) {
    var seen = {}
    function walk(node) {
      if (!node || typeof node !== 'object') return
      if (node.id) seen[node.id] = 1
      var kids = node.children || []
      for (var i = 0; i < kids.length; i++) walk(kids[i])
      if (node.type === 'list' && node.template) walk(node.template)
    }
    walk(root)
    return seen
  }

  function uniqueId(root, base) {
    var seen = idsInTree(root)
    var b = String(base || 'n').replace(/[^\w-]+/g, '-')
    if (!seen[b]) return b
    for (var n = 2; n < 9999; n++) {
      var cand = b + '-' + n
      if (!seen[cand]) return cand
    }
    return b + '-' + Date.now()
  }

  function ensureIds() {
    var root = S.page.root
    if (!root) return
    function walk(node) {
      var kids = node.children || []
      for (var i = 0; i < kids.length; i++) {
        var c = kids[i]
        if (c && !c.id) c.id = uniqueId(root, (c.type || 'node') + '-' + (i + 1))
        if (c) walk(c)
      }
      if (node.type === 'list' && node.template) walk(node.template)
    }
    walk(root)
  }

  // ══════════════════════════════════════════════════════════════════════
  // 归一化 opts 数据
  // ══════════════════════════════════════════════════════════════════════
  function numOr(v, dflt) {
    var n = Number(v)
    return isFinite(n) && n > 0 ? n : dflt
  }

  function normSize(size, fallback) {
    var fb = Array.isArray(fallback) && fallback.length >= 2 ? fallback : [400, 900]
    if (Array.isArray(size) && size.length >= 2) {
      return [Math.round(numOr(size[0], fb[0])), Math.round(numOr(size[1], fb[1]))]
    }
    return [Math.round(numOr(fb[0], 400)), Math.round(numOr(fb[1], 900))]
  }

  function normPlatform(p, fallback) {
    var v = String(p || '').trim()
    if (v) return v
    return String(fallback || 'web')
  }

  function normPaper(p) { return p === 'dark' ? 'dark' : 'light' }

  function normalizeMeta(p, project) {
    if (!p || typeof p !== 'object') return null
    return {
      id: String(p.id || ''),
      name: String(p.name || '未命名'),
      size: Array.isArray(p.size) && p.size.length >= 2 ? normSize(p.size, project.size) : null,
      platform: p.platform ? normPlatform(p.platform, project.platform) : null,
      paper: normPaper(p.paper)
    }
  }

  function normalizePage(p, project) {
    var size = normSize(p && p.size, project.size)
    var root = p && p.root && typeof p.root === 'object' ? clone(p.root) : { type: 'col', id: 'root', children: [] }
    if (!root.type) root.type = 'col'
    if (!Array.isArray(root.children)) root.children = []
    var notes = p && p.notes
    if (!Array.isArray(notes)) notes = typeof notes === 'string' && notes ? [notes] : []
    return {
      id: String((p && p.id) || 'page'),
      name: String((p && p.name) || '页面'),
      size: size,
      platform: normPlatform(p && p.platform, project.platform),
      paper: normPaper(p && p.paper),
      notes: notes.slice(),
      root: root
    }
  }

  function metaOfPage(page) {
    return {
      id: page.id, name: page.name, size: page.size,
      platform: page.platform, paper: page.paper
    }
  }

  function findPageMeta(id) {
    if (!S) return null
    for (var i = 0; i < S.pages.length; i++) {
      if (S.pages[i].id === id) return S.pages[i]
    }
    return null
  }

  function indexOfPage(id) {
    if (!S) return -1
    for (var i = 0; i < S.pages.length; i++) {
      if (S.pages[i].id === id) return i
    }
    return -1
  }

  function syncPageMeta() {
    if (!S) return
    var meta = findPageMeta(S.pageId)
    if (!meta) {
      meta = metaOfPage(S.page)
      S.pages.push(meta)
      return
    }
    meta.name = S.page.name
    meta.size = S.page.size
    meta.platform = S.page.platform
    meta.paper = S.page.paper
  }

  // ══════════════════════════════════════════════════════════════════════
  // 几何：DOM 量取 → 页面坐标；父容器内容盒；pin
  // ══════════════════════════════════════════════════════════════════════
  function frameBox() {
    if (!S || !S.dom || !S.dom.frame) return { x: 0, y: 0, w: 0, h: 0 }
    var el = S.dom.frame
    var r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null
    if (!r) return { x: 0, y: 0, w: 0, h: 0 }
    return {
      x: Number(r.left) || 0,
      y: Number(r.top) || 0,
      w: r.width != null ? Number(r.width) : (Number(r.right) - Number(r.left)) || 0,
      h: r.height != null ? Number(r.height) : (Number(r.bottom) - Number(r.top)) || 0
    }
  }

  function rectOfEl(el) {
    if (!el || !el.getBoundingClientRect) return null
    var r = el.getBoundingClientRect()
    if (!r) return null
    var fb = frameBox()
    var sc = S.scale || 1
    var x = (Number(r.left) - fb.x) / sc
    var y = (Number(r.top) - fb.y) / sc
    var w = (r.width != null ? Number(r.width) : (Number(r.right) - Number(r.left))) / sc
    var h = (r.height != null ? Number(r.height) : (Number(r.bottom) - Number(r.top))) / sc
    if (!isFinite(x) || !isFinite(y)) return null
    if (!isFinite(w)) w = 0
    if (!isFinite(h)) h = 0
    return { x: x, y: y, w: Math.max(0, w), h: Math.max(0, h) }
  }

  function elByUi(uiPath) {
    if (!S || !S.dom || !S.dom.frame) return null
    var sel = '[data-ui-path="' + String(uiPath).replace(/"/g, '\\"') + '"]'
    try { return S.dom.frame.querySelector(sel) } catch (_) { return null }
  }

  function elFor(v2Path) {
    if (!S || !S.index) return null
    var ui = S.index.byV2 ? S.index.byV2[v2Path] : ''
    if (!ui) return null
    var star = ui.indexOf('[*]')
    if (star < 0) return elByUi(ui)
    // 列表模板：DOM 里只有渲染出来的 items[k]，取第一个克隆
    var prefix = ui.slice(0, star)
    var all = S.dom.frame.querySelectorAll('[data-ui-path]')
    for (var i = 0; i < all.length; i++) {
      var p = all[i].getAttribute('data-ui-path') || ''
      if (p.indexOf(prefix) === 0) return all[i]
    }
    return null
  }

  function rectFor(v2Path) {
    return rectOfEl(elFor(v2Path))
  }

  function styleTextOf(el) {
    if (!el) return ''
    if (el.getAttribute) {
      var v = el.getAttribute('style')
      if (v) return String(v)
    }
    if (el.style && el.style.cssText) return String(el.style.cssText)
    return ''
  }

  function paddingOf(el) {
    var out = { l: 0, t: 0, r: 0, b: 0 }
    var raw = styleTextOf(el)
    var m = raw.match(/(?:^|;)\s*padding\s*:\s*([^;]+)/)
    if (m) {
      var parts = m[1].trim().split(/\s+/)
      var nums = []
      for (var i = 0; i < parts.length; i++) {
        var n = parseFloat(parts[i])
        nums.push(isFinite(n) ? n : 0)
      }
      if (nums.length === 1) { out.l = out.t = out.r = out.b = nums[0] }
      else if (nums.length === 2) { out.t = out.b = nums[0]; out.l = out.r = nums[1] }
      else if (nums.length === 3) { out.t = nums[0]; out.l = out.r = nums[1]; out.b = nums[2] }
      else if (nums.length >= 4) { out.t = nums[0]; out.r = nums[1]; out.b = nums[2]; out.l = nums[3] }
    }
    var keys = ['left', 'right', 'top', 'bottom']
    for (var k = 0; k < keys.length; k++) {
      var mm = raw.match(new RegExp('(?:^|;)\\s*padding-' + keys[k] + '\\s*:\\s*([^;]+)'))
      if (mm) {
        var n2 = parseFloat(mm[1])
        if (isFinite(n2)) out[keys[k].charAt(0)] = n2
      }
    }
    return out
  }

  function pageBox() {
    return { x: 0, y: 0, w: S.page.size[0], h: S.page.size[1] }
  }

  function parentBoxFor(parentV2) {
    if (!parentV2 || parentV2 === '') return pageBox()
    var el = elFor(parentV2)
    if (!el) return pageBox()
    var r = rectOfEl(el)
    if (!r) return pageBox()
    var p = paddingOf(el)
    return {
      x: r.x + p.l,
      y: r.y + p.t,
      w: Math.max(1, r.w - p.l - p.r),
      h: Math.max(1, r.h - p.t - p.b)
    }
  }

  // 节点的 pin（缺 pin 时按实测位置/尺寸给一份等价 pin；不写回，调用方决定）
  function pinInfo(node, path) {
    var pin = node.pin && typeof node.pin === 'object' ? clone(node.pin) : null
    var measured = null
    var needMeasure = !pin || pin.w == null || pin.h == null
    if (needMeasure) measured = rectFor(path)
    if (!pin) {
      var pb = parentBoxFor(parentPathOf(path))
      pin = {
        left: measured ? Math.round(measured.x - pb.x) : 0,
        top: measured ? Math.round(measured.y - pb.y) : 0,
        w: measured && measured.w > 0 ? Math.round(measured.w) : 100,
        h: measured && measured.h > 0 ? Math.round(measured.h) : 40
      }
      if (pin.w < PIN_MIN) pin.w = PIN_MIN
      if (pin.h < PIN_MIN) pin.h = PIN_MIN
      return pin
    }
    if (pin.w == null) pin.w = measured && measured.w > 0 ? Math.round(measured.w) : 100
    if (pin.h == null) pin.h = measured && measured.h > 0 ? Math.round(measured.h) : 40
    if (pin.left == null && pin.right == null && pin.cx == null) {
      var pb2 = parentBoxFor(parentPathOf(path))
      var m2 = measured || rectFor(path)
      pin.left = m2 ? Math.round(m2.x - pb2.x) : 0
    }
    if (pin.top == null && pin.bottom == null && pin.cy == null) {
      var pb3 = parentBoxFor(parentPathOf(path))
      var m3 = measured || rectFor(path)
      pin.top = m3 ? Math.round(m3.y - pb3.y) : 0
    }
    return pin
  }

  function pinX(pin) {
    if (!pin) return 0
    if (pin.cx != null) return pin.cx
    if (pin.right != null && pin.left == null) return pin.right
    return pin.left != null ? pin.left : 0
  }

  function pinY(pin) {
    if (!pin) return 0
    if (pin.cy != null) return pin.cy
    if (pin.bottom != null && pin.top == null) return pin.bottom
    return pin.top != null ? pin.top : 0
  }

  function xLabel(pin) {
    if (!pin) return 'X'
    if (pin.cx != null) return 'X（居中偏移）'
    if (pin.right != null && pin.left == null) return 'X（距右边）'
    return 'X'
  }

  function yLabel(pin) {
    if (!pin) return 'Y'
    if (pin.cy != null) return 'Y（居中偏移）'
    if (pin.bottom != null && pin.top == null) return 'Y（距下边）'
    return 'Y'
  }

  function pagePointer(e) {
    var fb = frameBox()
    var sc = S.scale || 1
    var cx = Number(e && e.clientX)
    var cy = Number(e && e.clientY)
    if (!isFinite(cx)) cx = fb.x
    if (!isFinite(cy)) cy = fb.y
    return { x: (cx - fb.x) / sc, y: (cy - fb.y) / sc }
  }

  function hitPath(target) {
    if (!S || !S.dom) return ''
    var n = target
    while (n && n !== S.dom.frame) {
      if (n.getAttribute) {
        var p = n.getAttribute('data-ui-path')
        if (p != null) return String(p)
      }
      n = n.parentNode
    }
    return ''
  }

  // ══════════════════════════════════════════════════════════════════════
  // 渲染：整屏用渲染器，叠加层自己画（选中框 / 手柄 / 吸附线）
  // ══════════════════════════════════════════════════════════════════════
  function renderSpecNow() {
    return {
      screen: 'root',
      size: [S.page.size[0], S.page.size[1]],
      platform: S.page.platform || 'web',
      theme: { bg: S.page.paper === 'dark' ? '#16181d' : '#ffffff' },
      root: S.page.root
    }
  }

  function buildIndex() {
    var byUi = {}
    var byV2 = {}
    byUi.root = { path: 'root', node: S.page.root }
    byV2.root = 'root'
    function walk(node, uiBase, v2Base) {
      var kids = node.children || []
      for (var i = 0; i < kids.length; i++) {
        var c = kids[i]
        if (!c || !c.type) continue
        var seg = c.id ? c.id : ((c.type || 'node') + '#' + i)
        var ui = uiBase + '.' + seg
        var v2 = v2Base + '.children[' + i + ']'
        byUi[ui] = { path: v2, node: c, parent: v2Base }
        byV2[v2] = ui
        walk(c, ui, v2)
      }
      if (node.type === 'list' && node.template) {
        var tui = uiBase + '.items[*]'
        var tv2 = v2Base + '.template'
        byUi[tui] = { path: tv2, node: node.template, parent: v2Base }
        byV2[tv2] = tui
      }
    }
    walk(S.page.root, 'root', 'root')
    S.index = { byUi: byUi, byV2: byV2 }
  }

  function renderCanvas() {
    if (!S || !S.dom || !S.dom.frame) return
    var out = null
    try {
      out = S.ui.renderScreen(renderSpecNow(), { scale: S.scale })
    } catch (err) {
      out = { ok: false, error: (err && err.message) || String(err) }
    }
    if (!out || !out.ok) {
      S.dom.frame.innerHTML = '<div class="ccv2-err">渲染失败：' + esc(out && out.error) + '</div>'
      S.index = { byUi: {}, byV2: {} }
      renderOverlay()
      return
    }
    S.dom.frame.innerHTML = out.html
    S.dom.frame.style.cssText = 'width:' + out.width + 'px;height:' + out.height + 'px'
    S.dom.paper.style.cssText = 'width:' + out.width + 'px;height:' + out.height + 'px'
    S.dom.paper.setAttribute('data-paper', S.page.paper === 'dark' ? 'dark' : 'light')
    S.dom.paper.setAttribute('data-ccv2-scale', String(S.scale))
    buildIndex()
    updateCaption()
    renderOverlay()
    if (S.preview) decoratePreviewDom()   // 重绘后重新挂上本地预览态（切页/刷新也不丢）
  }

  function updateCaption() {
    if (!S || !S.dom || !S.dom.cap) return
    S.dom.cap.textContent = S.page.name + ' · ' + S.page.size[0] + '×' + S.page.size[1] +
      ' · ' + S.page.platform
  }

  function handlePos(r, dir, sc) {
    var x = r.x * sc
    var y = r.y * sc
    var w = r.w * sc
    var hh = r.h * sc
    var left = dir.indexOf('w') >= 0
    var right = dir.indexOf('e') >= 0
    var top = dir.indexOf('n') >= 0
    var bottom = dir.indexOf('s') >= 0
    var cx = left ? x : (right ? x + w : x + w / 2)
    var cy = top ? y : (bottom ? y + hh : y + hh / 2)
    return { x: cx - 3.5, y: cy - 3.5 }
  }

  function cursorOf(dir) {
    if (dir === 'n' || dir === 's') return 'ns-resize'
    if (dir === 'e' || dir === 'w') return 'ew-resize'
    if (dir === 'nw' || dir === 'se') return 'nwse-resize'
    return 'nesw-resize'
  }

  var HANDLE_DIRS = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

  function renderOverlay(guides) {
    if (!S || !S.dom || !S.dom.overlay) return
    var ov = S.dom.overlay
    ov.innerHTML = ''
    if (S.preview) return       // 预览态不画选中框 / 手柄 / 尺寸标注
    var sc = S.scale || 1
    var i
    for (i = 0; i < S.sel.length; i++) {
      var path = S.sel[i]
      var r = rectFor(path)
      if (!r) continue
      var box = h('div', {
        class: 'ccv2-sel' + (path === S.primary ? ' is-primary' : ''),
        'data-ccv2-sel': path
      })
      box.style.cssText = 'left:' + px(r.x * sc) + ';top:' + px(r.y * sc) +
        ';width:' + px(r.w * sc) + ';height:' + px(r.h * sc)
      ov.appendChild(box)
    }
    var pr = S.primary ? rectFor(S.primary) : null
    if (pr && S.primary !== 'root') {
      var lab = h('div', { class: 'ccv2-size' })
      lab.textContent = Math.round(pr.w) + ' × ' + Math.round(pr.h)
      lab.style.cssText = 'left:' + px(pr.x * sc) + ';top:' + px((pr.y + pr.h) * sc + 5)
      ov.appendChild(lab)
      for (i = 0; i < HANDLE_DIRS.length; i++) {
        var dir = HANDLE_DIRS[i]
        var pos = handlePos(pr, dir, sc)
        var hd = h('div', { class: 'ccv2-h', 'data-dir': dir, 'data-sel-path': S.primary })
        hd.style.cssText = 'left:' + px(pos.x) + ';top:' + px(pos.y) + ';cursor:' + cursorOf(dir)
        ov.appendChild(hd)
      }
    }
    if (guides && guides.length) drawGuides(guides)
  }

  function gapOf(a, b, axis) {
    if (axis === 'y') {
      if (b.y >= a.y + a.h) return b.y - (a.y + a.h)
      if (a.y >= b.y + b.h) return a.y - (b.y + b.h)
      return 0
    }
    if (b.x >= a.x + a.w) return b.x - (a.x + a.w)
    if (a.x >= b.x + b.w) return a.x - (b.x + b.w)
    return 0
  }

  function guidesFor(union, snap) {
    var out = []
    var moved = { x: union.x + snap.dx, y: union.y + snap.dy, w: union.w, h: union.h }
    if (snap.gx) {
      var tx = snap.gx.t
      out.push({
        axis: 'x', pos: tx.pos,
        from: Math.min(tx.box.y, moved.y),
        to: Math.max(tx.box.y + tx.box.h, moved.y + moved.h),
        dist: gapOf(moved, tx.box, 'y'),
        target: tx.id
      })
    }
    if (snap.gy) {
      var ty = snap.gy.t
      out.push({
        axis: 'y', pos: ty.pos,
        from: Math.min(ty.box.x, moved.x),
        to: Math.max(ty.box.x + ty.box.w, moved.x + moved.w),
        dist: gapOf(moved, ty.box, 'x'),
        target: ty.id
      })
    }
    return out
  }

  function drawGuides(guides) {
    if (!S || !S.dom || !S.dom.overlay) return
    var ov = S.dom.overlay
    var sc = S.scale || 1
    for (var i = 0; i < guides.length; i++) {
      var g = guides[i]
      var line = h('div', { class: 'ccv2-snap', 'data-axis': g.axis })
      if (g.axis === 'x') {
        line.style.cssText = 'left:' + px(g.pos * sc) + ';top:' + px(g.from * sc) +
          ';width:1px;height:' + px(Math.max(1, (g.to - g.from) * sc))
      } else {
        line.style.cssText = 'top:' + px(g.pos * sc) + ';left:' + px(g.from * sc) +
          ';height:1px;width:' + px(Math.max(1, (g.to - g.from) * sc))
      }
      ov.appendChild(line)
      var badge = h('span', { class: 'ccv2-dist' })
      badge.textContent = g.dist < 0.5 ? '贴合' : (Math.round(g.dist) + ' px')
      var mid = (g.from + g.to) / 2 * sc
      if (g.axis === 'x') {
        badge.style.cssText = 'left:' + px(g.pos * sc + 6) + ';top:' + px(mid - 9)
      } else {
        badge.style.cssText = 'top:' + px(g.pos * sc + 6) + ';left:' + px(mid + 6)
      }
      ov.appendChild(badge)
    }
  }

  // ── 吸附候选：父容器内容盒（边 + 中心）+ 兄弟元素（边 + 中心）──────
  function pushLines(acc, box, kind, id) {
    acc.x.push({ pos: box.x, box: box, kind: kind, id: id })
    acc.x.push({ pos: box.x + box.w / 2, box: box, kind: 'center', id: id })
    acc.x.push({ pos: box.x + box.w, box: box, kind: kind, id: id })
    acc.y.push({ pos: box.y, box: box, kind: kind, id: id })
    acc.y.push({ pos: box.y + box.h / 2, box: box, kind: 'center', id: id })
    acc.y.push({ pos: box.y + box.h, box: box, kind: kind, id: id })
  }

  function buildSnapTargets(path) {
    var acc = { x: [], y: [] }
    var pp = parentPathOf(path)
    var pb = parentBoxFor(pp)
    if (pb) pushLines(acc, pb, 'parent', pp || 'root')
    var pr = pp ? resolve(pp) : { ok: false }
    if (pr.ok && Array.isArray(pr.node.children)) {
      for (var i = 0; i < pr.node.children.length; i++) {
        var c = pr.node.children[i]
        if (!c || c.hidden) continue
        var cp = pp + '.children[' + i + ']'
        if (isDragged(cp)) continue
        var box = rectFor(cp)
        if (!box || (box.w <= 0 && box.h <= 0)) continue
        pushLines(acc, box, 'sibling', cp)
      }
    }
    return acc
  }

  function isDragged(path) {
    if (!S) return false
    var i
    for (i = 0; i < S.sel.length; i++) if (S.sel[i] === path) return true
    if (S.drag && S.drag.items) {
      for (i = 0; i < S.drag.items.length; i++) if (S.drag.items[i].path === path) return true
    }
    return false
  }

  function snapDrag(union, targets, threshold) {
    var out = { dx: 0, dy: 0, gx: null, gy: null }
    var xe = [union.x, union.x + union.w / 2, union.x + union.w]
    var ye = [union.y, union.y + union.h / 2, union.y + union.h]
    var i, j, d
    for (i = 0; i < targets.x.length; i++) {
      for (j = 0; j < xe.length; j++) {
        d = targets.x[i].pos - xe[j]
        if (Math.abs(d) <= threshold && (out.gx == null || Math.abs(d) < Math.abs(out.dx))) {
          out.dx = d
          out.gx = { t: targets.x[i], edge: j }
        }
      }
    }
    for (i = 0; i < targets.y.length; i++) {
      for (j = 0; j < ye.length; j++) {
        d = targets.y[i].pos - ye[j]
        if (Math.abs(d) <= threshold && (out.gy == null || Math.abs(d) < Math.abs(out.dy))) {
          out.dy = d
          out.gy = { t: targets.y[i], edge: j }
        }
      }
    }
    return out
  }

  // ══════════════════════════════════════════════════════════════════════
  // 图层树 / 页面列表 / 属性面板
  // ══════════════════════════════════════════════════════════════════════
  function renderLayers() {
    if (!S || !S.dom || !S.dom.layers) return
    var box = S.dom.layers
    box.innerHTML = ''
    buildIndex()
    var rows = []
    try { rows = S.ui.layerTree(renderSpecNow()) || [] } catch (_) { rows = [] }
    var out = [{ path: 'root', label: S.page.name + ' · ' + S.page.size[0] + '×' + S.page.size[1], type: 'page', depth: 0 }]
    for (var i = 1; i < rows.length; i++) {
      var ent = S.index && S.index.byUi ? S.index.byUi[rows[i].path] : null
      if (!ent) continue
      out.push({
        path: ent.path,
        label: layerName(ent.node),
        type: rows[i].type,
        depth: rows[i].depth
      })
    }
    for (var k = 0; k < out.length; k++) {
      var row = out[k]
      var el = h('div', {
        class: 'ccv2-lrow' + (S.sel.indexOf(row.path) >= 0 ? ' is-on' : ''),
        'data-ccv2-path': row.path,
        title: row.path
      })
      el.style.cssText = 'padding-left:' + (8 + row.depth * 12) + 'px'
      var badge = h('span', { class: 'ccv2-ltype' })
      badge.textContent = row.type === 'page' ? '页面' : (TYPE_LABEL[row.type] || row.type)
      el.appendChild(badge)
      el.appendChild(h('span', { class: 'ccv2-lname', text: row.label }))
      bindLayerClick(el, row.path)
      box.appendChild(el)
    }
    if (!out.length) box.appendChild(h('div', { class: 'ccv2-empty', text: '这一页还没有图层' }))
  }

  // 图层行只显示「内容摘要」：类型已经由左侧徽标给出，不再重复“文字 文字「…」”
  function layerName(node) {
    if (!node) return ''
    var s = ''
    if (typeof node.text === 'string' && node.text) s = node.text
    else if (typeof node.label === 'string' && node.label) s = node.label
    else if (node.id) return String(node.id)
    s = String(s).replace(/\s+/g, ' ').trim()
    if (s.length > 18) s = s.slice(0, 18) + '…'
    return '「' + s + '」'
  }

  function bindLayerClick(el, path) {
    el.addEventListener('click', function () { selectPath(path) })
  }

  function selectPath(path) {
    if (!S || S.preview) return
    S.sel = [path]
    S.primary = path
    renderLayers()
    renderOverlay()
    renderProps()
  }

  function clearSelection() {
    if (!S) return
    if (!S.sel.length && !S.primary) return
    S.sel = []
    S.primary = ''
    renderLayers()
    renderOverlay()
    renderProps()
  }

  // 左栏「页面」标题：取消元素选中，右栏回到页面属性（无选中时的默认面板）
  function showPageProps() {
    if (!S) return
    S.sel = []
    S.primary = ''
    renderLayers()
    renderOverlay()
    renderProps()
  }

  function isOpsTarget(target, pageId) {
    var n = target
    while (n) {
      if (n.getAttribute && n.getAttribute('data-ccv2-act')) return true
      if (n.getAttribute && n.getAttribute('data-ccv2-page') === pageId) return false
      n = n.parentNode
    }
    return false
  }

  function mkAction(label, act, extraClass) {
    var b = h('button', {
      class: 'ccv2-btn' + (extraClass ? ' ' + extraClass : ''),
      'data-ccv2-act': act,
      type: 'button'
    })
    b.textContent = label
    b.addEventListener('click', function (ev) {
      if (ev && ev.preventDefault) ev.preventDefault()
      onAction(act)
    })
    return b
  }

  function mkIcon(text, act, title, fn) {
    var b = h('button', {
      class: 'ccv2-ico' + (act === 'del' ? ' danger' : ''),
      'data-ccv2-act': act,
      title: title,
      type: 'button'
    })
    b.textContent = text
    b.addEventListener('click', fn)
    return b
  }

  // 表头图标按钮（导出 / 撤销 / 重做）：图标 + aria-label + title ——
  //   2026-11-28 主人选 C「图标化」：光有图标认不出，所以可读名字放在 aria-label/title 上
  function mkBarBtn(text, act, label, title) {
    var b = h('button', {
      class: 'ccv2-iconbtn',
      'data-ccv2-act': act,
      type: 'button',
      title: title || label,
      'aria-label': label
    })
    b.textContent = text
    b.addEventListener('click', function (ev) {
      if (ev && ev.preventDefault) ev.preventDefault()
      if (ev && ev.stopPropagation) ev.stopPropagation()
      if (act === 'export') { toggleMenu('export'); return }
      onAction(act)
    })
    return b
  }

  // ── 表头浮层（导出下拉 / 缩放下拉 / 交互面板）：同时只能开一个；点别处 / Esc 收起 ──
  function menuIsOpen(el) { return !!(el && el.hasAttribute && !el.hasAttribute('hidden')) }
  function closeMenus() {
    if (!S || !S.dom) return false
    var d = S.dom
    var had = false
    if (menuIsOpen(d.exportMenu)) { d.exportMenu.setAttribute('hidden', ''); had = true }
    if (d.btnExport && d.btnExport.setAttribute) d.btnExport.setAttribute('aria-expanded', 'false')
    if (menuIsOpen(d.zoomMenu)) { d.zoomMenu.setAttribute('hidden', ''); had = true }
    if (d.zoomBtn && d.zoomBtn.setAttribute) d.zoomBtn.setAttribute('aria-expanded', 'false')
    // 2026-11-30：交互面板也算浮层（点别处 / Esc / 开别的菜单都要收起它）
    if (menuIsOpen(d.actPanel)) {
      d.actPanel.setAttribute('hidden', '')
      if (d.btnActions && d.btnActions.setAttribute) d.btnActions.setAttribute('aria-pressed', 'false')
      had = true
    }
    return had
  }
  function openMenu(which) {
    if (!S || !S.dom) return
    var d = S.dom
    closeMenus()
    if (which === 'export') {
      if (!d.exportMenu) return
      d.exportMenu.removeAttribute('hidden')
      if (d.btnExport) d.btnExport.setAttribute('aria-expanded', 'true')
      emit('onMenuOpen', 'export')
      return
    }
    if (which === 'zoom') {
      if (!d.zoomMenu) return
      d.zoomMenu.removeAttribute('hidden')
      if (d.zoomBtn) d.zoomBtn.setAttribute('aria-expanded', 'true')
      emit('onMenuOpen', 'zoom')
    }
  }
  function toggleMenu(which) {
    if (!S || !S.dom) return
    var el = which === 'export' ? S.dom.exportMenu : S.dom.zoomMenu
    if (menuIsOpen(el)) { closeMenus(); return }
    openMenu(which)
  }

  // ══════════════════════════════════════════════════════════════════════
  // 交互面板（2026-11-30 · B 档）：把项目里所有动作列成一张表
  //   · 数据来源：视图手里有的整页 spec —— 挂载页 + opts.pageSpecs + 每次 refresh 见到的页。
  //     视图不联网、不落盘（铁律）；拿不到的页就不列，绝不编造。
  //   · 每行「页面名 · 控件名（类型） → 动作说明」，按 pages 顺序 + 树顺序排。
  //   · 编辑态点一行：切到该页并选中该元素（页数据回来后落到那条路径上）；
  //     预览态点一行：视作按下那个控件（go/back 直接跑；别页的显隐等页数据到了再执行）。
  //   · 关闭：再点按钮 / 点别处 / Esc；与导出、缩放、客户端项目 ⋯ 菜单互斥。
  // ══════════════════════════════════════════════════════════════════════
  function cacheSpec(page) {
    if (!S || !page || typeof page !== 'object' || !page.root) return
    if (!S.specs) S.specs = {}
    var id = String(page.id || '')
    if (!id) return
    S.specs[id] = { id: id, name: String(page.name || ''), root: page.root }
  }

  function controlNameOf(node) {
    var s = ''
    if (typeof node.text === 'string' && node.text) s = node.text
    else if (typeof node.label === 'string' && node.label) s = node.label
    else if (node.id) s = String(node.id)
    else s = TYPE_LABEL[node.type] || String(node.type || '控件')
    s = String(s).replace(/\s+/g, ' ').trim()
    if (s.length > 18) s = s.slice(0, 18) + '…'
    return s
  }

  function collectActionsOne(node, pageId, pageName, uiPath, v2Path, acc) {
    if (!node || typeof node !== 'object') return
    var a = nodeActionOf(node)
    if (a) {
      acc.push({
        pageId: pageId,
        pageName: pageName,
        uiPath: uiPath,
        v2Path: v2Path,
        type: String(node.type || ''),
        name: controlNameOf(node),
        action: a
      })
    }
    var kids = node.children || []
    for (var i = 0; i < kids.length; i++) {
      var c = kids[i]
      if (!c || !c.type) continue
      var seg = c.id ? c.id : ((c.type || 'node') + '#' + i)
      collectActionsOne(c, pageId, pageName, uiPath + '.' + seg, v2Path + '.children[' + i + ']', acc)
    }
    if (node.type === 'list' && node.template) {
      collectActionsOne(node.template, pageId, pageName, uiPath + '.items[*]', v2Path + '.template', acc)
    }
  }

  function collectActions() {
    var out = []
    if (!S) return out
    var order = []
    var i
    for (i = 0; i < S.pages.length; i++) order.push(String(S.pages[i].id))
    for (var k in S.specs) {
      if (Object.prototype.hasOwnProperty.call(S.specs, k) && order.indexOf(k) < 0) order.push(k)
    }
    for (i = 0; i < order.length; i++) {
      var pid = order[i]
      var spec = S.specs ? S.specs[pid] : null
      if (!spec || !spec.root) continue
      var meta = findPageMeta(pid)
      var pageName = String(spec.name || (meta && meta.name) || pid)
      collectActionsOne(spec.root, pid, pageName, 'root', 'root', out)
    }
    return out
  }

  function isActionsPanelOpen() {
    return !!(S && S.dom && menuIsOpen(S.dom.actPanel))
  }

  function closeActionsPanel() {
    if (!S || !S.dom || !menuIsOpen(S.dom.actPanel)) return false
    S.dom.actPanel.setAttribute('hidden', '')
    if (S.dom.btnActions) S.dom.btnActions.setAttribute('aria-pressed', 'false')
    return true
  }

  function actionRow(it) {
    var typeLabel = TYPE_LABEL[it.type] || it.type || '控件'
    var row = h('button', {
      class: 'ccv2-actrow' +
        (it.pageId === S.pageId ? ' is-cur' : '') +
        (it.action.kind === 'unknown' ? ' is-bad' : ''),
      'data-ccv2-actrow': it.pageId + '|' + it.v2Path,
      'data-act-page': it.pageId,
      'data-act-path': it.v2Path,
      type: 'button',
      title: it.pageName + ' · ' + it.name + '（' + typeLabel + '）→ ' + actionDescOf(it.action)
    })
    var from = h('span', { class: 'ccv2-actfrom' })
    from.textContent = it.pageName + ' · ' + it.name + '（' + typeLabel + '）'
    var arrow = h('span', { class: 'ccv2-actarrow', text: '→' })
    var desc = h('span', { class: 'ccv2-actdesc' })
    desc.textContent = actionDescOf(it.action)
    row.appendChild(from)
    row.appendChild(arrow)
    row.appendChild(desc)
    on(row, 'click', function (ev) {
      if (ev && ev.preventDefault) ev.preventDefault()
      if (ev && ev.stopPropagation) ev.stopPropagation()   // 别让 document 上的「点别处收起」抢跑
      runActionRow(it)
    })
    return row
  }

  function renderActionRows() {
    var panel = S && S.dom ? S.dom.actPanel : null
    if (!panel) return
    panel.innerHTML = ''
    var list = collectActions()
    var head = h('div', { class: 'ccv2-actpanel-h' })
    head.appendChild(h('span', { text: '交互' }))
    var num = h('span', { class: 'ccv2-actpanel-n' })
    num.textContent = list.length ? list.length + ' 条动作' : '暂无动作'
    head.appendChild(num)
    panel.appendChild(head)
    if (!list.length) {
      panel.appendChild(h('div', {
        class: 'ccv2-actempty',
        'data-ccv2-actempty': '1',
        text: '这个项目还没有配置交互。选中按钮/开关，在右栏「交互」里填 on'
      }))
      return
    }
    for (var i = 0; i < list.length; i++) panel.appendChild(actionRow(list[i]))
  }

  function openActionsPanel() {
    if (!S || !S.dom || !S.dom.actPanel) return
    closeMenus()                     // 与导出/缩放下拉互斥
    renderActionRows()
    S.dom.actPanel.removeAttribute('hidden')
    if (S.dom.btnActions) S.dom.btnActions.setAttribute('aria-pressed', 'true')
    emit('onMenuOpen', 'actions')    // 客户端据此收起项目 ⋯ 菜单
  }

  function toggleActionsPanel() {
    if (!S || !S.dom || !S.dom.actPanel) return
    if (isActionsPanelOpen()) { closeActionsPanel(); return }
    openActionsPanel()
  }

  // 面板行 → 动作（编辑态定位 / 预览态试跑）
  function runActionRow(it) {
    if (!S || !it) return
    closeActionsPanel()
    if (S.preview) {
      var a = it.action
      if (a.kind === 'go' || a.kind === 'back') { runPreviewAction(a, null); return }
      if (a.kind === 'toggle' || a.kind === 'show' || a.kind === 'hide') {
        if (it.pageId !== S.pageId) {
          // 目标在别的页：先切过去，等页数据重绘后再执行（decoratePreviewDom 里取）
          S.previewPending = { kind: a.kind, target: a.target, raw: a.raw, pageId: it.pageId }
          previewGoPage(it.pageId)
          return
        }
        runPreviewAction(a, null)
        return
      }
      previewWarn('预览：无法识别的动作「' + a.raw + '」')
      return
    }
    // 编辑态：切到该页并选中该元素
    if (it.pageId === S.pageId) { selectPath(it.v2Path); return }
    S.pendingSelect = it.v2Path   // 页数据回来（refresh）后再落选中，避免落到旧页结构上
    S.pendingSelectFor = it.pageId
    navigate(it.pageId)
  }

  // ── 保存状态圆点：saved / dirty / saving / error / conflict ──────────
  //   dirty 由视图自己的编辑态决定；saving/error 由客户端 handle.setSaveState() 同步进来
  var SAVE_TEXT = { saved: '已保存', dirty: '未保存', saving: '保存中…', error: '保存失败', conflict: '有冲突' }
  function saveStateNow() {
    if (!S) return 'saved'
    var st = S.saveState || (S.dirty ? 'dirty' : 'saved')
    return SAVE_TEXT[st] ? st : 'saved'
  }
  function updateSaveDot() {
    if (!S || !S.dom || !S.dom.save) return
    var st = saveStateNow()
    var label = SAVE_TEXT[st]
    S.dom.save.setAttribute('data-state', st)
    S.dom.save.setAttribute('title', S.saveTitle || label)
    if (S.dom.saveText) S.dom.saveText.textContent = label
  }
  function setSaveState(state, title) {
    if (!S) return
    var st = String(state == null ? '' : state)
    S.saveState = SAVE_TEXT[st] ? st : ''
    S.saveTitle = title == null ? '' : String(title)
    updateSaveDot()
  }

  function onAction(act) {
    if (!S) return
    if (act === 'new-page') { emit('onCreatePage'); return }
    if (act === 'preview') { togglePreview(); return }
    if (act === 'export-json') { emit('onExport', 'json'); return }
    if (act === 'export-html') { emit('onExport', 'html'); return }
    if (act === 'undo') { undo(); return }
    if (act === 'redo') { redo(); return }
  }

  function renderPages() {
    if (!S || !S.dom || !S.dom.pages) return
    var box = S.dom.pages
    box.innerHTML = ''
    for (var i = 0; i < S.pages.length; i++) {
      var pg = S.pages[i]
      var isCur = pg.id === S.pageId
      var row = h('div', {
        class: 'ccv2-page' + (isCur ? ' is-active' : ''),
        'data-ccv2-page': pg.id,
        draggable: 'true',
        title: pg.name
      })
      if (S.pageRename === pg.id) {
        var inp = h('input', { class: 'ccv2-page-edit', 'data-ccv2-page-edit': pg.id })
        inp.value = pg.name
        inp.style.cssText = 'flex:1 1 auto;min-width:0;font:inherit;font-size:12px;padding:1px 4px;' +
          'border:1px solid var(--ccv2-accent);border-radius:4px;' +
          'background:var(--ccv2-surface2);color:inherit'
        bindPageRename(inp, pg.id)
        row.appendChild(inp)
      } else {
        row.appendChild(h('span', { class: 'ccv2-page-name', text: pg.name || '未命名' }))
      }
      var ops = h('span', { class: 'ccv2-page-ops' })
      ops.appendChild((function (id) {
        return mkIcon('✎', 'rename', '重命名', function (ev) {
          if (ev && ev.stopPropagation) ev.stopPropagation()
          beginPageRename(id)
        })
      })(pg.id))
      ops.appendChild((function (id) {
        return mkIcon('⧉', 'dup', '复制页面', function (ev) {
          if (ev && ev.stopPropagation) ev.stopPropagation()
          duplicatePage(id)
        })
      })(pg.id))
      ops.appendChild((function (id) {
        return mkIcon('✕', 'del', '删除', function (ev) {
          if (ev && ev.stopPropagation) ev.stopPropagation()
          askDeletePage(id)
        })
      })(pg.id))
      row.appendChild(ops)
      ;(function (id) {
        row.addEventListener('click', function (ev) {
          if (isOpsTarget(ev && ev.target, id)) return
          navigate(id)
        })
        row.addEventListener('dblclick', function () { beginPageRename(id) })
        bindPageDrag(row, id)
      })(pg.id)
      box.appendChild(row)
      if (S.pendingDelete === pg.id) box.appendChild(pageConfirmBar(pg.id))
    }
  }

  function duplicatePage(id) {
    if (!S || !id) return
    // 复制整页是数据层的事（含新 id / 名字避重）；视图只把意图交出去，由客户端调接口后重挂
    emit('onDuplicatePage', String(id))
  }

  function bindPageRename(inp, id) {
    inp.addEventListener('keydown', function (ev) {
      var k = ev && ev.key
      if (k === 'Enter') {
        if (ev.preventDefault) ev.preventDefault()
        commitPageRename(id, inp.value)
        return
      }
      if (k === 'Escape') {
        S.pageRename = ''
        renderPages()
      }
    })
    if (inp.focus) inp.focus()
  }

  function beginPageRename(id) {
    if (!S) return
    S.pageRename = id
    renderPages()
  }

  function commitPageRename(id, raw) {
    if (!S) return
    var name = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim()
    S.pageRename = ''
    if (!name) { renderPages(); return }
    var meta = findPageMeta(id)
    if (meta) meta.name = name
    if (id === S.pageId) {
      S.page.name = name
      syncPageMeta()
      updateCaption()
    }
    renderPages()
    emit('onRenamePage', id, name)
  }

  function askDeletePage(id) {
    if (!S) return
    S.pendingDelete = S.pendingDelete === id ? '' : id
    renderPages()
  }

  function confirmDeletePage(id) {
    if (!S) return
    S.pendingDelete = ''
    var idx = indexOfPage(id)
    if (idx < 0) { renderPages(); return }
    var wasCur = id === S.pageId
    S.pages.splice(idx, 1)
    emit('onDeletePage', id)
    if (wasCur && S.pages.length) {
      var next = S.pages[Math.min(idx, S.pages.length - 1)]
      S.pageId = next.id
      emit('onNavigate', next.id)
    }
    updateHeader()
    renderPages()
  }

  function pageConfirmBar(id) {
    var bar = h('div', { class: 'ccv2-confirm', 'data-ccv2-confirm': id })
    bar.appendChild(h('span', { text: '删除这一页？' }))
    var del = h('button', { class: 'ccv2-btn ccv2-confirm-del', 'data-ccv2-act': 'confirm-del', type: 'button' })
    del.textContent = '删除'
    del.addEventListener('click', function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation()
      confirmDeletePage(id)
    })
    var cancel = h('button', { class: 'ccv2-btn ccv2-confirm-cancel', 'data-ccv2-act': 'confirm-cancel', type: 'button' })
    cancel.textContent = '取消'
    cancel.addEventListener('click', function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation()
      S.pendingDelete = ''
      renderPages()
    })
    bar.appendChild(del)
    bar.appendChild(cancel)
    return bar
  }

  function bindPageDrag(row, id) {
    row.addEventListener('dragstart', function (ev) {
      S.pageDrag = id
      if (ev && ev.dataTransfer) {
        try {
          ev.dataTransfer.setData('text/plain', id)
          ev.dataTransfer.effectAllowed = 'move'
        } catch (_) {}
      }
    })
    row.addEventListener('dragover', function (ev) {
      if (ev && ev.preventDefault) ev.preventDefault()
      S.pageDropBefore = true
      try {
        var r = row.getBoundingClientRect()
        if (r && r.height > 0 && ev && isFinite(Number(ev.clientY))) {
          S.pageDropBefore = (Number(ev.clientY) - r.top) < r.height / 2
        }
      } catch (_) {}
    })
    row.addEventListener('drop', function (ev) {
      if (ev && ev.preventDefault) ev.preventDefault()
      var dragId = S.pageDrag
      if (ev && ev.dataTransfer && ev.dataTransfer.getData) {
        try {
          var d = ev.dataTransfer.getData('text/plain')
          if (d) dragId = d
        } catch (_) {}
      }
      S.pageDrag = ''
      if (dragId) reorderPages(dragId, id, S.pageDropBefore !== false)
    })
  }

  function reorderPages(dragId, targetId, before) {
    var ids = []
    var i
    for (i = 0; i < S.pages.length; i++) ids.push(S.pages[i].id)
    var from = ids.indexOf(dragId)
    var to = ids.indexOf(targetId)
    if (from < 0 || to < 0 || from === to) return
    ids.splice(from, 1)
    var at = ids.indexOf(targetId)
    if (at < 0) at = ids.length
    if (!before) at += 1
    ids.splice(at, 0, dragId)
    var next = []
    for (i = 0; i < ids.length; i++) {
      var m = findPageMeta(ids[i])
      if (m) next.push(m)
    }
    S.pages = next
    renderPages()
    updateHeader()
    emit('onReorderPages', ids.slice())
  }

  function navigate(id) {
    if (!S || !id || id === S.pageId) return
    S.pageId = id
    renderPages()
    updateHeader()
    emit('onNavigate', id)
  }

  // ── 属性面板 ─────────────────────────────────────────────────────────
  function groupEl(host, title) {
    var g = h('div', { class: 'ccv2-group' })
    g.appendChild(h('div', { class: 'ccv2-group-h', text: title }))
    host.appendChild(g)
    return g
  }

  function addRow(g, label, input, key) {
    var row = h('div', { class: 'ccv2-fld', 'data-ccv2-fld': key })
    row.appendChild(h('label', { text: label }))
    row.appendChild(input)
    g.appendChild(row)
    return row
  }

  function bindTextCommit(input, commit) {
    var done = function () { commit(input.value) }
    input.addEventListener('keydown', function (ev) {
      if (ev && ev.key === 'Enter') {
        if (ev.preventDefault) ev.preventDefault()
        done()
      }
    })
    input.addEventListener('blur', done)
  }

  function addNum(g, label, key, value, commit) {
    var input = h('input', { type: 'number', step: '1', 'data-ccv2-in': key })
    input.value = value == null || value === '' ? '' : String(value)
    bindTextCommit(input, function (raw) {
      if (String(raw).trim() === '') { commit(null); return }
      var n = Number(raw)
      if (!isFinite(n)) return
      commit(n)
    })
    return addRow(g, label, input, key)
  }

  function addText(g, label, key, value, commit, placeholder) {
    var input = h('input', { type: 'text', 'data-ccv2-in': key })
    if (placeholder) input.setAttribute('placeholder', placeholder)
    input.value = value == null ? '' : String(value)
    bindTextCommit(input, commit)
    return addRow(g, label, input, key)
  }

  function addSelect(g, label, key, options, value, commit, labels) {
    var sel = h('select', { 'data-ccv2-in': key })
    for (var i = 0; i < options.length; i++) {
      var opt = h('option', { value: options[i] })
      opt.textContent = labels && labels[i] != null
        ? labels[i]
        : (options[i] === '' ? '默认' : options[i])
      if (String(value == null ? '' : value) === String(options[i])) opt.setAttribute('selected', 'selected')
      sel.appendChild(opt)
    }
    sel.value = value == null ? '' : String(value)
    sel.addEventListener('change', function () { commit(sel.value) })
    return addRow(g, label, sel, key)
  }

  function addTextArea(g, label, key, value, commit, placeholder) {
    var area = h('textarea', { 'data-ccv2-in': key, rows: '3' })
    if (placeholder) area.setAttribute('placeholder', placeholder)
    area.value = value == null ? '' : String(value)
    var done = function () { commit(area.value) }
    area.addEventListener('blur', done)
    area.addEventListener('keydown', function (ev) {
      // 多行框：Enter 换行，Ctrl/Cmd+Enter 才提交（避免改备注时误触）
      if (ev && ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
        if (ev.preventDefault) ev.preventDefault()
        done()
      }
    })
    return addRow(g, label, area, key)
  }

  function addBool(g, label, key, value, commit) {
    var input = h('input', { type: 'checkbox', 'data-ccv2-in': key })
    input.checked = !!value
    input.addEventListener('change', function () { commit(!!input.checked) })
    return addRow(g, label, input, key)
  }

  function renderProps() {
    if (!S || !S.dom || !S.dom.props) return
    var box = S.dom.props
    box.innerHTML = ''
    if (S.preview) { renderPreviewHint(box); return }
    if (!S.primary) {
      renderPageProps(box)
      box.appendChild(h('div', {
        class: 'ccv2-hint',
        text: '这是当前页面。点画布里的元素或左边图层树里的节点，这里换成它的属性；点空白处回到这里。'
      }))
      return
    }
    var res = resolve(S.primary)
    if (!res.ok) {
      box.appendChild(h('div', { class: 'ccv2-empty', text: '这个节点已经不在当前页里了（可能在别处被改过）。' }))
      return
    }
    var node = res.node
    var path = S.primary
    if (node === S.page.root) {
      renderPageProps(box)
      renderFieldGroups(box, node, path)
      box.appendChild(h('div', { class: 'ccv2-hint', text: '选中项目根容器；整页的位置/尺寸在上面的「页面」组里改。' }))
      return
    }
    renderPositionGroup(box, node, path)
    renderFieldGroups(box, node, path)
  }

  function previewHintText() {
    return '预览中：点按钮可跳转/返回、切换显示隐藏，开关可切换、输入框可打字；Esc 退出'
  }

  // 预览态右栏：只给大家一条提示，不显示任何元素属性（也没法改）
  function renderPreviewHint(box) {
    var g = groupEl(box, '预览')
    g.appendChild(h('div', {
      class: 'ccv2-ro',
      'data-ccv2-preview-hint': '1',
      text: previewHintText()
    }))
    g.appendChild(h('div', {
      class: 'ccv2-hint',
      text: '预览只改本地运行态，不改页面数据、不会保存；点表头「■ 退出预览」或按 Esc 回到编辑。'
    }))
  }

  function renderPageProps(box) {
    var g = groupEl(box, '页面')
    addText(g, '页面名', 'page.name', S.page.name, function (v) {
      commitPageName(v)
    })
    addNum(g, '宽', 'page.w', S.sizeInherit ? '' : S.page.size[0], function (v) {
      commitPageDim(0, v)
    })
    addNum(g, '高', 'page.h', S.sizeInherit ? '' : S.page.size[1], function (v) {
      commitPageDim(1, v)
    })
    addSelect(g, '平台', 'page.platform', ['', 'web', 'ios', 'android'],
      S.platformInherit ? '' : S.page.platform, function (v) {
        commitPagePlatform(v)
      }, ['继承（项目）', '网页（web）', 'iOS', 'Android'])
    addSelect(g, '纸面', 'page.paper', ['light', 'dark'], S.page.paper, function (v) {
      var next = normPaper(v)
      if (next === S.page.paper) return
      pageCommit(function () { S.page.paper = next }, 'paper')
    }, ['浅色', '深色'])
    addTextArea(g, '备注', 'page.notes', (S.page.notes || []).join('\n'), function (raw) {
      commitPageNotes(raw)
    }, '一行一条备注；Ctrl+Enter 立即提交')
    var projSize = S.project.size
    g.appendChild(h('div', {
      class: 'ccv2-hint',
      text: S.sizeInherit
        ? '宽/高留空 = 继承项目尺寸（' + projSize[0] + '×' + projSize[1] + '）'
        : '本页单独覆盖了尺寸；清空宽/高 = 回到项目尺寸（' + projSize[0] + '×' + projSize[1] + '）'
    }))
    g.appendChild(h('div', {
      class: 'ccv2-hint',
      text: '页面属性按「整页替换」提交（onReplace）；改完画布立刻本地生效，不等写盘回包。'
    }))
  }

  function commitPageName(raw) {
    if (!S) return
    var name = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim()
    if (!name || name === S.page.name) { renderProps(); return }
    pageCommit(function () { S.page.name = name }, 'name')
    updateCaption()
  }

  // 留空 = 继承项目尺寸；只清空一个维度时，该维度回落到项目值（显式覆盖）
  function commitPageDim(idx, v) {
    if (!S) return
    var proj = S.project.size
    var blank = v == null || String(v).trim() === ''
    if (blank) {
      if (S.sizeInherit) { renderProps(); return }
      var inheritNext = S.page.size.slice()
      inheritNext[idx] = proj[idx]
      applyPageSize(inheritNext, inheritNext[0] === proj[0] && inheritNext[1] === proj[1])
      return
    }
    var n = Math.round(Number(v))
    if (!isFinite(n)) { renderProps(); return }
    n = clamp(n, 8, 4000)
    if (n === S.page.size[idx] && !S.sizeInherit) { renderProps(); return }
    var next = S.page.size.slice()
    next[idx] = n
    applyPageSize(next, false)
  }

  function applyPageSize(next, inherit) {
    if (!S) return
    if (same(next, S.page.size) && S.sizeInherit === !!inherit) { renderProps(); return }
    pageCommit(function () {
      S.page.size = next.slice()
      S.sizeInherit = !!inherit
    }, 'size')
  }

  function commitPagePlatform(raw) {
    if (!S) return
    var v = String(raw == null ? '' : raw).trim()
    var inherit = !v
    var next = inherit ? S.project.platform
      : (['web', 'ios', 'android'].indexOf(v) >= 0 ? v : S.page.platform)
    if (same(next, S.page.platform) && S.platformInherit === inherit) { renderProps(); return }
    pageCommit(function () {
      S.page.platform = next
      S.platformInherit = inherit
    }, 'platform')
  }

  function commitPageNotes(raw) {
    if (!S) return
    var text = String(raw == null ? '' : raw)
    var arr = text === '' ? [] : text.split(/\r?\n/)
    while (arr.length && !String(arr[arr.length - 1]).trim()) arr.pop()
    if (same(arr, S.page.notes)) { renderProps(); return }
    pageCommit(function () { S.page.notes = arr }, 'notes')
  }

  function renderPositionGroup(box, node, path) {
    var pin = pinInfo(node, path)
    var g = groupEl(box, '位置与尺寸')
    addNum(g, xLabel(pin), 'pin.x', pinX(pin), function (v) { setPinNum(path, 'x', v) })
    addNum(g, yLabel(pin), 'pin.y', pinY(pin), function (v) { setPinNum(path, 'y', v) })
    addNum(g, '宽', 'pin.w', pin.w, function (v) { setPinNum(path, 'w', v) })
    addNum(g, '高', 'pin.h', pin.h, function (v) { setPinNum(path, 'h', v) })
    addBool(g, '隐藏', 'hidden', !!node.hidden, function (v) {
      commitOps([{ path: path + '.hidden', value: v ? true : null }], 'prop', true)
    })
    var hint = pin.cx != null || pin.cy != null
      ? '居中锚点：X/Y 是相对中心的偏移；拖动后统一写成 left/top（所见即所得）。'
      : '尺寸改这里等价于写 pin（w/h）；拖动手柄同样写 pin。'
    g.appendChild(h('div', { class: 'ccv2-hint', text: hint }))
  }

  function setPinNum(path, axis, v) {
    var res = resolve(path)
    if (!res.ok) return
    if (v == null) return
    var n = Number(v)
    if (!isFinite(n)) return
    var pin = pinInfo(res.node, path)
    if (axis === 'x') {
      if (pin.cx != null) pin.cx = n
      else if (pin.right != null && pin.left == null) pin.right = n
      else pin.left = n
    } else if (axis === 'y') {
      if (pin.cy != null) pin.cy = n
      else if (pin.bottom != null && pin.top == null) pin.bottom = n
      else pin.top = n
    } else if (axis === 'w') {
      pin.w = Math.max(PIN_MIN, Math.round(n))
    } else if (axis === 'h') {
      pin.h = Math.max(PIN_MIN, Math.round(n))
    } else {
      return
    }
    commitOps([{ path: path + '.pin', value: pin }], 'prop', true)
  }

  function renderFieldGroups(box, node, path) {
    var fields = []
    try { fields = S.ui.fieldsFor(node.type) || [] } catch (_) { fields = [] }
    var buckets = { appearance: [], content: [], interaction: [] }
    var i
    for (i = 0; i < fields.length; i++) {
      var f = fields[i]
      var gk = GROUP_OF[f.key] || 'appearance'
      if (!buckets[gk]) buckets[gk] = []
      buckets[gk].push(f)
    }
    // 交互：点击动作（通用字段 on = { click:'go:页面名' }）
    buckets.interaction.push({ key: '__click', label: '点击动作', kind: '__click' })
    if (buckets.appearance.length) renderFieldGroup(box, '外观', buckets.appearance, node, path)
    if (buckets.content.length) renderFieldGroup(box, '内容', buckets.content, node, path)
    if (buckets.interaction.length) renderFieldGroup(box, '交互', buckets.interaction, node, path)
  }

  function renderFieldGroup(box, title, fields, node, path) {
    var g = groupEl(box, title)
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i]
      if (f.key === '__click') {
        var act = node.on && typeof node.on === 'object' && node.on.click ? String(node.on.click) : ''
        addText(g, f.label, '__click', act, function (raw) {
          var v = String(raw == null ? '' : raw).trim()
          var old = node.on && typeof node.on === 'object' && node.on.click ? String(node.on.click) : ''
          if (v === old) return
          var onObj = node.on && typeof node.on === 'object' ? clone(node.on) : {}
          if (v) onObj.click = v
          else delete onObj.click
          var hasKey = false
          for (var k in onObj) { if (Object.prototype.hasOwnProperty.call(onObj, k)) hasKey = true }
          commitOps([{ path: path + '.on', value: hasKey ? onObj : null }], 'prop', true)
        }, 'go:页面名 / back: / toggle:元素id / show: / hide:')
        // 2026-11-30（方案 B）：这三种控件支持 on，给一句可用写法提示（纯文字没有 on 字段，不提示）
        if (ON_TYPES[node.type]) {
          g.appendChild(h('div', {
            class: 'ccv2-hint',
            'data-ccv2-onhint': '1',
            text: ACTION_HELP
          }))
        }
        continue
      }
      var cur = node[f.key]
      if (f.kind === 'num') {
        addNum(g, f.label, f.key, cur, (function (key) {
          return function (v) {
            if (v == null) { commitField(path, node, key, null); return }
            commitField(path, node, key, v)
          }
        })(f.key))
      } else if (f.kind === 'bool') {
        addBool(g, f.label, f.key, !!cur, (function (key) {
          return function (v) { commitField(path, node, key, v) }
        })(f.key))
      } else if (f.kind === 'select') {
        var opts = ['', ].concat(f.options || [])
        addSelect(g, f.label, f.key, opts, cur == null ? '' : String(cur), (function (key) {
          return function (raw) {
            commitField(path, node, key, raw === '' ? null : raw)
          }
        })(f.key))
      } else if (f.kind === 'json') {
        addText(g, f.label, f.key, cur == null ? '' : JSON.stringify(cur), (function (key) {
          return function (raw) {
            var s = String(raw == null ? '' : raw).trim()
            if (!s) { commitField(path, node, key, null); return }
            var v = null
            try { v = JSON.parse(s) } catch (_) { return }
            commitField(path, node, key, v)
          }
        })(f.key))
      } else if (f.kind === 'readonly') {
        var row = h('div', { class: 'ccv2-fld', 'data-ccv2-fld': f.key })
        row.appendChild(h('label', { text: f.label }))
        row.appendChild(h('div', { class: 'ccv2-ro', text: cur == null ? '' : String(cur) }))
        g.appendChild(row)
      } else {
        addText(g, f.label, f.key, cur, (function (key) {
          return function (raw) {
            var s = String(raw == null ? '' : raw)
            commitField(path, node, key, s === '' ? null : s)
          }
        })(f.key))
      }
    }
  }

  function commitField(path, node, key, value) {
    var old = node[key]
    var next = value === undefined ? null : value
    if (same(old === undefined ? null : old, next)) return
    commitOps([{ path: path + '.' + key, value: next }], 'prop', true)
  }

  function pageCommit(mutator, label) {
    if (!S) return
    var before = clone(S.page)
    mutator()
    pushUndo({ kind: 'replace', before: before, after: clone(S.page), label: label || 'page' })
    markDirty(true)
    syncPageMeta()
    if (S.zoomMode === 'fit') S.scale = fitScale()
    // spec 里 null = 继承项目（客户端 / 宿主都按这个约定折算）
    var spec = clone(S.page)
    if (S.sizeInherit) spec.size = null
    if (S.platformInherit) spec.platform = null
    emitReplace(spec)
    paintAll()
  }

  // ══════════════════════════════════════════════════════════════════════
  // 提交 / 撤销
  // ══════════════════════════════════════════════════════════════════════
  function emit(name) {
    if (!S) return
    var fn = S.cb && S.cb[name]
    if (typeof fn !== 'function') return
    var args = Array.prototype.slice.call(arguments, 1)
    try { fn.apply(null, args) } catch (err) {
      try {
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[ui-view2] ' + name + ' 回调抛异常：', err)
        }
      } catch (_) {}
    }
  }

  function emitPatch(ops) { emit('onPatch', clone(ops)) }
  function emitReplace(spec) { emit('onReplace', clone(spec)) }

  function pushUndo(entry) {
    if (!S) return
    S.undo.push(entry)
    if (S.undo.length > MIN_UNDO) S.undo.shift()
    S.redo.length = 0
  }

  function markDirty(v) {
    if (!S) return
    var val = !!v
    if (S.dirty === val) return
    S.dirty = val
    updateHeader()
    emit('onDirtyChange', val)
  }

  function commitOps(ops, label, quiet) {
    if (!S || !ops || !ops.length) return []
    var prev = []
    var i
    for (i = 0; i < ops.length; i++) {
      var old = readPath(ops[i].path)
      prev.push({ path: ops[i].path, value: old === undefined ? null : clone(old) })
      applyOp(ops[i])
    }
    pushUndo({ kind: 'patch', ops: clone(ops), prev: prev, label: label || 'edit' })
    markDirty(true)
    emitPatch(ops)
    if (quiet) {
      renderCanvas()
      renderLayers()
      updateHeader()
    } else {
      paintAll()
    }
    return ops
  }

  function structureCommit(mutator, label) {
    if (!S) return
    var before = clone(S.page)
    mutator(S.page, before)
    ensureIds()
    var after = clone(S.page)
    pushUndo({ kind: 'replace', before: before, after: after, label: label || 'structure' })
    markDirty(true)
    if (S.zoomMode === 'fit') S.scale = fitScale()
    emitReplace(clone(S.page))
    paintAll()
  }

  function undo() {
    if (!S || !S.undo.length) return false
    var e = S.undo.pop()
    S.redo.push(e)
    applyEntry(e, 'undo')
    return true
  }

  function redo() {
    if (!S || !S.redo.length) return false
    var e = S.redo.pop()
    S.undo.push(e)
    applyEntry(e, 'redo')
    return true
  }

  function applyEntry(e, dir) {
    if (!S || !e) return
    if (e.kind === 'patch') {
      var list = dir === 'undo' ? e.prev : e.ops
      var out = []
      for (var i = 0; i < list.length; i++) {
        applyOp(list[i])
        out.push({ path: list[i].path, value: list[i].value === undefined ? null : clone(list[i].value) })
      }
      markDirty(true)
      emitPatch(out)
      paintAll()
      return
    }
    S.page = clone(dir === 'undo' ? e.before : e.after)
    S.sel = []
    S.primary = ''
    syncPageMeta()
    markDirty(true)
    emitReplace(clone(S.page))
    paintAll()
  }

  // ══════════════════════════════════════════════════════════════════════
  // 选中 / 拖动 / 缩放 / 吸附
  // ══════════════════════════════════════════════════════════════════════
  function toggleSel(path) {
    var i = S.sel.indexOf(path)
    if (i >= 0) {
      S.sel.splice(i, 1)
      if (S.primary === path) S.primary = S.sel.length ? S.sel[S.sel.length - 1] : ''
    } else {
      S.sel.push(path)
      S.primary = path
    }
  }

  function dragItemFor(path) {
    var res = resolve(path)
    if (!res.ok || res.node === S.page.root) return null
    var node = res.node
    var pp = parentPathOf(path)
    var pb = parentBoxFor(pp)
    var r = rectFor(path)
    var pin = pinInfo(node, path)
    var left = pin.left != null ? pin.left : (r ? Math.round(r.x - pb.x) : 0)
    var top = pin.top != null ? pin.top : (r ? Math.round(r.y - pb.y) : 0)
    return {
      path: path,
      node: node,
      pin: { left: left, top: top, w: pin.w, h: pin.h },
      box: r,
      parent: pb,
      parentPath: pp,
      prevPin: node.pin && typeof node.pin === 'object' ? clone(node.pin) : null
    }
  }

  function startMove(e) {
    var items = []
    var seen = {}
    for (var i = 0; i < S.sel.length; i++) {
      var p = S.sel[i]
      if (p === 'root' || seen[p]) continue
      seen[p] = 1
      var it = dragItemFor(p)
      if (it) items.push(it)
    }
    if (!items.length) { S.drag = null; return }
    S.drag = {
      items: items,
      primary: S.primary && seen[S.primary] ? S.primary : items[0].path,
      origin: pagePointer(e),
      moved: false,
      alt: !!(e && e.altKey),
      structural: false,
      structureBefore: null,
      targets: null,
      collapse: false
    }
  }

  function onFrameDown(e) {
    if (!S || S.edit) return
    if (S.preview) return          // 预览态禁止选中 / 拖动（点了只当运行态交互）
    if (e && e.button != null && e.button !== 0) return
    var ui = hitPath(e && e.target)
    if (!ui) {
      clearSelection()
      return
    }
    var ent = S.index && S.index.byUi ? S.index.byUi[ui] : null
    if (!ent) return
    var path = ent.path
    var shift = !!(e && e.shiftKey)
    var already = S.sel.indexOf(path) >= 0
    var collapse = false
    S.drag = null
    if (shift) {
      toggleSel(path)
      if (!S.sel.length) {
        renderLayers()
        renderOverlay()
        renderProps()
        return
      }
    } else if (!already) {
      S.sel = [path]
      S.primary = path
    } else {
      S.primary = path
      collapse = S.sel.length > 1
    }
    renderLayers()
    renderProps()
    renderOverlay()
    if (ent.node === S.page.root) return
    startMove(e)
    if (S.drag) S.drag.collapse = collapse
  }

  function unionOfBoxes(boxes) {
    if (!boxes || !boxes.length) return null
    var x1 = boxes[0].x
    var y1 = boxes[0].y
    var x2 = boxes[0].x + boxes[0].w
    var y2 = boxes[0].y + boxes[0].h
    for (var i = 1; i < boxes.length; i++) {
      x1 = Math.min(x1, boxes[i].x)
      y1 = Math.min(y1, boxes[i].y)
      x2 = Math.max(x2, boxes[i].x + boxes[i].w)
      y2 = Math.max(y2, boxes[i].y + boxes[i].h)
    }
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
  }

  function duplicateForDrag() {
    var d = S.drag
    if (!d || !d.items.length) return false
    var before = clone(S.page)
    var added = []
    for (var k = 0; k < d.items.length; k++) {
      var it2 = d.items[k]
      var res = resolve(it2.path)
      if (!res.ok) continue
      var pr = resolve(it2.parentPath)
      if (!pr.ok || !Array.isArray(pr.node.children)) continue
      var idx = pr.node.children.indexOf(res.node)
      if (idx < 0) continue
      var copy = clone(res.node)
      copy.id = uniqueId(S.page.root, (res.node.id || res.node.type || 'node') + '-c')
      copy.pin = {
        left: it2.box ? Math.round(it2.box.x - it2.parent.x) : it2.pin.left,
        top: it2.box ? Math.round(it2.box.y - it2.parent.y) : it2.pin.top,
        w: it2.pin.w,
        h: it2.pin.h
      }
      pr.node.children.splice(idx + 1, 0, copy)
      added.push({ node: copy, box: it2.box, parent: it2.parent })
    }
    if (!added.length) return false
    var items = []
    for (var m = 0; m < added.length; m++) {
      var a = added[m]
      var p2 = pathOfNode(a.node)
      if (!p2) continue
      items.push({
        path: p2, node: a.node, pin: clone(a.node.pin), box: a.box,
        parent: a.parent, parentPath: parentPathOf(p2), prevPin: null
      })
    }
    if (!items.length) return false
    d.items = items
    d.primary = items[0].path
    d.structural = true
    d.structureBefore = before
    d.targets = null
    S.sel = []
    for (var n = 0; n < items.length; n++) S.sel.push(items[n].path)
    S.primary = items[items.length - 1].path
    return true
  }

  function moveDrag(e) {
    var d = S.drag
    if (!d) return
    var pt = pagePointer(e)
    var rawDx = pt.x - d.origin.x
    var rawDy = pt.y - d.origin.y
    if (!d.moved) {
      if (Math.abs(rawDx) < 2 && Math.abs(rawDy) < 2) return
      d.moved = true
      if (d.alt) {
        if (!duplicateForDrag()) { d.alt = false }
        else {
          renderLayers()
          renderProps()
        }
      }
      d.targets = buildSnapTargets(d.primary)
    }
    var dx = Math.round(rawDx)
    var dy = Math.round(rawDy)
    var boxes = []
    var i
    for (i = 0; i < d.items.length; i++) {
      var b = d.items[i].box
      if (!b) continue
      boxes.push({ x: b.x + dx, y: b.y + dy, w: b.w, h: b.h })
    }
    var union = unionOfBoxes(boxes)
    if (!union) return
    var threshold = Math.max(2, SNAP_PX / (S.scale || 1))
    var snap = snapDrag(union, d.targets, threshold)
    dx += snap.dx
    dy += snap.dy
    for (i = 0; i < d.items.length; i++) {
      var it = d.items[i]
      it.node.pin = {
        left: round1(it.pin.left + dx),
        top: round1(it.pin.top + dy),
        w: it.pin.w,
        h: it.pin.h
      }
    }
    renderCanvas()
    renderProps()
    if (snap.gx || snap.gy) drawGuides(guidesFor(union, snap))
  }

  function endDrag() {
    var d = S.drag
    S.drag = null
    if (!S || !d) return
    if (!d.moved) {
      if (d.collapse) {
        S.sel = [d.primary]
        renderLayers()
        renderOverlay()
        renderProps()
      }
      return
    }
    if (d.structural) {
      pushUndo({ kind: 'replace', before: d.structureBefore, after: clone(S.page), label: 'copy' })
      markDirty(true)
      emitReplace(clone(S.page))
      paintAll()
      return
    }
    var ops = []
    var prev = []
    for (var i = 0; i < d.items.length; i++) {
      var it = d.items[i]
      ops.push({ path: it.path + '.pin', value: clone(it.node.pin) })
      prev.push({ path: it.path + '.pin', value: it.prevPin ? clone(it.prevPin) : null })
    }
    pushUndo({ kind: 'patch', ops: clone(ops), prev: prev, label: 'move' })
    markDirty(true)
    emitPatch(ops)
    paintAll()
  }

  function onOverlayDown(e) {
    if (!S || S.edit) return
    var t = e && e.target
    var dir = t && t.getAttribute ? t.getAttribute('data-dir') : ''
    if (!dir) return
    if (e.preventDefault) e.preventDefault()
    var path = (t.getAttribute && t.getAttribute('data-sel-path')) || S.primary
    if (!path || path === 'root') return
    var res = resolve(path)
    if (!res.ok) return
    var it = dragItemFor(path)
    if (!it || !it.box) return
    S.drag = null
    S.resize = {
      path: path,
      dir: dir,
      origin: pagePointer(e),
      start: { left: it.pin.left, top: it.pin.top, w: it.pin.w, h: it.pin.h },
      box: it.box,
      parent: it.parent,
      prevPin: it.prevPin,
      live: null,
      moved: false
    }
  }

  function moveResize(e) {
    var rz = S.resize
    if (!rz) return
    var pt = pagePointer(e)
    var dx = Math.round(pt.x - rz.origin.x)
    var dy = Math.round(pt.y - rz.origin.y)
    if (!rz.moved) {
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return
      rz.moved = true
    }
    var pin = { left: rz.start.left, top: rz.start.top, w: rz.start.w, h: rz.start.h }
    var dir = rz.dir
    if (dir.indexOf('e') >= 0) pin.w = rz.start.w + dx
    if (dir.indexOf('w') >= 0) {
      pin.w = rz.start.w - dx
      pin.left = rz.start.left + dx
    }
    if (dir.indexOf('s') >= 0) pin.h = rz.start.h + dy
    if (dir.indexOf('n') >= 0) {
      pin.h = rz.start.h - dy
      pin.top = rz.start.top + dy
    }
    pin.w = Math.max(PIN_MIN, Math.round(pin.w))
    pin.h = Math.max(PIN_MIN, Math.round(pin.h))
    var ratio = rz.start.w / (rz.start.h || 1)
    if (e && e.shiftKey) {
      var useH = Math.abs(pin.h - rz.start.h) > Math.abs(pin.w - rz.start.w)
      if (useH) pin.w = Math.max(PIN_MIN, Math.round(pin.h * ratio))
      else pin.h = Math.max(PIN_MIN, Math.round(pin.w / ratio))
      if (dir.indexOf('w') >= 0) pin.left = rz.start.left + (rz.start.w - pin.w)
      if (dir.indexOf('n') >= 0) pin.top = rz.start.top + (rz.start.h - pin.h)
    }
    if (e && e.altKey) {
      var cx = rz.start.left + rz.start.w / 2
      var cy = rz.start.top + rz.start.h / 2
      pin.left = Math.round(cx - pin.w / 2)
      pin.top = Math.round(cy - pin.h / 2)
    }
    rz.live = pin
    var res = resolve(rz.path)
    if (res.ok) res.node.pin = clone(pin)
    renderCanvas()
  }

  function endResize() {
    var rz = S.resize
    S.resize = null
    if (!S || !rz) return
    if (!rz.moved || !rz.live) {
      renderCanvas()
      return
    }
    var ops = [{ path: rz.path + '.pin', value: clone(rz.live) }]
    var prev = [{ path: rz.path + '.pin', value: rz.prevPin ? clone(rz.prevPin) : null }]
    pushUndo({ kind: 'patch', ops: clone(ops), prev: prev, label: 'resize' })
    markDirty(true)
    emitPatch(ops)
    paintAll()
  }

  function onDocPointerMove(e) {
    if (!S || S.edit) return
    if (S.resize) { moveResize(e); return }
    if (S.drag) moveDrag(e)
  }

  function onDocPointerUp() {
    if (!S) return
    if (S.resize) { endResize(); return }
    if (S.drag) endDrag()
  }

  // ══════════════════════════════════════════════════════════════════════
  // 双击改字（就地编辑）
  // ══════════════════════════════════════════════════════════════════════
  function editFieldOf(node) {
    if (!node || !node.type) return ''
    var t = node.type
    if (t === 'text' || t === 'button' || t === 'badge') return 'text'
    if (t === 'switch') return 'label'
    if (t === 'input') return node.value != null ? 'value' : 'label'
    if (t === 'avatar') return node.text != null ? 'text' : 'alt'
    if (t === 'image') return 'alt'
    return ''
  }

  function fontPxOf(node) {
    var ui = S.ui
    var n = Number(node.size)
    if (!isFinite(n) || n <= 0) {
      var role = node.role && ui.ROLE_SIZE ? ui.ROLE_SIZE[node.role] : null
      n = role || (node.type === 'button' ? 14 : 14)
    }
    return Math.max(11, Math.round(n * (S.scale || 1)))
  }

  function onFrameDblClick(e) {
    if (!S || S.edit) return
    if (S.preview) return          // 预览态不进入双击改字
    var ui = hitPath(e && e.target)
    if (!ui) return
    var ent = S.index && S.index.byUi ? S.index.byUi[ui] : null
    if (!ent) return
    var node = ent.node
    if (node === S.page.root) return
    var field = editFieldOf(node)
    if (!field) return
    var r = rectFor(ent.path)
    if (!r) return
    selectPath(ent.path)
    var sc = S.scale || 1
    var ta = h('textarea', { class: 'ccv2-edit', 'data-ccv2-edit': ent.path })
    ta.value = node[field] == null ? '' : String(node[field])
    ta.style.cssText = 'left:' + px(r.x * sc) + ';top:' + px(r.y * sc) +
      ';width:' + px(Math.max(60, r.w * sc)) + ';height:' + px(Math.max(26, r.h * sc)) +
      ';font-size:' + fontPxOf(node) + 'px;line-height:1.35'
    S.edit = { path: ent.path, field: field, el: ta }
    ta.addEventListener('keydown', onEditKey)
    ta.addEventListener('blur', function () { commitEdit() })
    S.dom.overlay.appendChild(ta)
    if (ta.focus) ta.focus()
    try { if (ta.setSelectionRange) ta.setSelectionRange(ta.value.length, ta.value.length) } catch (_) {}
  }

  function onEditKey(ev) {
    var ed = S.edit
    if (!ed || !ev) return
    var ta = ed.el
    if (ev.key === 'Escape') {
      if (ev.preventDefault) ev.preventDefault()
      commitEdit()
      return
    }
    if (ev.key === 'Enter') {
      if (ev.preventDefault) ev.preventDefault()
      var v = String(ta.value == null ? '' : ta.value)
      var pos = typeof ta.selectionStart === 'number' ? ta.selectionStart : v.length
      ta.value = v.slice(0, pos) + '\n' + v.slice(pos)
      try { if (ta.setSelectionRange) ta.setSelectionRange(pos + 1, pos + 1) } catch (_) {}
    }
  }

  function commitEdit() {
    var ed = S.edit
    if (!ed) return
    S.edit = null
    var res = resolve(ed.path)
    var val = String(ed.el && ed.el.value != null ? ed.el.value : '')
    if (!res.ok) { renderCanvas(); return }
    var old = res.node[ed.field]
    var oldS = old == null ? '' : String(old)
    if (oldS === val) { renderCanvas(); return }
    commitOps([{ path: ed.path + '.' + ed.field, value: val }], 'text', true)
  }

  // ══════════════════════════════════════════════════════════════════════
  // 预览模式（2026-11-29 · 方案 A）：进运行态试交互，只改本地、不改数据
  //   · 表头「▶ 预览」；Esc 或再点「■ 退出预览」退出，选中态清空
  //   · 动作来自页面数据的 node.on.click（不靠渲染器的 data-go，B 档五种动作才都能跑）
  //   · 开关切 aria-checked + 轨道视觉；输入框 contenteditable；值只存 S.previewState
  //   · 不选中、不拖动、不双击改字；右栏只显示一条预览提示
  //
  // 2026-11-30（方案 B）：动作语法与语义
  //   go:页面名      跳到该页（按 pages[i].name 匹配；成功时把当前页 push 进预览历史栈）
  //   back:          回预览历史里的上一页（栈空 → 忽略 + 原地闪一下）
  //   toggle:目标    切换目标显隐（本地预览态）
  //   show:目标      显示目标
  //   hide:目标      隐藏目标
  //   目标 = 元素 id（c1）或相对路径（root.children[1]）/ data-ui-path；解析一律 trim
  //   未知动作 → console.warn + 原地闪一下，绝不假装跳页
  //   显隐：给 DOM 加 data-preview-hidden="1"（CSS 里 display:none），**不写 spec**；
  //         退出预览重绘即全部消失；重绘后由 S.previewState.hide 重新挂上
  // ══════════════════════════════════════════════════════════════════════
  function copyPreviewState() {
    // hide: {'<pageId>|<data-ui-path>': true} —— 只记本地显隐，退出预览随 previewState 一起丢
    return { sw: {}, input: {}, hide: {} }
  }

  // 动作字符串 → { kind, target, raw }；首尾空格容忍；认不出给 kind='unknown'
  function parseAction(raw) {
    var s = String(raw == null ? '' : raw).trim()
    if (!s) return null
    var i = s.indexOf(':')
    if (i < 0) return { kind: 'unknown', target: '', raw: s }
    var kind = s.slice(0, i).trim().toLowerCase()
    var target = s.slice(i + 1).trim()
    if (kind === 'back') return { kind: 'back', target: '', raw: s }
    if ((kind === 'go' || kind === 'toggle' || kind === 'show' || kind === 'hide') && target) {
      return { kind: kind, target: target, raw: s }
    }
    return { kind: 'unknown', target: target, raw: s }
  }

  function nodeActionOf(node) {
    if (!node || !node.on || typeof node.on !== 'object') return null
    if (typeof node.on.click !== 'string') return null
    return parseAction(node.on.click)
  }

  function actionDescOf(a) {
    if (!a) return ''
    if (a.kind === 'go') return '跳到「' + a.target + '」'
    if (a.kind === 'back') return '返回上一页'
    if (a.kind === 'toggle') return '切换「' + a.target + '」'
    if (a.kind === 'show') return '显示「' + a.target + '」'
    if (a.kind === 'hide') return '隐藏「' + a.target + '」'
    return '无法识别「' + a.raw + '」'
  }

  function previewWarn(msg) {
    try {
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[ui-view2] ' + msg)
      }
    } catch (_) {}
  }

  function findPageByName(name) {
    if (!S) return null
    var want = String(name == null ? '' : name).trim()
    if (!want) return null
    for (var i = 0; i < S.pages.length; i++) {
      if (String(S.pages[i].name == null ? '' : S.pages[i].name).trim() === want) return S.pages[i]
    }
    return null
  }

  // 预览历史栈：进预览清空；每次 go: 成功前把当前页 push 进来
  function previewPushHistory() {
    if (!S || !S.preview) return
    if (!Array.isArray(S.previewStack)) S.previewStack = []
    S.previewStack.push(S.pageId)
  }

  function previewGoPage(id) {
    if (!S || !S.preview || !id || id === S.pageId) return false
    previewPushHistory()
    navigate(id)
    return true
  }

  function previewBack() {
    if (!S || !S.preview) return false
    if (!Array.isArray(S.previewStack) || !S.previewStack.length) return false
    var id = S.previewStack.pop()
    if (!id || id === S.pageId) return false
    navigate(id)
    return true
  }

  // 按 data-ui-path 到当前页节点（预览态开关的初始 on 值从页面数据读）
  function previewNodeOf(el) {
    if (!S || !el || !el.getAttribute) return null
    var p = el.getAttribute('data-ui-path')
    if (!p) return null
    var ent = S.index && S.index.byUi ? S.index.byUi[p] : null
    return ent ? ent.node : null
  }

  // 目标解析：元素 id（c1）或相对路径（root.children[1]）/ data-ui-path → data-ui-path
  //   找不到返回 ''（调用方负责闪光 + log，不制造假反馈）
  function previewTargetPath(target) {
    if (!S || !S.index) return ''
    var t = String(target == null ? '' : target).trim()
    if (!t) return ''
    var key
    if (S.index.byUi) {
      for (key in S.index.byUi) {
        if (!Object.prototype.hasOwnProperty.call(S.index.byUi, key)) continue
        var ent = S.index.byUi[key]
        if (ent && ent.node && String(ent.node.id || '') === t) return key
      }
    }
    if (t === 'root') return 'root'
    if (S.index.byV2 && S.index.byV2[t] != null) return S.index.byV2[t]
    // 渲染器的 data-ui-path 本身就是 root.xxx：允许直接写 data-ui-path
    if (t.indexOf('root.') === 0 && S.index.byUi && S.index.byUi[t]) return t
    return ''
  }

  function elByUiPath(uiPath) {
    if (!S || !S.dom || !S.dom.frame) return null
    var list = S.dom.frame.querySelectorAll('[data-ui-path]')
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].getAttribute('data-ui-path') || '') === String(uiPath)) return list[i]
    }
    return null
  }

  function previewHideKey(uiPath) {
    return String((S && S.pageId) || '') + '|' + String(uiPath || '')
  }

  function isPreviewHidden(el) {
    return !!(el && el.getAttribute && el.getAttribute('data-preview-hidden') === '1')
  }

  function applyPreviewHiddenDom(el, hidden) {
    if (!el || !el.setAttribute) return false
    if (hidden) {
      el.setAttribute('data-preview-hidden', '1')
      try { if (el.style) el.style.display = 'none' } catch (_) {}
    } else {
      el.removeAttribute('data-preview-hidden')
      try { if (el.style) el.style.display = '' } catch (_) {}
    }
    return true
  }

  // 本地显隐：只动 DOM + S.previewState.hide，**不写 spec、不发回调**
  function previewSetHidden(uiPath, hidden) {
    if (!S || !uiPath) return false
    var el = elByUiPath(uiPath)
    if (!el) return false
    applyPreviewHiddenDom(el, hidden)
    if (S.previewState) {
      var k = previewHideKey(uiPath)
      if (hidden) S.previewState.hide[k] = true
      else delete S.previewState.hide[k]
    }
    return true
  }

  // 执行一条已解析的预览动作（actEl 只用于原地闪一下）
  function runPreviewAction(a, actEl) {
    if (!S || !S.preview || !a) return false
    if (a.kind === 'go') {
      var target = findPageByName(a.target)
      if (target) return previewGoPage(target.id)
      flashPreviewNoGo(actEl)
      previewWarn('预览：找不到目标页面「' + a.target + '」')
      return false
    }
    if (a.kind === 'back') {
      if (previewBack()) return true
      flashPreviewNoGo(actEl)   // 栈空：轻微提示（原地闪），不跳出预览
      return false
    }
    if (a.kind === 'toggle' || a.kind === 'show' || a.kind === 'hide') {
      var ui = previewTargetPath(a.target)
      if (!ui) {
        flashPreviewNoGo(actEl)
        previewWarn('预览：找不到目标元素「' + a.target + '」')
        return false
      }
      var next = a.kind === 'toggle'
        ? !isPreviewHidden(elByUiPath(ui))
        : (a.kind === 'hide')
      return previewSetHidden(ui, next)
    }
    flashPreviewNoGo(actEl)
    previewWarn('预览：无法识别的动作「' + a.raw + '」')
    return false
  }

  function togglePreview() {
    if (!S) return
    if (S.preview) exitPreview()
    else enterPreview()
  }

  function updatePreviewUI() {
    if (!S || !S.dom) return
    var on = !!S.preview
    if (S.dom.root) {
      if (on) S.dom.root.setAttribute('data-preview', '1')
      else S.dom.root.removeAttribute('data-preview')
    }
    var b = S.dom.btnPreview
    if (!b) return
    b.textContent = on ? '■ 退出预览' : '▶ 预览'
    b.setAttribute('aria-pressed', on ? 'true' : 'false')
    b.setAttribute('title', on
      ? '退出预览（Esc）'
      : '预览：点按钮可跳转/返回/切换显隐、开关可切换、输入框可打字（Esc 退出）')
    b.setAttribute('class', 'ccv2-btn ccv2-previewbtn' + (on ? ' is-on' : ''))
  }

  function enterPreview() {
    if (!S || S.preview) return
    S.preview = true
    S.previewState = copyPreviewState()
    S.previewStack = []     // 预览历史栈：每次进入都清空（back: 只认本次预览里的跳转）
    S.previewPending = null
    S.sel = []              // 进预览先清空选中（不许带着编辑态选中框跑）
    S.primary = ''
    closeMenus()
    updatePreviewUI()
    renderLayers()
    renderOverlay()
    renderProps()           // 右栏换成预览提示
    decoratePreviewDom()    // 开关 aria-checked / 输入框 contenteditable
  }

  function exitPreview() {
    if (!S || !S.preview) return
    S.preview = false
    S.previewState = null   // 本地预览态全部丢弃（含 sw / input / hide）
    S.previewStack = []
    S.previewPending = null
    S.sel = []
    S.primary = ''
    updatePreviewUI()
    renderLayers()
    renderCanvas()          // 按页面数据重绘：开关/输入框/显隐回到原样，且不发任何回调
    renderProps()
  }

  // 按 data-ui-path 到当前页节点（预览态开关的初始 on 值从页面数据读）
  function previewNodeOf(el) {
    if (!S || !el || !el.getAttribute) return null
    var p = el.getAttribute('data-ui-path')
    if (!p) return null
    var ent = S.index && S.index.byUi ? S.index.byUi[p] : null
    return ent ? ent.node : null
  }

  // 开关轨道的视觉：与渲染器同一套 token（纸面深/浅色都跟着变）
  function paintSwitchPreview(track, on) {
    if (!track || !track.style) return
    var accent = 'var(--dsw-alias-brand-primary,#2f6fed)'
    var off = 'var(--dsw-alias-border-l1,#e3e6ea)'
    track.style.cssText = 'margin-left:auto;width:36px;height:20px;border-radius:10px;position:relative;background:' +
      (on ? accent : off) + ';'
    var knob = track.children && track.children.length ? track.children[0] : null
    if (knob && knob.style) {
      knob.style.cssText = 'position:absolute;top:2px;' + (on ? 'right:2px' : 'left:2px') +
        ';width:16px;height:16px;border-radius:8px;background:#fff;'
    }
  }

  function setSwitchPreview(sw, on) {
    if (!sw || !sw.getAttribute) return
    sw.setAttribute('data-preview-on', on ? '1' : '0')
    sw.setAttribute('aria-checked', on ? 'true' : 'false')
    var row = sw.children && sw.children.length ? sw.children[0] : null
    var track = row && row.children ? row.children[1] : null
    paintSwitchPreview(track, on)
  }

  // 进入预览 / 每次重绘后：把运行态挂到真实 DOM 上（不改 spec）
  function decoratePreviewDom() {
    if (!S || !S.preview || !S.dom || !S.dom.frame) return
    var frame = S.dom.frame
    var i
    var sws = frame.querySelectorAll('[data-ui-type="switch"]')
    for (i = 0; i < sws.length; i++) {
      var sw = sws[i]
      var key = String(sw.getAttribute('data-ui-path') || '')
      var node = previewNodeOf(sw)
      var on = !!(node && node.on)
      if (S.previewState && Object.prototype.hasOwnProperty.call(S.previewState.sw, key)) {
        on = !!S.previewState.sw[key]
      }
      setSwitchPreview(sw, on)
    }
    var ins = frame.querySelectorAll('[data-ui-type="input"]')
    for (i = 0; i < ins.length; i++) {
      var wrapEl = ins[i]
      var kids = wrapEl.children || []
      var fld = kids.length ? kids[kids.length - 1] : null
      if (!fld || !fld.setAttribute) continue
      var fkey = String(wrapEl.getAttribute('data-ui-path') || '')
      var typed = S.previewState && Object.prototype.hasOwnProperty.call(S.previewState.input, fkey)
        ? String(S.previewState.input[fkey]) : null
      if (typed != null) fld.textContent = typed
      fld.setAttribute('contenteditable', 'true')
      fld.setAttribute('spellcheck', 'false')
      fld.setAttribute('data-preview-input', fkey)
      fld.setAttribute('data-preview-value', String(fld.textContent == null ? '' : fld.textContent))
    }
    reapplyPreviewHidden()
  }

  // 重绘后把本地显隐重新挂上（keys 形如 '<pageId>|<data-ui-path>'，只认当前页）
  function reapplyPreviewHidden() {
    if (!S || !S.previewState || !S.previewState.hide) return
    var prefix = String(S.pageId || '') + '|'
    for (var k in S.previewState.hide) {
      if (!Object.prototype.hasOwnProperty.call(S.previewState.hide, k) || !S.previewState.hide[k]) continue
      if (k.indexOf(prefix) !== 0) continue
      var el = elByUiPath(k.slice(prefix.length))
      if (el) applyPreviewHiddenDom(el, true)
    }
    // 面板行在预览态点的「别的页的显隐动作」：页数据到了再执行一次
    var pend = S.previewPending
    if (pend && pend.pageId === S.pageId &&
      (pend.kind === 'toggle' || pend.kind === 'show' || pend.kind === 'hide')) {
      S.previewPending = null
      runPreviewAction({ kind: pend.kind, target: pend.target, raw: pend.raw || '' }, null)
    }
  }

  function previewClosest(el, kind, stop) {
    var n = el
    while (n && n !== stop) {
      if (n.getAttribute) {
        if (kind === 'go') {
          if (n.getAttribute('data-go') != null) return n
        } else if (kind === 'switch') {
          if (n.getAttribute('data-ui-type') === 'switch') return n
        } else if (kind === 'input') {
          if (n.getAttribute('data-ui-type') === 'input') return n
        }
      }
      n = n.parentNode
    }
    return null
  }

  function flashPreviewNoGo(el) {
    if (!el || !el.setAttribute) return
    var cls = String(el.getAttribute('class') || '')
    if (cls.indexOf('ccv2-nogo') < 0) el.setAttribute('class', (cls ? cls + ' ' : '') + 'ccv2-nogo')
    try {
      setTimeout(function () {
        if (!el || !el.getAttribute) return
        var cur = String(el.getAttribute('class') || '')
        el.setAttribute('class', cur.replace(/(?:^|\s)ccv2-nogo\b/g, '').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, ''))
      }, 560)
    } catch (_) {}
  }

  // 预览态点击委托（挂在 .ccv2-frame 上，只此一份；退出预览后事件直接忽略）
  //   动作从页面数据来（data-ui-path → node.on.click），所以 back/toggle/show/hide
  //   不依赖渲染器是否输出 data-go；data-go 只作兜底（老 DOM / 渲染器直出的场景）
  function onFramePreviewClick(e) {
    if (!S || !S.preview) return
    var frame = S.dom.frame
    var t = e && e.target
    var n = t
    var actEl = null
    var act = null
    while (n && n !== frame) {
      if (n.getAttribute && n.getAttribute('data-ui-path') != null) {
        var nd = previewNodeOf(n)
        var a = nodeActionOf(nd)
        if (!a) {
          var rawGo = n.getAttribute('data-go')
          if (rawGo != null) a = parseAction(rawGo)
        }
        if (a) { actEl = n; act = a; break }
      }
      n = n.parentNode
    }
    if (act) {
      if (e.preventDefault) e.preventDefault()
      runPreviewAction(act, actEl)
      return
    }
    var sw = previewClosest(t, 'switch', frame)
    if (sw) {
      if (e.preventDefault) e.preventDefault()
      var swKey = String(sw.getAttribute('data-ui-path') || '')
      var next = String(sw.getAttribute('data-preview-on') || '0') !== '1'
      if (!S.previewState) S.previewState = copyPreviewState()
      S.previewState.sw[swKey] = next   // 只改本地预览态，不写 spec、不发 onPatch
      setSwitchPreview(sw, next)
      return
    }
    var inWrap = previewClosest(t, 'input', frame)
    if (inWrap) {
      // 让 contenteditable 拿焦点即可；不阻止默认行为（否则点不出光标）
      var kids = inWrap.children || []
      var fld = kids.length ? kids[kids.length - 1] : null
      if (fld && typeof fld.focus === 'function') { try { fld.focus() } catch (_) {} }
    }
  }

  // 输入框打字：只把文本记进 S.previewState.input（退出即丢，不写 spec）
  function onPreviewInput(e) {
    if (!S || !S.preview) return
    var n = e && e.target
    while (n && n !== S.dom.frame && !(n.getAttribute && n.getAttribute('data-preview-input') != null)) {
      n = n.parentNode
    }
    if (!n || n === S.dom.frame) return
    var key = String(n.getAttribute('data-preview-input') || '')
    if (!key) return
    var v = String(n.textContent == null ? '' : n.textContent)
    if (!S.previewState) S.previewState = copyPreviewState()
    S.previewState.input[key] = v
    n.setAttribute('data-preview-value', v)
  }

  // ══════════════════════════════════════════════════════════════════════
  // 键盘
  // ══════════════════════════════════════════════════════════════════════
  function onDocKey(e) {
    if (!S || S.edit) return
    if (S.preview) {
      // 预览态只认 Esc；其它编辑快捷键（撤销/删除/方向键）一律不生效
      var pk = e && e.key ? String(e.key) : ''
      if (pk === 'Escape' || pk === 'Esc') {
        if (e.preventDefault) e.preventDefault()
        if (S._escAte) { S._escAte = false; return }
        exitPreview()
      }
      return
    }
    var t = e && e.target
    var tag = t && t.tagName ? String(t.tagName).toLowerCase() : ''
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return
    var k = e && e.key ? String(e.key) : ''
    var mod = !!(e && (e.ctrlKey || e.metaKey))
    if (mod && (k === 'z' || k === 'Z')) {
      if (e.preventDefault) e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
      return
    }
    if (mod && (k === 'y' || k === 'Y')) {
      if (e.preventDefault) e.preventDefault()
      redo()
      return
    }
    if (mod && (k === 'd' || k === 'D')) {
      if (e.preventDefault) e.preventDefault()
      duplicateSelection()
      return
    }
    if (k === 'Delete' || k === 'Backspace') {
      if (e.preventDefault) e.preventDefault()
      deleteSelection()
      return
    }
    if (k === 'Escape') {
      // 表头菜单开着时 Esc 只收菜单（_awayKey 先跑并置标记），不要顺手把选中也清了
      if (S._escAte) {
        S._escAte = false
        if (e.preventDefault) e.preventDefault()
        return
      }
      if (S.drag && S.drag.moved) { cancelDrag(); return }
      if (S.resize && S.resize.moved) { cancelResize(); return }
      clearSelection()
      return
    }
    if (k.indexOf('Arrow') === 0) {
      if (e.preventDefault) e.preventDefault()
      nudge(k, !!(e && e.shiftKey))
    }
  }

  function nudge(key, big) {
    if (!S || !S.sel.length) return
    var step = big ? 10 : 1
    var dx = key === 'ArrowLeft' ? -step : (key === 'ArrowRight' ? step : 0)
    var dy = key === 'ArrowUp' ? -step : (key === 'ArrowDown' ? step : 0)
    var ops = []
    for (var i = 0; i < S.sel.length; i++) {
      var path = S.sel[i]
      var res = resolve(path)
      if (!res.ok || res.node === S.page.root) continue
      var pin = pinInfo(res.node, path)
      if (dx) {
        if (pin.cx != null) pin.cx = round1(pin.cx + dx)
        else if (pin.right != null && pin.left == null) pin.right = round1(pin.right - dx)
        else pin.left = round1((pin.left || 0) + dx)
      }
      if (dy) {
        if (pin.cy != null) pin.cy = round1(pin.cy + dy)
        else if (pin.bottom != null && pin.top == null) pin.bottom = round1(pin.bottom - dy)
        else pin.top = round1((pin.top || 0) + dy)
      }
      ops.push({ path: path + '.pin', value: pin })
    }
    if (!ops.length) return
    commitOps(ops, 'nudge')
  }

  function deleteSelection() {
    if (!S || !S.sel.length) return
    var targets = []
    for (var i = 0; i < S.sel.length; i++) {
      var p = S.sel[i]
      if (p === 'root') continue
      var res = resolve(p)
      if (!res.ok) continue
      targets.push({ node: res.node, pp: parentPathOf(p) })
    }
    if (!targets.length) return
    structureCommit(function () {
      for (var k = 0; k < targets.length; k++) {
        var t = targets[k]
        var pr = resolve(t.pp)
        if (!pr.ok || !Array.isArray(pr.node.children)) continue
        var idx = pr.node.children.indexOf(t.node)
        if (idx >= 0) pr.node.children.splice(idx, 1)
      }
      S.sel = []
      S.primary = ''
    }, 'delete')
  }

  function duplicateSelection() {
    if (!S || !S.sel.length) return
    var plan = []
    var i
    for (i = 0; i < S.sel.length; i++) {
      var p = S.sel[i]
      if (p === 'root') continue
      var res = resolve(p)
      if (!res.ok) continue
      plan.push({ node: res.node, pp: parentPathOf(p), path: p })
    }
    if (!plan.length) return
    var copies = []
    structureCommit(function () {
      for (var k = 0; k < plan.length; k++) {
        var it = plan[k]
        var pr = resolve(it.pp)
        if (!pr.ok || !Array.isArray(pr.node.children)) continue
        var idx = pr.node.children.indexOf(it.node)
        if (idx < 0) continue
        var copy = clone(it.node)
        copy.id = uniqueId(S.page.root, (it.node.id || it.node.type || 'node') + '-c')
        if (it.node.pin) copy.pin = clone(it.node.pin)
        else {
          var box = rectFor(it.path)
          var pb = parentBoxFor(it.pp)
          if (box && pb) {
            copy.pin = {
              left: Math.round(box.x - pb.x + 8),
              top: Math.round(box.y - pb.y + 8),
              w: Math.round(box.w) || 100,
              h: Math.round(box.h) || 40
            }
          }
        }
        pr.node.children.splice(idx + 1, 0, copy)
        copies.push(pathOfNode(copy))
      }
      S.sel = copies.slice()
      S.primary = copies.length ? copies[copies.length - 1] : ''
    }, 'duplicate')
  }

  function cancelDrag() {
    var d = S.drag
    S.drag = null
    if (!d) return
    if (d.structural && d.structureBefore) {
      S.page = d.structureBefore
    } else {
      for (var i = 0; i < d.items.length; i++) {
        var it = d.items[i]
        if (it.prevPin) it.node.pin = clone(it.prevPin)
        else delete it.node.pin
      }
    }
    S.sel = []
    S.primary = ''
    paintAll()
  }

  function cancelResize() {
    var rz = S.resize
    S.resize = null
    if (!rz) return
    var res = resolve(rz.path)
    if (res.ok) {
      if (rz.prevPin) res.node.pin = clone(rz.prevPin)
      else delete res.node.pin
    }
    paintAll()
  }

  // ══════════════════════════════════════════════════════════════════════
  // 缩放
  // ══════════════════════════════════════════════════════════════════════
  // 适应宽度：沿用旧视图算法（FIT_GUTTER=52：左右各 16 padding + 纸边 2 + 滚动条余量 16；
  //   只缩不放；缩到 10% 为止；量不到宽度就交回 100%）
  function fitScale() {
    var st = S.dom && S.dom.stage ? S.dom.stage : null
    var availW = st && st.clientWidth ? Number(st.clientWidth) : 0
    var pageW = S.page.size[0] || 400
    if (availW <= 0) return 1
    var usable = availW - 52
    if (usable <= 0) return 1
    if (pageW > usable) return Math.max(0.1, Math.floor((usable / pageW) * 1000) / 1000)
    return 1
  }

  function setZoom(mode) {
    if (!S) return
    S.zoomMode = mode
    S.scale = mode === 'fit' ? fitScale() : Number(mode) || 1
    renderCanvas()
    updateZoomUI()
  }

  function updateZoomUI() {
    if (!S || !S.dom) return
    var i
    var pct = Math.round((S.scale || 1) * 100) + '%'
    // 触发按钮上显示当前比例（<700px 时 CSS 把文字藏起来、只留图标，菜单不变）
    if (S.dom.zoomLabel) S.dom.zoomLabel.textContent = pct + ' ▾'
    else if (S.dom.zoomBtn) S.dom.zoomBtn.textContent = pct + ' ▾'
    var btns = S.dom.zoomBtns || []
    for (i = 0; i < btns.length; i++) {
      var b = btns[i]
      var active
      if (b._mode === 'fit') active = S.zoomMode === 'fit'
      else active = S.zoomMode !== 'fit' && Math.abs(Number(b._mode) - S.scale) < 0.001
      b.setAttribute('aria-pressed', active ? 'true' : 'false')
    }
  }

  function onWinResize() {
    if (!S || S.zoomMode !== 'fit') return
    var next = fitScale()
    if (Math.abs(next - S.scale) < 0.001) return
    S.scale = next
    renderCanvas()
    updateZoomUI()
  }

  // ══════════════════════════════════════════════════════════════════════
  // 骨架 / 表头 / 全量重绘
  // ══════════════════════════════════════════════════════════════════════
  function buildChrome(host) {
    var dark = isDark()
    host.innerHTML = ''
    var rootEl = h('div', { class: 'ccv2', 'data-ccv2': '1' })
    if (dark) rootEl.setAttribute('data-ccv2-dark', '1')

    // ── 表头：一整排（高 42px）──────────────────────────────────────
    //   [客户端项目选择器槽] │ ＋页面 │ ⇩导出 │ ↶ ↷ │ ●保存 │ …… │ 页面小字 · [71% ▾]
    //   2026-11-28 主人选 C：项目行 / 标题行 / 缩放行合成这一排；项目选择器由客户端画进槽
    var head = h('div', { class: 'ccv2-head' })
    S.dom.projSlot = h('div', { class: 'ccv2-projslot', 'data-ccv2-projslot': '1' })
    if (!S.renderProjectBar) {
      // 兜底：没给客户端回调时（独立挂载 / 测试），视图自己显示项目名和页数
      var title = h('div', { class: 'ccv2-title' })
      S.dom.proj = h('span', { class: 'ccv2-proj' })
      S.dom.count = h('span', { class: 'ccv2-count' })
      title.appendChild(S.dom.proj)
      title.appendChild(S.dom.count)
      S.dom.projSlot.appendChild(title)
    }
    head.appendChild(S.dom.projSlot)
    head.appendChild(h('span', { class: 'ccv2-sep' }))

    var actions = h('div', { class: 'ccv2-actions' })
    actions.appendChild(mkAction('＋页面', 'new-page', 'p'))
    actions.appendChild(h('span', { class: 'ccv2-sep' }))

    // 导出：图标按钮 ⇩，点开是小菜单（导出 JSON / 导出 HTML）
    var exportWrap = h('div', { class: 'ccv2-menuwrap' })
    S.dom.btnExport = mkBarBtn('⇩', 'export', '导出', '导出（JSON / HTML）')
    var exportMenu = h('div', { class: 'ccv2-menu', 'data-ccv2-menu': 'export', role: 'menu' })
    exportMenu.setAttribute('hidden', '')
    S.dom.exportMenu = exportMenu
    var exportItems = [
      { act: 'export-json', text: '导出 JSON' },
      { act: 'export-html', text: '导出 HTML' }
    ]
    for (var ei = 0; ei < exportItems.length; ei++) {
      ;(function (it) {
        var b = h('button', { class: 'ccv2-menuit', 'data-ccv2-act': it.act, type: 'button', role: 'menuitem' })
        b.textContent = it.text
        b.addEventListener('click', function (e) {
          try { e.preventDefault() } catch (_) {}
          try { e.stopPropagation() } catch (_) {}
          onAction(it.act)
          closeMenus()
        })
        exportMenu.appendChild(b)
      })(exportItems[ei])
    }
    exportWrap.appendChild(S.dom.btnExport)
    exportWrap.appendChild(exportMenu)
    actions.appendChild(exportWrap)

    S.dom.btnUndo = mkBarBtn('↶', 'undo', '撤销', '撤销（Ctrl+Z）')
    S.dom.btnRedo = mkBarBtn('↷', 'redo', '重做', '重做（Ctrl+Y）')
    actions.appendChild(S.dom.btnUndo)
    actions.appendChild(S.dom.btnRedo)

    // 保存状态：小圆点 + 悬停 title（未保存时变色）；可读文字藏在 .ccv2-sr（屏幕阅读器/测试用）
    S.dom.save = h('span', { class: 'ccv2-save', 'data-state': 'saved', title: '已保存' })
    S.dom.dot = h('span', { class: 'ccv2-dot', 'aria-hidden': 'true' })
    S.dom.saveText = h('span', { class: 'ccv2-sr' })
    S.dom.save.appendChild(S.dom.dot)
    S.dom.save.appendChild(S.dom.saveText)
    actions.appendChild(S.dom.save)
    head.appendChild(actions)

    // 右侧：页面小字 + 缩放下拉（沿用原来的比例清单，菜单在按钮下方展开）
    var rightGroup = h('div', { class: 'ccv2-hright' })
    S.dom.cap = h('span', { class: 'ccv2-cap' })
    S.dom.zoomWrap = h('div', { class: 'ccv2-zoomwrap' })
    S.dom.zoomBtns = []
    var zooms = [
      { mode: 0.25, label: '25%' }, { mode: 0.5, label: '50%' },
      { mode: 1, label: '100%' }, { mode: 2, label: '200%' },
      { mode: 'fit', label: '适应宽度' }
    ]

    var zoomMenu = h('div', { class: 'ccv2-zoommenu', 'data-zoom-menu': '1' })
    zoomMenu.setAttribute('hidden', '')
    S.dom.zoomMenu = zoomMenu
    for (var i = 0; i < zooms.length; i++) {
      var zb = h('button', { class: 'ccv2-zoomit', type: 'button', 'data-zoom': String(zooms[i].mode) })
      zb.textContent = zooms[i].label
      zb._mode = zooms[i].mode
      zb.setAttribute('aria-pressed', 'false')
      ;(function (mode) {
        zb.addEventListener('click', function (e) {
          try { e.stopPropagation() } catch (_) {}
          setZoom(mode)
          closeMenus()
        })
      })(zooms[i].mode)
      S.dom.zoomBtns.push(zb)
      zoomMenu.appendChild(zb)
    }

    // 触发按钮：平时显示当前比例（71% ▾）；<700px 由 CSS 换成图标，点开还是这份菜单
    S.dom.zoomBtn = h('button', {
      class: 'ccv2-zoom', type: 'button', 'data-zoom-trigger': '1',
      'aria-haspopup': 'true', 'aria-expanded': 'false', title: '缩放'
    })
    S.dom.zoomLabel = h('span', { class: 'ccv2-zoom-label' })
    S.dom.zoomLabel.textContent = '100%'
    S.dom.zoomIco = h('span', { class: 'ccv2-zoom-ico', 'aria-hidden': 'true' })
    S.dom.zoomIco.textContent = '⛶'
    S.dom.zoomBtn.appendChild(S.dom.zoomLabel)
    S.dom.zoomBtn.appendChild(S.dom.zoomIco)
    S.dom.zoomBtn.addEventListener('click', function (e) {
      try { e.stopPropagation() } catch (_) {}
      toggleMenu('zoom')
    })
    S.dom.zoomWrap.appendChild(S.dom.zoomBtn)
    S.dom.zoomWrap.appendChild(zoomMenu)
    rightGroup.appendChild(S.dom.cap)
    // 2026-11-30（方案 B）：表头右侧「⇄ 交互」——在「▶ 预览」左边；点开是动作面板
    var actWrap = h('div', { class: 'ccv2-actionswrap' })
    S.dom.btnActions = h('button', {
      class: 'ccv2-btn ccv2-actionsbtn',
      'data-ccv2-act': 'actions',
      type: 'button',
      'aria-pressed': 'false',
      'aria-haspopup': 'true',
      title: '交互一览：列出这个项目里所有跳转/显隐动作，点一行去定位'
    })
    S.dom.btnActions.textContent = '⇄ 交互'
    on(S.dom.btnActions, 'click', function (ev) {
      if (ev && ev.preventDefault) ev.preventDefault()
      if (ev && ev.stopPropagation) ev.stopPropagation()   // 别让 document 上的「点别处收起」抢跑
      toggleActionsPanel()
    })
    var actPanel = h('div', {
      class: 'ccv2-actpanel',
      'data-ccv2-actpanel': '1',
      role: 'dialog',
      'aria-label': '交互一览'
    })
    actPanel.setAttribute('hidden', '')
    S.dom.actPanel = actPanel
    actWrap.appendChild(S.dom.btnActions)
    actWrap.appendChild(actPanel)
    rightGroup.appendChild(actWrap)
    // 2026-11-29（方案 A）：表头右侧「▶ 预览」——在缩放下拉左边；进运行态试交互
    S.dom.btnPreview = mkAction('▶ 预览', 'preview', 'ccv2-previewbtn')
    S.dom.btnPreview.setAttribute('aria-pressed', 'false')
    S.dom.btnPreview.setAttribute('title', '预览：点按钮跳页、开关可切换、输入框可打字（Esc 退出）')
    rightGroup.appendChild(S.dom.btnPreview)
    rightGroup.appendChild(S.dom.zoomWrap)
    head.appendChild(rightGroup)

    // 点别处 / Esc 收起表头菜单（只挂一次；destroy() 里会摘掉）
    if (!S._awayClick) {
      S._awayClick = function () { closeMenus() }
      S._awayKey = function (e) {
        if (!e || (e.key !== 'Escape' && e.key !== 'Esc')) return
        if (closeMenus()) S._escAte = true
      }
      document.addEventListener('click', S._awayClick)
      document.addEventListener('keydown', S._awayKey)
    }

    // ── 左栏：页面列表 + 图层树 ──
    var left = h('aside', { class: 'ccv2-left' })
    var secPages = h('div', { class: 'ccv2-sec' })
    var secPagesH = h('div', { class: 'ccv2-sec-h', 'data-ccv2-sec': 'pages', title: '点这里查看/修改页面属性' })
    secPagesH.appendChild(h('span', { text: '页面' }))
    on(secPagesH, 'click', showPageProps)
    secPages.appendChild(secPagesH)
    S.dom.pages = h('div', { class: 'ccv2-pages' })
    secPages.appendChild(S.dom.pages)
    var secLayers = h('div', { class: 'ccv2-sec' })
    var secLayersH = h('div', { class: 'ccv2-sec-h' })
    secLayersH.appendChild(h('span', { text: '图层' }))
    secLayers.appendChild(secLayersH)
    S.dom.layers = h('div', { class: 'ccv2-layers' })
    secLayers.appendChild(S.dom.layers)
    left.appendChild(secPages)
    left.appendChild(secLayers)

    // ── 中栏：只有画布（原来那一整排缩放条已删，画布多出 34px 高）──
    var center = h('main', { class: 'ccv2-center' })
    S.dom.stage = h('div', { class: 'ccv2-stage' })
    S.dom.paper = h('div', { class: 'ccv2-paper', 'data-paper': 'light' })
    S.dom.frame = h('div', { class: 'ccv2-frame' })
    S.dom.overlay = h('div', { class: 'ccv2-overlay' })
    S.dom.paper.appendChild(S.dom.frame)
    S.dom.paper.appendChild(S.dom.overlay)
    S.dom.stage.appendChild(S.dom.paper)
    center.appendChild(S.dom.stage)

    // ── 右栏：属性 ──
    var right = h('aside', { class: 'ccv2-right' })
    S.dom.props = h('div', { class: 'ccv2-props' })
    right.appendChild(S.dom.props)

    var body = h('div', { class: 'ccv2-body' })
    body.appendChild(left)
    body.appendChild(center)
    body.appendChild(right)
    rootEl.appendChild(head)
    rootEl.appendChild(body)
    host.appendChild(rootEl)
    S.dom.root = rootEl

    // 表头骨架好了再交给客户端画项目选择器（契约：renderProjectBar(slotEl)）
    if (S.renderProjectBar) {
      try {
        S.renderProjectBar(S.dom.projSlot)
      } catch (err) {
        try {
          if (typeof console !== 'undefined' && console.warn) {
            console.warn('[ui-view2] renderProjectBar 抛异常：', err)
          }
        } catch (_) {}
        S.dom.projSlot.textContent = '项目栏加载失败'
      }
    }
  }

  function updateHeader() {
    if (!S || !S.dom) return
    var d = S.dom
    if (d.proj) d.proj.textContent = S.project.name || '未命名项目'
    if (d.count) d.count.textContent = S.pages.length + ' 个页面'
    updateSaveDot()
    if (d.btnUndo) d.btnUndo.disabled = !S.undo.length
    if (d.btnRedo) d.btnRedo.disabled = !S.redo.length
    updateZoomUI()
  }

  function paintAll() {
    if (!S) return
    updateHeader()
    renderPages()
    renderLayers()
    renderCanvas()
    renderProps()
  }

  // ══════════════════════════════════════════════════════════════════════
  // 挂载 / 刷新 / 卸载
  // ══════════════════════════════════════════════════════════════════════
  function bindGlobal() {
    on(S.dom.frame, 'pointerdown', onFrameDown)
    on(S.dom.frame, 'dblclick', onFrameDblClick)
    on(S.dom.frame, 'click', onFramePreviewClick)   // 预览态交互（编辑态直接忽略）
    on(S.dom.frame, 'input', onPreviewInput)        // 预览态输入框打字（只改本地）
    on(S.dom.overlay, 'pointerdown', onOverlayDown)
    var d = D()
    on(d, 'keydown', onDocKey)
    on(d, 'pointermove', onDocPointerMove)
    on(d, 'pointerup', onDocPointerUp)
    var w = W()
    if (w && w.addEventListener) {
      w.addEventListener('resize', onWinResize)
      S.fix.push(function () {
        try { w.removeEventListener('resize', onWinResize) } catch (_) {}
      })
    }
  }

  function makeHandle() {
    return {
      version: VIEW2_VERSION,
      refresh: function (page) { return refresh(page) },
      destroy: function () { destroy() },
      getPage: function () { return S ? clone(S.page) : null },
      setZoom: function (mode) { if (S) setZoom(mode) },
      // 客户端把写队列状态同步到表头那颗圆点（saved / dirty / saving / error / conflict）
      setSaveState: function (state, title) { setSaveState(state, title) },
      // 客户端要开自己的 ⋯ 菜单前，先把视图的两个下拉收起（菜单互斥的另一半）
      closeMenus: function () { return closeMenus() }
    }
  }

  function mount(hostEl, opts) {
    if (!hostEl || typeof hostEl !== 'object') throw new Error('mount(el, opts)：el 必须是容器元素')
    var ui = UI()
    if (!ui || typeof ui.renderScreen !== 'function' || typeof ui.layerTree !== 'function') {
      throw new Error('mount 失败：缺少渲染器（先加载 lib/ui/ui-canvas.js）')
    }
    if (S) destroy()
    opts = opts || {}
    var project = opts.project && typeof opts.project === 'object' ? opts.project : {}
    var cbs = opts.callbacks && typeof opts.callbacks === 'object' ? opts.callbacks : {}
    var cb = {}
    for (var i = 0; i < CB_NAMES.length; i++) {
      cb[CB_NAMES[i]] = typeof cbs[CB_NAMES[i]] === 'function' ? cbs[CB_NAMES[i]] : noop
    }
    var proj = {
      name: String(project.name || '未命名项目'),
      size: normSize(project.size, [400, 900]),
      platform: normPlatform(project.platform, 'web')
    }
    var pages = []
    if (Array.isArray(opts.pages)) {
      for (var j = 0; j < opts.pages.length; j++) {
        var m = normalizeMeta(opts.pages[j], proj)
        if (m) pages.push(m)
      }
    }
    var page = normalizePage(opts.page || (pages[0] ? {
      id: pages[0].id, name: pages[0].name, size: pages[0].size || proj.size,
      platform: pages[0].platform || proj.platform, paper: pages[0].paper
    } : {}), proj)
    if (!pages.length) pages.push(metaOfPage(page))
    var renderProjectBar = typeof opts.renderProjectBar === 'function' ? opts.renderProjectBar : null
    S = {
      host: hostEl,
      ui: ui,
      project: proj,
      pages: pages,
      pageId: page.id,
      page: page,
      renderProjectBar: renderProjectBar,
      saveState: '',
      saveTitle: '',
      _escAte: false,
      sizeInherit: same(page.size, proj.size),
      platformInherit: page.platform === proj.platform,
      sel: [],
      primary: '',
      // 2026-11-29（方案 A）：预览运行态。previewState 只存本地开关/输入/显隐，
      // 退出即丢弃 —— 绝不写回 S.page，也绝不发 onPatch / onReplace。
      // 2026-11-30（方案 B）：+ 预览历史栈（back: 用）与「见过的页面 spec」缓存（交互面板用）
      preview: false,
      previewState: null,
      previewStack: [],
      previewPending: null,
      pendingSelect: '',
      pendingSelectFor: '',
      specs: {},
      undo: [],
      redo: [],
      dirty: false,
      zoomMode: 'fit',
      scale: 1,
      pageRename: '',
      pendingDelete: '',
      pageDrag: '',
      pageDropBefore: true,
      drag: null,
      resize: null,
      edit: null,
      cb: cb,
      dom: {},
      index: { byUi: {}, byV2: {} },
      fix: []
    }
    // 交互面板的数据源：当前页 + 可选的 pageSpecs（别的页面整页 spec）
    cacheSpec(page)
    var extraSpecs = opts.pageSpecs && typeof opts.pageSpecs === 'object' ? opts.pageSpecs : null
    if (extraSpecs) {
      for (var spid in extraSpecs) {
        if (!Object.prototype.hasOwnProperty.call(extraSpecs, spid) || !extraSpecs[spid]) continue
        var sp = normalizePage(extraSpecs[spid], proj)
        if (!sp || !sp.root) continue
        if (sp.id === 'page' && spid) sp.id = String(spid)
        cacheSpec(sp)
      }
    }
    ensureCss()
    buildChrome(hostEl)
    bindGlobal()
    S.scale = fitScale()
    paintAll()
    return makeHandle()
  }

  function refresh(nextPage) {
    if (!S) return false
    if (!nextPage || typeof nextPage !== 'object') return false
    var incoming = normalizePage(nextPage, S.project)
    var sameRoot = same(incoming.root, S.page.root)
    var sameMeta = incoming.name === S.page.name &&
      String(incoming.size) === String(S.page.size) &&
      incoming.paper === S.page.paper &&
      incoming.platform === S.page.platform
    S.page = incoming
    S.pageId = incoming.id
    S.sizeInherit = same(incoming.size, S.project.size)
    S.platformInherit = incoming.platform === S.project.platform
    if (!(sameRoot && sameMeta)) {
      S.sel = []
      S.primary = ''
      S.undo = []
      S.redo = []
    }
    cacheSpec(incoming)   // 交互面板要能列到「进过的页」的动作
    // 面板点行「切到该页并选中那个元素」：页数据回来后才把选中落到新结构上
    //   （只认 pendingSelectFor 那一页；别的页刷新进来就丢掉，避免选到无关元素）
    if (S.pendingSelect && S.pendingSelectFor && incoming.id === S.pendingSelectFor) {
      var pendPath = S.pendingSelect
      if (resolve(pendPath).ok) {
        S.sel = [pendPath]
        S.primary = pendPath
      }
    }
    S.pendingSelect = ''
    S.pendingSelectFor = ''
    var meta = findPageMeta(incoming.id)
    if (meta) {
      meta.name = incoming.name
      meta.size = incoming.size
      meta.platform = incoming.platform
      meta.paper = incoming.paper
    } else {
      S.pages.push(metaOfPage(incoming))
    }
    markDirty(false)
    if (S.zoomMode === 'fit') S.scale = fitScale()
    paintAll()
    return true
  }

  function destroy() {
    if (!S) return
    var fix = S.fix
    for (var i = 0; i < fix.length; i++) {
      try { fix[i]() } catch (_) {}
    }
    // 2026-11-28：缩放下拉挂的两个 document 监听必须摘掉（否则 destroy 后还留着）
    try { if (S._awayClick) document.removeEventListener('click', S._awayClick) } catch (_) {}
    try { if (S._awayKey) document.removeEventListener('keydown', S._awayKey) } catch (_) {}
    try {
      if (S.dom && S.dom.frame) S.dom.frame.innerHTML = ''
    } catch (_) {}
    try {
      if (S.dom && S.dom.overlay) S.dom.overlay.innerHTML = ''
    } catch (_) {}
    try { S.host.innerHTML = '' } catch (_) {}
    S = null
  }

  var API = {
    mount: mount,
    destroy: destroy,
    refresh: refresh,
    getPage: function () { return S ? clone(S.page) : null },
    setZoom: function (mode) { if (S) setZoom(mode) },
    version: VIEW2_VERSION,
    VIEW2_VERSION: VIEW2_VERSION
  }

  try { if (typeof window !== 'undefined') window.__ccvUi2 = API } catch (_) {}
  try { if (typeof module === 'object' && module.exports) module.exports = API } catch (_) {}
})()
