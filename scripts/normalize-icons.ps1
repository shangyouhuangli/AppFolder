#requires -version 5.1
# 对已缓存的图标做一次原地归一化（裁剪透明边 + 等比放大）
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File scripts\normalize-icons.ps1
param([string]$IconDir = (Join-Path $env:APPDATA 'AppFolder\icons'))

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'icon-normalize.ps1')

if (-not (Test-Path -LiteralPath $IconDir)) {
  "图标目录不存在: $IconDir"
  exit 0
}

$files = Get-ChildItem -LiteralPath $IconDir -Filter *.png
$changed = 0
foreach ($f in $files) {
  $did = Normalize-IconPng -Path $f.FullName
  if ($did) { $changed++; "  调整: $($f.Name)" }
}
"共 $($files.Count) 个图标，归一化 $changed 个"
