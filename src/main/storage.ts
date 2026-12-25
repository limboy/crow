import { promises as fs } from 'fs'
import { basename, dirname, join } from 'path'
import { randomUUID } from 'crypto'
import { mergeProjects } from '@shared/merge'
import { migrateProject } from '@shared/migrate'
import type { LegacyProject, Project } from '@shared/types'
import { DATA_FILE, dataVersion, replaceData } from './dataFile'
import { findMoved, identityOf, isInTrash, sameFolder, type FolderIdentity } from './locate'

export { DATA_FILE }

export const SAFE_ID = /^[a-zA-Z0-9-]+$/

/** The media folders inside a document, and the url scheme each one's files
 *  are referenced by from inside the project. */
export const MEDIA_FOLDERS: Record<string, string> = {
  images: 'app-image',
  audio: 'app-audio',
  video: 'app-video',
  attachments: 'app-attachment'
}

/**
 * A `.crow` document is a directory — a package, which Finder shows as a
 * single file:
 *
 *   Name.crow/
 *   ├── data.json      the project
 *   ├── images/ audio/ video/ attachments/
 *
 * Everything reads and writes inside it directly. Media is referenced as
 * `app-image:///<projectId>/<name>` (etc.), so the protocol handlers need to
 * know which directory each open project id lives in; `openProjects` has that.
 */
interface OpenProject {
  dir: string
  /** Recognises the directory after it's been renamed or moved. */
  identity?: FolderIdentity
  /** The project as this app and the file last agreed on it — what an outside
   *  change is measured against. */
  base?: Project
  /** Which `data.json` that was. Undefined means "not known to match". */
  version?: string
  /** Reads and writes of one document run one at a time, in order. */
  queue: Promise<unknown>
}

const openProjects = new Map<string, OpenProject>()

let onMoved = (_id: string, _dir: string): void => {}
/** Registers what to do when an open document turns up somewhere else. */
export function setMovedListener(listener: (id: string, dir: string) => void): void {
  onMoved = listener
}

export function registerProjectDir(
  id: string,
  dir: string,
  initial?: { project: Project; version?: string | null }
): void {
  openProjects.set(id, {
    dir,
    identity: identityOf(dir),
    base: initial?.project,
    version: initial?.version ?? undefined,
    queue: Promise.resolve()
  })
}

/** Points an open document at a copy of itself (Save As). What the window was
 *  last in step with is kept, so nothing that changed on the way is lost. */
export function switchProjectDir(id: string, dir: string): void {
  const open = openProject(id)
  open.dir = dir
  open.identity = identityOf(dir)
  open.version = undefined
}

export function unregisterProjectDir(id: string): void {
  openProjects.delete(id)
}

export function isProjectOpen(id: string): boolean {
  return openProjects.has(id)
}

/** Throws for any id that isn't open, so a renderer can only ever read or
 *  write the documents actually open. */
function openProject(id: string): OpenProject {
  const open = openProjects.get(id)
  if (!open) throw new Error(`No open document has id ${id}`)
  return open
}

/** The directory of an open document, as last known. */
export function projectDir(id: string): string {
  return openProject(id).dir
}

/** The last version of an open document this app and its file agreed on. */
export function lastSyncedProject(id: string): Project | undefined {
  return openProject(id).base
}

/**
 * The directory of an open document, looked for if it's no longer where it
 * was: a document renamed or moved in Finder while open keeps saving into the
 * same document, rather than failing or starting a second one.
 */
export async function locateProject(id: string): Promise<string> {
  const open = openProject(id)
  const current = identityOf(open.dir)
  if (open.identity && sameFolder(current, open.identity)) return open.dir

  const found = open.identity && (await findMoved(open.dir, open.identity))
  // Something else took its place, and the original was thrown away: that's
  // the document being replaced, not moved to the Trash.
  if (found && !(current && isInTrash(found))) {
    open.dir = found
    onMoved(id, found)
    return found
  }
  if (current) {
    open.identity = current
    return open.dir
  }
  throw Object.assign(new Error(`ENOENT: the document is no longer at ${open.dir}`), {
    code: 'ENOENT'
  })
}

/** One of an open document's media folders, created if need be. Never creates
 *  the document itself: if it has gone missing, this throws. */
export async function mediaDir(id: string, folder: string): Promise<string> {
  const dir = join(await locateProject(id), folder)
  await fs.mkdir(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'EEXIST') throw err
  })
  return dir
}

/** Reads a document's project, migrated to the current shape. Throws if the
 *  directory doesn't hold a readable one. */
export async function readProjectAt(dir: string): Promise<Project> {
  let parsed: (Project & Partial<LegacyProject>) | null
  try {
    parsed = JSON.parse(await fs.readFile(join(dir, DATA_FILE), 'utf-8'))
  } catch {
    throw new Error(`There's no readable ${DATA_FILE} in it.`)
  }
  const hasTables = Array.isArray(parsed?.tables)
  const hasLegacyTable =
    Array.isArray(parsed?.fields) && Array.isArray(parsed?.records) && Array.isArray(parsed?.views)
  if (!parsed || typeof parsed.name !== 'string' || (!hasTables && !hasLegacyTable)) {
    throw new Error(`Its ${DATA_FILE} isn't a Crow project.`)
  }
  return migrateProject(parsed, { inPlace: true })
}

/** Writes a project into a document nobody else is using. */
export async function writeProjectAt(dir: string, project: Project): Promise<string | null> {
  return replaceData(dir, project)
}

/** A folder to build a document in before it takes `path`'s place. */
export function stagingPath(path: string): string {
  return join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`)
}

/** Puts a finished document at `target`. Anything already there is only
 *  deleted once the new one is in place, and put back if that fails. */
export async function moveIntoPlace(staging: string, target: string): Promise<void> {
  const aside = stagingPath(target)
  const replacing = await fs.rename(target, aside).then(
    () => true,
    (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return false
      throw err
    }
  )
  try {
    await fs.rename(staging, target)
  } catch (err) {
    if (replacing) await fs.rename(aside, target)
    throw err
  }
  if (replacing) await fs.rm(aside, { recursive: true, force: true })
}

function enqueue<T>(open: OpenProject, task: () => Promise<T>): Promise<T> {
  const run = open.queue.then(task)
  open.queue = run.catch(() => {})
  return run
}

export async function getProject(id: string): Promise<Project> {
  const open = openProject(id)
  return enqueue(open, async () => {
    const dir = await locateProject(id)
    // Read before the contents: if the file is replaced in between, the next
    // save sees a version it doesn't know and merges, which is harmless.
    const version = await dataVersion(join(dir, DATA_FILE))
    if (open.base && open.version !== undefined && version === open.version) {
      return open.base
    }
    const project = await readProjectAt(dir)
    open.base = project
    open.version = version ?? undefined
    return project
  })
}

/** Whether an open document's `data.json` was written by someone else since
 *  this app last read or wrote it. */
export async function changedOutside(id: string): Promise<boolean> {
  const open = openProject(id)
  return enqueue(open, async () => {
    const version = await dataVersion(join(open.dir, DATA_FILE))
    return version !== null && version !== open.version
  })
}

const MAX_SAVE_ATTEMPTS = 10

/**
 * Saves an open document. If its file was changed by someone else in the
 * meantime, their changes are merged in rather than overwritten, and the
 * merged project is returned so the window can catch up; null otherwise.
 */
export async function saveProject(project: Project): Promise<Project | null> {
  const open = openProject(project.id)
  return enqueue(open, async () => {
    const dir = await locateProject(project.id)
    const target = join(dir, DATA_FILE)
    for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
      const found = await dataVersion(target)
      let next = project
      if (found !== null && found !== open.version && open.base) {
        try {
          next = mergeProjects(open.base, project, await readProjectAt(dir))
        } catch {
          // Someone left it unreadable. The window has a complete copy, so
          // that wins — but theirs is kept, in case it was worth something.
          await fs.copyFile(target, join(dir, 'data.unreadable.json')).catch(() => {})
        }
      }
      const version = await replaceData(dir, next, found)
      if (version === null) continue // changed again while writing
      open.base = next
      open.version = version
      return next === project ? null : next
    }
    throw new Error('Something else keeps changing this document.')
  })
}

/**
 * Points the project's `app-*:///` urls at a new id. Done over the serialized
 * project so it covers every place a url can sit without walking the
 * structure by hand; external http urls don't match.
 */
export function remapAssetUrls(project: Project, fromId: string, toId: string): Project {
  if (fromId === toId) return { ...project, id: toId }
  let remapped = JSON.stringify(project)
  for (const scheme of Object.values(MEDIA_FOLDERS)) {
    remapped = remapped.replaceAll(`${scheme}:///${fromId}/`, `${scheme}:///${toId}/`)
  }
  return { ...(JSON.parse(remapped) as Project), id: toId }
}

/** Every `<folder>/<name>` the serialized project points at. */
function referencedMedia(serialized: string): Set<string> {
  const referenced = new Set<string>()
  for (const [folder, scheme] of Object.entries(MEDIA_FOLDERS)) {
    for (const [, name] of serialized.matchAll(new RegExp(`${scheme}:///[^/"]+/([^"?#]+)`, 'g'))) {
      let decoded = name
      try {
        decoded = decodeURIComponent(name)
      } catch {
        // malformed escape: match it literally rather than sweeping it
      }
      referenced.add(`${folder}/${decoded}`)
    }
  }
  return referenced
}

/** Files younger than this are never swept: the CLI copies a file in before
 *  it writes the data.json that references it. */
const SWEEP_GRACE_MS = 60 * 1000

/**
 * Deletes media files the document no longer references.
 *
 * Run when a window closes, not on every save: while the window is open, an
 * undo can put a removed image back, and its file has to still be there.
 * Undo history ends with the window, and after that an unreferenced file has
 * no way back — keeping it would only make the document grow forever.
 */
export async function sweepUnreferencedMedia(dir: string): Promise<void> {
  let serialized: string
  try {
    serialized = await fs.readFile(join(dir, DATA_FILE), 'utf-8')
  } catch {
    return // no readable project: sweeping against it would delete everything
  }
  const referenced = referencedMedia(serialized)
  const cutoff = Date.now() - SWEEP_GRACE_MS
  await sweepAbandonedWrites(dir, cutoff)
  for (const folder of Object.keys(MEDIA_FOLDERS)) {
    let names: string[]
    try {
      names = await fs.readdir(join(dir, folder))
    } catch {
      continue
    }
    for (const name of names) {
      if (referenced.has(`${folder}/${name}`)) continue
      const path = join(dir, folder, name)
      try {
        const stat = await fs.stat(path)
        if (!stat.isFile() || stat.mtimeMs > cutoff) continue
        await fs.rm(path, { force: true })
      } catch {
        // unreadable or already gone — leave it
      }
    }
  }
}

/** Clears what a write that was cut short (a crash, a power cut) left behind. */
async function sweepAbandonedWrites(dir: string, cutoff: number): Promise<void> {
  for (const name of await fs.readdir(dir).catch(() => [])) {
    if (!name.startsWith(`${DATA_FILE}.`) || !name.endsWith('.tmp')) continue
    const path = join(dir, name)
    const stat = await fs.stat(path).catch(() => null)
    if (stat && stat.mtimeMs <= cutoff) await fs.rm(path, { force: true }).catch(() => {})
  }
}
