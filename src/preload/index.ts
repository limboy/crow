import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  Api,
  ConfirmDialogOptions,
  ContextMenuItem,
  MenuCommand,
  MenuState,
  Project
} from '@shared/types'

// Resolve OS drop paths in the preload's own world during capture phase, before
// File objects cross the contextBridge (where webUtils.getPathForFile can fail
// to recognize proxied Files from renderer drop events).
let lastDroppedPaths: string[] = []
let clearDroppedTimer: ReturnType<typeof setTimeout> | undefined

window.addEventListener(
  'drop',
  (e) => {
    clearTimeout(clearDroppedTimer)
    const files = e.dataTransfer?.files
    if (!files || files.length === 0) {
      lastDroppedPaths = []
      return
    }
    lastDroppedPaths = Array.from(files)
      .map((file) => {
        try {
          return webUtils.getPathForFile(file)
        } catch {
          return ''
        }
      })
      .filter(Boolean)
    clearDroppedTimer = setTimeout(() => {
      lastDroppedPaths = []
    }, 0)
  },
  true
)

const api: Api = {
  showContextMenu: (items: ContextMenuItem[], at?: { x: number; y: number }) =>
    ipcRenderer.invoke('menu:popup', items, at),
  setMenuState: (state: MenuState) => ipcRenderer.send('menu:state', state),
  onMenuCommand: (callback: (command: MenuCommand) => void) => {
    const listener = (_e: unknown, command: MenuCommand): void => callback(command)
    ipcRenderer.on('menu:command', listener)
    return () => {
      ipcRenderer.removeListener('menu:command', listener)
    }
  },
  onMenuSelectView: (callback: (viewId: string) => void) => {
    const listener = (_e: unknown, viewId: string): void => callback(viewId)
    ipcRenderer.on('menu:selectView', listener)
    return () => {
      ipcRenderer.removeListener('menu:selectView', listener)
    }
  },
  showConfirmDialog: (options: ConfirmDialogOptions) => ipcRenderer.invoke('dialog:confirm', options),
  newDocument: () => ipcRenderer.invoke('documents:new'),
  openDocument: (path?: string) => ipcRenderer.invoke('documents:open', path),
  switchDocument: (path: string) => ipcRenderer.invoke('documents:switch', path),
  getDocumentPath: (id: string) => ipcRenderer.invoke('documents:path', id),
  showDocumentPathMenu: () => ipcRenderer.invoke('documents:pathMenu'),
  getRecentDocuments: () => ipcRenderer.invoke('documents:recent'),
  getDocumentSummary: (path: string) => ipcRenderer.invoke('documents:summary', path),
  removeRecentDocument: (path: string) => ipcRenderer.invoke('documents:forgetRecent', path),
  onRecentDocumentsChanged: (callback: () => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('documents:recentChanged', listener)
    return () => {
      ipcRenderer.removeListener('documents:recentChanged', listener)
    }
  },
  revealDocument: (path: string) => ipcRenderer.invoke('documents:reveal', path),
  getWorkspace: () => ipcRenderer.invoke('workspace:get'),
  dropWorkspacePaths: (paths: string[]) => ipcRenderer.invoke('workspace:dropPaths', paths),
  pickWorkspaceFolder: () => ipcRenderer.invoke('workspace:pickFolder'),
  pickWorkspaceDocument: () => ipcRenderer.invoke('workspace:pickDocument'),
  removeWorkspaceItem: (path: string) => ipcRenderer.invoke('workspace:remove', path),
  renameWorkspaceItem: (path: string, newName: string) =>
    ipcRenderer.invoke('workspace:rename', path, newName),
  trashWorkspaceDocument: (path: string) => ipcRenderer.invoke('workspace:trashDocument', path),
  revealWorkspaceItem: (path: string) => ipcRenderer.invoke('workspace:reveal', path),
  newDocumentInFolder: (folderPath: string) =>
    ipcRenderer.invoke('workspace:newDocumentInFolder', folderPath),
  onWorkspaceChanged: (callback: () => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('workspace:changed', listener)
    return () => {
      ipcRenderer.removeListener('workspace:changed', listener)
    }
  },
  getDroppedFilePaths: (files?: File[]) => {
    if (lastDroppedPaths.length > 0) return [...lastDroppedPaths]
    if (!files || files.length === 0) return []
    return files
      .map((file) => {
        try {
          return webUtils.getPathForFile(file)
        } catch {
          return ''
        }
      })
      .filter(Boolean)
  },
  getProject: (id: string) => ipcRenderer.invoke('projects:get', id),
  saveProject: (project: Project) => ipcRenderer.invoke('projects:save', project),
  onFlushRequest: (callback: () => Promise<string | null>) => {
    const listener = (_e: unknown, token: number): void => {
      // Answered whatever happens, so the main process never waits out its timeout.
      void callback()
        .catch((err) => (err instanceof Error ? err.message : String(err)))
        .then((error) => ipcRenderer.send('document:flushed', token, error))
    }
    ipcRenderer.on('document:flush', listener)
    return () => {
      ipcRenderer.removeListener('document:flush', listener)
    }
  },
  onDocumentRenamed: (callback: (name: string) => void) => {
    const listener = (_e: unknown, name: string): void => callback(name)
    ipcRenderer.on('document:renamed', listener)
    return () => {
      ipcRenderer.removeListener('document:renamed', listener)
    }
  },
  onDocumentPathChanged: (callback: (path: string) => void) => {
    const listener = (_e: unknown, path: string): void => callback(path)
    ipcRenderer.on('document:pathChanged', listener)
    return () => {
      ipcRenderer.removeListener('document:pathChanged', listener)
    }
  },
  getLegacyProjectCount: () => ipcRenderer.invoke('legacy:count'),
  exportLegacyProjects: () => ipcRenderer.invoke('legacy:export'),
  exportCsv: (suggestedName: string, content: string) =>
    ipcRenderer.invoke('csv:export', suggestedName, content),
  importCsv: () => ipcRenderer.invoke('csv:import'),
  pickImage: (projectId: string) => ipcRenderer.invoke('images:pick', projectId),
  pickAudio: (projectId: string) => ipcRenderer.invoke('audio:pick', projectId),
  pickVideo: (projectId: string) => ipcRenderer.invoke('video:pick', projectId),
  saveImageAs: (url: string) => ipcRenderer.invoke('images:saveAs', url),
  saveAudioAs: (url: string) => ipcRenderer.invoke('audio:saveAs', url),
  saveVideoAs: (url: string) => ipcRenderer.invoke('video:saveAs', url),
  pickAttachments: (projectId: string) => ipcRenderer.invoke('attachments:pick', projectId),
  importImageData: (projectId: string, name: string, data: ArrayBuffer) =>
    ipcRenderer.invoke('images:importData', projectId, name, data),
  importAudioData: (projectId: string, name: string, data: ArrayBuffer) =>
    ipcRenderer.invoke('audio:importData', projectId, name, data),
  importVideoData: (projectId: string, name: string, data: ArrayBuffer) =>
    ipcRenderer.invoke('video:importData', projectId, name, data),
  importAttachmentData: (projectId: string, name: string, data: ArrayBuffer) =>
    ipcRenderer.invoke('attachments:importData', projectId, name, data),
  openAttachment: (url: string, name?: string) =>
    ipcRenderer.invoke('attachments:open', url, name),
  openVideo: (url: string) => ipcRenderer.invoke('video:open', url),
  saveAttachmentAs: (url: string, name: string) =>
    ipcRenderer.invoke('attachments:saveAs', url, name),
  onProjectsChanged: (callback: () => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('projects:changed', listener)
    return () => {
      ipcRenderer.removeListener('projects:changed', listener)
    }
  },
  getUpdateStatus: () => ipcRenderer.invoke('updater:status'),
  showUpdate: () => ipcRenderer.invoke('updater:show'),
  onUpdateReady: (callback: (version: string | null) => void) => {
    const listener = (_e: unknown, version: string | null): void => callback(version)
    ipcRenderer.on('updater:ready', listener)
    return () => {
      ipcRenderer.removeListener('updater:ready', listener)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
