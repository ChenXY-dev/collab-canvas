  // ── UI 话布 v2 · 宿主数据层（2026-11-25）────────────────────────────────
  //   规范唯一真源：docs/UI-V2-DATA.md
  //   存储：<workspace>/ui-projects/<项目名>/
  //           project.json                 项目元数据 + 页面顺序 order
  //           pages/<pageId>.json          一页一个文件（整页 JSON）
  //           .backup/<pageId>.<ts>.json   每次写盘前的旧版本（保留最近 5 份）
  //
  //   为什么单独挂 /api/canvas/ui/v2：v1（md 版）的 /projects、/project 还在跑，
  //   而 dsh-host-webserver 对重复 exact 路由直接 throw —— v2 单独一棵树，新老并存，
  //   v1 的代码与语义一个字节都不动 ✓
  //
  //   写盘三件套（与 v1 /save 同源，直接复用 10-save.js 的函数，不另写一套）：
  //     · rev      = uiSaveRev(文件文本)      —— 两端同算法；客户端拿它当 baseRev
  //     · 原子写   = uiSaveWriteAtomic        —— 同目录 tmp + fsync + rename
  //     · 覆盖备份 = .backup/<id>.<ts>.json   —— 写前复制旧内容，只留最近 5 份
  //   ⚠️ 校验**前置**：字段/类型/规模/路径任一不合法 → 400 {ok,error,path}，不落半截数据。
  //
  //   解耦：只用 00-bind.js 给出的 k.paths.uiProjectsDir 与 k.http，不碰文档侧任何状态 ✓

  const UI_STORE_BASE = '/api/canvas/ui/v2'
  const UI_STORE_VERSION = 2
  const UI_STORE_BACKUP_DIR = '.backup'
  const UI_STORE_BACKUP_KEEP = 5
  const UI_STORE_DEFAULT_SIZE = [400, 900]
  const UI_STORE_PLATFORMS = ['web', 'ios', 'android']
  const UI_STORE_PAPERS = ['light', 'dark']
  const UI_STORE_MAX_NODES = 2000
  const UI_STORE_MAX_DEPTH = 20
  const UI_STORE_NAME_MAX = 80
  // ★ v6（docs/UI-V2-FIELDS-V6.md §2）：节点的图层名（name）上限 40 字（frame 沿用 80，语义不变）
  const UI_STORE_NODE_NAME_MAX = 40
  const UI_STORE_PAGE_ID_RE = /^p-[0-9a-z]{4,16}$/
  const UI_STORE_PROJECT_ID_RE = /^[A-Za-z0-9_\-\u3400-\u9FFF]{1,64}$/
  const UI_STORE_NODE_ID_RE = /^[A-Za-z0-9_\-\u3400-\u9FFF]{1,64}$/
  const UI_STORE_SIZES_MIN = 8
  const UI_STORE_SIZES_MAX = 4000
  // ★ v8（docs/UI-V2-FIELDS-V8.md §2）：页级初始状态 page.state 的上限
  //   { 组名: 字符串值 }，最多 50 组，键 / 值都 ≤40 字（非字符串 400 点名）
  const UI_STORE_STATE_MAX = 50
  const UI_STORE_STATE_TEXT_MAX = 40

  // 控件类型（与 lib/ui/ui-canvas.js 同源）
  const UI_STORE_TYPES = {
    col: 1, row: 1, card: 1, list: 1, frame: 1,
    text: 1, button: 1, input: 1, image: 1, icon: 1,
    divider: 1, switch: 1, badge: 1, avatar: 1,
  }
  // 通用字段（契约 §3：任何控件都可以有）
  //   ★ v4（docs/UI-V2-FIELDS-V4.md §1/§7）：x / y / w / h 对**任何节点**都合法
  //     —— 写盘必须放行（渲染器 lib/ui/ui-canvas.js 已支持）；
  //        frame 的 w/h 仍是**必填**（下面的 uiStoreValidateNode 先拦）
  //   ★ v6（docs/UI-V2-FIELDS-V6.md §1/§2）：name / opacity / backdropBlur / hover / active /
  //     bgGradient 对**任何节点**都合法（与渲染器 UNIVERSAL 逐字一致）
  const UI_STORE_UNIVERSAL = { id: 1, hidden: 1, pin: 1, on: 1, x: 1, y: 1, w: 1, h: 1,
    name: 1, opacity: 1, backdropBlur: 1, hover: 1, active: 1, bgGradient: 1 }
  // 每个控件**真正读**的字段（逐条与 lib/ui/ui-canvas.js 的 FIELDS_BY_TYPE 一致；
  //   tools/test-ui-v2-store.cjs 会深比较两份表，哪天一边加了字段另一边没加 → 测试红）
  //   ⚠️ 键顺序也必须一致（K 段用 JSON.stringify 深比较）
  const UI_STORE_FIELDS_BY_TYPE = {
    col: { gap: 1, pad: 1, align: 1, justify: 1, wrap: 1, bg: 1, radius: 1, borderRadius: 1, flex: 1, shadow: 1, borderWidth: 1, borderColor: 1, overflow: 1 , group: 1, value: 1, when: 1 },
    row: { gap: 1, pad: 1, align: 1, justify: 1, wrap: 1, bg: 1, radius: 1, borderRadius: 1, flex: 1, shadow: 1, borderWidth: 1, borderColor: 1, overflow: 1 , group: 1, value: 1, when: 1 },
    card: { gap: 1, pad: 1, align: 1, justify: 1, wrap: 1, bg: 1, radius: 1, borderRadius: 1, flex: 1, shadow: 1, borderWidth: 1, borderColor: 1, overflow: 1 , group: 1, value: 1, when: 1 },
    list: { items: 1, template: 1, times: 1, gap: 1, overflow: 1 , group: 1, value: 1, when: 1 },
    text: { text: 1, role: 1, size: 1, weight: 1, fontSize: 1, fontWeight: 1, color: 1, align: 1, letterSpacing: 1, lineHeight: 1, writingMode: 1, rotate: 1, underline: 1, textDecoration: 1, underlineColor: 1, underlineThickness: 1 , group: 1, value: 1, when: 1 },
    button: { text: 1, variant: 1, full: 1, disabled: 1, bg: 1, fg: 1, color: 1, fontSize: 1, fontWeight: 1, letterSpacing: 1, lineHeight: 1, writingMode: 1, radius: 1, borderRadius: 1, shadow: 1, borderWidth: 1, borderColor: 1 , group: 1, value: 1, when: 1 },
    input: { label: 1, hint: 1, value: 1, secure: 1, multiline: 1 , group: 1, when: 1 },
    image: { src: 1, ratio: 1, alt: 1, radius: 1, borderRadius: 1, fit: 1 , group: 1, value: 1, when: 1 },
    icon: { name: 1, size: 1, color: 1 , group: 1, value: 1, when: 1 },
    divider: { inset: 1, color: 1, thickness: 1, borderWidth: 1 , group: 1, value: 1, when: 1 },
    switch: { label: 1, on: 1 , group: 1, value: 1, when: 1 },
    badge: { text: 1, size: 1, fontSize: 1, bg: 1, color: 1, radius: 1, borderRadius: 1 , group: 1, value: 1, when: 1 },
    avatar: { src: 1, alt: 1, text: 1, size: 1 , group: 1, value: 1, when: 1 },
    frame: { name: 1, w: 1, h: 1, radius: 1, borderRadius: 1, bg: 1, shadow: 1, pad: 1, gap: 1, overflow: 1, borderWidth: 1, borderColor: 1 , group: 1, value: 1, when: 1 },
  }
  // 字段 → 值类型（每个白名单字段都必须在这里有一行；漏了会被校验器点名）
  const UI_STORE_FIELD_KIND = {
    id: 'id', hidden: 'boolean', pin: 'pin', on: 'on', group: 'string', value: 'string', when: 'string',
    gap: 'number', pad: 'number', align: 'string', justify: 'string',
    wrap: 'boolean', bg: 'string', radius: 'number', flex: 'number',
    items: 'items', template: 'node', times: 'number',
    text: 'string', role: 'role', size: 'number', weight: 'number', color: 'string',
    variant: 'variant', full: 'boolean', disabled: 'boolean',
    label: 'string', hint: 'string', value: 'string', secure: 'boolean', multiline: 'boolean',
    src: 'string', ratio: 'number', alt: 'string',
    name: 'name',
    inset: 'number',
    // ── v3（docs/UI-V2-FIELDS-V3.md）──
    shadow: 'shadow',            // 枚举 none / sm / md / lg（v6 增 soft / medium / strong）+ 任意 CSS 字符串
    borderWidth: 'length',       // 非负 px（0 = 无边框）
    borderColor: 'string',
    fg: 'string',
    letterSpacing: 'number',     // 可为负
    lineHeight: 'positive',      // < 4 当倍数，否则 px
    writingMode: 'writingMode',  // 枚举 vertical / vertical-rl（v6）
    rotate: 'number',            // deg
    thickness: 'length',
    w: 'frameSize',              // 固定宽（8–4000 整数）；frame 必填，其它类型可选
    h: 'frameSize',              // 固定高（同上）
    overflow: 'overflow',        // 枚举 hidden / visible / auto
    // ── v4（docs/UI-V2-FIELDS-V4.md）──
    x: 'number',                 // 绝对定位 left（px，可负）
    y: 'number',                 // 绝对定位 top（px，可负）
    fit: 'fit',                  // image 的 object-fit 枚举
    // ── v6（docs/UI-V2-FIELDS-V6.md §1）──
    opacity: 'opacity',          // 0–1
    backdropBlur: 'backdrop',    // 非负 px（backdrop-filter: blur）
    hover: 'hover',              // {bg?, color?, lift?}
    active: 'active',            // {bg?, color?}
    bgGradient: 'gradient',      // {from, to, angle?}
    fontSize: 'positive',        // text.size 的别名（> 0）
    fontWeight: 'number',        // text.weight 的别名
    // ── v7（docs/UI-V2-FIELDS-V7.md §2.2）──
    borderRadius: 'number',      // radius 的全局别名（同时存在时 radius 优先）
    // ── v8（docs/UI-V2-FIELDS-V8.md §1）──
    underline: 'boolean',        // 文字下划线（最简写法；是 textDecoration 的别名）
    textDecoration: 'string',    // 与 CSS 同名；写了它就压过 underline
    underlineColor: 'string',    // → text-decoration-color
    underlineThickness: 'length' // px（非负）→ text-decoration-thickness
  }
  // ★ v3：新枚举的唯一真源（契约 §5 点名 shadow / writingMode / overflow 必须收口到这里）
  //   键名 = 值类型名（uiStoreValidateField 的 kind 直接查这张表）
  //   ⚠️ 与 lib/ui/ui-canvas.js 的 ENUMS 同名同值（test-ui-v2-store 深比较）
  //   ★ v4：fit（image 的 object-fit）；shadow 另允许数字 0/1/2/3（见 uiStoreValidateField）
  //   ★ v6（docs/UI-V2-FIELDS-V6.md §1）：shadow 增 soft / medium / strong；
  //     writingMode 增 vertical-rl（与 vertical 等价）
  const UI_STORE_ENUMS = {
    shadow: ['none', 'sm', 'md', 'lg', 'soft', 'medium', 'strong'],
    writingMode: ['vertical', 'vertical-rl'],
    overflow: ['hidden', 'visible', 'auto'],
    fit: ['cover', 'contain', 'fill'],
  }
  // 枚举值（与渲染器 / v1 setProp 同一套，避免"写得进去、渲染不认"）
  const UI_STORE_ROLES = { h1: 1, h2: 1, h3: 1, title: 1, subtitle: 1, body: 1, caption: 1, hint: 1 }
  const UI_STORE_VARIANTS = ['primary', 'ghost', 'danger']
  // 图标集：与 lib/ui/ui-canvas.js 的 ICONS 逐字一致（v3：20 → 59；契约 §4 的名单是唯一真源）
  const UI_STORE_ICONS = ['user', 'mail', 'lock', 'search', 'plus', 'check', 'close',
    'arrow-left', 'arrow-right', 'home', 'list', 'settings', 'bell',
    'heart', 'star', 'more', 'edit', 'trash', 'download', 'image',
    // —— v3 新增 39 个 ——
    'copy', 'qrcode', 'refresh', 'power', 'link', 'link-off', 'wifi', 'wifi-off', 'globe', 'shield', 'server',
    'cloud', 'database', 'terminal', 'code', 'calendar', 'clock', 'play', 'pause', 'stop', 'microphone',
    'camera', 'upload', 'share', 'filter', 'sort', 'grid', 'layers', 'eye', 'eye-off', 'info', 'alert', 'help',
    'chevron-left', 'chevron-right', 'chevron-up', 'chevron-down', 'menu', 'dots-vertical']
  // frame（画板）的固定尺寸边界（契约 §3：w/h 必填，8–4000）
  const UI_STORE_FRAME_SIZE_MIN = UI_STORE_SIZES_MIN
  const UI_STORE_FRAME_SIZE_MAX = UI_STORE_SIZES_MAX
  const UI_STORE_PIN_KEYS = ['left', 'right', 'top', 'bottom', 'cx', 'cy', 'w', 'h']

  // ── 小工具 ────────────────────────────────────────────────────────────
  function uiStorePad(n, w) { return String(n).padStart(w || 2, '0') }
  function uiStoreNow() {
    const d = new Date()
    const off = -d.getTimezoneOffset()
    const sign = off >= 0 ? '+' : '-'
    const abs = Math.abs(off)
    return '' + d.getFullYear() + '-' + uiStorePad(d.getMonth() + 1) + '-' + uiStorePad(d.getDate())
      + 'T' + uiStorePad(d.getHours()) + ':' + uiStorePad(d.getMinutes()) + ':' + uiStorePad(d.getSeconds())
      + '.' + uiStorePad(d.getMilliseconds(), 3)
      + sign + uiStorePad(Math.floor(abs / 60)) + ':' + uiStorePad(abs % 60)
  }
  // 备份文件名里的时间戳：定宽 + 字典序=时间序（与 v1 uiSaveBackup 同一格式）
  function uiStoreStamp() {
    const d = new Date()
    return '' + d.getFullYear() + uiStorePad(d.getMonth() + 1) + uiStorePad(d.getDate())
      + 'T' + uiStorePad(d.getHours()) + uiStorePad(d.getMinutes()) + uiStorePad(d.getSeconds())
      + uiStorePad(d.getMilliseconds(), 3)
  }
  function uiStoreErr(error, pathStr) {
    const out = { ok: false, error: error }
    if (pathStr) out.path = pathStr
    return out
  }
  function uiStorePlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v) }
  function uiStoreHas(map, key) { return !!map && Object.prototype.hasOwnProperty.call(map, key) }
  function uiStoreSizeOk(v) {
    return Array.isArray(v) && v.length === 2
      && Number.isInteger(v[0]) && Number.isInteger(v[1])
      && v[0] >= UI_STORE_SIZES_MIN && v[0] <= UI_STORE_SIZES_MAX
      && v[1] >= UI_STORE_SIZES_MIN && v[1] <= UI_STORE_SIZES_MAX
  }
  function uiStorePageIdOk(id) { return typeof id === 'string' && UI_STORE_PAGE_ID_RE.test(id) }
  function uiStoreProjectIdOk(id) { return typeof id === 'string' && UI_STORE_PROJECT_ID_RE.test(id) }
  function uiStoreNodeIdOk(id) { return typeof id === 'string' && UI_STORE_NODE_ID_RE.test(id) }
  function uiStoreBase36(len) {
    let s = ''
    while (s.length < len) s += Math.random().toString(36).slice(2)
    return s.slice(0, len)
  }

  // ── 路径：先校验再拼，最后再用 resolve+前缀双保险（就算校验漏了也出不了 ui-projects）──
  function uiStoreRoot() { return String(uiProjectsDir()) }
  function uiStoreProjectDir(project) { return path.join(uiStoreRoot(), project) }
  function uiStorePagesDir(project) { return path.join(uiStoreProjectDir(project), 'pages') }
  function uiStoreProjectFile(project) { return path.join(uiStoreProjectDir(project), 'project.json') }
  function uiStorePageFile(project, id) { return path.join(uiStorePagesDir(project), id + '.json') }
  function uiStoreInside(full) {
    const rootRes = path.resolve(uiStoreRoot())
    const fullRes = path.resolve(full)
    if (fullRes === rootRes) return false
    const prefix = rootRes.replace(/[\\/]+$/, '') + path.sep
    if (fullRes.indexOf(prefix) !== 0) return false
    const rel = path.relative(rootRes, fullRes)
    return !!rel && rel.indexOf('..') !== 0 && !path.isAbsolute(rel)
  }

  // ══ 校验：页面 / 节点 / 字段（写盘前必过）════════════════════════════════
  //   path 一律用「root.children[2].gap」这种可读路径回给调用方（规范 §校验 5）
  // ★ v8（docs/UI-V2-FIELDS-V8.md §2）：页级初始状态 page.state = { 组名: 字符串值 }
  //   · 只收普通对象；最多 50 组；键 / 值都 ≤40 字；值必须是字符串（非字符串 400 点名）
  //   · 写盘 / 读回原样保留（键顺序不变）；不进节点白名单（它是页面字段，不是节点字段）
  function uiStoreValidateState(state) {
    if (!uiStorePlainObject(state)) {
      return uiStoreErr('页面 state 必须是对象 {组名: 字符串值}（收到：' + JSON.stringify(state) + '）', 'state')
    }
    const keys = Object.keys(state)
    if (keys.length > UI_STORE_STATE_MAX) {
      return uiStoreErr('页面 state 最多 ' + UI_STORE_STATE_MAX + ' 组（收到 ' + keys.length + ' 组）', 'state')
    }
    const out = {}
    for (const g of keys) {
      const p = g ? 'state.' + g : 'state'
      if (!g) return uiStoreErr('页面 state 的组名不能为空', p)
      if (g.length > UI_STORE_STATE_TEXT_MAX) {
        return uiStoreErr('页面 state 的组名太长（最多 ' + UI_STORE_STATE_TEXT_MAX + ' 个字符，收到 ' + g.length + ' 个）：' + g, p)
      }
      if (/[\u0000-\u001f\u007f-\u009f]/.test(g)) return uiStoreErr('页面 state 的组名不能包含控制字符', p)
      const v = state[g]
      if (typeof v !== 'string') {
        return uiStoreErr('页面 ' + p + ' 必须是字符串（收到：' + JSON.stringify(v) + '）', p)
      }
      if (v.length > UI_STORE_STATE_TEXT_MAX) {
        return uiStoreErr('页面 ' + p + ' 太长（最多 ' + UI_STORE_STATE_TEXT_MAX + ' 个字符，收到 ' + v.length + ' 个）', p)
      }
      out[g] = v
    }
    return { ok: true, value: out }
  }

  function uiStoreValidatePage(page, lenient) {
    if (!uiStorePlainObject(page)) return uiStoreErr('页面必须是 JSON 对象', 'page')
    if (page.version !== UI_STORE_VERSION) return uiStoreErr('页面 version 必须是 2', 'version')
    if (!uiStorePageIdOk(page.id)) return uiStoreErr('页面 id 不合法（应为 p- + 4~16 位小写 base36）', 'id')
    const name = typeof page.name === 'string' ? page.name.trim() : ''
    if (!name) return uiStoreErr('页面 name 不能为空', 'name')
    if (name.length > UI_STORE_NAME_MAX) return uiStoreErr('页面 name 太长（最多 ' + UI_STORE_NAME_MAX + ' 个字符）', 'name')
    if (/[\u0000-\u001f\u007f-\u009f]/.test(name)) return uiStoreErr('页面 name 不能包含控制字符', 'name')
    page.name = name
    if (page.size === undefined) page.size = null
    if (!(page.size === null || uiStoreSizeOk(page.size))) {
      return uiStoreErr('页面 size 必须是 null 或 [宽, 高] 两个 8–4000 的整数', 'size')
    }
    if (page.platform === undefined) page.platform = null
    if (!(page.platform === null || UI_STORE_PLATFORMS.indexOf(page.platform) >= 0)) {
      return uiStoreErr('页面 platform 必须是 null / web / ios / android', 'platform')
    }
    if (page.paper === undefined) page.paper = 'light'
    if (UI_STORE_PAPERS.indexOf(page.paper) < 0) return uiStoreErr('页面 paper 只能是 light / dark', 'paper')
    if (page.notes === undefined) page.notes = []
    if (!Array.isArray(page.notes) || page.notes.some(function (n) { return typeof n !== 'string' })) {
      return uiStoreErr('页面 notes 必须是字符串数组', 'notes')
    }
    if (typeof page.createdAt !== 'string' || !page.createdAt) page.createdAt = uiStoreNow()
    if (typeof page.updatedAt !== 'string' || !page.updatedAt) page.updatedAt = page.createdAt
    if (!page.root) return uiStoreErr('缺 root（节点树）', 'root')
    // lenient 只用于**读**（GET/清单/导出/删除）：老 md 迁移过来的页面可能带渲染器不认的
    //   历史字段（如 input.placeholder / button.variants）——读要能看见，才谈得上修；
    //   写（patch/replace/rename）一律走严格校验，规范说「写盘时拒绝」✓
    if (lenient) {
      const lr = uiStoreValidateNodeLoose(page.root, 'root', 0, { count: 0 })
      if (!lr.ok) return lr
      return { ok: true, page: page, nodes: 0 }
    }
    // 文件级字段白名单：规范里没有的顶层字段一律拒（不再静默丢弃）
    const topOk = {
      version: 1, id: 1, name: 1, size: 1, platform: 1, paper: 1,
      notes: 1, root: 1, createdAt: 1, updatedAt: 1,
      // ★ v8（docs/UI-V2-FIELDS-V8.md §2）：页级初始状态（可选）
      state: 1,
    }
    for (const key of Object.keys(page)) {
      if (!uiStoreHas(topOk, key)) return uiStoreErr('未知页面字段 "' + key + '"', key)
    }
    // ★ v8：state 只做页面级校验（不进节点白名单）；写盘时原样保留键顺序
    if (page.state !== undefined) {
      const sv = uiStoreValidateState(page.state)
      if (!sv.ok) return sv
      if (sv.value === undefined) delete page.state
      else page.state = sv.value
    }
    if (!page.root) return uiStoreErr('缺 root（节点树）', 'root')
    const st = { ids: new Set(), count: 0 }
    const r = uiStoreValidateNode(page.root, 'root', 0, st)
    if (!r.ok) return r
    return { ok: true, page: page, nodes: st.count }
  }

  // 宽松结构校验（README：只用于读）：不查字段白名单/值类型/id 唯一，
  //   只保证节点树能安全遍历（对象、children 是数组、深度/节点数不失控）。
  function uiStoreValidateNodeLoose(node, p, depth, st) {
    if (depth > UI_STORE_MAX_DEPTH) return uiStoreErr('节点深度超过 ' + UI_STORE_MAX_DEPTH + ' 层', p)
    if (!uiStorePlainObject(node)) return uiStoreErr('节点必须是 JSON 对象', p)
    st.count++
    if (st.count > UI_STORE_MAX_NODES) return uiStoreErr('节点数超过 ' + UI_STORE_MAX_NODES + ' 个', p)
    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) return uiStoreErr('children 必须是数组', p + '.children')
      for (let i = 0; i < node.children.length; i++) {
        const r = uiStoreValidateNodeLoose(node.children[i], p + '.children[' + i + ']', depth + 1, st)
        if (!r.ok) return r
      }
    }
    if (node.template !== undefined) {
      const r = uiStoreValidateNodeLoose(node.template, p + '.template', depth + 1, st)
      if (!r.ok) return r
    }
    return { ok: true }
  }

  function uiStoreValidateNode(node, p, depth, st) {
    if (depth > UI_STORE_MAX_DEPTH) return uiStoreErr('节点深度超过 ' + UI_STORE_MAX_DEPTH + ' 层', p)
    if (!uiStorePlainObject(node)) return uiStoreErr('节点必须是 JSON 对象', p)
    st.count++
    if (st.count > UI_STORE_MAX_NODES) return uiStoreErr('节点数超过 ' + UI_STORE_MAX_NODES + ' 个', p)
    const type = node.type
    if (typeof type !== 'string' || !uiStoreHas(UI_STORE_TYPES, type)) {
      return uiStoreErr('未知控件类型 "' + String(node.type) + '"（可用：' + Object.keys(UI_STORE_TYPES).join(' / ') + '）', p + '.type')
    }
    // ★ v3：frame（画板）的固定尺寸 **必填**（契约 §3：w/h 必填 8–4000，超出部分裁剪）
    //   缺一端就拒 —— 「画板没尺寸」= 布局塌掉，不能静默给个默认值 ✗
    if (type === 'frame') {
      if (node.w === undefined || node.w === null || node.w === '') {
        return uiStoreErr('画板 frame 必须写 w（' + UI_STORE_FRAME_SIZE_MIN + '–' + UI_STORE_FRAME_SIZE_MAX + ' 的整数）', p + '.w')
      }
      if (node.h === undefined || node.h === null || node.h === '') {
        return uiStoreErr('画板 frame 必须写 h（' + UI_STORE_FRAME_SIZE_MIN + '–' + UI_STORE_FRAME_SIZE_MAX + ' 的整数）', p + '.h')
      }
    }
    // id：缺则按路径自动生成（规范 §校验 2）；有则必须唯一
    if (node.id === undefined || node.id === null || node.id === '') {
      node.id = uiStoreGenNodeId(p, st)
    }
    if (!uiStoreNodeIdOk(node.id)) {
      return uiStoreErr('节点 id 不合法（1–64 位字母/数字/下划线/减号/中文，不能含点、括号、路径分隔符）', p + '.id')
    }
    if (st.ids.has(node.id)) return uiStoreErr('节点 id 重复："' + node.id + '"', p + '.id')
    st.ids.add(node.id)
    // 字段级：白名单 + 值类型
    for (const key of Object.keys(node)) {
      if (key === 'type' || key === 'id' || key === 'children') continue
      if (key === 'template') {
        if (type === 'list') continue           // list 的模板节点在下面单独递归校验
        return uiStoreErr('控件 ' + type + ' 不支持字段 "template"', p + '.template')
      }
      const allowed = uiStoreHas(UI_STORE_UNIVERSAL, key) || uiStoreHas(UI_STORE_FIELDS_BY_TYPE[type], key)
      if (!allowed) return uiStoreErr('控件 ' + type + ' 不支持字段 "' + key + '"', p + '.' + key)
      const vr = uiStoreValidateField(type, key, node[key], p + '.' + key)
      if (!vr.ok) return vr
      if (vr.value === undefined) delete node[key]
      else node[key] = vr.value
    }
    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) return uiStoreErr('children 必须是数组', p + '.children')
      for (let i = 0; i < node.children.length; i++) {
        const r = uiStoreValidateNode(node.children[i], p + '.children[' + i + ']', depth + 1, st)
        if (!r.ok) return r
      }
    }
    if (node.template !== undefined && type === 'list') {
      const r = uiStoreValidateNode(node.template, p + '.template', depth + 1, st)
      if (!r.ok) return r
    }
    return { ok: true }
  }

  // 按路径生成稳定 id：root.children[2].children[0] → n-2-0（冲突再加 -2/-3）
  function uiStoreGenNodeId(p, st) {
    let stem = p === 'root' ? 'root'
      : p.replace(/^root\.?/, '')
        .replace(/children\[(\d+)\]/g, '-$1')
        .replace(/\.template/g, '-tpl')
        .replace(/[^A-Za-z0-9\-]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '')
    if (!stem) stem = 'n'
    if (stem.length > 56) stem = stem.slice(0, 56)
    let id = 'n-' + stem
    let n = 2
    while (st.ids.has(id) || !uiStoreNodeIdOk(id)) { id = 'n-' + stem + '-' + n; n++ }
    return id
  }

  // ★ v6（docs/UI-V2-FIELDS-V6.md §1）：任意 CSS 阴影字符串（与渲染器 isShadowCssString 同口径）
  //   · 至少一个数字（长度）；不带 ; { }；字符集只允许 CSS 阴影里会出现的东西
  function uiStoreIsCustomShadow(v) {
    const s = String(v == null ? '' : v)
    if (!s || s.length > 200) return false
    if (!/\d/.test(s)) return false
    if (/[;{}]/.test(s)) return false
    return /^[-a-zA-Z0-9#.,%()\/\s]+$/.test(s)
  }
  // ★ v6（契约 §1）：hover = {bg?, color?, lift?}；active = {bg?, color?}
  //   ★ v7（docs/UI-V2-FIELDS-V7.md §2.3）：active 也收 lift（与 hover 对齐）
  const UI_STORE_FX_KEYS = {
    hover: { bg: 1, color: 1, lift: 1 },
    active: { bg: 1, color: 1, lift: 1 },
  }
  function uiStoreValidateFxObject(kind, value, p) {
    const shape = UI_STORE_FX_KEYS[kind]
    if (!uiStorePlainObject(value)) {
      return uiStoreErr(kind + ' 必须是对象 {bg?, color?, lift?}' +
        '（收到：' + JSON.stringify(value) + '）', p)
    }
    const out = {}
    for (const k of Object.keys(value)) {
      if (!uiStoreHas(shape, k)) {
        return uiStoreErr(kind + ' 不支持键 "' + k + '"（可用：' + Object.keys(shape).join(' / ') + '）', p + '.' + k)
      }
      if (k === 'lift') {
        const n = Number(value[k])
        if (!isFinite(n)) return uiStoreErr(kind + '.lift 必须是数字（收到：' + JSON.stringify(value[k]) + '）', p + '.' + k)
        out[k] = n
      } else {
        if (typeof value[k] !== 'string' || !value[k]) {
          return uiStoreErr(kind + '.' + k + ' 必须是非空字符串（颜色 / 主题 token）', p + '.' + k)
        }
        out[k] = value[k]
      }
    }
    return { ok: true, value: out }
  }
  // ★ v6（契约 §1）：bgGradient = {from, to, angle?}
  function uiStoreValidateGradient(value, p) {
    if (!uiStorePlainObject(value)) {
      return uiStoreErr('bgGradient 必须是对象 {from, to, angle?}（收到：' + JSON.stringify(value) + '）', p)
    }
    for (const k of Object.keys(value)) {
      if (k !== 'from' && k !== 'to' && k !== 'angle') {
        return uiStoreErr('bgGradient 不支持键 "' + k + '"（可用：from / to / angle）', p + '.' + k)
      }
    }
    if (typeof value.from !== 'string' || !value.from) {
      return uiStoreErr('bgGradient.from 必须是非空字符串（起始颜色）', p + '.from')
    }
    if (typeof value.to !== 'string' || !value.to) {
      return uiStoreErr('bgGradient.to 必须是非空字符串（结束颜色）', p + '.to')
    }
    const out = { from: value.from, to: value.to }
    if (value.angle !== null && value.angle !== undefined && value.angle !== '') {
      const ang = Number(value.angle)
      if (!isFinite(ang)) {
        return uiStoreErr('bgGradient.angle 必须是数字（收到：' + JSON.stringify(value.angle) + '）', p + '.angle')
      }
      out.angle = ang
    }
    return { ok: true, value: out }
  }

  // ★ v7（docs/UI-V2-FIELDS-V7.md §1）：条件样式 —— 五个样式字段既收静态值，
  //   也收状态映射对象 { "<组>==<值>": 值, default: 值 }
  //   · 键只允许 "<组>==<值>" / "default"（其它键点名 400）
  //   · 对象里的值仍按字段类型校验（复用 uiStoreValidateField → 与静态值同口径）
  //   · 嵌套对象一律拒（值必须是静态值）；空对象也拒（至少一个键）
  const UI_STORE_STYLE_COND = { bg: 1, fg: 1, color: 1, shadow: 1, opacity: 1 }
  function uiStoreStyleCondKeyOk(k) {
    if (k === 'default') return true
    if (typeof k !== 'string' || !k || k.length > 200) return false
    if (/[\u0000-\u001f\u007f-\u009f]/.test(k)) return false
    return /^[^=]+==[^=]+$/.test(k)
  }
  function uiStoreValidateStyleMap(type, key, value, p) {
    const keys = Object.keys(value)
    if (!keys.length) {
      return uiStoreErr(key + ' 的状态映射对象不能是空对象（至少写一个 "<组>==<值>" 或 "default"）', p)
    }
    const out = {}
    for (const k of keys) {
      if (!uiStoreStyleCondKeyOk(k)) {
        return uiStoreErr(key + ' 的状态键 "' + k + '" 不合法（只能是 "<组>==<值>" 或 "default"）', p + '.' + k)
      }
      const rv = value[k]
      if (uiStorePlainObject(rv)) {
        return uiStoreErr(key + '.' + k + ' 不能嵌套状态映射（值必须是静态值）', p + '.' + k)
      }
      if (rv === null || rv === undefined) {
        return uiStoreErr(key + '.' + k + ' 不能为空（要删整个字段请把字段本身传 null）', p + '.' + k)
      }
      const vr = uiStoreValidateField(type, key, rv, p + '.' + k)
      if (!vr.ok) return vr
      if (vr.value === undefined) return uiStoreErr(key + '.' + k + ' 不能为空', p + '.' + k)
      out[k] = vr.value
    }
    return { ok: true, value: out }
  }

  function uiStoreValidateField(type, key, value, p) {
    const kind = UI_STORE_FIELD_KIND[key]
    if (kind === undefined) return uiStoreErr('字段 "' + key + '" 没有类型校验规则（白名单与类型表不同步）', p)
    if (kind === 'node') return { ok: true, value: value }
    // null/undefined = 删除该字段（与 v1 setProp 的 isBlank 语义一致）；'' 是合法字符串值
    if (value === null || value === undefined) return { ok: true, value: undefined }
    // ★ v7（契约 §1）：五个样式字段可以写状态映射对象（静态值行为一个字节都不变）
    if (uiStoreHas(UI_STORE_STYLE_COND, key) && uiStorePlainObject(value)) {
      return uiStoreValidateStyleMap(type, key, value, p)
    }
    if (kind === 'id') {
      if (!uiStoreNodeIdOk(value)) return uiStoreErr('节点 id 不合法（1–64 位字母/数字/下划线/减号/中文）', p)
      return { ok: true, value: value }
    }
    if (kind === 'string') {
      if (typeof value !== 'string') return uiStoreErr(key + ' 必须是字符串（收到：' + JSON.stringify(value) + '）', p)
      return { ok: true, value: value }
    }
    if (kind === 'number') {
      let n = value
      if (typeof n === 'string' && n.trim() !== '') n = Number(n)
      if (typeof n !== 'number' || !isFinite(n)) {
        return uiStoreErr(key + ' 必须是数字（收到：' + JSON.stringify(value) + '）', p)
      }
      return { ok: true, value: n }
    }
    // ★ v3：非负长度（borderWidth / thickness；0 合法 = 没有边框/线）
    if (kind === 'length') {
      let n = value
      if (typeof n === 'string' && n.trim() !== '') n = Number(n)
      if (typeof n !== 'number' || !isFinite(n)) {
        return uiStoreErr(key + ' 必须是数字（收到：' + JSON.stringify(value) + '）', p)
      }
      if (n < 0) return uiStoreErr(key + ' 不能是负数（收到：' + JSON.stringify(value) + '）', p)
      return { ok: true, value: n }
    }
    // ★ v3：正数（lineHeight：0 会让文字叠在一起）
    if (kind === 'positive') {
      let n = value
      if (typeof n === 'string' && n.trim() !== '') n = Number(n)
      if (typeof n !== 'number' || !isFinite(n)) {
        return uiStoreErr(key + ' 必须是数字（收到：' + JSON.stringify(value) + '）', p)
      }
      if (n <= 0) return uiStoreErr(key + ' 必须大于 0（收到：' + JSON.stringify(value) + '）', p)
      return { ok: true, value: n }
    }
    // ★ v6（docs/UI-V2-FIELDS-V6.md §1）：区间/形状字段
    if (kind === 'opacity') {
      let n = value
      if (typeof n === 'string' && n.trim() !== '') n = Number(n)
      if (typeof n !== 'number' || !isFinite(n)) {
        return uiStoreErr(key + ' 必须是数字（收到：' + JSON.stringify(value) + '）', p)
      }
      if (n < 0 || n > 1) return uiStoreErr(key + ' 必须在 0–1 之间（收到：' + JSON.stringify(value) + '）', p)
      return { ok: true, value: n }
    }
    if (kind === 'backdrop') {
      let n = value
      if (typeof n === 'string' && n.trim() !== '') n = Number(n)
      if (typeof n !== 'number' || !isFinite(n)) {
        return uiStoreErr(key + ' 必须是数字（收到：' + JSON.stringify(value) + '）', p)
      }
      if (n < 0) return uiStoreErr(key + ' 不能是负数（收到：' + JSON.stringify(value) + '）', p)
      return { ok: true, value: n }
    }
    if (kind === 'hover' || kind === 'active') return uiStoreValidateFxObject(kind, value, p)
    if (kind === 'gradient') return uiStoreValidateGradient(value, p)
    // ★ v3：frame 的固定尺寸（8–4000 的整数；'380' 这种数字字符串归一成 number）
    if (kind === 'frameSize') {
      let n = value
      if (typeof n === 'string' && n.trim() !== '') n = Number(n)
      if (typeof n !== 'number' || !isFinite(n) || !Number.isInteger(n)) {
        return uiStoreErr(key + ' 必须是整数（收到：' + JSON.stringify(value) + '）', p)
      }
      if (n < UI_STORE_FRAME_SIZE_MIN || n > UI_STORE_FRAME_SIZE_MAX) {
        return uiStoreErr(key + ' 必须在 ' + UI_STORE_FRAME_SIZE_MIN + '–' + UI_STORE_FRAME_SIZE_MAX + ' 之间（收到：' + JSON.stringify(value) + '）', p)
      }
      return { ok: true, value: n }
    }
    // ★ v3：新枚举（shadow / writingMode / overflow）—— 非法值点名报错，不静默忽略 ✗
    //   ★ v4（契约 §3）：shadow 另收数字别名 0 / 1 / 2 / 3（原样保留 number，渲染器映射）
    if (uiStoreHas(UI_STORE_ENUMS, kind)) {
      const list = UI_STORE_ENUMS[kind]
      if (kind === 'shadow' && typeof value === 'number') {
        if (!Number.isInteger(value) || value < 0 || value > 3) {
          return uiStoreErr(key + ' 只能是 ' + list.join(' / ') + '，或数字 0 / 1 / 2 / 3（收到：' + JSON.stringify(value) + '）', p)
        }
        return { ok: true, value: value }
      }
      if (typeof value !== 'string' || list.indexOf(value) < 0) {
        // ★ v6（契约 §1）：shadow 还收任意 CSS 阴影字符串（与渲染器口径一致）
        if (kind === 'shadow' && typeof value === 'string' && uiStoreIsCustomShadow(value)) {
          return { ok: true, value: value }
        }
        return uiStoreErr(key + ' 只能是 ' + list.join(' / ') + (kind === 'shadow'
          ? '、数字 0 / 1 / 2 / 3，或任意 CSS 阴影字符串（如 "0 10px 30px rgba(40,80,110,.18)"）'
          : '') + '（收到：' + JSON.stringify(value) + '）', p)
      }
      return { ok: true, value: value }
    }
    if (kind === 'boolean') {
      if (typeof value !== 'boolean') return uiStoreErr(key + ' 必须是布尔值（收到：' + JSON.stringify(value) + '）', p)
      return { ok: true, value: value }
    }
    if (kind === 'role') {
      if (typeof value !== 'string' || !uiStoreHas(UI_STORE_ROLES, value)) {
        return uiStoreErr('role 只能是 ' + Object.keys(UI_STORE_ROLES).join(' / ') + '（收到：' + JSON.stringify(value) + '）', p)
      }
      return { ok: true, value: value }
    }
    if (kind === 'variant') {
      if (typeof value !== 'string' || UI_STORE_VARIANTS.indexOf(value) < 0) {
        return uiStoreErr('variant 只能是 ' + UI_STORE_VARIANTS.join(' / ') + '（收到：' + JSON.stringify(value) + '）', p)
      }
      return { ok: true, value: value }
    }
    if (kind === 'name') {
      // ★ v3 / v6：`name` 这个键在两种控件里含义不同 ——
      //   icon.name 是图标名（枚举，既有语义优先）；其它控件的 name 是图层名（自由文字）
      if (type === 'icon') {
        if (typeof value !== 'string' || UI_STORE_ICONS.indexOf(value) < 0) {
          return uiStoreErr('name 必须是内置图标名：' + UI_STORE_ICONS.join(' ') + '（收到：' + JSON.stringify(value) + '）', p)
        }
        return { ok: true, value: value }
      }
      if (typeof value !== 'string') return uiStoreErr('name 必须是字符串（收到：' + JSON.stringify(value) + '）', p)
      if (!value) return uiStoreErr('name 不能是空字符串（要删掉请传 null）', p)
      // ★ v6（契约 §2）：任何节点都能命名；非 frame 最多 40 字，frame 沿用 80（语义不变）
      const max = type === 'frame' ? UI_STORE_NAME_MAX : UI_STORE_NODE_NAME_MAX
      if (value.length > max) return uiStoreErr('name 太长（最多 ' + max + ' 个字符）', p)
      if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) return uiStoreErr('name 不能包含控制字符', p)
      return { ok: true, value: value }
    }
    if (kind === 'items') {
      if (typeof value === 'number') {
        if (!isFinite(value) || value < 0) return uiStoreErr('items 必须是数量或对象数组（收到：' + JSON.stringify(value) + '）', p)
        return { ok: true, value: Math.floor(value) }
      }
      if (Array.isArray(value)) {
        if (!value.every(function (v) { return uiStorePlainObject(v) })) {
          return uiStoreErr('items 数组里每一项都必须是对象（列表项数据）', p)
        }
        return { ok: true, value: value }
      }
      return uiStoreErr('items 必须是数量或对象数组（收到：' + JSON.stringify(value) + '）', p)
    }
    if (kind === 'pin') {
      if (!uiStorePlainObject(value)) return uiStoreErr('pin 必须是对象 {left,right,top,bottom,cx,cy,w,h}', p)
      const out = {}
      for (const k of Object.keys(value)) {
        if (UI_STORE_PIN_KEYS.indexOf(k) < 0) return uiStoreErr('pin 不支持键 "' + k + '"', p + '.' + k)
        const n = Number(value[k])
        if (!isFinite(n)) return uiStoreErr('pin.' + k + ' 必须是数字（收到：' + JSON.stringify(value[k]) + '）', p + '.' + k)
        out[k] = n
      }
      return { ok: true, value: out }
    }
    if (kind === 'on') {
      // switch 的 on = 开关状态（布尔）；其它控件的 on = 事件表（如 {click:"go:列表"}）
      if (type === 'switch') {
        if (typeof value !== 'boolean') return uiStoreErr('switch 的 on 必须是布尔值（开关状态，收到：' + JSON.stringify(value) + '）', p)
        return { ok: true, value: value }
      }
      if (!uiStorePlainObject(value)) {
        // v5（docs/UI-V2-INTERACTIONS-V5.md）：`on` 也接受**字符串**写法（老 spec 与新手写都常见）
        if (typeof value === 'string') {
          if (!value.trim()) return uiStoreErr('on 不能是空字符串（要么写动作，如 "go:列表"，要么写 {click:"…"}）', p)
          return { ok: true, value: value }
        }
        return uiStoreErr('on 必须是事件对象（如 {click:"go:列表"}）或动作字符串（如 "go:列表"）', p)
      }
      for (const k of Object.keys(value)) {
        if (k !== 'click') return uiStoreErr('on 只认 click（目前支持的交互动作都在点击上；收到：' + JSON.stringify(k) + '）', p + '.' + k)
        if (typeof value[k] !== 'string') return uiStoreErr('on.' + k + ' 必须是字符串动作（收到：' + JSON.stringify(value[k]) + '）', p + '.' + k)
      }
      return { ok: true, value: value }
    }
    return uiStoreErr('字段 "' + key + '" 的类型规则未知：' + kind, p)
  }

  // ══ project.json 读取 / 校验 ═════════════════════════════════════════════
  function uiStoreNormalizeProject(pj, dirName) {
    if (!uiStorePlainObject(pj)) return uiStoreErr('项目清单必须是 JSON 对象', 'project')
    if (pj.version !== UI_STORE_VERSION) return uiStoreErr('项目 version 必须是 2', 'version')
    if (!uiStoreProjectIdOk(pj.id)) return uiStoreErr('项目 id 不合法', 'id')
    // 规范：项目名 = 目录名（以目录为准，避免两处名字不一致再各说各话）
    pj.name = dirName
    if (!uiStoreSizeOk(pj.size)) return uiStoreErr('项目 size 必须是 [宽, 高] 两个 8–4000 的整数', 'size')
    if (UI_STORE_PLATFORMS.indexOf(pj.platform) < 0) return uiStoreErr('项目 platform 必须是 web / ios / android', 'platform')
    if (!Array.isArray(pj.order)) pj.order = []
    const seen = {}
    const order = []
    for (const id of pj.order) {
      if (typeof id !== 'string' || !uiStorePageIdOk(id)) return uiStoreErr('项目 order 里有不合法的页面 id', 'order')
      if (seen[id]) continue
      seen[id] = 1
      order.push(id)
    }
    pj.order = order
    if (typeof pj.createdAt !== 'string' || !pj.createdAt) pj.createdAt = uiStoreNow()
    if (typeof pj.updatedAt !== 'string' || !pj.updatedAt) pj.updatedAt = pj.createdAt
    return { ok: true, project: pj }
  }

  function uiStoreLoadProject(name) {
    if (typeof name !== 'string' || !name) return { ok: false, status: 400, error: '缺 project 字段（应为项目名）' }
    const bad = uiProjectNameError(name)
    if (bad) return { ok: false, status: 400, error: bad }
    const dir = path.join(uiStoreRoot(), name)
    if (!uiStoreInside(dir)) return { ok: false, status: 400, error: '项目路径不合法' }
    let st = null
    try { st = nodefs.statSync(dir) } catch (_) { st = null }
    if (!st || !st.isDirectory()) return { ok: false, status: 404, error: '项目不存在' }
    const file = path.join(dir, 'project.json')
    let text = ''
    try { text = nodefs.readFileSync(file, 'utf8') } catch (_) {
      return { ok: false, status: 404, error: '项目不存在（缺 project.json）' }
    }
    let pj = null
    try { pj = JSON.parse(text) } catch (e) {
      return { ok: false, status: 500, error: 'project.json 不是合法 JSON：' + (e && e.message) }
    }
    const v = uiStoreNormalizeProject(pj, name)
    if (!v.ok) return { ok: false, status: 500, error: 'project.json 不合法：' + v.error, path: v.path }
    return { ok: true, name: name, dir: dir, file: file, text: text, project: v.project }
  }

  // 页面 id 清单（只认 pages/*.json 且 id 合法；按 id 字典序）
  function uiStorePageIds(projectName) {
    let files = []
    try { files = nodefs.readdirSync(uiStorePagesDir(projectName)) } catch (_) { return [] }
    const ids = []
    for (const f of files) {
      if (!/\.json$/i.test(f)) continue
      const id = f.replace(/\.json$/i, '')
      if (uiStorePageIdOk(id)) ids.push(id)
    }
    ids.sort()
    return ids
  }

  // ── 轻量版本指纹（面板自动刷新轮询用，2026-12-05）────────────────────
  //   高频轮询必须便宜：只 statSync 取 mtimeMs + size，**绝不读取整页 JSON 内容**
  //   （页文件可能几十 KB，1.5 秒读一遍项目会把磁盘/内存全拖垮）。
  //   返回 "mtimeMs:size"；文件不存在返回 null。
  function uiStoreStatRev(file) {
    try {
      const st = nodefs.statSync(file)
      return String(st.mtimeMs) + ':' + String(st.size)
    } catch (_) { return null }
  }
  // watch 的 page 参数既支持页 id 也支持页名；返回真实页 id，找不到返回 ''。
  //   · 传 id（客户端永远走这条）→ 只看文件存在与否，零内容读取
  //   · 传页名 → 只能逐个读页文件比对 name（只有按名查时才付这份代价）
  function uiStoreResolvePageParam(projectName, page) {
    const raw = typeof page === 'string' ? page.trim() : ''
    if (!raw) return ''
    if (uiStorePageIdOk(raw) && nodefs.existsSync(uiStorePageFile(projectName, raw))) return raw
    for (const id of uiStorePageIds(projectName)) {
      try {
        const obj = JSON.parse(nodefs.readFileSync(uiStorePageFile(projectName, id), 'utf8'))
        if (obj && obj.name === raw) return id
      } catch (_) {}
    }
    return ''
  }
  // 所有页文件的 id + mtime + size 拼接串：页增删/改名/内容变化都会变（只 stat）
  function uiStorePagesRev(projectName, ids) {
    const parts = []
    for (const id of ids) {
      const rev = uiStoreStatRev(uiStorePageFile(projectName, id))
      parts.push(id + '=' + (rev == null ? '' : rev))
    }
    return parts.join('|')
  }

  // order 里的先排；不在 order 里的排最后（按 id 字典序）—— 规范 §project.json
  function uiStoreOrderedIds(projectName, project) {
    const existing = uiStorePageIds(projectName)
    const have = new Set(existing)
    const out = []
    const used = new Set()
    for (const id of (project.order || [])) {
      if (have.has(id) && !used.has(id)) { used.add(id); out.push(id) }
    }
    for (const id of existing) {
      if (!used.has(id)) { used.add(id); out.push(id) }
    }
    return out
  }

  // 读一页（不做项目加载；handlers 先 loadProject 再调这个）
  function uiStoreReadPageAt(projectName, id) {
    if (!uiStorePageIdOk(id)) return { ok: false, status: 400, error: '页面 id 不合法（应为 p- + 4~16 位小写 base36）' }
    const file = uiStorePageFile(projectName, id)
    if (!uiStoreInside(file)) return { ok: false, status: 400, error: '页面路径不合法' }
    if (!nodefs.existsSync(file)) return { ok: false, status: 404, error: '页面不存在' }
    let text = ''
    try { text = nodefs.readFileSync(file, 'utf8') } catch (e) {
      return { ok: false, status: 500, error: '读不到页面文件：' + (e && e.message) }
    }
    let page = null
    try { page = JSON.parse(text) } catch (e) {
      return { ok: false, status: 500, error: '页面文件不是合法 JSON：' + (e && e.message) }
    }
    if (page && page.id !== id) {
      return { ok: false, status: 500, error: '页面文件里的 id（' + page.id + '）与文件名不一致' }
    }
    const v = uiStoreValidatePage(page, true)
    if (!v.ok) return { ok: false, status: 500, error: '页面文件不合法：' + v.error, path: v.path }
    return { ok: true, page: page, text: text, rev: uiSaveRev(text), file: file }
  }

  // 页面名清单（用于同项目重名校验；坏文件跳过）
  function uiStorePageNames(projectName, project) {
    const names = []
    for (const id of uiStoreOrderedIds(projectName, project)) {
      try {
        const page = JSON.parse(nodefs.readFileSync(uiStorePageFile(projectName, id), 'utf8'))
        if (page && typeof page.name === 'string') names.push(page.name)
      } catch (_) {}
    }
    return names
  }

  function uiStorePageNameError(name) {
    const s = typeof name === 'string' ? name.trim() : ''
    if (!s) return '页面名不能为空'
    if (s.length > UI_STORE_NAME_MAX) return '页面名太长（最多 ' + UI_STORE_NAME_MAX + ' 个字符）'
    if (/[\u0000-\u001f\u007f-\u009f]/.test(s)) return '页面名不能包含控制字符'
    return ''
  }

  function uiStorePageSummary(projectName, id) {
    const r = uiStoreReadPageAt(projectName, id)
    if (!r.ok) return null
    const page = r.page
    return {
      id: page.id, name: page.name, size: page.size, platform: page.platform,
      paper: page.paper, updatedAt: page.updatedAt, rev: r.rev,
    }
  }

  // ══ 备份 / 原子写（复用 10-save.js 的原子写与 rev；备份目录/命名按 v2 规范）══
  function uiStorePruneBackups(dir, base) {
    const re = new RegExp('^' + String(base).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.(\\d{8})T(\\d{9})(?:-(\\d+))?\\.json$')
    let names = []
    try { names = nodefs.readdirSync(dir) } catch (_) { return }
    const items = []
    for (const f of names) {
      const m = re.exec(f)
      if (!m) continue
      // 定宽时间戳 + 同毫秒序号：按 (stamp, seq) 排，别用纯字典序
      //   （纯字典序里 "…123-1.json" 会排到 "…123.json" 前面，同毫秒连写时会删错最旧）
      items.push({ file: f, stamp: m[1] + 'T' + m[2], seq: m[3] ? Number(m[3]) : 0 })
    }
    items.sort(function (a, b) {
      if (a.stamp !== b.stamp) return a.stamp < b.stamp ? -1 : 1
      return a.seq - b.seq
    })
    for (let i = 0; i < items.length - UI_STORE_BACKUP_KEEP; i++) {
      try { nodefs.unlinkSync(path.join(dir, items[i].file)) } catch (_) {}
    }
  }

  // 覆盖前备份：<项目目录>/.backup/<base>.<ts>.json，失败不影响保存（少一层后悔药 ≠ 不能存）
  function uiStoreBackupText(projectDir, base, oldText) {
    try {
      const dir = path.join(projectDir, UI_STORE_BACKUP_DIR)
      nodefs.mkdirSync(dir, { recursive: true })
      const stamp = uiStoreStamp()
      let file = path.join(dir, base + '.' + stamp + '.json')
      for (let n = 1; nodefs.existsSync(file) && n < 100; n++) {
        file = path.join(dir, base + '.' + stamp + '-' + n + '.json')
      }
      nodefs.writeFileSync(file, oldText, 'utf8')
      uiStorePruneBackups(dir, base)
    } catch (e) {
      console.error('[collab-canvas] ui-v2 备份失败（不影响保存）:', e && e.message)
    }
  }

  // 写一页：备份旧文本 → tmp+fsync+rename 原子替换 → 返回 rev/文本
  function uiStoreWritePage(projectName, page, oldText) {
    const dir = uiStoreProjectDir(projectName)
    const file = uiStorePageFile(projectName, page.id)
    if (!uiStoreInside(file)) throw new Error('页面路径不合法')
    nodefs.mkdirSync(uiStorePagesDir(projectName), { recursive: true })
    const text = JSON.stringify(page, null, 2)
    if (typeof oldText === 'string') uiStoreBackupText(dir, page.id, oldText)
    uiSaveWriteAtomic(file, text)
    return { file: file, text: text, rev: uiSaveRev(text) }
  }

  // 写 project.json（order / updatedAt 变化都走这里；覆盖前也备份）
  function uiStoreWriteProject(projectName, project, oldText) {
    const dir = uiStoreProjectDir(projectName)
    project.name = projectName
    const text = JSON.stringify(project, null, 2)
    if (typeof oldText === 'string') uiStoreBackupText(dir, 'project', oldText)
    uiSaveWriteAtomic(path.join(dir, 'project.json'), text)
    return { text: text, rev: uiSaveRev(text) }
  }

  // 页面写成功后刷新 project.updatedAt（失败只记日志：页面已经存对了，别因此回滚）
  function uiStoreTouchProject(projectName) {
    try {
      const r = uiStoreLoadProject(projectName)
      if (!r.ok) return
      r.project.updatedAt = uiStoreNow()
      uiStoreWriteProject(projectName, r.project, r.text)
    } catch (e) {
      console.error('[collab-canvas] ui-v2 刷新 project.json 失败（不影响页面保存）:', e && e.message)
    }
  }

  // ══ patch 路径：root.children[2].gap ═════════════════════════════════════
  function uiStoreParsePath(p) {
    if (typeof p !== 'string' || !p.trim()) return { ok: false, error: 'path 必须是非空字符串' }
    const s = p.trim()
    const parts = s.split('.')
    if (parts[0] !== 'root') return { ok: false, error: 'path 必须以 root 开头（例：root.children[2].gap）' }
    const segs = []
    for (const raw of parts) {
      if (!raw) return { ok: false, error: 'path 里有空段：' + p }
      const m = /^([A-Za-z][A-Za-z0-9_]*)((?:\[\d+\])*)$/.exec(raw)
      if (!m) return { ok: false, error: 'path 段不合法："' + raw + '"（只支持 key、children[n]）' }
      const idxs = []
      const re = /\[(\d+)\]/g
      let mm = null
      while ((mm = re.exec(m[2])) !== null) idxs.push(Number(mm[1]))
      segs.push({ key: m[1], idxs: idxs })
    }
    if (segs[0].idxs.length) return { ok: false, error: 'path 必须以 root 开头' }
    return { ok: true, segs: segs }
  }

  function uiStoreApplyOp(page, op) {
    if (!uiStorePlainObject(op)) return uiStoreErr('ops 里每一项都必须是 {path,value} 对象', 'ops')
    if (typeof op.path !== 'string') return uiStoreErr('op.path 必须是字符串', 'ops')
    if (!Object.prototype.hasOwnProperty.call(op, 'value')) return uiStoreErr('op 缺 value 字段（要删除字段请传 null）', op.path)
    const parsed = uiStoreParsePath(op.path)
    if (!parsed.ok) return uiStoreErr(parsed.error, op.path)
    const segs = parsed.segs
    let cur = page.root
    let curPath = 'root'
    for (let i = 1; i < segs.length; i++) {
      const seg = segs[i]
      const last = i === segs.length - 1
      if (seg.key === 'children') {
        if (seg.idxs.length !== 1) return uiStoreErr('只有 children 支持一个下标，且不能连续下标', op.path)
        if (!cur || !Array.isArray(cur.children)) return uiStoreErr('路径不存在：' + curPath + ' 没有 children 数组', op.path)
        const idx = seg.idxs[0]
        if (!Number.isInteger(idx) || idx < 0 || idx >= cur.children.length) {
          return uiStoreErr('children 下标越界：' + idx + '（共 ' + cur.children.length + ' 个）', op.path)
        }
        const childPath = curPath + '.children[' + idx + ']'
        if (last) {
          if (!uiStorePlainObject(op.value)) return uiStoreErr('替换节点时 value 必须是节点对象', curPath + '.children[' + idx + ']')
          cur.children[idx] = op.value
          return { ok: true }
        }
        const child = cur.children[idx]
        if (!uiStorePlainObject(child)) return uiStoreErr('路径不存在：' + childPath + ' 不是对象', op.path)
        cur = child
        curPath = childPath
        continue
      }
      if (seg.key === 'template') {
        if (seg.idxs.length) return uiStoreErr('template 不支持下标', op.path)
        if (!cur || !uiStorePlainObject(cur.template)) return uiStoreErr('路径不存在：' + curPath + ' 没有 template 节点', op.path)
        const tplPath = curPath + '.template'
        if (last) {
          if (!uiStorePlainObject(op.value)) return uiStoreErr('替换 template 时 value 必须是节点对象', tplPath)
          cur.template = op.value
          return { ok: true }
        }
        cur = cur.template
        curPath = tplPath
        continue
      }
      if (!last) return uiStoreErr('路径中间段只能是 children[n] / template（收到 "' + seg.key + '"）', op.path)
      if (seg.idxs.length) return uiStoreErr('字段 "' + seg.key + '" 不支持下标', op.path)
      if (seg.key === 'children') return uiStoreErr('children 不能用整块赋值，请用 children[n]', op.path)
      const p = curPath + '.' + seg.key
      const type = cur && cur.type
      const allowed = uiStoreHas(UI_STORE_UNIVERSAL, seg.key) || uiStoreHas(UI_STORE_FIELDS_BY_TYPE[type], seg.key)
      if (!allowed) return uiStoreErr('控件 ' + String(type) + ' 不支持字段 "' + seg.key + '"', p)
      const vr = uiStoreValidateField(type, seg.key, op.value, p)
      if (!vr.ok) return vr
      if (vr.value === undefined) delete cur[seg.key]
      else cur[seg.key] = vr.value
      return { ok: true }
    }
    // 只有一段：path === 'root' → 整棵节点树替换
    if (!uiStorePlainObject(op.value)) return uiStoreErr('替换 root 时 value 必须是节点对象', 'root')
    page.root = op.value
    return { ok: true }
  }

  // ══ HTTP 路由 ═══════════════════════════════════════════════════════════
  function uiStoreSendErr(res, r) {
    const body = { ok: false, error: r.error || '请求失败' }
    if (r.path) body.path = r.path
    httpError(res, r.status || 500, body)
  }

  async function uiStoreReadBody(req, res) {
    let body = null
    try { body = await httpReadJson(req) } catch (_) {
      httpError(res, 400, { ok: false, error: '请求体不是合法 JSON' })
      return null
    }
    if (!uiStorePlainObject(body)) {
      httpError(res, 400, { ok: false, error: '请求体必须是 JSON 对象' })
      return null
    }
    return body
  }

  function uiStoreSendDownload(res, filename, mime, text) {
    const ascii = String(filename).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
    res.writeHead(200, {
      'Content-Type': mime + '; charset=utf-8',
      'Content-Disposition': 'attachment; filename="' + ascii + '"; filename*=UTF-8\'\'' + encodeURIComponent(filename),
    })
    res.end(text)
  }

  function uiStoreProjectRow(projectName) {
    const r = uiStoreLoadProject(projectName)
    if (!r.ok) return null
    return {
      id: r.project.id,
      name: projectName,
      size: r.project.size,
      platform: r.project.platform,
      pages: uiStoreOrderedIds(projectName, r.project).length,
      updatedAt: r.project.updatedAt,
    }
  }

  // ══ 补功能：项目重命名 / 项目删除（回收站）/ 页面复制 ═══════════════════
  //   2026-11-26 补的三件小功能，全部复用上面的校验 / 原子写 / 备份三件套
  //   （旧接口一个字节没动，纯追加）：
  //     · rename  改目录名 + 同步 project.json.name（规范：项目名 = 目录名，两处必须一致）
  //     · delete  整目录移进 ui-projects/.trash/<项目名>.<YYYYMMDD-HHmmss>/（不硬删）
  //     · copy    深拷贝页面 JSON → 新 id / 新名字 / 新时间，order 插在原页后面
  const UI_STORE_TRASH_DIR = '.trash'

  // 回收站目录名里的时间戳：YYYYMMDD-HHmmss（定宽 → 字典序 = 时间序）
  function uiStoreTrashStamp() {
    const d = new Date()
    return '' + d.getFullYear() + uiStorePad(d.getMonth() + 1) + uiStorePad(d.getDate())
      + '-' + uiStorePad(d.getHours()) + uiStorePad(d.getMinutes()) + uiStorePad(d.getSeconds())
  }

  // 复制页的默认名：<原名> 副本；重名再加 2/3…（页名上限 80：原名太长先截原名，
  //   别让「复制」造出一个自己都不合法的页名）
  function uiStoreCopyName(base, names) {
    const src = String(base == null ? '' : base).trim() || '页面'
    for (let n = 0; n < 1000; n++) {
      const suffix = n === 0 ? ' 副本' : ' 副本 ' + (n + 1)
      let head = src
      if (head.length > UI_STORE_NAME_MAX - suffix.length) {
        head = head.slice(0, Math.max(1, UI_STORE_NAME_MAX - suffix.length))
      }
      // 截断别切在代理对中间：留半个 UTF-16 代理项 = 坏名字
      if (head.length && /[\uD800-\uDBFF]/.test(head.charAt(head.length - 1))) head = head.slice(0, -1)
      head = head.replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
      const cand = head + suffix
      if (names.indexOf(cand) < 0 && !uiStorePageNameError(cand)) return cand
    }
    return '页面 副本 ' + uiStoreBase36(4)
  }

  // ══ 补功能的实现（路由与 ui_* 工具共用同一份，避免两套逻辑各说各话）════════
  //   这 5 个函数由 /project/rename、/project/delete、/page/rename、/page/delete、
  //   /page/duplicate 路由和对应的 ui_* 工具共同调用；语义 / 错误 status / 落盘顺序
  //   都保持原来的内联实现不变（回包仍由路由自己拼，字段与以前逐字一致）。

  // 项目改名（/project/rename 与 ui_project_rename 工具共用）：
  //   先校验（新名合法、目标目录没被占）再动盘；目录改名成功后 project.json 写失败
  //   → 把目录名改回去，绝不留下「名字对不上」的项目。
  //   重名 409 / 非法名 400 / 项目不存在 404 / 改成同名 = 无操作（不写盘、不留备份）。
  function uiStoreRenameProject(project, name) {
    const pr = uiStoreLoadProject(project)
    if (!pr.ok) return pr
    if (typeof name !== 'string') {
      return { ok: false, status: 400, error: '缺 name 字段（应为新项目名，字符串）' }
    }
    const next = name.trim()
    const badName = uiProjectNameError(next)
    if (badName) return { ok: false, status: 400, error: badName }
    if (next === project) {
      // 改成同名 = 无操作：不写盘也不留备份（「点保存但没改」不该产生副作用）
      return { ok: true, project: next, projectMeta: pr.project, rev: uiSaveRev(pr.text) }
    }
    const oldDir = pr.dir
    const newDir = path.join(uiStoreRoot(), next)
    if (!uiStoreInside(newDir)) return { ok: false, status: 400, error: '项目路径不合法' }
    // Windows 大小写不敏感：只改大小写时 newDir 看起来「已存在」，要放行
    const sameDir = path.resolve(oldDir).toLowerCase() === path.resolve(newDir).toLowerCase()
    if (!sameDir && nodefs.existsSync(newDir)) return { ok: false, status: 409, error: '项目已存在' }
    nodefs.renameSync(oldDir, newDir)
    try {
      pr.project.name = next
      pr.project.updatedAt = uiStoreNow()
      const w = uiStoreWriteProject(next, pr.project, pr.text)
      return { ok: true, project: next, projectMeta: pr.project, rev: w.rev }
    } catch (e) {
      // 目录名改了、project.json 没写成 → 目录名改回去（旧内容还在，项目仍是可用的）
      try { if (!nodefs.existsSync(oldDir) && nodefs.existsSync(newDir)) nodefs.renameSync(newDir, oldDir) } catch (_) {}
      throw e
    }
  }

  // 项目删除（/project/delete 与 ui_project_delete 工具共用）：
  //   不硬删：整目录移进 ui-projects/.trash/<项目名>.<YYYYMMDD-HHmmss>[-n]/（同一秒删同名项目也不互相覆盖）。
  //   /projects 只扫一级目录且跳过 . 开头的名字 → .trash 永远不会被当成项目（旧逻辑 ✓）。
  function uiStoreDeleteProject(project) {
    // 空 / 缺 project 一律 400：不猜「默认项目」这种目标（删错比报错糟）
    if (typeof project !== 'string' || !project.trim()) {
      return { ok: false, status: 400, error: '缺 project 字段（应为项目名；空值 / 默认项目不可删除）' }
    }
    const pr = uiStoreLoadProject(project)
    if (!pr.ok) return pr
    const trashRoot = path.join(uiStoreRoot(), UI_STORE_TRASH_DIR)
    nodefs.mkdirSync(trashRoot, { recursive: true })
    const stamp = uiStoreTrashStamp()
    let target = path.join(trashRoot, project + '.' + stamp)
    for (let n = 2; nodefs.existsSync(target) && n < 100; n++) {
      target = path.join(trashRoot, project + '.' + stamp + '-' + n)
    }
    if (!uiStoreInside(target)) return { ok: false, status: 400, error: '回收站路径不合法' }
    if (nodefs.existsSync(target)) {
      return { ok: false, status: 500, error: '回收站里同名目录过多，未能移入（项目未动）' }
    }
    nodefs.renameSync(pr.dir, target)
    // 给人看的相对路径（工作区视角，正斜杠）：ui-projects/.trash/<项目名>.<时间戳>
    const rel = path.relative(path.dirname(path.resolve(uiStoreRoot())), target).split(path.sep).join('/')
    return { ok: true, project: project, trashedTo: rel }
  }

  // 页面改名（/page/rename 与 ui_page_rename 工具共用）：
  //   同项目内重名 409；只改 name / updatedAt，页面内容与 order 不动。
  function uiStoreRenamePage(project, id, name) {
    const pr = uiStoreLoadProject(project)
    if (!pr.ok) return pr
    const r = uiStoreReadPageAt(project, id)
    if (!r.ok) return r
    const badName = uiStorePageNameError(name)
    if (badName) return { ok: false, status: 400, error: badName, path: 'name' }
    const next = name.trim()
    if (next !== r.page.name) {
      const names = uiStorePageNames(project, pr.project)
      if (names.indexOf(next) >= 0) return { ok: false, status: 409, error: '页面名称已存在' }
    }
    r.page.name = next
    r.page.updatedAt = uiStoreNow()
    const v = uiStoreValidatePage(r.page)
    if (!v.ok) return { ok: false, status: 400, error: v.error, path: v.path }
    const w = uiStoreWritePage(project, r.page, r.text)
    uiStoreTouchProject(project)
    return { ok: true, id: r.page.id, name: r.page.name, page: r.page, rev: w.rev, updatedAt: r.page.updatedAt }
  }

  // 页面删除（/page/delete 与 ui_page_delete 工具共用）：
  //   删除前留一份 .backup 备份（误删能捞回来）→ 删文件 → 从 order 移除并写回 project.json。
  function uiStoreDeletePage(project, id) {
    const pr = uiStoreLoadProject(project)
    if (!pr.ok) return pr
    const r = uiStoreReadPageAt(project, id)
    if (!r.ok) return r
    // 删除前也留一份备份（误删能捞回来）
    uiStoreBackupText(pr.dir, r.page.id, r.text)
    nodefs.unlinkSync(r.file)
    let projectRev = ''
    try {
      pr.project.order = pr.project.order.filter(function (pid) { return pid !== r.page.id })
      pr.project.updatedAt = uiStoreNow()
      projectRev = uiStoreWriteProject(project, pr.project, pr.text).rev
    } catch (e) {
      console.error('[collab-canvas] ui-v2 删除后写 project.json 失败（文件已删，order 里会残留一条无效 id）:', e && e.message)
    }
    return {
      ok: true,
      id: r.page.id,
      name: r.page.name,
      deleted: true,
      rev: projectRev || null,
      updatedAt: pr.project.updatedAt,
    }
  }

  // 页面复制（/page/duplicate 与 ui_page_duplicate 工具共用）：
  //   新 id（p- + 8 位 base36）/ 默认名 <原名> 副本 / createdAt = updatedAt = 现在；
  //   内容走 JSON 深拷贝，之后改副本不影响原件；写盘前过严格 schema 校验。
  //   orderIndex = 副本在写完后 order 里的位置（紧插在原页后面）。
  function uiStoreDuplicatePage(project, id, name) {
    const pr = uiStoreLoadProject(project)
    if (!pr.ok) return pr
    const r = uiStoreReadPageAt(project, id)
    if (!r.ok) return r
    const projectName = project
    const names = uiStorePageNames(projectName, pr.project)
    let next = ''
    if (name !== undefined && name !== null) {
      next = typeof name === 'string' ? name.trim() : ''
      const badName = uiStorePageNameError(next)
      if (badName) return { ok: false, status: 400, error: badName, path: 'name' }
      if (names.indexOf(next) >= 0) return { ok: false, status: 409, error: '页面名称已存在' }
    } else {
      next = uiStoreCopyName(r.page.name, names)
    }
    const existing = new Set(uiStorePageIds(projectName))
    let newId = ''
    for (let n = 0; n < 100; n++) {
      const cand = 'p-' + uiStoreBase36(8)
      if (!existing.has(cand)) { newId = cand; break }
    }
    if (!newId) throw new Error('生成页面 id 失败（重试 100 次仍冲突）')
    // 目标位置要用**写新页之前**的清单算（写完新页它会自己出现在末尾）
    const before = uiStoreOrderedIds(projectName, pr.project)
    const at = before.indexOf(r.page.id)
    const insertAt = at < 0 ? before.length : at + 1
    const now = uiStoreNow()
    const copy = JSON.parse(JSON.stringify(r.page))   // 深拷贝：之后改副本不影响原件
    copy.id = newId
    copy.name = next
    copy.createdAt = now
    copy.updatedAt = now
    const v = uiStoreValidatePage(copy)               // 写盘前严格校验（与 replace 同一条路）
    if (!v.ok) return { ok: false, status: 400, error: v.error, path: v.path }
    const w = uiStoreWritePage(projectName, copy, null)   // 新文件，没有旧内容可备份
    try {
      const order = before.slice()
      order.splice(insertAt, 0, newId)
      pr.project.order = order
      pr.project.updatedAt = uiStoreNow()
      uiStoreWriteProject(projectName, pr.project, pr.text)
    } catch (e) {
      // project.json 没写成 → 把刚写的新页删掉，别留下「清单里没有、文件却在」的孤儿页
      try { nodefs.unlinkSync(w.file) } catch (_) {}
      throw e
    }
    return { ok: true, page: copy, rev: w.rev, orderIndex: insertAt }
  }

  function initUiStoreHttp(ctx, webServer) {
    function reg(suffix, method, fn) {
      ctx.effect(() => webServer.register({ kind: 'exact', path: UI_STORE_BASE + suffix, handler: async (req, res) => {
        try {
          if (req.method !== method) { httpError(res, 405, { ok: false, error: '只收 ' + method }); return }
          await fn(req, res)
        } catch (e) {
          httpError(res, 500, { ok: false, error: (e && e.message) || String(e) })
        }
      }}))
    }

    // ── 探活：客户端判断宿主是否已升级到 v2（不改任何状态）──
    reg('/ping', 'GET', async (req, res) => {
      httpJson(res, { ok: true, version: UI_STORE_VERSION })
    })

    // ── GET /watch?project=&page= → 轻量版本指纹（面板自动刷新轮询用）──
    //   别的会话用 ui_* 工具改了设计稿 → 面板靠它发现"文件变了"并静默重拉。
    //   · projectRev = project.json 的 mtimeMs+size
    //   · pagesRev   = 所有 pages/*.json 的 id+mtimeMs+size（排序固定）
    //   · pageRev    = 指定页的 mtimeMs+size；页不存在 → null（不是错误）
    //   · order      = project.json 里的页面顺序；ids = pages 目录里实际存在的页
    //   全部只 statSync，不读页内容；只读不写（不产生 .backup / 不改 updatedAt）。
    //   缺 project → 400；项目不存在 → 404。
    reg('/watch', 'GET', async (req, res) => {
      const url = new URL(req.url, 'http://x')
      const projectName = url.searchParams.get('project')
      if (!projectName) {
        httpError(res, 400, { ok: false, error: '缺 project 查询参数（应为项目名）' }); return
      }
      const pr = uiStoreLoadProject(projectName)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      const ids = uiStorePageIds(projectName)
      const pageParam = url.searchParams.get('page')
      let pageRev = null
      if (pageParam) {
        const pageId = uiStoreResolvePageParam(projectName, pageParam)
        if (pageId) pageRev = uiStoreStatRev(uiStorePageFile(projectName, pageId))
      }
      httpJson(res, {
        ok: true,
        project: projectName,
        projectRev: uiStoreStatRev(pr.file),
        pagesRev: uiStorePagesRev(projectName, ids),
        pageRev: pageRev,
        order: pr.project.order.slice(),
        ids: ids,
      })
    })

    // ── GET /projects → [{id,name,size,platform,pages,updatedAt}] ──
    //   只扫 <root>/ui-projects 下的一级目录；坏项目跳过（列表不该因为一个坏目录整页 500）
    reg('/projects', 'GET', async (req, res) => {
      const root = uiStoreRoot()
      try { nodefs.mkdirSync(root, { recursive: true }) } catch (_) {}
      let entries = []
      try { entries = nodefs.readdirSync(root, { withFileTypes: true }) } catch (_) { entries = [] }
      const out = []
      for (const ent of entries) {
        if (!ent.isDirectory()) continue
        const name = ent.name
        if (name.charAt(0) === '.') continue
        if (uiProjectNameError(name)) continue
        const row = uiStoreProjectRow(name)
        if (!row) continue
        out.push(row)
      }
      out.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0 })
      httpJson(res, { ok: true, projects: out })
    })

    // ── POST /project {name,size?,platform?} → 建目录 + project.json（不建页面）──
    reg('/project', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      if (typeof body.name !== 'string') { httpError(res, 400, { ok: false, error: '缺 name 字段（应为字符串）' }); return }
      const name = body.name.trim()
      const badName = uiProjectNameError(name)
      if (badName) { httpError(res, 400, { ok: false, error: badName }); return }
      const size = (body.size === undefined) ? UI_STORE_DEFAULT_SIZE.slice() : body.size
      if (!uiStoreSizeOk(size)) { httpError(res, 400, { ok: false, error: 'size 必须是 [宽, 高] 两个 8–4000 的整数' }); return }
      const platform = (body.platform === undefined) ? 'web' : body.platform
      if (UI_STORE_PLATFORMS.indexOf(platform) < 0) {
        httpError(res, 400, { ok: false, error: 'platform 必须是 web / ios / android' }); return
      }
      const dir = path.join(uiStoreRoot(), name)
      if (!uiStoreInside(dir)) { httpError(res, 400, { ok: false, error: '项目路径不合法' }); return }
      if (nodefs.existsSync(dir)) { httpError(res, 409, { ok: false, error: '项目已存在' }); return }
      const now = uiStoreNow()
      const project = {
        version: UI_STORE_VERSION,
        id: 'pj-' + uiStoreBase36(8),
        name: name,
        size: size,
        platform: platform,
        createdAt: now,
        updatedAt: now,
        order: [],
      }
      try {
        nodefs.mkdirSync(uiStoreRoot(), { recursive: true })
        nodefs.mkdirSync(dir)
      } catch (e) {
        if (e && e.code === 'EEXIST') { httpError(res, 409, { ok: false, error: '项目已存在' }); return }
        throw e
      }
      let projectRev = ''
      try {
        nodefs.mkdirSync(path.join(dir, 'pages'))
        projectRev = uiStoreWriteProject(name, project, null).rev
      } catch (e) {
        // 建一半失败 → 清掉目录，别留下"以后一直 409 说已存在"的死项目
        try { nodefs.rmSync(dir, { recursive: true, force: true }) } catch (_) {}
        throw e
      }
      httpJson(res, { ok: true, project: project, rev: projectRev, updatedAt: project.updatedAt })
    })

    // ── POST /pages {project} → 页面清单（按 order；缺 id 的排最后）──
    reg('/pages', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const pr = uiStoreLoadProject(body.project)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      const pages = []
      for (const id of uiStoreOrderedIds(body.project, pr.project)) {
        const row = uiStorePageSummary(body.project, id)
        if (row) pages.push(row)
      }
      httpJson(res, { ok: true, project: body.project, pages: pages })
    })

    // ── POST /page/get {project,id} → 整页 JSON ──
    reg('/page/get', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const pr = uiStoreLoadProject(body.project)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      const r = uiStoreReadPageAt(body.project, body.id)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      httpJson(res, { ok: true, page: r.page, rev: r.rev })
    })

    // ── POST /page/create {project,name?,size?} → 新页（空白 root）──
    reg('/page/create', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const pr = uiStoreLoadProject(body.project)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      const projectName = body.project
      const names = uiStorePageNames(projectName, pr.project)
      let name = ''
      if (body.name !== undefined && body.name !== null) {
        name = typeof body.name === 'string' ? body.name.trim() : ''
        const badName = uiStorePageNameError(name)
        if (badName) { httpError(res, 400, { ok: false, error: badName }); return }
        if (names.indexOf(name) >= 0) { httpError(res, 409, { ok: false, error: '页面名称已存在' }); return }
      } else {
        for (let n = 1; n < 100000; n++) {
          const cand = '页面 ' + n
          if (names.indexOf(cand) < 0) { name = cand; break }
        }
        if (!name) name = '页面'
      }
      let size = null
      if (body.size !== undefined && body.size !== null) {
        if (!uiStoreSizeOk(body.size)) { httpError(res, 400, { ok: false, error: 'size 必须是 [宽, 高] 两个 8–4000 的整数' }); return }
        size = body.size.slice()
      }
      const existing = new Set(uiStorePageIds(projectName))
      let id = ''
      for (let n = 0; n < 100; n++) {
        const cand = 'p-' + uiStoreBase36(8)
        if (!existing.has(cand)) { id = cand; break }
      }
      if (!id) throw new Error('生成页面 id 失败（重试 100 次仍冲突）')
      const now = uiStoreNow()
      const page = {
        version: UI_STORE_VERSION,
        id: id,
        name: name,
        size: size,
        platform: null,
        paper: 'light',
        notes: [],
        root: {
          type: 'col',
          id: 'root',
          pad: 20,
          gap: 12,
          children: [
            { type: 'text', id: 't1', text: '新页面', role: 'body' },
            { type: 'button', id: 'btn1', text: '按钮', variant: 'primary', full: true },
          ],
        },
        createdAt: now,
        updatedAt: now,
      }
      const v = uiStoreValidatePage(page)
      if (!v.ok) { uiStoreSendErr(res, { status: 400, error: v.error, path: v.path }); return }
      const w = uiStoreWritePage(projectName, page, null)
      // 页面写成功后再改 order（失败只记日志：页面文件已经在，order 缺了也只是排最后）
      try {
        pr.project.order.push(id)
        pr.project.updatedAt = uiStoreNow()
        uiStoreWriteProject(projectName, pr.project, pr.text)
      } catch (e) {
        console.error('[collab-canvas] ui-v2 建页后写 project.json 失败（页面已存在，order 缺项会排最后）:', e && e.message)
      }
      httpJson(res, { ok: true, page: page, rev: w.rev, updatedAt: page.updatedAt })
    })

    // ── POST /page/patch {project,id,ops:[{path,value}],baseRev?} ──
    reg('/page/patch', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const pr = uiStoreLoadProject(body.project)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      const r = uiStoreReadPageAt(body.project, body.id)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      if (body.baseRev !== undefined && body.baseRev !== null && String(body.baseRev) !== '') {
        if (String(body.baseRev) !== r.rev) {
          httpError(res, 409, {
            ok: false, code: 'conflict', error: '页面已被修改（baseRev 与磁盘不一致，本次未写入）',
            current: { rev: r.rev, updatedAt: r.page.updatedAt },
          })
          return
        }
      }
      if (!Array.isArray(body.ops)) { httpError(res, 400, { ok: false, error: '缺 ops 字段（应为数组 [{path,value}]）' }); return }
      const page = r.page
      for (let i = 0; i < body.ops.length; i++) {
        const applied = uiStoreApplyOp(page, body.ops[i])
        if (!applied.ok) {
          uiStoreSendErr(res, { status: 400, error: 'ops[' + i + '] ' + applied.error, path: applied.path })
          return
        }
      }
      page.updatedAt = uiStoreNow()
      const v = uiStoreValidatePage(page)
      if (!v.ok) { uiStoreSendErr(res, { status: 400, error: v.error, path: v.path }); return }
      const w = uiStoreWritePage(body.project, page, r.text)
      uiStoreTouchProject(body.project)
      httpJson(res, { ok: true, id: page.id, page: page, rev: w.rev, updatedAt: page.updatedAt })
    })

    // ── POST /page/replace {project,id,spec,baseRev?} ──
    reg('/page/replace', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const pr = uiStoreLoadProject(body.project)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      const r = uiStoreReadPageAt(body.project, body.id)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      if (body.baseRev !== undefined && body.baseRev !== null && String(body.baseRev) !== '') {
        if (String(body.baseRev) !== r.rev) {
          httpError(res, 409, {
            ok: false, code: 'conflict', error: '页面已被修改（baseRev 与磁盘不一致，本次未写入）',
            current: { rev: r.rev, updatedAt: r.page.updatedAt },
          })
          return
        }
      }
      const spec = body.spec
      if (!uiStorePlainObject(spec)) { httpError(res, 400, { ok: false, error: '缺 spec 字段（应为页面 JSON 对象）' }); return }
      const specOk = {
        version: 1, id: 1, name: 1, size: 1, platform: 1, paper: 1,
        notes: 1, root: 1, createdAt: 1, updatedAt: 1,
        // ★ v8（docs/UI-V2-FIELDS-V8.md §2）：整页替换要能带上页级初始状态
        state: 1,
      }
      for (const key of Object.keys(spec)) {
        if (!uiStoreHas(specOk, key)) { httpError(res, 400, { ok: false, error: 'spec 里有未知页面字段 "' + key + '"', path: key }); return }
      }
      if (spec.version !== undefined && spec.version !== UI_STORE_VERSION) {
        httpError(res, 400, { ok: false, error: 'spec.version 必须是 2', path: 'version' }); return
      }
      if (spec.id !== undefined && spec.id !== r.page.id) {
        httpError(res, 400, { ok: false, error: 'spec.id 与路由 id 不一致（id 不可改）', path: 'id' }); return
      }
      const name = (spec.name === undefined) ? r.page.name : spec.name
      const badName = uiStorePageNameError(name)
      if (badName) { httpError(res, 400, { ok: false, error: badName, path: 'name' }); return }
      const names = uiStorePageNames(body.project, pr.project)
      // 名字没变时允许；变重了才 409
      if (name !== r.page.name && names.indexOf(name) >= 0) {
        httpError(res, 409, { ok: false, error: '页面名称已存在' }); return
      }
      const page = {
        version: UI_STORE_VERSION,
        id: r.page.id,
        name: name,
        size: (spec.size === undefined) ? null : spec.size,
        platform: (spec.platform === undefined) ? null : spec.platform,
        paper: (spec.paper === undefined) ? 'light' : spec.paper,
        notes: (spec.notes === undefined) ? [] : spec.notes,
        root: spec.root,
        createdAt: r.page.createdAt,
        updatedAt: uiStoreNow(),
      }
      // ★ v8（契约 §2）：spec 带了 state 就原样带进来（没带就不凭空补，老页面字节不变）
      if (spec.state !== undefined) page.state = spec.state
      const v = uiStoreValidatePage(page)
      if (!v.ok) { uiStoreSendErr(res, { status: 400, error: v.error, path: v.path }); return }
      const w = uiStoreWritePage(body.project, page, r.text)
      uiStoreTouchProject(body.project)
      httpJson(res, { ok: true, id: page.id, page: page, rev: w.rev, updatedAt: page.updatedAt })
    })

    // ── POST /page/rename {project,id,name} ──
    reg('/page/rename', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const r = uiStoreRenamePage(body.project, body.id, body.name)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      httpJson(res, { ok: true, id: r.id, name: r.name, page: r.page, rev: r.rev, updatedAt: r.updatedAt })
    })

    // ── POST /page/delete {project,id} → 删文件 + 从 order 移除 ──
    reg('/page/delete', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const r = uiStoreDeletePage(body.project, body.id)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      httpJson(res, { ok: true, id: r.id, deleted: true, rev: r.rev, updatedAt: r.updatedAt })
    })

    // ── POST /page/reorder {project,order:[id…]} ──
    reg('/page/reorder', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const pr = uiStoreLoadProject(body.project)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      if (!Array.isArray(body.order)) { httpError(res, 400, { ok: false, error: '缺 order 字段（应为页面 id 数组）' }); return }
      const existing = new Set(uiStorePageIds(body.project))
      const seen = new Set()
      const order = []
      for (const id of body.order) {
        if (typeof id !== 'string' || !uiStorePageIdOk(id)) {
          httpError(res, 400, { ok: false, error: 'order 里有不合法的页面 id', path: 'order' }); return
        }
        if (!existing.has(id)) { httpError(res, 400, { ok: false, error: 'order 里的页面不存在：' + id, path: 'order' }); return }
        if (seen.has(id)) { httpError(res, 400, { ok: false, error: 'order 里有重复的页面 id：' + id, path: 'order' }); return }
        seen.add(id)
        order.push(id)
      }
      // 没列出来的页排最后（按 id 字典序）—— 与 /pages 的读法保持同一规则
      const rest = Array.from(existing).filter(function (id) { return !seen.has(id) }).sort()
      pr.project.order = order.concat(rest)
      pr.project.updatedAt = uiStoreNow()
      const pw = uiStoreWriteProject(body.project, pr.project, pr.text)
      httpJson(res, { ok: true, order: pr.project.order.slice(), rev: pw.rev, updatedAt: pr.project.updatedAt })
    })

    // ── GET /export?project=&format=json|html[&id=] ──
    reg('/export', 'GET', async (req, res) => {
      const url = new URL(req.url, 'http://x')
      const projectName = url.searchParams.get('project')
      const format = url.searchParams.get('format') || 'json'
      if (format !== 'json' && format !== 'html') {
        httpError(res, 400, { ok: false, error: 'format 只能是 json / html（v2 不导出 md）' }); return
      }
      const pr = uiStoreLoadProject(projectName)
      if (!pr.ok) { uiStoreSendErr(res, pr); return }
      let ids = uiStoreOrderedIds(projectName, pr.project)
      const one = url.searchParams.get('id')
      if (one !== null && one !== '') {
        if (!uiStorePageIdOk(one)) { httpError(res, 400, { ok: false, error: '页面 id 不合法' }); return }
        if (ids.indexOf(one) < 0) { httpError(res, 404, { ok: false, error: '页面不存在' }); return }
        ids = [one]
      }
      const pages = []
      for (const id of ids) {
        const r = uiStoreReadPageAt(projectName, id)
        if (!r.ok) { uiStoreSendErr(res, r); return }
        pages.push(r.page)
      }
      if (format === 'json') {
        const bundle = { version: UI_STORE_VERSION, project: pr.project, pages: pages }
        uiStoreSendDownload(res, 'ui-' + projectName + '.json', 'application/json', JSON.stringify(bundle, null, 2))
        return
      }
      // html：宿主不能 require 浏览器渲染器（lib/ui/ui-canvas.js 是浏览器侧文件），
      //   所以本期**不伪造 HTML**：回 JSON 信封 + 每页 spec，由客户端拿
      //   __ccvUi.renderScreen / exportHtml 渲染。html 字段固定 null 占位，
      //   以后宿主能做 SSG 时再填（结构不变，客户端不用改协议）。
      const pagesOut = pages.map(function (page) {
        return {
          id: page.id,
          name: page.name,
          size: page.size === null ? pr.project.size.slice() : page.size.slice(),
          paper: page.paper,
          html: null,
          spec: page,
        }
      })
      httpJson(res, {
        ok: true,
        format: 'html',
        project: { name: projectName, size: pr.project.size.slice(), platform: pr.project.platform },
        pages: pagesOut,
      })
    })

    // ══ 补功能：项目重命名 / 项目删除（回收站）/ 页面复制 ═════════════════
    // ── POST /project/rename {project,name} → 改目录名 + project.json.name ──
    //   逻辑在 uiStoreRenameProject（ui_project_rename 工具共用同一份）：
    //   先校验再动盘；目录改名后 project.json 写失败 → 目录名改回去，绝不留下「名字对不上」的项目。
    //   重名 409 / 非法名 400 / 项目不存在 404 / 改成同名 = 无操作（不写盘、不留备份）。
    reg('/project/rename', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const r = uiStoreRenameProject(body.project, body.name)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      httpJson(res, { ok: true, project: r.project, projectMeta: r.projectMeta, rev: r.rev })
    })

    // ── POST /project/delete {project} → 不硬删：整目录移进 ui-projects/.trash/ ──
    //   逻辑在 uiStoreDeleteProject（ui_project_delete 工具共用同一份）：
    //   回收站路径 .trash/<项目名>.<YYYYMMDD-HHmmss>[-2]/（同一秒删同名项目也不互相覆盖）。
    //   /projects 只扫一级目录且跳过 . 开头的名字 → .trash 永远不会被当成项目（旧逻辑 ✓）。
    reg('/project/delete', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const r = uiStoreDeleteProject(body.project)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      httpJson(res, { ok: true, project: r.project, trashedTo: r.trashedTo })
    })

    // ── POST /page/duplicate {project,id,name?} → 深拷贝页面，插在原页后面 ──
    //   逻辑在 uiStoreDuplicatePage（ui_page_duplicate 工具共用同一份）：
    //   新 id（p- + 8 位 base36）/ 默认名 <原名> 副本 / createdAt = updatedAt = 现在；
    //   内容走 JSON 深拷贝，之后改副本不影响原件；写盘前过严格 schema 校验。
    reg('/page/duplicate', 'POST', async (req, res) => {
      const body = await uiStoreReadBody(req, res)
      if (!body) return
      const r = uiStoreDuplicatePage(body.project, body.id, body.name)
      if (!r.ok) { uiStoreSendErr(res, r); return }
      httpJson(res, { ok: true, page: r.page, rev: r.rev })
    })
  }
