import { app, BrowserWindow, ipcMain } from 'electron'
import { readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { autoUpdater } from 'electron-updater'
import type { UpdateState } from '@shared/types'
import { settleAll } from './documents'
import { releaseNotesOf } from './releaseNotes'
import {
  closeUpdateWindow,
  isUpdateWindowOpen,
  sendUpdateState,
  showUpdateWindow
} from './updateWindow'

// How often to poll GitHub for a newer release while the app stays open.
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000 // 4 hours
// Give the window a moment to open before the first network check.
const INITIAL_CHECK_DELAY_MS = 10_000

/**
 * Where updating has got to. Background checks move it along silently: the
 * only sign of one is the icon in the sidebar, once a version has downloaded.
 * The update window shows it in full, whenever it's open.
 */
let state: UpdateState = { phase: 'idle' }

// Read through a call, so that TypeScript doesn't take it to be unchanged
// after an `await`.
const current = (): UpdateState => state

function setState(next: UpdateState): void {
  const before = getReadyUpdateVersion()
  state = next
  sendUpdateState(next)
  const ready = getReadyUpdateVersion()
  if (ready === before) return
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('updater:ready', ready)
  }
}

/** Version of an update that has downloaded and can be installed. Non-null is
 *  what the renderer uses to decide whether to show the update icon. */
export function getReadyUpdateVersion(): string | null {
  return state.phase === 'ready' ? state.version : null
}

// ---------------------------------------------------------------------------
// The version the user asked not to hear about
// ---------------------------------------------------------------------------

const settingsPath = (): string => join(app.getPath('userData'), 'updater.json')

function readSkippedVersion(): string | null {
  try {
    const { skippedVersion } = JSON.parse(readFileSync(settingsPath(), 'utf-8'))
    return typeof skippedVersion === 'string' ? skippedVersion : null
  } catch {
    return null // never skipped one
  }
}

function writeSkippedVersion(skippedVersion: string | null): void {
  if (readSkippedVersion() === skippedVersion) return
  try {
    writeFileSync(settingsPath(), JSON.stringify({ skippedVersion }))
  } catch (err) {
    console.error('[updater] could not save the skipped version', err)
  }
}

// ---------------------------------------------------------------------------
// Checking, downloading, installing
// ---------------------------------------------------------------------------

/**
 * Looks for a newer version and downloads it. `manual` is for a check the user
 * asked for, which also brings back a version they had skipped.
 */
export async function checkForUpdates(manual: boolean): Promise<void> {
  const { phase } = current()
  if (phase === 'downloading' || phase === 'installing') return
  if (manual) {
    writeSkippedVersion(null)
    if (phase !== 'ready') setState({ phase: 'checking' })
  }

  try {
    const result = await autoUpdater.checkForUpdates()
    // A background check and a manual one can be waiting on the same answer.
    const now = current()
    if (now.phase === 'downloading' || now.phase === 'installing') return

    if (!result?.isUpdateAvailable) {
      if (now.phase === 'checking') setState({ phase: 'latest' })
      return
    }
    const { version } = result.updateInfo
    if (now.phase === 'ready' && now.version === version) return
    if (version === readSkippedVersion()) return

    const update = { version, notes: releaseNotesOf(result.updateInfo) }
    setState({ phase: 'downloading', ...update, percent: 0 })
    await autoUpdater.downloadUpdate()
    setState({ phase: 'ready', ...update })
  } catch (err) {
    console.error('[updater] check failed:', err)
    const { phase } = current()
    // Whatever was already showing or ready is no worse for a failed check.
    if (phase === 'checking' || phase === 'downloading') fail(err)
  }
}

/** Says what went wrong if anyone is watching; the next check tries again. */
function fail(err: unknown): void {
  if (isUpdateWindowOpen()) {
    setState({ phase: 'error', message: err instanceof Error ? err.message : String(err) })
  } else {
    setState({ phase: 'idle' })
  }
}

/** "Check for Updates…" in the app menu: the same check, in the open. */
export async function checkForUpdatesManually(): Promise<void> {
  // The feed to check only exists in a packaged, signed build.
  if (!app.isPackaged) {
    setState({ phase: 'error', message: 'Updates are only available in the packaged app.' })
    showUpdateWindow(current())
    return
  }
  // One that's ready is shown as it is, rather than checked for again.
  const checked = current().phase === 'ready' ? undefined : checkForUpdates(true)
  showUpdateWindow(current())
  await checked
}

export async function installReadyUpdate(): Promise<void> {
  const ready = current()
  if (ready.phase !== 'ready') return
  setState({ ...ready, phase: 'installing' })
  // Open documents are settled first: the install closes every window, and a
  // document window that hasn't settled would refuse to go.
  if (!(await settleAll())) {
    setState(ready)
    return
  }
  // Installs the downloaded update and relaunches the app.
  autoUpdater.quitAndInstall()
}

/** Stops offering this version; a newer one is offered as usual. */
export function skipUpdate(): void {
  const now = current()
  if (now.phase !== 'ready') return
  writeSkippedVersion(now.version)
  setState({ phase: 'idle' })
  closeUpdateWindow()
}

export function registerUpdaterIpc(): void {
  ipcMain.handle('updater:status', () => getReadyUpdateVersion())
  ipcMain.handle('updater:show', () => checkForUpdatesManually())
  // Only the update window's preload has these.
  ipcMain.handle('update:get', () => ({ state: current(), installed: app.getVersion() }))
  ipcMain.handle('update:install', () => installReadyUpdate())
  ipcMain.handle('update:skip', () => skipUpdate())
  ipcMain.handle('update:retry', () => checkForUpdatesManually())
  ipcMain.handle('update:close', () => closeUpdateWindow())
}

export function initAutoUpdater(): void {
  // electron-updater reads app-update.yml / the GitHub release feed that only
  // exists in a packaged, signed build — there's nothing to check in dev.
  if (!app.isPackaged) return

  // `checkForUpdates` starts the download itself, so that a skipped version
  // isn't fetched.
  autoUpdater.autoDownload = false
  // Install is user-initiated (the update window), not forced on quit.
  autoUpdater.autoInstallOnAppQuit = false
  // Notes for every version since the installed one, not just the last.
  autoUpdater.fullChangelog = true

  autoUpdater.on('download-progress', ({ percent }) => {
    const now = current()
    if (now.phase === 'downloading') setState({ ...now, percent })
  })

  autoUpdater.on('error', (err) => {
    console.error('[updater] error:', err)
    // Installing has no promise to reject: this is the only word of it failing.
    if (current().phase === 'installing') fail(err)
  })

  setTimeout(() => void checkForUpdates(false), INITIAL_CHECK_DELAY_MS)
  setInterval(() => void checkForUpdates(false), CHECK_INTERVAL_MS)
}
