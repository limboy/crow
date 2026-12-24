import type { Field, FieldType, RecordRow, Table } from './types'

/**
 * `lookup` and `rollup` fields: what a record can say about the records it's
 * linked to. Nothing is stored for them. They're worked out from the links
 * when a document is shown or read, and filled in on a copy, so what's saved
 * can never disagree with what it was worked out from.
 */

/** Whether a field reads its value through a link. */
export function isLinkedField(type: FieldType): boolean {
  return type === 'lookup' || type === 'rollup'
}

/** Whether a rollup can do arithmetic on a field. */
export function isNumeric(field: Field): boolean {
  return field.type === 'number' || field.type === 'rating'
}

/** Whether a lookup can show a field. Another lookup or rollup is out, which
 *  is what guarantees that working one out never goes round in circles; files
 *  are out because a lookup is text. */
export function canLookUp(field: Field): boolean {
  return (
    !isLinkedField(field.type) && !['image', 'audio', 'video', 'attachment'].includes(field.type)
  )
}

/** How a value of some other field reads as text. The app and the CLI each
 *  have their own way of saying it. */
export type TextOf = (field: Field, record: RecordRow, tables: Table[]) => string

/** Records by id. Both sides replace a table's list of records rather than
 *  reorder it, but the CLI does append, hence the check. */
const indexes = new WeakMap<RecordRow[], Map<string, RecordRow>>()

function indexOf(records: RecordRow[]): Map<string, RecordRow> {
  let index = indexes.get(records)
  if (!index || index.size !== records.length) {
    index = new Map(records.map((record) => [record.id, record]))
    indexes.set(records, index)
  }
  return index
}

/** The value of one lookup or rollup field, or undefined when there's nothing
 *  to show — or when the link or field it reads has been deleted. */
export function linkedValue(
  field: Field,
  record: RecordRow,
  table: Table,
  tables: Table[],
  textOf: TextOf
): string | number | undefined {
  const relation = table.fields.find(
    (f) => f.id === field.linked?.relationFieldId && f.type === 'relation'
  )
  const target = tables.find((t) => t.id === relation?.relation?.tableId)
  if (!field.linked || !relation || !target) return undefined

  const ids = record.values[relation.id]
  const index = indexOf(target.records)
  const linked = (Array.isArray(ids) ? ids : [])
    .map((id) => index.get(id as string))
    .filter((r): r is RecordRow => r !== undefined)

  const source = target.fields.find((f) => f.id === field.linked!.fieldId)
  if (field.type === 'lookup') {
    if (!source || !canLookUp(source)) return undefined
    const texts = linked.map((r) => textOf(source, r, tables)).filter((text) => text !== '')
    return texts.length > 0 ? texts.join(', ') : undefined
  }

  const aggregate = field.linked.aggregate ?? 'count'
  if (aggregate === 'count') return linked.length
  if (!source || !isNumeric(source)) return undefined
  const numbers = linked
    .map((r) => r.values[source.id])
    .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
  // Nothing adds up to nothing, but has no average, and no smallest.
  if (aggregate === 'sum') return tidy(numbers.reduce((a, b) => a + b, 0))
  if (numbers.length === 0) return undefined
  switch (aggregate) {
    case 'average':
      return tidy(numbers.reduce((a, b) => a + b, 0) / numbers.length)
    case 'min':
      return numbers.reduce((a, b) => Math.min(a, b))
    case 'max':
      return numbers.reduce((a, b) => Math.max(a, b))
  }
}

/** 0.1 + 0.2 is 0.3 as far as anyone adding up a column is concerned. */
const tidy = (n: number): number => Number(n.toPrecision(12))

/** Copies made earlier, by the record they're of: handing back the same copy
 *  while its values stay the same is what lets views skip what didn't change. */
const copies = new WeakMap<RecordRow, RecordRow>()

/** The tables with every lookup and rollup filled in. A table without any
 *  comes back as itself. */
export function withLinkedValues(tables: Table[], textOf: TextOf): Table[] {
  if (!tables.some((table) => table.fields.some((f) => isLinkedField(f.type)))) return tables
  return tables.map((table) => {
    const fields = table.fields.filter((f) => isLinkedField(f.type))
    if (fields.length === 0) return table
    const records = table.records.map((record) => {
      const values = fields.map((f) => linkedValue(f, record, table, tables, textOf))
      const made = copies.get(record)
      if (made && fields.every((f, i) => f.id in made.values && made.values[f.id] === values[i])) {
        return made
      }
      const copy = { ...record, values: { ...record.values } }
      fields.forEach((f, i) => (copy.values[f.id] = values[i]))
      copies.set(record, copy)
      return copy
    })
    return { ...table, records }
  })
}
