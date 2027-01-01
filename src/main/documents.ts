import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron'
import {
  existsSync,
  promises as fs,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
  type FSWatcher
} from 'fs'
import { basename, dirname, extname, join, resolve, sep } from 'path'
import { randomUUID } from 'crypto'
import { newProject } from '@shared/defaults'
import type { Project, RecentDocument, SwitchDocumentResult } from '@shared/types'
import { BUNDLE_EXT, extractArchive } from './archive'
import { isInTrash } from './locate'
import { DATA_FILE, dataVersion } from './dataFile'
import { readDocumentSummary } from './documentSummary'
import {
  changedOutside,
  getProject,
  isProjectOpen,
  lastSyncedProject,
  locateProject,
  moveIntoPlace,
  readProjectAt,
  registerProjectDir,
  remapAssetUrls,
  SAFE_ID,
  setMovedListener,
  stagingPath,
  sweepUnreferencedMedia,
  switchProjectDir,
  unregisterProjectDir,
  writeProjectAt
} from './storage'
import { focusedAppWindow } from './updateWindow'
import { createWindow } from './window'

/**
 * Crow is document-based: every window edits exactly one `.crow` document,
 * which is a directory (see storage.ts). The renderer reads and saves the
 * project inside it directly, so there's nothing to write back — a document
 * is always as current on disk as the renderer's last save.
 */
interface Doc {
  id: string
  /** The `.crow` directory. */
  path: string
  win: BrowserWindow
  /** Watches inside the document, for someone else writing its data.json. */
  watcher?: FSWatcher
  watchTimer?: NodeJS.Timeout
  /** Watches the folder it's in, for it being renamed or moved. */
  folderWatcher?: FSWatcher
  folderTimer?: NodeJS.Timeout
  closing: boolean
  allowClose: boolean
}

const docs = new Map<string, Doc>()
const boundWindows = new WeakSet<BrowserWindow>()
const switchQueues = new WeakMap<BrowserWindow, Promise<unknown>>()
let welcomeWin: BrowserWindow | null = null

const displayName = (path: string): string => basename(path, extname(path))

const isCrowPath = (path: string): boolean => extname(path).toLowerCase() === `.${BUNDLE_EXT}`

function normalizeDocumentPath(input: string): string {
  const path = resolve(input)
  // Pointing at the data.json inside a document opens the document.
  if (basename(path) === DATA_FILE && isCrowPath(dirname(path))) return dirname(path)
  return path
}

function withExt(path: string): string {
  return isCrowPath(path) ? path : `${path}.${BUNDLE_EXT}`
}

function docForPath(path: string): Doc | undefined {
  return [...docs.values()].find((doc) => doc.path === path)
}

function docForWindow(win: BrowserWindow | null | undefined): Doc | undefined {
  return win ? [...docs.values()].find((doc) => doc.win === win) : undefined
}

function focus(win: BrowserWindow): void {
  if (process.platform === 'darwin') app.show()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  app.focus({ steal: true })
}

async function showMessage(
  win: BrowserWindow | null,
  type: 'error' | 'info',
  message: string,
  detail: unknown
): Promise<void> {
  const box = { type, message, detail: detail instanceof Error ? detail.message : String(detail) }
  if (win && !win.isDestroyed()) await dialog.showMessageBox(win, box)
  else await dialog.showMessageBox(box)
}

// ---------------------------------------------------------------------------
// Recent documents
// ---------------------------------------------------------------------------

const MAX_RECENT = 10
const recentFile = (): string => join(app.getPath('userData'), 'recent.json')

let onRecentChanged = (): void => {}
/** Registers what to do when the recent list changes (rebuild the menu). */
export function setRecentListener(listener: () => void): void {
  onRecentChanged = listener
}

/** Called whenever the list may have changed: re-watches its folders and tells
 *  the menu and the welcome window. */
function recentChanged(): void {
  watchRecentFolders()
  onRecentChanged()
  if (welcomeWin && !welcomeWin.isDestroyed()) welcomeWin.webContents.send('documents:recentChanged')
}

function writeRecent(list: string[]): void {
  try {
    writeFileSync(recentFile(), JSON.stringify(list, null, 2), 'utf-8')
  } catch {
    // a lost recent entry isn't worth failing an open over
  }
}

function readRecent(): string[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(recentFile(), 'utf-8'))
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : []
  } catch {
    return []
  }
}

function addRecent(path: string): void {
  app.addRecentDocument(path)
  writeRecent([path, ...readRecent().filter((p) => p !== path)].slice(0, MAX_RECENT))
  recentChanged()
}

/** Recently opened documents that are still where they were. */
export function getRecentDocuments(): RecentDocument[] {
  return readRecent()
    .filter((path) => existsSync(path))
    .map((path) => ({ path, name: displayName(path), displayPath: tildify(path) }))
}

function tildify(path: string): string {
  const home = app.getPath('home')
  return path === home || path.startsWith(home + sep) ? '~' + path.slice(home.length) : path
}

export function clearRecentDocuments(): void {
  app.clearRecentDocuments()
  rmSync(recentFile(), { force: true })
  recentChanged()
}

function removeRecent(path: string): void {
  const list = readRecent()
  const next = list.filter((p) => p !== path)
  if (next.length === list.length) return
  writeRecent(next)
  recentChanged()
}

/** Takes a document off the recent list at the user's request, leaving the file
 *  alone. The system keeps a list of its own (the Dock menu) that can only be
 *  cleared whole, so that one is rebuilt from what's left. */
export function forgetRecentDocument(path: string): void {
  removeRecent(path)
  app.clearRecentDocuments()
  for (const { path: kept } of getRecentDocuments().reverse()) app.addRecentDocument(kept)
}

/** Shows a recent document in Finder (or the platform's file manager). */
function revealRecentDocument(path: string): void {
  if (readRecent().includes(path)) shell.showItemInFolder(path)
}

// Each recent document's folder is watched, so renaming or deleting one in
// Finder updates the list straight away. A rename within the same folder keeps
// the file's inode, which is how the entry follows it to its new name.
const recentWatchers = new Map<string, FSWatcher>()
const recentInodes = new Map<string, number>()
let recentSyncTimer: NodeJS.Timeout | undefined

function inodeOf(path: string): number | undefined {
  try {
    return statSync(path).ino
  } catch {
    return undefined
  }
}

function watchRecentFolders(): void {
  const paths = readRecent()
  recentInodes.clear()
  for (const path of paths) {
    const ino = inodeOf(path)
    if (ino !== undefined) recentInodes.set(path, ino)
  }
  const folders = new Set(paths.map((path) => dirname(path)))
  for (const [folder, watcher] of recentWatchers) {
    if (folders.has(folder)) continue
    watcher.close()
    recentWatchers.delete(folder)
  }
  for (const folder of folders) {
    if (recentWatchers.has(folder)) continue
    try {
      const watcher = watch(folder, () => {
        clearTimeout(recentSyncTimer)
        recentSyncTimer = setTimeout(syncRecent, 200)
      })
      // A folder that's itself deleted errors out; the next sync drops it.
      watcher.on('error', () => {
        watcher.close()
        recentWatchers.delete(folder)
      })
      recentWatchers.set(folder, watcher)
    } catch {
      // the folder is gone or unreadable — nothing to watch
    }
  }
}

/** Finds where a missing recent document was renamed to within its folder. */
function findRenamed(path: string): string | undefined {
  const ino = recentInodes.get(path)
  if (ino === undefined) return undefined
  const folder = dirname(path)
  try {
    for (const name of readdirSync(folder)) {
      const candidate = join(folder, name)
      if (isCrowPath(candidate) && inodeOf(candidate) === ino) return candidate
    }
  } catch {
    // the folder went too
  }
  return undefined
}

function syncRecent(): void {
  const list = readRecent()
  let renamed = false
  const next = list.map((path) => {
    if (existsSync(path)) return path
    const to = findRenamed(path)
    if (!to || list.includes(to)) return path
    renamed = true
    return to
  })
  if (renamed) writeRecent(next)
  recentChanged()
}

/** Keeps the recent list pointing at a document that moved while open. */
function followRecent(from: string, to: string): void {
  const list = readRecent()
  if (!list.includes(from) || isInTrash(to)) return
  writeRecent([...new Set(list.map((path) => (path === from ? to : path)))])
  recentChanged()
}

/** Keeps the recent list pointing at a document or folder renamed in-app. */
function followRecentPrefix(from: string, to: string): void {
  if (isInTrash(to)) return
  const prefix = from.endsWith(sep) ? from : from + sep
  const list = readRecent()
  let changed = false
  const next = list.map((path) => {
    if (path === from) {
      changed = true
      return to
    }
    if (path.startsWith(prefix)) {
      changed = true
      return join(to, path.slice(prefix.length))
    }
    return path
  })
  if (!changed) return
  writeRecent([...new Set(next)])
  recentChanged()
}

/** Updates open documents and recent entries when a workspace item (or a folder
 *  containing open documents) is renamed inside the app. */
export function handlePathRenamed(oldPath: string, newPath: string): void {
  const from = resolve(oldPath)
  const to = resolve(newPath)
  if (from === to) return
  const prefix = from.endsWith(sep) ? from : from + sep

  for (const doc of docs.values()) {
    let nextPath: string | null = null
    if (doc.path === from) nextPath = to
    else if (doc.path.startsWith(prefix)) nextPath = join(to, doc.path.slice(prefix.length))
    if (!nextPath) continue

    const oldName = displayName(doc.path)
    const newName = displayName(nextPath)
    doc.path = nextPath
    switchProjectDir(doc.id, nextPath)
    applyIdentity(doc)
    watchDocument(doc)
    if (!doc.win.isDestroyed()) {
      if (oldName !== newName) doc.win.webContents.send('document:renamed', newName)
      doc.win.webContents.send('document:pathChanged', nextPath)
    }
  }

  followRecentPrefix(from, to)
}

// ---------------------------------------------------------------------------
// Flushing the renderer
// ---------------------------------------------------------------------------

const FLUSH_TIMEOUT_MS = 5000

let flushSeq = 0
const flushWaiters = new Map<number, (error: string | null) => void>()

/**
 * Asks a document window to push any save it's still holding, and waits until
 * it has — otherwise closing a window right after an edit would lose it.
 * Resolves with null once everything is on disk, or with why it isn't. Gives
 * up after a few seconds so a hung renderer can't keep us waiting forever.
 */
function flushRenderer(win: BrowserWindow): Promise<string | null> {
  if (win.isDestroyed()) return Promise.resolve(null)
  if (win.webContents.isCrashed()) return Promise.resolve('The window has stopped working.')
  const token = ++flushSeq
  return new Promise((resolve) => {
    const done = (error: string | null): void => {
      clearTimeout(timeout)
      flushWaiters.delete(token)
      resolve(error)
    }
    const timeout = setTimeout(
      () => done('Crow couldn’t confirm that the latest changes were saved.'),
      FLUSH_TIMEOUT_MS
    )
    flushWaiters.set(token, done)
    win.webContents.send('document:flush', token)
  })
}

/** Asks what to do about a document whose last edits can't be saved. */
async function confirmDiscard(doc: Doc, reason: string): Promise<boolean> {
  focus(doc.win)
  const { response } = await dialog.showMessageBox(doc.win, {
    type: 'warning',
    message: `“${displayName(doc.path)}” couldn’t be saved.`,
    detail: `${reason}\n\nIf you close it now, your latest changes will be lost.`,
    buttons: ['Keep Open', 'Close Without Saving'],
    defaultId: 0,
    cancelId: 0
  })
  return response === 1
}

type Settled = 'saved' | 'discarded' | 'cancelled'

/** Gets a document's last edits onto disk before its window goes. */
async function settle(doc: Doc): Promise<Settled> {
  const error = await flushRenderer(doc.win)
  if (error === null) return 'saved'
  return (await confirmDiscard(doc, error)) ? 'discarded' : 'cancelled'
}

/** Clears out the media nothing references any more. Only for a document
 *  known to be saved: measured against an out-of-date data.json, a file the
 *  user has just added looks like one nobody wants. */
async function sweep(doc: Doc): Promise<void> {
  await sweepUnreferencedMedia(doc.path).catch((err) => {
    console.error('[documents] media sweep failed', err)
  })
}

/** Settles every open document, so the app can quit. Resolves false if the
 *  user chose to keep one that couldn't be saved, in which case nothing has
 *  been closed. */
export async function settleAll(): Promise<boolean> {
  const settled: [Doc, Settled][] = []
  for (const doc of docs.values()) {
    if (doc.allowClose) continue
    const outcome = await settle(doc)
    if (outcome === 'cancelled') return false
    settled.push([doc, outcome])
  }
  for (const [doc, outcome] of settled) {
    if (outcome === 'saved') await sweep(doc)
    doc.allowClose = true
  }
  return true
}

// ---------------------------------------------------------------------------
// Watching for outside changes (e.g. the crow CLI, or a rename in Finder)
// ---------------------------------------------------------------------------

/** Watches a document for someone else replacing its data.json — the window
 *  then catches up — and its folder for the document itself being renamed. */
function watchDocument(doc: Doc): void {
  unwatchDocument(doc)
  const { path } = doc
  try {
    doc.watcher = watch(path, (_event, filename) => {
      if (filename && filename !== DATA_FILE) return
      clearTimeout(doc.watchTimer)
      doc.watchTimer = setTimeout(() => void reloadIfChanged(doc), 200)
    })
    doc.watcher.on('error', () => {}) // the document went; saving finds out
    doc.folderWatcher = watch(dirname(path), () => {
      clearTimeout(doc.folderTimer)
      doc.folderTimer = setTimeout(() => void checkLocation(doc), 200)
    })
    doc.folderWatcher.on('error', () => {})
  } catch (err) {
    console.warn('[documents] could not watch', path, err)
  }
}

function unwatchDocument(doc: Doc): void {
  clearTimeout(doc.watchTimer)
  clearTimeout(doc.folderTimer)
  doc.watcher?.close()
  doc.folderWatcher?.close()
  doc.watcher = undefined
  doc.folderWatcher = undefined
}

async function reloadIfChanged(doc: Doc): Promise<void> {
  const changed = await changedOutside(doc.id).catch(() => false)
  if (changed && !doc.win.isDestroyed()) doc.win.webContents.send('projects:changed')
}

async function checkLocation(doc: Doc): Promise<void> {
  try {
    await locateProject(doc.id) // reports a move to `documentMoved`
  } catch {
    // Gone altogether. The next save will say so.
  }
}

/** An open document was renamed or moved outside the app: follow it. */
function documentMoved(id: string, path: string): void {
  const doc = docs.get(id)
  if (!doc) return
  const from = doc.path
  doc.path = path
  applyIdentity(doc)
  watchDocument(doc)
  followRecent(from, path)
  if (!doc.win.isDestroyed()) {
    doc.win.webContents.send('document:renamed', displayName(path))
    doc.win.webContents.send('document:pathChanged', path)
  }
}

// ---------------------------------------------------------------------------
// Opening, switching, creating, closing
// ---------------------------------------------------------------------------

/**
 * Turns a single-file `.crow` from before documents were packages into one,
 * in place: the package takes the file's name, and the original file is kept
 * beside it as `<name>.crow.zip`. Resolves with the package's path.
 */
async function convertOldFile(path: string, dialogParent: BrowserWindow | null): Promise<string> {
  const staging = `${path}.converting-${randomUUID()}`
  try {
    const project = await extractArchive(path, staging)
    await writeProjectAt(staging, project)
    let kept = `${path}.zip`
    for (let n = 2; existsSync(kept); n++) kept = `${path} ${n}.zip`
    await fs.rename(path, kept)
    await fs.rename(staging, path)
    await showMessage(
      dialogParent,
      'info',
      `“${basename(path)}” was converted to the current document format.`,
      `The original file was kept as “${basename(kept)}”.`
    )
    return path
  } catch (err) {
    await fs.rm(staging, { recursive: true, force: true })
    throw err
  }
}

/** Validates, converts if legacy, reads, and ensures a unique project id for
 *  a `.crow` document on disk. The id is registered before this resolves, so
 *  that a copy of the same document being opened at the same moment can't be
 *  given it too; a caller that then doesn't open it has to unregister it. */
async function prepareDocument(
  input: string,
  dialogParent: BrowserWindow | null
): Promise<{ path: string; project: Project } | null> {
  let path = input
  try {
    if (!isCrowPath(path)) throw new Error('Only .crow documents can be opened.')
    if ((await fs.stat(path)).isFile()) path = await convertOldFile(path, dialogParent)
    let version = await dataVersion(join(path, DATA_FILE))
    let project = await readProjectAt(path)
    // Media urls carry the project id, so two open documents can't share one
    // — a copied document would otherwise be read from its original's folder.
    // The copy gets a fresh id, written back so its urls stay consistent.
    if (!SAFE_ID.test(project.id ?? '') || isProjectOpen(project.id)) {
      project = remapAssetUrls(project, project.id, randomUUID())
      version = await writeProjectAt(path, project)
    }
    registerProjectDir(project.id, path, { project, version })
    return { path, project }
  } catch (err) {
    await showMessage(dialogParent, 'error', `Couldn't open “${basename(path)}”.`, err)
    return null
  }
}

/** Attaches close/closed lifecycle handlers once per window, looking up
 *  whichever document that window currently owns. */
function bindWindowLifecycle(win: BrowserWindow): void {
  if (boundWindows.has(win)) return
  boundWindows.add(win)

  win.on('close', (e) => {
    const doc = docForWindow(win)
    if (!doc || doc.allowClose) return
    e.preventDefault()
    if (doc.closing) return
    doc.closing = true
    void settle(doc).then(async (outcome) => {
      doc.closing = false
      if (outcome === 'cancelled') return
      if (outcome === 'saved') await sweep(doc)
      doc.allowClose = true
      if (!win.isDestroyed()) win.close()
    })
  })

  win.on('closed', () => {
    if (welcomeWin === win) welcomeWin = null
    const doc = docForWindow(win)
    if (!doc) return
    unwatchDocument(doc)
    docs.delete(doc.id)
    unregisterProjectDir(doc.id)
  })
}

/** Flushes and pauses file watching for a document about to be moved to Trash. */
export async function pauseDocumentForTrash(
  path: string
): Promise<{ ok: true; doc?: Doc } | { ok: false; error: string }> {
  const doc = docForPath(resolve(path))
  if (!doc) return { ok: true }
  if (doc.closing) return { ok: false, error: 'This document is currently closing.' }
  await flushRenderer(doc.win)
  unwatchDocument(doc)
  return { ok: true, doc }
}

/** Restores file watching if moving a document to Trash failed. */
export function resumeDocumentAfterTrashFailure(doc: Doc | undefined): void {
  if (!doc || docs.get(doc.id) !== doc || doc.win.isDestroyed()) return
  watchDocument(doc)
}

/** Cleans up document/recent state after a document has been moved to Trash.
 *  Returns the document id if it was open in `senderWin` so the renderer can
 *  return that window to the welcome screen. */
export function finishDocumentAfterTrash(
  path: string,
  doc: Doc | undefined,
  senderWin: BrowserWindow | null
): string | undefined {
  removeRecent(resolve(path))
  if (!doc || docs.get(doc.id) !== doc) return undefined

  unwatchDocument(doc)
  docs.delete(doc.id)
  unregisterProjectDir(doc.id)

  if (senderWin && doc.win === senderWin) {
    if (!doc.win.isDestroyed()) {
      doc.win.setTitle('Crow')
      if (process.platform === 'darwin') doc.win.setRepresentedFilename('')
      welcomeWin = doc.win
    }
    return doc.id
  }

  doc.allowClose = true
  if (!doc.win.isDestroyed()) doc.win.close()
  return undefined
}

/** Documents on their way into a window of their own, by path. */
const opening = new Map<string, Promise<void>>()
/** Documents a window is on its way to switching to, by path. */
const switching = new Map<string, Promise<void>>()

export function openDocument(input: string): Promise<void> {
  const path = normalizeDocumentPath(input)

  // Opening takes a few steps, and a second request for the same document in
  // the middle of them would otherwise take it for a copy of itself.
  const underway = opening.get(path)
  if (underway) return underway
  const run = (async () => {
    // If a window is switching to it, that's the window to bring forward. No
    // other switch can start while this one is listed in `opening`.
    await switching.get(path)
    await openDocumentAt(path)
  })().finally(() => opening.delete(path))
  opening.set(path, run)
  return run
}

async function openDocumentAt(path: string): Promise<void> {
  const existing = docForPath(path)
  if (existing) {
    focus(existing.win)
    return
  }

  const prepared = await prepareDocument(path, focusedAppWindow() ?? welcomeWin)
  if (!prepared) return

  const { project, path: resolvedPath } = prepared
  const id = project.id
  const win = createWindow(`/project/${id}?standalone=1`)
  const doc: Doc = { id, path: resolvedPath, win, closing: false, allowClose: false }
  docs.set(id, doc)
  bindWindowLifecycle(win)
  applyIdentity(doc)
  watchDocument(doc)
  addRecent(resolvedPath)
}

/** Switches `win` in-place to `input`. Settles any currently open document in
 *  `win` first, keeping it open if the switch is cancelled or the target fails
 *  to open. If `input` is already open in another window, focuses that window. */
export function switchDocument(
  win: BrowserWindow | null | undefined,
  input: string
): Promise<SwitchDocumentResult> {
  if (!win || win.isDestroyed()) return Promise.resolve({ status: 'error' })
  const prev = switchQueues.get(win) ?? Promise.resolve()
  const run = prev.then(() => switchDocumentNow(win, input))
  switchQueues.set(
    win,
    run.catch(() => {})
  )
  return run
}

async function switchDocumentNow(
  win: BrowserWindow,
  input: string
): Promise<SwitchDocumentResult> {
  if (win.isDestroyed()) return { status: 'cancelled' }
  const path = normalizeDocumentPath(input)

  // Wait while this path is mid-open from Finder or File → Open…, or another
  // window is switching to it.
  for (;;) {
    const underway = opening.get(path) ?? switching.get(path)
    if (!underway) break
    await underway.catch(() => {})
  }
  const run = switchDocumentTo(win, path)
  const settled = run.then(
    () => {},
    () => {}
  )
  switching.set(path, settled)
  try {
    return await run
  } finally {
    switching.delete(path)
  }
}

async function switchDocumentTo(win: BrowserWindow, path: string): Promise<SwitchDocumentResult> {
  if (win.isDestroyed()) return { status: 'cancelled' }

  const existing = docForPath(path)
  if (existing) {
    if (existing.win === win) {
      return { status: 'already-open', id: existing.id, path: existing.path }
    }
    focus(existing.win)
    return { status: 'focused-other' }
  }

  const current = docForWindow(win)
  if (current?.closing) return { status: 'cancelled' }

  // Prepare while `current` is still registered so a duplicate `.crow` copy
  // sharing `current.id` gets a fresh id and never collides in renderer cache.
  const prepared = await prepareDocument(path, win)
  if (!prepared) return { status: 'error' }
  const { project, path: resolvedPath } = prepared
  const id = project.id

  // Only now that the new document is ready is the old one settled: it can be
  // edited for as long as it's on screen, and loading may take a while.
  if (!(await letGo(current, win))) {
    unregisterProjectDir(id)
    return { status: 'cancelled' }
  }
  // Nothing may be awaited from here on, or an edit could slip in between.
  if (current) {
    unwatchDocument(current)
    docs.delete(current.id)
    unregisterProjectDir(current.id)
  }

  const doc: Doc = { id, path: resolvedPath, win, closing: false, allowClose: false }
  docs.set(id, doc)
  bindWindowLifecycle(win)

  // If this was the welcome window, promote it to a document window.
  if (welcomeWin === win) welcomeWin = null

  applyIdentity(doc)
  watchDocument(doc)
  addRecent(resolvedPath)
  return { status: 'switched', id, path: resolvedPath }
}

/** Gets the document `win` is about to switch away from onto disk and tidied
 *  up. Resolves false if the window has to stay on it after all. */
async function letGo(current: Doc | undefined, win: BrowserWindow): Promise<boolean> {
  if (current) {
    const outcome = await settle(current)
    if (outcome === 'cancelled') return false
    if (outcome === 'saved') {
      await sweep(current)
      // Once more, for an edit made while that was going on.
      if ((await settle(current)) === 'cancelled') return false
    }
  }
  return !win.isDestroyed()
}

export function getDocumentPath(id: string): string | null {
  return docs.get(id)?.path ?? null
}

function applyIdentity(doc: Doc): void {
  if (doc.win.isDestroyed()) return
  doc.win.setTitle(displayName(doc.path))
  if (process.platform === 'darwin') doc.win.setRepresentedFilename(doc.path)
}

/** The project as the renderer sees it: named after its document. */
export async function getDocumentProject(id: string): Promise<Project> {
  const project = await getProject(id)
  const doc = docs.get(id)
  return doc ? { ...project, name: displayName(doc.path) } : project
}

export async function openDocumentDialog(parent?: BrowserWindow | null): Promise<void> {
  const options = {
    title: 'Open',
    // A packaged build registers .crow as a package type, so macOS offers
    // documents as files; openDirectory also lets them be picked where it
    // isn't registered (a dev build), and is the only way elsewhere.
    properties:
      process.platform === 'darwin'
        ? (['openFile', 'openDirectory', 'multiSelections'] as const)
        : (['openDirectory', 'multiSelections'] as const),
    filters: [{ name: 'Crow Document', extensions: [BUNDLE_EXT] }]
  }
  const result = parent
    ? await dialog.showOpenDialog(parent, { ...options, properties: [...options.properties] })
    : await dialog.showOpenDialog({ ...options, properties: [...options.properties] })
  if (result.canceled) return
  for (const path of result.filePaths) await openDocument(path)
}

/** Asks where to put a document, and returns its path — or null if cancelled.
 *  Something may already be there: the save panel has asked whether to replace
 *  it, so whoever writes the document does, with `moveIntoPlace`. */
async function pickNewPath(
  parent: BrowserWindow | null | undefined,
  title: string,
  defaultPath: string,
  buttonLabel?: string
): Promise<string | null> {
  const options = {
    title,
    buttonLabel,
    defaultPath,
    filters: [{ name: 'Crow Document', extensions: [BUNDLE_EXT] }]
  }
  const result = parent
    ? await dialog.showSaveDialog(parent, options)
    : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return null
  const path = resolve(withExt(result.filePath))

  const open = docForPath(path)
  if (open) {
    await showMessage(parent ?? null, 'error', `“${basename(path)}” is open.`, 'Close it first to replace it.')
    return null
  }
  return path
}

async function createEmptyDocumentAt(path: string): Promise<void> {
  const staging = stagingPath(path)
  try {
    await fs.mkdir(staging, { recursive: true })
    await writeProjectAt(staging, newProject(displayName(path)))
    await moveIntoPlace(staging, path)
  } catch (err) {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {})
    throw err
  }
}

/** Creates an empty document where the user picks and opens it. Every window
 *  is backed by a real document from the start. */
export async function newDocument(parent?: BrowserWindow | null): Promise<void> {
  const path = await pickNewPath(
    parent,
    'New Document',
    join(app.getPath('documents'), `Untitled.${BUNDLE_EXT}`),
    'Create'
  )
  if (!path) return
  try {
    await createEmptyDocumentAt(path)
  } catch (err) {
    await showMessage(parent ?? null, 'error', `Couldn't create “${basename(path)}”.`, err)
    return
  }
  await openDocument(path)
}

/** Creates a new document defaulting to `folderPath` and switches `win` to it. */
export async function newDocumentInFolder(
  win: BrowserWindow,
  folderPath: string
): Promise<SwitchDocumentResult> {
  const path = await pickNewPath(
    win,
    'New Document',
    join(folderPath, `Untitled.${BUNDLE_EXT}`),
    'Create'
  )
  if (!path) return { status: 'cancelled' }
  try {
    await createEmptyDocumentAt(path)
  } catch (err) {
    await showMessage(win, 'error', `Couldn't create “${basename(path)}”.`, err)
    return { status: 'error' }
  }
  return switchDocument(win, path)
}

/** Every edit is already on disk; Save just pushes one still in the
 *  renderer's short debounce, for anyone who presses ⌘S out of habit. */
export async function saveDocument(win: BrowserWindow | null | undefined): Promise<void> {
  const doc = docForWindow(win)
  if (doc) await flushRenderer(doc.win)
}

/** Shows the window's document in Finder. */
export function revealDocumentOf(win: BrowserWindow | null | undefined): void {
  const doc = docForWindow(win)
  if (doc) shell.showItemInFolder(doc.path)
}

/** The menu a Mac document window's title has: the document, and each folder it's
 *  in, up to the disk. Choosing one shows it in Finder. */
async function showPathMenu(win: BrowserWindow | null): Promise<void> {
  const doc = docForWindow(win)
  if (!win || !doc) return
  const paths = [doc.path]
  while (dirname(paths[paths.length - 1]) !== paths[paths.length - 1]) {
    paths.push(dirname(paths[paths.length - 1]))
  }
  const items = await Promise.all(
    paths.map(async (path, index) => ({
      label: index === 0 ? displayName(path) : basename(path) || path,
      icon: await app.getFileIcon(path, { size: 'small' }).catch(() => undefined),
      click: () => (index === 0 ? shell.showItemInFolder(path) : void shell.openPath(path))
    }))
  )
  if (!win.isDestroyed()) Menu.buildFromTemplate(items).popup({ window: win })
}

/** Copies a document's folder. Permissions are copied too, and one that can't
 *  be written to is a reason to make a copy — so the copy's folders are made
 *  writable. */
async function copyDocument(from: string, to: string): Promise<void> {
  await fs.cp(from, to, { recursive: true })
  await fs.chmod(to, 0o755)
  for (const entry of await fs.readdir(to, { withFileTypes: true })) {
    if (entry.isDirectory()) await fs.chmod(join(to, entry.name), 0o755)
  }
}

/** Copies the document to a new place and carries on editing the copy. */
export async function saveDocumentAs(win: BrowserWindow | null | undefined): Promise<void> {
  const doc = docForWindow(win)
  if (!doc) return
  const path = await pickNewPath(doc.win, 'Save As', doc.path)
  if (!path || path === doc.path) return

  const unsaved = await flushRenderer(doc.win)
  const staging = stagingPath(path)
  try {
    // Save As is also the way out when the document can't be saved where it
    // is — even if it's gone, in which case what's left of it is the project
    // itself, without its media.
    const source = await locateProject(doc.id).catch(() => null)
    if (source) await copyDocument(source, staging)
    else await fs.mkdir(staging, { recursive: true })
    const project =
      (source && (await readProjectAt(staging).catch(() => null))) || lastSyncedProject(doc.id)
    if (!project) throw new Error('There’s nothing left of it to save.')
    await writeProjectAt(staging, { ...project, name: displayName(path) })
    await moveIntoPlace(staging, path)
  } catch (err) {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {})
    await showMessage(doc.win, 'error', `Couldn't save “${basename(path)}”.`, err)
    return
  }

  doc.path = path
  switchProjectDir(doc.id, path)
  applyIdentity(doc)
  watchDocument(doc)
  addRecent(path)
  // The renderer holds the whole project and saves it whole, so it has to
  // learn the new name or its next save would put the old one back.
  doc.win.webContents.send('document:renamed', displayName(path))
  doc.win.webContents.send('document:pathChanged', path)
  // Edits that couldn't be saved to the old place go into the new one.
  if (unsaved !== null) await flushRenderer(doc.win)
}

/** The window shown when no document is open. */
export function showWelcome(): void {
  if (welcomeWin && !welcomeWin.isDestroyed()) {
    focus(welcomeWin)
    return
  }
  const win = createWindow('/')
  win.setTitle('Crow')
  welcomeWin = win
  win.on('closed', () => {
    if (welcomeWin === win) welcomeWin = null
  })
}

export function hasOpenDocuments(): boolean {
  return docs.size > 0
}

export function registerDocumentIpc(): void {
  setMovedListener(documentMoved)
  ipcMain.on('document:flushed', (_e, token: number, error: string | null) =>
    flushWaiters.get(token)?.(error)
  )
  ipcMain.handle('documents:new', (e) => newDocument(BrowserWindow.fromWebContents(e.sender)))
  ipcMain.handle('documents:open', (e, path?: string) =>
    path ? openDocument(path) : openDocumentDialog(BrowserWindow.fromWebContents(e.sender))
  )
  ipcMain.handle('documents:switch', (e, path: string) =>
    switchDocument(BrowserWindow.fromWebContents(e.sender), path)
  )
  ipcMain.handle('documents:pathMenu', (e) =>
    showPathMenu(BrowserWindow.fromWebContents(e.sender))
  )
  ipcMain.handle('documents:path', (_e, id: string) => getDocumentPath(id))
  ipcMain.handle('documents:recent', () => getRecentDocuments())
  ipcMain.handle('documents:summary', (_e, path: string) =>
    readRecent().includes(path) ? readDocumentSummary(path) : null
  )
  ipcMain.handle('documents:forgetRecent', (_e, path: string) => forgetRecentDocument(path))
  ipcMain.handle('documents:reveal', (_e, path: string) => revealRecentDocument(path))
  watchRecentFolders()
}
