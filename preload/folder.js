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
  dragEnd: () => ipcRenderer.send('folder:drag-end'),

  resizeStart: (edge) => ipcRenderer.send('folder:resize-start', edge),
  resizeMove: () => ipcRenderer.send('folder:resize-move'),
  resizeEnd: () => ipcRenderer.send('folder:resize-end'),

  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return null;
    }
  },

  onUpdated: (cb) => ipcRenderer.on('folder:updated', (_e, payload) => cb(payload)),
  onBeginRename: (cb) => ipcRenderer.on('folder:begin-rename', () => cb()),
  onLayout: (cb) => ipcRenderer.on('folder:layout', () => cb())
});
