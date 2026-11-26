#!/usr/bin/env node
// DSH Collab-Canvas · 一键搬运（本仓库 → dsh 的部署副本）
//
// 为什么要有这个脚本（2026-09-16）：
//   在此之前"让改动生效"要靠人手做两件最容易做错的事：
//     ① 客户端源码（2026-11-21 起是 src/client/** 的零件）要先拼成 lib/client.js
//        —— 这步现在由 tools/build-client.cjs 负责，本脚本只**检查新鲜度**；
//     ② 再把 7 份文件挨个拷进部署目录，然后凭记忆判断有没有漏。
//   漏一份的表现是"界面毫无异常、就是没生效"，最难查。
//     ③ dist/host.js 忘了重新构建就搬运 —— 会把旧的服务端推上去。
//
// 本脚本做三件事：
//   1. 检查 lib/client.js 是否比 src/client/** 旧（旧 = 忘了 build-client，直接拒绝搬运）；
//   2. 检查 dist/host.js 是否比 src/host/*.js 旧（旧 = 忘了构建，直接拒绝搬运）；
//   3. 把 7 份挨个搬到部署目录，搬完再读回来逐个校验，不给"搬了但没生效"留缝。
//
// 用法：
//   node tools/deploy.cjs           # 搬运 + 逐个校验（npm run deploy）
//   node tools/deploy.cjs --check   # 只看差哪几份，一个字节都不动
//
// 部署目录默认由 DSH_HOME 推导：$DSH_HOME/profiles/web/node_modules/collab-canvas，
// 可用环境变量 CCV_DEPLOY_DIR 覆盖（换机器 / 换 profile 时用）。
//
// 生效方式（脚本会再提醒一次，因为这两种别混）：
//   动了 src/host/*.js → 搬运后必须**完全重启 dsh web**（刷新页面不够）
//   动了客户端 / 侧模块 → 搬运后**刷新页面**即可
//
// 退出码：0 = 搬运完成且校验通过；1 = 有文件缺失 / 构建过期 / 搬运后仍不一致。
'use strict'

const fs = require('fs')
const path = require('path')
const os = require('os')

const ROOT = path.join(__dirname, '..')
// 部署目录：默认从 DSH_HOME 推导（$DSH_HOME/profiles/web/node_modules/collab-canvas），
// 可用环境变量 CCV_DEPLOY_DIR 显式覆盖。
const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const DP = process.env.CCV_DEPLOY_DIR ||
  path.join(DSH_HOME, 'profiles', 'web', 'node_modules', 'collab-canvas')

const CHECK_ONLY = process.argv.includes('--check')

// 客户端产物 → 它在线上的那份（产物由 tools/build-client.cjs 拼装，本脚本只检查新鲜度）
const CLIENT_OUT = 'lib/client.js'

// 要和工作区保持一致的全部文件（与 verify-all.cjs 第 3 节同一份清单）
//  ⚠️ 2026-10-22 事故：这份清单**漏了 lib/doc-model.js** ✗✗
//    → 它从来没被搬到部署副本 ✓ → 服务端读不到 → /api/canvas/doc-model.js 返回 500 ✗
//    → 浏览器加载不到模型 ✓ → **A4 的"按块转换"从上线起一次都没生效过** ✓✓
//    → 而且那个 500 在控制台里一直没人看 ✗
//  教训：**新增一个侧模块 = 同时改四处** ✓
//     ① lib/ 里真的建了文件 ✓  ② 本清单 ✓
//     ③ src/host/11-canvas-extras.js 的名单 ✓  ④ src/client/00-core.js 的加载列表 ✓
//   少任何一处都是**静默失效** ✗（不报错、只是功能不发生 ✓）
const FILES = [
  'dist/host.js',
  'lib/client.js',
  'lib/selref.js',
  'lib/viewer-md.js',
  // UI 话布（2026-11-06）：与话布文档模块分开 ✓ 部署时自动建 lib/ui 目录 ✓
  'lib/ui/ui-canvas.js',
  // v2 视图（2026-11-25）：漏了它 → /api/canvas/ui/ui-view2.js 会 500，面板直接报"载入失败" ✗
  'lib/ui/ui-view2.js',
  'lib/doc-model.js',
  // 纯逻辑共享层（2026-10-26 重构 P1）：可被 Node 直接测试 ✓ 浏览器由侧模块引导加载 ✓
  'lib/ccv-logic.js',
  // doclink.js / docdrop.js 于 2026-10-11 随画布面板删除（面板专属）
  'package.json',
  'cordis.patch.yml',
]

// 2026-11-26：v1（md 那套）已从仓库删除 —— 部署时把这几个废弃文件从 profile 里清掉
//   （只 copy 不 prune 的话，profile 里会留一份没人用的旧文件，排查时容易看错）
const PRUNE = [
  'lib/ui/ui-view.js',
  'lib/ui/ui-page.html',
]

const problems = []

/** 读文本并把换行符统一成 \n —— 比内容前必须先过这一道，
 *  否则 CRLF 与 LF 混着会永远报"不一致"（本仓库踩过这个假警报）。 */
function readNorm(p) {
  return fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
}

function same(pa, pb) {
  if (!fs.existsSync(pa) || !fs.existsSync(pb)) return false
  return readNorm(pa) === readNorm(pb)
}

function copy(rel) {
  fs.mkdirSync(path.dirname(path.join(DP, rel)), { recursive: true })   // 子目录（lib/ui 等）先建好 ✓
  fs.copyFileSync(path.join(ROOT, rel), path.join(DP, rel))
}

// 2026-11-26：把仓库里已删除的 v1 文件从部署副本里清掉（只 copy 不 prune 会留垃圾）
function pruneStale() {
  let removed = 0
  if (CHECK_ONLY) return removed
  PRUNE.forEach(function (rel) {
    const target = path.join(DP, rel)
    try {
      if (fs.existsSync(target)) { fs.rmSync(target, { force: true }); removed++ }
    } catch (_) {}
  })
  if (removed) console.log('  清理废弃文件 ' + removed + ' 个（v1 已下线）')
  return removed
}

console.log('══ 一键搬运：本仓库 → 部署副本 ══')
console.log('  源：' + ROOT)
console.log('  目标：' + DP + (CHECK_ONLY ? '   （--check 只看不动）' : ''))

if (!fs.existsSync(DP)) {
  console.log('\n★ 部署目录不存在，先确认 dsh 装在哪儿。')
  console.log('  若确实在别处，设环境变量 CCV_DEPLOY_DIR 指向它再跑。')
  process.exit(1)
}

/* ═══ 1. 客户端产物是否比零件新（2026-11-21 客户端三分之后）═══ */
console.log('\n══ 1. lib/client.js 是否比 src/client/ 的零件新 ══')
const clientOutPath = path.join(ROOT, CLIENT_OUT)
let newestClientPart = null
;(function walkClient(dir) {
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch (_) { return }
  entries.forEach(function (e) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { walkClient(p); return }
    if (!e.isFile() || !e.name.endsWith('.js')) return
    const m = fs.statSync(p).mtimeMs
    if (!newestClientPart || m > newestClientPart.mtimeMs) {
      newestClientPart = { mtimeMs: m, rel: path.relative(ROOT, p) }
    }
  })
})(path.join(ROOT, 'src', 'client'))

if (!fs.existsSync(clientOutPath)) {
  problems.push('lib/client.js 不存在，先跑 node tools/build-client.cjs')
  console.log('  ★ lib/client.js 不存在 —— 先跑：node tools/build-client.cjs')
} else if (newestClientPart && fs.statSync(clientOutPath).mtimeMs < newestClientPart.mtimeMs) {
  problems.push('lib/client.js 比 ' + newestClientPart.rel + ' 旧，需要重新构建')
  console.log('  ★ 构建过期：' + newestClientPart.rel + ' 比 lib/client.js 新')
  console.log('    → 先跑：node tools/build-client.cjs，再重新搬运')
} else {
  console.log('  产物不比零件旧 ✓')
}

/* ═══ 2. 构建是否过期（旧产物别往线上搬） ═══ */
console.log('\n══ 2. dist/host.js 是否比源码新 ══')
const hostOutPath = path.join(ROOT, 'dist/host.js')
const srcHostDir = path.join(ROOT, 'src/host')
let newestSrc = 0
let newestName = ''
if (fs.existsSync(srcHostDir)) {
  fs.readdirSync(srcHostDir).filter(function (f) { return f.endsWith('.js') })
    .forEach(function (f) {
      const m = fs.statSync(path.join(srcHostDir, f)).mtimeMs
      if (m > newestSrc) { newestSrc = m; newestName = f }
    })
}

if (!fs.existsSync(hostOutPath)) {
  problems.push('dist/host.js 不存在，先跑 node tools/build.cjs')
  console.log('  ★ dist/host.js 不存在 —— 先跑：node tools/build.cjs')
} else if (newestSrc && fs.statSync(hostOutPath).mtimeMs < newestSrc) {
  problems.push('dist/host.js 比 src/host/' + newestName + ' 旧，需要重新构建')
  console.log('  ★ 构建过期：' + newestName + ' 比 dist/host.js 新')
  console.log('    → 先跑：node tools/build.cjs，再重新搬运')
} else {
  console.log('  产物不比源码旧 ✓')
}

/* ═══ 3. 搬运 7 份 ═══ */
console.log('\n══ 3. 搬运（7 份）══')
console.log('  ' + '文件'.padEnd(22) + '结果')
let copied = 0
let skipped = 0

FILES.forEach(function (rel) {
  const a = path.join(ROOT, rel)
  const b = path.join(DP, rel)
  if (!fs.existsSync(a)) {
    problems.push(rel + ' 在仓库里不存在')
    console.log('  ' + rel.padEnd(22) + '★ 仓库里没有这份')
    return
  }
  if (same(a, b)) {
    skipped++
    console.log('  ' + rel.padEnd(22) + '已一致，跳过')
    return
  }
  if (CHECK_ONLY) {
    problems.push(rel + ' 待搬运')
    console.log('  ' + rel.padEnd(22) + '★ 不一致（需要搬运）')
    return
  }
  try {
    copy(rel)
    copied++
    console.log('  ' + rel.padEnd(22) + '已搬运 →')
  } catch (e) {
    problems.push('搬运 ' + rel + ' 失败：' + e.message)
    console.log('  ' + rel.padEnd(22) + '★ 失败：' + e.message)
  }
})

/* ═══ 4. 搬完读回来逐个校验（不给"搬了没生效"留缝） ═══ */
if (!CHECK_ONLY) {
  console.log('\n══ 4. 搬运后校验（重新读盘比对）══')
  FILES.forEach(function (rel) {
    const ok = same(path.join(ROOT, rel), path.join(DP, rel))
    console.log('  ' + rel.padEnd(22) + (ok ? '一致 ✓' : '★ 仍不一致'))
    if (!ok) problems.push(rel + ' 搬运后仍不一致')
  })
}

/* ═══ 汇总 ═══ */
console.log('\n' + '─'.repeat(34))
if (CHECK_ONLY) {
  if (problems.length === 0) {
    console.log('两边已经一致，没有需要搬的 ✓')
  } else {
    console.log('有 ' + problems.length + ' 处需要处理：')
    problems.forEach(function (p) { console.log('  · ' + p) })
    console.log('\n去掉 --check 再跑一次即可搬运（客户端产物过期会先要求 build-client）。')
  }
} else if (problems.length === 0) {
  console.log('搬运完成 ✓   本次搬了 ' + copied + ' 份，' + skipped + ' 份本来就一致')
} else {
  console.log('搬运有问题（' + problems.length + ' 处）：')
  problems.forEach(function (p) { console.log('  · ' + p) })
}

// 生效提示：只在真的搬了东西时说，避免变成每次都跳过的啰嗦
if (copied > 0 || problems.length === 0) {
  console.log('\n生效方式（别混）：')
  console.log('  · 若这次动了服务端（dist/host.js）→ 必须完全重启 dsh web，刷新页面不够')
  console.log('  · 若这次动了客户端或侧模块 → 刷新页面即可')
}
console.log('上线前再跑一次总检：node tools/verify-all.cjs')

process.exit(problems.length === 0 ? 0 : 1)
