// 总监发版：一条命令走完「预检 → 测试 → 构建 → 部署 → 校验 → 打 tag → 记录」
//   用法：
//     node tools/release.cjs --check      # 干跑（只看能不能发）
//     node tools/release.cjs              # 真发版（不重启宿主）
//     node tools/release.cjs --restart    # 真发版 + 重启宿主（改了宿主路由/接口时必须）
//     node tools/release.cjs --tag v0.5.0 # 指定 tag 名（默认 release-YYYYMMDD-N）
//   设计：
//     · 只认本插件路径下的改动；仓库里别的项目（numberlink-web 等）不参与、不被提交
//     · 先跑测试再构建 → 测试红就停，绝不把半成品搬到部署目录
//     · 部署后跑 verify-all，再打 tag（tag 只在全绿时出现）
//     · 记录写 .release/LOG.md，交接单挪进 .release/done/
const fs = require('fs')
const path = require('path')
const { execSync, spawnSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const DRY = process.argv.includes('--check')
const RESTART = process.argv.includes('--restart')
const tagArgIdx = process.argv.indexOf('--tag')
const TAG_ARG = tagArgIdx >= 0 ? (process.argv[tagArgIdx + 1] || '') : ''

const PLUGIN_PATH_RE = /^(src|tools|lib|docs|dist|canvas-docs|\.release)\//i
const PLUGIN_ROOT_FILES = /^(package\.json|cordis\.patch\.yml|\.gitignore)$/i   // README 算文档，不阻挡发版

function run(cmd, opts) {
  const r = spawnSync(cmd, { cwd: ROOT, encoding: 'utf8', shell: true, stdio: opts && opts.quiet ? 'pipe' : 'inherit' })
  return r
}
function out(cmd) {
  try { return execSync(cmd, { cwd: ROOT, encoding: 'utf8' }).trim() } catch (e) { return '' }
}
function say(s) { console.log(s) }
function step(n, title) { say('\n══ ' + n + '. ' + title + ' ══') }

function pluginDirty() {
  const lines = out('git status --porcelain').split(/\r?\n/).filter(Boolean)
  const mine = []
  const other = []
  lines.forEach(function (l) {
    const f = l.slice(2).trim().replace(/^"|"$/g, '')
    if (PLUGIN_PATH_RE.test(f) || PLUGIN_ROOT_FILES.test(f)) mine.push(l.slice(0, 2).trim() + ' ' + f)
    else other.push(l.slice(0, 2).trim() + ' ' + f)
  })
  return { mine: mine, other: other }
}

/* ── 1. 预检 ───────────────────────────────────────────── */
step(1, '预检')
const branch = out('git rev-parse --abbrev-ref HEAD') || '(未知)'
say('  分支：' + branch)
const d = pluginDirty()
say('  本插件未提交改动：' + (d.mine.length ? d.mine.length + ' 个' : '无'))
d.mine.slice(0, 12).forEach(function (x) { say('     ' + x) })
if (d.mine.length > 12) say('     … 还有 ' + (d.mine.length - 12) + ' 个')
if (d.other.length) {
  say('  仓库里其它项目的改动（不参与发版、不会被提交）：' + d.other.length + ' 个')
  d.other.slice(0, 5).forEach(function (x) { say('     ' + x) })
}

const queueDir = path.join(ROOT, '.release', 'queue')
const requests = fs.existsSync(queueDir)
  ? fs.readdirSync(queueDir).filter(function (f) { return f.endsWith('.md') && f !== '_TEMPLATE.md' })
  : []
say('\n  待发交接单：' + (requests.length ? requests.length + ' 份' : '无'))
requests.forEach(function (f) { say('     · ' + f) })

if (d.mine.length) {
  say('\n  ⚠️ 有未提交的插件改动。发版前先提交（git add 具体文件，别用 -A）')
  if (DRY) say('  （--check 只看状态，不阻塞）')
  else { say('  ✗ 已中止：工作区不干净'); process.exit(1) }
}
if (DRY) { say('\n  （--check 到此为止：状态如上，没构建、没部署、没打 tag）'); process.exit(d.mine.length ? 1 : 0) }

/* ── 2. 全量测试 ───────────────────────────────────────── */
step(2, '全量测试（红了就停）')
const t = run('node tools/test-all.cjs', { quiet: true })
process.stdout.write(t.stdout || '')
process.stderr.write(t.stderr || '')
const m = (t.stdout || '').match(/断言合计：(\d+) 通过 \/ (\d+) 失败/)
if (t.status !== 0) { say('\n  ✗ 测试没过，发版中止（构建/部署都没动）'); process.exit(1) }
if (m) say('  测试：' + m[1] + ' 断言全绿')

/* ── 3. 构建 ───────────────────────────────────────────── */
step(3, '构建')
if (run('node tools/build.cjs', { quiet: true }).status !== 0) { say('  ✗ host 构建失败'); process.exit(1) }
if (run('node tools/build-client.cjs', { quiet: true }).status !== 0) { say('  ✗ client 构建失败'); process.exit(1) }
say('  dist/host.js + lib/client.js 已重建')

/* ── 4. 部署 ───────────────────────────────────────────── */
step(4, '部署到 profile')
if (run('node tools/deploy.cjs', { quiet: true }).status !== 0) { say('  ✗ 部署失败'); process.exit(1) }

/* ── 5. 校验 ───────────────────────────────────────────── */
step(5, '部署后校验（verify-all）')
const v = run('node tools/verify-all.cjs', { quiet: true })
process.stdout.write(v.stdout || '')
if (v.status !== 0) { say('\n  ✗ 校验没过（部署已发生，但没打 tag）。先看上面的 ★'); process.exit(1) }

/* ── 6. 打 tag ─────────────────────────────────────────── */
step(6, '提交构建产物 + 打 tag')
if (d.mine.length === 0) {
  const built = out('git status --porcelain dist lib')
  if (built) {
    say('  构建产物有变化，先提交：')
    run('git add dist/host.js lib/client.js', { quiet: true })
    run('git commit -q -m "build: 重新构建产物（发版）"', { quiet: true })
    say('  已提交构建产物')
  }
}
const tag = TAG_ARG || ('release-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + requests.length)
if (out('git tag -l ' + tag)) say('  tag 已存在，改用 -2 后缀')
const finalTag = out('git tag -l ' + tag) ? tag + '-2' : tag
const tg = run('git tag ' + finalTag, { quiet: true })
if (tg.status !== 0) { say('  ⚠️ 打 tag 失败（可能工作区还有改动没提交），发版本身已完成'); }
else say('  tag（本地）：' + finalTag + '   ← 不推送；推不推由 GitHub 管理会话决定')

/* ── 7. 记录 + 归档交接单 ──────────────────────────────── */
step(7, '写发版记录、归档交接单')
const logPath = path.join(ROOT, '.release', 'LOG.md')
const stamp = new Date().toLocaleString('zh-CN', { hour12: false })
const head = out('git log --oneline -1')
const lines = []
lines.push('## ' + stamp + ' · ' + finalTag)
lines.push('')
lines.push('- 分支 ' + branch + ' · ' + head)
lines.push('- 测试：' + (m ? m[1] + ' 断言全绿' : '全绿'))
lines.push('- 交接单：' + (requests.length ? requests.join('、') : '（无）'))
lines.push('- 重启宿主：' + (RESTART ? '是' : '否'))
lines.push('')
const prev = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').replace(/^# 发版记录\n+/, '') : ''
fs.writeFileSync(logPath, '# 发版记录\n\n' + lines.join('\n') + prev, 'utf8')
say('  记录：.release/LOG.md')

const doneDir = path.join(ROOT, '.release', 'done')
fs.mkdirSync(doneDir, { recursive: true })
requests.forEach(function (f) {
  try { fs.renameSync(path.join(queueDir, f), path.join(doneDir, f)) } catch (_) {}
})
if (requests.length) say('  交接单已归档到 .release/done/')

/* ── 8. 重启（可选） ───────────────────────────────────── */
if (RESTART) {
  step(8, '重启宿主')
  const ps = path.join(ROOT, 'tools', 'restart-dsh-web.ps1')
  if (!fs.existsSync(ps)) say('  ✗ 找不到 tools/restart-dsh-web.ps1')
  else {
    // 脱离当前进程树启动，避免被工具调用回收（之前踩过）
    const cmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + ps + '"'
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command',
      "([wmiclass]'Win32_Process').Create('" + cmd.replace(/'/g, "''") + "') | ForEach-Object { $_.ProcessId }"],
    { cwd: ROOT, encoding: 'utf8' })
    say('  重启脚本已排队（约 45 秒后生效）：' + String(r.stdout || '').trim())
  }
} else {
  say('\n  （没重启宿主：本次只改了前端/视图；改了 src/features/** 的路由或工具要加 --restart）')
}

say('\n✓ 发版完成：' + finalTag + '（' + (RESTART ? '含重启' : '不重启') + '）')
