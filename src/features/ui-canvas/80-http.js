// UI 话布 HTTP：功能存在才有这些路由（删掉本目录 → 路由随之消失 ✓）
function initUiHttp(ctx, webServer) {
  // UI 话布 · 文档清单（2026-11-06）：直接扫 canvas-docs 目录里的 .md
  //   不用 /api/canvas/list：那是登记表，只有被打开过的文件才在里面（本次实测条数 0）
  //   这里要的是磁盘上所有含 ui 块的 md，直接读目录最可靠
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/ui/docs', handler: async (req, res) => {
    try {
      const dir = docsDir()
      const names = nodefs.readdirSync(dir).filter((n) => /\.md$/i.test(n))
      const out = []
      for (const name of names) {
        try {
          const md = nodefs.readFileSync(path.join(dir, name), 'utf8')
          if (md.indexOf('```ui') < 0) continue
          // rev：给客户端当首次保存的 baseRev 用（2026-11-20 加，纯新增字段 ✓ 老客户端不看它 ✓）
          out.push({ name, title: name.replace(/\.md$/i, ''), md, rev: uiSaveRev(md) })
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
      const full = path.join(docsDir(), name)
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
      httpJson(res, { ok: true, name: name, bytes: md.length, rev: uiSaveRev(md) })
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
