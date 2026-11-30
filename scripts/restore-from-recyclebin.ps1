#requires -version 5.1
<#
  从回收站里把被删掉的快捷方式捞出来，复制进应用自己的目录（不动回收站、不动桌面）。
  用法:
    powershell -NoProfile -File restore-from-recyclebin.ps1 -InputPath in.json -ShortcutsDir "C:\...\shortcuts" -OutputPath out.json
  in.json : [{ "id": "i_xxx", "name": "Adobe Photoshop 2024" }, ...]   （name 为不带扩展名的显示名）
  out.json: [{ "id": "...", "name": "...", "ok": true, "path": "C:\\...\\i_xxx.lnk", "original": "C:\\Users\\..\\Desktop\\x.lnk" }, ...]
#>
param(
  [Parameter(Mandatory = $true)][string]$InputPath,
  [Parameter(Mandatory = $true)][string]$ShortcutsDir,
  [Parameter(Mandatory = $true)][string]$OutputPath,
  [int]$MaxBytes = 67108864,  # 单个文件最多复制 64MB
  [string]$BinPath = ''       # 仅测试用：指定一个假的回收站目录
)

$ErrorActionPreference = 'Stop'

$wanted = Get-Content -LiteralPath $InputPath -Raw -Encoding UTF8 | ConvertFrom-Json
$byName = @{}
foreach ($w in $wanted) {
  $key = ([string]$w.name).Trim().ToLower()
  if ($key) { $byName[$key] = $w }
}

New-Item -ItemType Directory -Force -Path $ShortcutsDir | Out-Null

if ($BinPath) {
  $bin = $BinPath
} else {
  $sid = (New-Object System.Security.Principal.NTAccount($env:USERNAME)).Translate(
    [System.Security.Principal.SecurityIdentifier]).Value
  $bin = Join-Path 'C:\$Recycle.Bin' $sid
}

$results = New-Object System.Collections.ArrayList
if (-not (Test-Path -LiteralPath $bin)) {
  [System.IO.File]::WriteAllText($OutputPath, '[]', (New-Object System.Text.UTF8Encoding($false)))
  return
}

# 收集回收站条目：$I 里记录了原始路径，$R 是原始内容
$hits = @{}
Get-ChildItem -LiteralPath $bin -Force -Filter '$I*' -ErrorAction SilentlyContinue | ForEach-Object {
  try {
    $bytes = [System.IO.File]::ReadAllBytes($_.FullName)
    if ($bytes.Length -lt 28) { return }
    $len = [BitConverter]::ToInt32($bytes, 24)
    if ($len -le 0 -or (28 + $len * 2) -gt $bytes.Length) { return }
    $orig = [System.Text.Encoding]::Unicode.GetString($bytes, 28, $len * 2).TrimEnd([char]0)
    if (-not $orig) { return }

    $base = [System.IO.Path]::GetFileNameWithoutExtension($orig)
    $key = $base.Trim().ToLower()
    if (-not $byName.ContainsKey($key)) { return }

    $rPath = $_.FullName -replace '^(.*)\\\$I', '$1\$R'
    if (-not (Test-Path -LiteralPath $rPath)) { return }
    $size = (Get-Item -LiteralPath $rPath).Length
    if ($size -gt $MaxBytes) { return }

    $ext = [System.IO.Path]::GetExtension($orig).ToLower()
    $rank = if ($ext -eq '.lnk') { 0 } elseif ($ext -eq '.url') { 1 } else { 2 }
    if ($hits.ContainsKey($key) -and $hits[$key].rank -le $rank) { return }
    $hits[$key] = [pscustomobject]@{ rank = $rank; r = $rPath; orig = $orig; ext = $ext }
  } catch { }
}

foreach ($key in $hits.Keys) {
  $w = $byName[$key]
  $h = $hits[$key]
  $rec = [ordered]@{ id = $w.id; name = $w.name; ok = $false; path = ''; original = $h.orig }
  try {
    $dest = Join-Path $ShortcutsDir ($w.id + $h.ext)
    Copy-Item -LiteralPath $h.r -Destination $dest -Force
    $rec.ok = $true
    $rec.path = $dest
  } catch {
    $rec.error = $_.Exception.Message
  }
  [void]$results.Add([pscustomobject]$rec)
}

$json = ConvertTo-Json -InputObject @($results) -Depth 4 -Compress
[System.IO.File]::WriteAllText($OutputPath, $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Output $json
