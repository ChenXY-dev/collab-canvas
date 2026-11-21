const fs = require('fs')
const p = 'lib/ui/ui-view.js'
let v = fs.readFileSync(p, 'utf8')

// 找到 onDragUp 里的 resize 分支，整体换成"只改 w/h"（和 Shift 拖动同一套逻辑 ✓ 已验证有效）
const start = v.indexOf("      if (d.mode === 'resize') {")
if (start < 0) { console.log('  NG 起点'); process.exit(1) }
const endMark = "      } else {\n        if (p.cx != null) patch.cx"
const end = v.indexOf(endMark)
if (end < 0) { console.log('  NG 终点'); process.exit(1) }

const block = [
  "      if (d.mode === 'resize') {",
  "        // 2026-11-07：改回"只改宽高"（和 Shift 拖动同一套 ✓ 已验证有效）",
  "        //   bottom 锚点那套在有拉伸锚点的元素上会算出极端值 → 看着像"没反应"",
  "        var axr = d.axis || 'xy'",
  "        var oldW = (p.w != null) ? p.w : ((d.el && d.el.offsetWidth) || 120)",
  "        var oldH = (p.h != null) ? p.h : ((d.el && d.el.offsetHeight) || 40)",
  "        if (axr === 'x' || axr === 'rx') patch.w = Math.min(2000, Math.max(8, Math.round(oldW + d.accX)))",
  "        else if (axr === 'y' || axr === 'ry') patch.h = Math.min(2000, Math.max(8, Math.round(oldH + d.accY)))",
  '        else {',
  "          patch.w = Math.min(2000, Math.max(8, Math.round(oldW + d.accX)))",
  "          patch.h = Math.min(2000, Math.max(8, Math.round(oldH + d.accY)))",
  '        }'
].join('\n')

v = v.slice(0, start) + block + v.slice(end)
fs.writeFileSync(p, v)
console.log('  OK 手柄缩放改成只改 w/h（与 Shift 一致）')
