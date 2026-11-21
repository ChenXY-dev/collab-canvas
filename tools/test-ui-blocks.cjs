// UI 话布 · 块编号（B-06）与「待改」小节定位（B-07）回归
//   node tools/test-ui-blocks.cjs
//
// B-07 没有单独的 test-ui-annotations 文件（本轮只允许新建两个测试文件），
//   相关断言一并放在这里：块扫描与注释小节都作用在同一份文档结构上。
//
// 两条硬约束（来自既有契约，不允许改）：
//   · replaceBlockJson 必须继续返回**字符串** —— ui-view.js 里 setMd(U.replaceBlockJson(...)) 直接当 md 用
//   · 结构化错误走新增的 replaceBlockJsonEx（{ok:false,error}），老入口失败时原样返回
const fs = require('fs')
const path = require('path')
const WS = path.join(__dirname, '..')

let pass = 0, fail = 0
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m) } }
function eq(a, b, m) { ok(a === b, m + '（实际 ' + JSON.stringify(a) + '）') }

const src = fs.readFileSync(path.join(WS, 'lib', 'ui', 'ui-canvas.js'), 'utf8')
const mod = { exports: {} }
new Function('module', 'exports', 'window', src)(mod, mod.exports, {})
const UI = mod.exports

// 结构化替换入口（缺失时也不崩，让断言正常报红）
function callEx(md, index, json) {
  if (typeof UI.replaceBlockJsonEx !== 'function') {
    return { ok: false, error: 'replaceBlockJsonEx 未导出', md: md }
  }
  return UI.replaceBlockJsonEx(md, index, json)
}

console.log('\n══ UI 话布 · 块编号 / 注释小节定位（B-06 / B-07）══')

// ── B-06 ① 两个正常块：编号 0/1，replaceBlockJson(1) 只改第二块 ─────
const specA = { screen: 'a', root: { type: 'col', children: [{ type: 'text', text: 'A 屏' }] } }
const specB = { screen: 'b', root: { type: 'col', children: [{ type: 'text', text: 'B 屏' }] } }
const doc = [
  '# 设计稿',
  '',
  '## 一、A',
  '',
  '```ui',
  JSON.stringify(specA),
  '```',
  '',
  '## 二、B',
  '',
  '```ui',
  JSON.stringify(specB),
  '```',
  ''
].join('\n')

const blocks = UI.scanUiBlocks(doc)
eq(blocks.length, 2, '两个正常块 → 扫出 2 块')
eq(blocks[0].index, 0, '第一块编号 0')
eq(blocks[1].index, 1, '第二块编号 1')
eq(blocks[0].screen, 'a', '第一块 screen=a')
eq(blocks[1].screen, 'b', '第二块 screen=b')
eq(blocks[0].startLine, 4, '第一块起于第 5 行（0 基 4）')
eq(blocks[0].endLine, 6, '第一块止于第 7 行（0 基 6）')
eq(blocks[1].startLine, 10, '第二块起于第 11 行（0 基 10）')
eq(blocks[1].endLine, 12, '第二块止于第 13 行（0 基 12）')
ok(blocks[1].json.indexOf('"screen":"b"') >= 0, '块 json 是围栏之间的原文')

const newB = JSON.stringify({
  screen: 'b',
  root: { type: 'col', children: [{ type: 'text', text: 'B 屏·改过' }] }
}, null, 2)
const r1 = callEx(doc, 1, newB)
eq(r1.ok, true, 'replaceBlockJsonEx(1) 成功')
ok(r1.md.indexOf(JSON.stringify(specA)) >= 0, '第一块一个字节没动（仍是紧凑 JSON）')
ok(r1.md.indexOf('B 屏·改过') >= 0, '第二块换成新内容')
ok(r1.md.indexOf(JSON.stringify(specB)) === -1, '第二块旧内容已被替换')
eq(r1.startLine, blocks[1].startLine, '返回的 startLine 与 scanUiBlocks 一致（同一套切块）')
eq(r1.endLine, blocks[1].endLine, '返回的 endLine 与 scanUiBlocks 一致（同一套切块）')
const legacy1 = UI.replaceBlockJson(doc, 1, newB)
eq(typeof legacy1, 'string', '兼容入口 replaceBlockJson 仍返回字符串（视图 setMd 依赖）')
eq(legacy1, r1.md, '两个入口改到的是同一块')

// ── B-06 ② 两套编号必须同源：块体里出现一行 ```ui 时不许改错屏 ─────
//   第一块的块体里有一行 ```ui（截断块），旧 replaceBlockJson 会把它数成第二块的起点，
//   于是 index=1 会改写**第一块**的块体 —— scanUiBlocks 里的第 1 块却是「二、B」。
const tricky = [
  '## 一、A（块体里有嵌套围栏行）',
  '```ui',
  '```ui',
  '{"screen":"bad"}',
  '```',
  '',
  '## 二、B',
  '```ui',
  '{"screen":"b","root":{"type":"col","children":[]}}',
  '```',
  ''
].join('\n')
const tb = UI.scanUiBlocks(tricky)
eq(tb.length, 2, '嵌套围栏：scanUiBlocks 仍只认「已闭合块」= 2 块')
eq(tb[1].screen, 'b', 'scanUiBlocks 的第 1 块（index=1）是 b')
eq(tb[1].startLine, 7, 'b 块从第 8 行开始（0 基 7）')
const newBjson = '{"screen":"b","root":{"type":"col","children":[{"type":"text","text":"只改这里"}]}}'
const tbR = callEx(tricky, 1, newBjson)
eq(tbR.ok, true, 'replaceBlockJsonEx(1) 成功')
ok(tbR.md.indexOf('```ui\n{"screen":"bad"}') >= 0, '第一块（坏块）块体原样保留，没被挪去改')
ok(tbR.md.indexOf('只改这里') > tbR.md.indexOf('## 二、B'), '新内容落在「二、B」之后（改对了屏）')
const tbLegacy = UI.replaceBlockJson(tricky, 1, newBjson)
ok(tbLegacy.indexOf('```ui\n{"screen":"bad"}') >= 0, '兼容入口也没动第一块')
ok(tbLegacy.indexOf('只改这里') > tbLegacy.indexOf('## 二、B'), '兼容入口同样按已闭合块编号（不再改错屏）')

// ── B-06 ③ 未闭合块：scanUiBlocks 给明确信号；替换不静默改写 ───────
const unclosed = [
  '# 设计稿',
  '',
  '## 一、A',
  '',
  '```ui',
  '{"screen":"a","root":{"type":"col","children":[]}}',
  ''
].join('\n')
const ub = UI.scanUiBlocks(unclosed)
eq(ub.length, 0, '未闭合的块不算「已闭合块」')
ok(Array.isArray(ub.unclosed), 'scanUiBlocks 返回 unclosed 信号（数组）')
const unclosedSig = Array.isArray(ub.unclosed) ? ub.unclosed : []
eq(unclosedSig.length, 1, '未闭合块被单独记录下来')
ok(unclosedSig.length === 1 && unclosedSig[0].startLine === 4, '未闭合块从第 5 行开始（0 基 4）')
ok(unclosedSig.length === 1 && unclosedSig[0].error === '块未闭合', '未闭合信号带明确原因')
const ur = callEx(unclosed, 0, '{"screen":"x"}')
eq(ur.ok, false, '未闭合块 → ok:false（不静默改写）')
eq(ur.error, '块未闭合', '错误原因 = 块未闭合')
eq(ur.md, unclosed, '原文一个字都不动')
eq(UI.replaceBlockJson(unclosed, 0, '{"screen":"x"}'), unclosed, '兼容入口：未闭合块原样返回')

// ── B-06 ④ 索引越界 / 负数 → ok:false，原文不变 ────────────────────
const oor = callEx(doc, 9, '{}')
eq(oor.ok, false, '索引越界 → ok:false')
eq(oor.md, doc, '越界时原文不变')
eq(UI.replaceBlockJson(doc, 9, '{}'), doc, '兼容入口：越界原样返回（既有契约）')
const neg = callEx(doc, -1, '{}')
eq(neg.ok, false, '负数索引 → ok:false')
eq(neg.md, doc, '负数索引原文不变')
eq(UI.replaceBlockJson(doc, -1, '{}'), doc, '兼容入口：负数原样返回（既有契约）')

// ── B-06 ⑤ CRLF 文档：替换后全文不出现裸 \n ────────────────────────
const crlfDoc = [
  '# 设计稿', '', '## 一、A', '', '```ui', '{"screen":"a"}', '```', '',
  '## 二、B', '', '```ui', '{"screen":"b"}', '```', ''
].join('\r\n')
const cr = callEx(crlfDoc, 1, '{\n  "screen": "b",\n  "root": { "type": "text", "text": "CRLF 替换" }\n}')
eq(cr.ok, true, 'CRLF 文档替换成功')
ok(cr.md.indexOf('"CRLF 替换"') >= 0, '新块内容写入')
ok(cr.md.indexOf('\r\n') >= 0, '保留 CRLF')
eq((cr.md.match(/(^|[^\r])\n/g) || []).length, 0, '全文不出现裸 \\n（新块内容也用 CRLF）')
const crLegacy = UI.replaceBlockJson(crlfDoc, 1, '{\n  "screen": "b"\n}')
eq((crLegacy.match(/(^|[^\r])\n/g) || []).length, 0, '兼容入口同样不产生裸 \\n')

// ── 既有导出契约一个都不能少 ──────────────────────────────────────
;['version', 'TOKEN', 'ROLE_SIZE', 'ICONS', 'parseSpec', 'renderScreen', 'formatAnnotation',
  'parseAnnotations', 'scanUiBlocks', 'layerTree', 'LIB', 'addNode', 'removeNode',
  'parseScreenList', 'exportHtml', 'exportDocHtml', 'replaceBlockJson', 'findNode',
  'setProp', 'nodeProps', 'EDITABLE', 'ensureTodo', 'appendAnnotation', 'markAnnotationDone'
].forEach(function (k) { ok(UI[k] !== undefined, '导出契约仍在：' + k) })
ok(typeof UI.replaceBlockJsonEx === 'function', '新增 replaceBlockJsonEx（结构化错误入口）')

// ── B-07 ① 小节识别：H2/H3/H4 + 括号后缀可选 ──────────────────────
const contractDoc = [
  '# 设计稿',
  '',
  '## 待改',
  '',
  '- [ ] `login.submit` —— 主按钮改次要',
  '',
  '## 实现反馈',
  '',
  '- [ ] `login.submit` —— 实现侧需要 loading',
  ''
].join('\n')
const added = UI.appendAnnotation(contractDoc, 'login.email', '去掉这个输入框')
ok(added.indexOf('- [ ] `login.email` —— 去掉这个输入框') >= 0, 'H2 契约格式下注释写进去了')
eq(added.indexOf('### 待改（注释）'), -1, '不再追加空的 H3「待改（注释）」小节')
eq((added.match(/^#{2,4}\s*待改/gm) || []).length, 1, '全文只有一个「待改」小节')
ok(added.indexOf('- [ ] `login.email`') < added.indexOf('## 实现反馈'), '新条目插在「待改」小节内（没越过下一节）')
ok(added.indexOf('- [ ] `login.email`') > added.indexOf('`login.submit`'), '新条目在旧条目之后')
eq(UI.ensureTodo(contractDoc), contractDoc, '已有 H2「待改」→ ensureTodo 原样返回')
const created = UI.ensureTodo('# 空文档\n')
ok(created.indexOf('### 待改（注释）') >= 0, '没有「待改」小节时才创建（沿用历史标题）')
ok(UI.ensureTodo(created) === created, '创建后的文档再 ensureTodo → 幂等')

const h3doc = ['### 待改（注释）', '', '- [ ] `x.a` —— 旧格式', ''].join('\n')
const h3added = UI.appendAnnotation(h3doc, 'x.b', '新条目')
eq((h3added.match(/^#{2,4}\s*待改/gm) || []).length, 1, 'H3「待改（注释）」不再多出一个小节')
ok(h3added.indexOf('`x.b`') > h3added.indexOf('`x.a`'), 'H3 小节内按顺序追加')

const h4doc = [
  '#### 待改（注释）',
  '',
  '- [ ] `x.a` —— H4 格式',
  '',
  '##### 小节内的小标题',
  '',
  '- [ ] `x.c` —— 子标题后的条目',
  '',
  '## 交付说明',
  '',
  '- [ ] `x.a` —— 交付说明里的同路径',
  ''
].join('\n')
const h4added = UI.appendAnnotation(h4doc, 'x.d', 'H4 追加')
ok(h4added.indexOf('`x.d`') > h4added.indexOf('`x.c`'), 'H4 + 子标题：追加在 H4 小节末尾')
ok(h4added.indexOf('`x.d`') < h4added.indexOf('## 交付说明'), 'H4 小节边界停在下一个同级/更高级标题')

// ── B-07 ② markAnnotationDone 只在「待改」小节范围内匹配 ──────────
const feedbackOnly = [
  '# 设计稿',
  '',
  '## 实现反馈',
  '',
  '- [ ] `login.submit` —— 实现侧要 loading',
  ''
].join('\n')
eq(UI.markAnnotationDone(feedbackOnly, 'login.submit', '改法'), feedbackOnly,
  '没有「待改」小节 → 不许勾「实现反馈」里的同路径条目')

const both = [
  '## 实现反馈',
  '',
  '- [ ] `login.submit` —— 实现侧（写在前面）',
  '',
  '## 待改',
  '',
  '- [ ] `login.submit` —— 设计侧',
  ''
].join('\n')
const bothDone = UI.markAnnotationDone(both, 'login.submit', '登录按钮已改 ghost')
ok(bothDone.indexOf('- [ ] `login.submit` —— 实现侧（写在前面）') >= 0,
  '「实现反馈」的同路径条目保持未勾')
ok(bothDone.indexOf('- [x] `login.submit` —— 设计侧') >= 0, '只勾「待改」里的那一条')
ok(bothDone.indexOf('改法：登录按钮已改 ghost') > bothDone.indexOf('- [x] `login.submit` —— 设计侧'),
  '「改法」写在被勾条目下面')
eq(UI.markAnnotationDone(bothDone, 'login.submit', 'x'), bothDone, '已勾的条目再打勾 → 原样返回')

const h4done = [
  '#### 待改（注释）',
  '',
  '- [ ] `x.a` —— 待改里',
  '',
  '## 交付说明',
  '',
  '- [ ] `x.a` —— 交付说明里',
  ''
].join('\n')
const h4res = UI.markAnnotationDone(h4done, 'x.a', '')
ok(h4res.indexOf('- [x] `x.a` —— 待改里') >= 0, 'H4 小节内打勾')
ok(h4res.indexOf('- [ ] `x.a` —— 交付说明里') >= 0, 'H4 小节外的同路径不受影响')

const crlfTodo = ['## 待改', '', '- [ ] `a.b` —— 第一条', ''].join('\r\n')
const crlfAdded = UI.appendAnnotation(crlfTodo, 'c.d', '第二条')
eq((crlfAdded.match(/(^|[^\r])\n/g) || []).length, 0, '追加注释保持 CRLF（不混入裸 \\n）')
ok(crlfAdded.indexOf('`c.d`') > crlfAdded.indexOf('`a.b`'), 'CRLF 文档里也按顺序追加')

console.log('\n  块编号 / 注释小节：' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
