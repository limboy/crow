import type { Table } from '@shared/types'
import { cellValue, displayValue, isComputedField, recordLabel } from './fields'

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

/**
 * Finds records anywhere in the project with `query` in one of their values.
 * Ones that go by it come first, then ones that mention it in their label, and
 * then in any other field.
 */
export function searchRecords(tables: Table[], query: string, limit: number): RecordHit[] {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return []
  const ranked: RecordHit[][] = [[], [], []]

  for (const table of tables) {
    const [primary, ...others] = table.fields
    // Everything has a date it was made on; matching those would turn up every
    // record there is for a year.
    // Linked records turn up themselves, from the table they're in.
    const searched = others.filter(
      (field) => !isComputedField(field.type) && field.type !== 'relation'
    )
    for (const record of table.records) {
      const hit = { tableId: table.id, tableName: table.name, recordId: record.id }
      const title = primary ? displayValue(primary, cellValue(primary, record), tables) : ''
      const at = title.toLocaleLowerCase().indexOf(needle)
      if (at !== -1) {
        ranked[at === 0 ? 0 : 1].push({ ...hit, label: recordLabel(table, record) })
        // Nothing can rank ahead of these, so there's no need to look further.
        if (ranked[0].length >= limit) return ranked[0]
        continue
      }
      if (ranked[2].length >= limit) continue
      for (const field of searched) {
        const text = displayValue(field, cellValue(field, record), tables)
        const found = text.toLocaleLowerCase().indexOf(needle)
        if (found === -1) continue
        ranked[2].push({
          ...hit,
          label: recordLabel(table, record),
          context: `${field.name}: ${excerpt(text, found, needle.length)}`
        })
        break
      }
    }
  }
  return ranked.flat().slice(0, limit)
}
