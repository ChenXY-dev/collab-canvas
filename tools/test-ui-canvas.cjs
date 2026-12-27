// UI 话布 · 渲染器测试（纯函数，不需要浏览器）
//   node tools/test-ui-canvas.cjs
//
// v3（2026-12-05，docs/UI-V2-FIELDS-V3.md）新增：
//   ⑪ 逐字段渲染出**真 CSS**（shadow / 边框 / 按钮自定义色 / 徽标 / 分隔线 / 图片圆角 / 字距行高 / 竖排 / 旋转）
//   ⑫ frame 画板（固定尺寸 + 裁剪 + 可嵌套 + 与 pin 共存）
//   ⑬ 图标集 20 → 59（名单从契约 §4 抽取比对）+ 未知图标占位（不崩、不再静默当 star）
//   ⑭ 老 spec 渲染指纹：改动前拍下的 sha1，一个字节都不许变（另与 git HEAD 版逐字节对比）
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const cp = require('child_process')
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

// ── ⑨ 扫描 ui 块 ─────────────────────────────────────────
const docMd = [
  '# 设计', '## 一、登录', '',
  '```ui', '{"screen":"login","root":{"type":"col","children":[]}}', '```', '',
  '```ui', '{bad json', '```', '',
  '### 交付说明：登录'
].join('\n')
const blocks = UI.scanUiBlocks(docMd)
eq(blocks.length, 2, '扫出 2 个 ui 块')
eq(blocks[0].screen, 'login', '第一个块解析出 screen')
ok(blocks[0].startLine < blocks[0].endLine, '记录起止行')
ok(blocks[1].error && blocks[1].error.length > 0, '坏块带 error 原因')
eq(blocks[1].screen, '', '坏块没有 screen')

// ── ⑩ 注释写入（人加 / AI 打勾）──────────────────────────
const emptyDoc = '# 设计\n\n## 一、登录\n'
const withTodo = UI.appendAnnotation(emptyDoc, 'login.submit', '主按钮改次要')
ok(withTodo.indexOf('### 待改（注释）') >= 0, '自动创建待改小节')
ok(withTodo.indexOf('- [ ] `login.submit` —— 主按钮改次要') >= 0, '写入注释行')

const second = UI.appendAnnotation(withTodo, 'login.email', '去掉这个输入框')
ok(second.indexOf('login.submit') >= 0 && second.indexOf('login.email') >= 0, '两条都在')
ok(second.indexOf('login.email') > second.indexOf('login.submit'), '按顺序追加')

const doc2 = [
  '### 待改（注释）', '', '- [ ] `a.b` —— 第一条', '',
  '## 二、交付说明', '- 正文'
].join('\r\n')
const doc2b = UI.appendAnnotation(doc2, 'c.d', '第二条')
ok(doc2b.indexOf('- [ ] `c.d` —— 第二条') > doc2b.indexOf('a.b'), '插在旧条目之后')
ok(doc2b.indexOf('- [ ] `c.d` —— 第二条') < doc2b.indexOf('## 二、交付说明'), '没有越过下一节')
ok(doc2b.indexOf('\r\n') >= 0, '保留 CRLF')

const doneMd = UI.markAnnotationDone(second, 'login.submit', '改成 ghost 样式')
ok(doneMd.indexOf('- [x] `login.submit` —— 主按钮改次要') >= 0, '[ ] → [x]')
ok(doneMd.indexOf('改法：改成 ghost 样式') >= 0, '写入改法')
eq(UI.markAnnotationDone(doneMd, 'login.submit', 'x'), doneMd, '重复打勾幂等')
eq(UI.markAnnotationDone(second, 'nope.path', 'x'), second, '找不到路径 → 原样返回')

const back = UI.parseAnnotations(doneMd)
eq(back.length, 2, '回读 2 条')
eq(back[0].done, true, '第一条已勾')
eq(back[0].note, '改成 ghost 样式', '第一条带改法')

// ═══════════════════════════════════════════════════════════════════════
// ⑪ v3 字段：每个新字段都必须**真渲染出对应 CSS**（不是"函数存在"，是看 HTML）
//    docs/UI-V2-FIELDS-V3.md §1/§2；断言直接抓 data-ui-path 那个元素的起始标签
// ═══════════════════════════════════════════════════════════════════════
console.log('\n  ── ⑪ v3 字段：阴影 / 边框 / 自定义色 / 字距行高 / 竖排旋转 ──')

function v3base(children) {
  return { screen: 's', platform: 'web', size: [400, 900], root: { type: 'col', gap: 0, children: children } }
}
function v3render(children) {
  const r = UI.renderScreen(v3base(children))
  return r.ok ? r.html : ''
}
function v3tag(children, p) {
  const h = v3render(children)
  const re = new RegExp('data-ui-path="' + String(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"[^>]*')
  const m = h.match(re)
  return m ? m[0] : ''
}
function v3count(s, sub) { return (String(s).match(new RegExp(String(sub).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length }

const BORDER_TOKEN = 'var(--dsw-alias-border-l1,#e3e6ea)'

// ── shadow（§1）：none / sm / md / lg 各一条具体值 ─────────────────────
{
  const md = v3tag([{ type: 'col', id: 'x', shadow: 'md', children: [] }], 's.x')
  ok(md.indexOf('box-shadow:0 6px 18px rgba(16,24,40,.10)') >= 0, 'col.shadow=md → 契约给的柔和投影值')
  const sm = v3tag([{ type: 'col', id: 'x', shadow: 'sm', children: [] }], 's.x')
  ok(sm.indexOf('box-shadow:0 1px 2px rgba(16,24,40,.06)') >= 0, 'col.shadow=sm → 小投影')
  const lg = v3tag([{ type: 'col', id: 'x', shadow: 'lg', children: [] }], 's.x')
  ok(lg.indexOf('box-shadow:0 16px 40px rgba(16,24,40,.16)') >= 0, 'col.shadow=lg → 大投影')
  const none = v3tag([{ type: 'col', id: 'x', shadow: 'none', children: [] }], 's.x')
  ok(none.indexOf('box-shadow:none') >= 0, 'col.shadow=none → box-shadow:none')
  // 坏值：渲染器不崩、也不写非法 CSS（宿主那边会 400 拦掉）
  const bad = v3tag([{ type: 'col', id: 'x', shadow: 'xxl', children: [] }], 's.x')
  ok(bad.indexOf('box-shadow:none') >= 0, 'col.shadow 未知值 → 渲染成 none（不崩、不写非法 CSS）')
  const rowShadow = v3tag([{ type: 'row', id: 'x', shadow: 'md', children: [] }], 's.x')
  ok(rowShadow.indexOf('box-shadow:0 6px 18px') >= 0, 'row.shadow 同样生效')
  const cardShadow = v3tag([{ type: 'card', id: 'x', shadow: 'sm', children: [] }], 's.x')
  ok(cardShadow.indexOf('box-shadow:0 1px 2px') >= 0, 'card.shadow 同样生效')
  const cardBorderKept = v3tag([{ type: 'card', id: 'x', children: [] }], 's.x')
  ok(cardBorderKept.indexOf('border:1px solid ' + BORDER_TOKEN) >= 0, 'card 不写边框字段 → 仍是 1px 主题边框（老外观）')
}

// ── borderWidth / borderColor（§1）────────────────────────────────────
{
  const two = v3tag([{ type: 'col', id: 'x', borderWidth: 2, borderColor: '#0f2a3a', children: [] }], 's.x')
  ok(two.indexOf('border:2px solid #0f2a3a') >= 0, 'col.borderWidth=2 + borderColor=#0f2a3a → border:2px solid #0f2a3a')
  const zero = v3tag([{ type: 'col', id: 'x', borderWidth: 0, children: [] }], 's.x')
  ok(zero.indexOf('border:none') >= 0, 'col.borderWidth=0 → border:none（0 = 无边框）')
  const onlyColor = v3tag([{ type: 'col', id: 'x', borderColor: '#abc', children: [] }], 's.x')
  ok(onlyColor.indexOf('border:1px solid #abc') >= 0, '只给 borderColor → 1px 该色的边框（不会静默没效果）')
  const cardTwo = v3tag([{ type: 'card', id: 'x', borderWidth: 2, borderColor: '#0f2a3a', children: [] }], 's.x')
  ok(cardTwo.indexOf('border:2px solid #0f2a3a') >= 0, 'card 的自定义边框生效')
  ok(cardTwo.indexOf('border:1px solid ' + BORDER_TOKEN) < 0, 'card 自定义边框把默认边框**替换**掉（不留两条冲突声明）')
  const themeColor = v3tag([{ type: 'col', id: 'x', borderWidth: 3, children: [] }], 's.x')
  ok(themeColor.indexOf('border:3px solid ' + BORDER_TOKEN) >= 0, '只给 borderWidth → 颜色缺省用主题边框色')
}

// ── button：bg / fg / radius / shadow / 边框（§2）──────────────────────
{
  const bg = v3tag([{ type: 'button', id: 'x', text: 'B', bg: '#0f2a3a' }], 's.x')
  ok(bg.indexOf('background:#0f2a3a') >= 0, 'button.bg=#0f2a3a（墨蓝）→ background:#0f2a3a')
  ok(v3count(bg, 'background:') === 1, 'button.bg 覆盖 variant 主色（inline style 里只有一条 background）')
  ok(bg.indexOf('var(--dsw-alias-brand-primary') < 0, 'button.bg 生效后不再出现 accent（不是"后写覆盖"两条并存）')
  const grad = v3tag([{ type: 'button', id: 'x', text: 'B', bg: 'linear-gradient(180deg,#ddf2f7,#cbe6ef)' }], 's.x')
  ok(grad.indexOf('background:linear-gradient(180deg,#ddf2f7,#cbe6ef)') >= 0, 'button.bg 允许渐变并原样透传')
  const fg = v3tag([{ type: 'button', id: 'x', text: 'B', fg: '#123456' }], 's.x')
  ok(fg.indexOf('color:#123456') >= 0, 'button.fg=#123456 → color:#123456')
  ok(v3count(fg, 'color:') === 1, 'button.fg 覆盖 variant 文字色（只有一条 color）')
  const radius = v3tag([{ type: 'button', id: 'x', text: 'B', radius: 14 }], 's.x')
  ok(radius.lastIndexOf('border-radius:14px') > radius.indexOf('border-radius:8px'),
    'button.radius=14 覆盖默认 8px（后写的生效）')
  const shadow = v3tag([{ type: 'button', id: 'x', text: 'B', shadow: 'md' }], 's.x')
  ok(shadow.indexOf('box-shadow:0 6px 18px rgba(16,24,40,.10)') >= 0, 'button.shadow=md 生效')
  const ghostBorder = v3tag([{ type: 'button', id: 'x', text: 'B', variant: 'ghost', borderWidth: 2, borderColor: '#f00' }], 's.x')
  ok(ghostBorder.indexOf('border:2px solid #f00') >= 0, 'ghost + 自定义边框 → border:2px solid #f00')
  ok(ghostBorder.indexOf('border:1px solid ' + BORDER_TOKEN) < 0, 'ghost 的默认边框被替换（不并存两条）')
  const noBorder = v3tag([{ type: 'button', id: 'x', text: 'B', variant: 'ghost', borderWidth: 0 }], 's.x')
  ok(noBorder.indexOf('border:none') >= 0, 'ghost + borderWidth=0 → border:none')
}

// ── badge：bg / color / radius（§2）──────────────────────────────────
{
  const b = v3tag([{ type: 'badge', id: 'x', text: '●', bg: '#0f2a3a', color: '#7cf', radius: 4 }], 's.x')
  ok(b.indexOf('background:#0f2a3a') >= 0, 'badge.bg → background:#0f2a3a')
  ok(b.indexOf('color:#7cf') >= 0, 'badge.color → color:#7cf（状态点 ● 可用）')
  ok(b.indexOf('border-radius:4px') >= 0, 'badge.radius=4 → border-radius:4px')
  ok(v3count(b, 'background:') === 1 && v3count(b, 'color:') === 1,
    'badge 自定义色把默认 accent/#fff 替换掉（各只一条）')
  ok(v3render([{ type: 'badge', id: 'x', text: '●' }]).indexOf('>●<') >= 0, 'badge 文字 ● 正常渲染')
  const plain = v3tag([{ type: 'badge', id: 'x', text: 'NEW' }], 's.x')
  ok(plain.indexOf('background:var(--dsw-alias-brand-primary,#3b82f6)') >= 0 && plain.indexOf('color:#fff') >= 0,
    'badge 不写新字段 → 仍是 accent 底白字（老外观）')
}

// ── divider：color / thickness（§2）─────────────────────────────────
{
  const d = v3tag([{ type: 'divider', id: 'x', color: '#ccc', thickness: 2 }], 's.x')
  ok(d.indexOf('height:2px') >= 0 && d.indexOf('background:#ccc') >= 0, 'divider.thickness=2 + color=#ccc → height:2px / background:#ccc')
  const plain = v3tag([{ type: 'divider', id: 'x' }], 's.x')
  ok(plain.indexOf('height:1px;background:' + BORDER_TOKEN) >= 0, 'divider 不写新字段 → 仍是 1px 主题色（老外观）')
}

// ── image：radius（§2）──────────────────────────────────────────────
{
  const img = v3tag([{ type: 'image', id: 'x', ratio: 1.6, radius: 14 }], 's.x')
  ok(img.indexOf('border-radius:14px') >= 0, 'image.radius=14 → border-radius:14px')
  const plain = v3tag([{ type: 'image', id: 'x', ratio: 1.6 }], 's.x')
  ok(plain.indexOf('border-radius:8px') >= 0, 'image 不写 radius → 仍是 8px（老外观）')
}

// ── text：letterSpacing / lineHeight / writingMode / rotate（§2）──────
{
  const ls = v3tag([{ type: 'text', id: 'x', text: 'T', letterSpacing: 2 }], 's.x')
  ok(ls.indexOf('letter-spacing:2px') >= 0, 'text.letterSpacing=2 → letter-spacing:2px')
  const lsNeg = v3tag([{ type: 'text', id: 'x', text: 'T', letterSpacing: -0.5 }], 's.x')
  ok(lsNeg.indexOf('letter-spacing:-0.5px') >= 0, 'text.letterSpacing 允许负值（-0.5px）')
  const lhMul = v3tag([{ type: 'text', id: 'x', text: 'T', lineHeight: 1.4 }], 's.x')
  ok(lhMul.indexOf('line-height:1.4') >= 0, 'text.lineHeight=1.4（< 4）→ 当倍数：line-height:1.4')
  ok(v3count(lhMul, 'line-height:') === 1, 'lineHeight 覆盖默认 1.45（不留两条）')
  const lhPx = v3tag([{ type: 'text', id: 'x', text: 'T', lineHeight: 20 }], 's.x')
  ok(lhPx.indexOf('line-height:20px') >= 0, 'text.lineHeight=20（≥ 4）→ 当 px：line-height:20px')
  const lhEdge = v3tag([{ type: 'text', id: 'x', text: 'T', lineHeight: 4 }], 's.x')
  ok(lhEdge.indexOf('line-height:4px') >= 0, 'text.lineHeight=4 → 边界按 px（4px）')
  const plain = v3tag([{ type: 'text', id: 'x', text: 'T' }], 's.x')
  ok(plain.indexOf('line-height:1.45') >= 0 && v3count(plain, 'line-height:') === 1, 'text 不写 lineHeight → 仍是 1.45（老外观）')
  ok(plain.indexOf('letter-spacing:') < 0, 'text 不写 letterSpacing → 不出现 letter-spacing')
  const vert = v3tag([{ type: 'text', id: 'x', text: '直连', writingMode: 'vertical' }], 's.x')
  ok(vert.indexOf('writing-mode:vertical-rl') >= 0, 'text.writingMode=vertical → writing-mode:vertical-rl（右侧竖排标签）')
  ok(plain.indexOf('writing-mode:') < 0, 'text 不写 writingMode → 不出现 writing-mode')
  const rot = v3tag([{ type: 'text', id: 'x', text: 'T', rotate: -90 }], 's.x')
  ok(rot.indexOf('transform:rotate(-90deg)') >= 0, 'text.rotate=-90 → transform:rotate(-90deg)')
  const rot90 = v3tag([{ type: 'text', id: 'x', text: 'T', rotate: 90 }], 's.x')
  ok(rot90.indexOf('transform:rotate(90deg)') >= 0, 'text.rotate=90 → transform:rotate(90deg)')
  // rotate + pin：一个元素只有一条 transform，必须合成而不是互相覆盖（契约 §2「与 pin 一起做角标」）
  const pinned = v3tag([{ type: 'text', id: 'x', text: 'T', rotate: -90, pin: { cx: 0, cy: 0 } }], 's.x')
  ok(pinned.indexOf('translate(-50%,-50%)') >= 0 && pinned.indexOf('rotate(-90deg)') >= 0,
    'rotate + pin(cx,cy) → 同一条 transform 里既有居中也有旋转')
  ok(v3count(pinned, 'transform:') === 1, 'rotate + pin 只产出一条 transform（不互相覆盖）')
  ok(pinned.indexOf('data-ui-free="pin"') >= 0, 'rotate + pin 仍是自由定位元素')
  const pinNoRot = v3tag([{ type: 'text', id: 'x', text: 'T', pin: { cx: 0, cy: 0 } }], 's.x')
  ok(pinNoRot.indexOf('transform:translate(-50%,-50%)') >= 0 && pinNoRot.indexOf('rotate(') < 0,
    '只有 pin 没有 rotate → transform 保持老样子（不加 rotate）')
}

// ═══════════════════════════════════════════════════════════════════════
// ⑫ frame 画板（契约 §3）：固定尺寸 + 裁剪 + 可嵌套 + 计数口径
// ═══════════════════════════════════════════════════════════════════════
console.log('\n  ── ⑫ frame 画板：固定尺寸 / 裁剪 / 嵌套 ──')
const FRAME_SAMPLE = {
  type: 'frame', id: 'f1', name: '局域网', w: 380, h: 640, radius: 26,
  bg: 'linear-gradient(180deg,#ddf2f7,#cbe6ef)', shadow: 'lg', pad: 20, gap: 12, overflow: 'hidden',
  children: [{ type: 'text', id: 'c1', text: '局域网' }]
}
{
  const t = v3tag([FRAME_SAMPLE], 's.f1')
  ok(t.indexOf('data-ui-type="frame"') >= 0, 'frame 渲染成 data-ui-type="frame"')
  ok(t.indexOf('width:380px') >= 0 && t.indexOf('height:640px') >= 0, 'frame 用 w/h 固定尺寸（380×640）')
  ok(t.indexOf('overflow:hidden') >= 0, 'frame 缺省裁剪（overflow:hidden）')
  ok(t.indexOf('box-sizing:border-box') >= 0, 'frame 的 w/h 含内距（box-sizing:border-box）')
  ok(t.indexOf('box-shadow:0 16px 40px rgba(16,24,40,.16)') >= 0, 'frame.shadow=lg → 大投影')
  ok(t.indexOf('border-radius:26px') >= 0, 'frame.radius=26 → border-radius:26px')
  ok(t.indexOf('padding:20px') >= 0 && t.indexOf('gap:12px') >= 0, 'frame.pad / gap 生效')
  ok(t.indexOf('background:linear-gradient(180deg,#ddf2f7,#cbe6ef)') >= 0, 'frame.bg 支持渐变原样透传')
  ok(t.indexOf('flex:0 0 auto') >= 0, 'frame 不被 flex 压扁（并排多块画板的前提）')
  const html = v3render([FRAME_SAMPLE])
  ok(html.indexOf('data-ui-path="s.f1.c1"') >= 0, 'frame 的子节点路径带父级（s.f1.c1）')
  ok(html.indexOf('>局域网<') >= 0, 'frame 里的文字渲染出来')
  const vis = v3tag([{ type: 'frame', id: 'f', w: 100, h: 200, overflow: 'visible', children: [] }], 's.f')
  ok(vis.indexOf('overflow:visible') >= 0, 'frame.overflow=visible → 不裁剪')
  const auto = v3tag([{ type: 'frame', id: 'f', w: 100, h: 200, overflow: 'auto', children: [] }], 's.f')
  ok(auto.indexOf('overflow:auto') >= 0, 'frame.overflow=auto → 出滚动条')
  const badOver = v3tag([{ type: 'frame', id: 'f', w: 100, h: 200, overflow: 'scroll', children: [] }], 's.f')
  ok(badOver.indexOf('overflow:hidden') >= 0, 'frame.overflow 未知值 → 兜底 hidden（不崩、不写非法值）')
}
{
  // 嵌套（frame 套 frame）
  const nested = v3render([{ type: 'frame', id: 'outer', w: 400, h: 600, children: [
    { type: 'frame', id: 'inner', w: 200, h: 300, children: [{ type: 'text', id: 'deep', text: 'D' }] }
  ] }])
  ok(nested.indexOf('data-ui-path="s.outer.inner"') >= 0, 'frame 可以嵌套 frame')
  ok(nested.indexOf('data-ui-path="s.outer.inner.deep"') >= 0, '嵌套 frame 里的节点路径正确')
  const innerTag = nested.match(/data-ui-path="s\.outer\.inner"[^>]*/)
  ok(!!innerTag && innerTag[0].indexOf('width:200px') >= 0, '内层 frame 用**自己的** w/h（不被外层覆盖）')
}
{
  // 并排：一页里三块独立画板
  const row = v3render([]) // 仅确保不炸
  ok(!!row, '空 root → 仍能渲染')
  const three = { screen: 's', platform: 'web', size: [1280, 900],
    root: { type: 'row', gap: 16, children: [
      { type: 'frame', id: 'a', w: 380, h: 640, children: [] },
      { type: 'frame', id: 'b', w: 380, h: 640, children: [] },
      { type: 'frame', id: 'c', w: 380, h: 640, children: [] }
    ] } }
  const h = UI.renderScreen(three).html
  ok(v3count(h, 'data-ui-type="frame"') === 3, '一页并排三块画板（data-ui-type="frame" × 3）')
  ok(v3count(h, 'width:380px;height:640px') === 3, '三块画板各自固定 380×640')
}
{
  // 坏尺寸：渲染器兜底、不崩（严格拦截是宿主 40-store 的活）
  const noWH = UI.renderScreen(v3base([{ type: 'frame', id: 'f', children: [{ type: 'text', id: 'k', text: 'K' }] }]))
  ok(noWH.ok === true, 'frame 缺 w/h → 渲染器仍 ok（不崩），严格校验交给宿主')
  ok(noWH.html.indexOf('width:320px;height:480px') >= 0, 'frame 缺 w/h → 兜底 320×480')
  ok(noWH.html.indexOf('data-ui-path="s.f.k"') >= 0, 'frame 缺 w/h 时子节点照样渲染（不整块丢）')
  const big = v3render([{ type: 'frame', id: 'f', w: 5000, h: 99999, children: [] }])
  ok(big.indexOf('width:320px;height:480px') >= 0, 'frame w/h 越界 → 同样兜底（渲染器只防崩，不做 400）')
}

// ═══════════════════════════════════════════════════════════════════════
// ⑬ 图标集 20 → 59 + 未知图标占位（契约 §4）
// ═══════════════════════════════════════════════════════════════════════
console.log('\n  ── ⑬ 图标集与未知图标占位 ──')
const ICON_OLD20 = ['user', 'mail', 'lock', 'search', 'plus', 'check', 'close',
  'arrow-left', 'arrow-right', 'home', 'list', 'settings', 'bell',
  'heart', 'star', 'more', 'edit', 'trash', 'download', 'image']
const ICON_NEW39 = ['copy', 'qrcode', 'refresh', 'power', 'link', 'link-off', 'wifi', 'wifi-off', 'globe', 'shield', 'server',
  'cloud', 'database', 'terminal', 'code', 'calendar', 'clock', 'play', 'pause', 'stop', 'microphone',
  'camera', 'upload', 'share', 'filter', 'sort', 'grid', 'layers', 'eye', 'eye-off', 'info', 'alert', 'help',
  'chevron-left', 'chevron-right', 'chevron-up', 'chevron-down', 'menu', 'dots-vertical']
{
  ok(Array.isArray(UI.ICONS) && UI.ICONS.length === 59, '图标集共 59 个（20 老 + 39 新，契约 §4 的名单）')
  ok(ICON_OLD20.every(function (n) { return UI.ICONS.indexOf(n) >= 0 }), '老 20 个图标一个都没少')
  ok(ICON_NEW39.every(function (n) { return UI.ICONS.indexOf(n) >= 0 }), '新 39 个图标全部在表里')
  ok(UI.ICONS.length === ICON_OLD20.length + ICON_NEW39.length, '20 + 39 = 59（不多不少）')
  // 每个图标名字都必须真的能渲染（不落到未知占位）
  const all = UI.ICONS.map(function (n) {
    return UI.renderScreen(v3base([{ type: 'icon', id: 'i', name: n, size: 16 }])).html
  }).join('')
  ok(v3count(all, 'data-ui-icon-unknown') === 0, '表里每个图标名渲染时都**不**落到未知占位')
  ok(v3count(all, '>') > UI.ICONS.length, '每个图标都画出方块（不是空字符串）')
}
{
  // 契约 §4 的名单是唯一真源：文档在就按文档抽名字逐一比对（契约改了我没改 → 这里立刻红）
  const docPath = path.join(WS, 'docs', 'UI-V2-FIELDS-V3.md')
  if (fs.existsSync(docPath)) {
    const doc = fs.readFileSync(docPath, 'utf8')
    const at = doc.indexOf('## 四、图标集')
    const f0 = at >= 0 ? doc.indexOf('```', at) : -1
    const f1 = f0 >= 0 ? doc.indexOf('```', f0 + 3) : -1
    const names = (f0 >= 0 && f1 > f0)
      // 契约里名字按行排、行首带「已有 20：」「新增 40：」前缀 → 冒号也当分隔符
      ? doc.slice(f0 + 3, f1).split(/[\s：]+/).filter(function (x) { return /^[a-z][a-z0-9-]*$/.test(x) })
      : []
    ok(names.length > 0, '契约 §4 的图标名单能抽出来（' + names.length + ' 个）')
    ok(names.every(function (n) { return UI.ICONS.indexOf(n) >= 0 }), '契约 §4 的每个名字都在 ICONS 里')
    ok(UI.ICONS.every(function (n) { return names.indexOf(n) >= 0 }), 'ICONS 里没有契约之外的名字')
    ok(names.length === UI.ICONS.length, 'ICONS 数量 = 契约名单数量（' + names.length + '）')
    if (names.length !== 60) {
      // 契约标题写「60 个」，正文实际列了 59 个 —— 以名单为准，这里留个显式提示（不是静默）
      console.log('     （契约 §4 标题写 60，名单实际 ' + names.length + ' 个：以名单为准，未自造第 60 个）')
    }
  } else {
    console.log('  （缺 docs/UI-V2-FIELDS-V3.md → 跳过契约名单比对）')
  }
}
{
  // 未知名字 → 小方块占位（不再静默当 star ✗），且不崩
  const unk = UI.renderScreen(v3base([{ type: 'icon', id: 'i', name: 'nope', size: 20 }]))
  ok(unk.ok === true, '未知图标名 → 渲染仍 ok（不崩）')
  ok(unk.html.indexOf('data-ui-icon-unknown="nope"') >= 0, '未知图标名带 data-ui-icon-unknown="nope" 标记')
  ok(unk.html.indexOf('border-style:dashed') >= 0, '未知图标画成虚线小方块占位')
  const unkTag = unk.html.match(/data-ui-path="s\.i"[^>]*/)
  ok(!!unkTag && unkTag[0].indexOf('width:20px') >= 0 && unkTag[0].indexOf('height:20px') >= 0,
    '未知图标仍尊重 size（20×20 的占位方块）')
  ok(unk.html.indexOf('>st<') < 0, '未知图标不再静默渲染成 star 的字样（旧行为已删）')
  const empty = UI.renderScreen(v3base([{ type: 'icon', id: 'i' }]))
  ok(empty.ok === true && empty.html.indexOf('data-ui-icon-unknown=""') >= 0, '连 name 都不写 → 占位方块（不崩）')
}

// ═══════════════════════════════════════════════════════════════════════
// ⑭ 老 spec 渲染指纹：v3 改动**一个字节都不许动老输出**
//    指纹 = 2026-12-05 改动**之前**跑出来的 sha1（见 docs/UI-V2-FIELDS-V3.md §5 兼容承诺）
//    另：仓库里能取到 git HEAD 版渲染器时，再逐字节对比一次（review 时 HEAD 就是改动前）
// ═══════════════════════════════════════════════════════════════════════
console.log('\n  ── ⑭ 老 spec 渲染指纹（v3 不许改动老输出）──')
const LEGACY_SPEC = {
  screen: 'old', platform: 'web', size: [400, 900],
  theme: { bg: 'bg-layer' },
  root: {
    type: 'col', pad: 24, gap: 16, children: [
      { type: 'text', id: 'title', text: '老稿标题', role: 'title' },
      { type: 'text', id: 'cap', text: '说明', role: 'caption' },
      { type: 'row', id: 'r1', gap: 8, align: 'center', children: [
        { type: 'icon', id: 'ic', name: 'star', size: 16 },
        { type: 'badge', id: 'bd', text: 'NEW', size: 18 }
      ] },
      { type: 'input', id: 'mail', label: '邮箱', hint: 'you@example.com' },
      { type: 'input', id: 'bio', label: '简介', multiline: true },
      { type: 'divider', id: 'dv', inset: 8 },
      { type: 'image', id: 'img', ratio: 1.6 },
      { type: 'text', id: 'pin1', text: '角标', pin: { cx: 0, cy: 10 } },
      { type: 'col', id: 'c1', bg: 'accent', radius: 12, flex: 1, wrap: true, justify: 'space-between',
        children: [{ type: 'text', text: '内圈' }] },
      { type: 'avatar', id: 'av', text: 'A', size: 32 },
      { type: 'avatar', id: 'av2', src: 'https://example.com/u.png', alt: '头像' },
      { type: 'card', id: 'cd', pad: 12, gap: 6, children: [
        { type: 'switch', id: 'sw', label: '开关', on: true },
        { type: 'button', id: 'b1', text: '主要', variant: 'primary', full: true },
        { type: 'button', id: 'b2', text: '幽灵', variant: 'ghost', on: { click: 'go:old' } },
        { type: 'button', id: 'b3', text: '停用', variant: 'danger', disabled: true }
      ] },
      { type: 'list', id: 'ls', items: [{ t: 'A' }, { t: 'B' }], gap: 6,
        template: { type: 'text', id: 'tt', text: '{{t}}', role: 'body' } }
    ]
  }
}
const LEGACY_SHA1 = '6c26b675d1e850251b631a59f58ada51b3c6a9e4'
const MINI_SHA1 = 'e58fa810ff0be7dba3062c3555511c465baa7cca'
function sha1(s) { return crypto.createHash('sha1').update(String(s), 'utf8').digest('hex') }
{
  const r0 = UI.renderScreen(LEGACY_SPEC)
  ok(r0.ok === true, '老 spec 仍能渲染')
  ok(sha1(r0.html) === LEGACY_SHA1, '老 spec 渲染指纹不变（sha1 ' + LEGACY_SHA1 + '）')
  ok(r0.html.length === 6185, '老 spec 渲染长度不变（6185 字符）')
  ok(v3count(r0.html, 'box-shadow:') === 0, '老 spec 输出里没有多出 box-shadow')
  ok(v3count(r0.html, 'letter-spacing:') === 0, '老 spec 输出里没有多出 letter-spacing')
  ok(v3count(r0.html, 'writing-mode:') === 0, '老 spec 输出里没有多出 writing-mode')
  ok(v3count(r0.html, 'transform:rotate') === 0, '老 spec 输出里没有多出 rotate')
  ok(v3count(r0.html, 'line-height:1.45') === 6, '老 spec 的 6 处 line-height 仍是 1.45')
  ok(v3count(r0.html, 'border:1px solid') === 6, '老 spec 的 6 处 1px 边框原样保留')
  ok(v3count(r0.html, 'overflow:hidden') === 4, '老 spec 的 4 处 overflow 原样保留')
  ok(v3count(r0.html, 'data-ui-type="frame"') === 0, '老 spec 不会凭空冒出 frame')
  ok(v3count(r0.html, 'data-ui-icon-unknown') === 0, '老 spec 的图标不会被判成未知')
  ok(r0.html.indexOf('>st<') >= 0, "老 spec 的 star 图标仍渲染 'st'（老行为）")
  const mini = UI.renderScreen({ screen: 'm', root: { type: 'text', text: 'T' } }).html
  ok(sha1(mini) === MINI_SHA1, '最小 spec（只有 screen+root）渲染指纹不变')
  ok(mini.length === 541, '最小 spec 渲染长度不变（541 字符）')
}
{
  // 与 git HEAD 版渲染器逐字节对比（仓库外/没有 git 时跳过，不算失败）
  let HEADUI = null
  try {
    const rr = cp.spawnSync('git', ['show', 'HEAD:lib/ui/ui-canvas.js'], { cwd: WS, encoding: 'utf8' })
    if (rr.status === 0 && rr.stdout) {
      const m0 = { exports: {} }
      new Function('module', 'exports', 'window', rr.stdout)(m0, m0.exports, {})
      HEADUI = m0.exports
    }
  } catch (_) {}
  if (HEADUI && typeof HEADUI.renderScreen === 'function') {
    const oldHtml = HEADUI.renderScreen(LEGACY_SPEC).html
    const newHtml = UI.renderScreen(LEGACY_SPEC).html
    ok(sha1(oldHtml) === sha1(newHtml), '老 spec：与 git HEAD 版渲染器逐字节一致（sha1 ' + sha1(newHtml) + '）')
    const miniOld = HEADUI.renderScreen({ screen: 'm', root: { type: 'text', text: 'T' } }).html
    ok(miniOld === UI.renderScreen({ screen: 'm', root: { type: 'text', text: 'T' } }).html,
      '最小 spec：与 git HEAD 版渲染器逐字节一致')
  } else {
    console.log('     （取不到 git HEAD 版渲染器 → 只靠冻结指纹，跳过逐字节对比）')
  }
}

// ═══════════════════════════════════════════════════════════════════════
// ⑮ 白名单/导出：新字段与新类型都进了公开表（面板/宿主据此取值）
// ═══════════════════════════════════════════════════════════════════════
console.log('\n  ── ⑮ v3 公开表：FIELDS_BY_TYPE / FIELD_SPECS / ENUMS / LIB / 图层 ──')
{
  ok(UI.version === 8, '渲染器 API 版本 = 8（v8 新增文字下划线 / badge.fontSize / divider.borderWidth）')
  ok(JSON.stringify(UI.ENUMS) === JSON.stringify({ shadow: ['none', 'sm', 'md', 'lg', 'soft', 'medium', 'strong'], writingMode: ['vertical', 'vertical-rl'], overflow: ['hidden', 'visible', 'auto'], fit: ['cover', 'contain', 'fill'] }),
    'ENUMS 导出四个枚举（v6：shadow 增 soft/medium/strong，writingMode 增 vertical-rl）')
  ok(UI.FRAME_SIZE_MIN === 8 && UI.FRAME_SIZE_MAX === 4000, 'FRAME_SIZE_MIN/MAX = 8 / 4000')
  const FBT = UI.FIELDS_BY_TYPE
  const FBT_FRAME = FBT.frame || {}
  ok(!!FBT.frame, 'FIELDS_BY_TYPE 里有 frame')
  ok(Object.keys(FBT_FRAME).sort().join(',') === 'bg,borderColor,borderRadius,borderWidth,gap,group,h,name,overflow,pad,radius,shadow,value,w,when',
    'frame 白名单 = 契约 §3 的 11 个字段 + v5 的 group/value/when + v7 的 borderRadius（radius 的别名）')
  ok(!!UI.EDITABLE.shadow && !!UI.EDITABLE.borderWidth && !!UI.EDITABLE.borderColor, 'EDITABLE 收下通用新字段')
  ok(!!UI.EDITABLE.letterSpacing && !!UI.EDITABLE.lineHeight && !!UI.EDITABLE.writingMode && !!UI.EDITABLE.rotate,
    'EDITABLE 收下文字四件套')
  ok(!!UI.EDITABLE.fg && !!UI.EDITABLE.thickness && !!UI.EDITABLE.overflow, 'EDITABLE 收下 fg / thickness / overflow')
  ok(!UI.EDITABLE.w && !UI.EDITABLE.h, 'EDITABLE 里仍然没有 w / h（B-12 语义：那两个字面仍是"废弃自由定位"）')
  const frameSpecs = (UI.FIELD_SPECS.frame || []).map(function (f) { return f.key }).sort().join(',')
  // v7：borderRadius 是 radius 的别名，只为写盘/渲染服务，不在面板上占一个字段
  eq(frameSpecs, Object.keys(FBT_FRAME).sort().filter(function (k) { return k !== 'borderRadius' }).join(','),
    'FIELD_SPECS.frame 与 FIELDS_BY_TYPE.frame 同源（v7 的别名键 borderRadius 不占面板字段）')
  ok(UI.fieldsFor('frame').length === 14, 'fieldsFor(frame) 给出 14 个面板字段（v3 的 11 个 + v5 的 group/value/when；borderRadius 是别名，不占面板字段）')
  const shadowField = UI.fieldsFor('col').filter(function (f) { return f.key === 'shadow' })[0]
  ok(!!shadowField && shadowField.kind === 'select' && shadowField.options.join('/') === '/none/sm/md/lg/soft/medium/strong',
    'col 的投影字段是 select（选项 = none/sm/md/lg + v6 的 soft/medium/strong）')
  ok(typeof UI.LIB.frame === 'function', '组件库里有 frame')
  const libFrame = (UI.LIB && typeof UI.LIB.frame === 'function') ? UI.LIB.frame() : {}
  ok(libFrame.type === 'frame' && libFrame.w >= 8 && libFrame.h >= 8, '组件库的 frame 自带合法 w/h（不会一放就被宿主拒）')
  const lt = UI.layerTree(LEGACY_SPEC)
  ok(lt.length > 0 && lt[0].path === 'old', '图层树的老行为不变（首个是整屏）')
  const frameTree = UI.layerTree({ screen: 's', root: { type: 'row', children: [{ type: 'frame', id: 'f1', name: '局域网', w: 380, h: 640, children: [] }] } })
  const fNode = frameTree.filter(function (n) { return n.path === 's.f1' })[0]
  ok(!!fNode && fNode.type === 'frame' && fNode.label.indexOf('画板') >= 0 && fNode.label.indexOf('局域网') >= 0,
    '图层树把 frame 显示成「画板「局域网」」')
  const iconTree = UI.layerTree(LEGACY_SPEC).filter(function (n) { return n.path === 'old.r1.ic' })[0]
  ok(!!iconTree && iconTree.label === '图标 ic', '其它控件的图层名规则不变（图标 ic）')
}

// ═══════════════════════════════════════════════════════════════════════
// ⑯ setProp：新字段可写、非法值明确报错、frame 的 w/h 走专用通道
// ═══════════════════════════════════════════════════════════════════════
console.log('\n  ── ⑯ setProp：新字段写入与非法值 ──')
function v3json(children) { return JSON.stringify(v3base(children), null, 2) }
function v3renderJson(json) { const r = UI.renderScreen(JSON.parse(json)); return r.ok ? r.html : '' }
{
  const frameJson = v3json([{ type: 'frame', id: 'f', w: 380, h: 640, children: [] }])
  const w = UI.setProp(frameJson, 's.f', 'w', 300)
  ok(w.ok === true, 'frame.w 可以改（画板固定尺寸）')
  ok(w.ok && v3renderJson(w.json).indexOf('width:300px') >= 0, 'frame.w=300 → 渲染 width:300px')
  const h = UI.setProp(frameJson, 's.f', 'h', '720')
  ok(h.ok === true && v3renderJson(h.json).indexOf('height:720px') >= 0, "frame.h='720'（数字字符串）也能改并归一")
  const badW = UI.setProp(frameJson, 's.f', 'w', 4)
  ok(badW.ok === false && badW.error.indexOf('8') >= 0 && badW.error.indexOf('4000') >= 0,
    'frame.w=4 → 明确报错并给出 8–4000 范围')
  const badH = UI.setProp(frameJson, 's.f', 'h', 4001)
  ok(badH.ok === false && badH.error.indexOf('4000') >= 0, 'frame.h=4001 → 明确报错')
  const frac = UI.setProp(frameJson, 's.f', 'w', 380.5)
  ok(frac.ok === false && frac.error.indexOf('整数') >= 0, 'frame.w=380.5 → 必须是整数（明确报错）')
  const txtW = UI.setProp(v3json([{ type: 'text', id: 't', text: 'T' }]), 's.t', 'w', 10)
  ok(txtW.ok === false && /pin/.test(txtW.error), '非 frame 写 w 仍是「已废弃，改 pin」（B-12 语义不变）')
  const colW = UI.setProp(v3json([{ type: 'col', id: 'c', children: [] }]), 's.c', 'w', 10)
  ok(colW.ok === false && /pin/.test(colW.error), 'col 写 w 仍是「已废弃，改 pin」')
}
{
  // 每个新枚举的非法值都必须**点名报错**（不是静默忽略）
  const colJson = v3json([{ type: 'col', id: 'c', children: [] }])
  const textJson = v3json([{ type: 'text', id: 't', text: 'T' }])
  const frameJson = v3json([{ type: 'frame', id: 'f', w: 100, h: 100, children: [] }])
  const cases = [
    [colJson, 's.c', 'shadow', 'xxl', 'shadow', 'none / sm / md / lg'],
    [textJson, 's.t', 'writingMode', 'horizontal', 'writingMode', 'vertical'],
    [frameJson, 's.f', 'overflow', 'scroll', 'overflow', 'hidden / visible / auto']
  ]
  cases.forEach(function (c) {
    const r = UI.setProp(c[0], c[1], c[2], c[3])
    ok(r.ok === false, '非法值 ' + c[2] + '=' + c[3] + ' → 被拒绝（不静默忽略）')
    ok(r.ok === false && r.error.indexOf(c[4]) >= 0 && r.error.indexOf(c[5]) >= 0,
      '非法值 ' + c[2] + ' 的 error 点名该字段与合法取值（' + c[5] + '）')
  })
  const negW = UI.setProp(colJson, 's.c', 'borderWidth', -1)
  ok(negW.ok === false && negW.error.indexOf('负数') >= 0, 'borderWidth=-1 → 明确报错（不能是负数）')
  const negT = UI.setProp(v3json([{ type: 'divider', id: 'd' }]), 's.d', 'thickness', -2)
  ok(negT.ok === false && negT.error.indexOf('负数') >= 0, 'divider.thickness=-2 → 明确报错')
  const zeroLH = UI.setProp(textJson, 's.t', 'lineHeight', 0)
  ok(zeroLH.ok === false && zeroLH.error.indexOf('大于 0') >= 0, 'text.lineHeight=0 → 明确报错（必须 > 0）')
  const wrongCtrl = UI.setProp(textJson, 's.t', 'shadow', 'md')
  ok(wrongCtrl.ok === false && wrongCtrl.error.indexOf('text') >= 0,
    'text 不接受 shadow（渲染器不读 → 明确拒绝，不写"看着能改"的字段）')
}
{
  // 新字段写入后能读回；清空（''）能删掉
  const colJson = v3json([{ type: 'col', id: 'c', children: [] }])
  const set = UI.setProp(colJson, 's.c', 'shadow', 'lg')
  ok(set.ok === true && JSON.parse(set.json).root.children[0].shadow === 'lg', 'col.shadow=lg 写进 JSON')
  ok(set.ok && v3renderJson(set.json).indexOf('box-shadow:0 16px 40px') >= 0, '写完后渲染出 lg 投影')
  const cleared = UI.setProp(set.json, 's.c', 'borderWidth', '')
  ok(cleared.ok === true && JSON.parse(cleared.json).root.children[0].borderWidth === undefined,
    "borderWidth='' → 字段被删掉（不是写个空串）")
  const np = UI.nodeProps(colJson, 's.c')
  ok(np.ok === true && np.fields.length >= 11, 'nodeProps(col) 的字段表已含新字段')
  const npFrame = UI.nodeProps(v3json([{ type: 'frame', id: 'f', w: 380, h: 640, children: [] }]), 's.f')
  ok(npFrame.ok === true && npFrame.node.w === 380 && npFrame.node.h === 640,
    'nodeProps(frame) 能拿到 w/h（面板不会显示空尺寸）')
}

// ═══════════════════════════════════════════════════════════════════════
// ⑰ v4（docs/UI-V2-FIELDS-V4.md）：扁平绝对定位 x/y/w/h + overflow visible +
//    数字阴影 / 语义色 / image.fit —— 主人给的「书签伸出纸外」验收 spec 必须画出来
//    断言全部抓真实 CSS 片段；老 spec 指纹由 ⑭ 继续守（v4 不许动老输出）
// ═══════════════════════════════════════════════════════════════════════
console.log('\n  ── ⑰ v4 绝对定位 / overflow / 数字阴影 / 语义色 / fit ──')

function tagOf(html, p) {
  const re = new RegExp('data-ui-path="' + String(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"[^>]*')
  const m = String(html).match(re)
  return m ? m[0] : ''
}

// —— 契约 §5 的验收 spec（一字不改）——
const V4_ACCEPT_SPEC = {
  screen: 'bookmark', platform: 'web', size: [560, 720],
  root: {
    type: 'frame', w: 440, h: 620, radius: 18, bg: '#bde3f5',
    overflow: 'visible',
    children: [
      {
        type: 'card', x: 16, y: 16, w: 380, radius: 14, shadow: 1,
        children: [{ type: 'text', text: '192.168.31.111:5566', role: 'h2' }]
      },
      { type: 'button', x: 432, y: 86, w: 20, h: 52, radius: 8, bg: '#f6df8b', text: '直连' }
    ]
  }
}
{
  const rr = UI.renderScreen(V4_ACCEPT_SPEC)
  ok(rr.ok === true, 'v4 验收 spec 渲染成功（书签伸出纸外）')
  const h = rr.ok ? rr.html : ''
  const frameTag = tagOf(h, 'bookmark')
  const cardTag = tagOf(h, 'bookmark.card#0')
  const btnTag = tagOf(h, 'bookmark.button#1')
  // ① 画板：overflow:visible（不被裁剪）—— 书签能伸出去的前提
  ok(frameTag.indexOf('overflow:visible') >= 0, '验收 frame.overflow=visible → overflow:visible（画板不裁剪）')
  ok(frameTag.indexOf('width:440px') >= 0 && frameTag.indexOf('height:620px') >= 0, '验收 frame 固定 440×620')
  ok(frameTag.indexOf('border-radius:18px') >= 0 && frameTag.indexOf('background:#bde3f5') >= 0,
    '验收 frame 圆角 18 / 背景 #bde3f5')
  // ② 卡片：x/y/w 扁平绝对定位（脱离流式）+ shadow 数字别名 1 → sm
  ok(cardTag.indexOf('position:absolute;left:16px;top:16px;width:380px') >= 0,
    '验收 card(x16,y16,w380) → position:absolute;left:16px;top:16px;width:380px')
  ok(cardTag.indexOf('box-shadow:0 1px 2px rgba(16,24,40,.06)') >= 0, '验收 card.shadow=1 → 数字别名 sm 的投影')
  ok(cardTag.indexOf('border-radius:14px') >= 0, '验收 card.radius=14 生效')
  // ③ 按钮：契约点名的真实 HTML 片段（顺序也必须一致）
  ok(btnTag.indexOf('position:absolute;left:432px;top:86px;width:20px;height:52px') >= 0,
    '验收 button → position:absolute;left:432px;top:86px;width:20px;height:52px（契约 §5 原文）')
  ok(btnTag.indexOf('background:#f6df8b') >= 0 && btnTag.indexOf('border-radius:8px') >= 0,
    '验收 button 背景 #f6df8b / 圆角 8 生效')
  // ④ 按钮真的在 frame 的 children 里（没被丢、没被裁掉）——x=432 + w=20 右半伸到 440 之外
  const frameAt = h.indexOf(frameTag)
  const btnAt = h.indexOf(btnTag)
  ok(frameAt >= 0 && btnAt > frameAt, '验收 button 出现在 frame 的 children 中（不被丢弃）')
  ok(h.indexOf('data-ui-path="bookmark.card#0.text#0"') > frameAt, '验收 card 里的 text 也渲染在 frame 内')
  ok(h.indexOf('>直连<') > frameAt && h.indexOf('>192.168.31.111:5566<') > frameAt,
    '验收两块内容（IP / 直连）都渲染出来')
  ok(v3count(h, 'data-ui-path="bookmark.button#1"') === 1, '验收 button 只渲染一次')
}

// —— §1 x/y/w/h：任何节点；x/y 优先 pin；容器 position:relative ——
{
  const xy = v3tag([{ type: 'text', id: 't', text: 'T', x: 5, y: 6 }], 's.t')
  ok(xy.indexOf('position:absolute;left:5px;top:6px') >= 0, 'x/y → position:absolute + left/top')
  ok(xy.indexOf('data-ui-free="xy"') >= 0, 'x/y 元素带 data-ui-free="xy" 标记')
  const onlyY = v3tag([{ type: 'text', id: 't', text: 'T', y: 30 }], 's.t')
  ok(onlyY.indexOf('position:absolute;top:30px') >= 0 && onlyY.indexOf('left:') < 0,
    '只有 y → position:absolute + top（不凭空写 left）')
  const neg = v3tag([{ type: 'text', id: 't', text: 'T', x: -12, y: -8 }], 's.t')
  ok(neg.indexOf('left:-12px') >= 0 && neg.indexOf('top:-8px') >= 0, 'x/y 允许负数（往左/上伸出）')
  const wh = v3tag([{ type: 'text', id: 't', text: 'T', w: 120, h: 40 }], 's.t')
  ok(wh.indexOf('width:120px') >= 0 && wh.indexOf('height:40px') >= 0, 'w/h 单独存在 → 固定宽高')
  ok(wh.indexOf('position:absolute') < 0, '只有 w/h 不写 position:absolute（不脱离流式）')
  const cardWH = v3tag([{ type: 'card', id: 'c', w: 200, h: 80, children: [] }], 's.c')
  ok(cardWH.indexOf('width:200px') >= 0 && cardWH.indexOf('height:80px') >= 0, '容器也认 w/h（card 200×80）')
  const badWH = v3tag([{ type: 'text', id: 't', text: 'T', w: 3, h: 5000 }], 's.t')
  ok(badWH.indexOf('width:3px') < 0 && badWH.indexOf('height:5000px') < 0,
    'w/h 越界（3 / 5000）→ 渲染器不写非法尺寸（不崩）')
  // x/y 优先于 pin（pin 保留给老数据）
  const both = v3tag([{ type: 'text', id: 't', text: 'T', x: 5, y: 6, pin: { left: 100, top: 200 } }], 's.t')
  ok(both.indexOf('left:5px') >= 0 && both.indexOf('top:6px') >= 0, 'x/y 与 pin 同时存在 → x/y 优先')
  ok(both.indexOf('left:100px') < 0 && both.indexOf('top:200px') < 0, 'x/y 优先时旧 pin 的定位不再输出')
  ok(both.indexOf('data-ui-free="xy"') >= 0 && both.indexOf('data-ui-free="pin"') < 0,
    'x/y 优先时标记是 xy，不是 pin')
  const pinOnly = v3tag([{ type: 'text', id: 't', text: 'T', pin: { left: 10, top: 20 } }], 's.t')
  ok(pinOnly.indexOf('data-ui-free="pin"') >= 0 && pinOnly.indexOf('left:10px') >= 0,
    '只有 pin 的老节点 → 行为完全不变（data-ui-free="pin"）')
  // 容器必须是 position:relative（否则 x/y 会相对页面）
  ;['col', 'row', 'card'].forEach(function (t) {
    const tag = v3tag([{ type: t, id: 'c', children: [] }], 's.c')
    ok(tag.indexOf('position:relative') >= 0, t + ' 容器是 position:relative')
  })
  const frameRel = v3tag([{ type: 'frame', id: 'f', w: 100, h: 100, children: [] }], 's.f')
  ok(frameRel.indexOf('position:relative') >= 0, 'frame 容器是 position:relative')
  const listAbs = v3tag([{ type: 'list', id: 'l', items: 1,
    template: { type: 'text', id: 'tp', text: '项', x: 4, y: 5 } }], 's.l')
  ok(listAbs.indexOf('position:relative') >= 0, 'list 的模板项有 x/y → list 自己补 position:relative')
  const listPlain = v3tag([{ type: 'list', id: 'l', items: 1,
    template: { type: 'text', text: '项' } }], 's.l')
  ok(listPlain.indexOf('position:relative') < 0, 'list 没有 x/y → 不凭空写 position:relative（老输出不变）')
}

// —— §2 overflow：visible / hidden（可写 col/row/card/frame/list；frame 默认 hidden）——
{
  const cardDefault = v3tag([{ type: 'card', id: 'c', children: [] }], 's.c')
  ok(cardDefault.indexOf('overflow:') < 0, 'card 不写 overflow → 不输出（CSS 默认 visible，老输出不变）')
  const colHidden = v3tag([{ type: 'col', id: 'c', overflow: 'hidden', children: [] }], 's.c')
  ok(colHidden.indexOf('overflow:hidden') >= 0, 'col.overflow=hidden → overflow:hidden')
  const rowVisible = v3tag([{ type: 'row', id: 'r', overflow: 'visible', children: [] }], 's.r')
  ok(rowVisible.indexOf('overflow:visible') >= 0, 'row.overflow=visible → overflow:visible')
  const cardAuto = v3tag([{ type: 'card', id: 'c', overflow: 'auto', children: [] }], 's.c')
  ok(cardAuto.indexOf('overflow:auto') >= 0, 'card.overflow=auto 仍是合法值（v3 契约继续有效）')
  const listOver = v3tag([{ type: 'list', id: 'l', items: 1, overflow: 'hidden',
    template: { type: 'text', text: '项' } }], 's.l')
  ok(listOver.indexOf('overflow:hidden') >= 0, 'list.overflow=hidden → overflow:hidden')
  const frameDefault = v3tag([{ type: 'frame', id: 'f', w: 100, h: 200, children: [] }], 's.f')
  ok(frameDefault.indexOf('overflow:hidden') >= 0, 'frame 不写 overflow → 默认 hidden（画板要裁）')
  const frameVisible = v3tag([{ type: 'frame', id: 'f', w: 100, h: 200, overflow: 'visible', children: [] }], 's.f')
  ok(frameVisible.indexOf('overflow:visible') >= 0 && frameVisible.indexOf('overflow:hidden') < 0,
    'frame.overflow=visible → 不裁剪（书签前提）')
  const badOver = v3tag([{ type: 'col', id: 'c', overflow: 'scroll', children: [] }], 's.c')
  ok(badOver.indexOf('overflow:scroll') < 0, '非法 overflow=scroll → 渲染器不写非法 CSS（宿主 400 拦）')
}

// —— §3 shadow 数字别名 0/1/2/3 → none/sm/md/lg（字符串仍有效）——
{
  const alias = [
    [0, 'none'],
    [1, '0 1px 2px rgba(16,24,40,.06)'],
    [2, '0 6px 18px rgba(16,24,40,.10)'],
    [3, '0 16px 40px rgba(16,24,40,.16)']
  ]
  alias.forEach(function (pair) {
    const tag = v3tag([{ type: 'col', id: 'c', shadow: pair[0], children: [] }], 's.c')
    ok(tag.indexOf('box-shadow:' + pair[1]) >= 0, 'shadow=' + pair[0] + ' → ' + pair[1])
  })
  const str = v3tag([{ type: 'col', id: 'c', shadow: 'md', children: [] }], 's.c')
  ok(str.indexOf('box-shadow:0 6px 18px rgba(16,24,40,.10)') >= 0, 'shadow 字符串仍有效（md）')
  const cardAlias = v3tag([{ type: 'card', id: 'c', shadow: 1, children: [] }], 's.c')
  ok(cardAlias.indexOf('box-shadow:0 1px 2px rgba(16,24,40,.06)') >= 0, 'card.shadow=1 → sm（容器同样认数字）')
  const btnAlias = v3tag([{ type: 'button', id: 'b', text: 'B', shadow: 2 }], 's.b')
  ok(btnAlias.indexOf('box-shadow:0 6px 18px rgba(16,24,40,.10)') >= 0, 'button.shadow=2 → md')
  const bad = v3tag([{ type: 'col', id: 'c', shadow: 9, children: [] }], 's.c')
  ok(bad.indexOf('box-shadow:none') >= 0, 'shadow=9 越界 → 渲染成 none（不崩、不写非法 CSS）')
}

// —— §3 语义色：text.color / badge.color / button.fg ——
const SEMANTIC = {
  ink: 'var(--dsw-alias-label-primary,#1c1f23)',
  secondary: 'var(--dsw-alias-label-secondary,#5b6169)',
  muted: 'var(--dsw-alias-label-tertiary,#8b9199)',
  brand: 'var(--dsw-alias-brand-primary,#3b82f6)',
  danger: 'var(--dsw-alias-state-error-primary,#e5484d)',
  success: 'var(--dsw-alias-state-success-primary,#1a7f37)',
  warning: 'var(--dsw-alias-state-warning-primary,#b54708)'
}
{
  Object.keys(SEMANTIC).forEach(function (name) {
    const tag = v3tag([{ type: 'text', id: 't', text: 'T', color: name }], 's.t')
    ok(tag.indexOf('color:' + SEMANTIC[name]) >= 0, 'text.color="' + name + '" → 主题 token')
  })
  const hint = v3tag([{ type: 'text', id: 't', text: 'T', role: 'hint', color: 'muted' }], 's.t')
  ok(hint.indexOf('color:' + SEMANTIC.muted) >= 0 && hint.indexOf('var(--dsw-alias-label-tertiary,#8b9199)') >= 0,
    'role=hint + color=muted → 语义色覆盖 role 默认灰（颜色只有一条）')
  ok(v3count(hint, 'color:') === 1, '语义色不产生第二条 color 声明')
  const badgeSem = v3tag([{ type: 'badge', id: 'b', text: '●', color: 'success' }], 's.b')
  ok(badgeSem.indexOf('color:' + SEMANTIC.success) >= 0, 'badge.color=success → 主题成功色')
  const btnFg = v3tag([{ type: 'button', id: 'b', text: 'B', fg: 'warning' }], 's.b')
  ok(btnFg.indexOf('color:' + SEMANTIC.warning) >= 0, 'button.fg=warning → 主题警告色')
  const custom = v3tag([{ type: 'text', id: 't', text: 'T', color: '#abc' }], 's.t')
  ok(custom.indexOf('color:#abc') >= 0, '不认识的字符串仍原样当 CSS 颜色（兼容）')
  const dangerStill = v3tag([{ type: 'text', id: 't', text: 'T', color: 'danger' }], 's.t')
  ok(dangerStill.indexOf('color:' + 'var(--dsw-alias-state-error-primary,#e5484d)') >= 0,
    'text.color=danger 与 v3 输出完全一致（语义色不改变老值）')
}

// —— §4 image.fit：cover / contain / fill（默认 cover）——
{
  function imgHtml(over) {
    const node = Object.assign({ type: 'image', id: 'i', ratio: 1.6, src: 'https://example.com/a.png' }, over)
    return v3render([node])
  }
  ok(imgHtml({ fit: 'contain' }).indexOf('object-fit:contain') >= 0, 'image.fit=contain → object-fit:contain')
  ok(imgHtml({ fit: 'fill' }).indexOf('object-fit:fill') >= 0, 'image.fit=fill → object-fit:fill')
  ok(imgHtml({ fit: 'cover' }).indexOf('object-fit:cover') >= 0, 'image.fit=cover → object-fit:cover')
  ok(imgHtml({}).indexOf('object-fit:cover') >= 0, 'image 不写 fit → 默认 cover（老稿不变）')
  ok(imgHtml({ fit: 'zoom' }).indexOf('object-fit:cover') >= 0, 'image.fit=zoom 非法 → 兜底 cover（不写非法值）')
  const noSrc = v3render([{ type: 'image', id: 'i', ratio: 1.6, fit: 'contain' }])
  ok(noSrc.indexOf('object-fit:') < 0, '没有 src 的占位图不输出 object-fit（仍是灰底占位）')
}

// —— 公开表 / setProp：v4 字段进白名单，非法值明确报错 ——
{
  ok(JSON.stringify(UI.ENUMS.fit) === JSON.stringify(['cover', 'contain', 'fill']), 'ENUMS.fit = cover / contain / fill')
  ok(UI.FIELDS_BY_TYPE.col.overflow === 1 && UI.FIELDS_BY_TYPE.row.overflow === 1 &&
    UI.FIELDS_BY_TYPE.card.overflow === 1, 'col/row/card 白名单收下 overflow')
  ok(UI.FIELDS_BY_TYPE.list.overflow === 1, 'list 白名单收下 overflow（契约 §2 可写 list）')
  ok(UI.FIELDS_BY_TYPE.image.fit === 1, 'image 白名单收下 fit')
  const frameKeys = Object.keys(UI.FIELDS_BY_TYPE.frame).sort().join(',')
  ok(frameKeys === 'bg,borderColor,borderRadius,borderWidth,gap,group,h,name,overflow,pad,radius,shadow,value,w,when',
    'frame 白名单 = v3 的 11 个 + v5 的 group / value / when + v7 的 borderRadius')
  // setProp：shadow 数字 / overflow / fit 可写
  const colJson = v3json([{ type: 'col', id: 'c', children: [] }])
  const s1 = UI.setProp(colJson, 's.c', 'shadow', 1)
  ok(s1.ok === true && JSON.parse(s1.json).root.children[0].shadow === 1, 'setProp col.shadow=1（数字）→ 写进 JSON')
  ok(s1.ok && v3renderJson(s1.json).indexOf('box-shadow:0 1px 2px rgba(16,24,40,.06)') >= 0,
    'setProp col.shadow=1 渲染出 sm 投影')
  const s9 = UI.setProp(colJson, 's.c', 'shadow', 9)
  ok(s9.ok === false && s9.error.indexOf('shadow') >= 0 && /0/.test(s9.error) && /3/.test(s9.error),
    'setProp shadow=9 → 报错点名 shadow 与 0 / 1 / 2 / 3 范围')
  const sFrac = UI.setProp(colJson, 's.c', 'shadow', 1.5)
  ok(sFrac.ok === false && sFrac.error.indexOf('shadow') >= 0, 'setProp shadow=1.5 → 报错（别名只有整数 0–3）')
  const ovOk = UI.setProp(colJson, 's.c', 'overflow', 'visible')
  ok(ovOk.ok === true && v3renderJson(ovOk.json).indexOf('overflow:visible') >= 0, 'setProp col.overflow=visible → 可写可渲染')
  const ovBad = UI.setProp(colJson, 's.c', 'overflow', 'scroll')
  ok(ovBad.ok === false && ovBad.error.indexOf('overflow') >= 0 && /visible/.test(ovBad.error),
    'setProp overflow=scroll → 报错并列出合法值')
  const imgJson = v3json([{ type: 'image', id: 'i', ratio: 1.6, src: 'https://example.com/a.png' }])
  const fitOk = UI.setProp(imgJson, 's.i', 'fit', 'contain')
  ok(fitOk.ok === true && v3renderJson(fitOk.json).indexOf('object-fit:contain') >= 0,
    'setProp image.fit=contain → 可写可渲染')
  const fitBad = UI.setProp(imgJson, 's.i', 'fit', 'zoom')
  ok(fitBad.ok === false && fitBad.error.indexOf('fit') >= 0 && /cover/.test(fitBad.error),
    'setProp image.fit=zoom → 报错并列出 cover / contain / fill')
  // B-12 语义一个字都不动：v1 setProp 仍拒绝 x / y / w / h（v2 写盘由 40-store 收）
  ;['x', 'y', 'w', 'h'].forEach(function (k) {
    const r = UI.setProp(colJson, 's.c', k, 10)
    ok(r.ok === false && /pin/.test(r.error), 'setProp ' + k + ' 仍明确拒绝并指路 pin（B-12 语义不变）')
  })
}

// ═══════════════════════════════════════════════════════════════════════
// ⑱ v5（docs/UI-V2-INTERACTIONS-V5.md）：group / value / when 只输出 data 属性
//    + on 支持字符串（老）与 {click:"…"}（新）。
//    渲染器**不做任何交互逻辑** ✗ ——「点 B 显示 B」是视图预览引擎的活；
//    这里只保证视图能从 HTML 里读到分组信息、且只有 go: 才发 data-go。
// ═══════════════════════════════════════════════════════════════════════
console.log('\n  ── ⑱ v5 交互数据属性：group / value / when + on 两种形态 ──')
// 抓**整个开标签**（data-ui-* 新属性在 data-ui-path 之前，tagOf 只从 path 开始截不到）
function openTagOf(html, p) {
  const s = String(html || '')
  const re = new RegExp('data-ui-path="' + String(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"')
  const m = s.match(re)
  if (!m) return ''
  const start = s.lastIndexOf('<div', m.index)
  const end = s.indexOf('>', m.index)
  return start >= 0 && end > m.index ? s.slice(start, end + 1) : ''
}
function v5render(nodes) {
  const r = UI.renderScreen({ screen: 's', platform: 'web', size: [400, 900],
    root: { type: 'col', children: nodes } })
  return r.ok ? r.html : ''
}
const V5_ACCEPT_SPEC = {
  screen: 'tabdemo', platform: 'web', size: [400, 900],
  root: {
    type: 'col', pad: 16, gap: 12, children: [
      { type: 'row', gap: 8, children: [
        { type: 'button', id: 'btnA', text: 'A', variant: 'primary', on: { click: 'select:tab:a' } },
        { type: 'button', id: 'btnB', text: 'B', on: { click: 'select:tab:b' } }
      ] },
      { type: 'card', id: 'cardA', group: 'tab', value: 'a', when: 'tab==a',
        children: [{ type: 'text', text: '这是 A 的内容' }] },
      { type: 'card', id: 'cardB', group: 'tab', value: 'b', when: 'tab==b',
        children: [{ type: 'text', text: '这是 B 的内容' }] },
      { type: 'button', id: 'copy', text: '复制地址', on: { click: 'copy:192.168.31.111:5566' } }
    ]
  }
}
{
  const r = UI.renderScreen(V5_ACCEPT_SPEC)
  ok(r.ok === true, 'v5 验收 spec 渲染成功')
  const h = r.ok ? r.html : ''
  const aTag = openTagOf(h, 'tabdemo.cardA')
  const bTag = openTagOf(h, 'tabdemo.cardB')
  // ① 三个新字段 → 三个 data 属性（视图按 [data-ui-group] 找组员）
  ok(aTag.indexOf('data-ui-group="tab"') >= 0, 'cardA 输出 data-ui-group="tab"')
  ok(aTag.indexOf('data-ui-value="a"') >= 0, 'cardA 输出 data-ui-value="a"')
  ok(aTag.indexOf('data-ui-when="tab==a"') >= 0, 'cardA 输出 data-ui-when="tab==a"')
  ok(bTag.indexOf('data-ui-group="tab"') >= 0 && bTag.indexOf('data-ui-value="b"') >= 0 &&
    bTag.indexOf('data-ui-when="tab==b"') >= 0, 'cardB 输出 group=tab / value=b / when=tab==b')
  eq(v3count(h, 'data-ui-group="tab"'), 2, '两张卡片各带一次 data-ui-group（不重复输出）')
  const leafTag = openTagOf(v5render([{ type: 'text', id: 'leaf', text: 'L', group: 'conn', value: 'lan', when: 'conn==lan' }]), 's.leaf')
  ok(leafTag.indexOf('data-ui-group="conn"') >= 0 && leafTag.indexOf('data-ui-value="lan"') >= 0 &&
    leafTag.indexOf('data-ui-when="conn==lan"') >= 0, '叶子节点（text）同样输出三个 data 属性（不只容器）')
  // ② 渲染器不做交互：两个分组卡片初始都输出（显隐由视图预览态决定）
  ok(h.indexOf('data-ui-path="tabdemo.cardA"') >= 0, 'cardA 仍在 HTML 里（渲染器不按 when 自己藏）')
  ok(h.indexOf('data-ui-path="tabdemo.cardB"') >= 0, 'cardB 仍在 HTML 里（渲染器不实现同页切换）')
  ok(h.indexOf('>这是 A 的内容<') >= 0 && h.indexOf('>这是 B 的内容<') >= 0,
    '两段内容都照常渲染（不加 display:none 之类的假交互）')
  ok(v3count(h, 'display:none') === 0, '渲染器不按 group/when 注入 display:none')
  // ③ on 对象：只有 go: 才发 data-go；select: / copy: 交给视图
  ;[['tabdemo.row#0.btnA', 'A'], ['tabdemo.row#0.btnB', 'B'], ['tabdemo.copy', '复制地址']].forEach(function (pair) {
    const t = openTagOf(h, pair[0])
    ok(!!t, '验收 spec 的按钮「' + pair[1] + '」渲染出来')
    ok(t.indexOf('data-go') < 0, '「' + pair[1] + '」是 select:/copy: 动作 → 不发 data-go')
  })
}
{
  // on 的两种写法 + 只有 go: 才发 data-go
  function btnTagOf(on, extra) {
    const node = Object.assign({ type: 'button', id: 'x', text: 'X', on: on }, extra || {})
    return openTagOf(v5render([node]), 's.x')
  }
  ok(btnTagOf('go:设置页').indexOf('data-go="go:设置页"') >= 0,
    'on 字符串 "go:设置页" → data-go（老写法的历史行为）')
  ok(btnTagOf({ click: 'go:设置页' }).indexOf('data-go="go:设置页"') >= 0,
    'on 对象 {click:"go:设置页"} → data-go（新写法同样有效）')
  ok(btnTagOf({ click: 'select:tab:b' }).indexOf('data-go') < 0, 'select: 动作不发 data-go')
  ok(btnTagOf({ click: 'copy:192.168.31.111:5566' }).indexOf('data-go') < 0, 'copy: 动作不发 data-go')
  ok(btnTagOf('back:').indexOf('data-go') < 0, '字符串形式的 back: 也不发 data-go（只有 go: 才发）')
  ok(btnTagOf({ hover: 'select:tab:a' }).indexOf('data-go') < 0, 'on 对象里没有 click → 不崩、不发 data-go')
  ok(btnTagOf('go:设置页', { disabled: true }).indexOf('data-go') < 0,
    'disabled 仍然压掉 data-go（P1-9 语义不变）')
  const disabledGroup = btnTagOf({ click: 'select:tab:a' }, { disabled: true, group: 'tab', value: 'a' })
  ok(disabledGroup.indexOf('data-ui-disabled="true"') >= 0 && disabledGroup.indexOf('data-ui-group="tab"') >= 0,
    'disabled + group：禁用标记与分组属性可以共存')
}
{
  // 转义 / 只写一部分字段 / input.value 老语义
  const escTag = openTagOf(v5render([{ type: 'text', id: 'e', text: 'E', group: 'a"b<c', value: 'v&1', when: 'g==v&1' }]), 's.e')
  ok(escTag.indexOf('data-ui-group="a&quot;b&lt;c"') >= 0, 'group 的特殊字符被转义（不会破 HTML）')
  ok(escTag.indexOf('data-ui-value="v&amp;1"') >= 0, 'value 的 & 被转义')
  ok(escTag.indexOf('data-ui-when="g==v&amp;1"') >= 0, 'when 的 & 被转义')
  const wOnly = openTagOf(v5render([{ type: 'text', id: 'w', text: 'W', when: 'tab==b' }]), 's.w')
  ok(wOnly.indexOf('data-ui-when="tab==b"') >= 0 && wOnly.indexOf('data-ui-group') < 0 && wOnly.indexOf('data-ui-value') < 0,
    '只写 when → 只输出 data-ui-when（不凭空补 group/value）')
  const gOnly = openTagOf(v5render([{ type: 'text', id: 'g', text: 'G', group: 'tab' }]), 's.g')
  ok(gOnly.indexOf('data-ui-group="tab"') >= 0 && gOnly.indexOf('data-ui-value') < 0,
    '只写 group → 只输出 data-ui-group')
  const vOnly = openTagOf(v5render([{ type: 'text', id: 'v', text: 'V', value: 'x' }]), 's.v')
  ok(vOnly.indexOf('data-ui-value') < 0,
    '没有 group 的 value 不当组值输出（value 只在组员上有意义）')
  const inputHtml = v5render([{ type: 'input', id: 'mail', label: '邮箱', value: '已填写' }])
  ok(inputHtml.indexOf('data-ui-value') < 0, 'input.value 是老字段（输入框内容），不会被误标成 data-ui-value')
  ok(inputHtml.indexOf('已填写') >= 0, 'input.value 仍照常渲染成输入内容（老输出不变）')
  const inputGroup = openTagOf(v5render([{ type: 'input', id: 'ig', label: 'L', group: 'tab', value: 'a' }]), 's.ig')
  ok(inputGroup.indexOf('data-ui-group="tab"') >= 0 && inputGroup.indexOf('data-ui-value="a"') >= 0,
    'input 显式写成组员（group + value）时才输出组属性')
}
{
  // ⑭ 的冻结指纹继续守老输出：新属性一个都不许漏进老 spec
  const legacy = UI.renderScreen(LEGACY_SPEC).html
  ok(v3count(legacy, 'data-ui-group') === 0 && v3count(legacy, 'data-ui-value') === 0 &&
    v3count(legacy, 'data-ui-when') === 0, '老 spec 输出里没有 data-ui-group / value / when（逐字节指纹见 ⑭）')
}
{
  // 公开表：14 种控件都收下三个新字段（面板/宿主据此校验）
  const V5_TYPES = ['col', 'row', 'card', 'list', 'text', 'button', 'input', 'image', 'icon', 'divider', 'switch', 'badge', 'avatar', 'frame']
  ok(V5_TYPES.every(function (t) {
    return UI.FIELDS_BY_TYPE[t] && UI.FIELDS_BY_TYPE[t].group === 1 &&
      UI.FIELDS_BY_TYPE[t].value === 1 && UI.FIELDS_BY_TYPE[t].when === 1
  }), 'FIELDS_BY_TYPE：14 种控件都收下 group / value / when（任何类型都能当组员）')
  ok(!!UI.EDITABLE.group && !!UI.EDITABLE.value && !!UI.EDITABLE.when,
    'EDITABLE 收下 group / value / when（v1 面板也能写）')
  ok(V5_TYPES.every(function (t) {
    const keys = (UI.FIELD_SPECS[t] || []).map(function (f) { return f.key })
    return keys.indexOf('group') >= 0 && keys.indexOf('value') >= 0 && keys.indexOf('when') >= 0
  }), 'FIELD_SPECS：14 种控件都列出 group / value / when（面板能显示）')
}

// ═══════════════════════════════════════════════════════════════════════
// ⑲ v6 视觉细化（docs/UI-V2-FIELDS-V6.md §1）
//    bgGradient / shadow 任意 CSS + soft|medium|strong 预设 / opacity / backdropBlur /
//    fontSize·fontWeight 别名 / writingMode:vertical-rl / hover·active 数据属性 +
//    共享样式表（每次渲染只一份）+ name 图层名。
//    老 spec 输出仍由 ⑭ 的 sha1 逐字节守（这里只加"新字段不输出"的复核）。
// ═══════════════════════════════════════════════════════════════════════
console.log('\n  ── ⑲ v6 视觉细化：渐变 / 自定义阴影 / 透明度 / 毛玻璃 / 别名 / 竖排 / hover-active / name ──')
function v6render(nodes, extra) {
  const root = Object.assign({ type: 'col', children: nodes }, extra || {})
  const r = UI.renderScreen({ screen: 's', platform: 'web', size: [400, 900], root: root })
  return r.ok ? r.html : ''
}
{
  // ① 契约 §4① 验收 spec：卡片一次带上渐变 / 自定义阴影 / 透明度 / 毛玻璃 / hover
  const h = v6render([{
    type: 'card', id: 'glass',
    bgGradient: { from: '#c9e8f7', to: '#a8d5ef', angle: 160 },
    shadow: '0 10px 30px rgba(40,80,110,.18)',
    opacity: 0.9, backdropBlur: 6,
    hover: { bg: '#ffffff', lift: 2 },
    children: [{ type: 'text', text: '毛玻璃' }]
  }])
  const t = openTagOf(h, 's.glass')
  ok(h.indexOf('linear-gradient(160deg, #c9e8f7, #a8d5ef)') >= 0, 'bgGradient → background:linear-gradient(160deg, …)')
  ok(t.indexOf('box-shadow:0 10px 30px rgba(40,80,110,.18)') >= 0, 'shadow 原样透传任意 CSS 字符串')
  ok(t.indexOf('opacity:.9') >= 0, 'opacity:0.9 → opacity:.9')
  ok(t.indexOf('backdrop-filter:blur(6px)') >= 0, 'backdropBlur:6 → backdrop-filter:blur(6px)')
  ok(t.indexOf('data-ui-hover="1"') >= 0, 'hover → data-ui-hover 标记')
  ok(t.indexOf('--ui-hv-bg:#ffffff') >= 0, 'hover.bg → 内联变量 --ui-hv-bg')
  ok(t.indexOf('--ui-hv-tf:translateY(-2px)') >= 0, 'hover.lift:2 → --ui-hv-tf:translateY(-2px)')
  ok(t.indexOf('data-ui-active') < 0, '没写 active → 不输出 data-ui-active')
  // 共享样式：只在末尾一份，且是契约 §1 的那段选择器
  eq(v3count(h, '<style data-ui-fx="1">'), 1, '共享样式表只出现 1 次（不按节点重复）')
  ok(h.indexOf('[data-ui-hover]:hover{background:var(--ui-hv-bg,unset);color:var(--ui-hv-fg,unset);transform:var(--ui-hv-tf,none)}') >= 0,
    '共享样式含契约 §1 的 hover 规则（bg / color / transform 三个变量）')
  // v7（docs/UI-V2-FIELDS-V7.md §2.3）：active 也认 lift → 规则多一个 transform 变量
  ok(h.indexOf('[data-ui-active]:active{background:var(--ui-ac-bg,unset);color:var(--ui-ac-fg,unset);transform:var(--ui-ac-tf,none)}') >= 0,
    '共享样式含 active 规则（bg / color / transform 三个变量）')
  ok(h.endsWith('</style>'), '共享样式表在渲染 HTML 末尾')
}
{
  // ② 渐变优先于 bg（两者同时存在只输出渐变；不同时写两条 background）
  const t = openTagOf(v6render([{ type: 'card', id: 'g1', bg: 'accent', bgGradient: { from: '#111', to: '#222', angle: 90 } }]), 's.g1')
  ok(t.indexOf('background:linear-gradient(90deg, #111, #222)') >= 0, 'bg + bgGradient 并存 → 渐变生效')
  eq(v3count(t, 'background:'), 1, '渐变优先时只输出一条 background 声明（不残留 bg）')
  ok(t.indexOf('background:var(--dsw-alias-brand-primary') < 0, 'bg 被渐变覆盖（不输出 accent 底色）')
  // ③ angle 缺省 160（契约 §1：默认 160）
  ok(v6render([{ type: 'col', id: 'g2', bgGradient: { from: '#fff', to: '#000' } }]).indexOf('linear-gradient(160deg, #fff, #000)') >= 0,
    'bgGradient 不写 angle → 默认 160deg')
  // ④ frame / button / badge 也认 bgGradient（与 bg 同源的控件）
  ok(v6render([{ type: 'frame', id: 'fr', w: 100, h: 200, bgGradient: { from: '#a', to: '#b' } }]).indexOf('linear-gradient(160deg, #a, #b)') >= 0,
    'frame 也认 bgGradient')
  ok(openTagOf(v6render([{ type: 'button', id: 'bt', text: 'B', variant: 'primary', bgGradient: { from: '#a', to: '#b' } }]), 's.bt')
    .indexOf('background:linear-gradient(160deg, #a, #b)') >= 0, 'button 也认 bgGradient（覆盖 variant 主色）')
  ok(openTagOf(v6render([{ type: 'badge', id: 'bdb', text: 'N', bgGradient: { from: '#a', to: '#b' } }]), 's.bdb')
    .indexOf('background:linear-gradient(160deg, #a, #b)') >= 0, 'badge 也认 bgGradient')
}
{
  // ⑤ shadow 预设 soft / medium / strong（契约 §1 的三个字面量）+ 仍认老值
  ;[['soft', '0 6px 18px rgba(16,24,40,.10)'], ['medium', '0 10px 30px rgba(40,80,110,.18)'],
    ['strong', '0 18px 44px rgba(16,24,40,.24)']].forEach(function (pair) {
    const t = openTagOf(v6render([{ type: 'col', id: 'x', shadow: pair[0], children: [] }]), 's.x')
    ok(t.indexOf('box-shadow:' + pair[1]) >= 0, 'shadow 预设 ' + pair[0] + ' → ' + pair[1])
  })
  ok(openTagOf(v6render([{ type: 'card', id: 'x', shadow: 'lg' }]), 's.x')
    .indexOf('box-shadow:0 16px 40px rgba(16,24,40,.16)') >= 0, '老预设 lg 仍原样（v3 语义不变）')
  ok(openTagOf(v6render([{ type: 'card', id: 'x', shadow: 2 }]), 's.x')
    .indexOf('box-shadow:0 6px 18px rgba(16,24,40,.10)') >= 0, '数字阴影 2 仍可用（v4 语义不变）')
  ok(openTagOf(v6render([{ type: 'card', id: 'x', shadow: 'inset 0 1px 0 #fff' }]), 's.x')
    .indexOf('box-shadow:inset 0 1px 0 #fff') >= 0, 'inset 之类的自定义阴影也能原样透传')
  const badShadow = openTagOf(v6render([{ type: 'card', id: 'x', shadow: 'xxl' }]), 's.x')
  ok(badShadow.indexOf('box-shadow:none') >= 0, 'shadow 不是可识别的 CSS → 退化为 none（不写非法 CSS）')
}
{
  // ⑥ opacity / backdropBlur 对任意节点都生效（契约说是"元素整体"）
  const t = openTagOf(v6render([{ type: 'text', id: 'x', text: 'T', opacity: 0, backdropBlur: 12 }]), 's.x')
  ok(t.indexOf('opacity:0') >= 0, 'opacity:0 照写（0 是合法值，不是"没写"）')
  ok(t.indexOf('backdrop-filter:blur(12px)') >= 0, 'backdropBlur 对叶子节点（text）同样生效')
  ok(openTagOf(v6render([{ type: 'card', id: 'x', opacity: 1 }]), 's.x').indexOf('opacity:1') >= 0,
    'opacity:1 也照写（合法边界）')
  ok(openTagOf(v6render([{ type: 'card', id: 'x', opacity: 1.5 }]), 's.x').indexOf('opacity') < 0,
    'opacity 越界（1.5）→ 渲染器不写非法值（宿主会 400）')
}
{
  // ⑦ fontSize / fontWeight 别名（同时存在以别名为准，契约 §1）
  const t = openTagOf(v6render([{ type: 'text', id: 'x', text: 'T', fontSize: 17, fontWeight: 700, color: '#1d2b36' }]), 's.x')
  ok(t.indexOf('font-size:17px') >= 0, 'fontSize:17 → font-size:17px')
  ok(t.indexOf('font-weight:700') >= 0, 'fontWeight:700 → font-weight:700')
  ok(t.indexOf('color:#1d2b36') >= 0, 'color 不受别名影响')
  const both = openTagOf(v6render([{ type: 'text', id: 'x', text: 'T', size: 12, fontSize: 18, weight: 400, fontWeight: 600 }]), 's.x')
  ok(both.indexOf('font-size:18px') >= 0 && both.indexOf('font-size:12px') < 0, 'fontSize 与 size 并存 → 以 fontSize 为准')
  ok(both.indexOf('font-weight:600') >= 0 && both.indexOf('font-weight:400') < 0, 'fontWeight 与 weight 并存 → 以 fontWeight 为准')
  const roleDefault = openTagOf(v6render([{ type: 'text', id: 'x', text: 'T', role: 'h1' }]), 's.x')
  ok(roleDefault.indexOf('font-size:24px') >= 0 && roleDefault.indexOf('font-weight:600') >= 0,
    '不写别名时 role 默认值不变（老外观）')
}
{
  // ⑧ writingMode: vertical-rl 与 vertical 等价（都输出 writing-mode:vertical-rl）
  ;['vertical', 'vertical-rl'].forEach(function (wm) {
    ok(openTagOf(v6render([{ type: 'text', id: 'x', text: 'T', writingMode: wm }]), 's.x')
      .indexOf('writing-mode:vertical-rl') >= 0, 'writingMode=' + wm + ' → writing-mode:vertical-rl')
  })
  ok(openTagOf(v6render([{ type: 'text', id: 'x', text: 'T' }]), 's.x').indexOf('writing-mode') < 0,
    '不写 writingMode → 一条都不输出（老输出不变）')
}
{
  // ⑨ active（按下态）→ data-ui-active + --ui-ac-* 变量；hover 只写 lift 也要有触发点
  const t = openTagOf(v6render([{ type: 'button', id: 'x', text: 'B', active: { bg: '#123456', color: '#fff' } }]), 's.x')
  ok(t.indexOf('data-ui-active="1"') >= 0, 'active → data-ui-active 标记')
  ok(t.indexOf('--ui-ac-bg:#123456') >= 0, 'active.bg → --ui-ac-bg')
  ok(t.indexOf('--ui-ac-fg:#fff') >= 0, 'active.color → --ui-ac-fg')
  ok(t.indexOf('data-ui-hover') < 0, '没写 hover → 不输出 data-ui-hover')
  const liftOnly = openTagOf(v6render([{ type: 'card', id: 'x', hover: { lift: 1 } }]), 's.x')
  ok(liftOnly.indexOf('data-ui-hover="1"') >= 0 && liftOnly.indexOf('--ui-hv-tf:translateY(-1px)') >= 0,
    'hover 只写 lift 也输出标记 + --ui-hv-tf')
  ok(liftOnly.indexOf('--ui-hv-bg') < 0, '没写 hover.bg → 不输出 --ui-hv-bg')
}
{
  // ⑩ 一页里两个不同节点都写 hover → 共享样式仍然只有一份（契约 §1 硬约束）
  const h = v6render([
    { type: 'card', id: 'a', hover: { bg: '#fff' } },
    { type: 'button', id: 'b', text: 'B', hover: { bg: '#eee' }, active: { bg: '#ddd' } }
  ])
  eq(v3count(h, 'data-ui-hover="1"'), 2, '两个节点各带一次 data-ui-hover')
  eq(v3count(h, '<style'), 1, '整页共享 <style> 只有一份（不按节点重复）')
  eq(v3count(h, '[data-ui-hover]:hover'), 1, 'hover 规则只定义一次')
}
{
  // ⑪ name：任何节点都能表达图层名（进 UNIVERSAL；frame / icon 的既有 name 语义不变）
  const named = UI.layerTree({ screen: 's', root: { type: 'col', children: [
    { type: 'card', id: 'c1', name: '登录卡片', children: [] },
    { type: 'frame', id: 'f1', name: '局域网', w: 300, h: 500, children: [] },
    { type: 'icon', id: 'i1', name: 'star' }
  ] } })
  const cRow = named.filter(function (n) { return n.path === 's.c1' })[0]
  ok(!!cRow && cRow.label.indexOf('登录卡片') >= 0, '非 frame 节点带 name → 图层树标签显示该名字')
  ok(!!cRow && cRow.label.indexOf('卡片') >= 0, '图层名仍带类型标签（与 frame 的「画板「…」」同款）')
  const fRow = named.filter(function (n) { return n.path === 's.f1' })[0]
  ok(!!fRow && fRow.label === '画板「局域网」', 'frame 的 name 语义不变（仍是「画板「局域网」」）')
  const iRow = named.filter(function (n) { return n.path === 's.i1' })[0]
  ok(!!iRow && iRow.label === '图标 i1', 'icon.name 仍是图标名（不被当成图层名）')
}
{
  // ⑫ 老 spec 复核：新数据属性 / 新 CSS 一个都不许漏进老输出（逐字节指纹见 ⑭）
  const legacy = UI.renderScreen(LEGACY_SPEC).html
  ok(v3count(legacy, 'data-ui-hover') === 0 && v3count(legacy, 'data-ui-active') === 0, '老 spec 没有 data-ui-hover / active')
  ok(v3count(legacy, 'data-ui-fx') === 0 && v3count(legacy, '--ui-hv-') === 0, '老 spec 没有共享样式 / 内联变量')
  ok(v3count(legacy, 'backdrop-filter') === 0 && v3count(legacy, 'linear-gradient') === 0, '老 spec 没有 backdrop-filter / linear-gradient')
  eq(v3count(legacy, '<style'), 0, '老 spec 的渲染结果末尾不追加 <style>（逐字节不变）')
}
{
  // ⑬ 公开表：别名与视觉字段进白名单/面板字段表
  ok(UI.FIELDS_BY_TYPE.text.fontSize === 1 && UI.FIELDS_BY_TYPE.text.fontWeight === 1,
    'FIELDS_BY_TYPE.text 收下 fontSize / fontWeight（别名）')
  ok(!!UI.EDITABLE.fontSize && !!UI.EDITABLE.fontWeight, 'EDITABLE 收下 fontSize / fontWeight')
  ok(!!UI.EDITABLE.bgGradient && !!UI.EDITABLE.opacity && !!UI.EDITABLE.backdropBlur &&
    !!UI.EDITABLE.hover && !!UI.EDITABLE.active, 'EDITABLE 收下 bgGradient / opacity / backdropBlur / hover / active')
  ok(!!UI.EDITABLE.name, 'EDITABLE 收下 name（任何节点都能写图层名）')
  const textSpecs = (UI.FIELD_SPECS.text || []).map(function (f) { return f.key })
  ok(textSpecs.indexOf('fontSize') >= 0 && textSpecs.indexOf('fontWeight') >= 0,
    'FIELD_SPECS.text 列出 fontSize / fontWeight（面板能显示）')
  ok(JSON.stringify(UI.ENUMS.writingMode) === JSON.stringify(['vertical', 'vertical-rl']),
    'ENUMS.writingMode = vertical / vertical-rl')
}

// ═══════════════════════════════════════════════════════════════════════
// ⑳ v7（docs/UI-V2-FIELDS-V7.md §1/§2）：条件样式 / button 字段对齐 /
//    borderRadius 别名 / active.lift —— 静态渲染取 default（无则第一个键）
// ═══════════════════════════════════════════════════════════════════════
console.log('\n  ── ⑳ v7 条件样式：bg / fg / color / shadow / opacity 的状态映射 ──')
function v7render(nodes) {
  const r = UI.renderScreen({ screen: 's', platform: 'web', size: [400, 900],
    root: { type: 'col', gap: 0, children: nodes } })
  return r.ok ? r.html : ''
}
{
  // ① 有 default → 用 default（静态渲染不猜当前组状态）
  const t = openTagOf(v7render([{ type: 'col', id: 'x', bg: { 'conn==lan': '#ffffff', 'conn==public': '#eeeeee', default: '#00000000' }, children: [] }]), 's.x')
  ok(t.indexOf('background:#00000000') >= 0, 'bg 状态映射 → 静态渲染取 default')
  ok(t.length > 0 && t.indexOf('background:#ffffff') < 0, 'bg 状态映射 → 静态渲染不取命中的键（状态只在预览里算）')
  // ② 没有 default → 第一个键（与"选中的是第一个值"一致）
  const t2 = openTagOf(v7render([{ type: 'col', id: 'x', bg: { 'conn==lan': '#111111', 'conn==public': '#222222' }, children: [] }]), 's.x')
  ok(t2.indexOf('background:#111111') >= 0, 'bg 状态映射无 default → 取第一个键的值')
  // ③ 取 default 后的输出与静态值逐字节一致
  const staticTag = openTagOf(v7render([{ type: 'col', id: 'x', bg: '#00ff00', children: [] }]), 's.x')
  const condTag = openTagOf(v7render([{ type: 'col', id: 'x', bg: { 'conn==lan': '#ff0000', default: '#00ff00' }, children: [] }]), 's.x')
  ok(staticTag === condTag, 'bg 条件映射取 default 后与静态 bg 的 HTML 逐字节一致')
  // ④ 空对象 / 非法键：不崩、不把对象 String 成 [object Object]
  const empty = openTagOf(v7render([{ type: 'col', id: 'x', bg: {}, children: [] }]), 's.x')
  ok(empty.indexOf('background:') < 0, 'bg:{} → 不写 background（回落到默认，不崩）')
  const badKey = openTagOf(v7render([{ type: 'col', id: 'x', bg: { nope: '#123456', default: '#abcdef' }, children: [] }]), 's.x')
  ok(badKey.indexOf('background:#abcdef') >= 0, 'bg 映射里的非法键被跳过（static 取 default）')
  ok(badKey.indexOf('#123456') < 0, 'bg 映射的非法键对应值不参与取值')
  ok(v7render([{ type: 'col', id: 'x', bg: { 'conn==lan': '#fff' }, children: [] }]).indexOf('[object Object]') < 0,
    '状态映射对象不会被 String() 成 [object Object]')
}
{
  // ⑤ fg / color：按钮文字色（color 优先于 fg，两者都可以是状态映射）
  const fgTag = openTagOf(v7render([{ type: 'button', id: 'b', text: 'B', variant: 'primary',
    fg: { 'conn==lan': '#00ff00', default: '#ff00ff' } }]), 's.b')
  ok(fgTag.indexOf('color:#ff00ff') >= 0, 'button.fg 状态映射 → 取 default')
  const colorTag = openTagOf(v7render([{ type: 'button', id: 'b', text: 'B', variant: 'primary',
    fg: '#111111', color: { 'conn==lan': '#222222', default: '#333333' } }]), 's.b')
  ok(colorTag.indexOf('color:#333333') >= 0 && colorTag.indexOf('color:#111111') < 0,
    'button.color 与 fg 并存 → color 优先（color 也可以是状态映射）')
  const textTag = openTagOf(v7render([{ type: 'text', id: 't', text: 'T', role: 'body',
    color: { 'conn==lan': '#454545', default: '#676767' } }]), 's.t')
  ok(textTag.indexOf('color:#676767') >= 0, 'text.color 状态映射 → 取 default')
}
{
  // ⑥ shadow / opacity 也跟状态走
  const sh = openTagOf(v7render([{ type: 'card', id: 'c', shadow: { 'conn==lan': 'lg', default: 'sm' } }]), 's.c')
  ok(sh.indexOf('box-shadow:0 1px 2px rgba(16,24,40,.06)') >= 0, 'shadow 状态映射 → 取 default（sm 的 CSS）')
  const op = openTagOf(v7render([{ type: 'card', id: 'c', opacity: { 'conn==lan': 1, default: 0.6 } }]), 's.c')
  ok(op.indexOf('opacity:.6') >= 0, 'opacity 状态映射 → 取 default（0.6）')
  const opNum = openTagOf(v7render([{ type: 'card', id: 'c', opacity: { 'conn==lan': 0.5 } }]), 's.c')
  ok(opNum.indexOf('opacity:.5') >= 0, 'opacity 状态映射无 default → 取第一个键')
}
{
  // ⑦ 公开 API：取值规则只有一处真源（视图预览按组状态重算时复用同一个函数）
  eq(JSON.stringify(UI.STYLE_COND_FIELDS), JSON.stringify(['bg', 'fg', 'color', 'shadow', 'opacity']),
    'STYLE_COND_FIELDS = bg / fg / color / shadow / opacity')
  ok(typeof UI.condValue === 'function', '导出 condValue（default / 第一个键 / 按组状态命中）')
  if (typeof UI.condValue === 'function') {
    const map = { 'conn==lan': '#aaaaaa', 'conn==public': '#bbbbbb', default: '#cccccc' }
    eq(UI.condValue(map), '#cccccc', 'condValue(map) 无状态 → default')
    eq(UI.condValue(map, { conn: 'lan' }), '#aaaaaa', 'condValue(map,{conn:"lan"}) → 命中 conn==lan')
    eq(UI.condValue(map, { conn: 'public' }), '#bbbbbb', 'condValue(map,{conn:"public"}) → 命中 conn==public')
    eq(UI.condValue(map, { conn: 'wifi' }), '#cccccc', 'condValue 未命中 → 回落 default')
    eq(UI.condValue({ 'conn==lan': '#aaaaaa' }, { conn: 'wifi' }), '#aaaaaa', 'condValue 未命中且无 default → 第一个键')
    eq(UI.condValue('#123456'), '#123456', 'condValue 静态值原样返回')
    eq(UI.condValue(map, {}), '#cccccc', 'condValue 空状态 → default')
  }
}
console.log('\n  ── ⑳ v7 控件字段对齐：button 六字段 / borderRadius 别名 / active.lift ──')
{
  // ① button：fontSize / fontWeight / letterSpacing / lineHeight / writingMode / color
  const b1 = openTagOf(v7render([{ type: 'button', id: 'b', text: 'B', fontSize: 18 }]), 's.b')
  ok(b1.indexOf('font-size:18px') >= 0, 'button.fontSize → font-size:18px')
  const b2 = openTagOf(v7render([{ type: 'button', id: 'b', text: 'B', fontWeight: 800 }]), 's.b')
  ok(b2.indexOf('font-weight:800') >= 0, 'button.fontWeight → font-weight:800')
  const b3 = openTagOf(v7render([{ type: 'button', id: 'b', text: 'B', letterSpacing: 2 }]), 's.b')
  ok(b3.indexOf('letter-spacing:2px') >= 0, 'button.letterSpacing → letter-spacing:2px')
  const b4 = openTagOf(v7render([{ type: 'button', id: 'b', text: 'B', lineHeight: 1.6 }]), 's.b')
  ok(b4.indexOf('line-height:1.6') >= 0, 'button.lineHeight=1.6 → line-height:1.6（<4 当倍数）')
  const b5 = openTagOf(v7render([{ type: 'button', id: 'b', text: 'B', lineHeight: 22 }]), 's.b')
  ok(b5.indexOf('line-height:22px') >= 0, 'button.lineHeight=22 → line-height:22px（>=4 当 px）')
  const b6 = openTagOf(v7render([{ type: 'button', id: 'b', text: 'B', writingMode: 'vertical' }]), 's.b')
  ok(b6.indexOf('writing-mode:vertical-rl') >= 0, 'button.writingMode=vertical → writing-mode:vertical-rl')
  const b7 = openTagOf(v7render([{ type: 'button', id: 'b', text: 'B', color: '#abcdef' }]), 's.b')
  ok(b7.indexOf('color:#abcdef') >= 0, 'button.color → 直接当文字色')
  const b8 = openTagOf(v7render([{ type: 'button', id: 'b', text: 'B', color: '#abcdef', fg: '#123456' }]), 's.b')
  ok(b8.indexOf('color:#abcdef') >= 0 && b8.indexOf('color:#123456') < 0, 'button.color 与 fg 并存 → color 优先')
  const b9 = openTagOf(v7render([{ type: 'button', id: 'b', text: 'B' }]), 's.b')
  ok(b9.indexOf('font-size:13px') >= 0 && b9.indexOf('font-weight:600') >= 0, '不写新字段 → 仍是老外观（13px / 600）')
  ok(b9.indexOf('letter-spacing') < 0 && b9.indexOf('writing-mode') < 0,
    '不写新字段 → 不多出 letter-spacing / writing-mode（老输出逐字节不变）')
}
{
  // ② borderRadius = radius 的全局别名（同时存在 radius 优先）
  const c1 = openTagOf(v7render([{ type: 'col', id: 'x', borderRadius: 14, children: [] }]), 's.x')
  ok(c1.indexOf('border-radius:14px') >= 0, 'col.borderRadius → border-radius:14px')
  const c2 = openTagOf(v7render([{ type: 'col', id: 'x', radius: 6, borderRadius: 20, children: [] }]), 's.x')
  ok(c2.indexOf('border-radius:6px') >= 0 && c2.indexOf('border-radius:20px') < 0,
    'radius 与 borderRadius 并存 → radius 优先')
  const c3 = openTagOf(v7render([{ type: 'card', id: 'x' }]), 's.x')
  ok(c3.indexOf('border-radius:10px') >= 0, 'card 两个都不写 → 仍是 10px 默认圆角')
  const c4 = openTagOf(v7render([{ type: 'card', id: 'x', borderRadius: 16 }]), 's.x')
  ok(c4.indexOf('border-radius:16px') >= 0, 'card.borderRadius → 覆盖默认 10px')
  ;[
    ['button', { type: 'button', id: 'y', text: 'B', borderRadius: 12 }, 'border-radius:12px'],
    ['image', { type: 'image', id: 'y', borderRadius: 4 }, 'border-radius:4px'],
    ['badge', { type: 'badge', id: 'y', text: 'N', borderRadius: 3 }, 'border-radius:3px'],
    ['frame', { type: 'frame', id: 'y', w: 100, h: 200, borderRadius: 9 }, 'border-radius:9px'],
    ['row', { type: 'row', id: 'y', borderRadius: 7, children: [] }, 'border-radius:7px']
  ].forEach(function (pair) {
    ok(v7render([pair[1]]).indexOf(pair[2]) >= 0, pair[0] + '.borderRadius → ' + pair[2])
  })
}
{
  // ③ active.lift 与 hover 对齐（输出 --ui-ac-tf；共享样式里 active 规则用 transform）
  const ac = openTagOf(v7render([{ type: 'button', id: 'b', text: 'B', active: { bg: '#123456', lift: 2 } }]), 's.b')
  ok(ac.indexOf('data-ui-active="1"') >= 0, 'active 带 lift 仍输出 data-ui-active')
  ok(ac.indexOf('--ui-ac-tf:translateY(-2px)') >= 0, 'active.lift → --ui-ac-tf:translateY(-2px)')
  const hv = openTagOf(v7render([{ type: 'button', id: 'b', text: 'B', hover: { lift: 1 } }]), 's.b')
  ok(hv.indexOf('--ui-hv-tf:translateY(-1px)') >= 0, 'hover.lift 的老输出不变（--ui-hv-tf）')
  const html = v7render([{ type: 'button', id: 'b', text: 'B', active: { lift: 2 } }])
  ok(html.indexOf('[data-ui-active]:active{') >= 0 && html.indexOf('transform:var(--ui-ac-tf,none)') >= 0,
    '共享样式里 active 规则用了 --ui-ac-tf（按下时能抬起来）')
  eq(v3count(html, '<style'), 1, 'active 共享样式仍然只有一份')
  ok(v7render([{ type: 'button', id: 'b', text: 'B', active: '#fff' }]).indexOf('data-ui-active') < 0,
    'active 不是对象 → 不输出 data-ui-active（不崩，宿主会 400）')
}
{
  // ④ 公开表：新字段进了白名单 / EDITABLE / 面板表
  ok(UI.FIELDS_BY_TYPE.button.color === 1 && UI.FIELDS_BY_TYPE.button.fontSize === 1 &&
    UI.FIELDS_BY_TYPE.button.fontWeight === 1 && UI.FIELDS_BY_TYPE.button.letterSpacing === 1 &&
    UI.FIELDS_BY_TYPE.button.lineHeight === 1 && UI.FIELDS_BY_TYPE.button.writingMode === 1,
    'FIELDS_BY_TYPE.button 收下 color / fontSize / fontWeight / letterSpacing / lineHeight / writingMode')
  ok(UI.FIELDS_BY_TYPE.button.borderRadius === 1 && UI.FIELDS_BY_TYPE.col.borderRadius === 1 &&
    UI.FIELDS_BY_TYPE.row.borderRadius === 1 && UI.FIELDS_BY_TYPE.card.borderRadius === 1 &&
    UI.FIELDS_BY_TYPE.image.borderRadius === 1 && UI.FIELDS_BY_TYPE.badge.borderRadius === 1 &&
    UI.FIELDS_BY_TYPE.frame.borderRadius === 1,
    'FIELDS_BY_TYPE 在支持 radius 的 7 种控件上收下 borderRadius')
  ok(!UI.FIELDS_BY_TYPE.text.borderRadius && !UI.FIELDS_BY_TYPE.input.borderRadius,
    '不支持 radius 的控件（text / input）不收 borderRadius')
  ok(!!UI.EDITABLE.borderRadius && !!UI.EDITABLE.color, 'EDITABLE 收下 borderRadius（color 本来就有）')
  const btnSpecs = (UI.FIELD_SPECS.button || []).map(function (f) { return f.key })
  ;['fontSize', 'fontWeight', 'letterSpacing', 'lineHeight', 'writingMode', 'color'].forEach(function (k) {
    ok(btnSpecs.indexOf(k) >= 0, 'FIELD_SPECS.button 列出 ' + k + '（面板能显示）')
  })
}

// ═══════════════════════════════════════════════════════════════════════
// ㉑ v8（docs/UI-V2-FIELDS-V8.md §1/§3）：文字下划线 /
//    badge 的 fontSize 别名（优先于 size）/ divider 的 borderWidth 别名（thickness 优先）。
//    老 spec 输出仍由 ⑭ 的 sha1 逐字节守（这里再加一道复核 + "新声明不输出"）。
// ═══════════════════════════════════════════════════════════════════════
console.log('\n  ── ㉑ v8：文字下划线 / badge.fontSize / divider.borderWidth ──')
function v8render(nodes) {
  const r = UI.renderScreen({ screen: 's', platform: 'web', size: [400, 900],
    root: { type: 'col', children: nodes } })
  return r.ok ? r.html : ''
}
{
  // ① 契约 §4① 验收 spec：underline + underlineColor + underlineThickness
  const t = openTagOf(v8render([{ type: 'text', id: 'x', text: '已连接', underline: true,
    underlineColor: '#cfd4da', underlineThickness: 1 }]), 's.x')
  ok(t.indexOf('text-decoration:underline') >= 0, 'underline:true → text-decoration:underline')
  ok(t.indexOf('text-decoration-color:#cfd4da') >= 0, 'underlineColor → text-decoration-color:#cfd4da')
  ok(t.indexOf('text-decoration-thickness:1px') >= 0, 'underlineThickness:1 → text-decoration-thickness:1px')
  // ② textDecoration 与 underline 并存 → textDecoration 优先（契约 §1：underline 是别名）
  const both = openTagOf(v8render([{ type: 'text', id: 'x', text: 'T', underline: true, textDecoration: 'line-through' }]), 's.x')
  ok(both.indexOf('text-decoration:line-through') >= 0, 'textDecoration=line-through → 直接当 text-decoration')
  ok(both.indexOf('text-decoration:underline') < 0, 'underline 与 textDecoration 并存 → textDecoration 优先（不再输出 underline）')
  // ③ 只写 textDecoration 也生效（任意 CSS 值原样透传）
  const deco = openTagOf(v8render([{ type: 'text', id: 'x', text: 'T', textDecoration: 'underline wavy' }]), 's.x')
  ok(deco.indexOf('text-decoration:underline wavy') >= 0, 'textDecoration 支持任意 CSS 值（underline wavy）')
  // ④ underline:false / 不写 → 一条都不输出（老输出零变化）
  const off = openTagOf(v8render([{ type: 'text', id: 'x', text: 'T', underline: false }]), 's.x')
  ok(off.indexOf('text-decoration') < 0, 'underline:false → 不输出 text-decoration 相关声明')
  const bare = openTagOf(v8render([{ type: 'text', id: 'x', text: 'T' }]), 's.x')
  ok(bare.indexOf('text-decoration') < 0, '不写下划线字段 → 老输出一条都不多')
  // ⑤ 颜色 / 粗细可以独立输出（厚度按 px）
  const extra = openTagOf(v8render([{ type: 'text', id: 'x', text: 'T', underline: true,
    underlineColor: '#123456', underlineThickness: 2 }]), 's.x')
  ok(extra.indexOf('text-decoration-color:#123456') >= 0 && extra.indexOf('text-decoration-thickness:2px') >= 0,
    'underlineColor / underlineThickness 各自输出（厚度转 px）')
  // ⑥ 只对 text 生效：其它类型写了渲染器也不读（宿主写盘会 400 点名）
  const btn = openTagOf(v8render([{ type: 'button', id: 'x', text: 'B', underline: true,
    underlineColor: '#ff0000', underlineThickness: 3 }]), 's.x')
  ok(btn.indexOf('text-decoration') < 0, 'button 写 underline 字段 → 渲染器不读（契约 §1 只对 text）')
  // ⑦ 公开表：只有 text 收下四个字段
  const TEXT_DECOS = ['underline', 'textDecoration', 'underlineColor', 'underlineThickness']
  ok(TEXT_DECOS.every(function (k) { return UI.FIELDS_BY_TYPE.text[k] === 1 }),
    'FIELDS_BY_TYPE.text 收下 underline / textDecoration / underlineColor / underlineThickness')
  ok(Object.keys(UI.FIELDS_BY_TYPE).every(function (t) {
    return t === 'text' || TEXT_DECOS.every(function (k) { return !UI.FIELDS_BY_TYPE[t][k] })
  }), '其它 13 种控件都不收下划线字段（只对 text 生效）')
  ok(TEXT_DECOS.every(function (k) { return !!UI.EDITABLE[k] }),
    'EDITABLE 收下四个下划线字段（面板可写）')
  const textSpecs = (UI.FIELD_SPECS.text || []).map(function (f) { return f.key })
  ok(TEXT_DECOS.every(function (k) { return textSpecs.indexOf(k) >= 0 }),
    'FIELD_SPECS.text 列出四个下划线字段（面板能显示）')
}
{
  // ⑧ badge.fontSize 与 size 等价（fontSize 优先，契约 §3）
  const bySize = openTagOf(v8render([{ type: 'badge', id: 'x', text: 'NEW', size: 15 }]), 's.x')
  const byFs = openTagOf(v8render([{ type: 'badge', id: 'x', text: 'NEW', fontSize: 15 }]), 's.x')
  ok(bySize !== '' && bySize === byFs, 'badge fontSize:15 与 size:15 输出逐字节等价')
  const both = openTagOf(v8render([{ type: 'badge', id: 'x', text: 'NEW', size: 12, fontSize: 18 }]), 's.x')
  ok(both.indexOf('height:18px') >= 0 && both.indexOf('height:12px') < 0,
    'badge 同时写 size 与 fontSize → fontSize 优先')
  ok(both.indexOf('border-radius:9px') >= 0, 'badge 圆角跟着 fontSize 走（18 / 2 = 9px）')
  const bare = openTagOf(v8render([{ type: 'badge', id: 'x', text: 'NEW' }]), 's.x')
  ok(bare.indexOf('height:') < 0 && bare.indexOf('font-size:10px') >= 0,
    '不写 size / fontSize → 仍是老外观（10 号字，无固定高度）')
  ok(UI.FIELDS_BY_TYPE.badge.fontSize === 1, 'FIELDS_BY_TYPE.badge 收下 fontSize（size 的别名）')
  const badgeSpecs = (UI.FIELD_SPECS.badge || []).map(function (f) { return f.key })
  ok(badgeSpecs.indexOf('fontSize') >= 0, 'FIELD_SPECS.badge 列出 fontSize（面板能显示）')
}
{
  // ⑨ divider.borderWidth 与 thickness 等价（thickness 优先，契约 §3）
  const byThick = openTagOf(v8render([{ type: 'divider', id: 'x', thickness: 2 }]), 's.x')
  const byBorder = openTagOf(v8render([{ type: 'divider', id: 'x', borderWidth: 2 }]), 's.x')
  ok(byThick !== '' && byThick === byBorder, 'divider borderWidth:2 与 thickness:2 输出逐字节等价')
  const both = openTagOf(v8render([{ type: 'divider', id: 'x', thickness: 2, borderWidth: 5 }]), 's.x')
  ok(both.indexOf('height:2px') >= 0 && both.indexOf('height:5px') < 0,
    'divider 同时写 thickness 与 borderWidth → thickness 优先')
  const bare = openTagOf(v8render([{ type: 'divider', id: 'x' }]), 's.x')
  ok(bare.indexOf('height:1px') >= 0, '不写粗细 → 仍是 1px（老外观）')
  ok(UI.FIELDS_BY_TYPE.divider.borderWidth === 1, 'FIELDS_BY_TYPE.divider 收下 borderWidth')
  const dividerSpecs = (UI.FIELD_SPECS.divider || []).map(function (f) { return f.key })
  ok(dividerSpecs.indexOf('borderWidth') >= 0, 'FIELD_SPECS.divider 列出 borderWidth（面板能显示）')
}
{
  // ⑩ 老 spec 逐字节指纹复核（⑭ 的冻结 sha1 继续有效）
  const legacy = UI.renderScreen(LEGACY_SPEC).html
  ok(sha1(legacy) === LEGACY_SHA1, 'v8 改动后老 spec 渲染指纹仍不变（sha1 ' + LEGACY_SHA1 + '）')
  ok(v3count(legacy, 'text-decoration') === 0, '老 spec 输出里没有 text-decoration')
  ok(v3count(legacy, 'text-decoration-color') === 0 && v3count(legacy, 'text-decoration-thickness') === 0,
    '老 spec 输出里没有 text-decoration-color / text-decoration-thickness')
}

console.log('\n  UI 话布渲染器：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
