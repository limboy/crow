import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { existsSync } from 'fs'
import { join, resolve } from 'path'
import type {
  SwitchDocumentResult,
  WorkspaceAddResult,
  WorkspaceDropResult,
  WorkspaceRenameResult,
  WorkspaceState,
  WorkspaceTrashResult
} from '@shared/types'
import { BUNDLE_EXT } from './archive'
import {
  finishDocumentAfterTrash,
  handlePathRenamed,
  newDocumentInFolder,
  openDocument,
  pauseDocumentForTrash,
  resumeDocumentAfterTrashFailure
} from './documents'
import { isCrowName, partitionDroppedPaths, WorkspaceStore } from './workspaceStore'

let store: WorkspaceStore | null = null

function broadcastWorkspaceChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('workspace:changed')
  }
}

function getStore(): WorkspaceStore {
  if (!store) {
    store = new WorkspaceStore({
      filePath: join(app.getPath('userData'), 'workspace.json'),
      homeDir: app.getPath('home'),
      onRenamed: handlePathRenamed,
      onChange: broadcastWorkspaceChanged
    })
  }
  return store
}

export function notifyWorkspaceChanged(): void {
  broadcastWorkspaceChanged()
}

export function disposeWorkspace(): void {
  store?.dispose()
  store = null
}

export async function getWorkspaceState(): Promise<WorkspaceState> {
  return getStore().getState()
}

export async function handleWorkspaceDrop(paths: string[]): Promise<WorkspaceDropResult> {
  const { folders, documents, ignored: dropIgnored } = await partitionDroppedPaths(paths)
  const addResult = folders.length > 0 ? await getStore().addPaths(folders) : null

  for (const docPath of documents) {
    await openDocument(docPath)
  }

  return {
    state: addResult?.state,
    added: addResult?.added ?? [],
    opened: documents,
    ignored: dropIgnored + (addResult?.ignored ?? 0)
  }
}

export async function pickWorkspaceFolder(
  parent?: BrowserWindow | null
): Promise<WorkspaceAddResult> {
  const options = {
    title: 'Add Folder to Workspace',
    buttonLabel: 'Add',
    properties: ['openDirectory' as const, 'multiSelections' as const]
  }
  const result = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) {
    return { state: await getStore().getState(), added: [], ignored: 0 }
  }
  return getStore().addPaths(result.filePaths)
}

export async function pickWorkspaceDocument(
  parent?: BrowserWindow | null
): Promise<WorkspaceAddResult> {
  const options = {
    title: 'Add Document to Workspace',
    buttonLabel: 'Add',
    properties:
      process.platform === 'darwin'
        ? (['openFile', 'openDirectory', 'multiSelections'] as const)
        : (['openDirectory', 'multiSelections'] as const),
    filters: [{ name: 'Crow Document', extensions: [BUNDLE_EXT] }]
  }
  const result = parent
    ? await dialog.showOpenDialog(parent, { ...options, properties: [...options.properties] })
    : await dialog.showOpenDialog({ ...options, properties: [...options.properties] })
  if (result.canceled || result.filePaths.length === 0) {
    return { state: await getStore().getState(), added: [], ignored: 0 }
  }
  return getStore().addPaths(result.filePaths)
}

export async function removeWorkspaceItem(path: string): Promise<WorkspaceState> {
  return getStore().remove(path)
}

export async function renameWorkspaceItem(
  path: string,
  newName: string
): Promise<WorkspaceRenameResult> {
  return getStore().rename(path, newName)
}

export async function trashWorkspaceDocument(
  win: BrowserWindow | null,
  targetPath: string
): Promise<WorkspaceTrashResult> {
  const path = resolve(targetPath)
  const s = getStore()
  if (!s.isPathInWorkspace(path) || !isCrowName(path)) {
    return { ok: false, error: 'This document is not in the workspace.' }
  }
  if (!existsSync(path)) {
    return { ok: false, error: 'This document no longer exists on disk.' }
  }

  const paused = await pauseDocumentForTrash(path)
  if (!paused.ok) {
    return { ok: false, error: paused.error }
  }

  try {
    await shell.trashItem(path)
  } catch (err) {
    resumeDocumentAfterTrashFailure(paused.doc)
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to move document to Trash.'
    }
  }

  const closedCurrentId = finishDocumentAfterTrash(path, paused.doc, win)
  const wasTopLevel = s.readEntries().some((e) => e.path === path)
  const state = await s.remove(path)
  if (!wasTopLevel) broadcastWorkspaceChanged()
  return { ok: true, state, closedCurrentId }
}

export function revealWorkspaceItem(path: string): void {
  if (getStore().isPathInWorkspace(path)) shell.showItemInFolder(path)
}

export async function createDocumentInWorkspaceFolder(
  win: BrowserWindow | null,
  folderPath: string
): Promise<SwitchDocumentResult> {
  if (!win || !getStore().isFolderInWorkspace(folderPath)) return { status: 'cancelled' }
  const result = await newDocumentInFolder(win, folderPath)
  if (result.status === 'switched') broadcastWorkspaceChanged()
  return result
}

export function registerWorkspaceIpc(): void {
  ipcMain.handle('workspace:get', () => getWorkspaceState())
  ipcMain.handle('workspace:dropPaths', (_e, paths: string[]) => handleWorkspaceDrop(paths))
  ipcMain.handle('workspace:pickFolder', (e) =>
    pickWorkspaceFolder(BrowserWindow.fromWebContents(e.sender))
  )
  ipcMain.handle('workspace:pickDocument', (e) =>
    pickWorkspaceDocument(BrowserWindow.fromWebContents(e.sender))
  )
  ipcMain.handle('workspace:remove', (_e, path: string) => removeWorkspaceItem(path))
  ipcMain.handle('workspace:rename', (_e, path: string, newName: string) =>
    renameWorkspaceItem(path, newName)
  )
  ipcMain.handle('workspace:trashDocument', (e, path: string) =>
    trashWorkspaceDocument(BrowserWindow.fromWebContents(e.sender), path)
  )
  ipcMain.handle('workspace:reveal', (_e, path: string) => revealWorkspaceItem(path))
  ipcMain.handle('workspace:newDocumentInFolder', (e, folderPath: string) =>
    createDocumentInWorkspaceFolder(BrowserWindow.fromWebContents(e.sender), folderPath)
  )
}
