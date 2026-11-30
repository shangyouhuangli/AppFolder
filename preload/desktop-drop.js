'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktopDrop', {
  commit: () => ipcRenderer.send('desktop-drop:commit')
});
