  // ── 「项目」数据模型（2026-11-23）：canvas-docs/ 下的一级子目录 = 一个项目 ─────
  //   为什么用目录而不是登记表：主人要「开新项目」有选项，而目录天然可建、可删、可同步；
  //   也**不给任何文档搬家** —— 根目录下的 .md 属于「默认项目」(project = '')，
  //   项目里的文档 path 仍是相对 canvas-docs 的路径（如 我的项目/概述.md），既有文件一个都不动 ✓
  //
  //   与文档侧共享内核的唯一缝（00-bind.js）保持一致：这里只用 docsDir + HTTP 辅助，
  //   不读登记表、不碰文档侧的任何状态 ✓
  //   所有外部传入的名字**先校验再拼路径** —— 绝不把用户输入直接 path.join ✗
  const UI_PROJECT_DEFAULT_TITLE = '默认项目'
  const UI_PROJECT_OVERVIEW = '概述.md'
  // 项目标记文件（2026-11-24）：新建项目时写一个，好让"还没有文档的空项目"也算项目
  //   —— 主人报过「点了新建，就没了」：当时列表按"有 .md 才算"过滤，空项目直接被藏掉 ✗
  const UI_PROJECT_MARK = '.ui-project'
  const UI_PROJECT_NAME_MAX = 60
  const UI_PROJECT_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

  // 项目名校验：'' = 合法；否则返回给用户看的原因（路由 400 直接用它）
  //   规则对应任务书：非空、≤60、不含 .. / 路径分隔符 / 控制字符 / Windows 非法字符；
  //   另外收紧三条 Windows 实际会"偷偷改名/建不出"的：以点开头、以点或空格结尾、保留设备名
  function uiProjectNameError(name) {
    const s = String(name == null ? '' : name)
    if (!s) return '项目名不能为空'
    if (s.length > UI_PROJECT_NAME_MAX) return '项目名太长（最多 ' + UI_PROJECT_NAME_MAX + ' 个字符）'
    if (s.indexOf('..') >= 0) return '项目名不能包含 ..'
    if (/[\\/]/.test(s)) return '项目名不能包含路径分隔符（/ 或 \\）'
    if (/[\u0000-\u001f\u007f-\u009f]/.test(s)) return '项目名不能包含控制字符'
    if (/[<>:"|?*]/.test(s)) return '项目名不能包含 Windows 非法字符（< > : " | ? *）'
    if (s.charAt(0) === '.') return '项目名不能以点开头'
    if (/[. ]$/.test(s)) return '项目名不能以点或空格结尾'
    if (UI_PROJECT_RESERVED_RE.test(s)) return '项目名不能用 Windows 保留名（CON/PRN/AUX/NUL/COM1-9/LPT1-9）'
    return ''
  }

  // 项目 → 绝对目录；默认项目就是 canvas-docs 根目录
  //   ⚠️ 调用前必须已过 uiProjectNameError ✓（本函数只做拼接，不负责校验）
  function uiProjectDir(root, project) {
    return project ? path.join(root, project) : root
  }

  function uiProjectDirExists(root, project) {
    if (!project) return true
    try { return nodefs.statSync(path.join(root, project)).isDirectory() } catch (_) { return false }
  }

  // 一个项目**一层**的 .md（不递归 —— 避免深层扫描；目录名叫 *.md 的也不算文档）
  function uiProjectDocNames(root, project) {
    const dir = uiProjectDir(root, project)
    let entries = []
    try { entries = nodefs.readdirSync(dir) } catch (_) { return [] }
    const names = []
    for (const name of entries) {
      if (!/\.md$/i.test(name)) continue
      try { if (!nodefs.statSync(path.join(dir, name)).isFile()) continue } catch (_) { continue }
      names.push(name)
    }
    return names
  }

  // count = 一层 .md 篇数；hasUi = 其中有没有含 ```ui 的文档（与 /docs 同一判据 ✓）
  function uiProjectStats(root, project) {
    const dir = uiProjectDir(root, project)
    const names = uiProjectDocNames(root, project)
    let hasUi = false
    for (const name of names) {
      try {
        if (nodefs.readFileSync(path.join(dir, name), 'utf8').indexOf('```ui') >= 0) { hasUi = true; break }
      } catch (_) {}
    }
    return { count: names.length, hasUi: hasUi }
  }

  // 项目列表：默认项目永远排第一；其余是**含有 .md** 的一级子目录（按名字排序）
  //   · 以 . 开头的是内部目录（保存备份等）→ 不列
  //   · 没有 .md 的目录不列 —— 附件目录这类基础设施目录不该出现在"项目"里，
  //     而新建项目一定会生成 概述.md，所以真项目不会漏 ✓
  function uiProjectList(root) {
    const def = uiProjectStats(root, '')
    const out = [{ name: '', title: UI_PROJECT_DEFAULT_TITLE, count: def.count, hasUi: def.hasUi }]
    let entries = []
    try { entries = nodefs.readdirSync(root, { withFileTypes: true }) } catch (_) { entries = [] }
    const others = []
    for (const ent of entries) {
      if (!ent.isDirectory()) continue
      const name = ent.name
      if (name.charAt(0) === '.') continue
      if (uiProjectNameError(name)) continue
      const st = uiProjectStats(root, name)
      // 2026-11-24 主人反馈「点了新建，就没了」——空项目也要算项目
      //   判据：有 .md 或有项目标记；这样 attachments/.ui-save-backup 这类基础目录仍被排除 ✓
      const hasMark = nodefs.existsSync(path.join(root, name, UI_PROJECT_MARK))
      if (!st.count && !hasMark) continue
      others.push({ name: name, title: name, count: st.count, hasUi: st.hasUi })
    }
    // 定死顺序：同名/中文都按码元比较，三端结果一致（不依赖文件系统返回顺序）
    others.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0 })
    return out.concat(others)
  }

  // 新建项目时生成的「概述.md」：一个**能直接渲染**的合法 ui 块
  //   示例屏 = 标题 + 说明文字 + 两个按钮（任务书要求）；JSON.stringify 负责转义项目名，
  //   项目名里带引号/反斜杠也不会把块弄成坏 JSON ✓
  function uiProjectOverview(project) {
    const spec = {
      screen: 'overview',
      platform: 'web',
      size: [400, 900],
      notes: project + ' 项目概述',
      root: {
        type: 'col',
        pad: 20,
        gap: 12,
        children: [
          { type: 'text', id: 'title', text: project, role: 'h2' },
          { type: 'text', id: 'desc', text: '把需求写在这里，再让 AI 生成 ui 块。', role: 'body' },
          { type: 'button', id: 'gen', text: '让 AI 生成界面', variant: 'primary', full: true },
          { type: 'button', id: 'edit', text: '先手改这份概述', variant: 'ghost', full: true },
        ],
      },
    }
    return [
      '# ' + project + ' · 概述',
      '',
      '把需求写在这里，再让 AI 生成 ui 块。',
      '',
      '```ui',
      JSON.stringify(spec, null, 2),
      '```',
      '',
      '## 待改（注释）',
      '',
      '- [ ] 把上面的示例屏换成真实需求',
      '',
    ].join('\n')
  }

  // 项目路由（2026-11-23）：功能存在才有这些路由（删掉本目录 → 路由随之消失 ✓）
  function initUiProjectHttp(ctx, webServer) {
    // GET /api/canvas/ui/projects → { ok:true, projects:[{name,title,count,hasUi}] }
    //   只读；默认项目排第一（name:'', title:'默认项目'）
    ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/ui/projects', handler: async (req, res) => {
      try {
        if (req.method && req.method !== 'GET') { httpError(res, 405, { ok: false, error: '只收 GET' }); return }
        httpJson(res, { ok: true, projects: uiProjectList(docsDir()) })
      } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
    }}))
    // POST /api/canvas/ui/project  body { name } → { ok:true, project, doc:'<name>/概述.md' }
    //   校验顺序：名字合法 → 不重名 → 建目录 → 写概述.md（用现有原子写工具）
    //   写概述失败时把刚建的目录清掉，免得留下"建了一半、以后还 409 说已存在"的死项目
    ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/ui/project', handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { httpError(res, 405, { ok: false, error: '只收 POST' }); return }
        let body = null
        try { body = await httpReadJson(req) } catch (_) { httpError(res, 400, { ok: false, error: '请求体不是合法 JSON' }); return }
        if (!body || typeof body.name !== 'string') { httpError(res, 400, { ok: false, error: '缺 name 字段（应为字符串）' }); return }
        const name = body.name.trim()
        const bad = uiProjectNameError(name)
        if (bad) { httpError(res, 400, { ok: false, error: bad }); return }
        const root = docsDir()
        const full = path.join(root, name)
        if (nodefs.existsSync(full)) { httpError(res, 409, { ok: false, error: '项目已存在' }); return }
        let created = false
        try {
          nodefs.mkdirSync(full)
          created = true
        } catch (e) {
          if (e && e.code === 'EEXIST') { httpError(res, 409, { ok: false, error: '项目已存在' }); return }
          throw e
        }
        // 2026-11-24 主人反馈：只点「新建项目」却凭空多出一篇「概述」 ✗
        //   → 新建项目只建目录 + 一个项目标记，不写任何文档；需要文档请显式创建（客户端「＋ 文档」）
        try { nodefs.writeFileSync(path.join(full, UI_PROJECT_MARK), '') } catch (_) {}
        httpJson(res, { ok: true, project: name, doc: null })
      } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
    }}))
  }
