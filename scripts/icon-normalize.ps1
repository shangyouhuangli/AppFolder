#requires -version 5.1
<#
  图标归一化：把"小图画在大画布中央"的 PNG 裁到可见内容边界，再等比放大到几乎填满画布。
  背景：PrivateExtractIcons 对只有 48px 的 exe 会返回 256x256 画布 + 48x48 内容的 HICON，
        直接显示会显得图标特别小。归一化后 48px 显示尺寸下的实际像素密度不变（源本来就是 48px）。

  用法：
    . ./icon-normalize.ps1          # dot-source 拿函数
    Normalize-IconPng -Path x.png   # 原地归一化，返回是否改动
#>

Add-Type -AssemblyName System.Drawing | Out-Null

function Get-InkBounds {
  param(
    [Parameter(Mandatory = $true)] [System.Drawing.Bitmap]$Bitmap,
    [int]$AlphaThreshold = 128
  )
  $w = $Bitmap.Width; $h = $Bitmap.Height
  $rect = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
  $data = $Bitmap.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly,
    [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  try {
    $len = $data.Stride * $h
    $bytes = New-Object byte[] $len
    [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $bytes, 0, $len)
    $stride = $data.Stride
  } finally {
    $Bitmap.UnlockBits($data)
  }

  $minX = $w; $minY = $h; $maxX = -1; $maxY = -1
  for ($y = 0; $y -lt $h; $y++) {
    $row = $y * $stride
    for ($x = 0; $x -lt $w; $x++) {
      if ($bytes[$row + $x * 4 + 3] -ge $AlphaThreshold) {
        if ($x -lt $minX) { $minX = $x }
        if ($x -gt $maxX) { $maxX = $x }
        if ($y -lt $minY) { $minY = $y }
        if ($y -gt $maxY) { $maxY = $y }
      }
    }
  }
  if ($maxX -lt 0) { return $null }
  return New-Object System.Drawing.Rectangle($minX, $minY, ($maxX - $minX + 1), ($maxY - $minY + 1))
}

function Normalize-IconPng {
  param(
    [Parameter(Mandatory = $true)] [string]$Path,
    [double]$TargetFill = 0.94,    # 放大后内容占画布的比例
    [double]$TriggerRatio = 0.78,  # 内容小于画布的这个比例才处理
    [int]$AlphaThreshold = 128
  )
  if (-not (Test-Path -LiteralPath $Path)) { return $false }

  $img = [System.Drawing.Image]::FromFile((Resolve-Path -LiteralPath $Path).Path)
  $bmp = New-Object System.Drawing.Bitmap($img)
  $img.Dispose()
  try {
    $w = $bmp.Width; $h = $bmp.Height
    $ink = Get-InkBounds -Bitmap $bmp -AlphaThreshold $AlphaThreshold
    if ($null -eq $ink) { return $false }

    $inkMax = [Math]::Max($ink.Width, $ink.Height)
    if ($inkMax -ge [Math]::Max($w, $h) * $TriggerRatio) { return $false }

    # 已经比目标还小才放大；避免对"本来就是小图"的图标反复缩
    $scale = ([Math]::Min($w, $h) * $TargetFill) / $inkMax

    $out = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($out)
    try {
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
      $g.Clear([System.Drawing.Color]::Transparent)
      $dw = [int][Math]::Round($ink.Width * $scale)
      $dh = [int][Math]::Round($ink.Height * $scale)
      $dx = [int][Math]::Round(($w - $dw) / 2)
      $dy = [int][Math]::Round(($h - $dh) / 2)
      $srcRect = New-Object System.Drawing.Rectangle($ink.X, $ink.Y, $ink.Width, $ink.Height)
      $dstRect = New-Object System.Drawing.Rectangle($dx, $dy, $dw, $dh)
      $g.DrawImage($bmp, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
    } finally {
      $g.Dispose()
    }

    $out.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    $out.Dispose()
    return $true
  } finally {
    $bmp.Dispose()
  }
}
