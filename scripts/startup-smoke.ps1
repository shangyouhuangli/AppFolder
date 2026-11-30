# Start a packaged AppFolder with a disposable user profile and verify its real desktop window.
param([Parameter(Mandatory)][string]$Exe, [switch]$Organize)
$ErrorActionPreference = 'Stop'
$profileDir = Join-Path $env:TEMP ('af-profile-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $profileDir -ErrorAction Stop | Out-Null
$fixture = if ($Organize) {
  '{"folders":[{"id":"f_qa","name":"QA","sort":"manual","items":[{"id":"i_a","name":"Alpha","path":"C:/fixture/Alpha.txt"},{"id":"i_b","name":"Beta","path":"C:/fixture/Beta.txt"}]},{"id":"f_two","name":"QA 2","items":[]}]}'
} else { '{"folders":[{"id":"f_qa","name":"QA","items":[]}]}' }
[IO.File]::WriteAllText((Join-Path $profileDir 'appfolder.config.json'), $fixture)
$previous = $env:APPFOLDER_TEST_PROFILE
$runAsNode = $env:ELECTRON_RUN_AS_NODE
try {
  $env:APPFOLDER_TEST_PROFILE = $profileDir
  $env:ELECTRON_RUN_AS_NODE = $null
  $launchArgs = @('--autostart','--test-smoke')
  if ($Organize) { $launchArgs += '--test-organize' }
  $process = Start-Process -FilePath $Exe -ArgumentList $launchArgs -WindowStyle Hidden -PassThru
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
