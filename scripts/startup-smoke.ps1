# Start a packaged AppFolder with a disposable user profile and verify its real desktop window.
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = 'Stop'
$profileDir = Join-Path $env:TEMP ('af-profile-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $profileDir -ErrorAction Stop | Out-Null
[IO.File]::WriteAllText((Join-Path $profileDir 'appfolder.config.json'), '{"folders":[{"id":"f_qa","name":"QA","items":[]}]}')
$previous = $env:APPFOLDER_TEST_PROFILE
$runAsNode = $env:ELECTRON_RUN_AS_NODE
try {
  $env:APPFOLDER_TEST_PROFILE = $profileDir
  $env:ELECTRON_RUN_AS_NODE = $null
  $process = Start-Process -FilePath $Exe -ArgumentList '--autostart','--test-smoke' -WindowStyle Hidden -PassThru
  if (!$process.WaitForExit(15000)) { throw "Desktop smoke timed out (PID $($process.Id), profile $profileDir)" }
  $log = Join-Path $profileDir 'logs\app.log'
  $content = if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Raw } else { '' }
  Write-Output $content
  if ($process.ExitCode -ne 0 -or $content -notmatch 'smoke: visible, pinned, sandboxed preload IPC passed') {
    throw "Desktop smoke failed (exit $($process.ExitCode), profile $profileDir)"
  }
} finally {
  $env:APPFOLDER_TEST_PROFILE = $previous
  $env:ELECTRON_RUN_AS_NODE = $runAsNode
}
