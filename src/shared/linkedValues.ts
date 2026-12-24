import { fieldDateParts } from './dateValues.ts'
import { matchesFilters, rollupResultKind } from './filterRecords.ts'
import {
  evaluateFormula,
  fieldValueForFormula,
  resolveFormulaField
} from './formula.ts'
import { localToday } from './relativeDates.ts'
import type { Field, FieldType, RecordRow, Table } from './types'

/**
 * Computed fields (`lookup`, `rollup`, `formula`): nothing is stored for them.
 * They're worked out when a document is shown or read, and filled in on a copy,
 * so what's saved can never disagree with what it was worked out from.
 *
 * They can read one another, across tables too: a rollup may add up a formula
 * that itself reads a rollup. So there's no fixed order to work them out in;
 * each cell is worked out when something first reads it.
 */

/** Whether a field reads its value through a link. */
export function isLinkedField(type: FieldType): boolean {
  return type === 'lookup' || type === 'rollup'
}

export function isFormulaField(type: FieldType): boolean {
  return type === 'formula'
}

const isComputed = (field: Field): boolean => isLinkedField(field.type) || isFormulaField(field.type)

/** Whether a rollup can do arithmetic on a field. */
export function isNumeric(field: Field): boolean {
  return field.type === 'number' || field.type === 'rating' || field.type === 'formula'
}

/** Whether a rollup can take earliest/latest date on a field. */
export function isDateReadable(field: Field): boolean {
  return (
    field.type === 'date' ||
    field.type === 'createdTime' ||
    field.type === 'lastModifiedTime' ||
    field.type === 'formula'
  )
}

/** Whether a lookup (or text/unique rollup) can show a field. Another lookup or
 *  rollup is out, short of going through a formula; files are out because a
 *  lookup is text. */
export function canLookUp(field: Field): boolean {
  return (
    !isLinkedField(field.type) && !['image', 'audio', 'video', 'attachment'].includes(field.type)
  )
}

/** Fields eligible as source for a given rollup aggregate. */
export function canRollUpField(field: Field, aggregate: string | undefined): boolean {
  const agg = aggregate ?? 'count'
  if (agg === 'count') return false
  if (agg === 'earliest' || agg === 'latest') return isDateReadable(field)
  if (agg === 'unique' || agg === 'join') return canLookUp(field)
  return isNumeric(field)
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

/** 0.1 + 0.2 is 0.3 as far as anyone adding up a column is concerned. */
const tidy = (n: number): number => Number(n.toPrecision(12))

/** The value of one lookup or rollup field, or undefined when there's nothing
 *  to show — or when the link or field it reads has been deleted. */
export function linkedValue(
  field: Field,
  record: RecordRow,
  table: Table,
  tables: Table[],
  textOf: TextOf,
  today: string = localToday()
): string | number | undefined {
  const relation = table.fields.find(
    (f) => f.id === field.linked?.relationFieldId && f.type === 'relation'
  )
  const target = tables.find((t) => t.id === relation?.relation?.tableId)
  if (!field.linked || !relation || !target) return undefined

  const ids = record.values[relation.id]
  const index = indexOf(target.records)
  let linked = (Array.isArray(ids) ? ids : [])
    .map((id) => index.get(id as string))
    .filter((r): r is RecordRow => r !== undefined)

  // Conditional lookup/rollup: narrow linked records using the target table's fields.
  if (field.linked.filters && field.linked.filters.length > 0) {
    // A condition on a field that's gone can't be checked. Leaving it out would
    // pass off a total of everything as the total that was asked for.
    const known = new Set(target.fields.map((f) => f.id))
    if (field.linked.filters.some((rule) => !known.has(rule.fieldId))) return undefined
    const match = field.linked.filterMatch ?? 'all'
    linked = linked.filter((candidate) =>
      matchesFilters(candidate, field.linked!.filters!, target.fields, match, today, tables, textOf)
    )
  }

  const source = target.fields.find((f) => f.id === field.linked!.fieldId)
  if (field.type === 'lookup') {
    if (!source || !canLookUp(source)) return undefined
    const texts = linked.map((r) => textOf(source, r, tables)).filter((text) => text !== '')
    return texts.length > 0 ? texts.join(', ') : undefined
  }

  const aggregate = field.linked.aggregate ?? 'count'
  if (aggregate === 'count') return linked.length
  if (!source) return undefined

  if (aggregate === 'unique' || aggregate === 'join') {
    if (!canLookUp(source)) return undefined
    const seen = new Set<string>()
    for (const r of linked) {
      const text = textOf(source, r, tables).trim()
      if (text !== '') seen.add(text)
    }
    if (aggregate === 'unique') return seen.size
    return seen.size > 0 ? [...seen].join(', ') : undefined
  }

  if (aggregate === 'earliest' || aggregate === 'latest') {
    if (!isDateReadable(source)) return undefined
    const dates: { sortKey: string; value: string }[] = []
    for (const r of linked) {
      const raw =
        source.type === 'createdTime'
          ? r.createdAt
          : source.type === 'lastModifiedTime'
            ? (r.updatedAt ?? r.createdAt)
            : r.values[source.id]
      const parts = fieldDateParts(source, raw)
      if (!parts) continue
      const key =
        aggregate === 'latest' && parts.endDate
          ? parts.endTime
            ? `${parts.endDate}T${parts.endTime}`
            : parts.endDate
          : parts.time
            ? `${parts.date}T${parts.time}`
            : parts.date
      dates.push({ sortKey: key, value: key })
    }
    if (dates.length === 0) return undefined
    dates.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0))
    return aggregate === 'earliest' ? dates[0].value : dates[dates.length - 1].value
  }

  if (!isNumeric(source)) return undefined
  const values = linked.map((r) => r.values[source.id])
  // A sum that takes itself in, or gave up on the way, has no value to stand on.
  const broken = values.find((v) => v === '#CYCLE!' || v === '#ERROR!')
  if (typeof broken === 'string') return broken
  const numbers = values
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

/** Copies made earlier, by the record they're of: handing back the same copy
 *  while its computed values stay the same is what lets views skip what didn't
 *  change. */
const copies = new WeakMap<RecordRow, RecordRow>()

function applyComputedValues(originalTable: Table, lazy: Table): Table {
  const fields = originalTable.fields.filter(isComputed)
  if (fields.length === 0) return originalTable
  const records = originalTable.records.map((record, index) => {
    const computed = lazy.records[index].values
    const made = copies.get(record)
    if (
      made &&
      fields.every((f) => f.id in made.values && Object.is(made.values[f.id], computed[f.id]))
    ) {
      return made
    }
    const copy: RecordRow = { ...record, values: { ...record.values } }
    for (const f of fields) copy.values[f.id] = computed[f.id]
    copies.set(record, copy)
    return copy
  })
  return { ...originalTable, records }
}

/** Stands in for a cell's value while it's being worked out. */
const PENDING = Symbol('pending')

/**
 * The tables with their computed cells worked out as they're read. Whatever
 * reads a cell — a formula, a rollup, a filter, the label of a linked record —
 * finds it there, having first set off whatever that cell itself reads, in any
 * table. A cell that comes round to itself reads as `#CYCLE!`.
 */
function lazyTables(tables: Table[], textOf: TextOf, today: string): Table[] {
  const lazy: Table[] = []
  for (const original of tables) {
    const fields = original.fields.filter(isComputed)
    if (fields.length === 0) {
      lazy.push(original)
      continue
    }
    const computedIds = new Set(fields.map((f) => f.id))
    const cells = new WeakMap<object, { record: RecordRow; done: Map<string, unknown> }>()
    // One set of getters per table, shared by all of its records.
    const getters = {}
    const table: Table = {
      ...original,
      records: original.records.map((source) => {
        const values = Object.create(getters) as Record<string, unknown>
        for (const [id, value] of Object.entries(source.values)) {
          if (!computedIds.has(id)) values[id] = value
        }
        const record = { ...source, values }
        cells.set(values, { record, done: new Map() })
        return record
      })
    }
    for (const field of fields) {
      Object.defineProperty(getters, field.id, {
        configurable: true,
        enumerable: true,
        get(this: object) {
          const cell = cells.get(this)
          if (!cell) return undefined
          const { record, done } = cell
          if (done.has(field.id)) {
            const value = done.get(field.id)
            return value === PENDING ? '#CYCLE!' : value
          }
          done.set(field.id, PENDING)
          let value: unknown
          try {
            value = isFormulaField(field.type)
              ? evaluateFormula(
                  field.formula,
                  (name) => {
                    const ref = resolveFormulaField(name, table.fields)
                    return ref ? fieldValueForFormula(ref, record, lazy, textOf) : '#FIELD!'
                  },
                  today
                )
              : linkedValue(field, record, table, lazy, textOf, today)
          } catch (err) {
            done.delete(field.id)
            throw err
          }
          done.set(field.id, value)
          return value
        }
      })
    }
    lazy.push(table)
  }
  return lazy
}

/**
 * The tables with every lookup, rollup, and formula filled in.
 * A table without any computed fields comes back as itself.
 */
export function withLinkedValues(
  tables: Table[],
  textOf: TextOf,
  today: string = localToday()
): Table[] {
  if (!tables.some((table) => table.fields.some(isComputed))) return tables
  const lazy = lazyTables(tables, textOf, today)
  return tables.map((table, index) => applyComputedValues(table, lazy[index]))
}
export { rollupResultKind }
