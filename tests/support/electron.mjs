import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'

/** Just enough of Electron for the main process's modules to run in a test. */

export const app = {
  isPackaged: true,
  getVersion: () => '1.0.0',
  getPath: () => process.env.CROW_TEST_USER_DATA ?? tmpdir(),
  addRecentDocument() {},
  clearRecentDocuments() {},
  focus() {},
  show() {}
}

export const ipcMain = Object.assign(new EventEmitter(), { handle() {} })
export const screen = { getAllDisplays: () => [] }
export const shell = { showItemInFolder() {}, openExternal() {}, openPath() {} }
export const dialog = {
  messages: [],
  async showMessageBox(...args) {
    dialog.messages.push(args.at(-1))
    return { response: 0 }
  }
}

export class BrowserWindow extends EventEmitter {
  /** Every window made so far, by a test or by the app. */
  static all = []
  static getAllWindows = () => BrowserWindow.all.filter((win) => !win.destroyed)
  static getFocusedWindow = () => null
  static fromWebContents = () => null
  destroyed = false
  /** Everything sent to the renderer. */
  sent = []
  focused = 0
  /** What the renderer does when asked to save: resolves with an error or null. */
  onFlush = async () => null

  constructor(options = {}) {
    super()
    this.resizable = options.resizable ?? true
    BrowserWindow.all.push(this)
    this.webContents = Object.assign(new EventEmitter(), {
      isCrashed: () => false,
      setWindowOpenHandler() {},
      send: (channel, token) => {
        this.sent.push([channel, token])
        if (channel !== 'document:flush') return
        void this.onFlush().then((error) => ipcMain.emit('document:flushed', {}, token, error))
      }
    })
  }
  isDestroyed() { return this.destroyed }
  isMinimized() { return false }
  show() {}
  focus() { this.focused++ }
  loadURL(url) { this.url = url }
  getNormalBounds() { return { x: 0, y: 0, width: 1320, height: 860 } }
  isMaximized() { return false }
  isResizable() { return this.resizable }
  setResizable(resizable) { this.resizable = resizable }
  setMinimumSize() {}
  getContentBounds() { return { x: 0, y: 0, width: 580, height: 460 } }
  setContentBounds() {}
  setTitle(title) { this.title = title }
  setRepresentedFilename() {}
  close() {
    let prevented = false
    this.emit('close', { preventDefault: () => (prevented = true) })
    if (prevented || this.destroyed) return
    this.destroyed = true
    this.emit('closed')
  }
}
