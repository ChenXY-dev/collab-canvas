// 立刻重启宿主（手动用）：node tools/restart-host.cjs
//   · 发版脚本现在默认延迟 180 秒重启（为了不打断那一轮回复）；
//   · 你想马上生效就跑这个（延迟 0）。
//   · 说明：它只负责"杀 3080 占用者 + 起新实例"；不改部署、不改 git。
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const ps = path.join(ROOT, 'tools', 'restart-dsh-web.ps1')
if (!fs.existsSync(ps)) { console.log('✗ 找不到 tools/restart-dsh-web.ps1'); process.exit(1) }

const cmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + ps + '" -DelaySec 0'
const r = spawnSync('powershell.exe', ['-NoProfile', '-Command',
  "([wmiclass]'Win32_Process').Create('" + cmd.replace(/'/g, "''") + "') | ForEach-Object { $_.ProcessId }"],
{ cwd: ROOT, encoding: 'utf8' })

const pid = String(r.stdout || '').trim()
if (r.status !== 0 || !pid) {
  console.log('✗ 启动重启脚本失败：' + String(r.stderr || '').trim())
  process.exit(1)
}
console.log('  重启已启动（PID ' + pid + '）—— 约 10 秒后端口会断一下，然后自动回来')
console.log('  进度：%TEMP%\\ccv-restart-web.log')
console.log('  就绪判据：node -e "require(\'http\').get(\'http://127.0.0.1:3080/api/canvas/ui/v2/ping\',r=>{let s=\'\';r.on(\'data\',d=>s+=d);r.on(\'end\',()=>console.log(r.statusCode,s))})"')
