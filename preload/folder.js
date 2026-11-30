'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  init: (id) => ipcRenderer.invoke('folder:init', id),
  env: () => ipcRenderer.invoke('folder:env'),
  openOverview: (id) => ipcRenderer.invoke('folder:open-overview', id),
  launch: (id, itemId) => ipcRenderer.invoke('folder:launch', id, itemId),
  addPaths: (id, paths) => ipcRenderer.invoke('folder:add-paths', id, paths),
  rename: (id, name) => ipcRenderer.invoke('folder:rename', id, name),
  removeItem: (id, itemId) => ipcRenderer.invoke('folder:remove-item', id, itemId),
  newFolder: (id) => ipcRenderer.invoke('folder:new', id),
  deleteFolder: (id) => ipcRenderer.invoke('folder:delete', id),

  contextMenu: (id) => ipcRenderer.send('folder:context-menu', id),
  itemMenu: (id, itemId) => ipcRenderer.send('folder:item-menu', id, itemId),

  dragStart: () => ipcRenderer.send('folder:drag-start'),
  dragMove: () => ipcRenderer.send('folder:drag-move'),
  dragEnd: (commit) => ipcRenderer.send('folder:drag-end', commit),

  resizeStart: (edge) => ipcRenderer.send('folder:resize-start', edge),
  resizeMove: () => ipcRenderer.send('folder:resize-move'),
  resizeEnd: () => ipcRenderer.send('folder:resize-end'),

  enterEdit: (grab) => ipcRenderer.invoke('folder:enter-edit', grab),
  onEditState: cb => ipcRenderer.on('folder:edit-state', (_e, value) => cb(value)),
  toggleEdit: () => ipcRenderer.invoke('folder:toggle-edit'),
  undo: () => ipcRenderer.invoke('folder:undo'),
  removeSelection: (ids) => ipcRenderer.invoke('folder:remove-selection', ids),
  beginItemDrag: (ids) => ipcRenderer.send('folder:drag-item', ids),
  endItemDrag: dropEffect => ipcRenderer.send('folder:cancel-item-drag', dropEffect),
  dropItem: (options) => ipcRenderer.invoke('folder:drop-item', options),

  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return null;
    }
  },

  onCollision: cb => ipcRenderer.on('folder:collision', () => cb()),
  onAligned: cb => ipcRenderer.on('folder:aligned', (_e, value) => cb(value)),
  onUpdated: (cb) => ipcRenderer.on('folder:updated', (_e, payload) => cb(payload)),
  onBeginRename: (cb) => ipcRenderer.on('folder:begin-rename', () => cb()),
  onLayout: (cb) => ipcRenderer.on('folder:layout', () => cb())
});
