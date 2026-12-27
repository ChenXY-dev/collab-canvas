# Restart dsh web cleanly (kill whatever holds port 3080, then start a fresh instance)
# 2026-11-25 rewrite: previous version had 9 parse errors and never ran.
#   - never assign to $pid / $args / $home (read-only automatic variables)
#   - find port owner via netstat (works without extra permissions)
#
# 2026-12-05：加 -DelaySec（默认 180 秒）。
#   原因：发版脚本一腾出定时器就动手，会把总监那一轮回复打断（踩过两次）。
#   现在默认等 3 分钟 —— 足够让那一轮对话把话说完。
#   想立刻重启：powershell -File tools/restart-dsh-web.ps1 -DelaySec 0
param(
  [int]$DelaySec = 180
)
$ErrorActionPreference = 'Continue'
$log = Join-Path $env:TEMP 'ccv-restart-web.log'
function W([string]$m) {
  $line = (Get-Date -Format 'HH:mm:ss') + '  ' + $m
  try { $line | Out-File -Append -Encoding utf8 $log } catch { }
}

W ('=== start === (delay ' + $DelaySec + 's)')
if ($DelaySec -gt 0) { Start-Sleep -Seconds $DelaySec }

function Get-PortOwner([int]$port) {
  $result = @()
  try {
    $rows = & netstat -ano 2>$null | Select-String (':" + $port + "')
  } catch { }
  try {
    $rows = & cmd /c "netstat -ano | findstr :$port"
  } catch { }
  foreach ($r in $rows) {
    $parts = ($r.ToString().Trim() -split '\s+')
    $last = $parts[$parts.Count - 1]
    if ($last -match '^\d+$') { $result += [int]$last }
  }
  return ($result | Sort-Object -Unique)
}

$owners = Get-PortOwner 3080
W ('owners: ' + ($owners -join ', '))

foreach ($procId in $owners) {
  if ($procId -le 4) { continue }
  try {
    $p = Get-Process -Id $procId -ErrorAction Stop
    W ('stop ' + $procId + ' (' + $p.ProcessName + ')')
    Stop-Process -Id $procId -Force -ErrorAction Stop
  } catch {
    W ('stop failed ' + $procId + ': ' + $_.Exception.Message)
  }
}
Start-Sleep -Seconds 6

$left = Get-PortOwner 3080
if ($left.Count -gt 0) { W ('still holding: ' + ($left -join ', ')) } else { W 'port 3080 free' }

$node = 'C:\Program Files\nodejs\node.exe'
if (-not (Test-Path $node)) { $node = (Get-Command node).Source }
$bin = 'E:\DeepSeek Harness\node_modules\@deepseek-ai\dsh\lib\bin.js'
W ('node=' + $node)
W ('bin=' + $bin)

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $node
$psi.Arguments = '"' + $bin + '" web --port 3080'
$psi.WorkingDirectory = 'E:\DeepSeek Harness'
$psi.UseShellExecute = $true
$psi.WindowStyle = 'Hidden'
try { $np = [System.Diagnostics.Process]::Start($psi); W ('started ' + $np.Id) }
catch { W ('start failed: ' + $_.Exception.Message) }

$ok = $false
for ($i = 0; $i -lt 90; $i++) {
  Start-Sleep -Seconds 2
  try {
    $resp = Invoke-WebRequest -Uri 'http://127.0.0.1:3080/api/canvas/ui/v2/ping' -TimeoutSec 3 -UseBasicParsing -ErrorAction Stop
    W ('ping ' + [int]$resp.StatusCode + ' ' + $resp.Content)
    if ($resp.Content -match 'version') { $ok = $true; break }
  } catch {
    $code = 0
    if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
    if ($code -gt 0) { W ('attempt ' + ($i + 1) + ': http ' + $code) }
  }
}
if ($ok) { W 'READY: v2 ping ok' } else { W 'NOT READY after 180s' }
W '=== end ==='
