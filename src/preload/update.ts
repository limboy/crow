import { contextBridge, ipcRenderer } from 'electron'
import type { UpdateApi, UpdateState } from '@shared/types'

// All the update window can do. It has none of the document API: what it shows
// comes from the network.
const updateApi: UpdateApi = {
  get: () => ipcRenderer.invoke('update:get'),
  onState: (callback) => {
    const listener = (_e: unknown, state: UpdateState): void => callback(state)
    ipcRenderer.on('update:state', listener)
    return () => {
      ipcRenderer.removeListener('update:state', listener)
    }
  },
  install: () => ipcRenderer.invoke('update:install'),
  skip: () => ipcRenderer.invoke('update:skip'),
  retry: () => ipcRenderer.invoke('update:retry'),
  close: () => ipcRenderer.invoke('update:close')
}

contextBridge.exposeInMainWorld('updateApi', updateApi)
