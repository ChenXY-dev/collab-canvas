#!/usr/bin/env node
// ════════════════════════════════════════════════════════════════
//  DSH 0.3 兼容性自检（给任意 DSH 插件目录用）
//
//  用法：
//    node tools/check-dsh03-compat.cjs <插件目录> [more dirs...]
//    node tools/check-dsh03-compat.cjs "E:/DeepSeek Harness/.dsh/profiles/web/node_modules/dsh-web-remote"
//
//  它只读文件，不改任何东西。检查四类东西：
//    ① prompt section / context 的标识字段（0.3 改成 name；写 id/title 会让**每一轮**挂掉）
//    ② dsh.client.inject 里声明的客户端包在当前 DSH 里是否还存在
//    ③ 0.3 已移除/改名的 API（sidebarRight.openTab、forgeChanges.kinds.panel、ctx.menus …）
//    ④ package.json 的 DSH 版本要求（engines.dsh / peerDependencies）
//
//  判定依据来自安装目录里的升级指南：
//    <DSH>/node_modules/@deepseek-ai/dsh/docs/upgrade-guide/v<版本>/<条目>/guide.zh.md
// ════════════════════════════════════════════════════════════════

const fs = require('fs')
const path = require('path')

const DSH_ROOT = process.env.DSH_ROOT || 'E:/DeepSeek Harness'
const DSH_PKG = path.join(DSH_ROOT, 'node_modules/@deepseek-ai/dsh/package.json')
const DSH_VER = (function () {
  try { return JSON.parse(fs.readFileSync(DSH_PKG, 'utf8')).version } catch (_) { return 'unknown' }
})()

let problems = 0
function bad(msg) { problems++; console.log('  ✗ ' + msg) }
function warn(msg) { console.log('  ! ' + msg) }
function good(msg) { console.log('  ✓ ' + msg) }

// ── 遍历：跳过 node_modules / .git / 测试产物 ────────────────────
function walk(dir, out) {
  let ents = []
  try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch (_) { return }
  for (const e of ents) {
    // tools/ 里放的是测试与自检脚本（它们本身会包含被检查的模式文本），不算插件源码
    if (e.name === 'node_modules' || e.name === '.git' || e.name === '.pnpm' || e.name === 'tools') continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(js|cjs|mjs|ts)$/.test(e.name)) out.push(p)
  }
}

// ── ① prompt section / context ──────────────────────────────────
// 只看真实调用里的对象字面量：.section({ … }) / .context({ … })
function checkPromptSections(files, root) {
  console.log('\n① prompt section / context 的标识字段')
  let seen = 0
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8')
    const re = /\.(section|context)\(\s*\{/g
    let m
    while ((m = re.exec(s))) {
      seen++
      const start = m.index
      const chunk = s.slice(start, start + 900)
      const kind = m[1]
      const rel = path.relative(root, f).replace(/\\/g, '/')
      const line = s.slice(0, start).split('\n').length
      const hasName = /\bname\s*:/.test(chunk)
      const hasId = /\bid\s*:/.test(chunk)
      const hasTitle = /\btitle\s*:/.test(chunk)
      if (!hasName) {
        bad(rel + ':' + line + '  .' + kind + '({…}) 没有 name —— DSH 0.3 会读 section.name.length 并抛 TypeError（每轮装配都失败）')
      } else if (hasId || hasTitle) {
        warn(rel + ':' + line + '  .' + kind + '({…}) 同时有 id/title（0.3 只认 name，多余的可以删，不影响运行）')
      } else {
        good(rel + ':' + line + '  .' + kind + ' 用 name ✓')
      }
    }
  }
  if (!seen) good('没有注册 prompt section / context（这项不适用）')
}

// ── ② dsh.client.inject 里的包是否还存在 ─────────────────────────
function dirExists(name) {
  const bare = name.replace(/^@deepseek-ai\//, '')
  const c1 = path.join(DSH_ROOT, 'node_modules/@deepseek-ai', bare)
  if (fs.existsSync(c1)) return true
  // 插件自己的 node_modules 里也可能装着
  return false
}
function checkClientInject(pkgDir, root) {
  console.log('\n② dsh.client.inject 声明的客户端包')
  let pkg
  try { pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')) } catch (_) {
    warn('读不到 package.json，跳过'); return
  }
  const decl = (pkg.dsh && pkg.dsh.client) || null
  if (!decl) { good('没有声明 dsh.client（纯宿主插件，这项不适用）'); return }
  const inject = decl.inject || []
  if (!inject.length) { good('dsh.client.inject 为空'); return }
  for (const n of inject) {
    if (dirExists(n)) good(n + ' 存在 ✓')
    else bad(n + ' 在当前 DSH ' + DSH_VER + ' 里已不存在 —— 客户端插件可能装不起来/面板消失，需要换成真实存在的包名')
  }
  if (decl.platform !== 'web' && decl.platform !== 'desktop') warn('platform = ' + decl.platform + '（0.3 要求 web/desktop 字符串）')
}

// ── ③ 0.3 已移除 / 改名的 API ───────────────────────────────────
const REMOVED = [
  { re: /\bctx\.root\b/, why: 'cordis 4.2（DSH 0.3）移除了 ctx.root 属性：直接读会抛 cannot get property "root" without inject，改用 ctx[Symbol.for(\'cordis.root\')]' },
  { re: /sidebarRight\s*\.\s*openTab\s*\(/, why: '0.2.2-rc.3 起 sidebarRight.openTab 移除（改用会话面板）' },
  { re: /forgeChanges\s*\.\s*kinds\s*\.\s*panel/, why: '0.2.2-rc.3 起 forgeChanges.kinds 只保留 changes' },
  { re: /\bctx\s*\.\s*menus\b/, why: '0.2.1-rc.2 起 ctx.menus 改名为 ctx.contextMenus' },
  { re: /conversation\.session\.header\.actions\.subagent\.footer/, why: '0.2.2-rc.3 起该 slot 移除（改注册 session panel 分栏）' },
]
function checkRemovedApis(files, root) {
  console.log('\n③ 0.3 已移除 / 改名的 API')
  let hit = 0
  for (const f of files) {
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i]
      const t = raw.trim()
      // 注释行不算（说明性文字里提到这些名字是正常的）
      if (!t || t.indexOf('//') === 0 || t.indexOf('*') === 0 || t.indexOf('/*') === 0) continue
      // 去掉这一行的字符串字面量，避免日志文案/提示语误报
      const code = raw.replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""')
      for (const r of REMOVED) {
        if (!r.re.test(code)) continue
        hit++
        bad(path.relative(root, f).replace(/\\/g, '/') + ':' + (i + 1) + '  ' + r.why)
      }
    }
  }
  if (!hit) good('没有用已移除的 API')
}

// ── ④ 版本要求 ──────────────────────────────────────────────────
function checkEngine(pkgDir) {
  console.log('\n④ 声明的 DSH 版本要求')
  let pkg
  try { pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')) } catch (_) { return }
  const engineReq = (pkg.engines && pkg.engines.dsh) || ''
  const peerReq = (pkg.peerDependencies && pkg.peerDependencies['@deepseek-ai/dsh']) || ''
  const peers = Object.keys(pkg.peerDependencies || {}).filter(function (k) { return k.indexOf('@deepseek-ai/dsh') === 0 })
  const req = engineReq || peerReq || (peers.length ? String(pkg.peerDependencies[peers[0]]) : '')
  if (!req) {
    warn('没有声明 engines.dsh / peerDependencies（0.3 起的插件兼容性检查优先读 engines.dsh，建议补上 >=0.3.0-rc.1）')
    return
  }
  console.log('  engines.dsh: ' + (engineReq || '（未声明）'))
  if (peers.length) console.log('  peer 里的 DSH 包: ' + peers.length + ' 个（第一个 ' + peers[0] + ': ' + pkg.peerDependencies[peers[0]] + '）')
  console.log('  取来判定: ' + req + '    当前 DSH: ' + DSH_VER)
  // 极简 semver 判定：把 curb 当成「版本数字向量」比较，支持 >= / < / ^ 与 || 备选
  const curM = DSH_VER.match(/(\d+)\.(\d+)\.(\d+)/)
  if (!curM) { warn('读不到当前版本号'); return }
  const ver = function (a, o) { return (+a[o]) * 1e6 + (+a[o + 1]) * 1e3 + (+a[o + 2]) }
  const have = ver(curM, 1)
  const alternatives = String(req).split('||').map(function (s) { return s.trim() }).filter(Boolean)
  let ok = false
  let detail = []
  for (const alt of alternatives) {
    // 取这一支里的所有约束：>=x.y.z / >x.y.z / <x.y.z / <=x.y.z / ^x.y.z / ~x.y.z / 裸版本
    const cons = []
    const re = /(>=|<=|>|<|\^|~)?\s*(\d+\.\d+\.\d+)/g
    let mm
    while ((mm = re.exec(alt))) cons.push({ op: mm[1] || '=', v: ver(mm[2].match(/(\d+)/g), 0) })
    if (!cons.length) continue
    let pass = true
    for (const c of cons) {
      if (c.op === '>=' && !(have >= c.v)) pass = false
      else if (c.op === '>' && !(have > c.v)) pass = false
      else if (c.op === '<' && !(have < c.v)) pass = false
      else if (c.op === '<=' && !(have <= c.v)) pass = false
      else if (c.op === '=' && have !== c.v) pass = false
      else if (c.op === '^' && Math.floor(have / 1e6) !== Math.floor(c.v / 1e6)) pass = false
      else if (c.op === '~' && Math.floor(have / 1e3) !== Math.floor(c.v / 1e3)) pass = false
    }
    detail.push(alt + (pass ? ' ✓' : ' ✗'))
    if (pass) ok = true
  }
  if (detail.length > 1) console.log('  分支判定: ' + detail.join('  |  '))
  if (ok) good('当前版本满足要求')
  else bad('当前 ' + DSH_VER + ' 不满足 ' + req + ' —— DSH 会直接跳过这个 bundle / 停用这一行')
}

// ── main ────────────────────────────────────────────────────────
const dirs = process.argv.slice(2)
if (!dirs.length) {
  console.log('用法: node tools/check-dsh03-compat.cjs <插件目录> [more dirs...]')
  console.log('当前 DSH: ' + DSH_VER + '（安装目录 ' + DSH_ROOT + '）')
  process.exit(2)
}
console.log('══ DSH 0.3 兼容性自检 ══')
console.log('  当前 DSH: ' + DSH_VER)
for (const d of dirs) {
  const root = path.resolve(d)
  console.log('\n════ ' + root + ' ════')
  if (!fs.existsSync(root)) { bad('目录不存在'); continue }
  const files = []
  walk(root, files)
  console.log('  扫到 ' + files.length + ' 个 js/ts 文件')
  checkPromptSections(files, root)
  checkClientInject(root, root)
  checkRemovedApis(files, root)
  checkEngine(root)
}
console.log('\n' + (problems ? '✗ 共 ' + problems + ' 处需要修' : '✓ 没发现问题（这份检查只覆盖已知的 0.3 破坏点）'))
process.exit(problems ? 1 : 0)
