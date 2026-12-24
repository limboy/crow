import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import { installCli } from './cli'
import { checkForUpdatesManually } from './updater'
import {
  clearRecentDocuments,
  getRecentDocuments,
  newDocument,
  openDocument,
  openDocumentDialog,
  saveDocument,
  saveDocumentAs
} from './documents'
import { pickWorkspaceFolder } from './workspace'

/**
 * Application menu supporting macOS, Windows, and Linux:
 * - macOS: App menu (with "Check for Updates…" and "Install 'crow' Command in
 *   PATH"), File, Edit, View, Window
 * - Windows / Linux: File, Edit, View, Window, Help (with "Check for Updates…")
 *
 * File works on documents: New… / Open… / Open Recent, Save / Save As… for the
 * focused one. Rebuild it (via `refreshAppMenu`) whenever the recent list changes.
 */
export function buildAppMenu(): Menu {
  const isMac = process.platform === 'darwin'
  const focused = (): BrowserWindow | null => BrowserWindow.getFocusedWindow()
  const recent = getRecentDocuments()
  const checkForUpdatesItem: MenuItemConstructorOptions = {
    label: 'Check for Updates…',
    click: () => void checkForUpdatesManually()
  }

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              checkForUpdatesItem,
              { type: 'separator' as const },
              {
                label: "Install 'crow' Command in PATH",
                click: () => {
                  void installCli()
                }
              },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const }
            ]
          }
        ]
      : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'New…',
          accelerator: 'CmdOrCtrl+N',
          click: () => void newDocument(focused())
        },
        {
          label: 'Open…',
          accelerator: 'CmdOrCtrl+O',
          click: () => void openDocumentDialog(focused())
        },
        {
          label: 'Add Folder to Workspace…',
          click: () => void pickWorkspaceFolder(focused())
        },
        {
          label: 'Open Recent',
          submenu: [
            ...recent.map((doc) => ({
              label: doc.name,
              toolTip: doc.path,
              click: () => void openDocument(doc.path)
            })),
            ...(recent.length > 0 ? [{ type: 'separator' as const }] : []),
            {
              label: 'Clear Menu',
              enabled: recent.length > 0,
              click: () => clearRecentDocuments()
            }
          ]
        },
        { type: 'separator' as const },
        {
          label: 'Save',
          accelerator: 'CmdOrCtrl+S',
          click: () => void saveDocument(focused())
        },
        {
          label: 'Save As…',
          accelerator: 'Shift+CmdOrCtrl+S',
          click: () => void saveDocumentAs(focused())
        },
        { type: 'separator' as const },
        isMac ? { role: 'close' as const } : { role: 'quit' as const }
      ]
    },
    { role: 'editMenu' as const },
    {
      label: 'View',
      submenu: [
        {
          label: 'Toggle Sidebar',
          accelerator: 'CmdOrCtrl+\\',
          click: () => {
            const win = focused()
            if (win && !win.isDestroyed()) win.webContents.send('workspace:toggleSidebar')
          }
        },
        { type: 'separator' as const },
        { role: 'reload' as const },
        { role: 'forceReload' as const },
        { role: 'toggleDevTools' as const },
        { type: 'separator' as const },
        { role: 'resetZoom' as const },
        { role: 'zoomIn' as const },
        { role: 'zoomOut' as const },
        { type: 'separator' as const },
        { role: 'togglefullscreen' as const }
      ]
    },
    { role: 'windowMenu' as const },
    // macOS keeps it in the app menu; elsewhere it goes where apps usually put it.
    ...(isMac ? [] : [{ role: 'help' as const, submenu: [checkForUpdatesItem] }])
  ]
  return Menu.buildFromTemplate(template)
}

export function refreshAppMenu(): void {
  Menu.setApplicationMenu(buildAppMenu())
}
