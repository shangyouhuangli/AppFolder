'use strict';

const app = window.api;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const els = {
  stage: document.getElementById('stage'),
  wall: document.getElementById('wall'),
  folderName: document.getElementById('folderName'),
  folderCount: document.getElementById('folderCount'),
  search: document.getElementById('search'),
  searchBox: document.getElementById('searchBox'),
  grid: document.getElementById('grid'),
  empty: document.getElementById('empty'),
  noresult: document.getElementById('noresult'),
  dots: document.getElementById('dots'),
  clock: document.getElementById('clock'),
  date: document.getElementById('date'),
  dropmask: document.getElementById('dropmask'),
  dropname: document.getElementById('dropname')
};

const state = {
  folder: { id: null, name: '文件夹' },
  items: [],
  wallpaper: null
};

const view = {
  cols: 8,
  rows: 3,
  capacity: 24,
  page: 0,
  pages: 1,
  selected: 0,
  filtered: [],
  closing: false
};

const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

/* --------------------------------------------------------------- 时钟/日期 */

function tickClock() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  els.clock.textContent = `${hh}:${mm}`;
  els.date.textContent = `${now.getMonth() + 1}月${now.getDate()}日 ${WEEK[now.getDay()]}`;
}

/* ------------------------------------------------------------------ 布局 */

function computeView() {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const availW = Math.min(W - 140, 1240);
  const availH = H - 78 - 76 - 16;
  const cols = clamp(Math.floor(availW / 130), 3, 10);
  const rows = clamp(Math.floor((availH + 6) / 140), 2, 7);
  view.cols = cols;
  view.rows = rows;
  view.capacity = cols * rows;
}

/* ------------------------------------------------------------------ 搜索 */

function fuzzyScore(text, query) {
  const t = String(text).toLowerCase();
  const q = String(query).toLowerCase();
  if (!q) return 0;
  let ti = 0;
  let score = 0;
  let streak = 0;
  for (const ch of q) {
    const idx = t.indexOf(ch, ti);
    if (idx === -1) return -1;
    streak = idx === ti ? streak + 1 : 1;
    score += 10 + streak * 5 - Math.min(idx - ti, 6);
    ti = idx + 1;
  }
  if (t.startsWith(q)) score += 60;
  return score;
}

function applyFilter() {
  const q = els.search.value.trim();
  if (!q) {
    view.filtered = [...state.items];
    return;
  }
  view.filtered = state.items
    .map((item) => ({ item, score: fuzzyScore(item.name, q) }))
    .filter((r) => r.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.item);
}

/* ------------------------------------------------------------------ 渲染 */

function hueFor(text) {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 360;
  return h;
}

function makeApp(item) {
  const btn = document.createElement('button');
  btn.className = 'app';
  btn.type = 'button';
  btn.dataset.id = item.id;
  if (item.missing) btn.classList.add('missing');

  const ico = document.createElement('span');
  ico.className = 'ico';
  if (item.iconUrl) {
    const img = document.createElement('img');
    img.src = item.iconUrl;
    img.alt = '';
    img.draggable = false;
    ico.appendChild(img);
  } else {
    const letter = document.createElement('span');
    letter.className = 'letter';
    letter.style.setProperty('--hue', hueFor(item.name));
    letter.textContent = (item.name || '?').trim().charAt(0).toUpperCase();
    ico.appendChild(letter);
  }

  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = item.name;

  btn.append(ico, label);
  return btn;
}

function render() {
  computeView();
  applyFilter();

  const total = view.filtered.length;
  view.pages = Math.max(1, Math.ceil(total / view.capacity));
  view.page = clamp(view.page, 0, view.pages - 1);
  if (view.selected >= total) view.selected = Math.max(0, total - 1);

  const start = view.page * view.capacity;
  const slice = view.filtered.slice(start, start + view.capacity);

  els.grid.replaceChildren();
  els.grid.style.setProperty('--cols', view.cols);

  slice.forEach((item, idx) => {
    const app = makeApp(item);
    app.style.animationDelay = `${Math.min(idx * 12, 160)}ms`;
    if (start + idx === view.selected) app.classList.add('selected');
    els.grid.appendChild(app);
  });

  const searching = els.search.value.trim().length > 0;
  els.empty.hidden = state.items.length > 0;
  els.noresult.hidden = !(state.items.length > 0 && total === 0 && searching);
  els.grid.hidden = total === 0;

  els.folderName.textContent = state.folder.name;
  els.folderCount.textContent = state.items.length ? `${state.items.length} 项` : '';
  els.search.placeholder = state.items.length
    ? `搜索 ${state.items.length} 个应用…`
    : '搜索…';
  els.dropname.textContent = state.folder.name;

  // 页码点
  els.dots.replaceChildren();
  if (view.pages > 1) {
    for (let i = 0; i < view.pages; i++) {
      const dot = document.createElement('span');
      dot.className = 'dot' + (i === view.page ? ' active' : '');
      dot.dataset.page = String(i);
      els.dots.appendChild(dot);
    }
  }
}

function ensureSelectionVisible() {
  const page = Math.floor(view.selected / view.capacity);
  if (page !== view.page) {
    view.page = page;
    render();
  } else {
    for (const app of els.grid.querySelectorAll('.app')) app.classList.remove('selected');
    const idx = view.selected - view.page * view.capacity;
    const el = els.grid.children[idx];
    if (el) el.classList.add('selected');
  }
}

/* ------------------------------------------------------------------ 动作 */

function launch(item) {
  if (!item) return;
  app.launch(item.id);
  setTimeout(close, 150);
}

function launchSelected() {
  launch(view.filtered[view.selected]);
}

function moveSelection(delta) {
  if (!view.filtered.length) return;
  view.selected = clamp(view.selected + delta, 0, view.filtered.length - 1);
  ensureSelectionVisible();
}

function close() {
  if (view.closing) return;
  view.closing = true;
  els.stage.classList.add('closing');
  setTimeout(() => app.close(), 130);
}

/* ------------------------------------------------------------------ 事件 */

els.search.addEventListener('input', () => {
  view.page = 0;
  view.selected = 0;
  render();
});

els.search.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    if (els.search.value) {
      els.search.value = '';
      view.selected = 0;
      view.page = 0;
      render();
    } else {
      close();
    }
  }
});

els.grid.addEventListener('click', (e) => {
  const app = e.target.closest('.app');
  if (!app) return;
  const item = state.items.find((i) => i.id === app.dataset.id);
  launch(item);
});

els.grid.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const app = e.target.closest('.app');
  if (app) app.itemMenu(app.dataset.id);
});

els.dots.addEventListener('click', (e) => {
  const dot = e.target.closest('.dot');
  if (!dot) return;
  view.page = Number(dot.dataset.page) || 0;
  view.selected = view.page * view.capacity;
  render();
});

document.addEventListener('click', (e) => {
  if (e.target.closest('.app, .search, .top, .bottom, .dropmask')) return;
  close();
});

window.addEventListener('contextmenu', (e) => {
  if (e.target.closest('.app')) return;
  e.preventDefault();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    close();
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    launchSelected();
    return;
  }
  const typing = document.activeElement === els.search && els.search.value.trim().length > 0;
  if (typing) return;

  if (e.key === 'ArrowRight') {
    e.preventDefault();
    moveSelection(1);
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    moveSelection(-1);
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    moveSelection(view.cols);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    moveSelection(-view.cols);
  } else if (e.key === 'PageDown') {
    e.preventDefault();
    view.page = clamp(view.page + 1, 0, view.pages - 1);
    view.selected = view.page * view.capacity;
    render();
  } else if (e.key === 'PageUp') {
    e.preventDefault();
    view.page = clamp(view.page - 1, 0, view.pages - 1);
    view.selected = view.page * view.capacity;
    render();
  }
});

// 拖入
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  els.dropmask.classList.add('show');
});

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  els.dropmask.classList.add('show');
});

window.addEventListener('dragleave', (e) => {
  if (e.relatedTarget) return;
  els.dropmask.classList.remove('show');
});

window.addEventListener('drop', async (e) => {
  e.preventDefault();
  e.stopPropagation();
  els.dropmask.classList.remove('show');
  const files = [...(e.dataTransfer?.files || [])];
  const paths = files.map((f) => app.pathForFile(f)).filter(Boolean);
  if (paths.length) {
    await app.addPaths(paths);
    els.search.focus();
  }
});

let resizeRaf = 0;
window.addEventListener('resize', () => {
  if (resizeRaf) cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0;
    render();
  });
});

/* ------------------------------------------------------------- 主进程事件 */

app.onBootstrap((payload) => {
  if (!payload) return;
  state.folder = payload.folder;
  state.items = payload.items || [];
  state.wallpaper = payload.wallpaper;

  if (payload.wallpaper) els.wall.style.backgroundImage = `url("${payload.wallpaper}")`;

  tickClock();
  setInterval(tickClock, 15000);

  view.page = 0;
  view.selected = 0;
  render();

  requestAnimationFrame(() => {
    els.stage.classList.add('ready');
    app.show();
    setTimeout(() => els.search.focus(), 40);
  });
});

app.onUpdated((payload) => {
  if (!payload || !payload.folder) return;
  state.folder = payload.folder;
  state.items = payload.items || [];
  render();
});
