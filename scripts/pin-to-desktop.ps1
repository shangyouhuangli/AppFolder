#requires -version 5.1
<#
  把窗口的 owner 设成桌面窗口（Progman）。
  效果：按 Win+D / 点右下角"显示桌面"时，这些窗口不会被桌面盖住，而是像桌面组件一样留在桌面上；
       同时它们仍然只是普通窗口，其它应用照常会盖住它们（不会像置顶那样到处乱飘）。

  用法:
    powershell -NoProfile -File pin-to-desktop.ps1 -Handles "123456,789012"
  Handles: 逗号分隔的十进制 HWND
#>
param(
  [Parameter(Mandatory = $true)][string]$Handles
)

$ErrorActionPreference = 'Stop'

if (-not ([System.Management.Automation.PSTypeName]'AfDesktopPin').Type) {
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class AfDesktopPin {
  [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string win);
  [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] public static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);

  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hwnd, uint command);

  const int GWLP_HWNDPARENT = -8;
  const uint SWP_NOSIZE = 0x0001, SWP_NOMOVE = 0x0002, SWP_NOACTIVATE = 0x0010, SWP_FRAMECHANGED = 0x0020;

  /// <summary>把窗口挂到桌面窗口下；返回成功设置的个数</summary>
  public static string Pin(string csv) {
    IntPtr shell = GetShellWindow();
    if (shell == IntPtr.Zero) shell = FindWindow("Progman", null);
    if (shell == IntPtr.Zero) return "";

    var ok = new List<string>();
    foreach (string part in csv.Split(',')) {
      long v;
      if (!long.TryParse(part.Trim(), out v)) continue;
      IntPtr hwnd = new IntPtr(v);
      if (hwnd == IntPtr.Zero) continue;
      SetWindowLongPtr(hwnd, GWLP_HWNDPARENT, shell);
      if (SetWindowPos(hwnd, IntPtr.Zero, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_FRAMECHANGED) && GetWindow(hwnd, 4) == shell) ok.Add(v.ToString());
    }
    return String.Join(",", ok);
  }
}
'@ -ErrorAction Stop
}

$n = [AfDesktopPin]::Pin($Handles)
Write-Output "handles=$n"
