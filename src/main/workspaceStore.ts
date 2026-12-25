import {
  existsSync,
  mkdirSync,
  promises as fs,
  readdirSync,
  readFileSync,
  statSync,
  watch,
  writeFileSync,
  type Dirent,
  type FSWatcher
} from 'fs'
import { basename, dirname, extname, join, resolve, sep } from 'path'
import type {
  WorkspaceAddResult,
  WorkspaceDocumentItem,
  WorkspaceFolderItem,
  WorkspaceNode,
  WorkspaceRenameResult,
  WorkspaceState
} from '@shared/types'
import { BUNDLE_EXT } from './archive'
import { DATA_FILE } from './dataFile'

export interface WorkspaceStoredEntry {
  path: string
  kind: 'folder' | 'document'
}

const MAX_SCAN_DEPTH = 12
const MAX_DIRS_PER_ROOT = 5000
const WATCH_DEBOUNCE_MS = 200
const SKIP_DIR_NAMES = new Set(['node_modules'])

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function isCrowName(name: string): boolean {
  return extname(name).toLowerCase() === `.${BUNDLE_EXT}`
}

export function documentDisplayName(path: string): string {
  return basename(path, extname(path))
}

/** True when a relative watcher filename sits *inside* a `.crow` package
 *  (e.g. `Notes.crow/data.json`), rather than being the `.crow` package itself.
 *  Editing a document writes inside it constantly; those writes shouldn't
 *  trigger a full workspace rescan. */
export function isInsideCrowSubpath(filename: string): boolean {
  const parts = filename.split(/[/\\]+/).filter(Boolean)
  if (parts.length === 0) return false
  if (parts[parts.length - 1].startsWith('.')) return true
  return parts.length > 1 && parts.slice(0, -1).some((part) => isCrowName(part))
}

function defaultTildify(path: string, homeDir?: string): string {
  if (!homeDir) return path
  return path === homeDir || path.startsWith(homeDir + sep)
    ? '~' + path.slice(homeDir.length)
    : path
}

function isUnderDir(candidate: string, dir: string): boolean {
  if (candidate === dir) return true
  const prefix = dir.endsWith(sep) ? dir : dir + sep
  return candidate.startsWith(prefix)
}

function inodeKeyOf(path: string): string | undefined {
  try {
    const { dev, ino } = statSync(path)
    return `${dev}:${ino}`
  } catch {
    return undefined
  }
}

/** Classifies a filesystem path as a workspace folder or `.crow` document, or
 *  null if it doesn't exist or isn't a supported workspace entry. */
export async function classifyWorkspacePath(input: string): Promise<WorkspaceStoredEntry | null> {
  if (!input || typeof input !== 'string') return null
  let path = resolve(input)
  if (basename(path) === DATA_FILE && isCrowName(dirname(path))) {
    path = dirname(path)
  }
  let stat
  try {
    stat = await fs.stat(path)
  } catch {
    return null
  }
  if (isCrowName(path)) {
    return { path, kind: 'document' }
  }
  if (stat.isDirectory()) {
    return { path, kind: 'folder' }
  }
  return null
}

/** Splits dropped filesystem paths into workspace folders and `.crow` documents
 *  (deduplicated), counting anything else as ignored. */
export async function partitionDroppedPaths(paths: string[]): Promise<{
  folders: string[]
  documents: string[]
  ignored: number
}> {
  const folders: string[] = []
  const documents: string[] = []
  const seenDocs = new Set<string>()
  let ignored = 0

  for (const input of paths) {
    const classified = await classifyWorkspacePath(input)
    if (!classified) {
      ignored += 1
    } else if (classified.kind === 'folder') {
      folders.push(classified.path)
    } else if (!seenDocs.has(classified.path)) {
      seenDocs.add(classified.path)
      documents.push(classified.path)
    }
  }

  return { folders, documents, ignored }
}

function sortNodes(nodes: WorkspaceNode[]): WorkspaceNode[] {
  return nodes.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
    return collator.compare(a.name, b.name)
  })
}

interface ScanBudget {
  remaining: number
  visitedDirs: Set<string>
  discoveredDirs: Set<string>
}

async function scanDirectory(
  dirPath: string,
  depth: number,
  budget: ScanBudget,
  tildify: (p: string) => string
): Promise<WorkspaceNode[]> {
  if (depth > MAX_SCAN_DEPTH || budget.remaining <= 0) return []
  budget.remaining -= 1

  let realDir: string
  try {
    realDir = await fs.realpath(dirPath)
  } catch {
    return []
  }
  if (budget.visitedDirs.has(realDir)) return []
  budget.visitedDirs.add(realDir)
  budget.discoveredDirs.add(dirPath)

  let entries: Dirent[]
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true })
  } catch {
    return []
  }

  const children: WorkspaceNode[] = []
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const fullPath = join(dirPath, entry.name)

    if (isCrowName(entry.name)) {
      // Treat both `.crow` package directories and legacy single-file `.crow`
      // archives as leaf documents; never recurse into a `.crow` package.
      if (entry.isSymbolicLink()) {
        const targetExists = await fs.stat(fullPath).then(
          () => true,
          () => false
        )
        if (!targetExists) continue
      }
      children.push({
        kind: 'document',
        path: fullPath,
        name: documentDisplayName(fullPath),
        displayPath: tildify(fullPath)
      })
      continue
    }

    let isDir = entry.isDirectory()
    if (!isDir && entry.isSymbolicLink()) {
      isDir = await fs.stat(fullPath).then(
        (s) => s.isDirectory(),
        () => false
      )
    }
    if (!isDir || SKIP_DIR_NAMES.has(entry.name)) continue

    const subChildren = await scanDirectory(fullPath, depth + 1, budget, tildify)
    if (subChildren.length > 0) {
      children.push({
        kind: 'folder',
        path: fullPath,
        name: entry.name,
        displayPath: tildify(fullPath),
        children: subChildren
      })
    }
  }

  return sortNodes(children)
}

export interface WorkspaceStoreOptions {
  /** JSON file where top-level pinned workspace entries are persisted. */
  filePath: string
  /** Optional home directory used to shorten display paths with `~`. */
  homeDir?: string
  /** Called immediately after an item is renamed on disk via `rename()`. */
  onRenamed?: (oldPath: string, newPath: string) => void
  /** Called (debounced) when workspace entries or watched folders change. */
  onChange?: () => void
}

/**
 * Manages the single persistent workspace: pinned folders and `.crow` documents,
 * recursive folder scanning (pruning empty subfolders), and live filesystem
 * watching so added/renamed/deleted `.crow` documents appear automatically.
 */
export class WorkspaceStore {
  private readonly filePath: string
  private readonly homeDir?: string
  private readonly onRenamed?: (oldPath: string, newPath: string) => void
  private readonly onChange?: () => void
  private readonly tildify: (p: string) => string

  /** Watchers keyed by watched directory path. */
  private readonly watchers = new Map<string, { watcher: FSWatcher; recursive: boolean }>()
  /** Last known inode key per top-level entry path, to follow same-folder renames. */
  private readonly entryInodes = new Map<string, string>()
  private lastSignature: string | null = null
  private watchTimer?: NodeJS.Timeout
  private disposed = false

  constructor(options: WorkspaceStoreOptions) {
    this.filePath = options.filePath
    this.homeDir = options.homeDir
    this.onRenamed = options.onRenamed
    this.onChange = options.onChange
    this.tildify = (p) => defaultTildify(p, this.homeDir)
  }

  readEntries(): WorkspaceStoredEntry[] {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.filePath, 'utf-8'))
      const raw =
        Array.isArray(parsed)
          ? parsed
          : parsed && typeof parsed === 'object' && Array.isArray((parsed as { entries?: unknown }).entries)
            ? (parsed as { entries: unknown[] }).entries
            : []
      const seen = new Set<string>()
      const entries: WorkspaceStoredEntry[] = []
      for (const item of raw) {
        if (
          !item ||
          typeof item !== 'object' ||
          typeof (item as { path?: unknown }).path !== 'string' ||
          ((item as { kind?: unknown }).kind !== 'folder' &&
            (item as { kind?: unknown }).kind !== 'document')
        ) {
          continue
        }
        const path = resolve((item as { path: string }).path)
        if (seen.has(path)) continue
        seen.add(path)
        entries.push({ path, kind: (item as { kind: 'folder' | 'document' }).kind })
      }
      return entries
    } catch {
      return []
    }
  }

  private writeEntries(entries: WorkspaceStoredEntry[]): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      writeFileSync(this.filePath, JSON.stringify({ entries }, null, 2), 'utf-8')
    } catch (err) {
      console.error('[workspace] failed to persist workspace entries', err)
    }
  }

  hasItems(): boolean {
    return this.readEntries().length > 0
  }

  /** Whether `targetPath` is a pinned entry or sits inside a pinned folder. */
  isPathInWorkspace(targetPath: string): boolean {
    const resolved = resolve(targetPath)
    for (const entry of this.readEntries()) {
      if (entry.path === resolved) return true
      if (entry.kind === 'folder' && isUnderDir(resolved, entry.path)) return true
    }
    return false
  }

  /** Whether `folderPath` is a pinned folder or a subfolder inside one. */
  isFolderInWorkspace(folderPath: string): boolean {
    const resolved = resolve(folderPath)
    for (const entry of this.readEntries()) {
      if (entry.kind === 'folder' && isUnderDir(resolved, entry.path)) return true
    }
    return false
  }

  /** Scans all pinned entries and refreshes filesystem watchers. */
  async getState(): Promise<WorkspaceState> {
    const entries = this.readEntries()
    const items: WorkspaceNode[] = []
    const fallbackWatchDirs = new Set<string>()

    for (const entry of entries) {
      if (entry.kind === 'document') {
        const exists = existsSync(entry.path)
        const docNode: WorkspaceDocumentItem = {
          kind: 'document',
          path: entry.path,
          name: documentDisplayName(entry.path),
          displayPath: this.tildify(entry.path),
          ...(exists ? {} : { missing: true })
        }
        items.push(docNode)
        continue
      }

      const exists = await fs.stat(entry.path).then(
        (s) => s.isDirectory(),
        () => false
      )
      if (!exists) {
        const missingFolder: WorkspaceFolderItem = {
          kind: 'folder',
          path: entry.path,
          name: basename(entry.path) || entry.path,
          displayPath: this.tildify(entry.path),
          missing: true,
          children: []
        }
        items.push(missingFolder)
        continue
      }

      const budget: ScanBudget = {
        remaining: MAX_DIRS_PER_ROOT,
        visitedDirs: new Set(),
        discoveredDirs: new Set()
      }
      const children = await scanDirectory(entry.path, 0, budget, this.tildify)
      for (const d of budget.discoveredDirs) fallbackWatchDirs.add(d)

      items.push({
        kind: 'folder',
        path: entry.path,
        name: basename(entry.path) || entry.path,
        displayPath: this.tildify(entry.path),
        children
      })
    }

    if (!this.disposed) {
      this.syncWatchers(entries, fallbackWatchDirs)
    }

    const state: WorkspaceState = { items }
    this.lastSignature = JSON.stringify(state)
    return state
  }

  async addPaths(paths: string[]): Promise<WorkspaceAddResult> {
    const entries = this.readEntries()
    const existing = new Set(entries.map((e) => e.path))
    const added: Array<{ path: string; kind: 'folder' | 'document' }> = []
    let ignored = 0
    let mutated = false

    for (const input of paths) {
      const classified = await classifyWorkspacePath(input)
      if (!classified) {
        ignored += 1
        continue
      }
      added.push(classified)
      if (!existing.has(classified.path)) {
        existing.add(classified.path)
        entries.push(classified)
        mutated = true
      }
    }

    if (mutated) {
      this.writeEntries(entries)
    }
    const state = await this.getState()
    if (mutated) this.onChange?.()
    return { state, added, ignored }
  }

  async remove(path: string): Promise<WorkspaceState> {
    const resolved = resolve(path)
    const entries = this.readEntries()
    const next = entries.filter((e) => e.path !== resolved)
    if (next.length !== entries.length) {
      this.writeEntries(next)
    }
    const state = await this.getState()
    if (next.length !== entries.length) this.onChange?.()
    return state
  }

  async rename(path: string, newName: string): Promise<WorkspaceRenameResult> {
    const oldPath = resolve(path)
    if (!this.isPathInWorkspace(oldPath)) {
      return { ok: false, error: 'This item is not in the workspace.' }
    }
    if (!existsSync(oldPath)) {
      return { ok: false, error: 'This item no longer exists on disk.' }
    }

    const trimmed = newName.trim()
    const isDoc = isCrowName(oldPath)
    let base = trimmed
    if (isDoc && isCrowName(base)) {
      base = base.slice(0, -(BUNDLE_EXT.length + 1)).trim()
    }
    if (!base) {
      return { ok: false, error: 'Name cannot be empty.' }
    }
    if (base.startsWith('.')) {
      return { ok: false, error: 'Name cannot start with a dot.' }
    }
    if (/[/\\\0]/.test(base)) {
      return { ok: false, error: 'Name cannot contain path separators.' }
    }
    if (process.platform === 'win32' && (/[<>:"|?*]/.test(base) || /[. ]$/.test(base))) {
      return { ok: false, error: 'Name contains invalid characters.' }
    }
    if (!isDoc && isCrowName(base)) {
      return { ok: false, error: `Folder names cannot end with .${BUNDLE_EXT}.` }
    }

    const currentName = basename(oldPath)
    const targetName = isDoc ? `${base}${extname(oldPath) || `.${BUNDLE_EXT}`}` : base
    const parent = dirname(oldPath)
    const newPath = join(parent, targetName)

    if (newPath === oldPath) {
      return { ok: true, state: await this.getState(), path: oldPath }
    }

    const isSameInsensitive = currentName.toLowerCase() === targetName.toLowerCase()
    try {
      if (isSameInsensitive) {
        const names = await fs.readdir(parent)
        if (names.includes(targetName)) {
          return { ok: false, error: `An item named “${targetName}” already exists.` }
        }
      } else if (existsSync(newPath)) {
        return { ok: false, error: `An item named “${targetName}” already exists.` }
      }
      await fs.rename(oldPath, newPath)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'EEXIST' || code === 'ENOTEMPTY') {
        return { ok: false, error: `An item named “${targetName}” already exists.` }
      }
      if (code === 'EACCES' || code === 'EPERM') {
        return { ok: false, error: 'Permission denied.' }
      }
      if (code === 'ENOENT') {
        return { ok: false, error: 'This item no longer exists on disk.' }
      }
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to rename item.' }
    }

    const entries = this.readEntries()
    const prefix = oldPath.endsWith(sep) ? oldPath : oldPath + sep
    let updatedEntries = false
    const nextEntries = entries.map((entry) => {
      if (entry.path === oldPath) {
        updatedEntries = true
        return { ...entry, path: newPath }
      }
      if (!isDoc && entry.path.startsWith(prefix)) {
        updatedEntries = true
        return { ...entry, path: join(newPath, entry.path.slice(prefix.length)) }
      }
      return entry
    })
    if (updatedEntries) {
      this.writeEntries(nextEntries)
    }

    this.onRenamed?.(oldPath, newPath)
    const state = await this.getState()
    this.onChange?.()
    return { ok: true, state, path: newPath }
  }

  /** Reconciles top-level entries that were renamed inside the same parent folder. */
  private reconcileTopLevelRenames(): boolean {
    const entries = this.readEntries()
    let renamed = false
    const taken = new Set(entries.map((e) => e.path))
    const next = entries.map((entry) => {
      if (existsSync(entry.path)) return entry
      const inode = this.entryInodes.get(entry.path)
      if (!inode) return entry
      const parent = dirname(entry.path)
      try {
        for (const name of readdirSync(parent)) {
          if (name.startsWith('.')) continue
          const candidate = join(parent, name)
          if (taken.has(candidate)) continue
          const isCrow = isCrowName(candidate)
          if (entry.kind === 'document' && !isCrow) continue
          if (entry.kind === 'folder' && isCrow) continue
          if (inodeKeyOf(candidate) === inode) {
            renamed = true
            taken.add(candidate)
            return { ...entry, path: candidate }
          }
        }
      } catch {
        // parent folder missing or unreadable
      }
      return entry
    })
    if (renamed) this.writeEntries(next)
    return renamed
  }

  private scheduleNotify(): void {
    if (this.disposed) return
    clearTimeout(this.watchTimer)
    this.watchTimer = setTimeout(() => {
      if (this.disposed) return
      const prevSignature = this.lastSignature
      const renamed = this.reconcileTopLevelRenames()
      void this.getState().then(() => {
        if (this.disposed) return
        if (renamed || this.lastSignature !== prevSignature) {
          this.onChange?.()
        }
      })
    }, WATCH_DEBOUNCE_MS)
  }

  private syncWatchers(entries: WorkspaceStoredEntry[], fallbackWatchDirs: Set<string>): void {
    this.entryInodes.clear()
    for (const entry of entries) {
      const ino = inodeKeyOf(entry.path)
      if (ino) this.entryInodes.set(entry.path, ino)
    }

    // Determine desired watchers:
    // 1. Recursive watcher for each existing pinned folder (or fallback per-dir if unsupported).
    // 2. Non-recursive watcher for each pinned entry's parent directory (to catch renames/deletes/restores).
    const desired = new Map<string, boolean>() // path -> recursive
    const parentDirs = new Set<string>()
    for (const entry of entries) {
      parentDirs.add(dirname(entry.path))
      if (entry.kind === 'folder' && existsSync(entry.path)) {
        desired.set(entry.path, true)
      }
    }
    for (const parent of parentDirs) {
      if (!desired.has(parent)) desired.set(parent, false)
    }

    // Try opening recursive watchers first; if the OS rejects recursive watch,
    // fall back to watching every discovered subdirectory non-recursively.
    const nextTargets = new Map<string, boolean>()
    for (const [dir, recursive] of desired) {
      if (!recursive) {
        nextTargets.set(dir, false)
        continue
      }
      const existing = this.watchers.get(dir)
      if (existing?.recursive) {
        nextTargets.set(dir, true)
        continue
      }
      if (this.tryStartWatcher(dir, true)) {
        nextTargets.set(dir, true)
      } else {
        for (const sub of fallbackWatchDirs) {
          if (isUnderDir(sub, dir)) nextTargets.set(sub, false)
        }
      }
    }

    // Close watchers we no longer need.
    for (const [dir, entry] of this.watchers) {
      const wantRecursive = nextTargets.get(dir)
      if (wantRecursive === undefined || wantRecursive !== entry.recursive) {
        entry.watcher.close()
        this.watchers.delete(dir)
      }
    }

    // Start any missing non-recursive watchers.
    for (const [dir, recursive] of nextTargets) {
      if (this.watchers.has(dir)) continue
      this.tryStartWatcher(dir, recursive)
    }
  }

  private tryStartWatcher(dir: string, recursive: boolean): boolean {
    if (!existsSync(dir)) return false
    try {
      const watcher = watch(dir, { recursive }, (event, filename) => {
        if (typeof filename === 'string') {
          if (isInsideCrowSubpath(filename)) return
          // Atomic data.json replacement inside a `.crow` package bumps the
          // package directory's mtime, which macOS FSEvents reports as a
          // 'change' event on the `.crow` entry itself (creates/deletes/renames
          // arrive as 'rename').
          if (event === 'change' && isCrowName(filename)) return
        }
        this.scheduleNotify()
      })
      watcher.on('error', () => {
        watcher.close()
        if (this.watchers.get(dir)?.watcher === watcher) {
          this.watchers.delete(dir)
        }
      })
      this.watchers.set(dir, { watcher, recursive })
      return true
    } catch {
      return false
    }
  }

  dispose(): void {
    this.disposed = true
    clearTimeout(this.watchTimer)
    for (const { watcher } of this.watchers.values()) {
      watcher.close()
    }
    this.watchers.clear()
  }
}
