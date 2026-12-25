import type { Field, RecordRow, Table } from '@shared/types'
import { canNameRecords, cellValue, displayValue, isComputedField } from './fields'

export interface RecordHit {
  tableId: string
  tableName: string
  recordId: string
  label: string
  /** The field the text was found in and what it says around there, when it
   *  isn't the record's own label. */
  context?: string
}

/** Characters shown either side of a match in a long text. */
const CONTEXT_CHARS = 30

function excerpt(text: string, at: number, length: number): string {
  const flat = text.replace(/\s/g, ' ')
  const start = at > CONTEXT_CHARS ? at - CONTEXT_CHARS : 0
  const end = at + length + CONTEXT_CHARS
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}

function fastCellText(field: Field, record: RecordRow, tables: Table[]): string {
  const value = cellValue(field, record)
  if (value === null || value === undefined) return ''
  if (field.type === 'text' || field.type === 'url') {
    return typeof value === 'string' ? value : ''
  }
  return displayValue(field, value, tables)
}

/**
 * Finds records anywhere in the project with `query` in one of their values.
 * Ones that go by it come first, then ones that mention it in their label, and
 * then in any other field.
 */
export function searchRecords(tables: Table[], query: string, limit: number): RecordHit[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const ranked: RecordHit[][] = [[], [], []]

  for (let t = 0; t < tables.length; t++) {
    const table = tables[t]
    const primary = table.fields[0]
    const primaryCanName =
      primary !== undefined && (primary.type === 'relation' || canNameRecords(primary.type))
    // Everything has a date it was made on; matching those would turn up every
    // record there is for a year.
    // Linked records turn up themselves, from the table they're in.
    const searched: Field[] = []
    for (let f = 1; f < table.fields.length; f++) {
      const field = table.fields[f]
      if (!isComputedField(field.type) && field.type !== 'relation') {
        searched.push(field)
      }
    }

    const records = table.records
    for (let r = 0; r < records.length; r++) {
      const record = records[r]
      const title = primary ? fastCellText(primary, record, tables) : ''
      const at = title !== '' ? title.toLowerCase().indexOf(needle) : -1
      if (at !== -1) {
        const label = primaryCanName && title ? title : 'Untitled'
        ranked[at === 0 ? 0 : 1].push({
          tableId: table.id,
          tableName: table.name,
          recordId: record.id,
          label
        })
        // Nothing can rank ahead of these, so there's no need to look further.
        if (ranked[0].length >= limit) return ranked[0]
        continue
      }
      if (ranked[2].length >= limit) continue
      for (let f = 0; f < searched.length; f++) {
        const field = searched[f]
        const text = fastCellText(field, record, tables)
        if (text === '') continue
        const found = text.toLowerCase().indexOf(needle)
        if (found === -1) continue
        const label = primaryCanName && title ? title : 'Untitled'
        ranked[2].push({
          tableId: table.id,
          tableName: table.name,
          recordId: record.id,
          label,
          context: `${field.name}: ${excerpt(text, found, needle.length)}`
        })
        break
      }
    }
  }
  return ranked.flat().slice(0, limit)
}
