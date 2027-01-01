import { promises as fs } from 'fs'
import { join } from 'path'
import { cellValue, displayValue, orderedFields } from '@shared/cellValues'
import { isFormulaField, isLinkedField, withLinkedValues } from '@shared/linkedValues'
import { localToday } from '@shared/relativeDates'
import type {
  DocumentSummary,
  FieldType,
  Project,
  RecordRow,
  Table,
  TableViewConfig
} from '@shared/types'
import { applyFilters, applySorts } from '@shared/viewRecords'
import { DATA_FILE, dataVersion } from './dataFile'
import { readProjectAt } from './storage'

const PREVIEW_COLUMNS = 3
const PREVIEW_ROWS = 4
/** A preview cell is a few words wide, so the rest of an essay stays behind. */
const PREVIEW_TEXT = 120
/** Reading one means parsing all of it on the main process. Past this size a
 *  glance at it isn't worth holding every window up for. */
const MAX_DATA_BYTES = 32 * 1024 * 1024

/** What reads at a glance as a line of text. Media has to be loaded from the
 *  document, and links and computed fields need the other tables. */
const PREVIEW_TYPES = new Set<FieldType>([
  'text',
  'number',
  'select',
  'multiSelect',
  'date',
  'checkbox',
  'url',
  'rating'
])

const isBlank = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === false ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0)

/** A table's first grid, which is what its preview is a picture of. */
function gridConfig(table: Table): TableViewConfig | undefined {
  return table.views.find((view) => view.type === 'table')?.config
}

/** The records the grid shows, in its order. */
function gridRecords(project: Project, table: Table, today: string): RecordRow[] {
  const config = gridConfig(table)
  if (!config || (config.filters.length === 0 && config.sorts.length === 0)) return table.records
  // Computed fields aren't stored, and working them out takes every table, so
  // that's only done for a grid that goes by one. They're cached for as long
  // as the function given is around: a new one each time lets the document go.
  const ruled = new Set([...config.filters, ...config.sorts].map((rule) => rule.fieldId))
  const computed = table.fields.some(
    (field) => ruled.has(field.id) && (isLinkedField(field.type) || isFormulaField(field.type))
  )
  const tables = computed
    ? withLinkedValues(
        project.tables,
        (field, record, all) => displayValue(field, cellValue(field, record), all),
        today
      )
    : project.tables
  const { records, fields } = tables[project.tables.indexOf(table)]
  const { filters, filterMatch, sorts } = config
  const kept = applyFilters(records, filters, fields, filterMatch, today, tables)
  return applySorts(kept, sorts, fields, tables)
}

export function summarizeProject(project: Project, today: string = localToday()): DocumentSummary {
  const first = project.tables[0]
  const config = first && gridConfig(first)
  const candidates = first
    ? orderedFields(first.fields, config?.fieldOrder).filter(
        (field) => PREVIEW_TYPES.has(field.type) && !config?.hiddenFieldIds.includes(field.id)
      )
    : []
  const records: RecordRow[] = []
  for (const record of first ? gridRecords(project, first, today) : []) {
    if (records.length === PREVIEW_ROWS) break
    if (candidates.some((field) => !isBlank(record.values[field.id]))) records.push(record)
  }
  // A column with nothing in it says less than the next one along, unless
  // there's nothing in any of them.
  const filled = candidates.filter((field) =>
    records.some((record) => !isBlank(record.values[field.id]))
  )
  const fields = (filled.length > 0 ? filled : candidates).slice(0, PREVIEW_COLUMNS)
  return {
    updatedAt: project.updatedAt,
    tableCount: project.tables.length,
    recordCount: project.tables.reduce((total, table) => total + table.records.length, 0),
    fields,
    rows: records.map((record) =>
      fields.map((field) => {
        const value = record.values[field.id]
        return typeof value === 'string' ? value.slice(0, PREVIEW_TEXT) : value
      })
    )
  }
}

/** Summaries by document path, each good for one version of its data, and for
 *  the day: filters can be relative to it. */
const cache = new Map<string, { version: string; today: string; summary: DocumentSummary }>()

/** What the welcome screen says about a document, or null if it can't be read. */
export async function readDocumentSummary(path: string): Promise<DocumentSummary | null> {
  const file = join(path, DATA_FILE)
  try {
    const version = await dataVersion(file)
    if (version === null) return null
    const today = localToday()
    const cached = cache.get(path)
    if (cached?.version === version && cached.today === today) return cached.summary
    if ((await fs.stat(file)).size > MAX_DATA_BYTES) return null
    const summary = summarizeProject(await readProjectAt(path), today)
    cache.set(path, { version, today, summary })
    return summary
  } catch {
    return null
  }
}
