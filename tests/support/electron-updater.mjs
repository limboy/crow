import { EventEmitter } from 'node:events'

/** Stands in for electron-updater. A test sets what a check finds and how the
 *  download goes. */
export const autoUpdater = Object.assign(new EventEmitter(), {
  /** The `updateInfo` of a newer version, or null if there's none. */
  available: null,
  checks: 0,
  downloads: [],
  installs: 0,
  download: async () => {},
  async checkForUpdates() {
    autoUpdater.checks++
    const updateInfo = autoUpdater.available
    if (updateInfo instanceof Error) throw updateInfo
    return { isUpdateAvailable: updateInfo !== null, updateInfo: updateInfo ?? { version: '1.0.0' } }
  },
  async downloadUpdate() {
    autoUpdater.downloads.push(autoUpdater.available.version)
    await autoUpdater.download()
  },
  quitAndInstall() {
    autoUpdater.installs++
  }
})
