// 壳：只做装配。功能在 apply() 里已被逐个调用（见 build 生成的外层），
// 这里只留一条启动日志 + 一句说明 —— 壳里不许出现任何业务符号 ✓
try {
  console.log('[collab-canvas]', 'shell ready · features = docs/ui（按目录存在与否自动装配）', 'docsDir =', k.paths.docsDir())
} catch (e) {
  console.error('[collab-canvas]', 'shell 启动日志失败（不影响功能）:', e && e.message)
}
