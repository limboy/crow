import { fieldDateParts } from './dateValues.ts'
import {
  compileFilters,
  matchesCompiledFilters,
  rollupResultKind,
  type CompiledFilters
} from './filterRecords.ts'
import {
  evaluateParsedFormula,
  fieldNameIndex,
  fieldValueForFormula,
  parseFormula,
  resolveFormulaField,
  type FieldNameIndex,
  type FormulaValue,
  type ParsedFormula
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
    index = new Map<string, RecordRow>()
    for (let i = 0; i < records.length; i++) index.set(records[i].id, records[i])
    indexes.set(records, index)
  }
  return index
}

/** 0.1 + 0.2 is 0.3 as far as anyone adding up a column is concerned. */
const tidy = (n: number): number => {
  if (Number.isInteger(n) && n > -1e12 && n < 1e12) return n
  return Number(n.toPrecision(12))
}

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
  let linked: RecordRow[] = []
  if (Array.isArray(ids)) {
    for (let i = 0; i < ids.length; i++) {
      const r = index.get(ids[i] as string)
      if (r !== undefined) linked.push(r)
    }
  }

  // Conditional lookup/rollup: narrow linked records using the target table's fields.
  if (field.linked.filters && field.linked.filters.length > 0) {
    // A condition on a field that's gone can't be checked. Leaving it out would
    // pass off a total of everything as the total that was asked for.
    const known = new Set(target.fields.map((f) => f.id))
    if (field.linked.filters.some((rule) => !known.has(rule.fieldId))) return undefined
    const compiled = compileFilters(
      field.linked.filters,
      target.fields,
      field.linked.filterMatch ?? 'all',
      today
    )
    if (compiled.rules.length > 0) {
      linked = linked.filter((candidate) =>
        matchesCompiledFilters(candidate, compiled, tables, textOf)
      )
    }
  }

  const source = target.fields.find((f) => f.id === field.linked!.fieldId)
  return aggregateLinkedRecords(field, source, linked, tables, textOf)
}

function aggregateLinkedRecords(
  field: Field,
  source: Field | undefined,
  linked: RecordRow[],
  tables: Table[],
  textOf: TextOf
): string | number | undefined {
  if (field.type === 'lookup') {
    if (!source || !canLookUp(source)) return undefined
    const texts: string[] = []
    for (let i = 0; i < linked.length; i++) {
      const text = textOf(source, linked[i], tables)
      if (text !== '') texts.push(text)
    }
    return texts.length > 0 ? texts.join(', ') : undefined
  }

  const aggregate = field.linked?.aggregate ?? 'count'
  if (aggregate === 'count') return linked.length
  if (!source) return undefined

  if (aggregate === 'unique' || aggregate === 'join') {
    if (!canLookUp(source)) return undefined
    const seen = new Set<string>()
    for (let i = 0; i < linked.length; i++) {
      const text = textOf(source, linked[i], tables).trim()
      if (text !== '') seen.add(text)
    }
    if (aggregate === 'unique') return seen.size
    return seen.size > 0 ? [...seen].join(', ') : undefined
  }

  if (aggregate === 'earliest' || aggregate === 'latest') {
    if (!isDateReadable(source)) return undefined
    let best: string | undefined
    const isLatest = aggregate === 'latest'
    for (let i = 0; i < linked.length; i++) {
      const r = linked[i]
      const raw =
        source.type === 'createdTime'
          ? r.createdAt
          : source.type === 'lastModifiedTime'
            ? (r.updatedAt ?? r.createdAt)
            : r.values[source.id]
      const parts = fieldDateParts(source, raw)
      if (!parts) continue
      const key =
        isLatest && parts.endDate
          ? parts.endTime
            ? `${parts.endDate}T${parts.endTime}`
            : parts.endDate
          : parts.time
            ? `${parts.date}T${parts.time}`
            : parts.date
      if (best === undefined || (isLatest ? key > best : key < best)) best = key
    }
    return best
  }

  if (!isNumeric(source)) return undefined
  let sum = 0
  let count = 0
  let min = Infinity
  let max = -Infinity
  const sourceId = source.id
  for (let i = 0; i < linked.length; i++) {
    const v = linked[i].values[sourceId]
    if (v === '#CYCLE!' || v === '#ERROR!') return v
    if (typeof v === 'number' && Number.isFinite(v)) {
      sum += v
      count++
      if (v < min) min = v
      if (v > max) max = v
    }
  }
  // Nothing adds up to nothing, but has no average, and no smallest.
  if (aggregate === 'sum') return tidy(sum)
  if (count === 0) return undefined
  switch (aggregate) {
    case 'average':
      return tidy(sum / count)
    case 'min':
      return min
    case 'max':
      return max
  }
}

/** Copies made earlier, by the record they're of: handing back the same copy
 *  while its computed values stay the same is what lets views skip what didn't
 *  change. */
const copies = new WeakMap<RecordRow, RecordRow>()

const UNCOMPUTED = Symbol('uncomputed')
const PENDING = Symbol('pending')

interface CompiledFormulaMeta {
  kind: 'formula'
  field: Field
  parsed: ParsedFormula
  hasExpression: boolean
  /** Pre-resolved field references keyed by referenced name in the AST. */
  resolvedRefs: Map<string, Field | undefined>
}

interface CompiledLinkedMeta {
  kind: 'linked'
  field: Field
  relationFieldId: string | null
  targetTableId: string | null
  sourceField: Field | undefined
  invalidFilter: boolean
  compiledFilters: CompiledFilters | null
  filterComputedFieldIds: string[]
  filterRelationFields: Field[]
}

type CompiledComputedMeta = CompiledFormulaMeta | CompiledLinkedMeta

interface TableDepSig {
  fields: Field[]
  records: RecordRow[]
  length: number
}

interface TableCacheEntry {
  today: string
  fields: Field[]
  records: RecordRow[]
  recordLength: number
  depSigs: Map<string, TableDepSig>
  computedRecords: RecordRow[]
  bySourceRecord: WeakMap<RecordRow, RecordRow>
  lastInputTable: Table
  lastOutputTable: Table
}

const cacheByTextOf = new WeakMap<TextOf, Map<string, TableCacheEntry>>()

function getTextCache(textOf: TextOf): Map<string, TableCacheEntry> {
  let map = cacheByTextOf.get(textOf)
  if (!map) {
    map = new Map()
    cacheByTextOf.set(textOf, map)
  }
  return map
}

/** Computes transitive table dependencies for each table in `tables`. */
function computeDependencies(
  tables: Table[],
  computedByTable: Field[][]
): { deps: Set<string>[]; hasNow: boolean[] } {
  const indexById = new Map<string, number>()
  for (let i = 0; i < tables.length; i++) indexById.set(tables[i].id, i)

  const direct: Set<number>[] = tables.map(() => new Set<number>())
  const hasNow: boolean[] = tables.map(() => false)

  for (let i = 0; i < tables.length; i++) {
    const table = tables[i]
    const computed = computedByTable[i]
    if (computed.length === 0) continue

    const fieldsById = new Map<string, Field>()
    for (const f of table.fields) fieldsById.set(f.id, f)
    const nameIdx = fieldNameIndex(table.fields)

    for (const field of computed) {
      if (isFormulaField(field.type)) {
        if (!field.formula || !field.formula.trim()) continue
        const parsed = parseFormula(field.formula)
        if (parsed.hasNow) hasNow[i] = true
        for (const refName of parsed.fields) {
          const ref = nameIdx.exact.get(refName) ?? nameIdx.lower.get(refName.toLowerCase())
          if (ref?.type === 'relation' && ref.relation?.tableId) {
            const targetIdx = indexById.get(ref.relation.tableId)
            if (targetIdx !== undefined) direct[i].add(targetIdx)
          }
        }
      } else if (field.linked) {
        const rel = fieldsById.get(field.linked.relationFieldId)
        if (rel?.type === 'relation' && rel.relation?.tableId) {
          const targetIdx = indexById.get(rel.relation.tableId)
          if (targetIdx !== undefined) {
            direct[i].add(targetIdx)
            const targetTable = tables[targetIdx]
            const src = targetTable.fields.find((f) => f.id === field.linked!.fieldId)
            if (src?.type === 'relation' && src.relation?.tableId) {
              const nestedIdx = indexById.get(src.relation.tableId)
              if (nestedIdx !== undefined) direct[i].add(nestedIdx)
            }
          }
        }
      }
    }
  }

  // Transitive closure of dependencies + NOW() propagation
  const deps: Set<string>[] = tables.map(() => new Set<string>())
  for (let i = 0; i < tables.length; i++) {
    if (computedByTable[i].length === 0) continue
    const visited = new Set<number>()
    const stack = [...direct[i]]
    while (stack.length > 0) {
      const cur = stack.pop()!
      if (visited.has(cur)) continue
      visited.add(cur)
      deps[i].add(tables[cur].id)
      if (hasNow[cur]) hasNow[i] = true
      for (const next of direct[cur]) {
        if (!visited.has(next)) stack.push(next)
      }
    }
  }

  return { deps, hasNow }
}

interface TableEvalCtx {
  index: number
  original: Table
  workingTable: Table
  computedFields: Field[]
  metaById: Map<string, CompiledComputedMeta>
  nameIdx: FieldNameIndex
  /** Maps record id -> index in workingTable.records (built lazily). */
  recordIndexById: Map<string, number> | null
  /** Marks whether a record at `idx` still has any uncomputed slots. */
  dirtyMask: Uint8Array | null
}

function getRecordIndex(ctx: TableEvalCtx): Map<string, number> {
  let map = ctx.recordIndexById
  if (!map) {
    map = new Map<string, number>()
    const recs = ctx.workingTable.records
    for (let i = 0; i < recs.length; i++) map.set(recs[i].id, i)
    ctx.recordIndexById = map
  }
  return map
}

function compileTableMeta(
  table: Table,
  computedFields: Field[],
  tableById: Map<string, Table>,
  today: string
): Map<string, CompiledComputedMeta> {
  const metaById = new Map<string, CompiledComputedMeta>()
  const fieldsById = new Map<string, Field>()
  for (const f of table.fields) fieldsById.set(f.id, f)

  for (const field of computedFields) {
    if (isFormulaField(field.type)) {
      const expr = field.formula
      const hasExpression = Boolean(expr && expr.trim())
      const parsed = hasExpression ? parseFormula(expr!) : { fields: [], hasNow: false }
      const resolvedRefs = new Map<string, Field | undefined>()
      for (const refName of parsed.fields) {
        resolvedRefs.set(refName, resolveFormulaField(refName, table.fields))
      }
      metaById.set(field.id, {
        kind: 'formula',
        field,
        parsed,
        hasExpression,
        resolvedRefs
      })
    } else {
      const rel = field.linked ? fieldsById.get(field.linked.relationFieldId) : undefined
      const validRel = rel?.type === 'relation' && rel.relation ? rel : undefined
      const target = validRel ? tableById.get(validRel.relation!.tableId) : undefined
      let invalidFilter = false
      let compiledFilters: CompiledFilters | null = null
      const filterComputedFieldIds: string[] = []
      const filterRelationFields: Field[] = []

      if (field.linked && validRel && target && field.linked.filters && field.linked.filters.length > 0) {
        const targetFieldsById = new Map<string, Field>()
        for (const f of target.fields) targetFieldsById.set(f.id, f)
        for (const rule of field.linked.filters) {
          if (!targetFieldsById.has(rule.fieldId)) {
            invalidFilter = true
            break
          }
        }
        if (!invalidFilter) {
          compiledFilters = compileFilters(
            field.linked.filters,
            target.fields,
            field.linked.filterMatch ?? 'all',
            today
          )
          const seenComputed = new Set<string>()
          const seenRel = new Set<string>()
          for (const rule of compiledFilters.rules) {
            if (isComputed(rule.field) && !seenComputed.has(rule.field.id)) {
              seenComputed.add(rule.field.id)
              filterComputedFieldIds.push(rule.field.id)
            } else if (rule.field.type === 'relation' && !seenRel.has(rule.field.id)) {
              seenRel.add(rule.field.id)
              filterRelationFields.push(rule.field)
            }
          }
        }
      }

      const sourceField =
        field.linked && target ? target.fields.find((f) => f.id === field.linked!.fieldId) : undefined

      metaById.set(field.id, {
        kind: 'linked',
        field,
        relationFieldId: validRel ? validRel.id : null,
        targetTableId: target ? target.id : null,
        sourceField,
        invalidFilter,
        compiledFilters,
        filterComputedFieldIds,
        filterRelationFields
      })
    }
  }
  return metaById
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
  const computedByTable = tables.map((table) => table.fields.filter(isComputed))
  if (!computedByTable.some((list) => list.length > 0)) return tables

  const tableById = new Map<string, Table>()
  for (let i = 0; i < tables.length; i++) tableById.set(tables[i].id, tables[i])

  const { deps, hasNow } = computeDependencies(tables, computedByTable)
  const textCache = getTextCache(textOf)

  // Step 1: Determine per-table cache status (unchanged, incremental, or full).
  const ctxs: TableEvalCtx[] = new Array(tables.length)
  const ctxById = new Map<string, TableEvalCtx>()
  const workingTables: Table[] = new Array(tables.length)
  const reusedTable: boolean[] = new Array(tables.length).fill(false)
  const cacheHits: (TableCacheEntry | null)[] = new Array(tables.length).fill(null)

  for (let i = 0; i < tables.length; i++) {
    const original = tables[i]
    const computedFields = computedByTable[i]
    if (computedFields.length === 0) {
      workingTables[i] = original
      reusedTable[i] = true
      const ctx: TableEvalCtx = {
        index: i,
        original,
        workingTable: original,
        computedFields,
        metaById: new Map(),
        nameIdx: fieldNameIndex(original.fields),
        recordIndexById: null,
        dirtyMask: null
      }
      ctxs[i] = ctx
      ctxById.set(original.id, ctx)
      continue
    }

    const entry = textCache.get(original.id)
    const selfDep = deps[i].has(original.id)
    let depsValid = false
    if (entry && !hasNow[i] && entry.today === today && entry.fields === original.fields) {
      depsValid = true
      for (const depId of deps[i]) {
        if (depId === original.id) continue
        const depTable = tableById.get(depId)
        const sig = entry.depSigs.get(depId)
        if (
          !depTable ||
          !sig ||
          depTable.fields !== sig.fields ||
          depTable.records !== sig.records ||
          depTable.records.length !== sig.length
        ) {
          depsValid = false
          break
        }
      }
    }

    // Case A: Exact table hit (only views/name changed, or sibling unrelated table changed)
    if (
      depsValid &&
      entry &&
      entry.records === original.records &&
      entry.recordLength === original.records.length
    ) {
      const outTable =
        original === entry.lastInputTable
          ? entry.lastOutputTable
          : { ...original, records: entry.computedRecords }
      workingTables[i] = outTable
      reusedTable[i] = true
      cacheHits[i] = entry
      const ctx: TableEvalCtx = {
        index: i,
        original,
        workingTable: outTable,
        computedFields,
        metaById: new Map(),
        nameIdx: fieldNameIndex(original.fields),
        recordIndexById: null,
        dirtyMask: null
      }
      ctxs[i] = ctx
      ctxById.set(original.id, ctx)
      continue
    }

    // Case B (incremental single-table edit) or Case C (full recompute)
    const canReuseUnchangedRows = depsValid && entry !== undefined && !selfDep
    const recordsLen = original.records.length
    const workingRecords = new Array<RecordRow>(recordsLen)
    const dirtyMask = new Uint8Array(recordsLen)
    let anyDirty = false

    for (let r = 0; r < recordsLen; r++) {
      const source = original.records[r]
      if (canReuseUnchangedRows) {
        const cachedRow = entry!.bySourceRecord.get(source)
        if (cachedRow !== undefined) {
          workingRecords[r] = cachedRow
          continue
        }
      }
      const values: Record<string, unknown> = { ...source.values }
      for (let c = 0; c < computedFields.length; c++) {
        values[computedFields[c].id] = UNCOMPUTED
      }
      workingRecords[r] = { ...source, values }
      dirtyMask[r] = 1
      anyDirty = true
    }

    const workingTable: Table = { ...original, records: workingRecords }
    workingTables[i] = workingTable
    const metaById = anyDirty ? compileTableMeta(original, computedFields, tableById, today) : new Map()
    const ctx: TableEvalCtx = {
      index: i,
      original,
      workingTable,
      computedFields,
      metaById,
      nameIdx: fieldNameIndex(original.fields),
      recordIndexById: null,
      dirtyMask: anyDirty ? dirtyMask : null
    }
    ctxs[i] = ctx
    ctxById.set(original.id, ctx)
  }

  /** Ensures a relation field's linked target primary titles are computed if
   *  the target table's primary field is itself a computed field. */
  function ensureRelationLabels(relationField: Field, record: RecordRow): void {
    const targetId = relationField.relation?.tableId
    if (!targetId) return
    const targetCtx = ctxById.get(targetId)
    if (!targetCtx || !targetCtx.dirtyMask) return
    const primary = targetCtx.original.fields[0]
    if (!primary || !isComputed(primary)) return
    const ids = record.values[relationField.id]
    if (!Array.isArray(ids) || ids.length === 0) return
    const targetIdxMap = getRecordIndex(targetCtx)
    for (let i = 0; i < ids.length; i++) {
      const recIdx = targetIdxMap.get(ids[i] as string)
      if (recIdx !== undefined && targetCtx.dirtyMask[recIdx]) {
        ensureCell(targetCtx, recIdx, primary.id)
      }
    }
  }

  function ensureCell(ctx: TableEvalCtx, recordIdx: number, fieldId: string): unknown {
    const record = ctx.workingTable.records[recordIdx]
    const current = record.values[fieldId]
    if (current !== UNCOMPUTED) {
      return current === PENDING ? '#CYCLE!' : current
    }
    const meta = ctx.metaById.get(fieldId)
    if (!meta) return current

    record.values[fieldId] = PENDING
    let value: unknown
    try {
      if (meta.kind === 'formula') {
        if (!meta.hasExpression) {
          value = undefined
        } else {
          value = evaluateParsedFormula(meta.parsed, {
            today,
            resolveField: (name: string): FormulaValue => {
              let ref = meta.resolvedRefs.get(name)
              if (ref === undefined && !meta.resolvedRefs.has(name)) {
                ref =
                  ctx.nameIdx.exact.get(name) ?? ctx.nameIdx.lower.get(name.toLowerCase())
                meta.resolvedRefs.set(name, ref)
              }
              if (!ref) return '#FIELD!'
              if (isComputed(ref)) {
                const computed = ensureCell(ctx, recordIdx, ref.id)
                if (computed === '#CYCLE!') return '#CYCLE!'
              } else if (ref.type === 'relation') {
                ensureRelationLabels(ref, record)
              }
              return fieldValueForFormula(ref, record, workingTables, textOf)
            }
          })
        }
      } else {
        if (!meta.relationFieldId || !meta.targetTableId || meta.invalidFilter) {
          value = undefined
        } else {
          const targetCtx = ctxById.get(meta.targetTableId)
          if (!targetCtx) {
            value = undefined
          } else {
            const ids = record.values[meta.relationFieldId]
            const linkedIndices: number[] = []
            const linked: RecordRow[] = []
            if (Array.isArray(ids) && ids.length > 0) {
              const targetIdxMap = getRecordIndex(targetCtx)
              const targetRecords = targetCtx.workingTable.records
              for (let i = 0; i < ids.length; i++) {
                const idx = targetIdxMap.get(ids[i] as string)
                if (idx !== undefined) {
                  linkedIndices.push(idx)
                  linked.push(targetRecords[idx])
                }
              }
            }

            let filtered = linked
            let filteredIndices = linkedIndices
            if (meta.compiledFilters && meta.compiledFilters.rules.length > 0 && linked.length > 0) {
              filtered = []
              filteredIndices = []
              for (let i = 0; i < linked.length; i++) {
                const tIdx = linkedIndices[i]
                const candidate = linked[i]
                if (targetCtx.dirtyMask && targetCtx.dirtyMask[tIdx]) {
                  for (let c = 0; c < meta.filterComputedFieldIds.length; c++) {
                    ensureCell(targetCtx, tIdx, meta.filterComputedFieldIds[c])
                  }
                }
                for (let r = 0; r < meta.filterRelationFields.length; r++) {
                  ensureRelationLabels(meta.filterRelationFields[r], candidate)
                }
                if (matchesCompiledFilters(candidate, meta.compiledFilters, workingTables, textOf)) {
                  filtered.push(candidate)
                  filteredIndices.push(tIdx)
                }
              }
            }

            const source = meta.sourceField
            if (source && filtered.length > 0) {
              if (isComputed(source) && targetCtx.dirtyMask) {
                for (let i = 0; i < filteredIndices.length; i++) {
                  const tIdx = filteredIndices[i]
                  if (targetCtx.dirtyMask[tIdx]) ensureCell(targetCtx, tIdx, source.id)
                }
              } else if (source.type === 'relation') {
                for (let i = 0; i < filtered.length; i++) {
                  ensureRelationLabels(source, filtered[i])
                }
              }
            }

            value = aggregateLinkedRecords(meta.field, source, filtered, workingTables, textOf)
          }
        }
      }
    } catch (err) {
      record.values[fieldId] = UNCOMPUTED
      throw err
    }
    record.values[fieldId] = value
    return value
  }

  // Step 2: Evaluate all dirty records across all tables.
  for (let i = 0; i < ctxs.length; i++) {
    const ctx = ctxs[i]
    if (!ctx.dirtyMask) continue
    const mask = ctx.dirtyMask
    const fields = ctx.computedFields
    const fieldLen = fields.length
    const recLen = mask.length
    for (let r = 0; r < recLen; r++) {
      if (!mask[r]) continue
      for (let c = 0; c < fieldLen; c++) {
        ensureCell(ctx, r, fields[c].id)
      }
    }
  }

  // Step 3: Preserve record identity via `copies` and update incremental cache.
  const result = new Array<Table>(tables.length)
  for (let i = 0; i < tables.length; i++) {
    const original = tables[i]
    const ctx = ctxs[i]
    if (reusedTable[i]) {
      result[i] = workingTables[i]
      if (cacheHits[i]) {
        cacheHits[i]!.lastInputTable = original
        cacheHits[i]!.lastOutputTable = result[i]
      }
      continue
    }

    const fields = ctx.computedFields
    const mask = ctx.dirtyMask
    const workingRecords = ctx.workingTable.records
    const finalRecords = new Array<RecordRow>(workingRecords.length)
    const prevEntry = textCache.get(original.id)
    const reusedCacheMap =
      prevEntry && !hasNow[i] && prevEntry.today === today && prevEntry.fields === original.fields && mask
        ? (() => {
            for (const depId of deps[i]) {
              if (depId === original.id) return null
              const depTable = tableById.get(depId)
              const sig = prevEntry.depSigs.get(depId)
              if (
                !depTable ||
                !sig ||
                depTable.fields !== sig.fields ||
                depTable.records !== sig.records ||
                depTable.records.length !== sig.length
              ) {
                return null
              }
            }
            return prevEntry.bySourceRecord
          })()
        : null
    const bySourceRecord = reusedCacheMap ?? new WeakMap<RecordRow, RecordRow>()

    for (let r = 0; r < workingRecords.length; r++) {
      const source = original.records[r]
      if (!mask || !mask[r]) {
        finalRecords[r] = workingRecords[r]
        if (!reusedCacheMap) bySourceRecord.set(source, workingRecords[r])
        continue
      }
      const computed = workingRecords[r]
      const made = copies.get(source)
      if (made) {
        let same = true
        for (let c = 0; c < fields.length; c++) {
          const fid = fields[c].id
          if (!(fid in made.values) || !Object.is(made.values[fid], computed.values[fid])) {
            same = false
            break
          }
        }
        if (same) {
          finalRecords[r] = made
          bySourceRecord.set(source, made)
          continue
        }
      }
      copies.set(source, computed)
      finalRecords[r] = computed
      bySourceRecord.set(source, computed)
    }

    const outTable: Table = { ...original, records: finalRecords }
    result[i] = outTable

    if (!hasNow[i]) {
      if (textCache.size > 64) textCache.clear()
      const depSigs = new Map<string, TableDepSig>()
      for (const depId of deps[i]) {
        if (depId === original.id) continue
        const depTable = tableById.get(depId)
        if (depTable) {
          depSigs.set(depId, {
            fields: depTable.fields,
            records: depTable.records,
            length: depTable.records.length
          })
        }
      }
      textCache.set(original.id, {
        today,
        fields: original.fields,
        records: original.records,
        recordLength: original.records.length,
        depSigs,
        computedRecords: finalRecords,
        bySourceRecord,
        lastInputTable: original,
        lastOutputTable: outTable
      })
    }
  }

  return result
}

export { rollupResultKind }
