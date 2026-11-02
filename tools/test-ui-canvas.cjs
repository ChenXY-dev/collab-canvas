// UI 话布 · 渲染器测试（纯函数，不需要浏览器）
//   node tools/test-ui-canvas.cjs
const fs = require('fs')
const path = require('path')
const WS = path.join(__dirname, '..')

let pass = 0, fail = 0
function ok(cond, msg) {
  if (cond) { pass++ } else { fail++; console.log('  ✗ ' + msg) }
}
function eq(a, b, msg) { ok(a === b, msg + '（实际 ' + JSON.stringify(a) + '）') }

const src = fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-canvas.js'), 'utf8')
const mod = { exports: {} }
const win = {}
new Function('module', 'exports', 'window', src)(mod, mod.exports, win)
const UI = mod.exports

console.log('\n══ UI 话布 · 渲染器 ══')

// ── ① 解析 ────────────────────────────────────────────────
ok(UI && typeof UI.renderScreen === 'function', '导出 renderScreen')
eq(UI.parseSpec('').ok, false, '空块 → 失败')
eq(UI.parseSpec('{oops').ok, false, '坏 JSON → 失败')
ok(/JSON 解析失败/.test(UI.parseSpec('{oops').error), '坏 JSON 的报错说清原因')
eq(UI.parseSpec('{"screen":"x"}').ok, false, '缺 root → 失败')
eq(UI.parseSpec('{"screen":"x","root":{}}').ok, true, '最小合法 spec → 通过')
eq(UI.parseSpec('[1,2]').ok, false, '数组顶层 → 失败')

// ── ② 渲染基本结构 ────────────────────────────────────────
const spec = {
  screen: 'login', platform: 'web', size: [400, 900],
  theme: { bg: 'bg-layer' },
  root: {
    type: 'col', pad: 24, gap: 16, children: [
      { type: 'text', text: '欢迎回来', role: 'title' },
      { type: 'input', id: 'email', label: '邮箱', hint: 'you@example.com' },
      { type: 'input', id: 'password', label: '密码', secure: true },
      { type: 'button', id: 'submit', text: '登录', variant: 'primary', full: true },
      { type: 'divider' }
    ]
  }
}
const r = UI.renderScreen(spec)
eq(r.ok, true, '渲染成功')
ok(r.width === 400 && r.height === 900, '尺寸取自 spec.size')
ok(r.html.indexOf('data-ui-screen="login"') >= 0, '外层带 screen 标记')
ok(r.html.indexOf('data-ui-path="login"') >= 0, '根节点路径 = screen')
ok(r.html.indexOf('data-ui-path="login.email"') >= 0, 'input 路径带 id')
ok(r.html.indexOf('data-ui-path="login.submit"') >= 0, 'button 路径带 id')
ok(r.html.indexOf('欢迎回来') >= 0, '文字被渲染')
ok(r.html.indexOf('you@example.com') >= 0, '占位文字被渲染')
ok(r.html.indexOf('--dsw-alias-brand-primary') >= 0, '主按钮用宿主 token')

// ── ③ 缩放 ────────────────────────────────────────────────
const r2 = UI.renderScreen(spec, { scale: 0.8 })
eq(r2.width, 320, 'scale 0.8 → 宽 320')
ok(r2.html.indexOf('transform:scale(0.8)') >= 0, '内层带 scale')

// ── ④ 转义（防注入 / 防破版）──────────────────────────────
const evil = { screen: 'x', root: { type: 'text', text: '<img src=x onerror=alert(1)>' } }
const re = UI.renderScreen(evil)
ok(re.html.indexOf('<img') < 0, '文字里的标签被转义')
ok(re.html.indexOf('&lt;img') >= 0, '转义成了实体')

// ── ⑤ 未知控件不静默 ──────────────────────────────────────
const unk = UI.renderScreen({ screen: 'x', root: { type: 'wat', text: '?' } })
ok(unk.html.indexOf('未知控件') >= 0, '未知控件画成红框提示')

// ── ⑥ list 路径 ───────────────────────────────────────────
const ls = {
  screen: 'list', root: {
    type: 'list', items: [{ title: 'A' }, { title: 'B' }],
    template: { type: 'card', children: [{ type: 'text', id: 'title', text: '{{title}}' }] }
  }
}
const rl = UI.renderScreen(ls)
ok(rl.html.indexOf('data-ui-path="list.items[0].title"') >= 0, '列表项路径 items[0].title')
ok(rl.html.indexOf('data-ui-path="list.items[1].title"') >= 0, '列表项路径 items[1].title')
ok(rl.html.indexOf('>A<') >= 0 && rl.html.indexOf('>B<') >= 0, '模板被数据填充')

// ── ⑦ 注释格式与解析（与规范第十四节一致）────────────────
eq(UI.formatAnnotation('login.submit', '主按钮改次要'),
  '- [ ] `login.submit` —— 主按钮改次要', '注释一行格式')
eq(UI.formatAnnotation('', 'x'), '', '空路径不生成')
eq(UI.formatAnnotation('a', ''), '', '空文字不生成')

const md = [
  '## 设计稿',
  '### 待改（注释）',
  '- [ ] `login.submit` —— 主按钮改次要',
  '      ',
  '- [x] `main.search` —— 去掉搜索框',
  '      改法：删除控件，列表上移 8px',
  '- [ ] `main.list.items[0].title` —— 标题太大',
  '## 交付说明'
].join('\n')
const ans = UI.parseAnnotations(md)
eq(ans.length, 3, '解析出 3 条注释')
eq(ans[0].done, false, '第一条未处理')
eq(ans[0].path, 'login.submit', '第一条路径')
eq(ans[0].text, '主按钮改次要', '第一条文字')
eq(ans[1].done, true, '第二条已处理')
eq(ans[1].note, '删除控件，列表上移 8px', '第二条带改法')
eq(ans[2].path, 'main.list.items[0].title', '第三条是列表项路径')

// ── ⑧ 窗口挂载 ────────────────────────────────────────────
ok(win.__ccvUi === undefined || typeof win.__ccvUi === 'object', 'window 挂载不报错')
const win2 = {}
new Function('module', 'exports', 'window', src)({ exports: {} }, {}, win2)
ok(win2.__ccvUi && typeof win2.__ccvUi.renderScreen === 'function', 'window.__ccvUi 可用')

console.log('\n  UI 话布渲染器：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
