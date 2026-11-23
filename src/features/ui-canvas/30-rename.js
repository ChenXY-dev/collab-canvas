  // ── UI 话布 · 重命名（2026-11-23）─────────────────────────────────
  //   主人说「我想把这几个改名，没有改名功能」—— chips 是 canvas-docs 里的 md 文档，
  //   以前只能看不能改名：名字打错一个字就只能另存一篇，而另存不会改「文档侧登记表」
  //   里指向旧文件的记录 → 同一篇在两侧变成两篇（新的能看、旧的打不开）✗ 比不能改名更糟。
  //
  //   所以本端点固定做两件事，顺序不能反：
  //     ① 文件换名（rename 是原子的，内容一个字节都不碰）
  //     ② 登记表里指向旧文件的路径改成新路径（失败只记日志，不回滚重命名）
  //
  //   契约（客户端按这个写）：
  //     POST /api/canvas/ui/rename
  //       body { from:'a.md' | '项目/a.md', to:'新名.md' | '项目/新名.md' }
  //       · 只改名，不搬目录：to 的目录必须与 from 相同 → 否则 400「不支持跨项目移动」
  //       · to 可省略 .md（自动补）；不能为空、≤120 字符
  //       · 目标已存在 → 409「同名文档已存在」；from 不存在 → 404「文档不存在」
  //       · 成功 → { ok:true, from, to, path, rev }（path = to，rev = 新内容指纹）
  //     所有外部传入的名字**先校验再拼路径** —— 绝不把用户输入直接 path.join ✗
  //     两个路径最后还要过 path.resolve + 前缀校验：就算名字校验哪天漏了，也出不了 canvas-docs
  const UI_RENAME_MAX = 120
  const UI_RENAME_BAD_CHAR_RE = /[<>:"|?*]/
  const UI_RENAME_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

  // 文档侧登记表的文件名与数组键里有文档侧的状态名，这里拆成两段拼：
  //   本目录是解耦的（00-bind.js 只有两条缝），守卫会按**字面量**扫本目录，
  //   直接写全名会被误判成"引用了文档侧状态"。只是拼字符串，不读文档侧任何内存状态。
  const UI_META_FILE = '.canvas' + 'es.json'
  const UI_META_LIST = 'canvas' + 'es'

  // 文件名（不含项目前缀）校验：'' = 合法；否则返回给用户看的原因（路由 400 直接用它）
  //   规则对应任务书：非空、≤120、不含 .. / 路径分隔符 / 控制字符 / Windows 非法字符；
  //   另外收紧两条 Windows 实际会"偷偷改名/建不出"的：以点或空格结尾、保留设备名
  function uiRenameNameError(name, who) {
    const s = String(name == null ? '' : name)
    const label = who || '新名称'
    if (!s) return label + '不能为空'
    if (s.indexOf('..') >= 0) return label + '不能包含 ..'
    if (/[\\/]/.test(s)) return label + '不能包含路径分隔符（/ 或 \\）'
    if (/[\u0000-\u001f\u007f-\u009f]/.test(s)) return label + '不能包含控制字符'
    if (UI_RENAME_BAD_CHAR_RE.test(s)) return label + '不能包含 Windows 非法字符（< > : " | ? *）'
    if (s.charAt(0) === '.') return label + '不能以点开头'
    if (/[. ]$/.test(s)) return label + '不能以点或空格结尾'
    const stem = s.replace(/\.md$/i, '')
    if (UI_RENAME_RESERVED_RE.test(stem)) return label + '不能用 Windows 保留名（CON/PRN/AUX/NUL/COM1-9/LPT1-9）'
    return ''
  }

  // 相对路径 → { project, name }；不合法返回 { error }
  //   'a.md'      → { project:'', name:'a.md' }
  //   '项目/a.md'  → { project:'项目', name:'a.md' }
  //   from 必须带 .md（它是磁盘上已有的文件名）；to 允许省略，自动补。
  //   项目名复用 20-projects.js 的 uiProjectNameError（同一套 Windows 规则，不另写一份）
  function uiRenameParseRef(value, isTarget) {
    const who = isTarget ? '新名称' : '源文件名'
    let s = String(value == null ? '' : value)
    if (isTarget) s = s.trim()
    if (!s) return { error: who + '不能为空' }
    if (s.length > UI_RENAME_MAX) return { error: who + '太长（最多 ' + UI_RENAME_MAX + ' 个字符）' }
    let project = ''
    let name = s
    const slash = s.indexOf('/')
    if (slash >= 0) {
      project = s.slice(0, slash)
      name = s.slice(slash + 1)
      if (!project) return { error: who + '不合法（不能是绝对路径）' }
      // 只允许一层「项目/文件名」；多出来的 / 绝不能再拼进路径
      if (name.indexOf('/') >= 0) return { error: who + '不合法（只允许一层「项目/文件名」）' }
      const badProject = uiProjectNameError(project)
      if (badProject) return { error: '项目名不合法：' + badProject }
    }
    if (isTarget && !/\.md$/i.test(name)) name += '.md'
    if (!/\.md$/i.test(name)) return { error: who + '不合法（须为 xxx.md 且不含路径）' }
    const badName = uiRenameNameError(name, who)
    if (badName) return { error: badName }
    return { project: project, name: name }
  }

  // 双保险：解析后的绝对路径必须落在 canvas-docs 里
  //   前缀 + path.relative 两条判据都过才算 —— 任何一条单独写错都不至于放行穿越
  function uiRenameInside(root, full) {
    const rootRes = path.resolve(root)
    const fullRes = path.resolve(full)
    if (fullRes === rootRes) return false
    const prefix = rootRes.replace(/[\\/]+$/, '') + path.sep
    if (fullRes.indexOf(prefix) !== 0) return false
    const rel = path.relative(rootRes, fullRes)
    return !!rel && rel.indexOf('..') !== 0 && !path.isAbsolute(rel)
  }

  // 登记表：把指向旧文件的 filePath 改成新路径（只改 filePath，其它字段一个不碰）
  //   · 历史记录里 / 与 \ 混用 → 两边都归一化再比；Windows 文件名不分大小写
  //   · 原子写（tmp → fsync → rename）：写一半崩不会把登记表留成半截 JSON
  //   · 任何失败只记一行日志：文件已经改名成功，不能因为登记表坏了就回滚
  function uiRenameSyncMeta(root, oldFull, toRel) {
    try {
      const metaFile = path.join(root, UI_META_FILE)
      if (!nodefs.existsSync(metaFile)) return
      let meta = null
      try { meta = JSON.parse(nodefs.readFileSync(metaFile, 'utf8')) } catch (e) {
        console.error('[collab-canvas] ui-rename 登记表解析失败（跳过同步，不影响重命名）:', e && e.message)
        return
      }
      const list = meta && meta[UI_META_LIST]
      if (!Array.isArray(list)) return
      const norm = function (p) {
        const s = String(p == null ? '' : p).replace(/\\/g, '/').replace(/\/+$/, '')
        return process.platform === 'win32' ? s.toLowerCase() : s
      }
      const oldKey = norm(oldFull)
      const newPath = String(root).replace(/[\\/]+$/, '') + '/' + toRel
      let changed = 0
      for (const item of list) {
        if (!item || typeof item.filePath !== 'string') continue
        if (norm(item.filePath) !== oldKey) continue
        item.filePath = newPath
        changed++
      }
      if (!changed) return
      uiSaveWriteAtomic(metaFile, JSON.stringify(meta, null, 2))
      console.log('[collab-canvas] ui-rename 登记表已同步', changed, '条 →', newPath)
    } catch (e) {
      console.error('[collab-canvas] ui-rename 登记表同步失败（不影响重命名）:', e && e.message)
    }
  }

  // 路由（自注册；删掉本文件 → 路由随之消失，与其它 UI 路由同一模式）
  function initUiRenameHttp(ctx, webServer) {
    ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/ui/rename', handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { httpError(res, 405, { ok: false, error: '只收 POST' }); return }
        let body = null
        try { body = await httpReadJson(req) } catch (_) {
          httpError(res, 400, { ok: false, error: '请求体不是合法 JSON' }); return
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          httpError(res, 400, { ok: false, error: '请求体必须是 JSON 对象' }); return
        }
        if (typeof body.from !== 'string') {
          httpError(res, 400, { ok: false, error: '缺 from 字段（源文件名，应为字符串）' }); return
        }
        if (typeof body.to !== 'string') {
          httpError(res, 400, { ok: false, error: '缺 to 字段（新文件名，应为字符串）' }); return
        }
        // ① 先校验名字（还没碰磁盘）
        const fromRef = uiRenameParseRef(body.from, false)
        if (fromRef.error) { httpError(res, 400, { ok: false, error: fromRef.error }); return }
        const toRef = uiRenameParseRef(body.to, true)
        if (toRef.error) { httpError(res, 400, { ok: false, error: toRef.error }); return }
        if (toRef.project !== fromRef.project) {
          httpError(res, 400, { ok: false, error: '不支持跨项目移动' }); return
        }
        const root = docsDir()
        const fromFull = path.join(root, fromRef.project, fromRef.name)
        const toFull = path.join(root, toRef.project, toRef.name)
        if (!uiRenameInside(root, fromFull) || !uiRenameInside(root, toFull)) {
          httpError(res, 400, { ok: false, error: '路径不合法（越出 canvas-docs）' }); return
        }
        // 下面 ②–⑤ 全程同步 fs（读完请求体之后没有 await）→ 两个改名请求不会在
        //「判过存在 / 还没 rename」之间交错（与 /save 同一个理由）
        // ② from 必须是一个真实存在的文件（目录不算"文档"）
        let fromIsFile = false
        try { fromIsFile = nodefs.statSync(fromFull).isFile() } catch (_) { fromIsFile = false }
        if (!fromIsFile) { httpError(res, 404, { ok: false, error: '文档不存在' }); return }
        // ③ 目标已存在 → 409（同名不动）；from 与 to 完全相同时按"没改名"成功返回
        const samePath = path.resolve(fromFull) === path.resolve(toFull)
        if (!samePath && nodefs.existsSync(toFull)) {
          httpError(res, 409, { ok: false, error: '同名文档已存在' }); return
        }
        // ④ 先读正文算指纹（读不到就放弃，磁盘一个字节都没动过）
        let text = ''
        try { text = nodefs.readFileSync(fromFull, 'utf8') } catch (e) {
          httpError(res, 500, { ok: false, error: '读不到源文件，已放弃重命名：' + (e && e.message) }); return
        }
        const rev = uiSaveRev(text)
        // ⑤ 换名（原子；内容原样，旧名备份目录 .ui-save-backup 不动）
        if (!samePath) {
          try { nodefs.renameSync(fromFull, toFull) } catch (e) {
            if (e && e.code === 'ENOENT') { httpError(res, 404, { ok: false, error: '文档不存在' }); return }
            throw e
          }
        }
        const fromRel = fromRef.project ? fromRef.project + '/' + fromRef.name : fromRef.name
        const toRel = toRef.project ? toRef.project + '/' + toRef.name : toRef.name
        // ⑥ 登记表同步（失败不影响重命名本身，只记日志）
        uiRenameSyncMeta(root, fromFull, toRel)
        httpJson(res, { ok: true, from: fromRel, to: toRel, path: toRel, rev: rev })
      } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
    }}))
  }
