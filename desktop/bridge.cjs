const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame && location.protocol === 'dsh-app:' && location.hostname === 'app') {
  contextBridge.exposeInMainWorld('dshGlassPilot', {
    available: () => ipcRenderer.invoke('dsh-glass-pilot:available'),
    focused: () => ipcRenderer.invoke('dsh-glass-pilot:focused'),
    onFocusChanged: (callback) => {
      ipcRenderer.on('dsh-glass-pilot:focus-changed', (_event, focused) => callback(focused === true));
    },
    updateGeometry: (frames, panes) => ipcRenderer.sendSync('dsh-glass-pilot:geometry', frames, panes),
    show: (frames, panes) => ipcRenderer.invoke('dsh-glass-pilot:show', frames, panes),
    setPluginTabs: (tabs) => ipcRenderer.sendSync('dsh-glass-pilot:plugin-tabs', tabs),
    onPluginTabSelected: (callback) => {
      ipcRenderer.on('dsh-glass-pilot:plugin-tab-selected', (_event, key, index) => callback(key, index));
    },
  });
}
