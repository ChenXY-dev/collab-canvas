// UI 话布与共享内核之间唯一的缝：只取内核的路径与 HTTP 辅助
//   铁律：本功能不得使用文档侧的任何状态或写盘函数（守卫会检查）
const docsDir = k.paths.docsDir
const { httpJson, httpError, httpReadJson } = k.http
