import { randomUUID } from 'crypto'
import { promises as fs } from 'fs'
import { join } from 'path'
import type { Project } from '../shared/types'

/** Reading and replacing a document's `data.json`. Shared with the CLI, which
 *  may be writing the same one at the same time. */
export const DATA_FILE = 'data.json'

/** Identifies one particular `data.json`: every write replaces the file, so a
 *  new one has a new inode as well as a new time. Null if there isn't one. */
export async function dataVersion(path: string): Promise<string | null> {
  try {
    const { ino, mtimeMs } = await fs.stat(path)
    return `${ino}:${mtimeMs}`
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

const LOCK_WAIT_MS = 5000
/** A lock is held for as long as a stat and a rename take. One this old was
 *  left by a process that died holding it. */
const LOCK_STALE_MS = 2000

/** Runs `task` while holding the document's lock file, so that checking which
 *  version is there and replacing it happen as one step — otherwise two
 *  writers can both find the version they expected, and the second one wipes
 *  out what the first just wrote. */
async function withLock<T>(target: string, task: () => Promise<T>): Promise<T> {
  const lock = `${target}.lock`
  const giveUp = Date.now() + LOCK_WAIT_MS
  for (;;) {
    try {
      await (await fs.open(lock, 'wx')).close()
      break
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
    const held = await fs.stat(lock).catch(() => null)
    if (held && Date.now() - held.mtimeMs > LOCK_STALE_MS) await fs.rm(lock, { force: true })
    else if (Date.now() > giveUp) throw new Error('Something else is using this document.')
    else await new Promise((done) => setTimeout(done, 1 + Math.random() * 5))
  }
  try {
    return await task()
  } finally {
    await fs.rm(lock, { force: true })
  }
}

/**
 * Writes `data.json` atomically: beside it first, then renamed over it. The
 * file beside it gets a name of its own, since two writers sharing one would
 * interleave into garbage.
 *
 * With `expected`, the write only goes ahead if the file being replaced is
 * still that version, and resolves null otherwise.
 */
export async function replaceData(
  dir: string,
  project: Project,
  expected?: string | null
): Promise<string | null> {
  const target = join(dir, DATA_FILE)
  const tmp = `${target}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(tmp, JSON.stringify(project, null, 2), 'utf-8')
    const version = await dataVersion(tmp)
    if (expected === undefined) {
      await fs.rename(tmp, target)
      return version
    }
    const replaced = await withLock(target, async () => {
      if ((await dataVersion(target)) !== expected) return false
      await fs.rename(tmp, target)
      return true
    })
    if (!replaced) await fs.rm(tmp, { force: true })
    return replaced ? version : null
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}
