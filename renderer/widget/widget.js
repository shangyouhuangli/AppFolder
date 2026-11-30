'use strict';

const app = window.api;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const params = new URLSearchParams(location.search);
const folderId = params.get('id');

const els = {
  folder: document.getElementById('folder'),
  grid: document.getElementById('grid'),
  badge: document.getElementById('badge'),
  name: document.getElementById('name'),
  count: document.getElementById('count'),
  empty: document.getElementById('empty'),
  dropmask: document.getElementById('dropmask'),
  rename: document.getElementById('rename'),
  tooltip: document.getElementById('tooltip')
};

// 闭合态使用与桌面图标一致的 48px 图标尺寸；窗口尺寸只决定"能露出几个"
const sizes = { compact: [36, 9], standard: [48, 14], large: [64, 16] };
let ICON = 48, GAP = 14;

const M = 14;        // 与主进程 MARGIN 一致：窗口四周的透明留白
const TOP = 48;      // 玻璃面板顶部留给标题/高光的空间

let data = { folder: { id: folderId, name: '文件夹' }, items: [] };
let metrics = { cols: 4, rows: 3 };
let press = null;
let resizing = false;
let renameMode = false;
const holdRing = document.getElementById('hold-ring');
let leftHold = null;
let consumeHoldClick = false;
const HOLD_MS = 1000;
const arc = holdRing.querySelector('.progress');
const ringLength = 2 * Math.PI * 16;
arc.setAttribute('stroke-dasharray', String(ringLength));
function finishLeftHold() {
  if (!leftHold) return;
  clearTimeout(leftHold.timer);
  cancelAnimationFrame(leftHold.raf);
  holdRing.setAttribute('hidden', '');
  leftHold = null;
}
function drawHold(started) {
  const progress = Math.min(1, (performance.now() - started) / HOLD_MS);
  arc.setAttribute('stroke-dashoffset', String(ringLength * (0.97 - progress * 0.97)));
}
els.folder.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  consumeHoldClick = false;
  if (renameMode || !data.folder.locked || data.folder.editing || e.target.closest('.rename, .grip')) return;
  finishLeftHold();
  const { clientX:x, clientY:y, pointerId:id, screenX, screenY } = e;
  const original = e.target.closest('.cell') || e.target;
  try { original.setPointerCapture(id); } catch {}
  holdRing.style.left = x + 'px';
  holdRing.style.top = y + 'px';
  holdRing.removeAttribute('hidden');
  const started = performance.now();
  drawHold(started);
  const hold = { x, y, id, screenX, screenY };
  hold.timer = setTimeout(() => {
    if (leftHold !== hold) return;
    consumeHoldClick = true;
    // Retarget before the edit-state message can replace the pressed icon DOM.
    try { els.folder.setPointerCapture(id); } catch {}
    press = { x: hold.screenX, y: hold.screenY, moved: false, id };
    els.folder.classList.add('drag-ready');
    void app.enterEdit(true);
    finishLeftHold();
  }, HOLD_MS);
  function frame() {
    if (leftHold !== hold) return;
    drawHold(started);
    hold.raf = requestAnimationFrame(frame);
  }
  leftHold = hold;
  hold.raf = requestAnimationFrame(frame);
});
window.addEventListener('pointermove', e => {
  if (!leftHold || e.pointerId !== leftHold.id) return;
  if (Math.hypot(e.clientX - leftHold.x, e.clientY - leftHold.y) > 7 || !(e.buttons & 1)) {
    finishLeftHold();
    return;
  }
  leftHold.screenX = e.screenX;
  leftHold.screenY = e.screenY;
  holdRing.style.left = e.clientX + 'px';
  holdRing.style.top = e.clientY + 'px';
});
window.addEventListener('pointerup', e => { if (e.button === 0) finishLeftHold(); });
window.addEventListener('pointercancel', finishLeftHold);
window.addEventListener('blur', finishLeftHold);
window.addEventListener('click', e => {
  if (!consumeHoldClick) return;
  consumeHoldClick = false;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

/* --------------------------------------------------------------- 布局计算 */

function computeMetrics() {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const cols = Math.max(1, Math.floor((W - M * 2 + GAP) / (ICON + GAP)));
  const rows = Math.max(1, Math.floor((H - TOP - M + GAP) / (ICON + GAP)));
  metrics = { cols, rows };
  return metrics;
}

/* ------------------------------------------------------------------- 渲染 */

function hueFor(text) {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 360;
  return h;
}

function makeCell(item) {
  const btn = document.createElement('button');
  btn.className = 'cell';
  btn.dataset.id = item.id;
  btn.type = 'button';
  btn.ariaLabel = item.name;
  btn.draggable = Boolean(data.folder.editing);
  btn.classList.toggle('pinned', item.pinned);
  if (item.missing) btn.classList.add('missing');

  if (item.iconUrl) {
    const img = document.createElement('img');
    img.src = item.iconUrl;
    img.alt = '';
    img.draggable = false;
    btn.appendChild(img);
  } else {
    const span = document.createElement('span');
    span.className = 'letter';
    span.style.setProperty('--hue', hueFor(item.name));
    span.textContent = (item.name || '?').trim().charAt(0).toUpperCase();
    btn.appendChild(span);
  }
  return btn;
}

function render() {
  if (renameMode) return;

  [ICON, GAP] = sizes[data.folder.style] || sizes.standard;
  els.folder.classList.toggle('editing', !!data.folder.editing);
  els.folder.classList.toggle('temporary-edit', !!data.folder.temporaryEdit);
  els.folder.dataset.opacity = data.folder.opacity || 'standard';
  els.folder.classList.toggle('always-title', data.folder.showTitle !== false);
  els.badge.hidden = data.folder.showTitle === false;
  els.folder.style.setProperty('--accent', data.folder.accent || '#9bb6fa');
  document.getElementById('edit-tag').hidden = !data.folder.temporaryEdit;
  const { cols, rows } = computeMetrics();
  const capacity = Math.max(1, cols * rows);
  const original = data.items || [];
  const items = data.folder.temporaryEdit ? original : [...original.filter(i => i.pinned), ...original.filter(i => !i.pinned)];

  els.grid.style.setProperty('--cols', cols);
  els.grid.style.setProperty('--cell', ICON + 'px');
  els.grid.style.setProperty('--gap', GAP + 'px');
  els.grid.replaceChildren();

  const overflow = items.length > capacity;
  const shown = overflow ? Math.max(0, capacity === 1 && items[0]?.pinned ? 1 : capacity - 1) : Math.min(items.length, capacity);

  for (let i = 0; i < shown; i++) els.grid.appendChild(makeCell(items[i]));

  if (overflow && shown < capacity) {
    const btn = document.createElement('button');
    btn.className = 'cell overflow';
    btn.type = 'button';
    btn.dataset.overflow = '1';
    btn.textContent = '+' + (items.length - shown);
    els.grid.appendChild(btn);
  }

  els.name.textContent = data.folder.name || '文件夹';
  els.count.textContent = items.length ? `${items.length}` : '';
  els.empty.hidden = items.length > 0;

  console.log(
    'layout', `${innerWidth}x${innerHeight}`,
    'cols=' + cols, 'rows=' + metrics.rows,
    'cap=' + capacity, 'shown=' + shown, 'total=' + items.length
  );
}

/* ------------------------------------------------------------------- 提示 */

function showTooltip(text, cell) {
  const rect = cell.getBoundingClientRect();
  const x = clamp(rect.left + rect.width / 2, 64, window.innerWidth - 64);
  const below = rect.bottom + 30 < window.innerHeight;
  els.tooltip.textContent = text;
  els.tooltip.style.left = `${x}px`;
  els.tooltip.style.top = below ? `${rect.bottom + 6}px` : `${rect.top - 26}px`;
  els.tooltip.hidden = false;
}

function hideTooltip() {
  els.tooltip.hidden = true;
}

/* ----------------------------------------------------------------- 重命名 */

function beginRename() {
  renameMode = true;
  els.rename.hidden = false;
  els.rename.value = data.folder.name || '';
  els.rename.focus();
  els.rename.select();
}

function endRename(commit) {
  if (!renameMode) return;
  renameMode = false;
  els.rename.hidden = true;
  const value = els.rename.value.trim();
  if (commit && value && value !== data.folder.name) {
    app.rename(folderId, value);
  }
}

/* ------------------------------------------------------------------- 交互 */

function openOverview() {
  hideTooltip();
  app.openOverview(folderId);
}

els.folder.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !data.folder.editing) return;
  if (e.target.closest('.grip, .cell, .rename')) return;
  if (renameMode) return;

  press = { x: e.screenX, y: e.screenY, moved: false, id: e.pointerId };
  try {
    els.folder.setPointerCapture(e.pointerId);
  } catch {}
  app.dragStart();
});

window.addEventListener('pointermove', (e) => {
  if (!press || e.pointerId !== press.id || !(e.buttons & 1)) return;
  if (!press.moved) {
    if (Math.hypot(e.screenX - press.x, e.screenY - press.y) < 4) return;
    press.moved = true;
    consumeHoldClick = true;
    els.folder.classList.add('dragging');
  }
  if (press.raf) return;
  const moving = press;
  press.raf = requestAnimationFrame(() => { if (press === moving) { press.raf = 0; app.dragMove(); } });
});

window.addEventListener('pointerup', e => {
  if (!press || e.pointerId !== press.id || e.button !== 0) return;
  const moved = press.moved;
  cancelAnimationFrame(press.raf);
  press = null;
  els.folder.classList.remove('dragging', 'drag-ready');
  app.dragEnd(moved);
});

// 用 click 作为"打开概览"的触发：即使 pointerup 因为窗口激活而丢失，浏览器仍会补发 click
els.folder.addEventListener('click', (e) => {
  if (e.target.closest('.grip, .cell, .rename')) return;
  if (renameMode || recentlyDragged()) return;
  openOverview();
});

window.addEventListener('pointercancel', () => {
  if (!press) return;
  press = null;
  els.folder.classList.remove('dragging', 'drag-ready');
  app.dragEnd(false);
});

els.grid.addEventListener('click', (e) => {
  const cell = e.target.closest('.cell');
  if (!cell) return;
  if (cell.dataset.overflow) {
    openOverview();
    return;
  }
  const id = cell.dataset.id;
  if (!id || data.folder.temporaryEdit || recentlyDragged()) return;
  cell.classList.add('pop');
  setTimeout(() => cell.classList.remove('pop'), 340);
  app.launch(folderId, id).then((r) => {
    if (r && !r.ok) console.error('launch failed:', r.error);
  });
});

els.grid.addEventListener('mouseover', (e) => {
  const cell = e.target.closest('.cell');
  if (!cell || !cell.dataset.id) return hideTooltip();
  const item = data.items.find((i) => i.id === cell.dataset.id);
  if (item) showTooltip(item.name, cell);
});

els.grid.addEventListener('mouseleave', hideTooltip);

window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  hideTooltip();
  const cell = (document.elementFromPoint(e.clientX, e.clientY) || e.target).closest('.cell');
  if (cell && cell.dataset.id) app.itemMenu(folderId, cell.dataset.id);
  else app.contextMenu(folderId);
});

// 重命名输入框
els.rename.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    endRename(true);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    endRename(false);
  }
});
els.rename.addEventListener('blur', () => endRename(true));
els.rename.addEventListener('pointerdown', (e) => e.stopPropagation());

// 拖拽文件进来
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
  if (paths.length) await app.addPaths(folderId, paths);
});

// 缩放把手
for (const grip of document.querySelectorAll('.grip')) {
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !data.folder.editing) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      grip.setPointerCapture(e.pointerId);
    } catch {}
    resizing = true;
    hideTooltip();
    app.resizeStart(grip.dataset.edge);
  });

  grip.addEventListener('pointermove', () => {
    if (resizing) app.resizeMove();
  });

  const endResize = () => {
    if (!resizing) return;
    resizing = false;
    app.resizeEnd();
  };
  grip.addEventListener('pointerup', endResize);
  grip.addEventListener('pointercancel', endResize);
}

/* --------------------------------------------------------------- 主进程事件 */

const recentlyDragged = window.installItemDrag({ grid: els.grid, selector: '.cell',
  canDrag: () => data.folder.editing, getIds: id => [id], api: app });
window.addEventListener('keydown', e => {
  if (renameMode || e.defaultPrevented) return;
  if (e.key === 'Escape' && data.folder.temporaryEdit) app.toggleEdit();
  if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); app.undo(); }
});
app.onUpdated((payload) => {
  if (!payload || !payload.folder || payload.folder.id !== folderId) return;
  data = payload;
  render();
});

app.onBeginRename(beginRename);
app.onEditState(state => {
  Object.assign(data.folder, state);
  render();
});
app.onAligned(guides => {
  for (const [axis, prop] of [['x','left'],['y','top']]) {
    const line = document.getElementById('align-' + axis);
    const value = guides?.[axis];
    line.hidden = value == null;
    if (value != null) line.style[prop] = value + 'px';
  }
});
app.onCollision(() => {
  const glass = document.getElementById('glass');
  glass.animate([
    { outline: '2px solid #ffc674', outlineOffset: '-2px', filter: 'brightness(1.25)', transform: 'scale(.985)' },
    { outline: '1px solid transparent', filter: 'brightness(1)', transform: 'scale(1)' }
  ], {duration:220,easing:'ease-out'});
});

app.onLayout(() => render());

let resizeRaf = 0;
window.addEventListener('resize', () => {
  if (resizeRaf) cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0;
    render();
  });
});

app.env().then((env) => {
  if (!env) return;
  if (env.devHover) setTimeout(() => els.folder.classList.add('is-hover'), 9000);
});

app.init(folderId).then((payload) => {
  if (!payload) return;
  data = payload;
  render();
});
