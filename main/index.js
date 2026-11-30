'use strict';
/**
 * AppFolder —— 桌面 App 文件夹
 *
 * 主进程职责：
 *  - 每个「文件夹」对应一个可缩放的透明桌面窗口（可同时存在多个）
 *  - 点击文件夹弹出全屏、半透明、Ubuntu Application Overview 风格的概览界面
 *  - 拖入的路径 -> 条目 -> 图标缓存 -> 启动
 */
const {
  app,
  BrowserWindow,
  ipcMain,
  screen,
  Tray,
  Menu,
  nativeImage,
  protocol,
  net,
  desktopCapturer,
  shell,
  dialog,
  globalShortcut
} = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

const { Store } = require('./store');
const { IconCache } = require('./icons');
const { makeItemFactory } = require('./items');
const { resolveShortcuts, findShortcutByName, buildShortcutIndex } = require('./shortcuts');
const { pinToDesktop, setLogger: setPinLogger } = require('./desktop-pin');
const { scriptPath } = require('./paths');

// 常驻启动日志：%APPDATA%\AppFolder\logs\app.log（超过 512KB 自动轮转一次）
const LOG_DIR = process.env.APPFOLDER_TEST_PROFILE ? path.join(process.env.APPFOLDER_TEST_PROFILE, 'logs') : path.join(
  process.env.APPDATA || process.env.LOCALAPPDATA || require('os').tmpdir(),
  'AppFolder',
  'logs'
);
const LOG_FILE = path.join(LOG_DIR, 'app.log');
const LOG_MAX = 512 * 1024;

function boot(msg) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    try {
      if (fs.statSync(LOG_FILE).size > LOG_MAX) fs.renameSync(LOG_FILE, LOG_FILE + '.1');
    } catch {}
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const ts = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
    fs.appendFileSync(LOG_FILE, `${ts} [${process.pid}] ${msg}\n`);
  } catch {}
}
boot(`main loaded electron=${process.versions.electron} uptime=${Math.round(require('os').uptime())}s argv=${process.argv.slice(1).join(' ')}`);
process.on('uncaughtException', (err) => {
  boot('uncaughtException: ' + ((err && err.stack) || err));
  app.exit(1);
});
setPinLogger((msg) => boot(msg));
process.on('unhandledRejection', (err) => boot('unhandledRejection: ' + ((err && err.stack) || err)));

const MIN_SIZE = 140;          // 玻璃面板最小/最大边长（不含投影留白）
const MAX_SIZE = 900;
const MARGIN = 14;             // 窗口四周的透明留白，用来画投影与高光晕
const SNAP = 4;
const DEFAULT_SIZE = 268;

let store = null;
let buildItems = null; // 由 initStore 里创建（需要 userData 路径）
let icons = null;
let tray = null;

const folderWins = new Map(); // folderId -> BrowserWindow
let overviewWin = null;
let overviewFolderId = null;

const dragState = new Map(); // win.id -> { origin, cursor }
const resizeState = new Map(); // win.id -> { edge, origin, cursor }

// 安全默认值：Electron 的渲染器沙箱保持开启。
// 减少开机首帧延迟：这几个窗口在登录瞬间是"被别的窗口盖住"的状态，
// Chromium 默认会把它们当作被遮挡窗口、降频甚至推迟首次绘制。
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

// 注意：这里**不要** disableHardwareAcceleration()。
// 7 个透明窗口在软件渲染下首帧明显变慢（开机时尤其明显），走 GPU 快得多。
// （当初那行只是为了绕开官方 Electron 的崩溃，我们现在用的是能正常用 GPU 的运行时。）

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'appicon',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
  }
]);

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const snap = (v) => Math.round(v / SNAP) * SNAP;

/* ---------------------------------------------------------------- 配置装载 */

function initStore() {
  store = new Store(path.join(app.getPath('userData'), 'appfolder.config.json'));
  icons = new IconCache({
    dir: path.join(app.getPath('userData'), 'icons'),
    script: scriptPath('extract-icons.ps1'),
    size: 256
  });

  buildItems = makeItemFactory({
    icons,
    shortcutsDir: path.join(app.getPath('userData'), 'shortcuts'),
    resolveShortcuts
  });

  if (store.folders().length === 0) {
    store.createFolder({ name: '常用应用', bounds: nextFolderBounds(0) });
  }
}

function nextFolderBounds(index) {
  const wa = screen.getPrimaryDisplay().workArea;
  const size = DEFAULT_SIZE;
  // 默认落在屏幕中下部 —— 那里通常是空的，不会压住左上角那一列桌面图标
  const baseX = Math.round(wa.x + (wa.width - size) / 2);
  const baseY = Math.round(wa.y + wa.height - size - 110);
  return {
    x: baseX + ((index % 5) - 2) * 36,
    y: baseY - Math.floor(index / 5) * 36,
    width: size,
    height: size
  };
}

function safeBounds(bounds) {
  const fallback = nextFolderBounds(store.folders().length);
  if (!bounds || typeof bounds.x !== 'number') return fallback;
  const w = clamp(Math.round(bounds.width || DEFAULT_SIZE), MIN_SIZE, MAX_SIZE);
  const h = clamp(Math.round(bounds.height || DEFAULT_SIZE), MIN_SIZE, MAX_SIZE);
  const rect = { x: Math.round(bounds.x), y: Math.round(bounds.y), width: w, height: h };

  const visible = screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    const overlapX = Math.min(rect.x + rect.width, a.x + a.width) - Math.max(rect.x, a.x);
    const overlapY = Math.min(rect.y + rect.height, a.y + a.height) - Math.max(rect.y, a.y);
    return overlapX > 80 && overlapY > 60;
  });
  return visible ? rect : { ...fallback, width: w, height: h };
}

/* ------------------------------------------------------------- 数据 -> 渲染 */

function sortItems(items, mode) {
  const arr = [...items];
  if (mode === 'name') {
    arr.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hans-CN'));
  } else if (mode === 'manual') {
    // 保持加入顺序
  } else {
    // recent：最近使用过的优先，其次常用次数，最后按加入时间
    arr.sort((a, b) => {
      const lu = (b.lastUsedAt || 0) - (a.lastUsedAt || 0);
      if (lu) return lu;
      const lc = (b.launchCount || 0) - (a.launchCount || 0);
      if (lc) return lc;
      return (a.addedAt || 0) - (b.addedAt || 0);
    });
  }
  return arr;
}

function folderPayload(folder) {
  const exists = (p) => {
    try { return !!p && fs.existsSync(p); } catch { return false; }
  };
  const items = sortItems(folder.items, folder.sort).map((i) => ({
    id: i.id,
    name: i.name,
    path: i.path,
    kind: i.kind,
    launchCount: i.launchCount || 0,
    iconUrl: i.iconFile ? `appicon://${i.iconFile}` : null,
    // 快捷方式和它的真实目标都找不到 → 标灰
    missing: !exists(i.path) && !exists(i.target)
  }));
  return {
    folder: { id: folder.id, name: folder.name, sort: folder.sort, accent: folder.accent || null },
    items
  };
}

function broadcastFolders(folder) {
  const win = folderWins.get(folder.id);
  if (win && !win.isDestroyed()) win.webContents.send('folder:updated', folderPayload(folder));
  if (overviewWin && !overviewWin.isDestroyed() && overviewFolderId === folder.id) {
    overviewWin.webContents.send('overview:updated', folderPayload(folder));
  }
}

/* ------------------------------------------------------------ 钉到桌面
   窗口 owner = 桌面窗口：Win+D / 右下角"显示桌面" 不会再把它盖掉。 */

let pinTimer = null;
let pinInFlight = false;
const pinnedWindows = new WeakSet();
const pinAttempts = new WeakMap();
const PIN_RETRY_MS = [100, 400, 800, 1500, 2500, 4000, 5000, 6000];

function schedulePinToDesktop() {
  if (pinTimer || pinInFlight || app.isQuitting) return;
  const pending = () => [...folderWins.values()].filter(
    w => !w.isDestroyed() && w.isVisible() && !pinnedWindows.has(w) &&
      (pinAttempts.get(w)?.count || 0) < PIN_RETRY_MS.length);
  const wait = pending().map(w => pinAttempts.get(w)?.next || 0);
  if (!wait.length) return;
  pinTimer = setTimeout(async () => {
    pinTimer = null;
    const now = Date.now();
    const wins = pending().filter(w => (pinAttempts.get(w)?.next || 0) <= now);
    if (!wins.length) return schedulePinToDesktop();
    pinInFlight = true;
    const started = Date.now();
    for (const w of wins) {
      const count = (pinAttempts.get(w)?.count || 0) + 1;
      pinAttempts.set(w, { count, next: now + (PIN_RETRY_MS[count] || 0) });
    }
    try {
      const pinned = await pinToDesktop(wins);
      for (const w of pinned) pinnedWindows.add(w);
      boot(`pin done: n=${pinned.length}/${wins.length} cost=${Date.now() - started}ms`);
    } catch (err) {
      boot('pin failed: ' + err.message);
    } finally {
      pinInFlight = false;
      schedulePinToDesktop();
    }
  }, Math.max(PIN_RETRY_MS[0], Math.min(...wait) - Date.now()));
}

function restrictWindow(win) {
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('will-frame-navigate', event => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

function createFolderWindow(folder) {
  if (folderWins.has(folder.id)) return folderWins.get(folder.id);

  const bounds = safeBounds(folder.bounds);
  const win = new BrowserWindow({
    x: bounds.x - MARGIN,
    y: bounds.y - MARGIN,
    width: bounds.width + MARGIN * 2,
    height: bounds.height + MARGIN * 2,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    roundedCorners: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    acceptFirstMouse: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'folder.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  });

  win.setMenu(null);
  restrictWindow(win);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'widget', 'index.html'), {
    query: { id: folder.id }
  });

  win.once('ready-to-show', () => {
    win.showInactive();
    schedulePinToDesktop();
    boot(`win ${folder.id} shown (+${Math.round(process.uptime() * 1000)}ms from process start)`);
  });

  // 开发期：记录窗口生命周期事件，便于排查"显示桌面"等系统行为
  if (process.env.APPFOLDER_DEV) {
    for (const ev of ['hide', 'show', 'minimize', 'restore', 'blur', 'focus', 'move', 'closed']) {
      win.on(ev, () => console.log(`[win ${folder.id}] ${ev}`));
    }
  }

  // 开发期置顶：新建的窗口也置顶，方便截屏
  if (/top/.test(process.env.APPFOLDER_DEV || '')) {
    win.setAlwaysOnTop(true);
  }

  win.on('closed', () => {
    folderWins.delete(folder.id);
    dragState.delete(win.id);
    resizeState.delete(win.id);
  });

  win.webContents.on('did-finish-load', () => {
    win.webContents.send('folder:updated', folderPayload(folder));
  });

  if (process.env.APPFOLDER_DEV) {
    win.webContents.on('console-message', (_e, level, message) => {
      console.log(`[widget:${folder.id}]`, message);
    });
  }

  folderWins.set(folder.id, win);
  schedulePinToDesktop();
  return win;
}

function persistBounds(folderId, win) {
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds();
  store.update(folderId, {
    bounds: {
      x: snap(b.x + MARGIN),
      y: snap(b.y + MARGIN),
      width: clamp(snap(b.width - MARGIN * 2), MIN_SIZE, MAX_SIZE),
      height: clamp(snap(b.height - MARGIN * 2), MIN_SIZE, MAX_SIZE)
    }
  });
}

/* --------------------------------------------------------------- 概览窗口 */

async function captureBackground(display) {
  try {
    const thumbW = Math.round(display.size.width * 0.5);
    const thumbH = Math.round(display.size.height * 0.5);
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: thumbW, height: thumbH },
      fetchWindowIcons: false
    });
    const src =
      sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
    if (!src || src.thumbnail.isEmpty()) return null;
    return src.thumbnail.toDataURL();
  } catch (err) {
    console.error('[overview] 截图失败:', err.message);
    return null;
  }
}

/** 直接用当前系统壁纸：比截屏干净得多（截屏会带上其它窗口） */
let wallpaperCache;
function getWallpaper() {
  if (wallpaperCache === undefined) wallpaperCache = readWallpaperDataUrl();
  return wallpaperCache;
}

function readWallpaperDataUrl() {
  try {
    const file = path.join(
      app.getPath('appData'),
      'Microsoft',
      'Windows',
      'Themes',
      'TranscodedWallpaper'
    );
    const st = fs.statSync(file);
    if (!st.size || st.size > 14 * 1024 * 1024) return null;
    const buf = fs.readFileSync(file);
    const isPng = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50;
    return `data:${isPng ? 'image/png' : 'image/jpeg'};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

async function openOverview(folderId) {
  const folder = store.get(folderId);
  if (!folder) return;

  if (overviewWin && !overviewWin.isDestroyed()) {
    overviewWin.close();
    overviewWin = null;
  }

  const anchor = folderWins.get(folderId);
  const anchorBounds = anchor && !anchor.isDestroyed() ? anchor.getBounds() : null;
  const display = anchorBounds
    ? screen.getDisplayMatching(anchorBounds)
    : screen.getPrimaryDisplay();
  const { x, y, width, height } = display.workArea;

  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: false,
    backgroundColor: '#0a0c11',
    hasShadow: false,
    roundedCorners: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'overview.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  win.setMenu(null);
  win.setAlwaysOnTop(true, 'screen-saver');
  overviewWin = win;
  overviewFolderId = folderId;

  if (process.env.APPFOLDER_DEV) {
    win.webContents.on('console-message', (_e, level, message) => {
      console.log('[overview]', message);
    });
  }

  restrictWindow(win);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'overview', 'index.html'));

  // 预取壁纸，供 renderer 做模糊半透明底
  const wallpaper = getWallpaper() || (await captureBackground(display));

  win.webContents.once('did-finish-load', () => {
    win.webContents.send('overview:bootstrap', {
      ...folderPayload(store.get(folderId)),
      wallpaper,
      anchor: anchorBounds
        ? { x: anchorBounds.x - x, y: anchorBounds.y - y, width: anchorBounds.width, height: anchorBounds.height }
        : null,
      screen: { width, height }
    });
  });

  win.on('closed', () => {
    if (overviewWin === win) overviewWin = null;
    overviewFolderId = null;
  });

  return win;
}

/* ---------------------------------------------------------------- 启动应用 */

async function launchItem(folder, itemId) {
  const item = folder.items.find((i) => i.id === itemId);
  if (!item) return { ok: false, error: '条目不存在' };

  const exists = (p) => {
    try { return !!p && fs.existsSync(p); } catch { return false; }
  };
  const runTarget = () => {
    // 最底层兜底：直接拉起快捷方式指向的 exe
    if (!exists(item.target)) return false;
    const args = String(item.args || '').match(/(?:[^\s"]+|"[^"]*")+/g) || [];
    const clean = args.map((a) => a.replace(/^"|"$/g, ''));
    spawn(item.target, clean, {
      detached: true,
      stdio: 'ignore',
      cwd: item.target ? path.dirname(item.target) : undefined
    }).unref();
    return true;
  };

  let error = '';
  try {
    if (/^https?:/i.test(item.path)) {
      await shell.openExternal(item.path);
    } else if (exists(item.path)) {
      error = await shell.openPath(item.path);
      if (error && runTarget()) error = '';
    } else if (runTarget()) {
      console.log('[launch] 快捷方式已不存在，改用真实目标:', item.name, '->', item.target);
      error = '';
    } else {
      error = '文件已不存在（桌面上的快捷方式可能被删除了）';
    }
  } catch (err) {
    error = err.message;
  }

  if (!error) {
    console.log('[launch] 已启动:', item.name, '->', item.path);
    store.touch(folder.id, itemId);
    broadcastFolders(folder);
  } else {
    console.error('[launch] 失败:', item.path, '->', error);
  }
  return { ok: !error, error };
}

async function addPaths(folderId, paths) {
  const folder = store.get(folderId);
  if (!folder) return { ok: false, added: 0 };
  const items = await buildItems(paths, folder.items);
  if (items.length === 0) return { ok: true, added: 0 };
  store.addItems(folderId, items);
  broadcastFolders(folder);
  return { ok: true, added: items.length };
}

/* -------------------------------------------------------------------- 菜单 */

/** 找一个不压住已有文件夹的空位（多开时用） */
function placeNewFolderBounds() {
  const wa = screen.getPrimaryDisplay().workArea;
  const size = DEFAULT_SIZE;
  const gap = 26;
  const cols = Math.max(1, Math.floor((wa.width - 80) / (size + gap)));
  const rows = Math.max(1, Math.floor((wa.height - 160) / (size + gap)));
  const taken = store
    .folders()
    .map((f) => f.bounds)
    .filter(Boolean);

  for (let i = 0; i < cols * rows; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = Math.round(wa.x + 48 + col * (size + gap));
    const y = Math.round(wa.y + 88 + row * (size + gap));
    const clash = taken.some(
      (b) => Math.abs(b.x - x) < size * 0.7 && Math.abs(b.y - y) < size * 0.7
    );
    if (!clash) return { x, y, width: size, height: size };
  }
  return nextFolderBounds(store.folders().length);
}

/** 新建一个文件夹（默认放到空位） */
function createFolderAtFreeSpot() {
  const created = store.createFolder({ name: '新文件夹', bounds: placeNewFolderBounds() });
  createFolderWindow(created);
  rebuildTray();
  return created;
}

function createFolderNear(folderId) {
  const folder = store.get(folderId);
  const base = folder?.bounds ? safeBounds(folder.bounds) : nextFolderBounds(store.folders().length);
  const offset = 28;
  const bounds = safeBounds({
    x: base.x + offset,
    y: base.y + offset,
    width: DEFAULT_SIZE,
    height: DEFAULT_SIZE
  });
  const created = store.createFolder({ name: '新文件夹', bounds });
  createFolderWindow(created);
  rebuildTray();
  return created;
}

function deleteFolder(folderId) {
  const folder = store.get(folderId);
  if (!folder) return;
  const win = folderWins.get(folderId);
  store.removeFolder(folderId);
  if (win && !win.isDestroyed()) win.close();
  if (overviewFolderId === folderId && overviewWin && !overviewWin.isDestroyed()) overviewWin.close();
}

/* --------------------------------------------------------- 排列方式切换
   固定布局 = manual（按加入顺序，位置不变）
   最近前置 = recent（按最近使用排序） */

const SORT_LABELS = { manual: '固定布局', recent: '最近前置', name: '名称排序' };

async function changeSort(folderId, mode) {
  const folder = store.get(folderId);
  if (!folder) return;

  if (folder.sort !== mode) {
    store.update(folderId, { sort: mode });
    broadcastFolders(store.get(folderId));
  }

  const label = SORT_LABELS[mode] || mode;
  boot(`sort: 「${folder.name}」-> ${label}`);

  try {
    const res = await dialog.showMessageBox({
      type: 'question',
      title: '排列方式',
      message: `「${folder.name}」已切换为：${label}`,
      detail: '是否把这个排列方式应用到所有文件夹？',
      buttons: ['应用到所有文件夹', '仅此文件夹'],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    });
    if (res.response !== 0) {
      boot('sort: 仅此文件夹');
      return;
    }
    for (const f of store.folders()) f.sort = mode;
    store.save();
    for (const f of store.folders()) broadcastFolders(f);
    boot(`sort: 已把「${label}」应用到全部 ${store.folders().length} 个文件夹`);
  } catch (err) {
    boot('sort: 弹框失败 ' + err.message);
  }
}

function showFolderMenu(folderId) {
  const folder = store.get(folderId);
  if (!folder) return;
  const win = folderWins.get(folderId);

  Menu.buildFromTemplate([
    { label: '打开概览', click: () => openOverview(folderId) },
    { type: 'separator' },
    {
      label: '重命名',
      click: () => win && !win.isDestroyed() && win.webContents.send('folder:begin-rename')
    },
    {
      label: '排列方式',
      submenu: [
        {
          label: '固定布局（图标位置不变）',
          type: 'radio',
          checked: folder.sort === 'manual',
          click: () => changeSort(folderId, 'manual')
        },
        {
          label: '最近前置（常用的排前面）',
          type: 'radio',
          checked: folder.sort === 'recent',
          click: () => changeSort(folderId, 'recent')
        },
        { type: 'separator' },
        {
          label: '名称',
          type: 'radio',
          checked: folder.sort === 'name',
          click: () => changeSort(folderId, 'name')
        }
      ]
    },
    {
      label: '尺寸',
      submenu: [
        { label: '小 200', click: () => setSize(folderId, 200) },
        { label: '中 268', click: () => setSize(folderId, 268) },
        { label: '大 380', click: () => setSize(folderId, 380) },
        { label: '超大 520', click: () => setSize(folderId, 520) }
      ]
    },
    { type: 'separator' },
    { label: '新建文件夹', click: () => createFolderNear(folderId) },
    { label: '打开配置目录', click: () => shell.openPath(app.getPath('userData')) },
    { type: 'separator' },
    { label: '删除此文件夹', click: () => deleteFolder(folderId) }
  ]).popup({ window: win || undefined });
}

function setSize(folderId, size) {
  const win = folderWins.get(folderId);
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds();
  const s = clamp(size, MIN_SIZE, MAX_SIZE);
  win.setBounds({ x: b.x, y: b.y, width: s + MARGIN * 2, height: s + MARGIN * 2 });
  persistBounds(folderId, win);
}

function showItemMenu(folderId, itemId, from) {
  const folder = store.get(folderId);
  const item = folder?.items.find((i) => i.id === itemId);
  if (!item) return;
  const win = from === 'overview' ? overviewWin : folderWins.get(folderId);

  Menu.buildFromTemplate([
    { label: '打开', click: () => launchItem(store.get(folderId), itemId) },
    { label: '在资源管理器中显示', click: () => shell.showItemInFolder(item.path) },
    {
      label: '复制路径',
      click: () => {
        const { clipboard } = require('electron');
        clipboard.writeText(item.path);
      }
    },
    { type: 'separator' },
    {
      label: '从文件夹移除',
      click: () => {
        store.removeItem(folderId, itemId);
        broadcastFolders(store.get(folderId));
      }
    }
  ]).popup({ window: win || undefined });
}

function rebuildTray() {
  if (!tray) return;
  const folders = store.folders();
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'AppFolder · 桌面 App 文件夹', enabled: false },
      { type: 'separator' },
      {
        label: '新建文件夹（多开）  Ctrl+Alt+N',
        click: () => createFolderAtFreeSpot()
      },
      { type: 'separator' },
      ...folders.map((f) => ({
        label: `${f.name}（${f.items.length} 项）`,
        submenu: [
          { label: '打开概览', click: () => openOverview(f.id) },
          { label: '显示 / 隐藏', click: () => toggleFolder(f.id) }
        ]
      })),
      { type: 'separator' },
      {
        label: autoStartBusy ? '正在更新登录启动…' : autoStartState?.unknown ? '登录启动（状态未知）' : (autoStartState?.task?.conflict || autoStartState?.runConflict) ? '登录启动（有旧任务）' : '登录时启动',
        enabled: !autoStartBusy && !!autoStartState && !process.defaultApp && !testProfile,
        type: 'checkbox',
        checked: autoStartEnabled(),
        click: (item) => setAutoStart(item.checked)
      },
      { label: '打开配置目录', click: () => shell.openPath(app.getPath('userData')) },
      { label: '退出 AppFolder', click: () => { app.isQuitting = true; app.quit(); } }
    ])
  );
}

function toggleFolder(folderId) {
  const win = folderWins.get(folderId);
  if (win && !win.isDestroyed()) {
    if (!win.isVisible()) {
      win.showInactive();
      pinAttempts.delete(win);
      schedulePinToDesktop();
      return;
    }
    // 可见但被其它窗口盖住：先提到最前；已经在前台才收起来
    if (!win.isFocused()) {
      win.moveTop();
      win.focus();
      return;
    }
    win.hide();
    return;
  }
  const folder = store.get(folderId);
  if (folder) createFolderWindow(folder);
}

/* ------------------------------------------------------------ 登录时启动 */
const AUTOSTART_NAME = 'AppFolder';
const AUTOSTART_ARGS = ['--autostart'];
let autoStartState = null;
let autoStartBusy = false;

function loginItem() {
  return { name: AUTOSTART_NAME, path: process.execPath, args: AUTOSTART_ARGS };
}

function inspectLegacyTask() {
  const { execFile } = require('child_process');
  return new Promise((resolve, reject) => {
    execFile(powerShellPath(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', scriptPath('autostart-task.ps1'), '-Action', 'inspect', '-Exe', process.execPath],
    { windowsHide: true, timeout: 10000 }, (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr.trim() || error.message));
      try { resolve(JSON.parse(stdout)); } catch (err) { reject(err); }
    });
  });
}

function powerShellPath() {
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

async function readAutoStart() {
  const login = app.getLoginItemSettings(loginItem());
  const target = x => x.path?.toLowerCase() === process.execPath.toLowerCase();
  const owned = login.launchItems.filter(x => ['AppFolder', 'com.appfolder.desktop'].includes(x.name) && x.scope === 'user' && target(x));
  const own = owned.some(x => x.enabled);
  let task;
  try {
    task = await inspectLegacyTask();
  } catch (err) {
    return { enabled: own, unknown: true, reason: err.message };
  }
  return { task, owned: owned.map(x => x.name), runConflict: task.runConflict,
    enabled: own || !!(task.matches && task.enabled) };
}

function deleteLegacyTask() {
  // 旧任务是管理员创建的，普通进程只有读权限。仅提权运行 Windows 自带工具，不提权运行项目脚本。
  const { execFile } = require('child_process');
  const cmd = "$ErrorActionPreference='Stop'; $p=Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\\schtasks.exe') -Verb RunAs -ArgumentList '/Delete /TN AppFolder /F' -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode";
  return new Promise((resolve, reject) => {
    execFile(powerShellPath(), ['-NoProfile', '-NonInteractive', '-Command', cmd],
      { windowsHide: true }, error => error ? reject(error) : resolve());
  });
}

function autoStartEnabled() { return !!autoStartState?.enabled; }

async function refreshAutoStart() {
  try {
    autoStartState = await readAutoStart();
    boot('autostart: ' + JSON.stringify(autoStartState));
  } catch (err) {
    autoStartState = { enabled: false, unknown: true, reason: err.message };
    boot('autostart: 检查失败 ' + err.message);
  }
  rebuildTray();
}

async function setAutoStart(enabled) {
  if (autoStartBusy || process.defaultApp || testProfile) return false;
  autoStartBusy = true;
  rebuildTray();
  try {
    const state = await readAutoStart();
    if (state.unknown) throw new Error('无法核对计划任务：' + state.reason);
    if (state.task.conflict || (enabled && state.runConflict)) throw new Error('发现同名或指向另一副本的旧任务。请先在任务计划程序中确认并清理，避免重复启动。');
    if (state.task.matches && (!enabled || !state.task.enabled)) await deleteLegacyTask();
    for (const name of state.owned) {
      if (!enabled || name !== AUTOSTART_NAME || state.task.enabled) {
        app.setLoginItemSettings({ ...loginItem(), name, openAtLogin: false });
      }
    }
    if (enabled && !state.task.enabled) {
      app.setLoginItemSettings({ ...loginItem(), openAtLogin: true, enabled: true });
    }
    const after = await readAutoStart();
    if (after.unknown || after.enabled !== enabled || (!enabled && after.task.matches)) {
      throw new Error('Windows 返回的状态与请求不一致。');
    }
    return after.enabled;
  } catch (err) {
    boot('autostart: 操作失败 ' + err.message);
    await refreshAutoStart();
    await dialog.showMessageBox({ type: 'warning', title: 'AppFolder', message: '未能确认登录启动设置已修改', detail: err.message });
    return autoStartEnabled();
  } finally {
    autoStartBusy = false;
    await refreshAutoStart();
  }
}
function createTray() {
  const iconPath = path.join(__dirname, '..', 'assets', 'tray.png');
  let image = nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) {
    image = nativeImage.createEmpty();
  } else {
    image = image.resize({ width: 16, height: 16 });
  }
  tray = new Tray(image);
  tray.setToolTip('AppFolder');
  tray.on('right-click', () => { if (!autoStartBusy) void refreshAutoStart(); });
  tray.on('click', () => {
    const first = store.folders()[0];
    if (first) toggleFolder(first.id);
  });
  rebuildTray();
}

/* --------------------------------------------------------------------- IPC */

function registerIpc() {
  const authorized = (channel, event) => {
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame) return false;
    const kind = channel.split(':')[0];
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || (kind === 'overview' ? win !== overviewWin : ![...folderWins.values()].includes(win))) return false;
    const url = new URL(frame.url);
    url.search = '';
    url.hash = '';
    const view = kind === 'folder' ? 'widget' : 'overview';
    return url.href === pathToFileURL(path.join(__dirname, '..', 'renderer', view, 'index.html')).href;
  };
  const handle = (channel, callback) => ipcMain.handle(channel, (event, ...args) => {
    if (!authorized(channel, event)) throw new Error('IPC sender rejected');
    return callback(event, ...args);
  });
  const on = (channel, callback) => ipcMain.on(channel, (event, ...args) => {
    if (authorized(channel, event)) callback(event, ...args);
  });

  handle('folder:init', (_e, folderId) => {
    const folder = store.get(folderId);
    return folder ? folderPayload(folder) : null;
  });

  handle('folder:open-overview', async (_e, folderId) => {
    await openOverview(folderId);
    return true; // 不要回传 BrowserWindow，无法结构化克隆
  });

  // 闭合态窗口不再需要壁纸：面板是真透明的，后面就是真实桌面
  handle('folder:env', () => ({
    devHover: /hover/.test(process.env.APPFOLDER_DEV || ''),
    margin: MARGIN
  }));

  handle('folder:launch', async (_e, folderId, itemId) => {
    const folder = store.get(folderId);
    if (!folder) return { ok: false };
    return launchItem(folder, itemId);
  });

  handle('folder:add-paths', async (_e, folderId, paths) => addPaths(folderId, paths));

  handle('folder:rename', (_e, folderId, name) => {
    const clean = String(name || '').trim().slice(0, 40);
    if (!clean) return false;
    store.update(folderId, { name: clean });
    broadcastFolders(store.get(folderId));
    rebuildTray();
    return true;
  });

  handle('folder:remove-item', (_e, folderId, itemId) => {
    store.removeItem(folderId, itemId);
    broadcastFolders(store.get(folderId));
    return true;
  });

  handle('folder:new', (_e, nearId) => {
    const created = nearId ? createFolderNear(nearId) : createFolderAtFreeSpot();
    if (!folderWins.has(created.id)) createFolderWindow(created);
    rebuildTray();
    return created.id;
  });

  handle('folder:delete', (_e, folderId) => {
    deleteFolder(folderId);
    rebuildTray();
    return store.folders().length;
  });

  on('folder:context-menu', (_e, folderId) => showFolderMenu(folderId));
  on('folder:item-menu', (_e, folderId, itemId) => showItemMenu(folderId, itemId, 'folder'));

  // ---- 手动拖动窗口（renderer 负责判断“点击”还是“拖动”）
  on('folder:drag-start', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    dragState.set(win.id, { origin: win.getBounds(), cursor: screen.getCursorScreenPoint() });
    if (process.env.APPFOLDER_DEV) console.log('[drag-start] focused=', win.isFocused());
  });

  on('folder:drag-move', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const st = win && dragState.get(win.id);
    if (!st) return;
    const p = screen.getCursorScreenPoint();
    const dx = p.x - st.cursor.x;
    const dy = p.y - st.cursor.y;
    win.setBounds({ x: st.origin.x + dx, y: st.origin.y + dy, width: st.origin.width, height: st.origin.height });
  });

  on('folder:drag-end', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    dragState.delete(win.id);
    const folderId = [...folderWins.entries()].find(([, w]) => w.id === win.id)?.[0];
    if (folderId) persistBounds(folderId, win);
  });

  on('folder:resize-start', (e, edge) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    resizeState.set(win.id, {
      edge: String(edge || 'se'),
      origin: win.getBounds(),
      cursor: screen.getCursorScreenPoint()
    });
  });

  on('folder:resize-move', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const st = win && resizeState.get(win.id);
    if (!st) return;
    const p = screen.getCursorScreenPoint();
    const dx = p.x - st.cursor.x;
    const dy = p.y - st.cursor.y;
    const o = st.origin;
    // 换算成玻璃面板（去掉四周留白）
    let px = o.x + MARGIN;
    let py = o.y + MARGIN;
    let pw = o.width - MARGIN * 2;
    let ph = o.height - MARGIN * 2;

    if (st.edge.includes('e')) pw = clamp(pw + dx, MIN_SIZE, MAX_SIZE);
    if (st.edge.includes('s')) ph = clamp(ph + dy, MIN_SIZE, MAX_SIZE);
    if (st.edge.includes('w')) {
      pw = clamp(pw - dx, MIN_SIZE, MAX_SIZE);
      px = o.x + MARGIN + (o.width - MARGIN * 2 - pw);
    }
    if (st.edge.includes('n')) {
      ph = clamp(ph - dy, MIN_SIZE, MAX_SIZE);
      py = o.y + MARGIN + (o.height - MARGIN * 2 - ph);
    }

    win.setBounds({
      x: Math.round(px - MARGIN),
      y: Math.round(py - MARGIN),
      width: Math.round(pw + MARGIN * 2),
      height: Math.round(ph + MARGIN * 2)
    });
  });

  on('folder:resize-end', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    resizeState.delete(win.id);
    const folderId = [...folderWins.entries()].find(([, w]) => w.id === win.id)?.[0];
    if (folderId) persistBounds(folderId, win);
    win.webContents.send('folder:layout');
  });

  // ---- 概览窗口
  handle('overview:launch', async (_e, itemId) => {
    const folder = store.get(overviewFolderId);
    if (!folder) return { ok: false };
    return launchItem(folder, itemId);
  });

  handle('overview:add-paths', async (_e, paths) => addPaths(overviewFolderId, paths));

  handle('overview:remove-item', (_e, itemId) => {
    store.removeItem(overviewFolderId, itemId);
    broadcastFolders(store.get(overviewFolderId));
    return true;
  });

  on('overview:item-menu', (_e, itemId) => showItemMenu(overviewFolderId, itemId, 'overview'));

  on('overview:show', () => {
    if (!overviewWin || overviewWin.isDestroyed()) return;
    overviewWin.show();
    overviewWin.focus();
    overviewWin.setAlwaysOnTop(true, 'screen-saver');
    overviewWin.moveTop();
  });

  on('overview:close', () => {
    if (overviewWin && !overviewWin.isDestroyed()) overviewWin.close();
  });

  on('overview:open-settings-dir', () => shell.openPath(app.getPath('userData')));
}

/* ------------------------------------------------- 把已有条目转成本地副本
   历史条目引用的是桌面/开始菜单里的 .lnk。启动时把它们复制一份到本地
   shortcuts 目录并改指向副本，这样以后删掉桌面图标也不影响。 */

async function snapshotShortcutItems() {
  if (!store) return;
  const shortcutsDir = path.join(app.getPath('userData'), 'shortcuts');
  const lowerDir = shortcutsDir.toLowerCase();
  const todo = [];

  for (const folder of store.folders()) {
    for (const item of folder.items) {
      if (!/\.(lnk|url|appref-ms)$/i.test(item.path || '')) continue;
      if (String(item.path).toLowerCase().startsWith(lowerDir)) continue; // 已经是副本
      try {
        if (!fs.existsSync(item.path)) continue;
      } catch {
        continue;
      }
      todo.push(item);
    }
  }
  if (todo.length === 0) return;

  const map = await resolveShortcuts(todo.map((i) => i.path));
  const moved = [];

  for (const item of todo) {
    const source = item.path;
    try {
      fs.mkdirSync(shortcutsDir, { recursive: true });
      const copy = path.join(shortcutsDir, item.id + path.extname(source).toLowerCase());
      fs.copyFileSync(source, copy);
      item.sourcePath = source;
      item.path = copy;
      const r = map.get(source);
      if (r) {
        item.target = r.target || null;
        item.args = r.args || '';
      }
      moved.push(item.name);
    } catch (err) {
      console.error('[snapshot] 失败:', item.name, err.message);
    }
  }

  if (moved.length) {
    store.save();
    console.log(`[snapshot] 已把 ${moved.length} 个快捷方式转成本地副本（桌面图标以后删了也不影响）`);
    for (const folder of store.folders()) broadcastFolders(folder);
  }
}
/* --------------------------------------------------------- 失效条目自愈
   旧版本存的是"桌面上那个 .lnk 的路径"，用户删掉桌面图标后就失效了。
   两步修：
     1) 回桌面 / 开始菜单按名字再找一份，复制进本地 shortcuts 目录；
     2) 还找不到的，去回收站里捞（内容仍在的话直接复制出来）。 */

async function repairBrokenItems() {
  if (!store) return;
  const shortcutsDir = path.join(app.getPath('userData'), 'shortcuts');
  const fixed = [];
  const pending = [];
  const index = buildShortcutIndex(app); // 只遍历一次开始菜单，所有条目复用

  for (const folder of store.folders()) {
    for (const item of folder.items) {
      const pathOk = (() => { try { return !!item.path && fs.existsSync(item.path); } catch { return false; } })();
      if (pathOk) continue;
      if (item.target && fs.existsSync(item.target)) continue; // 仍能靠 target 启动

      const hit = findShortcutByName(item.name, app, index);
      if (!hit) {
        pending.push({ id: item.id, name: item.name, item });
        continue;
      }

      try {
        fs.mkdirSync(shortcutsDir, { recursive: true });
        const copy = path.join(shortcutsDir, item.id + path.extname(hit).toLowerCase());
        fs.copyFileSync(hit, copy);
        const map = await resolveShortcuts([hit]);
        const r = map.get(hit);
        item.path = copy;
        item.sourcePath = hit;
        if (r) {
          item.target = r.target || null;
          item.args = r.args || '';
        }
        fixed.push(item.name);
      } catch (err) {
        console.error('[repair] 修复失败:', item.name, err.message);
        pending.push({ id: item.id, name: item.name, item });
      }
    }
  }

  // 第二步：回收站
  if (pending.length) {
    const restored = await restoreFromRecycleBin(
      pending.map((p) => ({ id: p.id, name: p.name })),
      shortcutsDir
    );
    const lnkPaths = [];
    for (const p of pending) {
      const rec = restored.get(p.id);
      if (!rec || !rec.ok) continue;
      p.item.path = rec.path;
      p.item.sourcePath = rec.original || null;
      if (/\.(lnk|url)$/i.test(rec.path)) lnkPaths.push(rec.path);
      fixed.push(p.item.name);
    }
    if (lnkPaths.length) {
      const info = await resolveShortcuts(lnkPaths);
      for (const p of pending) {
        const rec = restored.get(p.id);
        if (!rec || !rec.ok) continue;
        const r = info.get(rec.path);
        if (r) {
          p.item.target = r.target || null;
          p.item.args = r.args || '';
        }
      }
    }
  }

  if (fixed.length) {
    store.save();
    console.log(`[repair] 已修复 ${fixed.length} 个失效条目:`, fixed.join(', '));
    for (const folder of store.folders()) broadcastFolders(folder);
  }

  const stillLost = pending
    .filter((p) => {
      try { return !fs.existsSync(p.item.path) && !(p.item.target && fs.existsSync(p.item.target)); } catch { return true; }
    })
    .map((p) => p.name);
  if (stillLost.length) {
    console.log('[repair] 仍找不到（建议重新拖入）:', stillLost.join(', '));
  }
}

/* -------------------------------------------------------------- 开发期钩子 */

/**
 * 仅在设置环境变量 APPFOLDER_DEV 时生效，方便本地调试与截图：
 *   top      -> 文件夹窗口置顶（截屏用）
 *   seed     -> 用桌面快捷方式填充第一个文件夹
 *   overview -> 启动后自动打开概览
 */
function applyDevHooks() {
  const dev = String(process.env.APPFOLDER_DEV || '');
  if (!dev) return;

  if (dev.includes('top')) {
    for (const [, win] of folderWins) win.setAlwaysOnTop(true);
  }

  if (dev.includes('seed')) {
    const folder = store.folders()[0];
    if (folder && folder.items.length === 0) {
      const dirs = [
        path.join(app.getPath('desktop')),
        'C:\\Users\\Public\\Desktop'
      ];
      const paths = [];
      for (const dir of dirs) {
        try {
          for (const f of fs.readdirSync(dir)) {
            if (f.toLowerCase().endsWith('.lnk')) paths.push(path.join(dir, f));
          }
        } catch {}
      }
      if (paths.length) {
        addPaths(folder.id, paths.slice(0, 9)).catch((err) => console.error('[dev] seed 失败', err));
      }
    }
  }

  if (dev.includes('shot')) {
    const snap = async (name) => {
      try {
        const win = [...folderWins.values()][0];
        if (!win || win.isDestroyed()) return;
        const img = await win.capturePage();
        fs.writeFileSync(path.join(app.getPath('userData'), name), img.toPNG());
        console.log('[dev] shot saved', name);
      } catch (err) {
        console.error('[dev] shot failed', err.message);
      }
    };
    setTimeout(() => snap('shot.png'), 6000);
    setTimeout(() => snap('shot-hover.png'), 14000);
  }

  if (dev.includes('sort')) {
    setTimeout(() => {
      const first = store.folders()[0];
      if (first) changeSort(first.id, first.sort === 'manual' ? 'recent' : 'manual');
    }, 3000);
  }

  if (dev.includes('autostart')) {
    setTimeout(() => {
      const on = dev.includes('autostart-off') ? false : true;
      setAutoStart(on);
      console.log('[dev] autostart ->', on, '现在是', autoStartEnabled());
    }, 3000);
  }

  if (dev.includes('notepad')) {
    setTimeout(async () => {
      const err = await shell.openPath('C:\\Windows\\System32\\notepad.exe');
      console.log('[dev] openPath notepad err=', JSON.stringify(err));
    }, 3000);
  }

  if (dev.includes('overview')) {
    setTimeout(() => {
      const folder = store.folders()[0];
      if (folder) openOverview(folder.id);
    }, 1800);
  }
}

/* ------------------------------------------------------------------ 启动 */

const testProfile = process.env.APPFOLDER_TEST_PROFILE;
if (testProfile && path.isAbsolute(testProfile)) {
  fs.mkdirSync(testProfile, { recursive: true });
  app.setPath('userData', testProfile);
}
const IS_AUTOSTART = process.argv.includes('--autostart');
boot(`autostart=${IS_AUTOSTART}`);

if (!app.requestSingleInstanceLock()) {
  boot('singleInstanceLock DENIED -> quit（可能已有实例在运行）');
  app.quit();
} else {
  boot('singleInstanceLock OK');
  // 已经开着一个时，再双击一次 AppFolder.exe = 多开一个文件夹
  app.on('second-instance', (_event, argv) => {
    if (!store) return;
    // 开机自启重复触发（例如 Run 项 + 手动启动）时不要再开一个新文件夹
    if ((argv || []).includes('--autostart')) return;
    const created = createFolderAtFreeSpot();
    const win = folderWins.get(created.id);
    if (win && !win.isDestroyed()) {
      win.moveTop();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    boot('app ready');
    app.setAppUserModelId('com.appfolder.desktop');

    protocol.handle('appicon', (request) => {
      try {
        const url = new URL(request.url);
        const name = decodeURIComponent(url.hostname || url.pathname.replace(/^\//, ''));
        if (!/^[a-f0-9]{8,32}\.png$/.test(name)) return new Response('bad', { status: 400 });
        const file = path.join(app.getPath('userData'), 'icons', name);
        if (!fs.existsSync(file)) return new Response('not found', { status: 404 });
        return net.fetch(pathToFileURL(file).toString());
      } catch {
        return new Response('bad', { status: 400 });
      }
    });

    boot('before initStore');
    initStore();
    boot('after initStore');
    if (store.writeBlocked) {
      void dialog.showMessageBox({ type: 'error', title: 'AppFolder', message: '无法读取配置，已暂停保存',
        detail: '原配置未被覆盖。请备份或修复配置文件后再重启 AppFolder。\n' + app.getPath('userData') });
    } else if (store.recovering) {
      store.flush();
      boot('store: restored from backup');
    }
    registerIpc();
    // 维护性任务（扫描开始菜单 / 修复失效条目）延后到窗口显示之后，
    // 避免开机时和首帧渲染抢磁盘和 PowerShell。
    setTimeout(() => {
      snapshotShortcutItems()
        .catch((err) => boot('[snapshot] error: ' + err.message))
        .then(() => repairBrokenItems())
        .catch((err) => boot('[repair] error: ' + err.message));
    }, 2500);

    boot('creating windows: ' + store.folders().length);
    for (const folder of store.folders()) createFolderWindow(folder);
    boot('windows created');
    createTray();
    // 系统查询在子进程里进行，不阻塞首帧；定时重试只处理尚未钉好的窗口。
    void refreshAutoStart();

    // 多开快捷键：任何时候按 Ctrl+Alt+N 再加一个文件夹
    try {
      globalShortcut.register('Control+Alt+N', () => {
        if (store) createFolderAtFreeSpot();
      });
    } catch (err) {
      console.error('[shortcut] 注册失败:', err.message);
    }
    applyDevHooks();
    if (testProfile && process.argv.includes('--test-smoke')) {
      setTimeout(async () => {
        try {
          const [folder] = store.folders();
          const win = folderWins.get(folder.id);
          const payload = await win.webContents.executeJavaScript('window.api.init(' + JSON.stringify(folder.id) + ')');
          if (!win.isVisible() || !pinnedWindows.has(win) || !payload || payload.folder?.id !== folder.id) throw new Error('widget not ready');
          boot('smoke: visible, pinned, sandboxed preload IPC passed');
          app.isQuitting = true;
          app.quit();
        } catch (err) {
          boot('smoke failed: ' + err.message);
          app.exit(2);
        }
      }, 2500);
    }

    app.on('activate', () => {
      if (store.folders().length === 0) {
        const created = store.createFolder({ name: '常用应用', bounds: nextFolderBounds(0) });
        createFolderWindow(created);
      }
    });
  }).catch((err) => {
    boot('startup failed: ' + (err.stack || err));
    app.exit(1);
  });
}

app.on('window-all-closed', (e) => {
  // 托盘常驻
  e.preventDefault?.();
});

app.on('before-quit', () => {
  if (store) store.flush();
});

app.on('will-quit', () => {
  boot('will-quit');
  try { globalShortcut.unregisterAll(); } catch {}
  if (store) store.flush();
});
