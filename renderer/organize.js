/* Shared, renderer-only drag feedback. All mutations are validated by the main process. */
'use strict';
window.installItemDrag = function ({ grid, selector, canDrag, getIds, api, notice }) {
  const type = 'application/x-appfolder-items';
  let marker;
  let dragEnded = 0;
  function clear() {
    marker?.classList.remove('insert-before', 'insert-after');
    marker = null;
    document.body.classList.remove('internal-drop');
  }
  function internal(e) { return Array.from(e.dataTransfer?.types || []).includes(type); }
  function findSpot(e) {
    const cell = e.target.closest(selector + '[data-id]');
    const r = cell?.getBoundingClientRect();
    return { cell, after: !!r && e.clientX >= r.left + r.width / 2 };
  }
  grid.addEventListener('dragstart', e => {
    const cell = e.target.closest(selector + '[data-id]');
    if (!cell || !canDrag() || !e.dataTransfer) { e.preventDefault(); return; }
    e.dataTransfer.setData(type, 'appfolder');
    e.dataTransfer.effectAllowed = 'copyMove';
    api.beginItemDrag(getIds(cell.dataset.id));
    dragEnded = Date.now();
  });
  window.addEventListener('dragend', e => {
    clear();
    dragEnded = Date.now();
    api.endItemDrag(e.dataTransfer?.dropEffect);
  }, true);
  for (const name of ['dragenter', 'dragover']) window.addEventListener(name, e => {
    if (!internal(e)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    clear();
    document.body.classList.add('internal-drop');
    const { cell, after } = findSpot(e);
    marker = cell;
    marker?.classList.add(after ? 'insert-after' : 'insert-before');
    e.dataTransfer.dropEffect = e.ctrlKey ? 'copy' : 'move';
  }, true);
  window.addEventListener('dragleave', e => {
    if (!internal(e) || e.relatedTarget) return;
    e.stopImmediatePropagation(); clear();
  }, true);
  window.addEventListener('drop', async e => {
    if (!internal(e)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const { cell, after } = findSpot(e);
    clear();
    dragEnded = Date.now();
    try {
      const ok = await api.dropItem({ anchor: cell?.dataset.id, after, copy: e.ctrlKey });
      if (notice) notice(ok ? '已整理 · Ctrl+Z 撤销' : '没有可移动的项目');
    } catch { notice?.('整理未完成'); }
  }, true);
  return () => Date.now() - dragEnded < 220;
};
