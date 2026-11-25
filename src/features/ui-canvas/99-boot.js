// UI 话布启动：自己去找 webServer 注册路由（壳不参与，删掉本目录不影响别的功能）
try {
  const webServer = ctx.get('webServer')
  if (webServer) {
    initUiHttp(ctx, webServer)
    initUiProjectHttp(ctx, webServer)
    initUiRenameHttp(ctx, webServer)
    initUiStoreHttp(ctx, webServer)   // v2：/api/canvas/ui/v2/*（JSON 项目/页面）
    initUiModules(ctx, webServer)
    console.log('[collab-canvas] ui-canvas ready, routes = /api/canvas/ui*')
  } else {
    console.warn('[collab-canvas] ui-canvas: webServer 未就绪，跳过路由注册')
  }
} catch (e) {
  console.error('[collab-canvas] ui-canvas 启动失败（不影响其它功能）:', e && e.message)
}
