// UI 话布的模块源码路由（自注册）——只发属于本功能的文件
//   路由 = /api/canvas/ui/<文件名>
//   2026-11-26：v1 的 ui-view.js 已删除，只剩 渲染器 ui-canvas.js + v2 视图 ui-view2.js
function initUiModules(ctx, webServer) {
  // 模块源码：运维/调试用（刷新页面即可拿到最新，无需重启）
  ;['ui/ui-canvas.js', 'ui/ui-view2.js'].forEach(function (modFile) {
    ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/canvas/' + modFile, handler: async (req, res) => {
      try {
        const srcPath = new URL('../lib/' + modFile, import.meta.url)
        const src = nodefs.readFileSync(srcPath, 'utf8')
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' })
        res.end(src)
      } catch (e) { httpError(res, 500, { ok: false, error: e.message }) }
    }}))
  })
}
