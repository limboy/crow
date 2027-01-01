import { app, BrowserWindow, screen, shell } from 'electron'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { followSystemAppearance } from './appearance'
import { isSafeLink } from './links'
import { focusedAppWindow } from './updateWindow'
import { fitBounds, readSavedWindow, writeSavedWindow, type Rect } from './windowBounds'

const iconPath = join(__dirname, '../../build/icon.png')

const savedWindowPath = (): string => join(app.getPath('userData'), 'window.json')

/** Opens an app window on `route` — `/` for the welcome screen, or
 *  `/project/<id>` for an open document. It takes the size of the window in
 *  front, a step down from it, or else the place the last one closed had. */
export function createWindow(route = '/'): BrowserWindow {
  const focusedWin = focusedAppWindow()
  let bounds: Partial<Rect> = {}
  let maximized = false
  if (focusedWin) {
    const { x, y, width, height } = focusedWin.getNormalBounds()
    bounds = { x: x + 24, y: y + 24, width, height }
  } else {
    const saved = readSavedWindow(savedWindowPath())
    if (saved) {
      bounds = fitBounds(
        saved,
        screen.getAllDisplays().map((display) => display.workArea)
      )
      maximized = saved.maximized
    }
  }

  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    ...bounds,
    show: false,
    ...(process.platform === 'darwin'
      ? {
          titleBarStyle: 'hiddenInset' as const,
          // Centred on the 48px the page's own title bar takes up.
          trafficLightPosition: { x: 17, y: 17 },
          // Shows through wherever the page paints nothing: the sidebar.
          vibrancy: 'sidebar' as const,
          visualEffectState: 'followWindow' as const
        }
      : {}),
    icon: iconPath,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      // Lists and grids stretch and spring back at their ends, as they do in
      // other Mac apps. Electron leaves this off unless asked.
      scrollBounce: true
    }
  })

  followSystemAppearance(win)

  win.on('close', () => {
    writeSavedWindow(savedWindowPath(), {
      ...win.getNormalBounds(),
      maximized: win.isMaximized()
    })
  })
  win.on('ready-to-show', () => {
    if (maximized) win.maximize()
    win.show()
    win.focus()
  })
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error('[window] render-process-gone', details)
  })
  // The window title is the document's name, set by documents.ts — not
  // whatever the page's <title> says.
  win.on('page-title-updated', (e) => e.preventDefault())

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeLink(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined
  const appUrl = devUrl ?? pathToFileURL(join(__dirname, '../renderer/index.html')).toString()

  // The preload — and with it the whole `window.api` bridge — attaches to
  // whatever this window loads, in any frame. So nothing but the app's own
  // document may ever become a navigation here: a .crow file can carry an
  // arbitrary html file as an attachment, and rendering that in this window
  // would hand it read/write access to the open document. Anything else is a
  // link the user meant to follow, which belongs to the browser.
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(appUrl)) return
    e.preventDefault()
    if (isSafeLink(url)) void shell.openExternal(url)
  })

  win.loadURL(`${appUrl}#${route}`)
  return win
}
