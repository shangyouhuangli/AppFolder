#requires -version 5.1
<#
  批量提取 Shell 图标（PNG，默认 256px），保留 alpha 透明通道。

  优先 IShellItemImageFactory（对 exe / lnk / 文件夹 / UWP AUMID 通用），
  从 DIB 原始位读取并解预乘 alpha；若该 HBITMAP 不带 alpha，
  再回退到 PrivateExtractIcons 取 HICON（对 .exe/.dll/.ico 有 256px 高清通道）。

  用法:
    powershell -NoProfile -ExecutionPolicy Bypass -File extract-icons.ps1 `
      -InputPath items.json -OutputPath result.json [-Size 256]
#>
param(
  [Parameter(Mandatory = $true)][string]$InputPath,
  [Parameter(Mandatory = $true)][string]$OutputPath,
  [int]$Size = 256
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

if (-not ([System.Management.Automation.PSTypeName]'AfIconGrab').Type) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

[StructLayout(LayoutKind.Sequential)]
public struct SIZEW { public int cx; public int cy; }

[StructLayout(LayoutKind.Sequential)]
public struct BITMAP {
  public int bmType, bmWidth, bmHeight, bmWidthBytes;
  public ushort bmPlanes, bmBitsPixel;
  public IntPtr bmBits;
}

[StructLayout(LayoutKind.Sequential)]
public struct BITMAPINFOHEADER {
  public int biSize, biWidth, biHeight;
  public short biPlanes, biBitCount;
  public int biCompression, biSizeImage, biXPelsPerMeter, biYPelsPerMeter, biClrUsed, biClrImportant;
}

[Flags] public enum SIIGBF {
  RESIZETOFIT=0, BIGGERSIZEOK=1, MEMORYONLY=2, ICONONLY=4, THUMBNAILONLY=8, INCACHEONLY=16
}

[ComImport]
[Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IShellItemImageFactory {
  [PreserveSig] int GetImage(SIZEW size, SIIGBF flags, out IntPtr phbm);
}

public class Grab {
  public int Width;
  public int Height;
  public byte[] Bits;      // BGRA, 自上而下, 非预乘
  public bool HasAlpha;

  public static Grab Empty() { return null; }

  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(
    [MarshalAs(UnmanagedType.LPWStr)] string pszPath, IntPtr pbc,
    [MarshalAs(UnmanagedType.LPStruct)] Guid riid,
    [MarshalAs(UnmanagedType.Interface)] out object ppv);

  [DllImport("gdi32.dll")] static extern int GetObject(IntPtr h, int n, ref BITMAP b);
  [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr h);
  [DllImport("gdi32.dll")] static extern int GetDIBits(IntPtr hdc, IntPtr hbm, uint start, uint lines,
    byte[] bits, ref BITMAPINFOHEADER bi, uint usage);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hwnd);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hwnd, IntPtr hdc);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern uint PrivateExtractIcons(string file, int index, int cx, int cy,
    IntPtr[] phicon, uint[] piconid, uint nIcons, uint flags);
  [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr hIcon);
  [DllImport("user32.dll")] static extern bool GetIconInfo(IntPtr hIcon, ref ICONINFO piconinfo);
  [StructLayout(LayoutKind.Sequential)]
  struct ICONINFO { public bool fIcon; public int xHotspot, yHotspot; public IntPtr hbmMask, hbmColor; }

  /// <summary>从 HBITMAP 读取 32bpp BGRA，解开预乘 alpha。</summary>
  public static Grab FromHBitmap(IntPtr hbm) {
    if (hbm == IntPtr.Zero) return null;
    BITMAP bm = new BITMAP();
    if (GetObject(hbm, Marshal.SizeOf(typeof(BITMAP)), ref bm) == 0) return null;
    int w = bm.bmWidth, h = bm.bmHeight;
    if (w <= 0 || h <= 0) return null;

    BITMAPINFOHEADER bi = new BITMAPINFOHEADER();
    bi.biSize = Marshal.SizeOf(typeof(BITMAPINFOHEADER));
    bi.biWidth = w; bi.biHeight = h;
    bi.biPlanes = 1; bi.biBitCount = 32; bi.biCompression = 0;

    int stride = w * 4;
    byte[] raw = new byte[stride * h];
    IntPtr hdc = GetDC(IntPtr.Zero);
    int lines;
    try { lines = GetDIBits(hdc, hbm, 0, (uint)h, raw, ref bi, 0); }
    finally { ReleaseDC(IntPtr.Zero, hdc); }
    if (lines == 0) return null;

    Grab g = new Grab();
    g.Width = w; g.Height = h;
    g.Bits = new byte[stride * h];

    bool anyAlpha = false;
    // DIB 自下而上，翻转并解预乘
    for (int y = 0; y < h; y++) {
      int src = (h - 1 - y) * stride;
      int dst = y * stride;
      for (int x = 0; x < stride; x += 4) {
        byte b = raw[src + x], gr = raw[src + x + 1], r = raw[src + x + 2], a = raw[src + x + 3];
        if (a != 255) anyAlpha = true;
        if (a == 0) { g.Bits[dst + x] = 0; g.Bits[dst + x + 1] = 0; g.Bits[dst + x + 2] = 0; g.Bits[dst + x + 3] = 0; continue; }
        if (a < 255) {
          g.Bits[dst + x]     = (byte)Math.Min(255, b  * 255 / a);
          g.Bits[dst + x + 1] = (byte)Math.Min(255, gr * 255 / a);
          g.Bits[dst + x + 2] = (byte)Math.Min(255, r  * 255 / a);
        } else {
          g.Bits[dst + x] = b; g.Bits[dst + x + 1] = gr; g.Bits[dst + x + 2] = r;
        }
        g.Bits[dst + x + 3] = a;
      }
    }
    g.HasAlpha = anyAlpha;
    return g;
  }

  public static Grab FromShell(string parseName, int size) {
    object obj;
    Guid iid = typeof(IShellItemImageFactory).GUID;
    SHCreateItemFromParsingName(parseName, IntPtr.Zero, iid, out obj);
    if (obj == null) return null;
    IShellItemImageFactory factory = (IShellItemImageFactory)obj;
    SIZEW sz; sz.cx = size; sz.cy = size;
    IntPtr hbm;
    if (factory.GetImage(sz, SIIGBF.BIGGERSIZEOK | SIIGBF.ICONONLY, out hbm) != 0) return null;
    try { return FromHBitmap(hbm); }
    finally { DeleteObject(hbm); }
  }

  /// <summary>用 PrivateExtractIcons 拿 HICON（带完整 alpha），再转 BGRA。</summary>
  public static Grab FromIconFile(string file, int size) {
    IntPtr[] icons = new IntPtr[1];
    uint[] ids = new uint[1];
    uint n = PrivateExtractIcons(file, 0, size, size, icons, ids, 1, 0);
    if (n == 0 || icons[0] == IntPtr.Zero) return null;
    IntPtr hIcon = icons[0];
    try {
      ICONINFO ii = new ICONINFO();
      if (!GetIconInfo(hIcon, ref ii)) return null;
      Grab g = null;
      try {
        if (ii.hbmColor != IntPtr.Zero) g = FromHBitmap(ii.hbmColor);
      } finally {
        if (ii.hbmColor != IntPtr.Zero) DeleteObject(ii.hbmColor);
        if (ii.hbmMask != IntPtr.Zero) DeleteObject(ii.hbmMask);
      }
      return g;
    } finally {
      DestroyIcon(hIcon);
    }
  }
}
'@ -ErrorAction Stop
}

Add-Type -AssemblyName System.Drawing | Out-Null

# 归一化（裁透明边 + 等比放大），避免"小图画在大画布"看起来特别小
. (Join-Path $PSScriptRoot 'icon-normalize.ps1')
$fmt = [System.Drawing.Imaging.PixelFormat]::Format32bppArgb

function Save-Grab($grab, [string]$outPath) {
  $bmp = New-Object System.Drawing.Bitmap($grab.Width, $grab.Height, $fmt)
  $rect = New-Object System.Drawing.Rectangle(0, 0, $grab.Width, $grab.Height)
  $bd = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::WriteOnly, $fmt)
  try {
    $rowBytes = $grab.Width * 4
    for ($y = 0; $y -lt $grab.Height; $y++) {
      $dst = [IntPtr]::Add($bd.Scan0, ($y * $bd.Stride))
      [System.Runtime.InteropServices.Marshal]::Copy($grab.Bits, $y * $rowBytes, $dst, $rowBytes)
    }
  } finally {
    $bmp.UnlockBits($bd)
  }
  $dir = Split-Path -Parent $outPath
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

$items = Get-Content -LiteralPath $InputPath -Raw -Encoding UTF8 | ConvertFrom-Json
$results = New-Object System.Collections.ArrayList

foreach ($it in $items) {
  $rec = [ordered]@{ src = $it.src; out = $it.out; ok = $false; via = ''; alpha = $false; error = '' }
  try {
    $grab = $null

    # 1) 普通文件：先试 HICON 通道（alpha 最干净）
    if (Test-Path -LiteralPath $it.src) {
      $real = (Resolve-Path -LiteralPath $it.src).Path
      $grab = [Grab]::FromIconFile($real, $Size)
      if ($grab -ne $null -and $grab.HasAlpha) { $rec.via = 'hicon' }
      elseif ($grab -ne $null) { $rec.via = 'hicon-opaque' }
    }

    # 2) Shell 图像工厂（含 UWP AUMID）
    if ($grab -eq $null -or -not $grab.HasAlpha) {
      $alt = [Grab]::FromShell($it.src, $Size)
      if ($alt -ne $null) {
        if ($grab -eq $null -or $alt.HasAlpha) { $grab = $alt; $rec.via = 'shell' }
      }
    }

    if ($grab -eq $null) { throw 'no image' }

    $rec.alpha = $grab.HasAlpha
    Save-Grab $grab $it.out
    try { [void](Normalize-IconPng -Path $it.out) } catch { }
    $rec.ok = $true
  } catch {
    $rec.error = $_.Exception.Message
  }
  [void]$results.Add($rec)
}

$json = ConvertTo-Json -InputObject @($results) -Depth 4 -Compress
[System.IO.File]::WriteAllText($OutputPath, $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Output $json
