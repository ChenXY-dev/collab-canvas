// ═══════════════════════════════════════════════════════════════════════
// UI 话布 · 渲染器（独立模块，2026-11-02）
//
// ⚠️ 与「话布文档」模块完全分开 ✗：
//   · 源码在 src/ui/            （文档在 src/client/）
//   · 部署到 lib/ui/            （文档侧模块在 lib/ 根）
//   · 路由 /api/canvas/ui-canvas.js
//   · 命名空间 window.__ccvUi   （文档侧是 __ccvKit / __ccvLogic）
//   两边不 import 对方 ✓ 只约定一个数据结构：ui 块的 JSON ✓
//
// 这一版只做 P0 的"看得见 + 能定位"：
//   · parse：JSON 文本 → spec（失败给原因，绝不静默 ✗）
//   · render：spec → HTML 字符串（纯函数 ✓ 可在 Node 里测 ✓）
//     每个元素带 data-ui-path="screen.id.路径" ✓ —— 注释功能靠它定位 ✓
//   · annotate：生成「待改」清单的一行 ✓
//
// ⚠️ 这里只产 HTML **字符串**，不碰 DOM ✗
//   原因：能在 Node 里直接断言（不用起浏览器 ✓），也不会被 contentEditable 搅乱 ✓
// ═══════════════════════════════════════════════════════════════════════
;(function () {
  'use strict'

  // ── 设计 token → 宿主变量（名字与 DSH 主题一致 ✓ 换主题自动跟随 ✓）──
  var TOKEN = {
    bg: 'var(--dsw-alias-bg-layer-0,#fff)',
    'bg-layer': 'var(--dsw-alias-bg-layer-1,#f7f8fa)',
    card: 'var(--dsw-alias-bg-layer-1,#f7f8fa)',
    fg: 'var(--dsw-alias-label-primary,#1c1f23)',
    'fg-secondary': 'var(--dsw-alias-label-secondary,#5b6169)',
    'fg-hint': 'var(--dsw-alias-label-tertiary,#8b9199)',
    border: 'var(--dsw-alias-border-l1,#e3e6ea)',
    accent: 'var(--dsw-alias-brand-primary,#3b82f6)',
    danger: 'var(--dsw-alias-state-error-primary,#e5484d)'
  }

  // ★ v4（2026-12-05，docs/UI-V2-FIELDS-V4.md §3）：语义色 —— 只给 text.color /
  //   badge.color / button.fg 用（色值本身不扩大 token 表，避免 bg 的老行为被顺手改掉 ✗）
  //   · 不认识的字符串仍原样当 CSS 颜色 → 老数据（#hex / 渐变 / TOKEN 名）逐字节不变 ✓
  //   · danger 与 TOKEN.danger 同一个变量 → v3 的 text.color='danger' 输出一个字节都不变 ✓
  var SEMANTIC_COLOR = {
    ink: 'var(--dsw-alias-label-primary,#1c1f23)',
    secondary: 'var(--dsw-alias-label-secondary,#5b6169)',
    muted: 'var(--dsw-alias-label-tertiary,#8b9199)',
    brand: 'var(--dsw-alias-brand-primary,#3b82f6)',
    danger: 'var(--dsw-alias-state-error-primary,#e5484d)',
    success: 'var(--dsw-alias-state-success-primary,#1a7f37)',
    warning: 'var(--dsw-alias-state-warning-primary,#b54708)'
  }

  // 字号档（spec 里写 role 或数字 ✓ 数字就是 px ✓）
  var ROLE_SIZE = {
    h1: 24, h2: 20, h3: 17, title: 17, subtitle: 15,
    body: 14, caption: 12, hint: 12
  }

  // ★ v3（2026-12-05）：图标集 20 → 59（契约 docs/UI-V2-FIELDS-V3.md §4 逐个照抄）
  //   ⚠️ 契约标题写「60 个」但正文只列了 20 + 39 = 59 个名字；以**名单**为准 ✗ 不自造第 60 个
  //   （tools/test-ui-canvas.cjs 直接从契约 §4 抽名单比对，哪天契约补上第 60 个 → 测试立刻点名）
  //   未知名字 → 渲染成占位小方块（不再静默当 star ✗），见 oneInner 的 icon 分支
  var ICONS = ['user', 'mail', 'lock', 'search', 'plus', 'check', 'close',
    'arrow-left', 'arrow-right', 'home', 'list', 'settings', 'bell',
    'heart', 'star', 'more', 'edit', 'trash', 'download', 'image',
    // —— v3 新增 39 个（契约 §4 第 55–61 行的原顺序）——
    'copy', 'qrcode', 'refresh', 'power', 'link', 'link-off', 'wifi', 'wifi-off', 'globe', 'shield', 'server',
    'cloud', 'database', 'terminal', 'code', 'calendar', 'clock', 'play', 'pause', 'stop', 'microphone',
    'camera', 'upload', 'share', 'filter', 'sort', 'grid', 'layers', 'eye', 'eye-off', 'info', 'alert', 'help',
    'chevron-left', 'chevron-right', 'chevron-up', 'chevron-down', 'menu', 'dots-vertical']

  // ★ v3：新增枚举（契约 §5 点名 shadow / writingMode / overflow 必须收口）
  //   渲染器与宿主 40-store.js 的 UI_STORE_ENUMS 必须同名同值（test-ui-v2-store 深比较）
  var SHADOWS = {
    none: 'none',
    sm: '0 1px 2px rgba(16,24,40,.06)',
    md: '0 6px 18px rgba(16,24,40,.10)',
    lg: '0 16px 40px rgba(16,24,40,.16)',
    // ★ v6（2026-12-05，docs/UI-V2-FIELDS-V6.md §1）：三个新预设（字面量逐个照抄契约）
    soft: '0 6px 18px rgba(16,24,40,.10)',
    medium: '0 10px 30px rgba(40,80,110,.18)',
    strong: '0 18px 44px rgba(16,24,40,.24)'
  }
  // ★ v4（契约 §3）：shadow 允许写数字 0/1/2/3 → none/sm/md/lg（字符串仍有效）
  var SHADOW_ALIAS = { 0: 'none', 1: 'sm', 2: 'md', 3: 'lg' }
  // ★ v6（契约 §1）：writingMode 新增 vertical-rl（与 vertical 等价，都输出 vertical-rl）
  var WRITING_MODES = ['vertical', 'vertical-rl']
  var OVERFLOWS = ['hidden', 'visible', 'auto']
  // ★ v4（契约 §4）：image 的 object-fit（缺省 cover）
  var FITS = ['cover', 'contain', 'fill']
  var ENUMS = {
    shadow: Object.keys(SHADOWS),
    writingMode: WRITING_MODES.slice(),
    overflow: OVERFLOWS.slice(),
    fit: FITS.slice()
  }

  // ★ v3：frame（画板）的固定尺寸范围（契约 §3：w/h 必填，8–4000）
  var FRAME_SIZE_MIN = 8
  var FRAME_SIZE_MAX = 4000

  // 契约 §2 platform：只有这四个
  var PLATFORMS = ['web', 'android', 'ios', 'pc']

  // 只认**自有键** ✓（否则 'toString' / '__proto__' 这类会从原型链上取到真值，
  //   白名单形同虚设 —— 2026-11-22 随 P1-9 的类型化白名单一起收口）
  function has(map, key) {
    return !!map && Object.prototype.hasOwnProperty.call(map, key)
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  }

  function color(v, dflt) {
    if (!v) return dflt || 'inherit'
    return has(TOKEN, v) ? TOKEN[v] : v   // token 名走变量 ✓ 其他原样（允许 #fff ✓）
  }

  function px(v) {
    if (v == null) return null
    if (typeof v === 'number') return v + 'px'
    return String(v)
  }

  function pad(v) {
    if (v == null) return null
    if (typeof v === 'number') return v + 'px'
    if (Array.isArray(v)) return v.map(px).join(' ')
    return String(v)
  }

  // 数字 / 数字字符串 → px（面板可能传来 '8'，不能直接拼成 "8 0" 这种非法 CSS ✗）
  function numPx(v) {
    if (v == null || v === '') return '0'
    if (typeof v === 'number') return isFinite(v) ? v + 'px' : '0'
    var s = String(v).trim()
    if (/^-?\d+(\.\d+)?$/.test(s)) return s + 'px'
    return s
  }

  // ── v3 样式小工具（契约 §1/§2/§3）────────────────────────────────────
  // 颜色/渐变这类**原样透传**的值：先把能撕破 style="…" 的字符去掉 ✓
  //   （契约允许 linear-gradient(...) 原样透传；但 ' 和 " 会让属性提前收尾 → XSS/破版）
  function cssVal(v) {
    return String(v == null ? '' : v)
      .replace(/["'<>]/g, '')
      .replace(/[\u0000-\u001f\u007f]/g, '')
  }

  // frame 的固定尺寸：非 8–4000 的整数 → 用兜底值（渲染器不因坏数据崩 ✗）
  function frameSize(v, dflt) {
    var n = Number(v)
    if (!isFinite(n) || Math.floor(n) !== n || n < FRAME_SIZE_MIN || n > FRAME_SIZE_MAX) return dflt
    return n
  }

  // lineHeight（契约 §2）：数字 < 4 当倍数（1.4），否则当 px（20）
  function lineHeightOf(v) {
    if (v == null || v === '') return ''
    var n = Number(v)
    if (!isFinite(n) || n <= 0) return ''
    return n < 4 ? String(n) : n + 'px'
  }

  // ★ v6（契约 §1）：shadow 还接受**任意 CSS 阴影字符串**（如 '0 10px 30px rgba(40,80,110,.18)'）
  //   渲染器的判断口径与宿主 40-store.js 的 uiStoreIsCustomShadow 逐字一致：
  //     · 至少含一个数字（长度）—— 'xxl' 这类纯词不是 CSS 阴影，仍退化为 none ✓
  //     · 不带 ; { }（不能让一条声明撕成多条）
  //     · 字符集只允许 CSS 阴影里会出现的东西（字母/数字/#/.,%/()/-/空白）
  function isShadowCssString(v) {
    var s = String(v == null ? '' : v)
    if (!s || s.length > 200) return false
    if (!/\d/.test(s)) return false
    if (/[;{}]/.test(s)) return false
    return /^[-a-zA-Z0-9#.,%()\/\s]+$/.test(s)
  }

  // ★ v7（docs/UI-V2-FIELDS-V7.md §1）：条件样式 —— 五个样式字段
  //   既收静态值，也收**状态映射对象**：{ "<组>==<值>": 值, default: 值 }
  //   · 对象的键只允许 "<组>==<值>" 或 "default"（其它键跳过 —— 宿主写盘时已经 400 拦掉）
  //   · 静态渲染（编辑态 / 导出 / 预览首帧）取 default；没有 default 取**第一个合法键**
  //     （与"选中的是第一个值"一致）
  //   · 预览态有组状态时（condValue(v, {conn:'lan'})）先命中 <组>==<值>，未命中再回落
  var STYLE_COND_FIELDS = ['bg', 'fg', 'color', 'shadow', 'opacity']
  var STYLE_COND_MAP = { bg: 1, fg: 1, color: 1, shadow: 1, opacity: 1 }
  function isStyleMap(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v)
  }
  // 状态键：只有 "default" 与 "<组>==<值>"（组/值都不能为空、不能再含 =）
  function styleCondKeyOk(k) {
    if (k === 'default') return true
    if (typeof k !== 'string' || !k || k.length > 200) return false
    if (/[\u0000-\u001f\u007f-\u009f]/.test(k)) return false
    return /^[^=]+==[^=]+$/.test(k)
  }
  // 取值规则（静态渲染 / 预览态共用同一处真源）
  //   state：{ <组>: <当前值> }；不传 = 静态渲染（取 default，无则第一个键）
  function condValue(v, state) {
    if (!isStyleMap(v)) return v
    var keys = Object.keys(v)
    var first
    var haveFirst = false
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i]
      if (!styleCondKeyOk(k)) continue
      if (!haveFirst) { first = v[k]; haveFirst = true }
      if (k === 'default' || !state || typeof state !== 'object') continue
      var at = k.indexOf('==')
      var g = k.slice(0, at)
      if (has(state, g) && String(state[g]) === k.slice(at + 2)) return v[k]
    }
    if (has(v, 'default')) return v['default']
    return haveFirst ? first : undefined
  }

  // ★ v7（契约 §2.2）：borderRadius 是 radius 的**全局别名**（同时存在时 radius 优先）
  //   任何支持 radius 的类型（col/row/card/button/image/badge/frame）都走这里
  function radiusOf(node) {
    if (!node || typeof node !== 'object') return null
    if (node.radius != null) return node.radius
    if (node.borderRadius != null) return node.borderRadius
    return null
  }

  // shadow → box-shadow（未知值按 none 处理：宁可没投影，也不静默写一条非法 CSS ✗）
  //   ★ v4（契约 §3）：数字别名 0/1/2/3 先归一成 none/sm/md/lg，再查表 ✓
  //   ★ v6（契约 §1）：预设 soft / medium / strong；其它合法 CSS 字符串原样透传
  function shadowCss(v) {
    var k = String(v == null ? '' : v)
    if (has(SHADOW_ALIAS, k)) k = SHADOW_ALIAS[k]
    if (has(SHADOWS, k)) return SHADOWS[k]
    if (typeof v === 'string' && isShadowCssString(v)) return cssVal(v).replace(/[;{}]/g, '')
    return 'none'
  }

  // ★ v6（契约 §1）：bgGradient → linear-gradient(<angle>deg, from, to)
  //   · angle 缺省 160（契约：默认 160）
  //   · from / to 缺一个 → 不算渐变（不写非法 CSS ✗）
  function gradientCss(g) {
    if (!g || typeof g !== 'object' || Array.isArray(g)) return ''
    var from = cssVal(g.from)
    var to = cssVal(g.to)
    if (!from || !to) return ''
    var ang = Number(g.angle)
    if (!isFinite(ang)) ang = 160
    return 'linear-gradient(' + ang + 'deg, ' + from + ', ' + to + ')'
  }

  // ★ v6（契约 §1）：hover / active → 内联 CSS 变量（共享样式见 SHARED_FX_CSS）
  //   变量名：--ui-hv-bg / --ui-hv-fg / --ui-hv-tf；--ui-ac-bg / --ui-ac-fg / --ui-ac-tf
  //   bg 认主题 token（与 bg 字段同源），color 认语义色（与 text.color 同源）
  //   ★ v7（契约 §2.3）：active.lift 与 hover 对齐（前缀区分 --ui-hv-tf / --ui-ac-tf）
  //   ⚠️ 值会进 style="…" → 一律过 cssVal（引号/尖括号/控制字符会被去掉）
  function fxVars(v, prefix, allowLift) {
    var out = []
    if (!v || typeof v !== 'object' || Array.isArray(v)) return out
    if (v.bg != null && v.bg !== '') out.push('--ui-' + prefix + '-bg:' + cssVal(color(v.bg, 'unset')))
    if (v.color != null && v.color !== '') out.push('--ui-' + prefix + '-fg:' + cssVal(fgColor(v.color, 'unset')))
    if (allowLift && v.lift != null) {
      var n = Number(v.lift)
      if (isFinite(n)) out.push('--ui-' + prefix + '-tf:translateY(-' + n + 'px)')
    }
    return out
  }

  // 0.9 → ".9"（与既有 opacity:.45 的写法一致；1 → "1"）
  function opacityCss(n) {
    var s = String(n)
    return s.indexOf('0.') === 0 ? s.slice(1) : s
  }

  // 元素级视觉（契约 §1）：opacity / backdropBlur 对**任何**节点生效；
  //   hover / active 额外产出 data 属性 + 内联变量（触发点交给共享样式表）
  //   返回 { style, attr }；两个都为空 = 这个节点没有 v6 视觉字段 → 老输出一个字节都不变 ✓
  function fxOf(node) {
    var st = []
    var attr = ''
    // ★ v7（契约 §1）：opacity 可以是状态映射（静态渲染取 default / 第一个键）
    var opRaw = condValue(node.opacity)
    if (opRaw != null) {
      var op = Number(opRaw)
      if (isFinite(op) && op >= 0 && op <= 1) st.push('opacity:' + opacityCss(op))
    }
    if (node.backdropBlur != null) {
      var bb = Number(node.backdropBlur)
      if (isFinite(bb) && bb >= 0) st.push('backdrop-filter:blur(' + bb + 'px)')
    }
    var hv = fxVars(node.hover, 'hv', true)
    if (hv.length) {
      attr += ' data-ui-hover="1"'
      st = st.concat(hv)
    }
    // ★ v7（契约 §2.3）：active 也认 lift（与 hover 对齐，变量名 --ui-ac-tf）
    var ac = fxVars(node.active, 'ac', true)
    if (ac.length) {
      attr += ' data-ui-active="1"'
      st = st.concat(ac)
    }
    return { style: st.join(';'), attr: attr }
  }

  // 共享样式：**每页一份**（契约 §1：在每次渲染的 HTML 末尾附一段，不按节点重复）
  //   只在真有节点写了 hover / active 时才追加 → 老 spec 逐字节不变 ✓
  var SHARED_FX_CSS =
    '[data-ui-hover]:hover{background:var(--ui-hv-bg,unset);color:var(--ui-hv-fg,unset);transform:var(--ui-hv-tf,none)}' +
    '[data-ui-active]:active{background:var(--ui-ac-bg,unset);color:var(--ui-ac-fg,unset);transform:var(--ui-ac-tf,none)}'

  // 前景色（契约 §3：text.color / badge.color / button.fg 才认语义色）
  //   顺序：语义名 → TOKEN 名 → 原样（#hex / 渐变 / 任意 CSS 颜色）
  function fgColor(v, dflt) {
    if (v == null || v === '') return color(v, dflt)
    var k = String(v)
    if (has(SEMANTIC_COLOR, k)) return SEMANTIC_COLOR[k]
    return color(v, dflt)
  }

  // ★ v4（契约 §2）：overflow 归一（非法值 → 用兜底值；非 frame 传 dflt='' 表示"不写"）
  function overflowCss(v, dflt) {
    if (v == null || v === '') return dflt == null ? '' : dflt
    var s = String(v)
    return OVERFLOWS.indexOf(s) >= 0 ? s : (dflt == null ? '' : dflt)
  }

  // ★ v4（契约 §1/§7）：任意节点的固定宽高 —— 只认 8–4000 的整数；坏数据 → null（不写非法 CSS）
  function fixedSize(v) {
    var n = Number(v)
    if (!isFinite(n) || Math.floor(n) !== n || n < FRAME_SIZE_MIN || n > FRAME_SIZE_MAX) return null
    return n
  }

  // ★ v4（契约 §1）：扁平绝对定位 —— 有 x 或 y 就脱离流式；w/h 缺省就不写
  //   顺序固定为 position → left → top → width → height（验收 spec 要按这个顺序断言）
  //   返回 '' 表示"这个节点没有 v4 定位/尺寸"→ 老 spec 一个字节都不变 ✓
  function positionStyle(node, isFrame) {
    var st = []
    var nx = node.x != null ? Number(node.x) : NaN
    var ny = node.y != null ? Number(node.y) : NaN
    var hasX = isFinite(nx)
    var hasY = isFinite(ny)
    if (hasX || hasY) {
      st.push('position:absolute')
      if (hasX) st.push('left:' + numPx(nx))
      if (hasY) st.push('top:' + numPx(ny))
    }
    // frame 的 w/h 由 box() 的固定尺寸分支负责（不重复写两条 width/height）
    var w = isFrame ? null : fixedSize(node.w)
    var h = isFrame ? null : fixedSize(node.h)
    if (w != null) st.push('width:' + w + 'px')
    if (h != null) st.push('height:' + h + 'px')
    if (!st.length) return ''
    if (w != null || h != null) st.push('box-sizing:border-box')
    return st.join(';')
  }

  // ★ v4（契约 §1）：某个节点自己是否带 x/y（决定 list 要不要补 position:relative）
  function hasAbsPos(node) {
    if (!node || typeof node !== 'object') return false
    return (node.x != null && isFinite(Number(node.x))) || (node.y != null && isFinite(Number(node.y)))
  }

  // 通用装饰（col / row / card / frame，契约 §1）：shadow + borderWidth/borderColor
  //   ⚠️ 两个字段都不写时**一条声明都不推** → 老 spec 的 HTML 一个字节都不变 ✓
  //   ★ v7（契约 §1）：shadow 可以是状态映射（静态渲染取 default）
  function decor(node, st) {
    var shadowVal = condValue(node.shadow)
    if (shadowVal != null) st.push('box-shadow:' + shadowCss(shadowVal))
    if (node.borderWidth != null || node.borderColor != null) {
      var bw = node.borderWidth != null ? Number(node.borderWidth) : 1
      if (!isFinite(bw) || bw < 0) bw = 1
      if (bw === 0) st.push('border:none')
      else st.push('border:' + bw + 'px solid ' + cssVal(color(node.borderColor, TOKEN.border)))
    }
  }

  // 屏幕尺寸：契约 §2 size = [宽, 高]；缺省 / 非法一律按 [400, 900] 兜底
  //   （渲染器不因坏数据崩 ✗；setProp 那边才做"必须是正数"的严格校验 ✓）
  function sizeOf(spec) {
    var w = 400, h = 900
    if (spec && Array.isArray(spec.size)) {
      var n0 = Number(spec.size[0]), n1 = Number(spec.size[1])
      if (isFinite(n0) && n0 > 0) w = n0
      if (isFinite(n1) && n1 > 0) h = n1
    }
    return [w, h]
  }

  // ── 解析：失败要说清原因（绝不静默 ✗）──────────────────────────────
  function parseSpec(text) {
    var t = String(text == null ? '' : text).trim()
    if (!t) return { ok: false, error: '空的 ui 块' }
    var obj
    try { obj = JSON.parse(t) } catch (e) {
      return { ok: false, error: 'JSON 解析失败：' + ((e && e.message) || e) }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return { ok: false, error: '顶层必须是对象 {…}' }
    }
    if (!obj.screen) return { ok: false, error: '缺 screen 字段' }
    if (!obj.root) return { ok: false, error: '缺 root 字段' }
    // ★ B-13（2026-11-21）：契约 §2 里 platform / size 也是必填项 —— 这里只给**警告**，不判死 ✓
    //   理由：样例文档都写了，但人手写/老文档常常只有 screen + root；
    //   硬失败会把它们全部变成"渲染不出来" ✗（回归 test-ui-canvas 的「最小合法 spec → 通过」也会碎）
    //   渲染器本身有兜底（platform 按 web、size 按 [400,900]）→ 警告交给界面提示即可 ✓
    var warnings = []
    if (!obj.platform) warnings.push('缺少 platform（契约 §2 必填；预览按 web 处理）')
    if (!obj.size) warnings.push('缺少 size（契约 §2 必填；预览按 [400,900] 处理）')
    // ★ P1-9（2026-11-22）：整屏（screen 级）信息一并带出来 ——
    //   属性面板选「整屏」时不再"取不到属性" ✓（renderProps 可直接读 p.screen）
    var out = { ok: true, spec: obj, warnings: warnings }
    out.screen = {
      name: obj.screen,
      platform: obj.platform || '',
      size: sizeOf(obj),
      theme: (obj.theme && typeof obj.theme === 'object') ? obj.theme : {},
      notes: obj.notes || ''
    }
    return out
  }

  // ── 路径：注释功能靠它定位 ✓ 与《UI 设计规范》第十四节的语法一致 ──
  function childPath(base, node, index) {
    // ⚠️ 2026-11-06：没有 id 时用 `type#序号` ✓ 否则同级同类型节点的路径全一样，
    //   选中一条会把它们全高亮、改属性也只改到第一个 ✓（主人：「只能选所有的 col 容器」）
    var seg = node && node.id ? node.id
      : ((node && node.type ? node.type : 'node') + '#' + index)
    if (base === '') return seg
    return base + '.' + seg
  }

  function listItemPath(base, node, i) {
    return base + '.items[' + i + ']'
  }

  // ── 渲染 ───────────────────────────────────────────────────────────
  function box(node, base, ctx, pinStyle, pinAttr) {
    var t = node.type
    var st = []
    var isCol = t === 'col'
    var isRow = t === 'row'
    var isCard = t === 'card'

    if (isCol || isRow || isCard) {
      st.push('display:flex')
      st.push('flex-direction:' + (isRow ? 'row' : 'column'))
      if (node.gap != null) st.push('gap:' + px(node.gap))
      if (node.pad != null) st.push('padding:' + pad(node.pad))
      if (node.align) st.push('align-items:' + node.align)
      if (node.justify) st.push('justify-content:' + node.justify)
      if (node.wrap) st.push('flex-wrap:wrap')
      // ★ P1-9（2026-11-22）：bg / radius 不再只对 card 生效 ——
      //   面板对 col/row/card 都给了「背景」「圆角」（ui-view 的 renderProps），
      //   旧版 col/row 改了没效果 = 面板能填、渲染不读 ✗
      // ★ v6（契约 §1）：bgGradient 与 bg 同时存在时**渐变优先**；没写渐变时老输出逐字节不变
      // ★ v7（契约 §1）：bg 可以是状态映射（静态渲染取 default）
      var boxGrad = gradientCss(node.bgGradient)
      var boxBg = condValue(node.bg)
      if (boxGrad) {
        st.push('background:' + boxGrad)
      } else if (isCard || boxBg != null) {
        st.push('background:' + color(boxBg, isCard ? TOKEN.card : 'transparent'))
      }
      // ★ v3：写了 borderWidth / borderColor 就**不写**默认的 1px 主题边框（避免两条冲突声明）
      if (isCard && node.borderWidth == null && node.borderColor == null) {
        st.push('border:1px solid ' + TOKEN.border)
      }
      // ★ v7（契约 §2.2）：radius / borderRadius 是同一个圆角（radius 优先）
      var boxRad = radiusOf(node)
      if (isCard || boxRad != null) {
        st.push('border-radius:' + px(boxRad != null ? boxRad : 10))
      }
      if (node.flex) st.push('flex:' + node.flex)
      st.push('position:relative')   // 让 pin / x/y 元素能相对它定位 ✓
      // ★ v4（契约 §2）：overflow 可写在 col/row/card 上；不写就一条都不推
      //   （CSS 默认 visible → 老 spec 的 HTML 一个字节都不变 ✓）
      var ovBase = overflowCss(node.overflow, '')
      if (ovBase) st.push('overflow:' + ovBase)
      decor(node, st)                // ★ v3：shadow / borderWidth / borderColor（不写就不推 ✓）
    }

    // ★ v3：frame（画板，契约 §3）—— 一页里并排摆多块独立画板（截图那种三块并排）
    //   · 固定尺寸 w/h（必填 8–4000）：坏数据按 320×480 兜底，渲染不崩 ✗
    //   · overflow 缺省 hidden：超出部分裁剪 ✓（契约 §3）
    //   · 可嵌套（含 frame 套 frame，深度上限由宿主 40-store.js 的 20 层守）
    //   · 路径/图层规则与其它容器完全一致 ✓ 节点计数算 1 个（宿主侧）
    if (t === 'frame') {
      st.push('display:flex')
      st.push('flex-direction:column')
      st.push('box-sizing:border-box')
      st.push('width:' + frameSize(node.w, 320) + 'px')
      st.push('height:' + frameSize(node.h, 480) + 'px')
      st.push('overflow:' + overflowCss(node.overflow, 'hidden'))
      st.push('flex:0 0 auto')      // 并排摆放时不被 flex 压扁 ✓
      if (node.gap != null) st.push('gap:' + px(node.gap))
      if (node.pad != null) st.push('padding:' + pad(node.pad))
      // ★ v6（契约 §1）：bgGradient 优先（与 bg 并存时渐变胜出）
      // ★ v7（契约 §1）：bg 可以是状态映射（静态渲染取 default）
      var frameGrad = gradientCss(node.bgGradient)
      var frameBg = condValue(node.bg)
      if (frameGrad) st.push('background:' + frameGrad)
      else if (frameBg != null) st.push('background:' + cssVal(color(frameBg, 'transparent')))
      var frameRad = radiusOf(node)
      if (frameRad != null) st.push('border-radius:' + px(frameRad))
      st.push('position:relative')
      decor(node, st)
    }

    // ★ B-12（2026-11-21）：旧版自由定位（free:true + x/y/w/h）整段删除 ✗
    //   那段绝对定位分支因 var 提升恒为 undefined（判断永远不成立）—— 从来没执行过，
    //   但 EDITABLE 里还留着这些字段 → 面板能改、渲染不生效 ✗
    //   现在自由定位只有一条路：pin ✓（见 one()，渲染与面板都只认它）
    var kids = ''
    var children = node.children || []
    for (var i = 0; i < children.length; i++) {
      var c = children[i]
      if (!c || c.hidden) continue
      kids += one(c, childPath(base, c, i), ctx)
    }

    // list：按 times / items 重复模板 ✓ 路径带 items[i] ✓
    if (t === 'list') {
      var n = Array.isArray(node.items) ? node.items.length
        : (typeof node.items === 'number' ? node.items : (node.times || 1))
      var tpl = node.template || { type: 'text', text: '列表项' }
      var out = ''
      for (var k = 0; k < n; k++) {
        var item = Array.isArray(node.items) ? node.items[k] : null
        var clone = JSON.parse(JSON.stringify(tpl))
        if (item && typeof item === 'object') fill(clone, item)
        out += one(clone, listItemPath(base, node, k), ctx)
      }
      st.push('display:flex'); st.push('flex-direction:column')
      if (node.gap != null) st.push('gap:' + px(node.gap))
      // ★ v4（契约 §2）：list 也认 overflow（不写就不推 → 老输出不变）
      var ovList = overflowCss(node.overflow, '')
      if (ovList) st.push('overflow:' + ovList)
      // ★ v4（契约 §1）：模板项自己带 x/y → list 必须是 position:relative，
      //   否则绝对定位会相对页面（老 spec 没有 x/y → 一个字节都不变 ✓）
      if (hasAbsPos(tpl)) st.push('position:relative')
      return wrap(t, base, st.join(';'), out, pinStyle, pinAttr)
    }

    return wrap(t, base, st.join(';'), kids || (isCol || isRow || isCard ? '' : ''), pinStyle, pinAttr)
  }

  // 列表项模板里 {{key}} 用数据替换 ✓
  function fill(node, data) {
    if (!node || typeof node !== 'object') return
    if (typeof node.text === 'string') {
      node.text = node.text.replace(/\{\{(\w+)\}\}/g, function (m, k) {
        return data[k] == null ? '' : String(data[k])
      })
    }
    if (node.children) node.children.forEach(function (c) { fill(c, data) })
  }

  // 2026-11-07 单层化：把 pin 的定位/尺寸**直接合并进控件自己的 style** ✓
  //   不再套一层"壳" ✗ —— 壳套控件是宽度能拉、高度拉不动（控件自带 height）的根因
  // 2026-11-20 收口：pin 不再走模块级中转 ✗（PIN_STYLE / PIN_ATTR 两个变量已删）
  //   旧实现 one() 写中转、wrap() 消费并清空 → 容器的 wrap() 在**所有子节点之后**才调用，
  //   而子元素自己的 wrap() 早已把中转值吃掉 → 容器（col/row/card/list）的 pin 落到
  //   **它的第一个子元素**身上 ✗（list 则是落到 items[0] ✗）
  //   现在：one() 把「这个节点自己的」pin 算好，**显式**传给 wrap() ✓
  //   容器由 box() 传它自己的 pin ✓ 叶子由 oneInner() 传它自己的 pin ✓ 两边互不干扰 ✓
  function wrap(tag, base, style, inner, extraStyle, extraAttr) {
    var attr = ' data-ui-path="' + esc(base) + '" data-ui-type="' + esc(tag) + '"' + (extraAttr || '')
    var merged = style + (extraStyle ? (';' + extraStyle) : '')
    return '<div' + attr + ' style="' + merged + '">' + inner + '</div>'
  }

  function one(node, base, ctx) {
    if (!node || !node.type) return ''
    // 单层化：定位/尺寸直接挂在控件上（宽度和高度都能生效 ✓）
    //   2026-11-20：算好后**显式**往下传 ✓ 不再写模块级变量（容器 pin 会被子元素抢走 ✗）
    var pinStyle = ''
    var pinAttr = ''
    // ★ v4（2026-12-05，契约 §1）：扁平绝对定位 x/y/w/h —— 有 x 或 y 就脱离流式；
    //   与 pin 同时存在时 x/y **优先**（pin 只留给老数据，语义一个字都不动 ✓）
    try { pinStyle = positionStyle(node, node.type === 'frame') } catch (_) { pinStyle = '' }
    if (pinStyle) pinAttr = ' data-ui-free="xy"'
    if (!pinStyle) {
      try {
        var pn = node.pin && typeof node.pin === 'object' ? node.pin : null
        if (pn) {
          var st = ['position:absolute', 'box-sizing:border-box']
          var hasCx = pn.cx != null
          var hasCy = pn.cy != null
          if (hasCx) st.push('left:calc(50% + ' + px(pn.cx || 0) + ')')
          else if (pn.left != null) st.push('left:' + px(pn.left))
          else if (pn.right != null) st.push('right:' + px(pn.right))
          if (hasCy) st.push('top:calc(50% + ' + px(pn.cy || 0) + ')')
          else if (pn.top != null) st.push('top:' + px(pn.top))
          else if (pn.bottom != null) st.push('bottom:' + px(pn.bottom))
          if (pn.left != null && pn.right != null) st.push('right:' + px(pn.right))
          if (pn.top != null && pn.bottom != null) st.push('bottom:' + px(pn.bottom))
          if (pn.w != null) st.push('width:' + px(pn.w))
          if (pn.h != null) st.push('height:' + px(pn.h))
          // ★ 2026-11-20：cx + cy 同时写 → 必须合成**一条** transform ✓
          //   旧实现分别 push translateX(-50%) 与 translateY(-50%) → CSS 后者覆盖前者
          //   → 水平居中静默失效 ✗（看起来只有上下居中）
          if (hasCx && hasCy) st.push('transform:translate(-50%,-50%)')
          else if (hasCx) st.push('transform:translateX(-50%)')
          else if (hasCy) st.push('transform:translateY(-50%)')
          pinStyle = st.join(';')
          pinAttr = ' data-ui-free="pin"'
        }
      } catch (_) {}
    }
    // ★ v3（2026-12-05）：rotate（deg）与 pin / x/y 并存时合成**一条** transform ✓
    //   契约 §2「rotate 与 pin 一起可做角标」—— pin 的 transform 是后写的那一条，
    //   旧顺序会把 rotate 覆盖掉 ✗；这里把 rotate 拼进 pin 的 transform 里（一个元素只有一条 transform）
    try {
      if (pinStyle && node.type === 'text' && node.rotate != null) {
        var deg = Number(node.rotate)
        if (isFinite(deg)) {
          var rot = 'rotate(' + deg + 'deg)'
          pinStyle = pinStyle.indexOf('transform:') >= 0
            ? pinStyle.replace(/transform:([^;]*)/, function (m, v) { return 'transform:' + v + ' ' + rot })
            : pinStyle + ';transform:' + rot
        }
      }
    } catch (_) {}
    // ★ v6（2026-12-05，docs/UI-V2-FIELDS-V6.md §1）：元素级视觉（opacity / backdropBlur）
    //   + hover / active 的 data 属性与内联 CSS 变量。只在写了这些字段时才追加 →
    //   老 spec 的 style / 属性逐字节不变 ✓（共享样式表由 renderScreen 统一追加一份）
    try {
      var fx = fxOf(node)
      if (fx.style) pinStyle = pinStyle ? pinStyle + ';' + fx.style : fx.style
      if (fx.attr) {
        pinAttr += fx.attr
        if (ctx && typeof ctx === 'object') ctx.fx = 1
      }
    } catch (_) {}
    var html = oneInner(node, base, ctx, pinStyle, pinAttr)
    // ★ 自由定位对所有控件生效（2026-11-06）：外面套一层定位壳 ✓ 不改控件本身**结构**
    // ★★ 锚点约束（2026-11-06 主人提的：离左/右/上/下多远、居中轴多远）★★
    //   pin: { left, right, top, bottom, cx, cy, w, h }   单位 px
    //   · left+right 都有   → 宽度随父容器拉伸 ✓ 响应式
    //   · top+bottom 都有  → 高度随父容器拉伸 ✓
    //   · cx: 0           → 水平居中（left:50% + translateX(-50%)）✓
    //   · cy: 0           → 垂直居中 ✓
    //   · w / h           → 固定尺寸（和锚点同时写时以锚点为准的边不收窄 ✗ 用 w/h 固定）
    //   全部走 CSS 的 absolute + 各边距离 → **换宽度自动跟着变** ✓ 不是死坐标 ✓
    // on.click -> data-go（单层化时被删掉了，这里补回真实代码 ✓）
    //   ★ B-09（2026-11-21）：**只有 go:<screen> 才发 data-go** ✓
    //     导出脚本只实现了 `go:` 的锚点跳转；back / show: / hide: / toggle:
    //     没有对应分支 → 发出去就是"看着能点、点了没反应" ✗
    //     那四种动作是契约 §六 写给**真实实现方**的（history.back / setState），
    //     预览/导出不假装实现 ✗（方案 A：宁可不可点，也不给假反馈）
    // ★ P1-9（2026-11-22）：disabled 的控件**不再发 data-go** ——
    //   "看着能点、点了没反应"是 B-09 明令禁止的假反馈 ✗（禁用态的按钮不该能跳转）
    try {
      // ★ v5（2026-12-05，docs/UI-V2-INTERACTIONS-V5.md）：互斥组三字段 + 非 go 动作的原始动作串
      //   只在这些字段**存在时**才输出 → 老 spec 的 HTML 逐字节不变（v3/v4 的 sha1 守卫继续有效）
      var linkAttr = ''
      if (typeof node.group === 'string' && node.group) linkAttr += ' data-ui-group="' + esc(node.group) + '"'
      if (typeof node.group === 'string' && node.group && typeof node.value === 'string' && node.value) {
        linkAttr += ' data-ui-value="' + esc(node.value) + '"'
      }
      if (typeof node.when === 'string' && node.when) linkAttr += ' data-ui-when="' + esc(node.when) + '"'
      if (linkAttr) html = html.replace(' data-ui-path="', linkAttr + ' data-ui-path="')
      if (node.disabled) {
        html = html.replace(' data-ui-path="', ' data-ui-disabled="true" data-ui-path="')
      } else {
        var rawOn = node.on
        var goAct = (typeof rawOn === 'string') ? rawOn : (rawOn && rawOn.click)
        if (typeof goAct === 'string') {
          var act = goAct.trim()
          // 只有 go: 发 data-go（历史语义）；其余动作给视图读 data-ui-act（导出器不认识 → 不假装）
          if (/^go:\S+$/.test(act)) {
            html = html.replace(' data-ui-path="', ' data-go="' + esc(act) + '" data-ui-path="')
          } else if (act) {
            html = html.replace(' data-ui-path="', ' data-ui-act="' + esc(act) + '" data-ui-path="')
          }
        }
      }
    } catch (_) {}
    return html
  }

  function oneInner(node, base, ctx, pinStyle, pinAttr) {
    var t = node.type

    if (t === 'col' || t === 'row' || t === 'card' || t === 'list' || t === 'frame') {
      return box(node, base, ctx, pinStyle, pinAttr)
    }

    if (t === 'text') {
      // ★ P1-9（2026-11-22）：role 只提供**默认值**，显式 color / weight 优先 ✓
      //   旧实现先 push 显式 color 再 push role 默认色 → CSS 后者覆盖前者 ✗
      //   于是「caption + 自定义颜色」「h1 + weight:400」在面板里改了没效果 ✗
      var role = node.role
      // ★ v6（契约 §1）：fontSize / fontWeight 是 size / weight 的别名（同时存在以别名为准）
      var sizeRaw = node.fontSize != null ? node.fontSize : node.size
      var size = typeof sizeRaw === 'number' ? sizeRaw
        : (has(ROLE_SIZE, role) ? ROLE_SIZE[role] : ROLE_SIZE.body)
      var dfltColor = (role === 'hint' || role === 'caption') ? TOKEN['fg-hint'] : TOKEN.fg
      // ★ v4（契约 §3）：text.color 认语义色（ink/secondary/muted/brand/danger/success/warning）
      // ★ v7（契约 §1）：color 可以是状态映射（静态渲染取 default）
      var s = ['font-size:' + size + 'px', 'color:' + fgColor(condValue(node.color), dfltColor)]
      var weightRaw = node.fontWeight != null ? node.fontWeight : node.weight
      if (weightRaw) s.push('font-weight:' + weightRaw)
      else if (role === 'title' || role === 'h1' || role === 'h2') s.push('font-weight:600')
      if (node.align) s.push('text-align:' + node.align)
      // ★ v8（docs/UI-V2-FIELDS-V8.md §1）：文字下划线 —— textDecoration 优先于 underline 别名
      //   · 只对 text 生效（宿主白名单也只给 text；其它类型写盘 400）
      //   · 不写就一条都不推 ✓ 老 spec 输出逐字节不变（⑭ 的 sha1 守卫继续有效）
      var deco = ''
      if (typeof node.textDecoration === 'string' && node.textDecoration !== '') deco = node.textDecoration
      else if (node.underline === true) deco = 'underline'
      if (deco) s.push('text-decoration:' + cssVal(deco))
      if (typeof node.underlineColor === 'string' && node.underlineColor !== '') {
        s.push('text-decoration-color:' + cssVal(color(node.underlineColor, 'currentColor')))
      }
      var ut = Number(node.underlineThickness)
      if (node.underlineThickness != null && node.underlineThickness !== '' && isFinite(ut) && ut >= 0) {
        s.push('text-decoration-thickness:' + ut + 'px')
      }
      // ★ v3：lineHeight < 4 当倍数（1.4），否则当 px（20）；不写仍是 1.45（老稿不变 ✓）
      var lh = lineHeightOf(node.lineHeight)
      s.push('line-height:' + (lh || '1.45'))
      // ★ v3（2026-12-05）文字四件套（契约 §2）：只在写了的时候追加 ✓ 老 spec 输出不变
      if (node.letterSpacing != null) s.push('letter-spacing:' + px(node.letterSpacing))
      // ★ v6（契约 §1）：vertical-rl 与 vertical 等价（都输出 writing-mode:vertical-rl）
      if (node.writingMode === 'vertical' || node.writingMode === 'vertical-rl') s.push('writing-mode:vertical-rl')
      // rotate：没有 pin 时自己写 transform；有 pin 时由 one() 拼到 pin 的 transform 上（见上）
      if (node.rotate != null && !pinStyle) {
        var rotDeg = Number(node.rotate)
        if (isFinite(rotDeg)) s.push('transform:rotate(' + rotDeg + 'deg)')
      }
      return wrap('text', base, s.join(';'), esc(node.text || ''), pinStyle, pinAttr)
    }

    if (t === 'button') {
      var primary = !node.variant || node.variant === 'primary'
      var ghost = node.variant === 'ghost'
      var danger = node.variant === 'danger'
      // ★ v3：写了 bg / fg / 边框就**不再写 variant 的默认值** ✓
      //   这样每个属性在 inline style 里只出现一次（面板/导出都好查），老 spec 一个字都不变 ✓
      // ★ v6（契约 §1）：bgGradient 与 bg 同源 —— 写了渐变也算"有背景"，压掉 variant 主色
      // ★ v7（契约 §2.1）：fg 的别名 color（同时存在 color 优先）；bg / fg / color 都可是状态映射
      var btnGrad = gradientCss(node.bgGradient)
      var btnBg = condValue(node.bg)
      var hasBg = btnBg != null || !!btnGrad
      var btnFg = condValue(node.color != null ? node.color : node.fg)
      var hasFg = btnFg != null
      var hasBorder = node.borderWidth != null || node.borderColor != null
      // ★ v7（契约 §2.1）：button 补齐 fontSize / fontWeight / letterSpacing / lineHeight / writingMode
      //   不写时仍是 font-size:13px / font-weight:600（老输出逐字节不变）
      var btnFs = Number(node.fontSize)
      var btnFw = Number(node.fontWeight)
      var b = ['display:flex', 'align-items:center', 'justify-content:center',
        'height:32px', 'border-radius:8px',
        'font-size:' + (node.fontSize != null && isFinite(btnFs) && btnFs > 0 ? btnFs + 'px' : '13px'),
        'font-weight:' + (node.fontWeight != null && isFinite(btnFw) ? btnFw : '600'),
        'box-sizing:border-box', 'cursor:default']
      if (node.letterSpacing != null) b.push('letter-spacing:' + px(node.letterSpacing))
      var btnLh = lineHeightOf(node.lineHeight)
      if (btnLh) b.push('line-height:' + btnLh)
      if (node.writingMode === 'vertical' || node.writingMode === 'vertical-rl') b.push('writing-mode:vertical-rl')
      if (node.full) b.push('width:100%')
      if (primary) { if (!hasBg) b.push('background:' + TOKEN.accent); if (!hasFg) b.push('color:#fff') }
      if (ghost) {
        if (!hasBg) b.push('background:transparent')
        if (!hasBorder) b.push('border:1px solid ' + TOKEN.border)
        if (!hasFg) b.push('color:' + TOKEN['fg-secondary'])
      }
      if (danger) { if (!hasBg) b.push('background:' + TOKEN.danger); if (!hasFg) b.push('color:#fff') }
      if (node.disabled) { b.push('opacity:.45'); b.push('pointer-events:none') }
      // ★ v3（2026-12-05）按钮自定义外观（契约 §2）：bg 覆盖 variant 主色（可渐变 / 墨蓝 #0f2a3a）
      //   没写就一条都不推（老 spec 一个字节不变 ✓）
      if (hasBg) b.push('background:' + (btnGrad || cssVal(color(btnBg, TOKEN.accent))))
      // ★ v4（契约 §3）：button.fg / color 认语义色（brand / danger / success / warning / ink…）
      if (hasFg) b.push('color:' + cssVal(fgColor(btnFg, '#fff')))
      // ★ v7（契约 §2.2）：radius / borderRadius 同一个圆角
      var btnRad = radiusOf(node)
      if (btnRad != null) b.push('border-radius:' + px(btnRad))
      // ★ v7（契约 §1）：shadow 可以是状态映射
      var btnShadow = condValue(node.shadow)
      if (btnShadow != null) b.push('box-shadow:' + shadowCss(btnShadow))
      if (hasBorder) {
        var bw = node.borderWidth != null ? Number(node.borderWidth) : 1
        if (!isFinite(bw) || bw < 0) bw = 1
        if (bw === 0) b.push('border:none')
        else b.push('border:' + bw + 'px solid ' + cssVal(color(node.borderColor, TOKEN.border)))
      }
      return wrap('button', base, b.join(';'), esc(node.text || '按钮'), pinStyle, pinAttr)
    }

    if (t === 'input') {
      var i2 = ['display:flex', 'flex-direction:column', 'gap:4px']
      var label = node.label ? '<div style="font-size:11px;color:' + TOKEN['fg-secondary'] + '">' + esc(node.label) + '</div>' : ''
      var ph = node.value ? esc(node.value) : esc(node.hint || '')
      // ★ B-13（2026-11-21）：multiline:true → 3 行高（24px × 3 = 72px）的文本域外观 ✓
      //   用 min-height 而不是 height：多行字多时能撑开，别做死 ✗
      var multi = !!node.multiline
      var fldStyle = multi
        ? 'min-height:72px;display:flex;align-items:flex-start;padding:8px 10px;line-height:1.5;'
        : 'height:32px;display:flex;align-items:center;padding:0 10px;'
      var fld = '<div style="' + fldStyle + 'box-sizing:border-box;' +
        'border:1px solid ' + TOKEN.border + ';border-radius:8px;font-size:13px;color:' +
        (node.value ? TOKEN.fg : TOKEN['fg-hint']) + '">' + ph +
        (node.secure ? '<span style="margin-left:auto;font-size:11px;color:' + TOKEN['fg-hint'] + '">•••</span>' : '') +
        '</div>'
      return wrap('input', base, i2.join(';'), label + fld, pinStyle,
        pinAttr + (multi ? ' data-ui-multiline="true"' : ''))
    }

    if (t === 'image') {
      var ratio = typeof node.ratio === 'number' && node.ratio > 0 ? node.ratio : 1.6
      var hasSrc = typeof node.src === 'string' && node.src !== ''
      // ★ v3（2026-12-05）：image.radius 图片圆角（契约 §2）—— 不写仍是 8px（老稿不变 ✓）
      //   ★ v7（契约 §2.2）：borderRadius 是 radius 的别名
      var imgRad = radiusOf(node)
      var imgRadius = imgRad != null ? px(imgRad) : '8px'
      var imgBox = 'width:100%;aspect-ratio:' + ratio + ';border-radius:' + imgRadius + ';overflow:hidden'
      // ★ B-13（2026-11-21）：image.src / alt 真的渲染成 <img> ✓
      //   没有 src 仍走灰底占位（bg-layer + border）✗ 不画破图
      var imgInner = ''
      if (hasSrc) {
        // ★ v4（契约 §4）：image.fit = cover / contain / fill（缺省 cover；非法值兜底 cover）
        var imgFit = node.fit != null ? String(node.fit) : 'cover'
        if (FITS.indexOf(imgFit) < 0) imgFit = 'cover'
        imgInner = '<img src="' + esc(node.src) + '" alt="' + esc(node.alt || '') +
          '" style="width:100%;height:100%;object-fit:' + imgFit + ';display:block">'
      } else {
        imgBox += ';background:' + TOKEN['bg-layer'] + ';border:1px solid ' + TOKEN.border +
          ';background-size:cover;background-position:center'
      }
      return wrap('image', base, imgBox, imgInner, pinStyle, pinAttr)
    }

    if (t === 'icon') {
      // ★ v3（2026-12-05）：图标集 20 → 59；**未知名字不再静默当 star** ✗
      //   契约 §4：「未知名字 → 渲染成小方块占位，不崩」→ 空内容的虚线小方块 + data-ui-icon-unknown
      var iconSize = node.size || 16
      var iconCss = 'width:' + iconSize + 'px;height:' + iconSize + 'px;border-radius:4px;' +
        'border:1px solid ' + TOKEN.border + ';display:flex;align-items:center;justify-content:center;' +
        'font-size:9px;color:' + color(condValue(node.color), TOKEN['fg-secondary']) + ';flex:0 0 auto'
      var iconName = String(node.name == null ? '' : node.name)
      if (ICONS.indexOf(iconName) < 0) {
        return wrap('icon', base, iconCss + ';border-style:dashed',
          '', pinStyle, pinAttr + ' data-ui-icon-unknown="' + esc(iconName) + '"')
      }
      return wrap('icon', base, iconCss, esc(iconName.slice(0, 2)), pinStyle, pinAttr)
    }

    if (t === 'divider') {
      // numPx：面板可能传来字符串 '8' —— 不能拼成 "8 0"（非法 CSS，等于没缩进 ✗）
      // ★ v3（2026-12-05）：color / thickness（契约 §2）—— 不写仍是「1px 主题色」（老稿不变 ✓）
      // ★ v8（docs/UI-V2-FIELDS-V8.md §3）：divider 也认 borderWidth（thickness 的别名；thickness 优先）
      var dvThick = node.thickness != null ? node.thickness : node.borderWidth
      var dvH = dvThick != null ? numPx(dvThick) : '1px'
      // ★ v7（契约 §1）：color 可以是状态映射（静态渲染取 default）
      var dvCss = 'height:' + dvH + ';background:' + color(condValue(node.color), TOKEN.border)
      return wrap('divider', base, dvCss + ';margin:' + numPx(node.inset) + ' 0', '', pinStyle, pinAttr)
    }

    if (t === 'switch') {
      var on = !!node.on
      var row = '<div style="display:flex;align-items:center;gap:10px">' +
        '<div style="font-size:13px;color:' + TOKEN.fg + '">' + esc(node.label || '开关') + '</div>' +
        '<div style="margin-left:auto;width:36px;height:20px;border-radius:10px;position:relative;background:' +
        (on ? TOKEN.accent : TOKEN.border) + '">' +
        '<div style="position:absolute;top:2px;' + (on ? 'right:2px' : 'left:2px') +
        ';width:16px;height:16px;border-radius:8px;background:#fff"></div></div></div>'
      return wrap('switch', base, 'display:flex', row, pinStyle, pinAttr)
    }

    if (t === 'badge' || t === 'avatar') {
      var isAv = t === 'avatar'
      // avatar 带 src → 渲染成图片（契约 §3：avatar 有 src + size）✓
      if (isAv && node.src) {
        var avS = node.size != null ? Number(node.size) : 28
        var avImg = '<img src="' + esc(String(node.src)) + '" alt="' + esc(String(node.text || node.alt || '')) + '"'
          + ' style="width:100%;height:100%;object-fit:cover;display:block" />'
        return wrap('div', base, ['width:' + px(avS), 'height:' + px(avS), 'border-radius:999px',
          'overflow:hidden', 'flex:0 0 auto', 'background:var(--dsw-alias-bg-layer-1,#f7f8fa)'], avImg)
      }
      // ★ v8（docs/UI-V2-FIELDS-V8.md §3）：badge 也认 fontSize（size 的别名；fontSize 优先）
      var smallSizeRaw = (!isAv && node.fontSize != null) ? node.fontSize : node.size
      var smallSize = typeof smallSizeRaw === 'number' && smallSizeRaw > 0 ? smallSizeRaw : 0
      // ★ B-13（2026-11-21）：badge / avatar 的 size 数字 → 高度、圆角、字号按比例 ✓
      //   不写 size 时保持原默认外观（28 头像 / 10 号徽标）✓ 老稿零变化
      var smallBox
      if (isAv) {
        var av = smallSize || 28
        smallBox = 'width:' + av + 'px;height:' + av + 'px;border-radius:' + (av / 2) + 'px'
      } else if (smallSize) {
        smallBox = 'height:' + smallSize + 'px;padding:0 6px;border-radius:' + (smallSize / 2) + 'px'
      } else {
        smallBox = 'padding:1px 6px;border-radius:9px'
      }
      var smallFont = smallSize ? Math.max(9, Math.round(smallSize * 0.55)) : (isAv ? 11 : 10)
      // ★ v3（2026-12-05）：徽标着色（契约 §2）—— 状态点可用「●」+ color；不写沿用 accent/#fff ✓
      // ★ v6（契约 §1）：bgGradient 优先于 bg
      // ★ v7（契约 §1/§2.2）：bg / color 可以是状态映射；radius 认 borderRadius 别名
      var badgeGrad = gradientCss(node.bgGradient)
      var badgeBg = condValue(node.bg)
      var smallBg = badgeGrad || (badgeBg != null ? cssVal(color(badgeBg, TOKEN.accent)) : TOKEN.accent)
      // ★ v4（契约 §3）：badge.color 认语义色
      var badgeFg = condValue(node.color)
      var smallFg = badgeFg != null ? cssVal(fgColor(badgeFg, '#fff')) : '#fff'
      var smallStyle = smallBox + ';display:inline-flex;align-items:center;justify-content:center;font-size:' + smallFont +
        'px;background:' + smallBg + ';color:' + smallFg + ';flex:0 0 auto'
      var badgeRad = radiusOf(node)
      if (badgeRad != null) smallStyle += ';border-radius:' + px(badgeRad)
      return wrap(t, base, smallStyle,
        esc(node.text || (isAv ? 'A' : '1')), pinStyle, pinAttr)
    }

    // 未知控件：**画出来并标红**，不静默跳过 ✗（否则人以为设计就是空的 ✓）
    return wrap('unknown', base,
      'padding:6px 8px;border:1px dashed ' + TOKEN.danger + ';border-radius:6px;' +
      'font-size:11px;color:' + TOKEN.danger,
      esc('未知控件：' + t), pinStyle, pinAttr)
  }

  // 渲染一屏（返回 {ok, html, error}）
  //   opts.scale：等比缩放（窄栏里放不下 400 宽时就缩 ✓）
  function renderScreen(spec, opts) {
    opts = opts || {}
    if (!spec || !spec.root) return { ok: false, error: 'spec 缺 root' }
    var wh = sizeOf(spec)
    var w = wh[0]
    var h = wh[1]
    var scale = typeof opts.scale === 'number' && opts.scale > 0 ? opts.scale : 1

    var theme = spec.theme || {}
    var bg = color(theme.bg, TOKEN.bg)
    // ★ P1-9（2026-11-22）：整屏背景也能改（screen 级路径 → spec.root.bg）。
    //   铺在外层屏 div 上 ✓ 否则只盖住内容区、露出 theme 底色 ✗
    //   ★ v7（契约 §1）：root.bg 也可以是状态映射（静态渲染取 default）
    var rootBg = condValue(spec.root.bg)
    if (rootBg != null) bg = color(rootBg, bg)
    var rootStyle = 'display:flex;flex-direction:column;color:' + TOKEN.fg

    // ⚠️ 根节点直接用 spec.root ✓ 不要再套一层假容器 ✗
    //   套了会让根的路径变成 `login.col`，其子元素的路径全被污染 ✗
    //   （2026-11-02 首次跑测试就踩到了：login.col.email ✗）
    // hidden 是契约 §3 的通用字段：整屏也认（隐藏 = 空屏，不是"没变化"）
    // ★ v6：ctx 收集"这一页用到了 hover / active 吗" → 决定末尾要不要附共享样式表
    var ctx = {}
    var inner = spec.root.hidden ? '' : one(spec.root, spec.screen, ctx)

    var outer = '<div data-ui-screen="' + esc(spec.screen) + '"' +
      ' data-ui-platform="' + esc(spec.platform || 'web') + '"' +
      ' style="width:' + w + 'px;height:' + h + 'px;background:' + bg + ';' + rootStyle +
      ';overflow:hidden;box-sizing:border-box;transform:scale(' + scale + ');transform-origin:top left">' +
      inner + '</div>'

    var boxW = Math.round(w * scale)
    var boxH = Math.round(h * scale)
    var html = '<div data-ui-frame="' + esc(spec.screen) + '" style="width:' + boxW + 'px;height:' + boxH +
      'px;overflow:hidden;position:relative;border-radius:8px">' + outer + '</div>'
    // ★ v6（契约 §1）：hover / active 的共享样式**每次渲染只附一份**（在 HTML 末尾）
    //   没写这些字段的页（老 spec）一个字节都不追加 → sha1 守卫继续有效 ✓
    if (ctx.fx) html += '<style data-ui-fx="1">' + SHARED_FX_CSS + '</style>'
    return {
      ok: true,
      width: boxW,
      height: boxH,
      scale: scale,
      html: html
    }
  }

  // ── 注释：生成「待改」清单的一行（格式必须与规范第十四节一致）──────
  function formatAnnotation(path, text) {
    var p = String(path || '').trim()
    var t = String(text || '').trim()
    if (!p || !t) return ''
    return '- [ ] `' + p + '` —— ' + t
  }

  // 从 markdown 里找出「待改」小节，解析成 [{done, path, text, note}]
  //   ★ B-07（2026-11-21）：只读「待改」小节的行 ✓ 小节边界按标题层级判断 ✓
  //     不再把「实现反馈」里长得一样的条目读成注释 ✗
  function parseAnnotations(md) {
    var lines = String(md || '').split(/\r?\n/)
    var out = []
    var sec = findTodoSection(lines)
    if (!sec) return out
    for (var i = sec.head + 1; i < sec.end; i++) {
      var l = lines[i]
      var m = l.match(/^\s*-\s*\[( |x|X)\]\s*`([^`]+)`\s*——\s*(.+)$/)
      if (m) { out.push({ done: m[1] !== ' ', path: m[2], text: m[3].trim(), note: '' }); continue }
      var n = l.match(/^\s{2,}改法[:：]\s*(.+)$/)
      if (n && out.length) out[out.length - 1].note = n[1].trim()
    }
    return out
  }

  // ── 切块：scanUiBlocks 与 replaceBlockJson 共用这一份（2026-11-21 B-06）──
  //   ⚠️ 旧实现是两套规则：scanUiBlocks 要求围栏**闭合**才产出一块，
  //     replaceBlockJson 见一个 ```ui 就 +1 → 块体里出现一行 ```ui 时，
  //     两边对「第 index 块」的理解不同 → 属性面板改到别的屏还不报错 ✗
  //   现在只认「已闭合的块」：起点之后第一行单独的 ``` 才闭合；
  //     找不到闭合 = unclosed（单独记录，不进 blocks、不参与编号）
  //   ★ 改这里等于两个使用方一起改 —— 它们共用这一份切块结果 ✓
  function scanUiFences(md) {
    var text = String(md == null ? '' : md)
    var lines = text.split(/\r?\n/)
    var blocks = []
    var unclosed = []
    var k = 0
    while (k < lines.length) {
      if (!/^\s*```\s*ui\s*$/.test(lines[k])) { k++; continue }
      var start = k
      var end = -1
      for (var j = start + 1; j < lines.length; j++) {
        if (/^\s*```\s*$/.test(lines[j])) { end = j; break }
      }
      if (end < 0) {
        unclosed.push({ startLine: start, endLine: -1, error: '块未闭合' })
        break                        // 后面全在未闭合块里 → 不会再有块起点 ✓
      }
      blocks.push({
        index: blocks.length,
        startLine: start,
        endLine: end,
        json: lines.slice(start + 1, end).join('\n')
      })
      k = end + 1
    }
    return { blocks: blocks, unclosed: unclosed }
  }

  // ── 扫描文档里的 ```ui 块（返回位置与屏幕名 ✓ 视图与 AI 都用它）────
  //   blocks 只含**已闭合**块 ✓ index 与 replaceBlockJsonEx 完全一致 ✓
  //   blocks.unclosed 是附加信号（数组；不影响 length / 按索引遍历）：
  //     [{ startLine, endLine: -1, error: '块未闭合' }] ✓ 坏文档不再"看起来只有几块" ✗
  function scanUiBlocks(md) {
    var fences = scanUiFences(md)
    var out = fences.blocks.map(function (b) {
      var p = parseSpec(b.json)
      return {
        index: b.index,
        startLine: b.startLine,
        endLine: b.endLine,
        json: b.json,
        screen: p.ok ? p.spec.screen : '',
        error: p.ok ? '' : p.error
      }
    })
    out.unclosed = fences.unclosed
    return out
  }

  // ── 「待改」小节的增改（人加注释、AI 打勾都走这里 ✓ 保持原换行符 ✓）──
  //   契约写的是 H2 `## 待改`；历史文档里是 H3 `### 待改（注释）`；H4 也认 ✓
  //   括号后缀可选 ✓（`## 待改` 与 `### 待改（注释）` 算同一节）
  //   ⚠️ B-07（2026-11-21）：旧 TODO_RE 没有 m 标志 → test(整篇) 时 ^ 只匹配文首
  //     契约格式（H2）的文档总被判成"没有待改小节" → 额外追加一个空 H3 ✗
  //     且 markAnnotationDone 没有节范围 → 同路径会勾掉「实现反馈」里的条目 ✗
  var TODO_HEAD = '### 待改（注释）'   // 新建时沿用的标题（既有文档/测试的格式）
  var TODO_RE = /^#{2,4}\s*待改/m      // 行首 + m：整篇/单行判断都对 ✓
  var HEADING_RE = /^(#{1,6})(?:\s|$)/

  function eolOf(md) { return String(md).indexOf('\r\n') >= 0 ? '\r\n' : '\n' }

  function headingLevel(line) {
    var m = String(line).match(HEADING_RE)
    return m ? m[1].length : 0
  }

  // 找第一个「待改」小节：{ head, end, level }，区间 [head, end) 左闭右开
  //   边界 = 下一个**同级或更高级**标题 ✓（H2 待改里的 H3 仍属于这一节 ✓）
  //   旧实现只认 H1-H3 且不分级：H2 小节里写个 H3 小标题就被当成"下一节"✗，
  //   而 H4 小节遇到同为 H4 的下一个标题又不会停 ✗
  function findTodoSection(lines) {
    for (var i = 0; i < lines.length; i++) {
      if (!TODO_RE.test(lines[i])) continue
      var hm = String(lines[i]).match(/^(#{2,4})/)
      var level = hm ? hm[1].length : 2   // `##待改`（无空格）也能定级 ✓
      var end = lines.length
      for (var j = i + 1; j < lines.length; j++) {
        var lv = headingLevel(lines[j])
        if (lv && lv <= level) { end = j; break }
      }
      return { head: i, end: end, level: level }
    }
    return null
  }

  function ensureTodo(md) {
    var t = String(md == null ? '' : md)
    if (findTodoSection(t.split(/\r?\n/))) return t   // H2/H3/H4 已有 → 原样返回 ✓
    var e = eolOf(t)
    if (t.length && !/\n$/.test(t)) t += e
    return t + e + TODO_HEAD + e + e
  }

  // 只在「待改」小节内部插入 ✓（B-07：不再另起小节、不越过下一节）
  function appendAnnotation(md, path, text) {
    var line = formatAnnotation(path, text)
    if (!line) return md
    var t = ensureTodo(md)
    var e = eolOf(t)
    var lines = t.split(/\r?\n/)
    var sec = findTodoSection(lines)
    if (!sec) { lines.push(TODO_HEAD, '', line); return lines.join(e) + e }   // 兜底（ensureTodo 后不应发生）
    var ins = sec.end
    while (ins > sec.head + 1 && lines[ins - 1].trim() === '') ins--
    var tail = lines.slice(ins, sec.end)
    lines.splice.apply(lines, [ins, tail.length].concat([line], tail))
    return lines.join(e)
  }

  // AI 处理完一条：打勾 + 写「改法：」（幂等 ✓ 找不到就原样返回 ✓ 不瞎改）
  //   B-07：只在「待改」小节范围内匹配 ✓（同路径的「实现反馈」条目不碰 ✗）
  function markAnnotationDone(md, path, note) {
    var t = String(md == null ? '' : md)
    var e = eolOf(t)
    var lines = t.split(/\r?\n/)
    var sec = findTodoSection(lines)
    if (!sec) return t
    var p = String(path || '')
    for (var i = sec.head + 1; i < sec.end; i++) {
      var m = lines[i].match(/^(\s*-\s*)\[( |x|X)\](\s*`([^`]+)`)/)
      if (!m || m[4] !== p) continue
      if (m[2] !== ' ') return t
      lines[i] = m[1] + '[x]' + m[3] + lines[i].slice(m[0].length)
      if (note) lines.splice(i + 1, 0, '      改法：' + String(note).trim())
      return lines.join(e)
    }
    return t
  }

  // ── 图层树（2026-11-04 第 1 轮）：把 spec 摊平成可点的图层列表 ──
  //   返回 [{ path, type, label, depth, id }] ✓ 顺序 = 视觉顺序 ✓ 与预览的 data-ui-path 一致 ✓
  //   ⚠️ 纯函数，不碰 DOM ✓ 这样图层和预览用的路径永远是同一套 ✓ 不会点错位 ✓
  var TYPE_LABEL = {
    col: '容器', row: '横向容器', card: '卡片', list: '列表', frame: '画板',
    text: '文字', button: '按钮', input: '输入', image: '图片',
    icon: '图标', divider: '分割线', switch: '开关', badge: '徽标', avatar: '头像'
  }

  function layerTree(spec) {
    var out = []
    if (!spec || !spec.root) return out
    var screen = spec.screen || 'screen'
    out.push({ path: screen, type: spec.root.type || "col", label: screen + '（整屏）', depth: 0, id: '' })
    function walk(node, base, depth) {
      if (!node || !node.type) return
      var kids = node.children || []
      for (var i = 0; i < kids.length; i++) {
        var c = kids[i]
        if (!c || !c.type) continue
        var seg = c.id ? c.id : ((c.type || 'node') + '#' + i)   // 与渲染器一致 ✓
        var path = base + '.' + seg
        // ★ v3：frame 的图层名优先用画板名（契约 §3 的 name）—— 「画板「局域网」」比 #2 好认 ✓
        //   其它控件的老标签规则一个字都不动 ✓
        var label = (TYPE_LABEL[c.type] || c.type) + (c.text ? '「' + String(c.text).slice(0, 12) + '」' : (c.id ? ' ' + c.id : ''))
        // ★ v6（契约 §2）：name 对**任何节点**都可写（图层树显示用）——
        //   · frame：语义不变（v3 起就是「画板「名字」」）
        //   · icon：name 是**图标名**（既有语义优先），不参与图层名
        //   · 其它控件：有 name 就用「类型「名字」」，没有就维持原来的类型/文本/id 标签 ✓
        if (c.type === 'frame' && c.name) {
          label = (TYPE_LABEL.frame || 'frame') + '「' + String(c.name).slice(0, 12) + '」'
        } else if (c.type !== 'icon' && typeof c.name === 'string' && c.name) {
          label = (TYPE_LABEL[c.type] || c.type) + '「' + String(c.name).slice(0, 12) + '」'
        }
        out.push({
          path: path,
          type: c.type,
          label: label,
          depth: depth,
          id: c.id || ''
        })
        walk(c, path, depth + 1)
      }
      // list 的模板也列出来（带 items[*] 前缀 ✓ 让人知道它是重复的）
      if (node.type === 'list' && node.template) {
        var n = Array.isArray(node.items) ? node.items.length : (typeof node.items === 'number' ? node.items : 1)
        out.push({
          path: base + '.items[*]',
          type: node.template.type || 'text',
          label: '列表项模板 ×' + n,
          depth: depth + 1,
          id: ''
        })
      }
    }
    walk({ type: spec.root.type, children: spec.root.children, id: '', template: spec.root.template }, screen, 1)
    return out
  }

  // ── 属性面板的地基（第 2 轮，2026-11-04）────────────────────────
  //   findNode    按 ui-path 找到节点（路径规则与 layerTree / data-ui-path 一致）
  //   setProp     改一个属性，**只动那一处** ✓ 返回新的 JSON 文本 ✓
  //               ⚠️ 会按 2 空格重排缩进（这是刻意的 ✓ 可保证每次改都得到一份规整文本 ✓
  //                  代价是 diff 会带上缩进差异 ✗ 好处是永不写出破格式 ✗）
  
  function findNode(spec, uiPath) {
    if (!spec || !spec.root || !uiPath) return null
    var segs = String(uiPath).split('.').filter(Boolean)
    if (!segs.length) return null
    if (segs[0] !== (spec.screen || segs[0])) return null
    var node = spec.root
    for (var i = 1; i < segs.length; i++) {
      var seg = segs[i]
      if (seg === 'items[*]') { node = node.template || null; if (!node) return null; continue }
      var kids = node.children || []
      var hit = null
      var wantIdx = -1
      var hashAt = seg.indexOf('#')
      var wantBase = seg
      if (hashAt > 0) { wantBase = seg.slice(0, hashAt); wantIdx = parseInt(seg.slice(hashAt + 1), 10) }
      for (var k = 0; k < kids.length; k++) {
        var c = kids[k]
        var name = c.id ? c.id : ((c.type || 'node') + '#' + k)
        if (wantIdx < 0) {
          if (c.id === seg || (!c.id && c.type === seg)) { hit = c; break }
        } else if (name === seg) { hit = c; break }
      }
      if (!hit) return null
      node = hit
    }
    return node
  }

  // ══ 属性字段表（P1-9，2026-11-22）════════════════════════════════════
  //   三条硬约束（tools/test-ui-fields.cjs 全部锁住）：
  //     ① EDITABLE 里每个键都必须被渲染器**真读**（不许"面板能填、渲染不读"）
  //     ② FIELDS_BY_TYPE 是「控件 → 可写字段」的唯一来源
  //        （setProp 的类型校验与面板展示同源，白名单不会各写一套 ✗）
  //     ③ 契约 §3 的字段：要么可写，要么明确拒绝（error 里点名该字段）
  //
  //   历史：B-12（2026-11-21）把 free / x / y / w / h 清出白名单（旧自由定位死代码，
  //   渲染统一走 pin）；B-13 补了 image.src/alt/ratio、input.multiline、badge.size。
  //   v3（2026-12-05，docs/UI-V2-FIELDS-V3.md）补：
  //     · 通用     shadow / borderWidth / borderColor（col / row / card / frame 都认）
  //     · text     letterSpacing / lineHeight / writingMode / rotate
  //     · button   bg / fg / radius / shadow / borderWidth / borderColor
  //     · badge    bg / color / radius；divider color / thickness；image radius
  //     · 新类型   frame（画板）：name / w / h / radius / bg / shadow / pad / gap / overflow / 边框
  //   ⚠️ frame 的 w / h **故意不进 EDITABLE**：EDITABLE.w 必须保持 falsy
  //      （tools/test-ui-contract.cjs 锁住 B-12「w/h = 废弃自由定位」的语义），
  //      frame 的固定尺寸走 applyNodeField 里的专用分支 ✓ 面板仍从 FIELD_SPECS 拿到 w/h ✓
  var EDITABLE = {
    text: 1, size: 1, weight: 1, role: 1, color: 1, align: 1,
    variant: 1, full: 1, disabled: 1, hidden: 1, on: 1, group: 1, value: 1, when: 1,
    radius: 1, pad: 1, gap: 1, bg: 1, justify: 1, wrap: 1, flex: 1,
    secure: 1, label: 1, hint: 1, value: 1, multiline: 1,
    src: 1, alt: 1, ratio: 1, name: 1, inset: 1,
    items: 1, template: 1, times: 1, id: 1, pin: 1,
    // v3 新增
    shadow: 1, borderWidth: 1, borderColor: 1, fg: 1,
    letterSpacing: 1, lineHeight: 1, writingMode: 1, rotate: 1,
    thickness: 1, overflow: 1,
    // v4 新增（契约 §4）：image.fit（x / y / w / h 仍不进 EDITABLE —— B-12 语义锁住）
    fit: 1,
    // v6 新增（契约 §1）：字体别名（text） + 通用视觉字段
    fontSize: 1, fontWeight: 1,
    opacity: 1, backdropBlur: 1, hover: 1, active: 1, bgGradient: 1,
    // v7 新增（docs/UI-V2-FIELDS-V7.md §2）：borderRadius 是 radius 的别名（radius 优先）
    borderRadius: 1,
    // v8 新增（docs/UI-V2-FIELDS-V8.md §1/§3）：文字下划线四件套 + 两个别名
    underline: 1, textDecoration: 1, underlineColor: 1, underlineThickness: 1
  }

  // 通用字段（契约 §3：任何控件都可以有）
  //   ★ v4（docs/UI-V2-FIELDS-V4.md §1/§7）：x / y / w / h 对**任何节点**都合法
  //     —— v2 写盘（40-store 的 UI_STORE_UNIVERSAL）认它们；
  //        v1 setProp 仍按 B-12 明确拒绝 x/y/w/h（test-ui-contract 锁住，这里不放开 ✗）
  //   ★ v6（docs/UI-V2-FIELDS-V6.md §1/§2）：name / opacity / backdropBlur / hover / active /
  //     bgGradient 对任何节点都合法（宿主 40-store 的 UI_STORE_UNIVERSAL 必须同步）
  var UNIVERSAL = { id: 1, hidden: 1, pin: 1, on: 1, x: 1, y: 1, w: 1, h: 1, group: 1, value: 1, when: 1,
    name: 1, opacity: 1, backdropBlur: 1, hover: 1, active: 1, bgGradient: 1 }

  // 每个控件**真正读**的字段 = 可写字段（与 EDITABLE 同源）
  //   list 只读 items/template/times/gap —— 它的 pad/align 等不给写（渲染不读 ✗）
  //   ⚠️ 键顺序与 src/features/ui-canvas/40-store.js 的 UI_STORE_FIELDS_BY_TYPE 逐字一致
  //      （tools/test-ui-v2-store.cjs 的 K 段用 JSON.stringify 深比较两表）
  var FIELDS_BY_TYPE = {
    col:      { gap: 1, pad: 1, align: 1, justify: 1, wrap: 1, bg: 1, radius: 1, borderRadius: 1, flex: 1, shadow: 1, borderWidth: 1, borderColor: 1, overflow: 1 , group: 1, value: 1, when: 1},
    row:      { gap: 1, pad: 1, align: 1, justify: 1, wrap: 1, bg: 1, radius: 1, borderRadius: 1, flex: 1, shadow: 1, borderWidth: 1, borderColor: 1, overflow: 1 , group: 1, value: 1, when: 1},
    card:     { gap: 1, pad: 1, align: 1, justify: 1, wrap: 1, bg: 1, radius: 1, borderRadius: 1, flex: 1, shadow: 1, borderWidth: 1, borderColor: 1, overflow: 1 , group: 1, value: 1, when: 1},
    list:     { items: 1, template: 1, times: 1, gap: 1, overflow: 1 , group: 1, value: 1, when: 1},
    text:     { text: 1, role: 1, size: 1, weight: 1, fontSize: 1, fontWeight: 1, color: 1, align: 1, letterSpacing: 1, lineHeight: 1, writingMode: 1, rotate: 1, underline: 1, textDecoration: 1, underlineColor: 1, underlineThickness: 1 , group: 1, value: 1, when: 1},
    button:   { text: 1, variant: 1, full: 1, disabled: 1, bg: 1, fg: 1, color: 1, fontSize: 1, fontWeight: 1, letterSpacing: 1, lineHeight: 1, writingMode: 1, radius: 1, borderRadius: 1, shadow: 1, borderWidth: 1, borderColor: 1 , group: 1, value: 1, when: 1},
    input:    { label: 1, hint: 1, value: 1, secure: 1, multiline: 1 , group: 1, value: 1, when: 1},
    image:    { src: 1, ratio: 1, alt: 1, radius: 1, borderRadius: 1, fit: 1 , group: 1, value: 1, when: 1},
    icon:     { name: 1, size: 1, color: 1 , group: 1, value: 1, when: 1},
    divider:  { inset: 1, color: 1, thickness: 1, borderWidth: 1 , group: 1, value: 1, when: 1},
    switch:   { label: 1, on: 1 , group: 1, value: 1, when: 1},
    badge:    { text: 1, size: 1, fontSize: 1, bg: 1, color: 1, radius: 1, borderRadius: 1 , group: 1, value: 1, when: 1},
    avatar:   { src: 1, alt: 1, text: 1, size: 1 , group: 1, value: 1, when: 1},
    frame:    { name: 1, w: 1, h: 1, radius: 1, borderRadius: 1, bg: 1, shadow: 1, pad: 1, gap: 1, overflow: 1, borderWidth: 1, borderColor: 1 , group: 1, value: 1, when: 1 }
  }

  // 面板字段的展示顺序 / 中文名 / 控件类型
  //   kind: text | num | bool | select | json（ui-view 的 field(label,key,kind,options) 可直接消费）
  //   ★ 视图侧以后加字段只要遍历这份表 ✓ 不用再手写 if (type === …)
  var CONTAINER_FIELDS = [
    { key: 'gap', label: '间距', kind: 'num' },
    { key: 'pad', label: '内距', kind: 'num' },
    { key: 'align', label: '交叉轴对齐', kind: 'select', options: ['', 'flex-start', 'center', 'flex-end', 'stretch'] },
    { key: 'justify', label: '主轴对齐', kind: 'select', options: ['', 'flex-start', 'center', 'flex-end', 'space-between', 'space-around'] },
    { key: 'wrap', label: '换行', kind: 'bool' },
    { key: 'bg', label: '背景', kind: 'select', options: [''].concat(Object.keys(TOKEN)) },
    { key: 'radius', label: '圆角', kind: 'num' },
    { key: 'flex', label: '伸缩比', kind: 'num' },
    // v3：柔和投影 + 可调边框（契约 §1）
    { key: 'shadow', label: '投影', kind: 'select', options: [''].concat(ENUMS.shadow) },
    { key: 'borderWidth', label: '边框粗细', kind: 'num' },
    { key: 'borderColor', label: '边框颜色', kind: 'text' },
    // v4（契约 §2）：溢出（visible / hidden / auto）；不写默认 visible
    { key: 'overflow', label: '溢出', kind: 'select', options: [''].concat(ENUMS.overflow) }
  ]
  // frame（画板，契约 §3）—— 键集合必须与 FIELDS_BY_TYPE.frame 一致 ✓
  var FRAME_FIELDS = [
    { key: 'name', label: '画板名', kind: 'text' },
    { key: 'w', label: '宽（8–4000）', kind: 'num' },
    { key: 'h', label: '高（8–4000）', kind: 'num' },
    { key: 'radius', label: '圆角', kind: 'num' },
    { key: 'bg', label: '背景', kind: 'select', options: [''].concat(Object.keys(TOKEN)) },
    { key: 'shadow', label: '投影', kind: 'select', options: [''].concat(ENUMS.shadow) },
    { key: 'pad', label: '内距', kind: 'num' },
    { key: 'gap', label: '间距', kind: 'num' },
    { key: 'overflow', label: '溢出', kind: 'select', options: [''].concat(ENUMS.overflow) },
    { key: 'borderWidth', label: '边框粗细', kind: 'num' },
    { key: 'borderColor', label: '边框颜色', kind: 'text' }
  ]
  var FIELD_SPECS = {
    col: CONTAINER_FIELDS,
    row: CONTAINER_FIELDS,
    card: CONTAINER_FIELDS,
    frame: FRAME_FIELDS,
    list: [
      { key: 'items', label: '数量', kind: 'num' },
      { key: 'template', label: '模板 JSON', kind: 'json' },
      { key: 'times', label: '数量（老字段）', kind: 'num' },
      { key: 'gap', label: '间距', kind: 'num' },
      // v4（契约 §2）：list 也认 overflow
      { key: 'overflow', label: '溢出', kind: 'select', options: [''].concat(ENUMS.overflow) }
    ],
    text: [
      { key: 'text', label: '文字', kind: 'text' },
      { key: 'role', label: '字号档', kind: 'select', options: [''].concat(Object.keys(ROLE_SIZE)) },
      { key: 'size', label: '字号', kind: 'num' },
      { key: 'weight', label: '字重', kind: 'select', options: ['', '400', '500', '600', '700'] },
      // v6（契约 §1）：size / weight 的别名（同时存在以别名为准，渲染器按别名取）
      { key: 'fontSize', label: '字号（别名）', kind: 'num' },
      { key: 'fontWeight', label: '字重（别名）', kind: 'num' },
      { key: 'color', label: '颜色', kind: 'select', options: [''].concat(Object.keys(TOKEN)) },
      { key: 'align', label: '对齐', kind: 'select', options: ['', 'left', 'center', 'right', 'justify'] },
      // v3（契约 §2）：字距 / 行高 / 竖排 / 旋转
      { key: 'letterSpacing', label: '字距（px）', kind: 'num' },
      { key: 'lineHeight', label: '行高（<4 当倍数）', kind: 'num' },
      { key: 'writingMode', label: '竖排', kind: 'select', options: [''].concat(ENUMS.writingMode) },
      { key: 'rotate', label: '旋转（deg）', kind: 'num' },
      // v8（docs/UI-V2-FIELDS-V8.md §1）：文字下划线（textDecoration 优先于 underline 别名）
      { key: 'underline', label: '下划线', kind: 'bool' },
      { key: 'textDecoration', label: '文字装饰（优先）', kind: 'text' },
      { key: 'underlineColor', label: '下划线颜色', kind: 'text' },
      { key: 'underlineThickness', label: '下划线粗细（px）', kind: 'num' }
    ],
    button: [
      { key: 'text', label: '文字', kind: 'text' },
      { key: 'variant', label: '变体', kind: 'select', options: ['', 'primary', 'ghost', 'danger'] },
      { key: 'full', label: '满宽', kind: 'bool' },
      { key: 'disabled', label: '禁用', kind: 'bool' },
      // v3（契约 §2）：bg 覆盖 variant 主色（可渐变 / 墨蓝），fg 覆盖文字色
      { key: 'bg', label: '背景', kind: 'text' },
      { key: 'fg', label: '文字色', kind: 'text' },
      // v7（契约 §2.1）：color 是 fg 的别名（同时存在 color 优先）；字号/字重/字距/行高/竖排补齐
      { key: 'color', label: '文字色（color 优先）', kind: 'text' },
      { key: 'fontSize', label: '字号', kind: 'num' },
      { key: 'fontWeight', label: '字重', kind: 'num' },
      { key: 'letterSpacing', label: '字距（px）', kind: 'num' },
      { key: 'lineHeight', label: '行高（<4 当倍数）', kind: 'num' },
      { key: 'writingMode', label: '竖排', kind: 'select', options: [''].concat(ENUMS.writingMode) },
      { key: 'radius', label: '圆角', kind: 'num' },
      { key: 'shadow', label: '投影', kind: 'select', options: [''].concat(ENUMS.shadow) },
      { key: 'borderWidth', label: '边框粗细', kind: 'num' },
      { key: 'borderColor', label: '边框颜色', kind: 'text' }
    ],
    input: [
      { key: 'label', label: '标签', kind: 'text' },
      { key: 'hint', label: '提示', kind: 'text' },
      { key: 'value', label: '值', kind: 'text' },
      { key: 'secure', label: '密码', kind: 'bool' },
      { key: 'multiline', label: '多行', kind: 'bool' }
    ],
    image: [
      { key: 'src', label: '图片地址', kind: 'text' },
      { key: 'ratio', label: '宽高比', kind: 'num' },
      { key: 'alt', label: '替代文字', kind: 'text' },
      { key: 'radius', label: '圆角', kind: 'num' },
      // v4（契约 §4）：object-fit（cover / contain / fill）
      { key: 'fit', label: '填充方式', kind: 'select', options: ENUMS.fit.slice() }
    ],
    icon: [
      { key: 'name', label: '图标名', kind: 'select', options: ICONS.slice() },
      { key: 'size', label: '尺寸', kind: 'num' },
      { key: 'color', label: '颜色', kind: 'select', options: [''].concat(Object.keys(TOKEN)) }
    ],
    divider: [
      { key: 'inset', label: '缩进', kind: 'num' },
      { key: 'color', label: '颜色', kind: 'text' },
      { key: 'thickness', label: '粗细（px）', kind: 'num' },
      // v8（契约 §3）：divider 也收 borderWidth（thickness 的别名；thickness 优先）
      { key: 'borderWidth', label: '粗细（别名）', kind: 'num' }
    ],
    switch: [
      { key: 'label', label: '文字', kind: 'text' },
      { key: 'on', label: '开关', kind: 'bool' }
    ],
    badge: [
      { key: 'text', label: '文字', kind: 'text' },
      { key: 'size', label: '字号', kind: 'num' },
      // v8（契约 §3）：badge 也收 fontSize（size 的别名；fontSize 优先）
      { key: 'fontSize', label: '字号（别名）', kind: 'num' },
      { key: 'bg', label: '背景', kind: 'text' },
      { key: 'color', label: '文字色', kind: 'text' },
      { key: 'radius', label: '圆角', kind: 'num' }
    ],
    avatar: [
      { key: 'src', label: '图片地址', kind: 'text' },
      { key: 'alt', label: '替代文字', kind: 'text' },
      { key: 'text', label: '文字', kind: 'text' },
      { key: 'size', label: '尺寸', kind: 'num' }
    ]
  }

  // ★ v5（2026-12-05，docs/UI-V2-INTERACTIONS-V5.md）：互斥组三字段对所有控件都能写
  //   不往 13 份数组里逐条手抄（漏一处就"面板看不到、渲染却认"✗）→ 定义后统一追加
  var LINK_FIELDS = [
    { key: 'group', label: '组', kind: 'text' },
    { key: 'value', label: '值', kind: 'text' },
    { key: 'when', label: '显示条件', kind: 'text' }
  ]
  Object.keys(FIELD_SPECS).forEach(function (t) {
    var extra = (t === 'input') ? LINK_FIELDS.filter(function (f) { return f.key !== 'value' }) : LINK_FIELDS
    var seen = {}
    FIELD_SPECS[t] = FIELD_SPECS[t].concat(extra).filter(function (f) {
      if (seen[f.key]) return false
      seen[f.key] = 1
      return true
    })
  })

  function fieldsFor(type) {
    return (has(FIELD_SPECS, type) ? FIELD_SPECS[type] : []).slice()
  }

  // ── screen 级字段（契约 §2）：uiPath = 屏名（如 's'，也接受 's.size'）──────
  //   整屏选中时不再是"取不到属性" ✓ size 宽高可改、platform/notes 可改；
  //   theme 只读展示（写 → 明确报错）；screen（屏名）不可改（会让所有路径失效）
  var SCREEN_EDITABLE = { size: 1, sizeW: 1, sizeH: 1, width: 1, height: 1, platform: 1, notes: 1 }
  var SCREEN_READONLY = { theme: 1, screen: 1 }
  var SCREEN_FIELDS = [
    { key: 'sizeW', label: '屏宽', kind: 'num' },
    { key: 'sizeH', label: '屏高', kind: 'num' },
    { key: 'platform', label: '平台', kind: 'select', options: PLATFORMS.slice() },
    { key: 'notes', label: '给实现方的备注', kind: 'text' },
    { key: 'theme', label: '主题覆盖（只读）', kind: 'readonly', readonly: true }
  ]

  // 旧版自由定位字段：已废弃（渲染统一走 pin）→ setProp 明确拒绝并说清替代方案 ✓
  //   不能只回一句"不支持" ✗：调用方不知道该怎么办；也不能静默接受 ✗：那就是"写了没效果"
  var DEPRECATED = { free: 1, x: 1, y: 1, w: 1, h: 1 }

  // 不支持的字段统一走这里：error **必须**带字段名（面板要显示"为什么没改成"）
  function unsupported(key, why) {
    return { ok: false, error: '该字段不支持在面板改：' + key + (why ? '（' + why + '）' : '') }
  }

  function isBlank(v) {
    return v === '' || v === null || v === undefined || v === '__unset__'
  }

  // 屏幕级路径：'s'（整屏）或 's.<屏幕字段>'（如 's.size'）
  //   ⚠️ 与控件 id 同名时**控件优先**（'s.size' 若真有 id=size 的控件，就改控件 ✓）
  function screenTarget(spec, uiPath, key) {
    if (!spec || !spec.screen || !uiPath) return null
    var p = String(uiPath).trim()
    if (p === spec.screen) {
      var field = (has(SCREEN_EDITABLE, key) || has(SCREEN_READONLY, key)) ? key : ''
      return { screen: true, field: field }
    }
    if (p.indexOf(spec.screen + '.') !== 0) return null
    var rest = p.slice(spec.screen.length + 1)
    if (rest === 'size.w') return { screen: true, field: 'sizeW' }
    if (rest === 'size.h') return { screen: true, field: 'sizeH' }
    if (!has(SCREEN_EDITABLE, rest) && !has(SCREEN_READONLY, rest)) return null
    if (findNode(spec, p)) return null            // 真有同名控件 → 不抢
    return { screen: true, field: rest }
  }

  // 沿渲染/图层树同一套路径规则，找回某个节点自己的 ui-path（改 id 后用）
  function locateNode(spec, target) {
    if (!spec || !spec.root || !target) return ''
    if (spec.root === target) return spec.screen || ''
    var found = ''
    function walk(node, base) {
      var kids = node.children || []
      for (var i = 0; i < kids.length; i++) {
        var c = kids[i]
        if (!c) continue
        var pth = childPath(base, c, i)
        if (c === target) { found = pth; return true }
        if (walk(c, pth)) return true
      }
      if (node.type === 'list' && node.template) {
        var tp = base + '.items[*]'
        if (node.template === target) { found = tp; return true }
        if (walk(node.template, tp)) return true
      }
      return false
    }
    walk(spec.root, spec.screen || '')
    return found
  }

  // 数值类字段：面板给的是 number；'12' 这种数字字符串也收，统一转 number 写回 ✓
  var NUM_FIELDS = { size: 1, ratio: 1, gap: 1, pad: 1, radius: 1, flex: 1, times: 1, inset: 1,
    // v3 新增（契约 §2）：粗细 / 字距（可为负）/ 行高 / 旋转（deg）
    borderWidth: 1, thickness: 1, letterSpacing: 1, lineHeight: 1, rotate: 1,
    // v6 新增（契约 §1）：字体别名 + 毛玻璃半径（opacity 单独判 0–1）
    fontSize: 1, fontWeight: 1, backdropBlur: 1,
    // v7 新增（契约 §2.2）：borderRadius 是 radius 的别名
    borderRadius: 1,
    // v8 新增（契约 §1）：文字下划线粗细（px，非负）
    underlineThickness: 1 }
  var VARIANT_VALUES = ['primary', 'ghost', 'danger']
  // v3 枚举字段 → 合法值（与 ENUMS 同源；非法值**明确报错**，不静默忽略 ✗）
  //   ★ v4（契约 §4）：fit（cover / contain / fill）
  var ENUM_FIELDS = { shadow: 'shadow', writingMode: 'writingMode', overflow: 'overflow', fit: 'fit' }

  // frame 的固定尺寸（契约 §3）：w/h 是画板契约字段，不是 B-12 报废的自由定位
  //   ⚠️ 特意**不进 EDITABLE**（EDITABLE.w/h 必须保持 falsy，test-ui-contract 锁住）
  function frameSizeField(spec, node, key, value) {
    if (isBlank(value)) { delete node[key]; return { ok: true, json: JSON.stringify(spec, null, 2) } }
    var n = Number(value)
    if (!isFinite(n) || Math.floor(n) !== n || n < FRAME_SIZE_MIN || n > FRAME_SIZE_MAX) {
      return { ok: false, error: 'frame.' + key + ' 必须是 ' + FRAME_SIZE_MIN + '–' + FRAME_SIZE_MAX + ' 的整数（收到：' + String(value) + '）' }
    }
    node[key] = n
    return { ok: true, json: JSON.stringify(spec, null, 2) }
  }

  // v3：非负 / 正数约束（0 边框合法；行高必须 > 0）
  //   ★ v6（契约 §1）：backdropBlur 不能为负；fontSize 必须 > 0（字号 0 等于没字）
  //   ★ v7（契约 §2.2）：borderRadius 不能为负
  var NON_NEG_FIELDS = { borderWidth: 1, thickness: 1, backdropBlur: 1, borderRadius: 1, underlineThickness: 1 }
  var POSITIVE_FIELDS = { lineHeight: 1, fontSize: 1 }

  // ★ v6（契约 §1）：hover / active / bgGradient 的对象形状（与宿主 40-store 同口径）
  //   ★ v7（契约 §2.3）：active 也收 lift（与 hover 对齐）
  var FX_KEYS = {
    hover: { bg: 1, color: 1, lift: 1 },
    active: { bg: 1, color: 1, lift: 1 }
  }
  function fxObjectField(key, value) {
    var shape = has(FX_KEYS, key) ? FX_KEYS[key] : null
    if (!shape) return { ok: false, error: '内部错误：' + key + ' 没有形状定义' }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, error: key + ' 必须是对象 {bg?, color?, lift?}（收到：' + JSON.stringify(value) + '）' }
    }
    var out = {}
    var keys = Object.keys(value)
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i]
      if (!has(shape, k)) {
        return { ok: false, error: key + ' 不支持键 "' + k + '"（可用：' + Object.keys(shape).join(' / ') + '）' }
      }
      if (k === 'lift') {
        var n = Number(value[k])
        if (!isFinite(n)) return { ok: false, error: key + '.lift 必须是数字（收到：' + JSON.stringify(value[k]) + '）' }
        out[k] = n
      } else {
        if (typeof value[k] !== 'string' || !value[k]) {
          return { ok: false, error: key + '.' + k + ' 必须是非空字符串（颜色 / 主题 token）' }
        }
        out[k] = value[k]
      }
    }
    return { ok: true, value: out }
  }

  // ★ v6（契约 §1）：bgGradient = {from, to, angle?}
  function gradientField(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, error: 'bgGradient 必须是对象 {from, to, angle?}（收到：' + JSON.stringify(value) + '）' }
    }
    var allowed = { from: 1, to: 1, angle: 1 }
    var keys = Object.keys(value)
    for (var i = 0; i < keys.length; i++) {
      if (!has(allowed, keys[i])) {
        return { ok: false, error: 'bgGradient 不支持键 "' + keys[i] + '"（可用：from / to / angle）' }
      }
    }
    if (typeof value.from !== 'string' || !value.from) {
      return { ok: false, error: 'bgGradient.from 必须是非空字符串（起始颜色）' }
    }
    if (typeof value.to !== 'string' || !value.to) {
      return { ok: false, error: 'bgGradient.to 必须是非空字符串（结束颜色）' }
    }
    var out = { from: value.from, to: value.to }
    if (value.angle != null && value.angle !== '') {
      var ang = Number(value.angle)
      if (!isFinite(ang)) return { ok: false, error: 'bgGradient.angle 必须是数字（收到：' + JSON.stringify(value.angle) + '）' }
      out.angle = ang
    }
    return { ok: true, value: out }
  }

  // ★ v7（契约 §1）：五个样式字段的状态映射对象（与宿主 40-store 同口径）
  //   · 键只允许 "<组>==<值>" / "default"；对象里的值仍按字段类型校验
  //   · 嵌套对象一律拒（值必须是静态值）
  function styleCondValueField(key, value) {
    if (key === 'opacity') {
      var n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
      if (typeof n !== 'number' || !isFinite(n)) {
        return { ok: false, error: 'opacity 必须是数字（收到：' + JSON.stringify(value) + '）' }
      }
      if (n < 0 || n > 1) return { ok: false, error: 'opacity 必须在 0–1 之间（收到：' + JSON.stringify(value) + '）' }
      return { ok: true, value: n }
    }
    if (key === 'shadow') {
      if (typeof value === 'number') {
        if (!isFinite(value) || Math.floor(value) !== value || value < 0 || value > 3) {
          return { ok: false, error: 'shadow 只能是 ' + ENUMS.shadow.join(' / ') + '，或数字 0 / 1 / 2 / 3（收到：' + JSON.stringify(value) + '）' }
        }
        return { ok: true, value: value }
      }
      if (typeof value !== 'string') {
        return { ok: false, error: 'shadow 必须是字符串或数字 0/1/2/3（收到：' + JSON.stringify(value) + '）' }
      }
      if (ENUMS.shadow.indexOf(value) >= 0) return { ok: true, value: value }
      if (isShadowCssString(value)) return { ok: true, value: value }
      return { ok: false, error: 'shadow 只能是 ' + ENUMS.shadow.join(' / ') + '、数字 0 / 1 / 2 / 3，或任意 CSS 阴影字符串（收到：' + JSON.stringify(value) + '）' }
    }
    if (typeof value !== 'string') return { ok: false, error: key + ' 必须是字符串（收到：' + JSON.stringify(value) + '）' }
    return { ok: true, value: value }
  }
  function styleCondField(key, value) {
    var keys = Object.keys(value)
    if (!keys.length) {
      return { ok: false, error: key + ' 的状态映射对象不能是空对象（至少写一个 "<组>==<值>" 或 "default"）' }
    }
    var out = {}
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i]
      if (!styleCondKeyOk(k)) {
        return { ok: false, error: key + ' 的状态键 "' + k + '" 不合法（只能是 "<组>==<值>" 或 "default"）' }
      }
      if (isStyleMap(value[k])) {
        return { ok: false, error: key + '.' + k + ' 不能嵌套状态映射（值必须是静态值）' }
      }
      var vr = styleCondValueField(key, value[k])
      if (!vr.ok) return { ok: false, error: key + '.' + k + '：' + vr.error }
      out[k] = vr.value
    }
    return { ok: true, value: out }
  }

  // ★ v6（契约 §2）：name = 图层名（非 icon 是非空字符串；非 frame 最多 40 字，frame 沿用 80）
  var NODE_NAME_MAX = 40
  var FRAME_NAME_MAX = 80
  function nameField(type, value) {
    // icon.name 是**图标名**（v3 起的既有语义，优先保留）
    if (type === 'icon') {
      if (ICONS.indexOf(String(value)) < 0) {
        return { ok: false, error: 'name 必须是内置图标名：' + ICONS.join(' ') + '（收到：' + JSON.stringify(value) + '）' }
      }
      return { ok: true, value: String(value) }
    }
    if (typeof value !== 'string') {
      return { ok: false, error: 'name 必须是字符串（收到：' + JSON.stringify(value) + '）' }
    }
    var max = type === 'frame' ? FRAME_NAME_MAX : NODE_NAME_MAX
    if (!value) return { ok: false, error: 'name 不能是空字符串（要删掉请传 null）' }
    if (value.length > max) return { ok: false, error: 'name 太长（最多 ' + max + ' 个字符）' }
    if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) return { ok: false, error: 'name 不能包含控制字符' }
    return { ok: true, value: value }
  }

  // 写一个**节点字段**（类型化白名单 + 值校验）
  function applyNodeField(spec, node, basePath, key, value) {
    if (key === 'id' && basePath === spec.screen) {
      return unsupported('id', '整屏没有 id；屏名在 screen 字段')
    }
    // ★ v3：frame 的 w/h 走专用分支（先于 EDITABLE 检查，因为 w/h 不在 EDITABLE 里）
    if ((key === 'w' || key === 'h') && node.type === 'frame') {
      return frameSizeField(spec, node, key, value)
    }
    if (!has(EDITABLE, key)) return unsupported(key, '没有这个字段')
    var type = node.type || ''
    var allowed = has(FIELDS_BY_TYPE, type) ? FIELDS_BY_TYPE[type] : null
    if (!has(UNIVERSAL, key) && (!allowed || !allowed[key])) {
      // 典型：text 写 src、list 写 pad、image 写 full —— 渲染器根本不读，一律拒绝 ✗
      return unsupported(key, type ? ('控件 ' + type + ' 没有这个字段') : '未知控件只支持通用字段')
    }
    var v = value
    if (!isBlank(v)) {
      // ★ v5：互斥组三字段必须是字符串（面板传进来可能是数字/布尔）
      if (key === 'group' || key === 'value' || key === 'when') {
        if (typeof v !== 'string') return { ok: false, error: key + ' 必须是字符串（收到：' + JSON.stringify(value) + '）' }
      }
      // ★ v8（docs/UI-V2-FIELDS-V8.md §1）：下划线四件套（只对 text 生效）
      //   underline 布尔；textDecoration / underlineColor 字符串；underlineThickness 走 NUM_FIELDS（非负）
      if (key === 'underline') {
        if (typeof v !== 'boolean') return { ok: false, error: 'underline 必须是布尔值（收到：' + JSON.stringify(value) + '）' }
      } else if (key === 'textDecoration' || key === 'underlineColor') {
        if (typeof v !== 'string') return { ok: false, error: key + ' 必须是字符串（收到：' + JSON.stringify(value) + '）' }
      }
      if (has(STYLE_COND_MAP, key) && isStyleMap(v)) {
        // ★ v7（契约 §1）：五个样式字段可以写状态映射对象（值仍按字段类型校验）
        var cf = styleCondField(key, v)
        if (!cf.ok) return cf
        v = cf.value
      } else if (has(NUM_FIELDS, key)) {
        var n = Number(v)
        if (!isFinite(n)) return { ok: false, error: key + ' 必须是数字（收到：' + String(value) + '）' }
        if (has(NON_NEG_FIELDS, key) && n < 0) return { ok: false, error: key + ' 不能是负数（收到：' + String(value) + '）' }
        if (has(POSITIVE_FIELDS, key) && n <= 0) return { ok: false, error: key + ' 必须大于 0（收到：' + String(value) + '）' }
        v = n
      } else if (key === 'items') {
        if (!Array.isArray(v)) {
          var ni = Number(v)
          if (!isFinite(ni) || ni < 0) return { ok: false, error: 'items 必须是数量或数组（收到：' + String(value) + '）' }
          v = Math.floor(ni)
        }
      } else if (key === 'variant') {
        if (VARIANT_VALUES.indexOf(String(v)) < 0) {
          return { ok: false, error: 'variant 只能是 primary / ghost / danger（收到：' + String(value) + '）' }
        }
      } else if (key === 'role') {
        if (!has(ROLE_SIZE, String(v))) {
          return { ok: false, error: 'role 只能是 ' + Object.keys(ROLE_SIZE).join(' / ') + '（收到：' + String(value) + '）' }
        }
      } else if (has(ENUM_FIELDS, key)) {
        // ★ v3（契约 §5）：shadow / writingMode / overflow 的非法值必须点名报错
        var enumName = ENUM_FIELDS[key]
        // ★ v4（契约 §3）：shadow 允许数字别名 0/1/2/3（字符串 none/sm/md/lg 仍有效）
        if (enumName === 'shadow' && typeof v === 'number') {
          if (!isFinite(v) || Math.floor(v) !== v || v < 0 || v > 3) {
            return { ok: false, error: 'shadow 只能是 ' + ENUMS[enumName].join(' / ') + ' 或数字 0 / 1 / 2 / 3（收到：' + String(value) + '）' }
          }
        } else if (ENUMS[enumName].indexOf(String(v)) < 0) {
          // ★ v6（契约 §1）：shadow 还收任意 CSS 阴影字符串（'0 10px 30px rgba(...)'）
          if (enumName === 'shadow' && typeof v === 'string' && isShadowCssString(v)) {
            v = String(v)
          } else {
            return { ok: false, error: key + ' 只能是 ' + ENUMS[enumName].join(' / ') + (enumName === 'shadow' ? '、数字 0 / 1 / 2 / 3，或任意 CSS 阴影字符串（如 "0 10px 30px rgba(40,80,110,.18)"）' : '') + '（收到：' + String(value) + '）' }
          }
        } else {
          v = String(v)
        }
      } else if (key === 'name') {
        // ★ v6（契约 §2）：任何节点都能写图层名（icon 仍是图标名；frame 沿用 80 字上限）
        var nm = nameField(type, v)
        if (!nm.ok) return nm
        v = nm.value
      } else if (key === 'opacity') {
        // ★ v6（契约 §1）：0–1（渲染成 opacity:.9）
        var opn = Number(v)
        if (!isFinite(opn) || opn < 0 || opn > 1) {
          return { ok: false, error: 'opacity 必须在 0–1 之间（收到：' + String(value) + '）' }
        }
        v = opn
      } else if (key === 'hover' || key === 'active') {
        // ★ v6（契约 §1）：{bg?, color?, lift?} / {bg?, color?}
        var fxv = fxObjectField(key, v)
        if (!fxv.ok) return fxv
        v = fxv.value
      } else if (key === 'bgGradient') {
        // ★ v6（契约 §1）：{from, to, angle?}
        var gfv = gradientField(v)
        if (!gfv.ok) return gfv
        v = gfv.value
      } else if (key === 'template') {
        if (!v || typeof v !== 'object' || Array.isArray(v)) {
          return { ok: false, error: 'template 必须是模板控件对象（收到：' + String(value) + '）' }
        }
      }
    }
    if (isBlank(value)) delete node[key]
    else node[key] = v
    var out = { ok: true, json: JSON.stringify(spec, null, 2) }
    if (key === 'id') {
      // 改 id 会改 data-ui-path：把新路径回给调用方，面板据此重选（否则下一次编辑找不到 ✗）
      var np = locateNode(spec, node)
      if (np) out.path = np
    }
    return out
  }

  // 写一个**screen 级字段**（size / sizeW / sizeH / platform / notes）
  var SIZE_ALIAS = { width: 'sizeW', height: 'sizeH' }

  function parseSizeValue(value) {
    var w = NaN, h = NaN
    if (Array.isArray(value) && value.length >= 2) {
      w = Number(value[0]); h = Number(value[1])
    } else if (value && typeof value === 'object') {
      var vw = value.w != null ? value.w : value.width
      var vh = value.h != null ? value.h : value.height
      w = Number(vw); h = Number(vh)
    } else if (typeof value === 'string') {
      var m = value.match(/^\s*(\d+(?:\.\d+)?)\s*[xX×,，\s]\s*(\d+(?:\.\d+)?)\s*$/)
      if (m) { w = Number(m[1]); h = Number(m[2]) }
    }
    if (!isFinite(w) || !isFinite(h) || w <= 0 || h <= 0) return null
    return [Math.round(w), Math.round(h)]
  }

  function setScreenField(spec, field, value) {
    field = has(SIZE_ALIAS, field) ? SIZE_ALIAS[field] : field
    if (field === 'size') {
      var arr = parseSizeValue(value)
      if (!arr) return { ok: false, error: 'size 必须是 [宽, 高] 两个正数（收到：' + String(value) + '）' }
      spec.size = arr
      return { ok: true, json: JSON.stringify(spec, null, 2), screen: spec.screen, field: field }
    }
    if (field === 'sizeW' || field === 'sizeH') {
      var cur = sizeOf(spec)
      var n = Number(value)
      if (!isFinite(n) || n <= 0) {
        return { ok: false, error: field + ' 必须是正数（收到：' + String(value) + '）' }
      }
      var next = [cur[0], cur[1]]
      next[field === 'sizeW' ? 0 : 1] = Math.round(n)
      spec.size = next
      return { ok: true, json: JSON.stringify(spec, null, 2), screen: spec.screen, field: field }
    }
    if (field === 'platform') {
      if (isBlank(value)) delete spec.platform
      else {
        var pl = String(value).trim()
        if (PLATFORMS.indexOf(pl) < 0) {
          return { ok: false, error: 'platform 只能是 ' + PLATFORMS.join(' / ') + '（收到：' + pl + '）' }
        }
        spec.platform = pl
      }
      return { ok: true, json: JSON.stringify(spec, null, 2), screen: spec.screen, field: field }
    }
    if (field === 'notes') {
      if (isBlank(value)) delete spec.notes
      else spec.notes = String(value)
      return { ok: true, json: JSON.stringify(spec, null, 2), screen: spec.screen, field: field }
    }
    return unsupported(field)
  }

  function setProp(jsonText, uiPath, key, value) {
    if (has(DEPRECATED, key)) {
      // ★ v3：frame（画板）的 w/h 是契约 §3 的**正常字段**，不是 B-12 报废的自由定位 ✓
      //   只对 frame 放行；其它控件的 w/h 仍是"已废弃"（老语义一个字都不动 ✓）
      var pre = parseSpec(jsonText)
      var target = pre.ok ? findNode(pre.spec, uiPath) : null
      var frameWH = !!(target && target.type === 'frame' && (key === 'w' || key === 'h'))
      if (!frameWH) {
        return { ok: false, error: '『' + key + '』已废弃：自由定位请改 pin（left/top/right/bottom/cx/cy/w/h）' }
      }
    }
    var p = parseSpec(jsonText)
    if (!p.ok) return { ok: false, error: p.error }
    var spec = p.spec
    // ① 整屏路径：screen 级字段 → 顶层；其余（gap/pad/bg/radius…）落到根容器 ✓
    var st = screenTarget(spec, uiPath, key)
    if (st) {
      var field = st.field || key
      if (!field) return unsupported(key, '整屏没有这个字段')
      if (has(SCREEN_READONLY, field)) {
        return {
          ok: false,
          error: '该字段不支持在面板改：' + field +
            (field === 'theme' ? '（只读展示；token 覆盖请直接改 JSON）' : '（改屏名会让所有元素路径失效，请直接改 JSON）')
        }
      }
      if (has(SCREEN_EDITABLE, field)) return setScreenField(spec, field, value)
      return applyNodeField(spec, spec.root, spec.screen, field, value)
    }
    // ② 普通控件路径
    var node = findNode(spec, uiPath)
    if (!node) return { ok: false, error: '找不到元素：' + uiPath }
    return applyNodeField(spec, node, uiPath, key, value)
  }

  // 整屏（screen 级）属性：给属性面板「选整屏」用 ✓ 不再是"取不到属性"
  function screenProps(jsonText) {
    var p = parseSpec(jsonText)
    if (!p.ok) return { ok: false, error: p.error }
    var spec = p.spec
    var wh = sizeOf(spec)
    var theme = (spec.theme && typeof spec.theme === 'object') ? spec.theme : {}
    return {
      ok: true,
      type: 'screen',
      path: spec.screen,
      screen: spec.screen,
      node: {
        name: spec.screen,
        size: [wh[0], wh[1]],
        width: wh[0],
        height: wh[1],
        platform: spec.platform || '',
        notes: spec.notes || '',
        theme: theme,
        themeText: JSON.stringify(theme)
      },
      fields: SCREEN_FIELDS,
      warnings: p.warnings
    }
  }

  // 整屏字段写入（面板可直接调；也可用 setProp(json, '<屏名>', key, value)）
  function setScreenProp(jsonText, key, value) {
    var p = parseSpec(jsonText)
    if (!p.ok) return { ok: false, error: p.error }
    var k = has(SIZE_ALIAS, key) ? SIZE_ALIAS[key] : key
    if (has(SCREEN_READONLY, k)) {
      return {
        ok: false,
        error: '该字段不支持在面板改：' + k +
          (k === 'theme' ? '（只读展示；token 覆盖请直接改 JSON）' : '（改屏名会让所有元素路径失效，请直接改 JSON）')
      }
    }
    if (!has(SCREEN_EDITABLE, k)) return unsupported(k, '整屏没有这个字段')
    return setScreenField(p.spec, k, value)
  }

  // 取一个节点当前的可编辑属性（属性面板初始化用）
  //   · 普通控件：node = EDITABLE 里节点真有的字段；fields = 该控件的字段描述表
  //   · 整屏路径（屏名 / 屏名.屏幕字段）：type = 'screen'，node = screenProps().node
  function nodeProps(jsonText, uiPath) {
    var p = parseSpec(jsonText)
    if (!p.ok) return { ok: false, error: p.error }
    var spec = p.spec
    var st = screenTarget(spec, uiPath, '')
    if (st) {
      var sp = screenProps(jsonText)
      if (!sp.ok) return sp
      return { ok: true, type: 'screen', screen: spec.screen, node: sp.node, fields: SCREEN_FIELDS }
    }
    var node = findNode(spec, uiPath)
    if (!node) return { ok: false, error: '找不到元素：' + uiPath }
    var out = {}
    Object.keys(EDITABLE).forEach(function (k) { if (node[k] !== undefined) out[k] = node[k] })
    // ★ v3：frame 的 w/h 不在 EDITABLE 里（见 EDITABLE 注释），但面板要拿到当前值 ✓
    if (node.type === 'frame') {
      ;['w', 'h'].forEach(function (k) { if (node[k] !== undefined) out[k] = node[k] })
    }
    return { ok: true, node: out, type: node.type || '', fields: fieldsFor(node.type || '') }
  }

  // 把第 index 个 ui 块的 JSON 换掉，块外一个字都不动 ✓（属性面板写回用）
  //   ★ B-06（2026-11-21）：编号与 scanUiBlocks 完全同源（scanUiFences）✓
  //     只认**已闭合**块；未闭合块 / 越界 / 负数 → 不写，给出结构化错误 ✓
  //   ★ 结构化入口：{ ok:true, md, index, startLine, endLine } /
  //                  { ok:false, error:'块未闭合'|'块序号越界：n', md:原文 }
  function replaceBlockJsonEx(md, index, newJson) {
    var t = String(md == null ? '' : md)
    var idx = index
    if (typeof idx !== 'number' || !isFinite(idx) || Math.floor(idx) !== idx) {
      return { ok: false, error: '块序号必须是整数：' + index, md: t }
    }
    var fences = scanUiFences(t)
    if (idx < 0 || idx >= fences.blocks.length) {
      // 未闭合块占一个"看得见但不给改"的位置；正好点它 → 明确报"块未闭合" ✓
      if (idx === fences.blocks.length && fences.unclosed.length) {
        return { ok: false, error: '块未闭合', md: t }
      }
      return { ok: false, error: '块序号越界：' + index, md: t }
    }
    var b = fences.blocks[idx]
    var eol = eolOf(t)
    var lines = t.split(/\r?\n/)
    var body = String(newJson == null ? '' : newJson).split(/\r?\n/)
    lines.splice.apply(lines, [b.startLine + 1, b.endLine - b.startLine - 1].concat(body))
    return { ok: true, md: lines.join(eol), index: idx, startLine: b.startLine, endLine: b.endLine }
  }

  // 兼容入口：永远返回**字符串**（失败 = 原文，一个字节都不动 ✓）
  //   ⚠️ ui-view.js 的 setMd(U.replaceBlockJson(...)) 直接把它当 md 用 —— 返回对象会写坏状态 ✗
  //     需要判断成败就调 replaceBlockJsonEx ✓
  function replaceBlockJson(md, index, newJson) {
    var r = replaceBlockJsonEx(md, index, newJson)
    return r.ok ? r.md : String(md == null ? '' : md)
  }

  // ── 组件库（第 3 轮，2026-11-04）──────────────────────────────
  //   addNode(json, uiPath, type)：在指定容器末尾（或目标之后）插入一个新控件 ✓
  //   默认值给成"看得见、能改"的样子 ✓ 不生成空壳节点 ✗
  var LIB = {
    col:      function () { return { type: 'col', gap: 8, children: [] } },
    row:      function () { return { type: 'row', gap: 8, children: [] } },
    card:     function () { return { type: 'card', pad: 12, gap: 6, children: [ { type: 'text', text: '卡片标题', role: 'body' } ] } },
    text:     function () { return { type: 'text', text: '文字', role: 'body' } },
    button:   function () { return { type: 'button', text: '按钮', variant: 'primary' } },
    input:    function () { return { type: 'input', label: '字段', hint: '请输入' } },
    switch:   function () { return { type: 'switch', label: '开关', on: false } },
    divider:  function () { return { type: 'divider' } },
    image:    function () { return { type: 'image', ratio: 1.6 } },
    icon:     function () { return { type: 'icon', name: 'star', size: 16 } },
    list:     function () { return { type: 'list', items: 3, gap: 8, template: { type: 'card', pad: 10, children: [ { type: 'text', text: '列表项', role: 'body' } ] } } },
    badge:    function () { return { type: 'badge', text: 'NEW' } },
    avatar:   function () { return { type: 'avatar', text: 'A' } },
    // ★ v3：画板（契约 §3）—— 固定尺寸必须给，否则宿主校验会拒（w/h 必填）
    frame:    function () {
      return {
        type: 'frame', name: '画板', w: 360, h: 640, radius: 20, pad: 16, gap: 12,
        overflow: 'hidden', bg: 'bg-layer', shadow: 'md',
        children: [ { type: 'text', text: '画板标题', role: 'body' } ]
      }
    }
  }

  function isContainer(n) {
    return !!n && (n.type === 'col' || n.type === 'row' || n.type === 'card' || n.type === 'frame')
  }

  function addNode(jsonText, uiPath, type) {
    if (!LIB[type]) return { ok: false, error: '组件库里没有这个控件：' + type }
    var p = parseSpec(jsonText)
    if (!p.ok) return { ok: false, error: p.error }
    var fresh = LIB[type]()
    // 找不到目标 → 加到根容器末尾 ✓（比"什么都不发生"好 ✗）
    var node = findNode(p.spec, uiPath)
    if (!node) node = p.spec.root
    if (isContainer(node)) {
      node.children = node.children || []
      node.children.push(fresh)
    } else {
      // 目标是叶子 → 插到它的父容器里、它后面 ✓
      var segs = String(uiPath || '').split('.').filter(Boolean)
      var parent = segs.length > 2 ? findNode(p.spec, segs.slice(0, -1).join('.')) : p.spec.root
      if (!parent || !isContainer(parent)) parent = p.spec.root
      parent.children = parent.children || []
      var at = parent.children.indexOf(node)
      if (at < 0) parent.children.push(fresh)
      else parent.children.splice(at + 1, 0, fresh)
    }
    return { ok: true, json: JSON.stringify(p.spec, null, 2) }
  }

  // 删掉一个元素（2026-11-06）：从父容器的 children 里移除 ✓ 根节点不许删 ✗
  function removeNode(jsonText, uiPath) {
    var p = parseSpec(jsonText)
    if (!p.ok) return { ok: false, error: p.error }
    var segs = String(uiPath || '').split('.').filter(Boolean)
    if (segs.length <= 1) return { ok: false, error: '整屏不能删（要删就删 ui 块）' }
    var parentPath = segs.slice(0, -1).join('.')
    var parent = findNode(p.spec, parentPath)
    if (!parent) return { ok: false, error: '找不到父容器：' + parentPath }
    if (!parent.children || !parent.children.length) return { ok: false, error: '父容器没有子元素' }
    var last = segs[segs.length - 1]
    var wantIdx = -1, wantBase = last
    var hashAt = last.indexOf('#')
    if (hashAt > 0) { wantBase = last.slice(0, hashAt); wantIdx = parseInt(last.slice(hashAt + 1), 10) }
    var at = -1
    for (var i = 0; i < parent.children.length; i++) {
      var c = parent.children[i]
      var name = c.id ? c.id : ((c.type || 'node') + '#' + i)
      if (wantIdx >= 0 ? name === last : (c.id === last || (!c.id && c.type === last))) { at = i; break }
    }
    if (at < 0) return { ok: false, error: '找不到元素：' + uiPath }
    parent.children.splice(at, 1)
    return { ok: true, json: JSON.stringify(p.spec, null, 2) }
  }

  // 屏清单：从文档的「## 页面清单」表格里读出来（id / 标题 / origin / 尺寸 / 状态）
  function parseScreenList(md) {
    var lines = String(md == null ? '' : md).split(/\r?\n/)
    var out = []
    var inSec = false, headerSeen = false
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i]
      if (/^#{2,4}\s*页面清单/.test(l)) { inSec = true; headerSeen = false; continue }
      if (inSec && /^#{1,3}\s/.test(l)) break
      if (!inSec) continue
      if (!/^\s*\|/.test(l)) continue
      if (/^\s*\|[\s|:-]+\|\s*$/.test(l)) { headerSeen = true; continue }
      if (!headerSeen) continue
      var cells = l.split('|').slice(1, -1).map(function (s) { return s.trim() })
      if (!cells.length || !cells[0]) continue
      out.push({
        id: cells[0],
        title: cells[1] || cells[0],
        origin: cells[2] || '',
        size: cells[3] || '',
        status: cells[4] || ''
      })
    }
    return out
  }

  // ── 导出（第 4 轮，2026-11-04）──────────────────────────────────
  //   把 token 变量换成字面色值 ✓ 导出的文件脱离宿主也能看 ✓
  function flattenVars(html) {
    return String(html).replace(/var\(--[^,)]+,([^)]+)\)/g, function (m, fallback) { return fallback.trim() })
  }

  function exportHtml(specs, opts) {
    opts = opts || {}
    var title = opts.title || (specs[0] && specs[0].screen) || "UI 设计"
    var body = ''
    var ids = {}
    specs.forEach(function (spec) {
      var r = renderScreen(spec, { scale: 1 })
      if (!r.ok) return
      ids[spec.screen] = 1
      body += '<section class="scr" id="s-' + esc(spec.screen) + '">'
      body += '<div class="cap">' + esc(spec.screen) + '　' + (spec.size || []).join('×') + '</div>'
      body += flattenVars(r.html)
      body += '</section>'
    })
    // ★ B-09（2026-11-21）：指向不存在屏的 go: 点了没反应 → 导出时摘掉这个属性 ✓
    //   宁可不可点（跳过），也不给"看着能点"的假反馈 ✗
    //   不变量：导出 HTML 里每个 data-go="go:X" 都能找到 id="s-X" ✓（test-ui-actions 锁住）
    body = body.replace(/ data-go="go:([^"]+)"/g, function (m, target) {
      return Object.prototype.hasOwnProperty.call(ids, target) ? m : ''
    })
    return [
      '<!doctype html>',
      '<html lang="zh-CN"><head><meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width,initial-scale=1">',
      '<title>' + esc(title) + '</title>',
      '<style>',
      'body{margin:0;padding:24px;background:#f1f3f6;display:flex;flex-wrap:wrap;gap:28px;',
      'align-items:flex-start;justify-content:center;font:13px/1.5 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}',
      '.scr{background:#fff;border-radius:10px;overflow:hidden;box-shadow:0 8px 24px rgba(16,24,40,.10)}',
      '.cap{font-size:11px;color:#8b9199;padding:6px 10px;background:#fafbfc;border-bottom:1px solid #eceef1}',
      '[data-ui-path]{position:relative}',
      '[data-go]{cursor:pointer}',
      '[data-go]:hover{filter:brightness(.97)}',
      '</style></head><body>',
      body,
      '<script>',
      'document.addEventListener("click",function(e){',
      '  var t=e.target;while(t&&t!==document.body&&!t.getAttribute("data-go"))t=t.parentNode;',
      '  if(!t||t===document.body)return;',
      '  var go=t.getAttribute("data-go")||"";',
      '  if(go.indexOf("go:")===0){',
      '    var id="s-"+go.slice(3);var el=document.getElementById(id);',
      '    if(el&&el.scrollIntoView)el.scrollIntoView({behavior:"smooth",block:"center"});',
      '  }',
      '});',
      '</script></body></html>'
    ].join('\n')
  }

  // 从一篇文档里导出全部可渲染的屏
  function exportDocHtml(md, opts) {
    var specs = []
    scanUiBlocks(md).forEach(function (b) {
      if (b.error) return
      var p = parseSpec(b.json)
      if (p.ok) specs.push(p.spec)
    })
    if (!specs.length) return ''
    return exportHtml(specs, opts)
  }

  var API = {
    // v7（2026-12-08）：docs/UI-V2-FIELDS-V7.md —— 条件样式（bg / fg / color / shadow /
    //   opacity 的状态映射）/ button 补齐六字段 / borderRadius 别名 / active.lift
    //   （只增不减；v3-v6 的字段与行为全部保留）
    version: 8,
    TOKEN: TOKEN,
    ROLE_SIZE: ROLE_SIZE,
    ICONS: ICONS,
    PLATFORMS: PLATFORMS,
    // ── v7 新增：条件样式的取值真源（视图预览按组状态重算时复用 condValue）──
    STYLE_COND_FIELDS: STYLE_COND_FIELDS,
    condValue: condValue,
    // ── v3 新增：枚举与画板尺寸边界（面板/宿主都从这两处取，别再各写一套）──
    ENUMS: ENUMS,
    FRAME_SIZE_MIN: FRAME_SIZE_MIN,
    FRAME_SIZE_MAX: FRAME_SIZE_MAX,
    parseSpec: parseSpec,
    renderScreen: renderScreen,
    formatAnnotation: formatAnnotation,
    parseAnnotations: parseAnnotations,
    scanUiBlocks: scanUiBlocks,
    layerTree: layerTree,
    LIB: LIB,
    addNode: addNode,
    removeNode: removeNode,
    parseScreenList: parseScreenList,
    exportHtml: exportHtml,
    exportDocHtml: exportDocHtml,
    replaceBlockJson: replaceBlockJson,
    replaceBlockJsonEx: replaceBlockJsonEx,
    findNode: findNode,
    setProp: setProp,
    nodeProps: nodeProps,
    EDITABLE: EDITABLE,
    // ── P1-9 新增（属性面板可据此直接生成表单）──
    SCREEN_EDITABLE: SCREEN_EDITABLE,
    SCREEN_READONLY: SCREEN_READONLY,
    SCREEN_FIELDS: SCREEN_FIELDS,
    screenProps: screenProps,
    setScreenProp: setScreenProp,
    FIELDS_BY_TYPE: FIELDS_BY_TYPE,
    FIELD_SPECS: FIELD_SPECS,
    fieldsFor: fieldsFor,
    ensureTodo: ensureTodo,
    appendAnnotation: appendAnnotation,
    markAnnotationDone: markAnnotationDone
  }

  try { if (typeof window !== 'undefined') window.__ccvUi = API } catch (_) {}
  try { if (typeof module === 'object' && module.exports) module.exports = API } catch (_) {}
})()
