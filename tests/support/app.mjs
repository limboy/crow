import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after } from 'node:test'
import { createServer } from 'vite'

const root = resolve(import.meta.dirname, '../..')

/** Loads the app's own TypeScript modules, with the aliases it's built with. */
export async function loadApp(...paths) {
  const server = await createServer({
    root,
    configFile: false,
    appType: 'custom',
    logLevel: 'error',
    // Nothing connects to it, and a second test file running at the same time
    // would find the websocket's port taken.
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    resolve: {
      alias: {
        '@': join(root, 'src/renderer/src'),
        '@shared': join(root, 'src/shared'),
        electron: join(root, 'tests/support/electron.mjs'),
        'electron-updater': join(root, 'tests/support/electron-updater.mjs')
      }
    }
  })
  after(() => server.close())
  const modules = []
  for (const path of paths) modules.push(await server.ssrLoadModule(path))
  return modules
}

/** A folder for a test file's documents, removed when it's done. */
export function tempFolder() {
  const dir = mkdtempSync(join(tmpdir(), 'crow-test-'))
  after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}

/** A project with one table: a text field and a multi-select, and a record
 *  per name given. Ids are readable, since the tests compare them. */
export function project(id, ...names) {
  return {
    id,
    name: 'Test',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    tables: [
      {
        id: 'table',
        name: 'Table',
        fields: [
          { id: 'name', name: 'Name', type: 'text' },
          { id: 'note', name: 'Note', type: 'text' },
          { id: 'tags', name: 'Tags', type: 'multiSelect', options: { choices: [] } }
        ],
        records: names.map(record),
        views: [
          {
            id: 'view',
            name: 'Table',
            type: 'table',
            config: { hiddenFieldIds: [], filters: [], filterMatch: 'all', sorts: [] }
          }
        ]
      }
    ]
  }
}

export function record(name) {
  return { id: name, createdAt: '2026-01-01T00:00:00.000Z', values: { name } }
}

/** The project with its first table's records replaced by `fn(records)`. */
export function withRecords(source, fn) {
  const [table, ...rest] = source.tables
  return { ...source, tables: [{ ...table, records: fn(table.records) }, ...rest] }
}

export const setValue = (source, recordId, fieldId, value) =>
  withRecords(source, (records) =>
    records.map((r) =>
      r.id === recordId ? { ...r, values: { ...r.values, [fieldId]: value } } : r
    )
  )

export const recordIds = (source) => source.tables[0].records.map((r) => r.id)
