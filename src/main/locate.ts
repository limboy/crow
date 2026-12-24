import { execFile } from 'child_process'
import { promises as fs, statSync } from 'fs'
import { dirname, extname, join, sep } from 'path'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

/** What stays the same about a folder when it's renamed or moved. */
export interface FolderIdentity {
  dev: number
  ino: number
}

export function identityOf(path: string): FolderIdentity | undefined {
  try {
    const { dev, ino } = statSync(path)
    return { dev, ino }
  } catch {
    return undefined
  }
}

export function sameFolder(a?: FolderIdentity, b?: FolderIdentity): boolean {
  return a !== undefined && b !== undefined && a.dev === b.dev && a.ino === b.ino
}

export function isInTrash(path: string): boolean {
  return path.split(sep).some((part) => part === '.Trash' || part === '.Trashes')
}

/**
 * Finds where a folder that used to be at `path` is now, or undefined if it's
 * gone. A rename is found by looking through the folder it was in; a move
 * elsewhere only on macOS, which can reach a folder by its inode through
 * `/.vol` — a process started there reports the real path as its own.
 */
export async function findMoved(
  path: string,
  identity: FolderIdentity
): Promise<string | undefined> {
  const parent = dirname(path)
  const names = await fs.readdir(parent).catch(() => [])
  for (const name of names) {
    if (extname(name).toLowerCase() !== extname(path).toLowerCase()) continue
    const candidate = join(parent, name)
    if (sameFolder(identityOf(candidate), identity)) return candidate
  }
  if (process.platform !== 'darwin') return undefined
  try {
    const { stdout } = await execFileAsync('/bin/pwd', ['-P'], {
      cwd: `/.vol/${identity.dev}/${identity.ino}`,
      timeout: 2000
    })
    const found = stdout.replace(/\n$/, '')
    return sameFolder(identityOf(found), identity) ? found : undefined
  } catch {
    return undefined
  }
}
