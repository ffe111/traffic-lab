'use strict';

const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('traffic', {
  state: () => ipcRenderer.invoke('studio:state'),
  photo: () => ipcRenderer.invoke('studio:photo'),
  record: () => ipcRenderer.invoke('studio:record'),
  stop: id => ipcRenderer.invoke('studio:stop', id),
  reload: () => ipcRenderer.invoke('studio:reload'),
  setMode: mode => ipcRenderer.invoke('studio:mode', mode),
  openRecent: (id, synthetic) => ipcRenderer.invoke('studio:open', id, synthetic),
  selectClip: (id, synthetic, selected) => ipcRenderer.invoke('studio:select', id, synthetic, selected),
  openFolder: synthetic => ipcRenderer.invoke('studio:folder', synthetic),
  onState: cb => ipcRenderer.on('studio:update', (_event, data) => cb(data)),
});
