'use strict';
/**
 * 把文件夹窗口"钉到桌面"：owner = 桌面窗口（Progman）。
 * 目的：Win+D / 点右下角"显示桌面" 时，玻璃文件夹留在桌面上，不再被桌面盖掉。
 *
 * 两条实现路径：
 *   1) koffi 直接调 user32（毫秒级，首选）
 *   2) PowerShell + P/Invoke（旧方案，冷启动可能 4 秒以上，仅作兜底）
 */
const { scriptPath } = require('./paths');
const { execFile } = require('child_process');

const SCRIPT = scriptPath('pin-to-desktop.ps1');
const GWLP_HWNDPARENT = -8;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOACTIVATE = 0x0010;
const SWP_FRAMECHANGED = 0x0020;
const FLAGS = SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_FRAMECHANGED;

let logger = (msg) => console.error(msg);
function setLogger(fn) { if (typeof fn === 'function') logger = fn; }

let nativeLoaded = false;
let native = null;

function loadNative() {
  if (nativeLoaded) return native;
  nativeLoaded = true;
  try {
    // eslint-disable-next-line import/no-extraneous-dependencies
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const GetShellWindow = user32.func('void *GetShellWindow()');
    const SetWindowPos = user32.func(
      'bool SetWindowPos(intptr_t hWnd, intptr_t hWndInsertAfter, int X, int Y, int cx, int cy, unsigned int uFlags)'
    );
    const GetOwner = user32.func('intptr_t GetWindow(intptr_t hWnd, uint32_t command)');
    let setWindowLong = null;
    try {
      setWindowLong = user32.func('intptr_t SetWindowLongPtrW(intptr_t hWnd, int nIndex, intptr_t dwNewLong)');
    } catch (e) {
      logger('[pin] SetWindowLongPtrW 不可用: ' + e.message);
    }
    if (!setWindowLong) {
      native = null;
      return null;
    }
    native = { koffi, GetShellWindow, SetWindowLongPtrW: setWindowLong, SetWindowPos, GetOwner };
    return native;
  } catch (err) {
    logger('[pin] koffi 加载失败，退回 PowerShell: ' + err.message);
    native = null;
    return null;
  }
}

/** 取窗口句柄（BigInt） */
function hwndOf(win) {
  try {
    if (!win || win.isDestroyed()) return null;
    const buf = win.getNativeWindowHandle();
    if (!buf || buf.length < 4) return null;
    if (buf.length >= 8) return buf.readBigUInt64LE(0);
    return BigInt(buf.readUInt32LE(0));
  } catch {
    return null;
  }
}

function pinNative(hwnds) {
  const nat = loadNative();
  if (!nat) return null;
  const pinned = new Set();
  let shell;
  try {
    const ptr = nat.GetShellWindow();
    if (!ptr) return pinned;
    shell = nat.koffi.address(ptr);
  } catch (err) {
    logger('[pin] GetShellWindow: ' + err.message);
    return null;
  }
  for (const h of hwnds) {
    try {
      nat.SetWindowLongPtrW(h, GWLP_HWNDPARENT, shell);
      const placed = nat.SetWindowPos(h, 0n, 0, 0, 0, 0, FLAGS);
      if (placed && BigInt(nat.GetOwner(h, 4)) === shell) pinned.add(h);
    } catch (err) {
      logger('[pin] native: ' + err.message);
    }
  }
  return pinned;
}

function pinViaPowerShell(hwnds) {
  return new Promise((resolve) => {
    const list = hwnds.map((h) => h.toString()).join(',');
    if (!list) return resolve(new Set());
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-Handles', list],
      { windowsHide: true, timeout: 5000 },
      (err, stdout) => {
        if (err) {
          console.error('[pin] PowerShell 钉桌面失败:', err.message);
          return resolve(new Set());
        }
        const m = /handles=([0-9,]*)/.exec(String(stdout || ''));
        resolve(new Set(m?.[1] ? m[1].split(',').map(x => BigInt(x)) : []));
      }
    );
  });
}

async function pinToDesktop(wins) {
  const pairs = wins.map(w => [w, hwndOf(w)]).filter(([, h]) => h !== null);
  if (!pairs.length) return [];
  const handles = pairs.map(([, h]) => h);
  const pinned = pinNative(handles) ?? await pinViaPowerShell(handles);
  return pairs.filter(([, h]) => pinned.has(h)).map(([w]) => w);
}

module.exports = { pinToDesktop, hwndOf, setLogger };
