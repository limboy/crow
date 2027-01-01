import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  shell,
  type MenuItemConstructorOptions,
  type WebContents
} from 'electron'
import type { MenuCommand, MenuState } from '@shared/types'
import { installCli } from './cli'
import { checkForUpdatesManually } from './updater'
import { focusedAppWindow as focused } from './updateWindow'
import {
  clearRecentDocuments,
  getRecentDocuments,
  newDocument,
  openDocument,
  openDocumentDialog,
  revealDocumentOf,
  saveDocument,
  saveDocumentAs
} from './documents'
import { pickWorkspaceFolder } from './workspace'

const REPO_URL = 'https://github.com/limboy/crow'

const NO_STATE: MenuState = { commands: [], sidebarOpen: false, views: [] }

/** What each window last said it can do. */
const states = new WeakMap<WebContents, MenuState>()

function focusedState(): MenuState {
  const win = focused()
  return (win && states.get(win.webContents)) ?? NO_STATE
}

const send = (channel: string, value: string): void => {
  const win = focused()
  if (win && !win.isDestroyed()) win.webContents.send(channel, value)
}

/** Undo in a document undoes edits to its records, which only its own page can
 *  do. Any other window has nothing but the text typed into it. */
function history(command: 'undo' | 'redo'): void {
  if (focused()) send('menu:command', command)
  else BrowserWindow.getFocusedWindow()?.webContents[command]()
}

const separator: MenuItemConstructorOptions = { type: 'separator' }

/**
 * Application menu supporting macOS, Windows, and Linux:
 * - macOS: App menu (with "Check for Updates…" and "Install 'crow' Command in
 *   PATH"), File, Edit, View, Window, Help
 * - Windows / Linux: File, Edit, View, Window, Help (with "Check for Updates…")
 *
 * File works on documents, and the rest on what's showing in the window in
 * front. Rebuild it (via `refreshAppMenu`) whenever either one changes.
 */
export function buildAppMenu(): Menu {
  const isMac = process.platform === 'darwin'
  const recent = getRecentDocuments()
  const state = focusedState()
  const hasDocument = state.views.length > 0

  const command = (
    id: MenuCommand,
    label: string,
    accelerator?: string
  ): MenuItemConstructorOptions => ({
    label,
    accelerator,
    enabled: state.commands.includes(id),
    click: () => send('menu:command', id)
  })

  const checkForUpdatesItem: MenuItemConstructorOptions = {
    label: 'Check for Updates…',
    click: () => void checkForUpdatesManually()
  }

  const appMenu: MenuItemConstructorOptions = {
    label: app.name,
    submenu: [
      { role: 'about' },
      checkForUpdatesItem,
      separator,
      { label: "Install 'crow' Command in PATH", click: () => void installCli() },
      separator,
      { role: 'services' },
      separator,
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      separator,
      { role: 'quit' }
    ]
  }

  const fileMenu: MenuItemConstructorOptions = {
    label: 'File',
    submenu: [
      {
        label: 'New Document…',
        accelerator: 'CmdOrCtrl+N',
        click: () => void newDocument(focused())
      },
      command('newTable', 'New Table', 'Shift+CmdOrCtrl+N'),
      separator,
      {
        label: 'Open…',
        accelerator: 'CmdOrCtrl+O',
        click: () => void openDocumentDialog(focused())
      },
      {
        label: 'Open Recent',
        submenu: [
          ...recent.map((doc) => ({
            label: doc.name,
            toolTip: doc.path,
            click: () => void openDocument(doc.path)
          })),
          ...(recent.length > 0 ? [separator] : []),
          {
            label: 'Clear Menu',
            enabled: recent.length > 0,
            click: () => clearRecentDocuments()
          }
        ]
      },
      {
        label: 'Add Folder to Sidebar…',
        click: () => void pickWorkspaceFolder(focused())
      },
      separator,
      ...(isMac ? [{ role: 'close' as const }] : []),
      {
        label: 'Save',
        accelerator: 'CmdOrCtrl+S',
        enabled: hasDocument,
        click: () => void saveDocument(focused())
      },
      {
        label: 'Save As…',
        accelerator: 'Shift+CmdOrCtrl+S',
        enabled: hasDocument,
        click: () => void saveDocumentAs(focused())
      },
      {
        label: isMac ? 'Show in Finder' : 'Show in Folder',
        enabled: hasDocument,
        click: () => revealDocumentOf(focused())
      },
      separator,
      command('importCsv', 'Import CSV…'),
      command('exportCsv', 'Export View as CSV…'),
      ...(isMac ? [] : [separator, { role: 'quit' as const }])
    ]
  }

  const editMenu: MenuItemConstructorOptions = {
    label: 'Edit',
    submenu: [
      // Always on: text being typed can be undone when nothing else can.
      { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => history('undo') },
      {
        label: 'Redo',
        accelerator: isMac ? 'Shift+Cmd+Z' : 'Ctrl+Y',
        click: () => history('redo')
      },
      separator,
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      ...(isMac ? [{ role: 'pasteAndMatchStyle' as const }] : []),
      { role: 'delete' },
      { role: 'selectAll' },
      separator,
      {
        label: 'Find',
        submenu: [
          command('find', 'Find in View…', 'CmdOrCtrl+F'),
          command('findNext', 'Find Next', 'CmdOrCtrl+G'),
          command('findPrevious', 'Find Previous', 'Shift+CmdOrCtrl+G'),
          separator,
          command('search', 'Search Document…', 'CmdOrCtrl+K')
        ]
      },
      ...(isMac
        ? [
            {
              label: 'Substitutions',
              submenu: [
                { role: 'showSubstitutions' as const },
                separator,
                { role: 'toggleSmartQuotes' as const },
                { role: 'toggleSmartDashes' as const },
                { role: 'toggleTextReplacement' as const }
              ]
            },
            {
              label: 'Speech',
              submenu: [{ role: 'startSpeaking' as const }, { role: 'stopSpeaking' as const }]
            }
          ]
        : [])
    ]
  }

  const viewMenu: MenuItemConstructorOptions = {
    label: 'View',
    submenu: [
      ...state.views.map((view, index) => ({
        label: view.name,
        type: 'checkbox' as const,
        checked: view.active,
        accelerator: index < 9 ? `CmdOrCtrl+${index + 1}` : undefined,
        click: () => {
          send('menu:selectView', view.id)
          // Choosing an item flips its tick, even on the one already showing.
          refreshAppMenu()
        }
      })),
      ...(hasDocument ? [separator] : []),
      command('nextTable', 'Show Next Table', 'Shift+CmdOrCtrl+]'),
      command('previousTable', 'Show Previous Table', 'Shift+CmdOrCtrl+['),
      separator,
      command(
        'toggleSidebar',
        state.sidebarOpen ? 'Hide Sidebar' : 'Show Sidebar',
        isMac ? 'Ctrl+Cmd+S' : 'Ctrl+\\'
      ),
      // The shortcut it had before it took the one other Mac apps use.
      ...(isMac
        ? [
            {
              label: 'Toggle Sidebar',
              accelerator: 'Cmd+\\',
              visible: false,
              click: () => send('menu:command', 'toggleSidebar')
            }
          ]
        : []),
      separator,
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      separator,
      // For working on the app itself.
      ...(app.isPackaged
        ? []
        : [
            { role: 'reload' as const },
            { role: 'forceReload' as const },
            { role: 'toggleDevTools' as const },
            separator
          ]),
      { role: 'togglefullscreen' }
    ]
  }

  const helpMenu: MenuItemConstructorOptions = {
    role: 'help',
    submenu: [
      { label: 'Crow Help', click: () => void shell.openExternal(`${REPO_URL}#readme`) },
      { label: 'Release Notes', click: () => void shell.openExternal(`${REPO_URL}/releases`) },
      { label: 'Report an Issue…', click: () => void shell.openExternal(`${REPO_URL}/issues`) },
      // macOS keeps it in the app menu; elsewhere it goes where apps usually put it.
      ...(isMac ? [] : [separator, checkForUpdatesItem])
    ]
  }

  return Menu.buildFromTemplate([
    ...(isMac ? [appMenu] : []),
    fileMenu,
    editMenu,
    viewMenu,
    { role: 'windowMenu' },
    helpMenu
  ])
}

export function refreshAppMenu(): void {
  Menu.setApplicationMenu(buildAppMenu())
}

/** Keeps the menu bar about the window in front, and sets up the Dock icon's
 *  menu and the About panel. Call once, when the app is ready. */
export function watchMenuState(): void {
  let shown = ''
  let timer: NodeJS.Timeout | undefined
  const refresh = (): void => {
    const next = JSON.stringify([focused()?.id ?? null, focusedState()])
    if (next === shown) return
    shown = next
    refreshAppMenu()
  }
  // Going from one window to another is a blur and then a focus.
  const schedule = (): void => {
    clearTimeout(timer)
    timer = setTimeout(refresh, 50)
  }
  ipcMain.on('menu:state', (e, state: MenuState) => {
    states.set(e.sender, state)
    schedule()
  })
  app.on('browser-window-focus', schedule)
  app.on('browser-window-blur', schedule)
  app.on('will-quit', () => clearTimeout(timer))

  app.dock?.setMenu(
    Menu.buildFromTemplate([
      { label: 'New Document…', click: () => void newDocument(focused()) },
      { label: 'Open…', click: () => void openDocumentDialog(focused()) }
    ])
  )
  app.setAboutPanelOptions({
    applicationName: 'Crow',
    applicationVersion: app.getVersion(),
    credits: 'A local-first database, where every document is a file you own.',
    website: REPO_URL
  })
}
