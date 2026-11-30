# UI 冒烟测试（真实鼠标，走 Windows 消息）
#   1) 点击玻璃空白处 -> 打开概览（窗口枚举轮询判定）
#   2) 点击概览空白处 -> 关闭
#   3) 拖右下角手柄 -> 面板变大、容量增加
# 说明：搜索过滤 / 点击图标启动 等细项检查见 scripts\cdp-check.mjs（更可靠，不需真实鼠标）
# 用法: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\smoke-test.ps1
$ErrorActionPreference = 'Stop'

$proj = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $proj 'runtime\DeepSeek Harness.exe'
$cfgPath = Join-Path $env:APPDATA 'AppFolder\appfolder.config.json'
$logPath = Join-Path $env:TEMP 'appfolder-smoke.log'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -Namespace W -Name U -MemberDefinition @'
public delegate bool EnumProc(IntPtr h, IntPtr l);
[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
[DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, int e);
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
'@

$LEFTDOWN = 0x0002
$LEFTUP = 0x0004

function Get-Bounds {
  (Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json).folders[0].bounds
}

function Get-AppWindowTitles {
  $pids = @(Get-CimInstance Win32_Process |
    Where-Object { $_.ExecutablePath -like '*desktop-app-folder*' } |
    ForEach-Object { $_.ProcessId })
  $found = New-Object System.Collections.ArrayList
  $cb = [W.U+EnumProc]{
    param($h, $l)
    $pid2 = 0
    [void][W.U]::GetWindowThreadProcessId($h, [ref]$pid2)
    if ($pids -contains $pid2 -and [W.U]::IsWindowVisible($h)) {
      $sb = New-Object System.Text.StringBuilder 256
      [void][W.U]::GetWindowText($h, $sb, 256)
      if ($sb.Length -gt 0) { [void]$found.Add($sb.ToString()) }
    }
    return $true
  }
  [void][W.U]::EnumWindows($cb, [IntPtr]::Zero)
  return $found
}

function Test-OverviewOpen { (Get-AppWindowTitles) -contains '应用概览' }

function Wait-OverviewOpen([int]$timeoutMs = 6000) {
  $t0 = Get-Date
  while (((Get-Date) - $t0).TotalMilliseconds -lt $timeoutMs) {
    if (Test-OverviewOpen) { return $true }
    Start-Sleep -Milliseconds 300
  }
  return (Test-OverviewOpen)
}

function Wait-OverviewClosed([int]$timeoutMs = 6000) {
  $t0 = Get-Date
  while (((Get-Date) - $t0).TotalMilliseconds -lt $timeoutMs) {
    if (-not (Test-OverviewOpen)) { return $true }
    Start-Sleep -Milliseconds 300
  }
  return (-not (Test-OverviewOpen))
}

function Shot([string]$name) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $g.Dispose()
  $bmp.Save((Join-Path $proj "shots\$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

function Click([int]$x, [int]$y) {
  [W.U]::SetCursorPos($x, $y) | Out-Null
  Start-Sleep -Milliseconds 250
  [W.U]::mouse_event($LEFTDOWN, 0, 0, 0, 0)
  Start-Sleep -Milliseconds 60
  [W.U]::mouse_event($LEFTUP, 0, 0, 0, 0)
}

# --- 重启应用 ---
Get-Process AppFolder -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='DeepSeek Harness.exe'" |
  Where-Object { $_.ExecutablePath -like '*desktop-app-folder*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$env:APPFOLDER_DEV = 'top'
Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe) -RedirectStandardOutput $logPath -RedirectStandardError "$logPath.err" | Out-Null
Start-Sleep -Seconds 8

$b = Get-Bounds
"面板: x=$($b.x) y=$($b.y) w=$($b.width) h=$($b.height)"

# --- 1) 点玻璃顶部空白处（避开图标格与缩放手柄） ---
$bx = [int]($b.x + $b.width / 2)
$by = [int]($b.y + 18)
"点击空白处 ($bx,$by)"
Click $bx $by
# 首次点击有时只用于激活无焦点窗口：等不到再补一次；等待期间不重复点击，避免把刚打开的概览点关
if (-not (Wait-OverviewOpen 2500)) {
  "第一次点击未触发，重试"
  Click $bx $by
}
$opened = Wait-OverviewOpen 6000
Shot 'test-1-overview'
if ($opened) { "PASS 点击空白打开了概览" } else { "FAIL 概览未打开" }

# --- 2) 点概览左侧空白处关闭（避开底部提示条与顶部搜索条） ---
if (Test-OverviewOpen) {
  Click 80 700
  if (Wait-OverviewClosed 6000) { "PASS 点击空白关闭了概览" } else { "FAIL 概览未关闭" }
}

# --- 3) 拖右下角手柄放大（窗口未激活时首次按下可能只用于激活，失败则重试一次） ---
function Drag-Grip([int]$gx, [int]$gy) {
  [W.U]::SetCursorPos($gx, $gy) | Out-Null
  Start-Sleep -Milliseconds 250
  [W.U]::mouse_event($LEFTDOWN, 0, 0, 0, 0)
  for ($i = 1; $i -le 10; $i++) {
    Start-Sleep -Milliseconds 45
    [W.U]::SetCursorPos($gx + [int]($i * 10), $gy + [int]($i * 9)) | Out-Null
  }
  Start-Sleep -Milliseconds 120
  [W.U]::mouse_event($LEFTUP, 0, 0, 0, 0)
  Start-Sleep -Seconds 1
}

$b2 = Get-Bounds
$gx = [int]($b2.x + $b2.width - 6)
$gy = [int]($b2.y + $b2.height - 6)
"拖拽手柄 ($gx,$gy) -> (+100,+90)"
Drag-Grip $gx $gy
$b3 = Get-Bounds
if (($b3.width - $b2.width) -le 20) {
  "第一次拖拽未生效，重试"
  $b2 = Get-Bounds
  $gx = [int]($b2.x + $b2.width - 6)
  $gy = [int]($b2.y + $b2.height - 6)
  Drag-Grip $gx $gy
  $b3 = Get-Bounds
}
Shot 'test-4-resized'
"面板(拖后): w=$($b3.width) h=$($b3.height)  dw=$($b3.width - $b2.width) dh=$($b3.height - $b2.height)"
if (($b3.width - $b2.width) -gt 60 -and ($b3.height - $b2.height) -gt 50) { "PASS 拖拽缩放手柄生效" } else { "FAIL 缩放未生效" }

"--- 容量日志 ---"
Get-Content $logPath -ErrorAction SilentlyContinue | Select-String -Pattern 'layout' | Select-Object -Last 3 | ForEach-Object { $_.Line }
