# Single build pipeline: create a fresh payload and compile a manifest-based installer.
param([string]$MakeNsis, [switch]$StageOnly, [switch]$SmokeTest, [string]$ElectronRuntime)
$ErrorActionPreference = 'Stop'
$proj = Split-Path -Parent $PSScriptRoot
$src = if ($ElectronRuntime) { (Resolve-Path -LiteralPath $ElectronRuntime).Path }
       else { Join-Path $proj 'node_modules\electron\dist' }
$stageParent = $env:TEMP
$out = Join-Path $stageParent ('AppFolder Build ' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$appDest = Join-Path $out 'resources\app'
$version = (Get-Content (Join-Path $proj 'package.json') -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "Invalid installer version: $version" }
$exe = Join-Path $src 'electron.exe'
if ($ElectronRuntime -and !(Test-Path -LiteralPath $exe -PathType Leaf)) {
  $exe = Join-Path $src 'DeepSeek Harness.exe'
}
if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Electron runtime missing (run npm ci first): $exe" }
New-Item -ItemType Directory -Force -Path $appDest | Out-Null
Copy-Item -LiteralPath $exe -Destination (Join-Path $out 'AppFolder.exe')
Copy-Item -LiteralPath (Join-Path $src 'resources\default_app.asar') -Destination (Join-Path $out 'resources')
$omit = @('electron.exe','DeepSeek Harness.exe','dxcompiler.dll','dxil.dll','vk_swiftshader.dll','vk_swiftshader_icd.json','vulkan-1.dll')
Get-ChildItem -LiteralPath $src -File | Where-Object { $_.Name -notin $omit } |
  Copy-Item -Destination $out
$locales = Join-Path $out 'locales'
New-Item -ItemType Directory -Path $locales | Out-Null
foreach ($locale in @('en-US','en-GB','zh-CN','zh-TW')) {
  Copy-Item -LiteralPath (Join-Path $src "locales\$locale.pak") -Destination $locales
}
foreach ($item in @('main','preload','renderer','assets','package.json')) {
  Copy-Item -LiteralPath (Join-Path $proj $item) -Destination $appDest -Recurse
}
$scripts = Join-Path $appDest 'scripts'
New-Item -ItemType Directory -Path $scripts | Out-Null
foreach ($item in @('autostart-task.ps1','extract-icons.ps1','normalize-icons.ps1','icon-normalize.ps1','pin-to-desktop.ps1','resolve-shortcuts.ps1','restore-from-recyclebin.ps1')) {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot $item) -Destination $scripts
}
foreach ($rel in @('node_modules\koffi', 'node_modules\@koromix\koffi-win32-x64')) {
  $dest = Join-Path $appDest $rel
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
  Copy-Item -LiteralPath (Join-Path $proj $rel) -Destination $dest -Recurse
}
Write-Output "Payload: $out"
if ($SmokeTest) { & (Join-Path $PSScriptRoot 'startup-smoke.ps1') -Exe (Join-Path $out 'AppFolder.exe') }
if ($StageOnly) { return }
if (!$MakeNsis) {
  $command = Get-Command makensis.exe -ErrorAction SilentlyContinue
  if ($command) { $MakeNsis = $command.Source }
  else {
    $cache = Join-Path $env:LOCALAPPDATA 'electron-builder\Cache'
    if (Test-Path -LiteralPath $cache) {
      $MakeNsis = Get-ChildItem -LiteralPath $cache -Filter makensis.exe -Recurse -File |
        Where-Object { $_.Directory.Name -ne 'Bin' } | Select-Object -First 1 -ExpandProperty FullName
    }
  }
}
if (!$MakeNsis) { throw 'Set -MakeNsis to an installed NSIS makensis.exe.' }
$manifest = $out + '.nsh'
$files = @(Get-ChildItem -LiteralPath $out -File -Recurse | Sort-Object FullName)
$folders = @($files | Group-Object DirectoryName)
$lines = @(('!define APP_VERSION "' + $version + '"'), '!macro InstallPayload')
foreach ($folder in $folders) {
  $rel = $folder.Name.Substring($out.Length)
  $lines += 'SetOutPath "$INSTDIR' + $rel + '"'
  foreach ($file in $folder.Group) { $lines += 'File "${PAYLOAD}' + $file.FullName.Substring($out.Length) + '"' }
}
$lines += '!macroend'
$lines += '!macro RemovePayload'
foreach ($file in $files) { $lines += 'Delete "$INSTDIR' + $file.FullName.Substring($out.Length) + '"' }
$dirs = Get-ChildItem -LiteralPath $out -Directory -Recurse | Sort-Object { $_.FullName.Length } -Descending
foreach ($dir in $dirs) { $lines += 'RMDir "$INSTDIR' + $dir.FullName.Substring($out.Length) + '"' }
$lines += '!macroend'
[IO.File]::WriteAllLines($manifest, [string[]]$lines, [Text.UTF8Encoding]::new($true))
Push-Location (Join-Path $proj 'build')
try {
  New-Item -ItemType Directory -Force -Path (Join-Path $proj 'installer') | Out-Null
  & $MakeNsis /V2 /INPUTCHARSET UTF8 "/DMANIFEST=$manifest" "/DPAYLOAD=$out" installer.nsi
  if ($LASTEXITCODE -ne 0) { throw "makensis exited with $LASTEXITCODE" }
} finally { Pop-Location }
Write-Output ("Installer: " + (Join-Path $proj "installer\AppFolder-Setup-$version.exe"))
