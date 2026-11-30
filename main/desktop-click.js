'use strict';

function monitorDesktopClick(screen, onClick) {
  const koffi = require('koffi');
  const dll = koffi.load('user32.dll');
  const point = koffi.struct({ x: 'long', y: 'long' });
  const isDown = dll.func('short GetAsyncKeyState(int key)');
  const at = dll.func('WindowFromPoint', 'intptr_t', [point]);
  const ancestor = dll.func('intptr_t GetAncestor(intptr_t window, uint32_t flags)');
  const className = dll.func('int GetClassNameW(intptr_t window, void *buffer, int length)');
  const nameBuffer = Buffer.alloc(512);
  const left = () => !!(isDown(1) & 0x8000);
  let wasDown = left();
  const timer = setInterval(() => {
    const down = left();
    const fresh = down && !wasDown;
    wasDown = down;
    if (!fresh) return;
    const dip = screen.getCursorScreenPoint();
    const px = screen.dipToScreenPoint(dip);
    const hwnd = at(px);
    if (!hwnd) return;
    const root = ancestor(hwnd, 2) || hwnd;
    const length = className(root, nameBuffer, 256);
    if (!length) return;
    const windowClass = nameBuffer.toString('utf16le', 0, length * 2);
    if (windowClass === 'Progman' || windowClass === 'WorkerW') onClick(dip);
  }, 16);
  timer.unref();
  return () => clearInterval(timer);
}
module.exports = { monitorDesktopClick };
