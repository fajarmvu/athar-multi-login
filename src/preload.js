const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('athar', {
  listAccounts: () => ipcRenderer.invoke('accounts:list'),
  addAccount: (data) => ipcRenderer.invoke('accounts:add', data),
  updateAccount: (data) => ipcRenderer.invoke('accounts:update', data),
  deleteAccount: (id) => ipcRenderer.invoke('accounts:delete', id),
  openTab: (id) => ipcRenderer.invoke('tab:open', id),
  closeTab: (id) => ipcRenderer.invoke('tab:close', id),
  activateTab: (id) => ipcRenderer.invoke('tab:activate', id),
  back: () => ipcRenderer.invoke('nav:back'),
  forward: () => ipcRenderer.invoke('nav:forward'),
  reload: () => ipcRenderer.invoke('nav:reload'),
  go: (url) => ipcRenderer.invoke('nav:go', url),
  setBounds: (bounds) => ipcRenderer.send('layout:bounds', bounds),
  systemDark: () => ipcRenderer.invoke('theme:system'),
  onTabState: (fn) => ipcRenderer.on('tab:state', (_e, state) => fn(state)),
  onSystemTheme: (fn) => ipcRenderer.on('theme:system', (_e, dark) => fn(dark))
});
