// UI 话布的模块源码路由（自注册）——只发属于本功能的文件
//   路由 = /api/canvas/ui/<文件名>（ui-canvas.js / ui-view.js = v1；ui-view2.js = v2 新视图）
function initUiModules(ctx, webServer) {
  // 模块源码：运维/调试用（刷新页面即可拿到最新，无需重启）
  ;['ui/ui-canvas.js', 'ui/ui-view.js', 'ui/ui-view2.js'].forEach(function (modFile) {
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
