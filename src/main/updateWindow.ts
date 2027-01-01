import { BrowserWindow, shell } from 'electron'
import { join } from 'path'
import { pathToFileURL } from 'url'
import type { UpdateState } from '@shared/types'
import { followSystemAppearance } from './appearance'
import { isSafeLink } from './links'

/**
 * The "Software Update" window: what's new in a version, how far its download
 * has got, and whether to install it. A window of its own rather than a dialog
 * in a document's, since checking for updates works with no document open.
 *
 * It shows text that came from the network, so it gets its own preload
 * (src/preload/update.ts) and never the `window.api` that can touch documents.
 */
let updateWin: BrowserWindow | null = null

/** With release notes to read, and with only a line or two to say. */
const FULL = { width: 580, height: 460 }
const COMPACT = { width: 440, height: 170 }

const sizeFor = (state: UpdateState): typeof FULL => ('version' in state ? FULL : COMPACT)

export function isUpdateWindowOpen(): boolean {
  return updateWin !== null && !updateWin.isDestroyed()
}

/** The window in front, if it's one that holds documents. What acts on "the
 *  current window" — placing the next one, attaching a save panel — has no use
 *  for the update window. */
export function focusedAppWindow(): BrowserWindow | null {
  const win = BrowserWindow.getFocusedWindow()
  return win === updateWin ? null : win
}

export function closeUpdateWindow(): void {
  if (updateWin && !updateWin.isDestroyed()) updateWin.close()
}

/** Tells the window, if it's open, where the update has got to. */
export function sendUpdateState(state: UpdateState): void {
  if (!updateWin || updateWin.isDestroyed()) return
  fit(updateWin, state)
  updateWin.webContents.send('update:state', state)
}

/** Grows or shrinks the window around its centre when it goes between showing
 *  release notes and not. A size the user gave it is otherwise left alone. */
function fit(win: BrowserWindow, state: UpdateState): void {
  const full = sizeFor(state) === FULL
  if (win.isResizable() === full) return
  const { width, height } = sizeFor(state)
  const from = win.getContentBounds()
  // Not below the current size first, or the minimum would block shrinking.
  win.setMinimumSize(full ? 460 : 0, full ? 320 : 0)
  win.setContentBounds({
    x: Math.round(from.x + (from.width - width) / 2),
    y: Math.round(from.y + (from.height - height) / 2),
    width,
    height
  })
  win.setResizable(full)
}

export function showUpdateWindow(state: UpdateState): void {
  if (updateWin && !updateWin.isDestroyed()) {
    updateWin.show()
    updateWin.focus()
    return
  }

  const full = sizeFor(state) === FULL
  const win = new BrowserWindow({
    ...sizeFor(state),
    ...(full ? { minWidth: 460, minHeight: 320 } : {}),
    useContentSize: true,
    title: 'Software Update',
    show: false,
    resizable: full,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/update.js'),
      sandbox: true,
      scrollBounce: true
    }
  })
  updateWin = win
  followSystemAppearance(win)

  win.on('closed', () => {
    if (updateWin === win) updateWin = null
  })
  win.on('ready-to-show', () => {
    win.show()
    win.focus()
  })
  win.on('page-title-updated', (e) => e.preventDefault())

  // Links in release notes belong to the browser, and nothing else may ever
  // load here.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeLink(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const pageUrl = devUrl
    ? `${devUrl}/update.html`
    : pathToFileURL(join(__dirname, '../renderer/update.html')).toString()
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== pageUrl) e.preventDefault() // View → Reload is fine
  })
  void win.loadURL(pageUrl)
}
