import { promises as fs } from 'fs'
import { join } from 'path'
import type { DocumentSummary } from '@shared/types'
import { DATA_FILE, dataVersion } from './dataFile'
import { readProjectAt } from './storage'

/** Reading one means parsing all of it on the main process. Past this size
 *  its record count isn't worth holding every window up for. */
const MAX_DATA_BYTES = 32 * 1024 * 1024

/** Summaries by document path, each good for one version of its data. */
const cache = new Map<string, { version: string; summary: DocumentSummary }>()

/** What the welcome screen says about a document, or null if it can't be read. */
export async function readDocumentSummary(path: string): Promise<DocumentSummary | null> {
  const file = join(path, DATA_FILE)
  try {
    const version = await dataVersion(file)
    if (version === null) return null
    const cached = cache.get(path)
    if (cached?.version === version) return cached.summary
    if ((await fs.stat(file)).size > MAX_DATA_BYTES) return null
    const { updatedAt, tables } = await readProjectAt(path)
    const summary = {
      updatedAt,
      tableCount: tables.length,
      recordCount: tables.reduce((total, table) => total + table.records.length, 0)
    }
    cache.set(path, { version, summary })
    return summary
  } catch {
    return null
  }
}
