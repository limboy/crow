import { app, BrowserWindow, nativeTheme, systemPreferences } from 'electron'

/**
 * What a window takes from the Mac it's on and CSS can't ask for: the accent
 * colour picked in System Settings, and how much of the title bar the window's
 * own buttons take up, which is nothing in full screen. Both go in as custom
 * properties (see main.css, which has a default for each), so neither window
 * needs anything in its preload for them.
 */

/** Room for the close, minimise and zoom buttons, and a gap after them. */
const WINDOW_BUTTONS_WIDTH = 80

const insertedCss = new WeakMap<BrowserWindow, string>()

/** How bright a colour looks, 0 to 1 (WCAG's relative luminance). */
function luminance(hex: string): number {
  const [r, g, b] = [0, 2, 4].map((at) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** The properties for an accent colour given as RRGGBB or RRGGBBAA. */
export function accentCss(color: string): string {
  const hex = color.slice(0, 6)
  if (!/^[0-9a-f]{6}$/i.test(hex)) return ''
  // White on everything but yellow, as the system has it.
  const text = luminance(hex) > 0.55 ? '#1d1d1f' : '#ffffff'
  return `--system-accent:#${hex};--system-accent-foreground:${text};`
}

async function applyTo(win: BrowserWindow): Promise<void> {
  if (win.isDestroyed()) return
  const inset = win.isFullScreen() ? 0 : WINDOW_BUTTONS_WIDTH
  const css = `:root{${accentCss(systemPreferences.getAccentColor())}--window-buttons:${inset}px}`
  const previous = insertedCss.get(win)
  const key = await win.webContents.insertCSS(css)
  insertedCss.set(win, key)
  if (previous && !win.isDestroyed()) await win.webContents.removeInsertedCSS(previous)
}

const apply = (win: BrowserWindow): void =>
  void applyTo(win).catch((err) => console.error('[appearance]', err))

/** Keeps a window in step with the system's appearance for as long as it's open. */
export function followSystemAppearance(win: BrowserWindow): void {
  if (process.platform !== 'darwin') return
  // Also after a reload, which starts the page over without what was inserted.
  win.webContents.on('dom-ready', () => {
    insertedCss.delete(win)
    apply(win)
  })
  win.on('enter-full-screen', () => apply(win))
  win.on('leave-full-screen', () => apply(win))
}

/** Call once, when the app is ready. */
export function watchSystemAppearance(): void {
  if (process.platform !== 'darwin') return
  const applyToAll = (): void => BrowserWindow.getAllWindows().forEach(apply)
  // Light and dark have accent colours of their own.
  nativeTheme.on('updated', applyToAll)
  const subscription = systemPreferences.subscribeNotification(
    'AppleColorPreferencesChangedNotification',
    applyToAll
  )
  app.on('will-quit', () => systemPreferences.unsubscribeNotification(subscription))
}
