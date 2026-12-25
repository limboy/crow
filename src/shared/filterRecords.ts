import { fieldDateParts, isTimestampField } from './dateValues.ts'
import { isRelativeRange, localToday, resolveDay, resolveRange } from './relativeDates.ts'
import type {
  Field,
  FieldType,
  FilterMatch,
  FilterOperator,
  FilterRule,
  RecordRow,
  RollupAggregate,
  SelectChoice,
  Table
} from './types'

/**
 * Shared record-filtering logic used by view filters, conditional formatting,
 * conditional lookup/rollup fields, and the CLI.
 */

export type RollupKind = 'number' | 'text' | 'date'

export function rollupResultKind(field: Field): RollupKind {
  const agg: RollupAggregate = field.linked?.aggregate ?? 'count'
  if (agg === 'join') return 'text'
  if (agg === 'earliest' || agg === 'latest') return 'date'
  return 'number'
}

const TEXT_OPERATORS: FilterOperator[] = ['contains', 'notContains', 'is', 'isNot']
const NUMBER_OPERATORS: FilterOperator[] = ['is', 'isNot', 'gt', 'gte', 'lt', 'lte']
const DATE_OPERATORS: FilterOperator[] = ['is', 'within', 'lt', 'gt', 'lte', 'gte']
const EMPTY_OPERATORS: FilterOperator[] = ['isEmpty', 'isNotEmpty']

/** The operators that mean something for a field, its default first. A rule
 *  with any other is ignored. */
export function filterOperatorsFor(field: Field): FilterOperator[] {
  switch (field.type) {
    case 'text':
    case 'url':
    case 'lookup':
      return [...TEXT_OPERATORS, ...EMPTY_OPERATORS]
    case 'number':
    case 'rating':
      return [...NUMBER_OPERATORS, ...EMPTY_OPERATORS]
    case 'rollup': {
      const kind = rollupResultKind(field)
      const operators =
        kind === 'text' ? TEXT_OPERATORS : kind === 'date' ? DATE_OPERATORS : NUMBER_OPERATORS
      return [...operators, ...EMPTY_OPERATORS]
    }
    case 'formula':
      return [...TEXT_OPERATORS, 'gt', 'gte', 'lt', 'lte', ...EMPTY_OPERATORS]
    case 'select':
      return ['is', 'isNot', 'isAnyOf', 'isNoneOf', ...EMPTY_OPERATORS]
    case 'multiSelect':
      return ['contains', 'notContains', 'isAnyOf', 'isNoneOf', ...EMPTY_OPERATORS]
    case 'date':
    case 'createdTime':
    case 'lastModifiedTime':
      return [...DATE_OPERATORS, ...EMPTY_OPERATORS]
    case 'checkbox':
      return ['is', 'isNot']
    case 'relation':
      return ['contains', 'notContains', ...EMPTY_OPERATORS]
    case 'image':
    case 'audio':
    case 'video':
    case 'attachment':
      return EMPTY_OPERATORS
  }
}

/** Whether an operator compares with something, rather than standing alone. */
export function operatorNeedsValue(field: Field, operator: FilterOperator): boolean {
  return field.type !== 'checkbox' && !EMPTY_OPERATORS.includes(operator)
}

/** Whether a filter written for one type still means the same for the other. */
export function sameFilterKind(a: FieldType, b: FieldType): boolean {
  const kind = (type: FieldType): string =>
    type === 'url' ? 'text' : type === 'rating' ? 'number' : isTimestampField(type) ? 'date' : type
  return kind(a) === kind(b) && a !== 'relation'
}

export type CellTextResolver = (field: Field, record: RecordRow, tables: Table[]) => string

function rawCellValue(field: Field, record: RecordRow): unknown {
  if (field.type === 'createdTime') return record.createdAt
  if (field.type === 'lastModifiedTime') return record.updatedAt ?? record.createdAt
  return record.values[field.id]
}

const choiceIdSets = new WeakMap<SelectChoice[], Set<string>>()

function choiceIdSet(field: Field): Set<string> | undefined {
  const choices = field.options?.choices
  if (!choices || choices.length === 0) return undefined
  let set = choiceIdSets.get(choices)
  if (!set || set.size !== choices.length) {
    set = new Set(choices.map((c) => c.id))
    choiceIdSets.set(choices, set)
  }
  return set
}

function isEmptyForFilter(field: Field, value: unknown): boolean {
  if (value === null || value === undefined) return true
  switch (field.type) {
    case 'checkbox':
      return value !== true
    case 'multiSelect':
    case 'relation':
    case 'attachment':
      return !Array.isArray(value) || value.length === 0
    case 'select': {
      if (typeof value !== 'string') return true
      const ids = choiceIdSet(field)
      return !ids || !ids.has(value)
    }
    case 'video':
      return typeof value !== 'object' || typeof (value as { url?: unknown }).url !== 'string'
    case 'number':
    case 'rating':
      return typeof value !== 'number' || !Number.isFinite(value)
    case 'rollup': {
      const kind = rollupResultKind(field)
      if (kind === 'number') return typeof value !== 'number' || !Number.isFinite(value)
      return typeof value !== 'string' || value.trim() === ''
    }
    case 'formula':
      if (typeof value === 'number') return !Number.isFinite(value)
      if (typeof value === 'boolean') return false
      return typeof value !== 'string' || value.trim() === ''
    default:
      return typeof value !== 'string' || value.trim() === ''
  }
}

export function hasFilterValue(rule: FilterRule): boolean {
  if (rule.value === undefined || rule.value === null || rule.value === '') return false
  if (Array.isArray(rule.value)) return rule.value.length > 0
  return true
}

export interface CompiledFilterRule {
  rule: FilterRule
  field: Field
  operator: FilterOperator
  hasValue: boolean
  target: unknown
  targetStr: string
  lowerTarget: string
  numTarget: number
  numValid: boolean
  wantedSet: Set<unknown> | null
  rollupKind: RollupKind | null
  resolvedRange: [string, string] | null
  resolvedDay: string | null
}

/** Pre-parses a filter rule once so evaluating it across thousands of records
 *  never repeats string lowercasing, number parsing, Set construction, or
 *  relative-date resolution. */
export function compileFilterRule(
  rule: FilterRule,
  field: Field,
  today: string
): CompiledFilterRule {
  const operator = rule.operator
  const hasValue = hasFilterValue(rule)
  const target = rule.value
  const targetStr = hasValue ? String(target) : ''
  const lowerTarget = hasValue ? targetStr.toLowerCase() : ''
  const numTarget = hasValue ? Number(target) : NaN
  const numValid = hasValue && !Number.isNaN(numTarget)
  const wantedSet =
    hasValue && (operator === 'isAnyOf' || operator === 'isNoneOf')
      ? new Set<unknown>(Array.isArray(target) ? target : [target])
      : null
  const rollupKind = field.type === 'rollup' ? rollupResultKind(field) : null
  const isDateLike =
    field.type === 'date' ||
    field.type === 'createdTime' ||
    field.type === 'lastModifiedTime' ||
    field.type === 'formula' ||
    rollupKind === 'date'
  let resolvedRange: [string, string] | null = null
  let resolvedDay: string | null = null
  if (hasValue && isDateLike) {
    if (operator === 'within') {
      if (isRelativeRange(target)) resolvedRange = resolveRange(target, today)
    } else {
      resolvedDay = resolveDay(targetStr, today)
    }
  }
  return {
    rule,
    field,
    operator,
    hasValue,
    target,
    targetStr,
    lowerTarget,
    numTarget,
    numValid,
    wantedSet,
    rollupKind,
    resolvedRange,
    resolvedDay
  }
}

export interface CompiledFilters {
  rules: CompiledFilterRule[]
  match: FilterMatch
}

export function compileFilters(
  filters: FilterRule[],
  fields: Field[],
  match: FilterMatch = 'all',
  today: string = localToday()
): CompiledFilters {
  if (filters.length === 0) return { rules: [], match }
  const byId = new Map<string, Field>()
  for (const f of fields) byId.set(f.id, f)
  const rules: CompiledFilterRule[] = []
  for (const rule of filters) {
    const field = byId.get(rule.fieldId)
    if (!field) continue
    if (!filterOperatorsFor(field).includes(rule.operator)) continue
    if (operatorNeedsValue(field, rule.operator) && !hasFilterValue(rule)) continue
    rules.push(compileFilterRule(rule, field, today))
  }
  return { rules, match }
}

function matchDateCompiled(value: unknown, compiled: CompiledFilterRule): boolean {
  const parts = fieldDateParts(compiled.field, value)
  if (!parts) return false
  const startDay = parts.date
  const endDay = parts.endDate ?? parts.date
  if (compiled.operator === 'within') {
    if (!compiled.resolvedRange) return true
    const [first, last] = compiled.resolvedRange
    return startDay <= last && endDay >= first
  }
  const day = compiled.resolvedDay ?? compiled.targetStr
  const hasDayTime = day.length > 10
  const localStart = parts.time && hasDayTime ? `${parts.date}T${parts.time}` : startDay
  const localEnd = parts.endTime && hasDayTime ? `${endDay}T${parts.endTime}` : endDay
  switch (compiled.operator) {
    case 'is':
      return day >= localStart && day <= localEnd
    case 'isNot':
      return day < localStart || day > localEnd
    case 'gt':
      return localStart > day
    case 'lt':
      return localStart < day
    case 'gte':
      return localEnd >= day
    case 'lte':
      return localStart <= day
    default:
      return true
  }
}

function matchNumberCompiled(value: unknown, compiled: CompiledFilterRule): boolean {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false
  if (!compiled.numValid) return true
  const num = compiled.numTarget
  switch (compiled.operator) {
    case 'is':
      return value === num
    case 'isNot':
      return value !== num
    case 'gt':
      return value > num
    case 'lt':
      return value < num
    case 'gte':
      return value >= num
    case 'lte':
      return value <= num
    default:
      return true
  }
}

function matchTextCompiled(text: string, compiled: CompiledFilterRule): boolean {
  const lhs = text.toLowerCase()
  const rhs = compiled.lowerTarget
  switch (compiled.operator) {
    case 'contains':
      return lhs.includes(rhs)
    case 'notContains':
      return !lhs.includes(rhs)
    case 'is':
      return lhs === rhs
    case 'isNot':
      return lhs !== rhs
    default:
      return true
  }
}

export function matchesCompiledRule(
  record: RecordRow,
  compiled: CompiledFilterRule,
  tables: Table[] = [],
  textOf?: CellTextResolver
): boolean {
  const { field, operator } = compiled
  const value = rawCellValue(field, record)

  if (operator === 'isEmpty') return isEmptyForFilter(field, value)
  if (operator === 'isNotEmpty') return !isEmptyForFilter(field, value)

  if (field.type === 'checkbox') {
    return operator === 'is' ? value === true : value !== true
  }

  if (!compiled.hasValue) return true

  if (compiled.wantedSet !== null) {
    const wanted = compiled.wantedSet
    let any = false
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        if (wanted.has(value[i])) {
          any = true
          break
        }
      }
    } else {
      any = wanted.has(value)
    }
    return any === (operator === 'isAnyOf')
  }

  switch (field.type) {
    case 'select': {
      const match = value === compiled.target
      return operator === 'is' ? match : !match
    }
    case 'multiSelect': {
      const has = Array.isArray(value) && value.includes(compiled.target)
      return operator === 'contains' ? has : !has
    }
    case 'relation': {
      const has = Array.isArray(value) && value.includes(compiled.targetStr)
      return operator === 'contains' ? has : !has
    }
    case 'number':
    case 'rating':
      return matchNumberCompiled(value, compiled)
    case 'rollup': {
      if (compiled.rollupKind === 'number') return matchNumberCompiled(value, compiled)
      if (compiled.rollupKind === 'date') return matchDateCompiled(value, compiled)
      return matchTextCompiled(typeof value === 'string' ? value : '', compiled)
    }
    case 'formula': {
      if (
        operator === 'gt' ||
        operator === 'lt' ||
        operator === 'gte' ||
        operator === 'lte'
      ) {
        if (typeof value === 'number') return matchNumberCompiled(value, compiled)
        return matchDateCompiled(value, compiled)
      }
      if (operator === 'within') {
        return matchDateCompiled(value, compiled)
      }
      if (typeof value === 'number' && compiled.numValid) {
        if (operator === 'is' || operator === 'isNot') {
          return matchNumberCompiled(value, compiled)
        }
      }
      if (typeof value === 'boolean') {
        return matchTextCompiled(value ? 'true' : 'false', compiled)
      }
      const text = textOf ? textOf(field, record, tables) : value == null ? '' : String(value)
      return matchTextCompiled(text, compiled)
    }
    case 'date':
    case 'createdTime':
    case 'lastModifiedTime':
      return matchDateCompiled(value, compiled)
    default: {
      const text =
        textOf && !isTimestampField(field.type)
          ? textOf(field, record, tables)
          : value == null
            ? ''
            : String(value)
      return matchTextCompiled(text, compiled)
    }
  }
}

export function matchesCompiledFilters(
  record: RecordRow,
  compiled: CompiledFilters,
  tables: Table[] = [],
  textOf?: CellTextResolver
): boolean {
  const { rules, match } = compiled
  const len = rules.length
  if (len === 0) return true
  if (match === 'any') {
    for (let i = 0; i < len; i++) {
      if (matchesCompiledRule(record, rules[i], tables, textOf)) return true
    }
    return false
  }
  for (let i = 0; i < len; i++) {
    if (!matchesCompiledRule(record, rules[i], tables, textOf)) return false
  }
  return true
}

export function matchesFilterRule(
  record: RecordRow,
  rule: FilterRule,
  field: Field,
  today: string,
  tables: Table[] = [],
  textOf?: CellTextResolver
): boolean {
  return matchesCompiledRule(record, compileFilterRule(rule, field, today), tables, textOf)
}

/** Whether a record passes a set of rules. A rule that isn't finished — no
 *  value yet, or an operator the field doesn't have — has no say in it. */
export function matchesFilters(
  record: RecordRow,
  filters: FilterRule[],
  fields: Field[],
  match: FilterMatch = 'all',
  today: string = localToday(),
  tables: Table[] = [],
  textOf?: CellTextResolver
): boolean {
  if (filters.length === 0) return true
  return matchesCompiledFilters(record, compileFilters(filters, fields, match, today), tables, textOf)
}
