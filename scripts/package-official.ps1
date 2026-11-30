# Compatibility wrapper. There is only one release build pipeline now.
& (Join-Path $PSScriptRoot 'package.ps1') @args
