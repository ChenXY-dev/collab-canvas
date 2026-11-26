// 2026-11-26：v1 的 20-projects.js 已删除，但 40-store.js 仍在用项目名校验 → 把它搬进来
//   （行为与 v1 完全一致：非空、≤60、不含 .. / 路径分隔符 / 控制字符 / Windows 非法字符、
//     不以点开头、不以点或空格结尾、非 Windows 保留设备名；返回 '' = 合法，否则给用户看的原因）

const UI_PROJECT_NAME_MAX = 60
const UI_PROJECT_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

function uiProjectNameError(name) {
  const s = String(name == null ? '' : name)
  if (!s) return '项目名不能为空'
  if (s.length > UI_PROJECT_NAME_MAX) return '项目名太长（最多 ' + UI_PROJECT_NAME_MAX + ' 个字符）'
  if (s.indexOf('..') >= 0) return '项目名不能包含 ..'
  if (s.indexOf('/') >= 0 || s.indexOf('\\') >= 0) return '项目名不能包含路径分隔符（/ 或 \\）'
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 32 || (c >= 127 && c < 160)) return '项目名不能包含控制字符'
  }
  if (/[<>:"|?*]/.test(s)) return '项目名不能包含 Windows 非法字符（< > : " | ? *）'
  if (s.charAt(0) === '.') return '项目名不能以点开头'
  const last = s.charAt(s.length - 1)
  if (last === '.' || last === ' ') return '项目名不能以点或空格结尾'
  if (UI_PROJECT_RESERVED_RE.test(s)) return '项目名不能使用 Windows 保留名（CON/PRN/AUX/NUL/COM1-9/LPT1-9）'
  return ''
}
