'use strict';
const path = require('node:path');
const channel = 'desktop-drop:commit';

function createDesktopDropTarget({ BrowserWindow, ipcMain, screen, restrictWindow, isDesktop, finish }) {
  let win, timer, ready, active, bounds;
  let shown = false;

  function hide() {
    if (shown && win && !win.isDestroyed()) win.hide();
    shown = false;
    bounds = null;
  }
  function stop() {
    clearInterval(timer);
    timer = null;
    active = null;
    hide();
  }
  ipcMain.on(channel, e => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents || !active ||
        e.senderFrame !== win.webContents.mainFrame || !shown) return;
    const token = active;
    const point = screen.getCursorScreenPoint();
    stop();
    // Check the real window under the cursor again, after removing our drop target.
    if (isDesktop(point)) finish(token);
  });
  function tick() {
    if (!ready || !active || win.isDestroyed()) return;
    const point = screen.getCursorScreenPoint();
    // Sample just outside our small window so we don't mistake it for the desktop.
    const own = bounds && point.x >= bounds.x && point.x < bounds.x + bounds.width &&
      point.y >= bounds.y && point.y < bounds.y + bounds.height;
    const probes = own ? [
      { x: bounds.x - 1, y: point.y }, { x: point.x, y: bounds.y - 1 },
      { x: point.x, y: bounds.y + bounds.height }, { x: bounds.x + bounds.width, y: point.y }
    ] : [point];
    if (!probes.every(isDesktop)) { hide(); return; }
    if (own && point.x >= bounds.x + 7 && point.x < bounds.x + 31 &&
        point.y >= bounds.y + 5 && point.y < bounds.y + 21) return;
    bounds = { x: point.x - 18, y: point.y - 12, width: 116, height: 45 };
    win.setBounds(bounds);
    if (!shown) { win.showInactive(); shown = true; }
  }
  function start(token) {
    stop();
    active = token;
    if (!win || win.isDestroyed()) {
      ready = false;
      win = new BrowserWindow({
        width: 116, height: 45, show: false, frame: false, transparent: true,
        focusable: false, skipTaskbar: true, alwaysOnTop: true, resizable: false,
        hasShadow: false, paintWhenInitiallyHidden: true,
        webPreferences: {
          preload: path.join(__dirname, '..', 'preload', 'desktop-drop.js'),
          contextIsolation: true, sandbox: true, backgroundThrottling: false
        }
      });
      restrictWindow(win);
      win.loadFile(path.join(__dirname, '..', 'renderer', 'desktop-drop', 'index.html')).then(() => {
        ready = true;
      }).catch(stop);
    }
    const startTime = Date.now();
    timer = setInterval(() => {
      if (Date.now() - startTime > 60000) { stop(); return; }
      tick();
    }, 16);
    timer.unref();
  }
  return { start, stop };
}
module.exports = { createDesktopDropTarget };
