// UI 话布 HTTP：功能存在才有这些路由（删掉本目录 → 路由随之消失 ✓）
function initUiHttp(ctx, webServer) {
  // UI 话布 · 文档清单（2026-11-06）：直接扫 canvas-docs 目录里的 .md
  //   不用 /api/canvas/list：那是登记表，只有被打开过的文件才在里面（本次实测条数 0）
  //   这里要的是磁盘上所有含 ui 块的 md，直接读目录最可靠
  //
  //   2026-11-22 两个**纯新增**查询参数（不带参数时行为与以前逐字节一致 ✓ 老客户端不看它们 ✓）：
  //     ?all=1   → 连"没有 ui 块"的 .md 也返回，并给每篇带 hasUi
  //                用途：客户端区分两种空态（"还没有任何文档" vs "这篇没有块"，见 P0-4）
  //     ?meta=1  → 不返回 md 正文，只回 name/title/rev/hasUi
  //                用途：外部改动探测每 8 秒拉一次（P1-6），不该拖着整篇正文跑
  //
  //   2026-11-23 「项目」（目录即项目）再**纯新增**一个查询参数 ?project=：
  //     不传          → 与旧版完全一致（根目录 .md，默认只回含 ui 块的）
  //     ?project=      → 空串 = 默认项目（同样是根目录；请求体与不传逐字节相同）
  //     ?project=xxx   → xxx 目录下**一层**的 .md
  //     每篇新增 project 字段（'' = 默认项目，其余 = 目录名）；name 仍是文件名，
  //     旧客户端只多看到一个不认识的字段，行为不变 ✓
  //     名字先过 uiProjectNameError 再拼路径 —— 路径穿越一律 400 ✓
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/ui/docs', handler: async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x')
      const withAll = url.searchParams.get('all') === '1'
      const metaOnly = url.searchParams.get('meta') === '1'
      const projectParam = url.searchParams.get('project')
      let project = ''
      let dir = docsDir()
      // 不传 project → **一个新增函数都不调用**，直接走旧代码路径（"行为不变"的硬保证 ✓）
      if (projectParam !== null) {
        project = projectParam
        // 空串合法 = 默认项目；非空必须是合法项目名
        if (project !== '') {
          const bad = uiProjectNameError(project)
          if (bad) { httpError(res, 400, { ok: false, error: bad }); return }
          // 目录不存在 → 空列表（列表以 /projects 为准；这里不报错，避免并发建/删项目时界面闪错）
          if (!uiProjectDirExists(docsDir(), project)) { httpJson(res, { ok: true, docs: [] }); return }
        }
        dir = uiProjectDir(docsDir(), project)
      }
      const names = nodefs.readdirSync(dir).filter((n) => /\.md$/i.test(n))
      const out = []
      for (const name of names) {
        try {
          const md = nodefs.readFileSync(path.join(dir, name), 'utf8')
          const hasUi = md.indexOf('```ui') >= 0
          if (!withAll && !hasUi) continue
          const item = {
            name, title: name.replace(/\.md$/i, ''),
            // rev：给客户端当首次保存的 baseRev 用（2026-11-20 加，纯新增字段 ✓ 老客户端不看它 ✓）
            rev: uiSaveRev(md),
            // hasUi（2026-11-22）：空态卡片用它区分"没文档"和"这篇没块"
            hasUi,
          }
          if (!metaOnly) item.md = md
          // project（2026-11-23）：新增字段放在对象**末尾** → 去掉它之后与旧版响应逐字节相同 ✓
          item.project = project
          out.push(item)
        } catch (_) {}
      }
      httpJson(res, { ok: true, docs: out })
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  // UI 话布 · 按文件名保存（2026-11-07，2026-11-20 加数据安全三件套）
  //   不用 /api/canvas/write：它要 id + knownVer；2026-11-20 起缺 id 直接 400
  //   （以前会回落到当前活动画布 → 传 path 时写错文件，见 09-http.js 那条注释）
  //
  //   为什么必须加冲突检测：本端点收的是**整篇快照**。两个人（或人 + AI）同时
  //   开着同一篇时，后保存的那份会把先保存的整段吞掉，而双方界面都显示"保存成功"
  //   ✗✗ —— 静默丢数据，最难查。所以：
  //     body { name, md, baseRev? }   baseRev = 客户端上次拿到的 rev
  //     · baseRev 缺省/空串 → 旧客户端，照旧允许写（向后兼容 ✓）
  //     · baseRev 给了但与磁盘现内容不符 → 409 + 当前内容一并回传，谁也别默默覆盖
  //     · 成功 → { ok:true, name, bytes, rev }（rev 供下次 baseRev 用）
  //   2026-11-23 「目录即项目」：body 再加一个**可选**的 project 字段（不传 = 根目录，老行为不变）
  //     { name, md, baseRev?, project? }   project = '' 或项目目录名（同样先校验再拼路径）
  //     为什么必须加：项目里的 概述.md 与根目录的 概述.md 同名；不带 project 就会把项目文档
  //     静默写到根目录（= 写错文件还不报错 ✗）→ 冲突检测/备份/原子写全部照旧，只是目录不同
  //   覆盖顺序：算指纹 → 校验冲突 → 备份旧内容 → tmp+fsync+rename 原子替换。
  //   全程同步 fs 调用（中间没有 await）→ 并发两次保存不会交错。
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/ui/save', handler: async (req, res) => {
    try {
      if (req.method !== 'POST') { httpError(res, 405, { ok: false, error: '只收 POST' }); return }
      const body = await httpReadJson(req)
      const name = String((body && body.name) || '')
      const md = (body && typeof body.md === 'string') ? body.md : null
      if (!name || !/\.md$/i.test(name) || /[\\/]/.test(name)) {
        httpError(res, 400, { ok: false, error: '文件名不合法（须为 xxx.md 且不含路径）' }); return
      }
      if (md === null) { httpError(res, 400, { ok: false, error: '缺 md 字段' }); return }
      const project = (body && body.project != null) ? String(body.project) : ''
      if (project !== '') {
        const bad = uiProjectNameError(project)
        if (bad) { httpError(res, 400, { ok: false, error: bad }); return }
        if (!uiProjectDirExists(docsDir(), project)) { httpError(res, 404, { ok: false, error: '项目不存在' }); return }
      }
      const full = path.join(docsDir(), project, name)
      // ① 读磁盘现内容（冲突比对 + 备份都要它）。读失败就**放弃保存**：
      //    读不到 = 既没法判冲突也没法备份 → 盲写就是覆盖别人的东西
      let oldText = null
      try {
        if (nodefs.existsSync(full) && nodefs.statSync(full).isFile()) oldText = nodefs.readFileSync(full, 'utf8')
      } catch (e) {
        httpError(res, 500, { ok: false, error: '读不到当前文件，已放弃保存（避免盲覆盖）：' + (e && e.message) })
        return
      }
      const currentRev = (oldText === null) ? null : uiSaveRev(oldText)
      // ② 冲突检测（只对"给了 baseRev"的调用生效）
      const baseRev = (body && body.baseRev != null) ? String(body.baseRev) : ''
      if (baseRev && (currentRev === null || baseRev !== currentRev)) {
        // 把当前内容一并回传：客户端可以提示「已被改过」并直接重载，不用再发一次请求
        httpError(res, 409, {
          ok: false, code: 'conflict', error: '文件已被修改',
          current: { rev: currentRev, md: oldText },
        })
        return
      }
      // ③ 覆盖前备份（失败不影响主流程）
      if (oldText !== null) uiSaveBackup(full, oldText)
      // ④ 原子替换
      uiSaveWriteAtomic(full, md)
      httpJson(res, { ok: true, name: name, project: project, bytes: md.length, rev: uiSaveRev(md) })
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))
  // UI 话布 · 备份列表（2026-11-22 · 给"后悔药"开一个界面入口）
  //   评审 C-11 / P0-3：备份其实一直有（每次覆盖前 uiSaveBackup 写在 .ui-save-backup），
  //   但只在隐藏目录里，界面上没有一个字 —— 等于没有。
  //   本端点**只读**：解析备份文件名（<name>.md.<YYYYMMDD>T<HHmmssSSS>[-n].bak）成
  //   时间/大小/rev，并把正文一起回给客户端。
  //   "恢复"不在这里新开写盘路径 —— 客户端拿到正文后走已有的 /save（覆盖前宿主还会再
  //   备份一份当前内容）→ 恢复本身也是可撤回的，不新增丢数据的可能。
  //     GET /api/canvas/ui/backups             → 所有文档的备份
  //     GET /api/canvas/ui/backups?name=x.md   → 只看这一篇
  //     GET /api/canvas/ui/backups?project=xxx → 看某个项目目录里的备份（2026-11-23 新增，可空 = 根目录）
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/ui/backups', handler: async (req, res) => {
    try {
      if (req.method && req.method !== 'GET') { httpError(res, 405, { ok: false, error: '只收 GET' }); return }
      const url = new URL(req.url, 'http://x')
      const want = String(url.searchParams.get('name') || '')
      if (want && (!/\.md$/i.test(want) || /[\\/]/.test(want))) {
        httpError(res, 400, { ok: false, error: '文件名不合法（须为 xxx.md 且不含路径）' }); return
      }
      const projectParam = url.searchParams.get('project')
      const project = projectParam === null ? '' : projectParam
      if (project !== '') {
        const bad = uiProjectNameError(project)
        if (bad) { httpError(res, 400, { ok: false, error: bad }); return }
        if (!uiProjectDirExists(docsDir(), project)) { httpError(res, 404, { ok: false, error: '项目不存在' }); return }
      }
      const dir = path.join(docsDir(), project, UI_BACKUP_DIR)
      let files = []
      try { files = nodefs.readdirSync(dir) } catch (_) { files = [] }
      const re = /^(.+\.md)\.(\d{8})T(\d{9})(?:-(\d+))?\.bak$/i
      const groups = new Map()
      for (const f of files) {
        const m = re.exec(f)
        if (!m) continue                       // 手工放的 .bak（如 .manual-restore.bak）不算
        const name = m[1]
        if (want && name !== want) continue
        let bytes = 0, md = ''
        try {
          const st = nodefs.statSync(path.join(dir, f))
          bytes = st.size || 0
          md = nodefs.readFileSync(path.join(dir, f), 'utf8')
        } catch (_) { continue }
        const at = m[2].slice(0, 4) + '-' + m[2].slice(4, 6) + '-' + m[2].slice(6, 8)
          + ' ' + m[3].slice(0, 2) + ':' + m[3].slice(2, 4) + ':' + m[3].slice(4, 6)
          + '.' + m[3].slice(6, 9)
        if (!groups.has(name)) groups.set(name, [])
        groups.get(name).push({ file: f, at, stamp: m[2] + 'T' + m[3], bytes, rev: uiSaveRev(md), md })
      }
      const docsOut = []
      for (const entry of groups.entries()) {
        const name = entry[0], list = entry[1]
        // 新的在前（stamp 定宽 → 字典序就是时间序）
        list.sort((a, b) => (a.stamp < b.stamp ? 1 : a.stamp > b.stamp ? -1 : 0))
        docsOut.push({ name, backups: list })
      }
      docsOut.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      httpJson(res, { ok: true, dir, docs: docsOut })
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))

  // UI 话布整页（2026-11-06）：/api/canvas/ui → lib/ui/ui-page.html
  //   ⚠️ 上一版把这段连同模块循环一起删掉了 ✗ 导致页面 401 ✓ 现在单独加回来 ✓
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/ui', handler: async (req, res) => {
    try {
      const pagePath = new URL('../lib/ui/ui-page.html', import.meta.url)
      const html = nodefs.readFileSync(pagePath, 'utf8')
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' })
      res.end(html)
    } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
  }}))

}
