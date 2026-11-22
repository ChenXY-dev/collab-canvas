// 生成"真实浏览器预览页"：模块用 <script src> 外部引用（避免内联转义问题），真 Edge 渲染截图。
const fs = require('fs')
const path = require('path')
const os = require('os')

const ROOT = path.join(__dirname, '..')
const OUT = path.join(os.tmpdir(), 'ccv-preview')
fs.mkdirSync(OUT, { recursive: true })

// 1) 把两个模块拷到预览目录
fs.copyFileSync(path.join(ROOT, 'lib/ui/ui-canvas.js'), path.join(OUT, 'ui-canvas.js'))
fs.copyFileSync(path.join(ROOT, 'lib/ui/ui-view.js'), path.join(OUT, 'ui-view.js'))

const md = [
  '# 示例文档',
  '',
  '```ui',
  JSON.stringify({
    screen: 'settings',
    platform: 'web',
    size: [400, 900],
    root: {
      type: 'col',
      id: 'root',
      children: [
        { type: 'text', id: 'h', text: '设置', size: 22, weight: 700 },
        { type: 'row', id: 'r1', children: [
          { type: 'text', id: 'l1', text: '自动保存' },
          { type: 'switch', id: 'sw', on: true }
        ] },
        { type: 'text', id: 'l2', text: '启动保存目录' },
        { type: 'input', id: 'search', placeholder: '输入关键字…' },
        { type: 'divider', id: 'd1' },
        { type: 'button', id: 'b1', text: '保存设置', variant: 'primary', full: true }
      ]
    }
  }, null, 2),
  '```',
  ''
].join('\n')

function page(width) {
  return `<!doctype html>
<html><head><meta charset="utf-8">
<style>
  html,body{margin:0;padding:0;height:100%;background:#eef1f5;
    font:13px/1.5 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
  #host{position:absolute;left:0;top:0;width:${width}px;height:100%;background:#fff}
</style>
</head><body>
<div id="host"></div>
<script>window.__ccvSid = 'preview'</script>
<script src="ui-canvas.js"></script>
<script src="ui-view.js"></script>
<script>
(function () {
  var info = { ok: false }
  try {
    info.hasUi = !!window.__ccvUi
    info.hasView = !!window.__ccvUiView
    info.version = window.__ccvUiViewVersion || ''
    var docs = [{ id: 'a.md', path: 'a.md', title: 'A 示例', md: ${JSON.stringify(md)}, rev: '1-x' }]
    var host = document.getElementById('host')
    var view = window.__ccvUiView.mount(host, { docs: docs, onSave: function () {} })
    info.ok = true
    info.buttons = document.querySelectorAll('.uiv-hbtn').length
    info.stamp = (document.querySelector('.uiv-ver') || {}).textContent || ''
    info.stageKids = (document.querySelector('.uiv-stage') || { children: [] }).children.length
    info.top = (document.querySelector('[data-ccv-uiv]') || { style: {} }).style.getPropertyValue('--uiv-top')
  } catch (e) {
    info.err = e && (e.stack || e.message)
    var pre = document.createElement('pre')
    pre.style.cssText = 'color:#c00;padding:12px;white-space:pre-wrap;font-size:11px'
    pre.textContent = info.err
    document.body.appendChild(pre)
  }
  window.__previewInfo = info
  document.title = JSON.stringify(info)
})()
</script>
</body></html>`
}

for (const w of [860, 1200, 600]) {
  const p = path.join(OUT, 'w' + w + '.html')
  fs.writeFileSync(p, page(w))
  console.log('  wrote ' + p)
}
console.log('OUT=' + OUT)
