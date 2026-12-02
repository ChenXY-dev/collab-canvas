// UI 话布启动：自己去找 webServer 注册路由（壳不参与，删掉本目录不影响别的功能）
//   2026-11-26：v1（md 版）路由已全部删除，只剩 v2 的 JSON 项目/页面接口
//   2026-12-02：再注册一组模型可见工具 ui_*（不依赖 webServer，别的会话的 AI 也能用）
try {
  initUiTools(ctx)   // 50-tools.js：ui_projects / ui_page_read / ui_nodes_add / ui_export …
} catch (e) {
  console.error('[collab-canvas] ui-canvas: ui_* 工具注册失败（不影响其它功能）:', e && e.message)
}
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
