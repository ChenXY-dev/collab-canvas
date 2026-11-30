// UI 话布与共享内核之间唯一的缝：只取内核的路径与 HTTP 辅助
//   铁律：本功能不得使用文档侧的任何状态或写盘函数（守卫会检查）
//   2026-11-30 审查：原来这里还绑了一个 docsDir，但**全功能一次都没用过** ——
//     未使用的缝等于"邀请别人来跨侧取路径"，已删除（守卫会盯着不许再加回来）
const uiProjectsDir = k.paths.uiProjectsDir   // v2：<workspace>/ui-projects（JSON 项目/页面）
const { httpJson, httpError, httpReadJson } = k.http
