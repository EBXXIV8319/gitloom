const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('gitloom', {
  request: payload => ipcRenderer.invoke('repository', payload)
})
