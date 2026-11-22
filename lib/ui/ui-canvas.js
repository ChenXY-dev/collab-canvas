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

  // 字号档（spec 里写 role 或数字 ✓ 数字就是 px ✓）
  var ROLE_SIZE = {
    h1: 24, h2: 20, h3: 17, title: 17, subtitle: 15,
    body: 14, caption: 12, hint: 12
  }

  var ICONS = ['user', 'mail', 'lock', 'search', 'plus', 'check', 'close',
    'arrow-left', 'arrow-right', 'home', 'list', 'settings', 'bell',
    'heart', 'star', 'more', 'edit', 'trash', 'download', 'image']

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
      if (isCard || node.bg != null) {
        st.push('background:' + color(node.bg, isCard ? TOKEN.card : 'transparent'))
      }
      if (isCard) st.push('border:1px solid ' + TOKEN.border)
      if (isCard || node.radius != null) {
        st.push('border-radius:' + px(node.radius != null ? node.radius : 10))
      }
      if (node.flex) st.push('flex:' + node.flex)
      st.push('position:relative')   // 让 pin 元素能相对它定位 ✓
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
      if (node.disabled) {
        html = html.replace(' data-ui-path="', ' data-ui-disabled="true" data-ui-path="')
      } else {
        var goAct = node.on && node.on.click
        if (typeof goAct === 'string') {
          var act = goAct.trim()
          if (/^go:\S+$/.test(act)) {
            html = html.replace(' data-ui-path="', ' data-go="' + esc(act) + '" data-ui-path="')
          }
        }
      }
    } catch (_) {}
    return html
  }

  function oneInner(node, base, ctx, pinStyle, pinAttr) {
    var t = node.type

    if (t === 'col' || t === 'row' || t === 'card' || t === 'list') return box(node, base, ctx, pinStyle, pinAttr)

    if (t === 'text') {
      // ★ P1-9（2026-11-22）：role 只提供**默认值**，显式 color / weight 优先 ✓
      //   旧实现先 push 显式 color 再 push role 默认色 → CSS 后者覆盖前者 ✗
      //   于是「caption + 自定义颜色」「h1 + weight:400」在面板里改了没效果 ✗
      var role = node.role
      var size = typeof node.size === 'number' ? node.size
        : (has(ROLE_SIZE, role) ? ROLE_SIZE[role] : ROLE_SIZE.body)
      var dfltColor = (role === 'hint' || role === 'caption') ? TOKEN['fg-hint'] : TOKEN.fg
      var s = ['font-size:' + size + 'px', 'color:' + color(node.color, dfltColor)]
      if (node.weight) s.push('font-weight:' + node.weight)
      else if (role === 'title' || role === 'h1' || role === 'h2') s.push('font-weight:600')
      if (node.align) s.push('text-align:' + node.align)
      s.push('line-height:1.45')
      return wrap('text', base, s.join(';'), esc(node.text || ''), pinStyle, pinAttr)
    }

    if (t === 'button') {
      var primary = !node.variant || node.variant === 'primary'
      var ghost = node.variant === 'ghost'
      var danger = node.variant === 'danger'
      var b = ['display:flex', 'align-items:center', 'justify-content:center',
        'height:32px', 'border-radius:8px', 'font-size:13px', 'font-weight:600',
        'box-sizing:border-box', 'cursor:default']
      if (node.full) b.push('width:100%')
      if (primary) { b.push('background:' + TOKEN.accent); b.push('color:#fff') }
      if (ghost) { b.push('background:transparent'); b.push('border:1px solid ' + TOKEN.border); b.push('color:' + TOKEN['fg-secondary']) }
      if (danger) { b.push('background:' + TOKEN.danger); b.push('color:#fff') }
      if (node.disabled) { b.push('opacity:.45'); b.push('pointer-events:none') }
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
      var imgBox = 'width:100%;aspect-ratio:' + ratio + ';border-radius:8px;overflow:hidden'
      // ★ B-13（2026-11-21）：image.src / alt 真的渲染成 <img> ✓
      //   没有 src 仍走灰底占位（bg-layer + border）✗ 不画破图
      var imgInner = ''
      if (hasSrc) {
        imgInner = '<img src="' + esc(node.src) + '" alt="' + esc(node.alt || '') +
          '" style="width:100%;height:100%;object-fit:cover;display:block">'
      } else {
        imgBox += ';background:' + TOKEN['bg-layer'] + ';border:1px solid ' + TOKEN.border +
          ';background-size:cover;background-position:center'
      }
      return wrap('image', base, imgBox, imgInner, pinStyle, pinAttr)
    }

    if (t === 'icon') {
      var nm = ICONS.indexOf(node.name) >= 0 ? node.name : 'star'
      return wrap('icon', base,
        'width:' + (node.size || 16) + 'px;height:' + (node.size || 16) + 'px;border-radius:4px;' +
        'border:1px solid ' + TOKEN.border + ';display:flex;align-items:center;justify-content:center;' +
        'font-size:9px;color:' + color(node.color, TOKEN['fg-secondary']) + ';flex:0 0 auto',
        esc(nm.slice(0, 2)), pinStyle, pinAttr)
    }

    if (t === 'divider') {
      // numPx：面板可能传来字符串 '8' —— 不能拼成 "8 0"（非法 CSS，等于没缩进 ✗）
      return wrap('divider', base,
        'height:1px;background:' + TOKEN.border + ';margin:' + numPx(node.inset) + ' 0', '', pinStyle, pinAttr)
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
      var smallSize = typeof node.size === 'number' && node.size > 0 ? node.size : 0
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
      return wrap(t, base,
        smallBox + ';display:inline-flex;align-items:center;justify-content:center;font-size:' + smallFont +
        'px;background:' + TOKEN.accent + ';color:#fff;flex:0 0 auto',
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
    if (spec.root.bg != null) bg = color(spec.root.bg, bg)
    var rootStyle = 'display:flex;flex-direction:column;color:' + TOKEN.fg

    // ⚠️ 根节点直接用 spec.root ✓ 不要再套一层假容器 ✗
    //   套了会让根的路径变成 `login.col`，其子元素的路径全被污染 ✗
    //   （2026-11-02 首次跑测试就踩到了：login.col.email ✗）
    // hidden 是契约 §3 的通用字段：整屏也认（隐藏 = 空屏，不是"没变化"）
    var inner = spec.root.hidden ? '' : one(spec.root, spec.screen, {})

    var outer = '<div data-ui-screen="' + esc(spec.screen) + '"' +
      ' data-ui-platform="' + esc(spec.platform || 'web') + '"' +
      ' style="width:' + w + 'px;height:' + h + 'px;background:' + bg + ';' + rootStyle +
      ';overflow:hidden;box-sizing:border-box;transform:scale(' + scale + ');transform-origin:top left">' +
      inner + '</div>'

    var boxW = Math.round(w * scale)
    var boxH = Math.round(h * scale)
    return {
      ok: true,
      width: boxW,
      height: boxH,
      scale: scale,
      html: '<div data-ui-frame="' + esc(spec.screen) + '" style="width:' + boxW + 'px;height:' + boxH +
        'px;overflow:hidden;position:relative;border-radius:8px">' + outer + '</div>'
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
    col: '容器', row: '横向容器', card: '卡片', list: '列表',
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
        out.push({
          path: path,
          type: c.type,
          label: (TYPE_LABEL[c.type] || c.type) + (c.text ? '「' + String(c.text).slice(0, 12) + '」' : (c.id ? ' ' + c.id : '')),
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
  //   本轮按契约 canvas-docs/UI-设计规范.md §2/§3 逐项核对后补齐：
  //     · text     role/weight/align/color 的**组合**（显式值不再被 role 默认值盖掉）
  //     · button   disabled（禁用后不发 data-go —— 不给"看着能点"的假反馈 ✗）
  //     · input    hint / value（之前"渲染读、白名单里没有"→ 面板写不了）
  //     · icon     name（同上）；size/color 已有
  //     · 容器     col/row 的 bg / radius 开始真渲染；wrap / flex 进白名单
  //     · list     times（老字段，渲染仍读）；pad/align 等 list 不读 → 明确拒绝
  //     · 通用     id（改 id → data-ui-path 跟着变，结果里回 path 供面板重选）
  var EDITABLE = {
    text: 1, size: 1, weight: 1, role: 1, color: 1, align: 1,
    variant: 1, full: 1, disabled: 1, hidden: 1, on: 1,
    radius: 1, pad: 1, gap: 1, bg: 1, justify: 1, wrap: 1, flex: 1,
    secure: 1, label: 1, hint: 1, value: 1, multiline: 1,
    src: 1, alt: 1, ratio: 1, name: 1, inset: 1,
    items: 1, template: 1, times: 1, id: 1, pin: 1
  }

  // 通用字段（契约 §3：任何控件都可以有）
  var UNIVERSAL = { id: 1, hidden: 1, pin: 1, on: 1 }

  // 每个控件**真正读**的字段 = 可写字段（与 EDITABLE 同源）
  //   list 只读 items/template/times/gap —— 它的 pad/align 等不给写（渲染不读 ✗）
  var FIELDS_BY_TYPE = {
    col:      { gap: 1, pad: 1, align: 1, justify: 1, wrap: 1, bg: 1, radius: 1, flex: 1 },
    row:      { gap: 1, pad: 1, align: 1, justify: 1, wrap: 1, bg: 1, radius: 1, flex: 1 },
    card:     { gap: 1, pad: 1, align: 1, justify: 1, wrap: 1, bg: 1, radius: 1, flex: 1 },
    list:     { items: 1, template: 1, times: 1, gap: 1 },
    text:     { text: 1, role: 1, size: 1, weight: 1, color: 1, align: 1 },
    button:   { text: 1, variant: 1, full: 1, disabled: 1 },
    input:    { label: 1, hint: 1, value: 1, secure: 1, multiline: 1 },
    image:    { src: 1, ratio: 1, alt: 1 },
    icon:     { name: 1, size: 1, color: 1 },
    divider:  { inset: 1 },
    switch:   { label: 1, on: 1 },
    badge:    { text: 1, size: 1 },
    avatar:   { src: 1, alt: 1, text: 1, size: 1 }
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
    { key: 'flex', label: '伸缩比', kind: 'num' }
  ]
  var FIELD_SPECS = {
    col: CONTAINER_FIELDS,
    row: CONTAINER_FIELDS,
    card: CONTAINER_FIELDS,
    list: [
      { key: 'items', label: '数量', kind: 'num' },
      { key: 'template', label: '模板 JSON', kind: 'json' },
      { key: 'times', label: '数量（老字段）', kind: 'num' },
      { key: 'gap', label: '间距', kind: 'num' }
    ],
    text: [
      { key: 'text', label: '文字', kind: 'text' },
      { key: 'role', label: '字号档', kind: 'select', options: [''].concat(Object.keys(ROLE_SIZE)) },
      { key: 'size', label: '字号', kind: 'num' },
      { key: 'weight', label: '字重', kind: 'select', options: ['', '400', '500', '600', '700'] },
      { key: 'color', label: '颜色', kind: 'select', options: [''].concat(Object.keys(TOKEN)) },
      { key: 'align', label: '对齐', kind: 'select', options: ['', 'left', 'center', 'right', 'justify'] }
    ],
    button: [
      { key: 'text', label: '文字', kind: 'text' },
      { key: 'variant', label: '变体', kind: 'select', options: ['', 'primary', 'ghost', 'danger'] },
      { key: 'full', label: '满宽', kind: 'bool' },
      { key: 'disabled', label: '禁用', kind: 'bool' }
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
      { key: 'alt', label: '替代文字', kind: 'text' }
    ],
    icon: [
      { key: 'name', label: '图标名', kind: 'select', options: ICONS.slice() },
      { key: 'size', label: '尺寸', kind: 'num' },
      { key: 'color', label: '颜色', kind: 'select', options: [''].concat(Object.keys(TOKEN)) }
    ],
    divider: [{ key: 'inset', label: '缩进', kind: 'num' }],
    switch: [
      { key: 'label', label: '文字', kind: 'text' },
      { key: 'on', label: '开关', kind: 'bool' }
    ],
    badge: [
      { key: 'text', label: '文字', kind: 'text' },
      { key: 'size', label: '字号', kind: 'num' }
    ],
    avatar: [
      { key: 'src', label: '图片地址', kind: 'text' },
      { key: 'alt', label: '替代文字', kind: 'text' },
      { key: 'text', label: '文字', kind: 'text' },
      { key: 'size', label: '尺寸', kind: 'num' }
    ]
  }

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
  var NUM_FIELDS = { size: 1, ratio: 1, gap: 1, pad: 1, radius: 1, flex: 1, times: 1, inset: 1 }
  var VARIANT_VALUES = ['primary', 'ghost', 'danger']

  // 写一个**节点字段**（类型化白名单 + 值校验）
  function applyNodeField(spec, node, basePath, key, value) {
    if (key === 'id' && basePath === spec.screen) {
      return unsupported('id', '整屏没有 id；屏名在 screen 字段')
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
      if (has(NUM_FIELDS, key)) {
        var n = Number(v)
        if (!isFinite(n)) return { ok: false, error: key + ' 必须是数字（收到：' + String(value) + '）' }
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
      } else if (key === 'name' && type === 'icon') {
        if (ICONS.indexOf(String(v)) < 0) {
          return { ok: false, error: 'name 必须是内置图标名：' + ICONS.join(' ') + '（收到：' + String(value) + '）' }
        }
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
      return { ok: false, error: '『' + key + '』已废弃：自由定位请改 pin（left/top/right/bottom/cx/cy/w/h）' }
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
    avatar:   function () { return { type: 'avatar', text: 'A' } }
  }

  function isContainer(n) {
    return !!n && (n.type === 'col' || n.type === 'row' || n.type === 'card')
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
    // v2（2026-11-22）：P1-9 字段覆盖 + 整屏属性 + 类型化白名单（只增不减）
    version: 2,
    TOKEN: TOKEN,
    ROLE_SIZE: ROLE_SIZE,
    ICONS: ICONS,
    PLATFORMS: PLATFORMS,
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
