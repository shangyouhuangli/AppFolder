'use strict';

let native;
function desktopPointer(screen) {
  if (!native) {
    const koffi = require('koffi');
    const dll = koffi.load('user32.dll');
    const point = koffi.struct({ x: 'long', y: 'long' });
    native = {
      isDown: dll.func('short GetAsyncKeyState(int key)'),
      at: dll.func('WindowFromPoint', 'intptr_t', [point]),
      ancestor: dll.func('intptr_t GetAncestor(intptr_t window, uint32_t flags)'),
      className: dll.func('int GetClassNameW(intptr_t window, void *buffer, int length)'),
      buffer: Buffer.alloc(512)
    };
  }
  const left = () => !!(native.isDown(1) & 0x8000);
  const isDesktop = dip => {
    const hwnd = native.at(screen.dipToScreenPoint(dip));
    if (!hwnd) return false;
    const root = native.ancestor(hwnd, 2) || hwnd;
    const length = native.className(root, native.buffer, 256);
    const name = native.buffer.toString('utf16le', 0, length * 2);
    return name === 'Progman' || name === 'WorkerW';
  };
  return { left, isDesktop };
}

function monitorDesktopClick(screen, onClick) {
  const { left, isDesktop } = desktopPointer(screen);
  let wasDown = left();
  const timer = setInterval(() => {
    const down = left(), fresh = down && !wasDown;
    wasDown = down;
    if (!fresh) return;
    const dip = screen.getCursorScreenPoint();
    if (isDesktop(dip)) onClick(dip);
  }, 16);
  timer.unref();
  return () => clearInterval(timer);
}
module.exports = { monitorDesktopClick, desktopPointer };
