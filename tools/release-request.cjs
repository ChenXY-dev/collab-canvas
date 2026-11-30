// 开发会话用：一条命令生成交接单 → .release/queue/<时间戳>-<会话名>.md
//   用法：
//     node tools/release-request.cjs ui-dev -m "预览模式加了 back:/toggle:"
//     node tools/release-request.cjs doc-dev -m "回收站恢复回原分组" --test tools/test-doc-trash.cjs --restart
//   说明：
//     · 只读仓库状态（git log / git diff --name-only），不改代码、不提交、不部署
//     · 不跑 git add -A（共享工作区，别的会话/别的项目有改动）
//     · 结果文件就是"通知总监"的信号：总监发版时扫 .release/queue/
const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const QUEUE = path.join(ROOT, '.release', 'queue')

function sh(cmd) {
  try { return execSync(cmd, { cwd: ROOT, encoding: 'utf8' }).trim() } catch (e) { return '' }
}

const argv = process.argv.slice(2)
const session = (argv[0] || '').replace(/[^\w-]/g, '')
if (!session) {
  console.log('用法: node tools/release-request.cjs <会话名> -m "<做了什么>" [--test <脚本>] [--restart] [--files a,b]')
  process.exit(2)
}
let summary = ''
let testCmd = ''
let needRestart = false
let filesArg = ''
for (let i = 1; i < argv.length; i++) {
  if (argv[i] === '-m' || argv[i] === '--message') { summary = argv[++i] || '' }
  else if (argv[i] === '--test') { testCmd = argv[++i] || '' }
  else if (argv[i] === '--restart') { needRestart = true }
  else if (argv[i] === '--files') { filesArg = argv[++i] || '' }
}
if (!summary) { console.log('✗ 缺 -m "这次做了什么"'); process.exit(2) }

const branch = sh('git rev-parse --abbrev-ref HEAD') || '(未知)'
const head = sh('git log --oneline -1') || '(无提交)'
const when = new Date().toLocaleString('zh-CN', { hour12: false })

// 改动文件：最近一次提交的文件；工作区未提交的也一起列（只列存在的）
let files = []
if (filesArg) files = filesArg.split(',').map(function (s) { return s.trim() }).filter(Boolean)
if (!files.length) {
  const committed = sh('git show --pretty=format: --name-only HEAD')
  const dirty = sh('git status --porcelain')
  const set = {}
  committed.split(/\r?\n/).filter(Boolean).forEach(function (f) { set[f] = 1 })
  dirty.split(/\r?\n/).filter(Boolean).forEach(function (l) {
    const f = l.slice(3).trim()
    if (f) set[f] = 1
  })
  files = Object.keys(set).filter(function (f) {
    // 只报本插件的路径，别把无关项目（numberlink-web 等）带进来
    return /^(src|tools|lib|docs|dist|canvas-docs|\.release)\//.test(f) || /^(README|package\.json|cordis\.patch\.yml)/.test(f)
  })
}

let testLine = '（未填：请在交接单里写跑过哪些测试）'
if (testCmd) {
  console.log('  → 跑测试：' + testCmd)
  try {
    const out = execSync('node ' + testCmd, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' })
    const m = out.match(/(?:通过|断言合计)[^\n]*/g)
    testLine = '`node ' + testCmd + '`\n\n```\n' + (m ? m.join('\n') : out.split(/\r?\n/).filter(Boolean).slice(-6).join('\n')) + '\n```'
  } catch (e) {
    testLine = '`node ' + testCmd + '` **失败**（exit ' + (e.status || 1) + '）—— 别发版，先修'
  }
}

const body = [
  '会话：' + session,
  '时间：' + when,
  '分支：' + branch,
  'HEAD：' + head,
  '',
  '## 这次做了什么',
  summary,
  '',
  '## 改了哪些文件',
  files.length ? files.map(function (f) { return '- `' + f + '`' }).join('\n') : '（未检测到本插件路径下的改动）',
  '',
  '## 测试',
  testLine,
  '',
  '## 需要重启宿主吗',
  needRestart ? '是（改了宿主侧注册/路由/工具）' : '否（只改了前端/视图/测试）',
  '',
  '## 风险 / 回滚点',
  '（请手写：有没有数据迁移、schema 变更、删除文件）',
  '',
  '## 给总监的验收建议',
  '（请手写：怎么点一遍 / 跑什么命令能证明它是对的）',
  ''
].join('\n')

fs.mkdirSync(QUEUE, { recursive: true })
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)
const file = path.join(QUEUE, stamp + '-' + session + '.md')
fs.writeFileSync(file, body, 'utf8')

console.log('  ✓ 交接单已写：' + path.relative(ROOT, file))
console.log('    分支 ' + branch + ' · ' + head)
console.log('    改动 ' + files.length + ' 个文件' + (needRestart ? ' · 需要重启宿主' : ''))
console.log('    总监发版时扫 .release/queue/ 就能看到')
