  // ── UI 话布 v2 · 模型可见工具（ui_*，2026-12-02）────────────────────────
  //   为什么有这一层：数据层（40-store.js）只挂了 HTTP 路由（给浏览器面板用），
  //   别的会话里的 AI 根本**看不到**「UI 话布」这个能力。这里把同一套 store 函数
  //   包装成 16 个工具（10 个基础 + 5 个项目/页面管理：改名 / 删除 / 复制
  //   + 1 个 ui_help 能力自查：字段/动作/状态/错误码都从宿主真实表生成），
  //   让 AI 能直接生成/修改设计稿数据，也能自己查清能写什么。
  //
  //   铁律：
  //     · 校验/读写**全部复用 40-store.js 的现成函数**（uiStoreValidatePage /
  //       uiStoreValidateNode / uiStoreValidateField / uiStoreGenNodeId /
  //       uiStoreLoadProject / uiStorePageNameError / uiStoreInside …），绝不另写一套
  //     · 写页面/项目一律走 uiStoreWritePage / uiStoreWriteProject（内部就是
  //       10-save.js 的 uiSaveWriteAtomic + .backup 轮转，写前备份保留 5 份）
  //     · 每个工具返回 JSON 字符串；失败统一 { ok:false, error:{ code, message } }，
  //       execute **绝不抛异常**（模型调用失败不该炸掉整轮）
  //     · 不注册任何 HTTP 路由；不引用文档侧任何符号（解耦守卫会盯着）
  //   工具只在 UI 话布自己的模块作用域里调 uiStore*（构建时同目录文件拼成一个闭包）。

  // 页面允许的顶层字段（与 40-store 的严格校验同一份口径；写 spec 前先挡一道）
  const UI_TOOL_PAGE_KEYS = {
    version: 1, id: 1, name: 1, size: 1, platform: 1, paper: 1,
    notes: 1, root: 1, state: 1, createdAt: 1, updatedAt: 1,
  }
  const UI_TOOL_EXPORT_DIR = 'exports'
  const UI_TOOL_ADD_MAX = 200        // 一次最多加多少个节点（再多分批写，面板撤销更稳）

  // ── 统一返回 / 错误 ────────────────────────────────────────────────────
  function uiToolFail(code, message, extra) {
    const out = { ok: false, error: { code: code, message: message } }
    if (extra) {
      for (const k of Object.keys(extra)) {
        if (k !== 'ok' && k !== 'error' && extra[k] !== undefined) out[k] = extra[k]
      }
    }
    return out
  }
  // 40-store 的错误对象是 {status, error, path} → 转成工具统一错误
  //   conflictCode：409 用哪个工具错误码（改名撞名用 E_EXISTS；其余沿用 E_CONFLICT）
  function uiToolStoreFail(r, conflictCode) {
    const status = r && r.status
    const code = status === 404 ? 'E_NOT_FOUND'
      : status === 409 ? (conflictCode || 'E_CONFLICT')
        : status === 400 ? 'E_BAD_ARGS' : 'E_STORE'
    return uiToolFail(code, String((r && r.error) || '操作失败'), (r && r.path) ? { path: r.path } : null)
  }
  // 每个 execute 都套这一层：把「意外抛异常」也变成一条正常错误结果
  function uiToolWrap(fn) {
    return async function (args) {
      try {
        return JSON.stringify(await fn(args || {}))
      } catch (e) {
        return JSON.stringify(uiToolFail('E_IO', '操作失败：' + ((e && e.message) || String(e))))
      }
    }
  }
  function uiToolRender(_args, v) { return [{ type: 'text', text: v }] }
  const UI_TOOL_OUTPUT = { schema: { type: 'string' }, render: uiToolRender }
  // 🔴 DSH 工具层传给 execute 的 args 是**深冻结**的（Object.freeze）。
  //   而 40-store 的严格校验会给缺 id 的节点补 id（`node.id = …`，就地赋值）→
  //   直接把 args 里的对象交给校验层会抛 TypeError:
  //   "Cannot add property id, object is not extensible"（2026-12-04 主人实测：
  //   ui_nodes_add / ui_page_write 全部 E_IO，读操作正常）。
  //   所以凡是会被校验/写入层"补字段"的入参，一律先深拷贝成可写副本。
  function uiToolClone(v) {
    if (v === undefined || v === null) return v
    if (typeof v !== 'object') return v
    try { return JSON.parse(JSON.stringify(v)) } catch (_) { return v }
  }
  function uiToolStr(args, key) {
    const v = args ? args[key] : undefined
    return typeof v === 'string' ? v.trim() : ''
  }
  // DSH 工具参数 type:'json' 允许模型把 JSON 当**字符串**传（2026-12-05 主人实测：
  //   ui_page_write 收到字符串 spec 时直接误报 E_BAD_ARGS，真对象才通过）。
  //   · 非字符串（对象/数组/null/数字…）原样返回，交给调用方自己的类型校验
  //   · 字符串能 JSON.parse → 用解析结果；解析失败 → undefined（调用方据此报「不是合法 JSON」）
  function uiToolParseJson(v) {
    if (typeof v !== 'string') return v
    const s = v.trim()
    if (!s) return undefined
    try { return JSON.parse(s) } catch (_) { return undefined }
  }
  // 节点树统计（children 与 list 的 template 都算，与 40-store 校验口径一致）
  function uiToolCountNodes(n) {
    if (!uiStorePlainObject(n)) return 0
    let c = 1
    if (Array.isArray(n.children)) {
      for (const ch of n.children) c += uiToolCountNodes(ch)
    }
    if (uiStorePlainObject(n.template)) c += uiToolCountNodes(n.template)
    return c
  }
  // 按路径找容器节点：语法完全交给 40-store 的 uiStoreParsePath（不另写一套）
  function uiToolResolveNode(page, p) {
    const parsed = uiStoreParsePath(p)
    if (!parsed.ok) return { ok: false, error: parsed.error, path: p }
    const segs = parsed.segs
    let cur = page.root
    let curPath = 'root'
    for (let i = 1; i < segs.length; i++) {
      const seg = segs[i]
      if (seg.key === 'children') {
        if (seg.idxs.length !== 1) return { ok: false, error: '只有 children 支持一个下标，且不能连续下标', path: p }
        if (!uiStorePlainObject(cur) || !Array.isArray(cur.children)) {
          return { ok: false, error: '路径不存在：' + curPath + ' 没有 children 数组', path: p }
        }
        const idx = seg.idxs[0]
        if (!Number.isInteger(idx) || idx < 0 || idx >= cur.children.length) {
          return { ok: false, error: 'children 下标越界：' + idx + '（共 ' + cur.children.length + ' 个）', path: p }
        }
        const child = cur.children[idx]
        if (!uiStorePlainObject(child)) return { ok: false, error: '路径不存在：' + curPath + '.children[' + idx + '] 不是对象', path: p }
        cur = child
        curPath = curPath + '.children[' + idx + ']'
        continue
      }
      if (seg.key === 'template') {
        if (seg.idxs.length) return { ok: false, error: 'template 不支持下标', path: p }
        if (!uiStorePlainObject(cur) || !uiStorePlainObject(cur.template)) {
          return { ok: false, error: '路径不存在：' + curPath + ' 没有 template 节点', path: p }
        }
        cur = cur.template
        curPath = curPath + '.template'
        continue
      }
      return { ok: false, error: '路径中间段只能是 children[n] / template（收到 "' + seg.key + '"）', path: p }
    }
    if (!uiStorePlainObject(cur)) return { ok: false, error: '路径指向的不是节点对象', path: p }
    return { ok: true, node: cur, nodePath: curPath }
  }
  // 走到「最后一段」的父级（删除节点要用）：最后一段只能是 children[n] / template
  function uiToolWalkToParent(page, segs, p) {
    let cur = page.root
    let curPath = 'root'
    for (let i = 1; i < segs.length - 1; i++) {
      const seg = segs[i]
      if (seg.key === 'children') {
        if (seg.idxs.length !== 1) return { ok: false, error: '只有 children 支持一个下标，且不能连续下标', path: p }
        if (!uiStorePlainObject(cur) || !Array.isArray(cur.children)) {
          return { ok: false, error: '路径不存在：' + curPath + ' 没有 children 数组', path: p }
        }
        const idx = seg.idxs[0]
        if (!Number.isInteger(idx) || idx < 0 || idx >= cur.children.length) {
          return { ok: false, error: 'children 下标越界：' + idx + '（共 ' + cur.children.length + ' 个）', path: p }
        }
        const child = cur.children[idx]
        if (!uiStorePlainObject(child)) return { ok: false, error: '路径不存在：' + curPath + '.children[' + idx + '] 不是对象', path: p }
        cur = child
        curPath = curPath + '.children[' + idx + ']'
        continue
      }
      if (seg.key === 'template') {
        if (seg.idxs.length) return { ok: false, error: 'template 不支持下标', path: p }
        if (!uiStorePlainObject(cur) || !uiStorePlainObject(cur.template)) {
          return { ok: false, error: '路径不存在：' + curPath + ' 没有 template 节点', path: p }
        }
        cur = cur.template
        curPath = curPath + '.template'
        continue
      }
      return { ok: false, error: '路径中间段只能是 children[n] / template（收到 "' + seg.key + '"）', path: p }
    }
    return { ok: true, parent: cur, parentPath: curPath, last: segs[segs.length - 1] }
  }
  // ── v7（docs/UI-V2-FIELDS-V7.md §3）：复制节点的深拷贝小工具 ─────────────
  const UI_TOOL_CLONE_NAME_MAX = 40
  const UI_TOOL_CLONE_SUFFIX = ' 副本'
  // 按节点 id 找（children 与 list 的 template 都算；与图层树/校验同一套遍历口径）
  function uiToolFindNodeById(node, id, curPath) {
    if (!uiStorePlainObject(node)) return null
    if (node.id === id) return { node: node, nodePath: curPath }
    if (Array.isArray(node.children)) {
      for (let i = 0; i < node.children.length; i++) {
        const r = uiToolFindNodeById(node.children[i], id, curPath + '.children[' + i + ']')
        if (r) return r
      }
    }
    if (uiStorePlainObject(node.template)) {
      const r = uiToolFindNodeById(node.template, id, curPath + '.template')
      if (r) return r
    }
    return null
  }
  // 复制出来的整棵树 id 全部删掉 —— 写盘校验会按**新路径**重新生成（id 全换）
  function uiToolStripIds(n) {
    if (!uiStorePlainObject(n)) return
    delete n.id
    if (Array.isArray(n.children)) n.children.forEach(uiToolStripIds)
    if (uiStorePlainObject(n.template)) uiToolStripIds(n.template)
  }
  // name 追加「 副本」（连同后缀 ≤40 字：先截原名再加，保证后缀总在）
  //   ⚠️ icon.name 是**图标枚举**，加后缀会被宿主判成未知图标 → 跳过
  function uiToolCloneName(node) {
    if (!uiStorePlainObject(node) || node.type === 'icon') return
    if (typeof node.name !== 'string' || !node.name) return
    const room = UI_TOOL_CLONE_NAME_MAX - UI_TOOL_CLONE_SUFFIX.length
    node.name = node.name.slice(0, room) + UI_TOOL_CLONE_SUFFIX
  }

  // 页面参数：id 或页面名都认（模型不必先背 id）
  function uiToolFindPage(projectName, project, pageArg) {
    const q = typeof pageArg === 'string' ? pageArg.trim() : ''
    if (!q) return { ok: false, error: 'page 必须为页面 id 或页面名' }
    const ids = uiStoreOrderedIds(projectName, project)
    if (ids.indexOf(q) >= 0) return { ok: true, id: q }
    const names = []
    for (const id of ids) {
      const r = uiStoreReadPageAt(projectName, id)
      if (!r.ok) continue
      names.push(r.page.name + '（' + id + '）')
      if (r.page.name === q) return { ok: true, id: id }
    }
    return {
      ok: false,
      error: '页面不存在：' + q + (names.length
        ? '；现有页面：' + names.join('、')
        : '（该项目还没有页面，可先 ui_page_create）'),
    }
  }
  // 读项目 + 读页面：ui_page_write / ui_nodes_add / ui_node_update / ui_node_remove 共用
  function uiToolReadPage(projectName, pageArg) {
    const pr = uiStoreLoadProject(projectName)
    if (!pr.ok) return { ok: false, fail: uiToolStoreFail(pr) }
    const fp = uiToolFindPage(projectName, pr.project, pageArg)
    if (!fp.ok) return { ok: false, fail: uiToolFail('E_NOT_FOUND', fp.error) }
    const r = uiStoreReadPageAt(projectName, fp.id)
    if (!r.ok) return { ok: false, fail: uiToolStoreFail(r) }
    return { ok: true, project: pr.project, page: r.page, text: r.text, rev: r.rev, id: fp.id }
  }
  // 严格校验 + 写盘（备份/原子写都在 40-store → 10-save 里）
  function uiToolWritePage(projectName, page, oldText) {
    const v = uiStoreValidatePage(page)
    if (!v.ok) return { ok: false, fail: uiToolFail('E_BAD_SPEC', v.error, { path: v.path }) }
    const w = uiStoreWritePage(projectName, page, oldText)
    uiStoreTouchProject(projectName)
    return { ok: true, rev: w.rev }
  }

  // ── ui_help（2026-12-10）：自描述能力清单 ─────────────────────────────
  //   主人发现：「我不说，别的会话就不知道 UI 话布有哪些能力」——能力只写在我们
  //   自己的文档里，别的会话只看得到工具描述。这里把**宿主真实表**直接渲染成一份
  //   紧凑 Markdown（≤ 4 KB），任何会话调 ui_help 就能自查，不用去翻仓库文档。
  //
  //   ⚠️ 字段表**只从 UI_STORE_FIELDS_BY_TYPE / UI_STORE_FIELD_KIND / UI_STORE_ENUMS
  //      / UI_STORE_ROLES / UI_STORE_VARIANTS / UI_STORE_UNIVERSAL 生成**，绝不手抄：
  //      白名单改了，这里自动跟着变；docs/UI-CHEATSHEET.md 是 topic=all 的镜像，
  //      tools/test-ui-tools.cjs 会把「表里的控件类型/字段」与真实表逐个比对防漂移。
  const UI_TOOL_HELP_TOPICS = ['all', 'fields', 'actions', 'state', 'errors']
  const UI_TOOL_HELP_MAX = 4096          // 每份 topic 输出的字符上限（省 token）
  // 别名对：a = 新写法，b = 老写法；win = 同时存在时谁优先（写在 Footnote 里）
  const UI_TOOL_HELP_ALIASES = [
    { a: 'fontSize', b: 'size', win: 'fontSize' },
    { a: 'fontWeight', b: 'weight', win: 'fontWeight' },
    { a: 'borderRadius', b: 'radius', win: 'radius' },
    { a: 'borderWidth', b: 'thickness', win: 'thickness' },
    { a: 'color', b: 'fg', win: 'color' },
    { a: 'textDecoration', b: 'underline', win: 'textDecoration' },
  ]
  // 别名标注：只有成对出现（该控件同时认两边）时才给字段加 *，避免误标
  function uiToolHelpAliasMark(fields, field) {
    for (const p of UI_TOOL_HELP_ALIASES) {
      if ((p.a === field && fields.indexOf(p.b) >= 0) || (p.b === field && fields.indexOf(p.a) >= 0)) {
        return field + '*'
      }
    }
    return field
  }
  function uiToolHelpFields() {
    const typeNames = Object.keys(UI_STORE_FIELDS_BY_TYPE)
    // 字段集合完全相同的控件合并成一行（col / row / card 一样 → 一行，省空间）
    const groups = []
    const seen = new Map()
    for (const type of typeNames) {
      const fields = Object.keys(UI_STORE_FIELDS_BY_TYPE[type] || {})
      const key = fields.join('\u0001')
      if (!seen.has(key)) {
        seen.set(key, groups.length)
        groups.push({ types: [], fields: fields })
      }
      groups[seen.get(key)].types.push(type)
    }
    const lines = []
    lines.push('## fields')
    lines.push('通用字段（任何控件）：' + Object.keys(UI_STORE_UNIVERSAL).join(' '))
    lines.push('控件字段（* = 别名，见下）：')
    lines.push('| 控件 | 字段 |')
    lines.push('|---|---|')
    for (const g of groups) {
      lines.push('| ' + g.types.join('/') + ' | ' + g.fields.map(function (f) {
        return uiToolHelpAliasMark(g.fields, f)
      }).join(' ') + ' |')
    }
    // 枚举：字段 → kind（UI_STORE_FIELD_KIND）→ 枚举值（UI_STORE_ENUMS / ROLES / VARIANTS）
    const allFields = []
    for (const f of Object.keys(UI_STORE_UNIVERSAL)) {
      if (allFields.indexOf(f) < 0) allFields.push(f)
    }
    for (const t of typeNames) {
      for (const f of Object.keys(UI_STORE_FIELDS_BY_TYPE[t] || {})) {
        if (allFields.indexOf(f) < 0) allFields.push(f)
      }
    }
    const enumBits = []
    for (const f of allFields) {
      const kind = UI_STORE_FIELD_KIND[f]
      if (!kind) continue
      let vals = uiStoreHas(UI_STORE_ENUMS, kind) ? UI_STORE_ENUMS[kind] : null
      if (!vals && kind === 'role') vals = Object.keys(UI_STORE_ROLES)
      if (!vals && kind === 'variant') vals = UI_STORE_VARIANTS
      if (vals) enumBits.push(f + '=' + vals.join('|'))
    }
    if (enumBits.length) lines.push('枚举：' + enumBits.join('；'))
    lines.push('别名 *：' + UI_TOOL_HELP_ALIASES.map(function (p) {
      return p.a + '↔' + p.b + '（' + p.win + ' 优先）'
    }).join('；'))
    lines.push('数值：x/y=px（可负）；w/h=' + UI_STORE_FRAME_SIZE_MIN + '–' + UI_STORE_FRAME_SIZE_MAX
      + '；opacity=0–1；backdropBlur/borderWidth/underlineThickness=px≥0；lineHeight<4=倍数；'
      + 'shadow 也接受任意 CSS 字符串；name=图层名（≤' + UI_STORE_NODE_NAME_MAX + ' 字）')
    return lines.join('\n')
  }
  function uiToolHelpActions() {
    return [
      '## actions',
      '仅预览态生效（编辑态点击不跳转）；on 两种写法："go:设置页" 或 {"click":"select:tab:b"}（对象只认 click）。',
      '- go:<页名> 跳转页面',
      '- back: 返回上一页',
      '- select:<组>:<值> 切换互斥组选中值（同组只显示一个 value）',
      '- copy:<文本> 复制到剪贴板（不可用时降级提示原文）',
      '- toggle:<目标> 切换目标显隐',
      '- show:<目标> / hide:<目标> 强制显示 / 隐藏',
      '- open:<节点> 以弹层展示（铺满画布 + 遮罩，Esc / 点遮罩关闭）',
      '- close 关闭当前弹层',
      '- scroll:<目标> 滚动到目标',
      '<目标> = 节点 id 或相对路径（如 root.children[1]）；未知动作 → console.warn + 抖动，不执行。',
    ].join('\n')
  }
  function uiToolHelpState() {
    return [
      '## state',
      '- group / value：互斥组成员与值（同组同值的节点互斥）',
      '- when："<组>==<值>"（如 tab==a）；支持否定与逻辑："<组>!=<值>"、用 && / || 组合（&& 优先）；其它形式视为恒真并 console.warn',
      '- 初始选中：页级 page.state（如 {"conn":"lan"}）；没写则取文档顺序第一个 value',
      '- 条件样式：bg / fg / color / shadow / opacity 可写静态值，或 {"<组>==<值>": 值, "default": 值}；静态取 default（缺省取第一个键）',
      '- 预览态切换只改本地状态、不写 spec，退出还原；编辑态全部显示',
    ].join('\n')
  }
  function uiToolHelpErrors() {
    return [
      '## errors',
      '- E_SHRINK：ui_page_write 的节点数比磁盘旧页少 → 拒绝且不落盘；确认删节点传 force:true',
      '- E_BAD_SPEC：节点树/字段值不合法（白名单/深度/节点数），未落盘',
      '- E_BAD_ARGS：参数形状不对（含 json 字符串不是合法 JSON）',
      '- E_BAD_FIELD：ui_node_update 的 patch 字段不合法',
      '- E_NOT_FOUND：项目/页面/节点/路径不存在',
      '- E_EXISTS：项目/页面重名（新建或改名撞名）',
      '- E_CONFLICT：baseVersion 与磁盘 rev 不符（先 ui_page_read 取新 rev）',
    ].join('\n')
  }
  function uiToolHelpMarkdown(topic) {
    if (topic === 'fields') return uiToolHelpFields()
    if (topic === 'actions') return uiToolHelpActions()
    if (topic === 'state') return uiToolHelpState()
    if (topic === 'errors') return uiToolHelpErrors()
    return [
      '# UI 话布 · 能力自查（topic=all）',
      '> 本清单由宿主真实白名单生成；字段/动作拿不准时先调 ui_help（不用猜）。docs/UI-CHEATSHEET.md 与本输出同内容，以 ui_help 输出为准。',
      '## topics',
      'all · fields · actions · state · errors（用法：ui_help {topic:"fields"}）',
      uiToolHelpFields(),
      uiToolHelpActions(),
      uiToolHelpState(),
      uiToolHelpErrors(),
    ].join('\n\n')
  }
  // ui_help 的 output.render：把 JSON 里的 Markdown 原样交给模型（不带 \n 转义），
  //   失败/异常输入时退回普通 JSON 文本（与其它工具一致）。
  function uiToolHelpRender(_args, v) {
    try {
      const o = JSON.parse(v)
      if (o && typeof o.help === 'string') return [{ type: 'text', text: o.help }]
    } catch (_) {}
    return [{ type: 'text', text: v }]
  }

  // ── 工具定义 ───────────────────────────────────────────────────────────
  function initUiTools(ctx) {
    if (!ctx || !ctx.tools || typeof ctx.tools.register !== 'function') {
      console.warn('[collab-canvas] ui-canvas: ctx.tools 不可用，跳过 ui_* 工具注册')
      return
    }

    // 0) ui_help：能力自查（字段/动作/状态/错误码；全部从宿主真实表生成）
    //    「我不说，别的会话就不知道 UI 话布能干什么」的解药：这里自描述。
    ctx.tools.register(defineTool({
      name: 'ui_help',
      description: 'UI 话布（设计稿）能力自查：字段表 / 动作 / 状态 / 错误码一次说清'
        + '（topic: all | fields | actions | state | errors，缺省 all）。'
        + '字段/动作拿不准时先调 ui_help（不用猜）；这是 UI 设计稿工具组（ui_*），不是 Markdown 话布文档（canvas_*）。',
      parameters: {
        topic: { type: 'string', description: 'all / fields / actions / state / errors（缺省 all）' },
      },
      output: { schema: { type: 'string' }, render: uiToolHelpRender },
      execute: uiToolWrap(async function (args) {
        const raw = typeof args.topic === 'string' ? args.topic.trim().toLowerCase() : ''
        const topic = raw || 'all'
        if (UI_TOOL_HELP_TOPICS.indexOf(topic) < 0) {
          return uiToolFail('E_BAD_ARGS', 'topic 只能是 all / fields / actions / state / errors（缺省 all）')
        }
        const help = uiToolHelpMarkdown(topic)
        return { ok: true, topic: topic, chars: help.length, max: UI_TOOL_HELP_MAX, help: help }
      }),
    }))

    // 1) ui_projects：列全部项目（尺寸/平台/页面数/页面名）
    ctx.tools.register(defineTool({
      name: 'ui_projects',
      description: '列出 UI 话布里的全部设计稿项目（尺寸/平台/页面数/页面名）。'
        + '当用户提到"UI 话布/设计稿/界面稿/UI 原型"，或要接着改某个已有界面时，先调用它了解现状。'
        + '这是 UI 设计稿数据（ui_* 工具组），不是 Markdown 话布文档（canvas_* 工具组）。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {},
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function () {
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
          const pr = uiStoreLoadProject(name)
          if (!pr.ok) continue
          const ids = uiStoreOrderedIds(name, pr.project)
          out.push({
            id: pr.project.id,
            name: name,
            size: pr.project.size,
            platform: pr.project.platform,
            pages: ids.length,
            pageNames: uiStorePageNames(name, pr.project),
            updatedAt: pr.project.updatedAt,
          })
        }
        out.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0 })
        return {
          ok: true,
          root: root,
          projects: out,
          hint: out.length
            ? '用 ui_pages 看某项目的页面，用 ui_page_read 读整页；要新建项目用 ui_project_create。'
            : '还没有项目，可先用 ui_project_create 建一个（默认 400×900 / web）。',
        }
      }),
    }))

    // 2) ui_project_create：建项目（默认 400×900 / web）
    ctx.tools.register(defineTool({
      name: 'ui_project_create',
      description: '新建一个 UI 话布设计稿项目（默认尺寸 400×900、平台 web）。'
        + '用户说"建个 UI 项目/设计一个手机界面/做一个 App 页面"且还没有项目时调用。'
        + '建完用 ui_page_create 建第一页。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        name: { type: 'string', required: true, description: '项目名（= 磁盘目录名，1–60 字符，不能含路径分隔符）' },
        size: { type: 'array', items: { type: 'integer' }, description: '画布尺寸 [宽,高]（8–4000 的整数），缺省 [400,900]' },
        platform: { type: 'string', description: 'web / ios / android，缺省 web' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const name = uiToolStr(args, 'name')
        if (!name) return uiToolFail('E_BAD_ARGS', 'name 必须为非空字符串（项目名）')
        const badName = uiProjectNameError(name)
        if (badName) return uiToolFail('E_BAD_ARGS', badName)
        let size = args.size === undefined ? UI_STORE_DEFAULT_SIZE.slice() : args.size
        if (!uiStoreSizeOk(size)) {
          return uiToolFail('E_BAD_ARGS', 'size 必须是 [宽, 高] 两个 8–4000 的整数（缺省 [400,900]）')
        }
        size = size.slice()
        const platform = args.platform === undefined ? 'web' : args.platform
        if (UI_STORE_PLATFORMS.indexOf(platform) < 0) {
          return uiToolFail('E_BAD_ARGS', 'platform 只能是 web / ios / android（缺省 web）')
        }
        const dir = path.join(uiStoreRoot(), name)
        if (!uiStoreInside(dir)) return uiToolFail('E_BAD_ARGS', '项目路径不合法')
        if (nodefs.existsSync(dir)) return uiToolFail('E_EXISTS', '项目已存在：' + name)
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
        let w = null
        try {
          nodefs.mkdirSync(uiStoreRoot(), { recursive: true })
          nodefs.mkdirSync(dir)
          nodefs.mkdirSync(path.join(dir, 'pages'))
          w = uiStoreWriteProject(name, project, null)
        } catch (e) {
          // 建一半失败 → 清掉目录，别留下"以后一直说已存在"的死项目
          try { nodefs.rmSync(dir, { recursive: true, force: true }) } catch (_) {}
          return uiToolFail('E_IO', '建项目失败：' + ((e && e.message) || String(e)))
        }
        return {
          ok: true,
          project: { id: project.id, name: name, size: size, platform: platform, pages: 0 },
          rev: w.rev,
          hint: '已创建；接着 ui_page_create 建页，再用 ui_nodes_add / ui_page_write 填内容。',
        }
      }),
    }))

    // 3) ui_page_create：建页面
    ctx.tools.register(defineTool({
      name: 'ui_page_create',
      description: '在 UI 话布项目里新建一个页面（默认给一个空白骨架：标题文字 + 按钮）。'
        + '已有项目、要做新界面时调用；页面尺寸缺省继承项目。'
        + '建完用 ui_nodes_add 加控件，或用 ui_page_write 整页替换。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        name: { type: 'string', description: '页面名，缺省自动「页面 N」（同项目内不能重名）' },
        size: { type: 'array', items: { type: 'integer' }, description: '页面尺寸 [宽,高]，缺省继承项目' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const pr = uiStoreLoadProject(projectName)
        if (!pr.ok) return uiToolStoreFail(pr)
        const names = uiStorePageNames(projectName, pr.project)
        let name = ''
        if (args.name !== undefined && args.name !== null) {
          name = typeof args.name === 'string' ? args.name.trim() : ''
          const badName = uiStorePageNameError(name)
          if (badName) return uiToolFail('E_BAD_ARGS', badName)
          if (names.indexOf(name) >= 0) return uiToolFail('E_CONFLICT', '页面名称已存在：' + name)
        } else {
          for (let n = 1; n < 100000; n++) {
            const cand = '页面 ' + n
            if (names.indexOf(cand) < 0) { name = cand; break }
          }
          if (!name) name = '页面'
        }
        let size = null
        if (args.size !== undefined && args.size !== null) {
          if (!uiStoreSizeOk(args.size)) {
            return uiToolFail('E_BAD_ARGS', 'size 必须是有效尺寸 [宽, 高] 两个 8–4000 的整数')
          }
          size = args.size.slice()
        }
        const existing = new Set(uiStorePageIds(projectName))
        let id = ''
        for (let n = 0; n < 100; n++) {
          const cand = 'p-' + uiStoreBase36(8)
          if (!existing.has(cand)) { id = cand; break }
        }
        if (!id) return uiToolFail('E_STORE', '生成页面 id 失败（重试 100 次仍冲突）')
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
        if (!v.ok) return uiToolFail('E_BAD_SPEC', v.error, { path: v.path })
        const w = uiStoreWritePage(projectName, page, null)
        try {
          // order 追加到末尾（与面板建页同一规则；失败只记日志：页面文件已经在）
          pr.project.order.push(id)
          pr.project.updatedAt = uiStoreNow()
          uiStoreWriteProject(projectName, pr.project, pr.text)
        } catch (e) {
          console.error('[collab-canvas] ui-tools 建页后写 project.json 失败（页面已存在，order 缺项会排最后）:', e && e.message)
        }
        return {
          ok: true,
          project: projectName,
          page: { id: id, name: name, size: size, version: page.version },
          rev: w.rev,
          hint: '页面已建（空白骨架）；用 ui_nodes_add 往里加节点，或 ui_page_write 整页替换。',
        }
      }),
    }))

    // 4) ui_pages：列页面
    ctx.tools.register(defineTool({
      name: 'ui_pages',
      description: '列出某个 UI 话布项目里的页面（id/名字/尺寸/平台/节点数）。'
        + '不确定页面 id 或名字时先调用它；ui_page_read / ui_node_update 的 page 参数可以传这里的 id 或名字。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const pr = uiStoreLoadProject(projectName)
        if (!pr.ok) return uiToolStoreFail(pr)
        const pages = []
        for (const id of uiStoreOrderedIds(projectName, pr.project)) {
          const r = uiStoreReadPageAt(projectName, id)
          if (!r.ok) continue
          pages.push({
            id: r.page.id,
            name: r.page.name,
            size: r.page.size,
            platform: r.page.platform,
            paper: r.page.paper,
            nodes: uiToolCountNodes(r.page.root),
            rev: r.rev,
            updatedAt: r.page.updatedAt,
          })
        }
        return {
          ok: true,
          project: projectName,
          pages: pages,
          hint: pages.length
            ? '读整页用 ui_page_read（page 传 id 或名字）；改内容用 ui_nodes_add / ui_node_update / ui_page_write。'
            : '该项目还没有页面，可先用 ui_page_create 建一页。',
        }
      }),
    }))

    // 5) ui_page_read：读整页
    ctx.tools.register(defineTool({
      name: 'ui_page_read',
      description: '读取 UI 话布的一整页设计稿（完整节点树 spec + rev 版本指纹）。'
        + '改页面前必须先读；ui_page_write 的 baseVersion 就用这里返回的 rev。page 可传页面 id 或页面名。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名（来自 ui_pages）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        return {
          ok: true,
          project: projectName,
          id: got.page.id,
          name: got.page.name,
          version: got.page.version,
          rev: got.rev,
          spec: got.page,
          hint: '整页 spec 在 spec 字段。改整页用 ui_page_write（baseVersion=' + got.rev + '）；改单个字段用 ui_node_update。',
        }
      }),
    }))

    // 6) ui_page_write：整页替换（乐观锁 = rev）
    ctx.tools.register(defineTool({
      name: 'ui_page_write',
      description: '用完整节点树替换 UI 话布的一整页（适合 AI 从零生成或大改）。'
        + '写前必须先 ui_page_read，并把它的 rev 作为 baseVersion 传进来防覆盖；'
        + '字段白名单/深度/节点数校验不过则**不落盘**。'
        + '写盘安全（E_SHRINK）：新 spec 的节点总数比磁盘旧页**少**时会拒绝（不落盘），'
        + '确认这次就是要删节点请显式传 force:true。'
        + '只想改一两个字段用 ui_node_update，只想加节点用 ui_nodes_add。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名' },
        spec: { type: 'json', required: true, description: '完整页面 JSON（name/size/platform/paper/notes/root 等；对象或 JSON 字符串都行）' },
        baseVersion: { type: 'string', description: '期望的 rev（来自 ui_page_read），不符则冲突拒绝、不落盘' },
        force: { type: 'boolean', description: '节点数变少时也强制写入（默认 false：新节点数 < 旧页 → E_SHRINK 不落盘）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        // DSH 的 json 参数也可能收到**字符串**（模型把 JSON 序列化后传）→ 先解析；
        //   解析失败才报错，错误信息区分「字符串但不是合法 JSON」与「根本不是对象」。
        const rawSpec = uiToolParseJson(args.spec)
        if (rawSpec === undefined && typeof args.spec === 'string') {
          return uiToolFail('E_BAD_ARGS', 'spec 是字符串但不是合法 JSON（JSON.parse 失败）——请传 JSON 对象或合法的 JSON 字符串')
        }
        // 入参是冻结的（见 uiToolClone 的注释）→ 先深拷贝，校验/补 id 都在副本上做
        const spec = uiToolClone(rawSpec)
        if (!uiStorePlainObject(spec)) return uiToolFail('E_BAD_ARGS', 'spec 必须是页面 JSON 对象（含 root 节点树）')
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const r = { page: got.page, text: got.text, rev: got.rev }
        // 乐观锁：字符串按 rev 指纹比（与面板 /page/replace 的 baseRev 同一口径），
        //   数字按页面 schema 版本比（UI 话布的 version 固定 2，没有单调计数器）
        if (args.baseVersion !== undefined && args.baseVersion !== null && String(args.baseVersion) !== '') {
          const bv = args.baseVersion
          const stale = typeof bv === 'number' ? bv !== r.page.version : String(bv) !== r.rev
          if (stale) {
            return uiToolFail('E_CONFLICT', '版本冲突：页面已被修改（baseVersion 与磁盘不一致，本次未写入）。'
              + '当前 rev = ' + r.rev, { currentRev: r.rev, currentVersion: r.page.version })
          }
        }
        // 顶层字段白名单（与 40-store 的严格校验同一份口径）
        for (const key of Object.keys(spec)) {
          if (!uiStoreHas(UI_TOOL_PAGE_KEYS, key)) {
            return uiToolFail('E_BAD_ARGS', 'spec 里有未知页面字段 "' + key + '"', { path: key })
          }
        }
        if (spec.version !== undefined && spec.version !== UI_STORE_VERSION) {
          return uiToolFail('E_BAD_ARGS', 'spec.version 必须是 2', { path: 'version' })
        }
        if (spec.id !== undefined && spec.id !== r.page.id) {
          return uiToolFail('E_BAD_ARGS', 'spec.id 与页面 id 不一致（id 不可改）', { path: 'id' })
        }
        const rawName = spec.name === undefined ? r.page.name : spec.name
        const badName = uiStorePageNameError(rawName)
        if (badName) return uiToolFail('E_BAD_ARGS', badName, { path: 'name' })
        const name = rawName.trim()
        if (name !== r.page.name && uiStorePageNames(projectName, got.project).indexOf(name) >= 0) {
          return uiToolFail('E_CONFLICT', '页面名称已存在：' + name, { path: 'name' })
        }
        const page = {
          version: UI_STORE_VERSION,
          id: r.page.id,
          name: name,
          size: spec.size === undefined ? null : spec.size,
          platform: spec.platform === undefined ? null : spec.platform,
          paper: spec.paper === undefined ? 'light' : spec.paper,
          notes: spec.notes === undefined ? [] : spec.notes,
          root: spec.root,
          createdAt: r.page.createdAt,
          updatedAt: uiStoreNow(),
        }
        // ★ v6（2026-12-05，docs/UI-V2-FIELDS-V6.md §3）：写盘安全 ——
        //   新 spec 的节点总数比磁盘旧页**少**时默认拒绝（E_SHRINK，文件不动），
        //   防止一次"整页重写"静默删掉节点；确认要删请显式 force:true。
        //   先校验一次：非法 spec 报它自己的错（E_BAD_SPEC），不会被 E_SHRINK 抢在前面。
        //   计数口径与 ui_pages 的 nodes 一致（children 与 list 的 template 都算）。
        const preCheck = uiStoreValidatePage(page)
        if (!preCheck.ok) return uiToolFail('E_BAD_SPEC', preCheck.error, { path: preCheck.path })
        const oldCount = uiToolCountNodes(r.page.root)
        const newCount = uiToolCountNodes(page.root)
        if (args.force !== true && newCount < oldCount) {
          return uiToolFail('E_SHRINK',
            '本次写入会少 ' + (oldCount - newCount) + ' 个节点（旧 ' + oldCount + ' → 新 ' + newCount +
            '）；确认要覆盖请传 force:true', { data: { oldCount: oldCount, newCount: newCount } })
        }
        const w = uiToolWritePage(projectName, page, r.text)
        if (!w.ok) return w.fail
        return {
          ok: true,
          id: page.id,
          name: page.name,
          version: page.version,
          rev: w.rev,
          updatedAt: page.updatedAt,
          hint: '整页已写入（旧版本进了 .backup，保留最近 5 份）。下次写之前用新的 rev 当 baseVersion。',
        }
      }),
    }))

    // 7) ui_nodes_add：往容器追加节点（v7：也可 from 复制已有节点）
    ctx.tools.register(defineTool({
      name: 'ui_nodes_add',
      description: '往 UI 话布某页的容器节点里追加控件（parent 缺省 root）。两种用法二选一：'
        + '① nodes=[新节点…]（id 可省略，会自动生成稳定且唯一的 id）；'
        + '② from="节点 id 或路径"（把源节点**整棵子树深拷贝**后插入，新节点 id 全部重新生成、'
        + 'name 追加「 副本」且不超过 40 字）。未知字段/超深/超量/源不存在会被拒且**不落盘**。'
        + '适合"在卡片里加标题和按钮""照着这张卡再做一张"这类增量编辑；整页重画用 ui_page_write。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名' },
        parent: { type: 'string', description: '容器节点路径，缺省 root（例 root.children[0]）' },
        nodes: { type: 'array', items: { type: 'json' }, description: '节点对象数组（可省略 id；数组或 JSON 字符串都行）。与 from 二选一' },
        from: { type: 'string', description: '要复制的源节点（id 或路径，如 c1 / root.children[0]）。与 nodes 二选一' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const parentPath = uiToolStr(args, 'parent') || 'root'
        const fromArg = uiToolStr(args, 'from')
        // nodes 传了没有：null / undefined / 空字符串都算"没传"（from 仍可用）
        const rawNodesArg = args.nodes
        const nodesProvided = !(rawNodesArg === undefined || rawNodesArg === null ||
          (typeof rawNodesArg === 'string' && rawNodesArg.trim() === ''))
        if (fromArg && nodesProvided) {
          return uiToolFail('E_BAD_ARGS', 'nodes 与 from 二选一：要么给 nodes（新节点），要么给 from（复制已有节点）')
        }
        if (!fromArg && !nodesProvided) {
          return uiToolFail('E_BAD_ARGS', 'nodes 与 from 必须给一个：nodes=[新节点…] 或 from="节点 id/路径"')
        }
        let nodes = []
        if (!fromArg) {
          // nodes 同样可能是 JSON 字符串（DSH 的 array/json 参数允许）；解析后统一按数组校验
          const rawNodes = uiToolParseJson(rawNodesArg)
          if (rawNodes === undefined && typeof rawNodesArg === 'string') {
            return uiToolFail('E_BAD_ARGS', 'nodes 必须是节点对象数组（收到的是无法解析的字符串）')
          }
          nodes = rawNodes
          if (!Array.isArray(nodes) || !nodes.length) {
            return uiToolFail('E_BAD_ARGS', 'nodes 必须是非空数组（每个元素是一个节点对象）')
          }
          // 入参是冻结的（见 uiToolClone 的注释）→ 深拷贝，校验补 id 时写在副本上
          nodes = uiToolClone(nodes)
          if (nodes.length > UI_TOOL_ADD_MAX) {
            return uiToolFail('E_BAD_ARGS', '一次最多加 ' + UI_TOOL_ADD_MAX + ' 个节点（分几次写，面板更好撤销）')
          }
          for (let i = 0; i < nodes.length; i++) {
            if (!uiStorePlainObject(nodes[i])) return uiToolFail('E_BAD_ARGS', 'nodes[' + i + '] 必须是节点对象')
          }
        }
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const page = got.page
        // ★ v7（契约 §3）：from = 复制已有节点（深拷贝整棵子树 → id 全换 → name 加「 副本」）
        let src = null
        if (fromArg) {
          const isPath = fromArg === 'root' || fromArg.indexOf('root.') === 0 || fromArg.indexOf('root[') === 0
          if (isPath) {
            const rr = uiToolResolveNode(page, fromArg)
            if (rr.ok) src = { node: rr.node, nodePath: rr.nodePath }
          } else {
            src = uiToolFindNodeById(page.root, fromArg, 'root')
          }
          if (!src) {
            return uiToolFail('E_NOT_FOUND',
              '源节点不存在：' + fromArg + '（from 传节点 id 或路径，如 c1 / root.children[0]）', { path: fromArg })
          }
          const clone = uiToolClone(src.node)
          uiToolStripIds(clone)
          uiToolCloneName(clone)
          nodes = [clone]
        }
        const target = uiToolResolveNode(page, parentPath)
        if (!target.ok) return uiToolFail('E_BAD_ARGS', target.error, { path: parentPath })
        const parent = target.node
        if (!Array.isArray(parent.children)) parent.children = []
        const before = parent.children.length
        for (const n of nodes) parent.children.push(n)
        page.updatedAt = uiStoreNow()
        // 严格校验会按路径给缺 id 的新节点生成稳定 id（复用 40-store，不自己算）
        const w = uiToolWritePage(projectName, page, got.text)
        if (!w.ok) return w.fail
        const added = parent.children.slice(before)
        const out = {
          ok: true,
          id: page.id,
          parent: target.nodePath,
          added: added.length,
          ids: added.map(function (n) { return n.id }),
          children: parent.children.length,
          rev: w.rev,
          updatedAt: page.updatedAt,
          hint: fromArg
            ? '已复制 ' + added.length + ' 个节点（整棵子树深拷贝，id 全新）。接下来可用 ui_node_update 改副本。'
            : '已追加 ' + added.length + ' 个节点。接下来可用 ui_node_update 按 path 继续微调。',
        }
        if (fromArg) out.from = src.nodePath
        return out
      }),
    }))

    // 8) ui_node_update：按路径改字段
    ctx.tools.register(defineTool({
      name: 'ui_node_update',
      description: '按路径修改 UI 话布某页一个节点的字段（如 root.children[0].text → "登录"）。'
        + '只改指定字段、其余不动；传 null 删除字段。路径语法与面板一致，字段必须在该控件白名单里。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名' },
        path: { type: 'string', required: true, description: '节点路径（例 root.children[0]；字段用 root.gap）' },
        patch: { type: 'json', required: true, description: '要改的字段对象，如 {text:"登录", role:"h1"}；null 表示删除字段（对象或 JSON 字符串都行）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const nodePath = uiToolStr(args, 'path')
        if (!nodePath) return uiToolFail('E_BAD_ARGS', 'path 必须为非空字符串（例 root.children[0]）')
        // 入参是冻结的（见 uiToolClone 的注释）→ 先深拷贝，避免把冻结的值塞进页面树；
        //   patch 也可能收到 JSON 字符串 → 先用 uiToolParseJson 统一
        const rawPatch = uiToolParseJson(args.patch)
        if (rawPatch === undefined && typeof args.patch === 'string') {
          return uiToolFail('E_BAD_ARGS', 'patch 是字符串但不是合法 JSON（JSON.parse 失败）——请传 {字段: 新值} 对象或合法的 JSON 字符串')
        }
        const patch = uiToolClone(rawPatch)
        if (!uiStorePlainObject(patch)) {
          return uiToolFail('E_BAD_ARGS', 'patch 必须是对象（{字段: 新值}；传 null 表示删掉该字段）')
        }
        const keys = Object.keys(patch)
        if (!keys.length) return uiToolFail('E_BAD_ARGS', 'patch 不能为空对象')
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const page = got.page
        const target = uiToolResolveNode(page, nodePath)
        if (!target.ok) return uiToolFail('E_BAD_ARGS', target.error, { path: nodePath })
        // 逐字段套用 uiStoreApplyOp → 内部复用 uiStoreValidateField（白名单 + 值类型）
        for (const key of keys) {
          const applied = uiStoreApplyOp(page, { path: nodePath + '.' + key, value: patch[key] })
          if (!applied.ok) {
            return uiToolFail('E_BAD_FIELD', 'patch.' + key + ' 不合法：' + applied.error,
              { path: applied.path || (nodePath + '.' + key) })
          }
        }
        page.updatedAt = uiStoreNow()
        const w = uiToolWritePage(projectName, page, got.text)
        if (!w.ok) return w.fail
        return {
          ok: true,
          id: page.id,
          path: target.nodePath,
          changed: keys,
          rev: w.rev,
          updatedAt: page.updatedAt,
          hint: '已修改 ' + keys.length + ' 个字段（其余不动，旧版本进了 .backup）。',
        }
      }),
    }))

    // 9) ui_node_remove：按路径删节点
    ctx.tools.register(defineTool({
      name: 'ui_node_remove',
      description: '从 UI 话布某页删除一个节点（path 指到 children[n] 或 template；不能删 root）。'
        + '删除前会备份旧版本；只想改内容/隐藏控件时用 ui_node_update。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名' },
        path: { type: 'string', required: true, description: '要删的节点路径（例 root.children[0].children[1]）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const nodePath = uiToolStr(args, 'path')
        if (!nodePath) return uiToolFail('E_BAD_ARGS', 'path 必须为非空字符串（例 root.children[0]）')
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const page = got.page
        const parsed = uiStoreParsePath(nodePath)
        if (!parsed.ok) return uiToolFail('E_BAD_ARGS', parsed.error, { path: nodePath })
        const segs = parsed.segs
        if (segs.length < 2) {
          return uiToolFail('E_BAD_ARGS', '不能删除 root 整棵树；path 必须指到某个子节点（如 root.children[2]）或 root.children[0].template', { path: nodePath })
        }
        const walked = uiToolWalkToParent(page, segs, nodePath)
        if (!walked.ok) return uiToolFail('E_BAD_ARGS', walked.error, { path: nodePath })
        const parent = walked.parent
        const last = walked.last
        let removed = null
        if (last.key === 'children') {
          if (last.idxs.length !== 1) return uiToolFail('E_BAD_ARGS', 'children 只支持一个下标', { path: nodePath })
          if (!Array.isArray(parent.children)) {
            return uiToolFail('E_BAD_ARGS', '路径不存在：' + walked.parentPath + ' 没有 children 数组', { path: nodePath })
          }
          const idx = last.idxs[0]
          if (!Number.isInteger(idx) || idx < 0 || idx >= parent.children.length) {
            return uiToolFail('E_BAD_ARGS', 'children 下标越界：' + idx + '（共 ' + parent.children.length + ' 个）', { path: nodePath })
          }
          removed = parent.children[idx]
          parent.children.splice(idx, 1)
        } else if (last.key === 'template') {
          if (last.idxs.length) return uiToolFail('E_BAD_ARGS', 'template 不支持下标', { path: nodePath })
          if (!uiStorePlainObject(parent.template)) {
            return uiToolFail('E_BAD_ARGS', '路径不存在：' + walked.parentPath + ' 没有 template 节点', { path: nodePath })
          }
          removed = parent.template
          delete parent.template
        } else {
          return uiToolFail('E_BAD_ARGS', '只能删节点（path 以 children[n] 或 template 结尾）；改字段用 ui_node_update', { path: nodePath })
        }
        page.updatedAt = uiStoreNow()
        const w = uiToolWritePage(projectName, page, got.text)
        if (!w.ok) return w.fail
        return {
          ok: true,
          id: page.id,
          path: walked.parentPath + '.' + last.key + (last.idxs.length ? '[' + last.idxs[0] + ']' : ''),
          removed: uiStorePlainObject(removed)
            ? { type: removed.type, id: removed.id }
            : { type: null, id: null },
          rev: w.rev,
          updatedAt: page.updatedAt,
          hint: '节点已删除（旧版本进了 .backup，误删可找回来）。',
        }
      }),
    }))

    // 10) ui_export：导出 json / html 文件
    ctx.tools.register(defineTool({
      name: 'ui_export',
      description: '把 UI 话布项目导出成文件并返回**绝对路径**。format=json（默认）导出完整项目 + 页面 JSON；'
        + 'format=html 导出可直接打开的静态 HTML（含每页 spec）。用户要"导出/打包/给我文件"时调用。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        format: { type: 'string', description: 'json（默认）或 html' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const format = uiToolStr(args, 'format') || 'json'
        if (format !== 'json' && format !== 'html') {
          return uiToolFail('E_BAD_ARGS', 'format 只能是 json / html（缺省 json）')
        }
        const pr = uiStoreLoadProject(projectName)
        if (!pr.ok) return uiToolStoreFail(pr)
        const pages = []
        for (const id of uiStoreOrderedIds(projectName, pr.project)) {
          const r = uiStoreReadPageAt(projectName, id)
          if (!r.ok) return uiToolStoreFail(r)
          pages.push(r.page)
        }
        const dir = path.join(uiStoreProjectDir(projectName), UI_TOOL_EXPORT_DIR)
        const file = path.join(dir, 'ui-' + projectName + '.' + format)
        if (!uiStoreInside(file)) return uiToolFail('E_BAD_ARGS', '导出路径不合法')
        const text = format === 'json'
          ? JSON.stringify({ version: UI_STORE_VERSION, project: pr.project, pages: pages }, null, 2)
          : uiToolExportHtml(projectName, pr.project, pages)
        try {
          nodefs.mkdirSync(dir, { recursive: true })
          const oldText = nodefs.existsSync(file) ? nodefs.readFileSync(file, 'utf8') : null
          if (typeof oldText === 'string') uiStoreBackupText(uiStoreProjectDir(projectName), 'ui-' + projectName + '.' + format, oldText)
          uiSaveWriteAtomic(file, text)
        } catch (e) {
          return uiToolFail('E_IO', '导出写盘失败：' + ((e && e.message) || String(e)))
        }
        return {
          ok: true,
          project: projectName,
          format: format,
          file: file,
          bytes: Buffer.byteLength(text, 'utf8'),
          pages: pages.length,
          rev: uiSaveRev(text),
          hint: format === 'html'
            ? '已导出静态 HTML（含每页 spec JSON），浏览器直接打开即可看结构。'
            : '已导出完整项目 JSON（project + 全部页面），可直接存档或交给别的工具处理。',
        }
      }),
    }))

    // 11) ui_project_rename：项目改名（目录名 + project.json.name 同步）
    ctx.tools.register(defineTool({
      name: 'ui_project_rename',
      description: '给 UI 话布项目改名。重名会被拒（409，E_EXISTS）；改名后磁盘目录名与 project.json.name 同步，'
        + '页面内容原样保留。用户说"把项目改个名"时用；不确定当前项目名先 ui_projects。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目当前名（来自 ui_projects）' },
        name: { type: 'string', required: true, description: '新项目名（1–60 字符，不能含路径分隔符/控制字符）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目当前名）')
        if (typeof args.name !== 'string') return uiToolFail('E_BAD_ARGS', 'name 必须为新项目名字符串')
        const r = uiStoreRenameProject(projectName, args.name)
        if (!r.ok) return uiToolStoreFail(r, 'E_EXISTS')
        return {
          ok: true,
          project: r.project,
          projectMeta: r.projectMeta,
          rev: r.rev,
          hint: '项目已改名为「' + r.project + '」：目录名与 project.json 已同步，页面都在（可用 ui_pages 查看）。',
        }
      }),
    }))

    // 12) ui_project_delete：项目删除（进回收站，不硬删）
    ctx.tools.register(defineTool({
      name: 'ui_project_delete',
      description: '删除一个 UI 话布项目：不硬删，整目录移进 ui-projects/.trash/，可人工恢复；'
        + '返回 trashedTo（回收站相对路径）。用户明确说"删项目/不要这个项目了"时用；'
        + '不确定项目名先 ui_projects 核对（删错比报错糟）。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '要删除的项目名（来自 ui_projects）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名；空值/默认项目不可删）')
        const r = uiStoreDeleteProject(projectName)
        if (!r.ok) return uiToolStoreFail(r)
        return {
          ok: true,
          project: r.project,
          trashedTo: r.trashedTo,
          hint: '项目已移入回收站：' + r.trashedTo + '（不是硬删，需要时可人工搬回）。',
        }
      }),
    }))

    // 13) ui_page_rename：页面改名
    ctx.tools.register(defineTool({
      name: 'ui_page_rename',
      description: '给 UI 话布的页面改名（同项目内不能重名，重名会被拒 409，E_EXISTS）。'
        + '只改页面名，节点内容与页面顺序都不动。page 可传页面 id 或页面名。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或当前页面名（来自 ui_pages）' },
        name: { type: 'string', required: true, description: '新页面名（1–80 字符，不能含控制字符）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        if (typeof args.name !== 'string') return uiToolFail('E_BAD_ARGS', 'name 必须为新页面名字符串')
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const r = uiStoreRenamePage(projectName, got.id, args.name)
        if (!r.ok) return uiToolStoreFail(r, 'E_EXISTS')
        return {
          ok: true,
          project: projectName,
          id: r.id,
          name: r.name,
          rev: r.rev,
          updatedAt: r.updatedAt,
          hint: '页面已改名为「' + r.name + '」；用新名字或 id 都能继续读（ui_page_read）。',
        }
      }),
    }))

    // 14) ui_page_delete：页面删除（先留 .backup，再从 order 移除）
    ctx.tools.register(defineTool({
      name: 'ui_page_delete',
      description: '删除 UI 话布项目里的一个页面：删除前自动留一份 .backup 备份，'
        + '同时从 project.json 的 order 里移除。用户明确说删这页时用；想留着内容先用 ui_page_duplicate。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名（来自 ui_pages）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const r = uiStoreDeletePage(projectName, got.id)
        if (!r.ok) return uiToolStoreFail(r)
        return {
          ok: true,
          project: projectName,
          id: r.id,
          name: r.name,
          rev: r.rev,
          hint: '页面「' + r.name + '」已删除（旧内容进了 .backup，误删可人工找回）。',
        }
      }),
    }))

    // 15) ui_page_duplicate：复制页面（深拷贝、紧插原页后）
    ctx.tools.register(defineTool({
      name: 'ui_page_duplicate',
      description: '复制 UI 话布里的一页：新 id、内容深拷贝（之后改副本不影响原页）、紧插在原页后面。'
        + 'name 缺省「原名 副本」，已存在则「原名 副本 2」。适合"照着这页再做一版"。'
        + '字段/动作拿不准时先调 ui_help（不用猜）。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '要复制的页面 id 或页面名（来自 ui_pages）' },
        name: { type: 'string', description: '副本页名，缺省「原名 副本」/「原名 副本 2」（同项目内不能重名）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        let name
        if (args.name !== undefined && args.name !== null) {
          if (typeof args.name !== 'string') return uiToolFail('E_BAD_ARGS', 'name 必须是字符串（副本页名）')
          name = args.name
        }
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const r = uiStoreDuplicatePage(projectName, got.id, name)
        if (!r.ok) return uiToolStoreFail(r, 'E_EXISTS')
        return {
          ok: true,
          project: projectName,
          id: r.page.id,
          name: r.page.name,
          orderIndex: r.orderIndex,
          rev: r.rev,
          hint: '副本「' + r.page.name + '」已创建（id ' + r.page.id + '，紧插在原页后面）；'
            + '改副本用 ui_nodes_add / ui_page_write，不会影响原页。',
        }
      }),
    }))
  }

  // HTML 导出：宿主不能 require 浏览器渲染器（lib/ui/ui-canvas.js 是浏览器侧文件），
  //   所以这里导出的是「可打开的结构文档」：页面名 + 每页 spec JSON，不伪造视觉渲染。
  function uiToolEscHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  }
  function uiToolExportHtml(projectName, project, pages) {
    const rows = pages.map(function (page) {
      return '  <section class="page" id="' + uiToolEscHtml(page.id) + '">\n'
        + '    <h2>' + uiToolEscHtml(page.name) + '</h2>\n'
        + '    <pre>' + uiToolEscHtml(JSON.stringify(page, null, 2)) + '</pre>\n'
        + '  </section>'
    }).join('\n')
    return '<!doctype html>\n'
      + '<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n'
      + '<title>UI 话布 · ' + uiToolEscHtml(projectName) + '</title>\n'
      + '<style>\n'
      + 'body{font-family:system-ui,"Microsoft YaHei",sans-serif;margin:24px;line-height:1.5;color:#222}\n'
      + 'h1{font-size:20px}h2{font-size:16px;margin-top:28px}\n'
      + '.meta{color:#666;font-size:13px}\n'
      + 'pre{background:#f6f8fa;border:1px solid #e1e4e8;border-radius:6px;padding:12px;overflow:auto;font-size:12px}\n'
      + '</style>\n</head>\n<body>\n'
      + '<h1>UI 话布导出 · ' + uiToolEscHtml(projectName) + '</h1>\n'
      + '<p class="meta">尺寸 ' + uiToolEscHtml((project.size || []).join('×')) + ' · 平台 '
      + uiToolEscHtml(project.platform) + ' · ' + pages.length + ' 页</p>\n'
      + rows + '\n'
      + '</body>\n</html>\n'
  }
