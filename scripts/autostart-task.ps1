#requires -version 5.1
param(
  [Parameter(Mandatory)][ValidateSet('inspect','check','uninstall')][string]$Action,
  [Parameter(Mandatory)][string]$Exe
)
$ErrorActionPreference = 'Stop'
function SamePath([string]$a, [string]$b) {
  if (-not $a -or -not $b) { return $false }
  return [IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables($a.Trim('"'))) -eq [IO.Path]::GetFullPath($b)
}
function UserSid([string]$name) {
  if ($name -match '^S-1-') { return $name }
  try { return ([Security.Principal.NTAccount]::new($name)).Translate([Security.Principal.SecurityIdentifier]).Value }
  catch { return '' }
}
if ($Action -ne 'inspect') {
  foreach ($proc in (Get-Process -Name AppFolder -ErrorAction SilentlyContinue)) {
    if (SamePath $proc.Path $Exe) { throw 'Close this AppFolder instance from the system tray before maintenance.' }
  }
  if ($Action -eq 'check') { exit 0 }
}
$svc = New-Object -ComObject Schedule.Service
$svc.Connect()
$root = $svc.GetFolder('\')
$task = $null
try { $task = $root.GetTask('AppFolder') }
catch {
  # IDispatch can wrap the COM exception.
  $cause = $_.Exception
  while ($null -ne $cause.InnerException) { $cause = $cause.InnerException }
  if ($cause.HResult -ne -2147024894) { throw }
}
$matches = $false
$conflict = $false
$enabled = $false
$ownsTarget = $false
if ($null -ne $task) {
  $def = $task.Definition
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $actions = $def.Actions
  $ownsTarget = ($actions.Count -eq 1 -and $actions.Item(1).Type -eq 0 -and
                 (SamePath $actions.Item(1).Path $Exe) -and
                 (UserSid $def.Principal.UserId) -eq $sid)
  $matches = ($ownsTarget -and $actions.Item(1).Arguments.Trim() -eq '--autostart' -and
              $def.Principal.LogonType -eq 3 -and $def.Principal.RunLevel -eq 0)
  $isLogon = $false
  foreach ($trigger in $def.Triggers) {
    if ($trigger.Type -eq 9 -and (UserSid $trigger.UserId) -eq $sid) {
      $isLogon = $true
      if ($trigger.Enabled) { $enabled = [bool]$task.Enabled }
    }
  }
  $matches = $matches -and $isLogon
  $conflict = -not $matches
}
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$runConflict = $false
$owned = @()
if (Test-Path -LiteralPath $run) {
  $entries = Get-ItemProperty -LiteralPath $run
  foreach ($name in @('AppFolder', 'com.appfolder.desktop')) {
    $command = $entries.$name
    if (!$command) { continue }
    if (($command -match '^\s*"([^"]+)"' -or $command -match '^\s*(\S+)') -and (SamePath $Matches[1] $Exe)) {
      $owned += $name
    } else { $runConflict = $true }
  }
}
if ($Action -eq 'uninstall') {
  if ($ownsTarget) {
    # Fail before removal of installed files if a protected task cannot be cleaned.
    $root.DeleteTask('AppFolder', 0)
  }
  foreach ($name in $owned) { Remove-ItemProperty -LiteralPath $run -Name $name }
} else {
  @{ matches = [bool]$matches; conflict = [bool]$conflict; enabled = [bool]($matches -and $enabled); runConflict = $runConflict } | ConvertTo-Json -Compress
}
