'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  launch: (itemId) => ipcRenderer.invoke('overview:launch', itemId),
  addPaths: (paths) => ipcRenderer.invoke('overview:add-paths', paths),
  removeItem: (itemId) => ipcRenderer.invoke('overview:remove-item', itemId),
  itemMenu: (itemId) => ipcRenderer.send('overview:item-menu', itemId),
  show: () => ipcRenderer.send('overview:show'),
  close: () => ipcRenderer.send('overview:close'),
  openSettingsDir: () => ipcRenderer.send('overview:open-settings-dir'),

  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return null;
    }
  },

  onBootstrap: (cb) => ipcRenderer.on('overview:bootstrap', (_e, payload) => cb(payload)),
  onUpdated: (cb) => ipcRenderer.on('overview:updated', (_e, payload) => cb(payload))
});
