#requires -version 5.1
<#
  解析 .lnk / .url 快捷方式：拿到真实目标、参数、工作目录。
  用法:
    powershell -NoProfile -File resolve-shortcuts.ps1 -InputPath in.json -OutputPath out.json
  in.json : [{ "src": "C:\\...\\xxx.lnk" }, ...]
  out.json: [{ "src": "...", "target": "C:\\...\\app.exe", "args": "-x", "workdir": "..." }, ...]
#>
param(
  [Parameter(Mandatory = $true)][string]$InputPath,
  [Parameter(Mandatory = $true)][string]$OutputPath
)

$ErrorActionPreference = 'Stop'

$items = Get-Content -LiteralPath $InputPath -Raw -Encoding UTF8 | ConvertFrom-Json
$shell = New-Object -ComObject WScript.Shell
$out = New-Object System.Collections.ArrayList

foreach ($it in $items) {
  $rec = [ordered]@{ src = $it.src; target = ''; args = ''; workdir = '' }
  try {
    $sc = $shell.CreateShortcut($it.src)
    $rec.target = [string]$sc.TargetPath
    $rec.args = [string]$sc.Arguments
    $rec.workdir = [string]$sc.WorkingDirectory
  } catch {
    # 解析失败就留空，调用方回退到直接打开 .lnk
  }
  [void]$out.Add([pscustomobject]$rec)
}

$json = ConvertTo-Json -InputObject @($out) -Depth 3 -Compress
[System.IO.File]::WriteAllText($OutputPath, $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Output $json
