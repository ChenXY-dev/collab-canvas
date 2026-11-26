// UI 话布启动：自己去找 webServer 注册路由（壳不参与，删掉本目录不影响别的功能）
//   2026-11-26：v1（md 版）路由已全部删除，只剩 v2 的 JSON 项目/页面接口
try {
  const webServer = ctx.get('webServer')
  if (webServer) {
    initUiStoreHttp(ctx, webServer)   // v2：/api/canvas/ui/v2/*（JSON 项目/页面）
    initUiModules(ctx, webServer)     // 渲染器 + v2 视图源码
    console.log('[collab-canvas] ui-canvas(v2) ready, routes = /api/canvas/ui/v2/*')
  } else {
    console.warn('[collab-canvas] ui-canvas: webServer 未就绪，跳过路由注册')
  }
} catch (e) {
  console.error('[collab-canvas] ui-canvas 启动失败（不影响其它功能）:', e && e.message)
}
