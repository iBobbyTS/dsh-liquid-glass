const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame && location.protocol === 'dsh-app:' && location.hostname === 'app') {
  contextBridge.exposeInMainWorld('dshGlassPilot', {
    available: () => ipcRenderer.invoke('dsh-glass-pilot:available'),
    focused: () => ipcRenderer.invoke('dsh-glass-pilot:focused'),
    onFocusChanged: (callback) => {
      ipcRenderer.on('dsh-glass-pilot:focus-changed', (_event, focused) => callback(focused === true));
    },
    updateGeometry: (frames, panes) => ipcRenderer.sendSync('dsh-glass-pilot:geometry', frames, panes),
    hideGlass: () => ipcRenderer.invoke('dsh-glass-pilot:hide-glass'),
    show: (frames, panes) => ipcRenderer.invoke('dsh-glass-pilot:show', frames, panes),
  });
}
