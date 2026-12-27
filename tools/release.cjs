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
//     · 2026-12-01 主人定：**发版一律 squash** —— 本批次多个提交收成一个发版提交，
//       原始提交范围记进 .release/LOG.md（可追溯）；--no-squash 可临时关掉
const fs = require('fs')
const path = require('path')
const { execSync, spawnSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const DRY = process.argv.includes('--check')
const RESTART = process.argv.includes('--restart')
const tagArgIdx = process.argv.indexOf('--tag')
const TAG_ARG = tagArgIdx >= 0 ? (process.argv[tagArgIdx + 1] || '') : ''
const NO_SQUASH = process.argv.includes('--no-squash')   // 例外：本批次不想 squash
const SQUASH_ONLY = process.argv.includes('--squash-only') // 只做 squash 然后退出（测试/演练用）

const PLUGIN_PATH_RE = /^(src|tools|lib|docs|dist|canvas-docs|\.release)\//i
const PLUGIN_ROOT_FILES = /^(package\.json|cordis\.patch\.yml|\.gitignore)$/i   // README 算文档，不阻挡发版

function run(cmd, opts) {
  const r = spawnSync(cmd, {
    cwd: ROOT, encoding: 'utf8', shell: true,
    stdio: opts && opts.quiet ? 'pipe' : 'inherit',
    input: opts && typeof opts.input === 'string' ? opts.input : undefined,
  })
  return r
}
function out(cmd) {
  try { return execSync(cmd, { cwd: ROOT, encoding: 'utf8' }).trim() } catch (e) { return '' }
}
function say(s) { console.log(s) }
function step(n, title) { say('\n══ ' + n + '. ' + title + ' ══') }

function pluginDirty() {
  const lines = out('git status --porcelain').split(/\r?\n/).filter(Boolean)
  const mine = []       // 已跟踪的改动（必须提交才能发版）
  const untracked = []  // 未跟踪的新文件（别的会话的草稿/截图 → 只提示，不阻塞）
  const other = []      // 别的项目的改动（完全不参与）
  lines.forEach(function (l) {
    const f = l.slice(2).trim().replace(/^"|"$/g, '')
    const st = l.slice(0, 2).trim()
    if (PLUGIN_PATH_RE.test(f) || PLUGIN_ROOT_FILES.test(f)) {
      if (st === '??') untracked.push(st + ' ' + f)
      else mine.push(st + ' ' + f)
    } else other.push(st + ' ' + f)
  })
  return { mine: mine, untracked: untracked, other: other }
}

/* ── 1. 预检 ───────────────────────────────────────────── */
step(1, '预检')
const branch = out('git rev-parse --abbrev-ref HEAD') || '(未知)'
say('  分支：' + branch)
const d = pluginDirty()
say('  本插件未提交改动：' + (d.mine.length ? d.mine.length + ' 个' : '无'))
d.mine.slice(0, 12).forEach(function (x) { say('     ' + x) })
if (d.mine.length > 12) say('     … 还有 ' + (d.mine.length - 12) + ' 个')
if (d.untracked && d.untracked.length) {
  // 2026-12-02：未跟踪文件不阻塞发版（别的会话的截图/草稿很常见），但要看得见
  say('  未跟踪的新文件（不参与发版，也不提交）：' + d.untracked.length + ' 个')
  d.untracked.slice(0, 6).forEach(function (x) { say('     ' + x) })
  if (d.untracked.length > 6) say('     … 还有 ' + (d.untracked.length - 6) + ' 个')
}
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
// 2026-12-01（GitHub 会话建议）：--check 顺便把「本批次会被 squash 成什么」打出来，
//   **只读**（不 reset、不 commit），发版前先看一眼再真发 ✓
if (DRY) {
  say('\n══ 1.5. squash 预览（只读，不改历史）══')
  const vv = (function () { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version } catch (_) { return '' } })()
  const lastRel = (function () {
    const list = out('git tag --sort=-creatordate').split(/\r?\n/).filter(Boolean)
      .filter(function (x) { return /^v\d+\.\d+\.\d+$/.test(x) || /^release-\d{8}-\d+$/.test(x) })
    return list[0] || ''
  })()
  const hasOrigin = !!out('git rev-parse --verify --quiet origin/main')
  const originAnc = hasOrigin && (out('git merge-base --is-ancestor origin/main HEAD && echo yes') === 'yes')
  // 与第 2.5 步同一规则：两个候选里取更新的那个
  const dryCandidates = [lastRel, originAnc ? 'origin/main' : ''].filter(Boolean)
  let base = ''
  for (const c of dryCandidates) {
    if (!base) { base = c; continue }
    if (out('git merge-base --is-ancestor ' + base + ' ' + c + ' && echo yes') === 'yes') base = c
  }
  say('  版本：' + (vv || '?') + '   baseline：' + (base || '（无）')
    + (base === 'origin/main' ? '（已推送历史，不会重写）' : '（上次发版 tag）'))
  if (base) {
    const list = out('git log --no-merges --format="%h %s" ' + base + '..HEAD').split(/\r?\n/).filter(Boolean)
    say('  本批次提交：' + list.length + ' 个')
    list.slice(0, 12).forEach(function (l) { say('     ' + l) })
    if (list.length > 12) say('     … 还有 ' + (list.length - 12) + ' 个')
    if (list.length > 1) {
      const title = (list[0] || '').replace(/^[0-9a-f]+\s+/, '')
      say('  真发版会收成 1 个提交：feat(release): v' + vv + ' —— ' + (title.length > 50 ? title.slice(0, 50) + '…' : title))
    } else {
      say('  只有 1 个（或 0 个）提交 → 真发版不会 squash')
    }
  }
  say('\n  （--check 到此为止：状态如上，没构建、没部署、没打 tag、没改历史）')
  process.exit(d.mine.length ? 1 : 0)
}

/* ── 2. 全量测试 ───────────────────────────────────────── */
step(2, '全量测试（红了就停）')
const t = run('node tools/test-all.cjs', { quiet: true })
process.stdout.write(t.stdout || '')
process.stderr.write(t.stderr || '')
const m = (t.stdout || '').match(/断言合计：(\d+) 通过 \/ (\d+) 失败/)
if (t.status !== 0) { say('\n  ✗ 测试没过，发版中止（构建/部署都没动）'); process.exit(1) }
if (m) say('  测试：' + m[1] + ' 断言全绿')

/* ── 2.5 squash 本批次（2026-12-01 主人定：发版一律 squash）───── */
step('2.5', 'squash 本批次')
const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const version = pkgJson.version || ''
// baseline 取「本批次从哪儿开始」，两条来源，取**更新**的那个：
//   ① origin/main —— 已经推上去的历史**绝不能重写**（否则远端要 force push，交接也乱）
//   ② 上次发版 tag —— 本地还没推过任何东西时的起点
// 取 origin/main 的前提：它是 HEAD 的祖先（本地领先它，没有分叉）
const lastRelTag = (function () {
  const list = out('git tag --sort=-creatordate').split(/\r?\n/).filter(Boolean)
    .filter(function (x) { return /^v\d+\.\d+\.\d+$/.test(x) || /^release-\d{8}-\d+$/.test(x) })
  return list[0] || ''
})()
const originMain = out('git rev-parse --verify --quiet origin/main') ? 'origin/main' : ''
const isAnc = function (base) { return base ? (out('git merge-base --is-ancestor ' + base + ' HEAD && echo yes') === 'yes') : false }
// 2026-12-05 修：两个候选里取**更新**的那个作为 baseline。
//   原来无条件优先 origin/main → 如果上一次发版的 tag 比 origin/main 更新（还没推上去就被又发了一版），
//   会把「已经打过 tag 的发版提交」也收进 squash → 旧 tag 变成孤儿 ✗
const candidates = [lastRelTag, originMain].filter(isAnc)
let baseline = ''
for (const c of candidates) {
  if (!baseline) { baseline = c; continue }
  // baseline 是 c 的祖先 → c 更新
  if (out('git merge-base --is-ancestor ' + baseline + ' ' + c + ' && echo yes') === 'yes') baseline = c
}
const baselineIsOrigin = baseline === 'origin/main'
say('  版本：' + version + '   baseline：' + (baseline || '（无可用基线，跳过 squash）')
  + (baselineIsOrigin ? '（已推送历史，绝不重写）' : '（上次发版 tag，比 origin/main 更新）'))

let batch = []
let squashDone = false
let origRange = ''
if (baseline && !NO_SQUASH) {
  const anc = out('git merge-base --is-ancestor ' + baseline + ' HEAD && echo yes')
  if (anc !== 'yes') { say('  ⚠️ baseline 不是 HEAD 的祖先，跳过 squash（可能历史被改过）') }
  else {
    // ⚠️ 必须**先抓清单**：reset --soft 之后就查不到了
    //   ⚠️ 格式串要用双引号：这个脚本经 cmd.exe 跑，单引号会被当成普通字符（踩过）
    batch = out('git log --no-merges --format="%h %s" ' + baseline + '..HEAD').split(/\r?\n/).filter(Boolean)
    const oldHead = out('git rev-parse --short HEAD')
    origRange = baseline + '..' + oldHead + '（' + batch.length + ' 个）'
    if (batch.length <= 1) {
      say('  本批次只有 ' + batch.length + ' 个提交，不需要 squash')
    } else {
      say('  本批次 ' + batch.length + ' 个提交 → 收成 1 个发版提交')
      // reset --soft 只动 HEAD，不碰工作区（三个会话的未提交改动不受影响）
      const rs = run('git reset --soft ' + baseline, { quiet: true })
      if (rs.status !== 0) {
        say('  ✗ git reset --soft 失败，发版中止（历史未改）')
        process.exit(1)
      }
      const title = (batch[0] || '').replace(/^[0-9a-f]+\s+/, '')
      const body = [
        'feat(release): v' + version + ' —— ' + (title.length > 60 ? title.slice(0, 60) + '…' : title),
        '',
        '本批次 squash 自 ' + batch.length + ' 个提交（原始范围 ' + origRange + '）：',
      ].concat(batch.map(function (l) { return '  ' + l })).join('\n')
      const cm = run('git commit -q -F -'
        , { quiet: true, input: body })
      if (cm.status !== 0) {
        say('  ✗ squash 提交失败（工作区没被破坏，HEAD 已回到 baseline，可手工 git reset --soft 重来）')
        process.exit(1)
      }
      squashDone = true
      say('  ✓ 已 squash：' + out('git log --oneline -1'))
    }
  }
}
if (SQUASH_ONLY) { say('\n  （--squash-only：到此为止，没构建、没部署、没打 tag）'); process.exit(0) }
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
    run('git add dist/host.js lib/client.js', { quiet: true })
    if (squashDone) {
      // 发版一律 squash：构建产物并进那个发版提交，别多出一个 commit
      run('git commit -q --amend --no-edit', { quiet: true })
      say('  构建产物已并入发版提交（amend）')
    } else {
      run('git commit -q -m "build: 重新构建产物（发版）"', { quiet: true })
      say('  已提交构建产物')
    }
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
lines.push('- squash：' + (squashDone ? '是 · 原始范围 ' + origRange : '否'))
lines.push('- 重启宿主：' + (RESTART ? '是' : '否'))
lines.push('')
const prev = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').replace(/^# 发版记录\n+/, '') : ''
fs.writeFileSync(logPath, '# 发版记录\n\n' + lines.join('\n') + prev, 'utf8')
say('  记录：.release/LOG.md')

// 2026-12-04：当前状态单独一份（AGENTS.md 只放稳定规矩，不写会过期的版本号）
const statusPath = path.join(ROOT, '.release', 'STATUS.md')
const statusBody = [
  '# 当前发布状态',
  '',
  '> 本文件由 `tools/release.cjs` 自动生成，**不要手改**。',
  '> 会变的信息（版本、最近一次发版、测试数）都在这里；稳定规矩在 `AGENTS.md`。',
  '',
  '| 项 | 值 |',
  '|---|---|',
  '| 更新时间 | ' + stamp + ' |',
  '| 版本（package.json） | ' + version + ' |',
  '| 最近发版 tag | ' + finalTag + ' |',
  '| 测试 | ' + (m ? m[1] + ' 断言全绿' : '全绿') + ' |',
  '| 部署校验 | verify-all 通过 |',
  '| 本批交接单 | ' + (requests.length ? requests.join('、') : '（无）') + ' |',
  '| squash | ' + (squashDone ? '是 · 原始范围 ' + origRange : '否') + ' |',
  '| 重启宿主 | ' + (RESTART ? '是' : '否') + ' |',
  '',
].join('\n')
fs.writeFileSync(statusPath, statusBody, 'utf8')
say('  状态：.release/STATUS.md')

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
    // 2026-12-05 主人要求：重启必须发生在「这一轮对话说完之后」。
    //   我自己没法在"回复之后"执行任何东西（工具调用都在回复之前），
    //   所以改用延迟：默认 180 秒后再动手 —— 足够让这一轮把话说完。
    //   想立刻重启：node tools/restart-host.cjs
    const delayIdx = process.argv.indexOf('--restart-delay')
    const delay = delayIdx >= 0 ? (parseInt(process.argv[delayIdx + 1], 10) || 180) : 180
    // 脱离当前进程树启动，避免被工具调用回收（之前踩过）
    const cmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + ps + '" -DelaySec ' + delay
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command',
      "([wmiclass]'Win32_Process').Create('" + cmd.replace(/'/g, "''") + "') | ForEach-Object { $_.ProcessId }"],
    { cwd: ROOT, encoding: 'utf8' })
    say('  重启已排队：' + delay + ' 秒后生效（' + Math.round(delay / 60) + ' 分钟）—— 这一轮回复不会被它打断')
    say('  想立刻重启：node tools/restart-host.cjs')
  }
} else {
  say('\n  （没重启宿主：本次只改了前端/视图；改了 src/features/** 的路由或工具要加 --restart）')
}

say('\n✓ 发版完成：' + finalTag + '（' + (RESTART ? '含重启' : '不重启') + '）')
