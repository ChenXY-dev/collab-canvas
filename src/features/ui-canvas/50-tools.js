  // ── UI 话布 v2 · 模型可见工具（ui_*，2026-12-02）────────────────────────
  //   为什么有这一层：数据层（40-store.js）只挂了 HTTP 路由（给浏览器面板用），
  //   别的会话里的 AI 根本**看不到**「UI 话布」这个能力。这里把同一套 store 函数
  //   包装成 10 个工具，让 AI 能直接生成/修改设计稿数据。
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
    notes: 1, root: 1, createdAt: 1, updatedAt: 1,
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
  function uiToolStoreFail(r) {
    const status = r && r.status
    const code = status === 404 ? 'E_NOT_FOUND'
      : status === 409 ? 'E_CONFLICT'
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

  // ── 工具定义 ───────────────────────────────────────────────────────────
  function initUiTools(ctx) {
    if (!ctx || !ctx.tools || typeof ctx.tools.register !== 'function') {
      console.warn('[collab-canvas] ui-canvas: ctx.tools 不可用，跳过 ui_* 工具注册')
      return
    }

    // 1) ui_projects：列全部项目（尺寸/平台/页面数/页面名）
    ctx.tools.register(defineTool({
      name: 'ui_projects',
      description: '列出 UI 话布里的全部设计稿项目（尺寸/平台/页面数/页面名）。'
        + '当用户提到"UI 话布/设计稿/界面稿/UI 原型"，或要接着改某个已有界面时，先调用它了解现状。'
        + '这是 UI 设计稿数据（ui_* 工具组），不是 Markdown 话布文档（canvas_* 工具组）。',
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
        + '建完用 ui_page_create 建第一页。',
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
        + '建完用 ui_nodes_add 加控件，或用 ui_page_write 整页替换。',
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
        + '不确定页面 id 或名字时先调用它；ui_page_read / ui_node_update 的 page 参数可以传这里的 id 或名字。',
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
        + '改页面前必须先读；ui_page_write 的 baseVersion 就用这里返回的 rev。page 可传页面 id 或页面名。',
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
        + '字段白名单/深度/节点数校验不过则**不落盘**。只想改一两个字段用 ui_node_update，只想加节点用 ui_nodes_add。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名' },
        spec: { type: 'json', required: true, description: '完整页面 JSON（name/size/platform/paper/notes/root 等）' },
        baseVersion: { type: 'string', description: '期望的 rev（来自 ui_page_read），不符则冲突拒绝、不落盘' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        // 入参是冻结的（见 uiToolClone 的注释）→ 先深拷贝，校验/补 id 都在副本上做
        const spec = uiToolClone(args.spec)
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

    // 7) ui_nodes_add：往容器追加节点
    ctx.tools.register(defineTool({
      name: 'ui_nodes_add',
      description: '往 UI 话布某页的容器节点里追加一个或多个控件节点（parent 缺省 root）。'
        + '节点 id 可省略，会自动生成稳定且唯一的 id；未知字段/超深/超量会被拒且**不落盘**。'
        + '适合"在卡片里加标题和按钮"这类增量编辑；整页重画用 ui_page_write。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名' },
        parent: { type: 'string', description: '容器节点路径，缺省 root（例 root.children[0]）' },
        nodes: { type: 'array', items: { type: 'json' }, required: true, description: '节点对象数组（可省略 id）' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const parentPath = uiToolStr(args, 'parent') || 'root'
        let nodes = args.nodes
        if (typeof nodes === 'string') {
          try { nodes = JSON.parse(nodes) } catch (_) {
            return uiToolFail('E_BAD_ARGS', 'nodes 必须是节点对象数组（收到的是无法解析的字符串）')
          }
        }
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
        const got = uiToolReadPage(projectName, args.page)
        if (!got.ok) return got.fail
        const page = got.page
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
        return {
          ok: true,
          id: page.id,
          parent: target.nodePath,
          added: added.length,
          ids: added.map(function (n) { return n.id }),
          children: parent.children.length,
          rev: w.rev,
          updatedAt: page.updatedAt,
          hint: '已追加 ' + added.length + ' 个节点。接下来可用 ui_node_update 按 path 继续微调。',
        }
      }),
    }))

    // 8) ui_node_update：按路径改字段
    ctx.tools.register(defineTool({
      name: 'ui_node_update',
      description: '按路径修改 UI 话布某页一个节点的字段（如 root.children[0].text → "登录"）。'
        + '只改指定字段、其余不动；传 null 删除字段。路径语法与面板一致，字段必须在该控件白名单里。',
      parameters: {
        project: { type: 'string', required: true, description: '项目名（来自 ui_projects）' },
        page: { type: 'string', required: true, description: '页面 id 或页面名' },
        path: { type: 'string', required: true, description: '节点路径（例 root.children[0]；字段用 root.gap）' },
        patch: { type: 'json', required: true, description: '要改的字段对象，如 {text:"登录", role:"h1"}；null 表示删除字段' },
      },
      output: UI_TOOL_OUTPUT,
      execute: uiToolWrap(async function (args) {
        const projectName = uiToolStr(args, 'project')
        if (!projectName) return uiToolFail('E_BAD_ARGS', 'project 必须为非空字符串（项目名）')
        const nodePath = uiToolStr(args, 'path')
        if (!nodePath) return uiToolFail('E_BAD_ARGS', 'path 必须为非空字符串（例 root.children[0]）')
        // 入参是冻结的（见 uiToolClone 的注释）→ 深拷贝，避免把冻结的值塞进页面树
        const patch = uiToolClone(args.patch)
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
        + '删除前会备份旧版本；只想改内容/隐藏控件时用 ui_node_update。',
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
        + 'format=html 导出可直接打开的静态 HTML（含每页 spec）。用户要"导出/打包/给我文件"时调用。',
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
