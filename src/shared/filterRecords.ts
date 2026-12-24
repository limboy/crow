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

function isEmptyForFilter(field: Field, value: unknown): boolean {
  if (value === null || value === undefined) return true
  switch (field.type) {
    case 'checkbox':
      return value !== true
    case 'multiSelect':
    case 'relation':
    case 'attachment':
      return !Array.isArray(value) || value.length === 0
    case 'select':
      return typeof value !== 'string' || !(field.options?.choices ?? []).some((c) => c.id === value)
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

function matchDateValue(
  field: Field,
  value: unknown,
  rule: FilterRule,
  today: string
): boolean {
  const parts = fieldDateParts(field, value)
  if (!parts) return false
  const startDay = parts.date
  const endDay = parts.endDate ?? parts.date
  if (rule.operator === 'within') {
    if (!isRelativeRange(rule.value)) return true
    const [first, last] = resolveRange(rule.value, today)
    // A range overlaps [first, last] when it starts on/before last and ends on/after first.
    return startDay <= last && endDay >= first
  }
  const day = resolveDay(String(rule.value), today)
  const localStart = parts.time && day.length > 10 ? `${parts.date}T${parts.time}` : startDay
  const localEnd = parts.endTime && day.length > 10 ? `${endDay}T${parts.endTime}` : endDay
  switch (rule.operator) {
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

function matchNumberValue(value: unknown, rule: FilterRule): boolean {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false
  const num = Number(rule.value)
  if (Number.isNaN(num)) return true
  switch (rule.operator) {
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

function matchTextValue(text: string, rule: FilterRule): boolean {
  const lhs = text.toLowerCase()
  const rhs = String(rule.value).toLowerCase()
  switch (rule.operator) {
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

export function matchesFilterRule(
  record: RecordRow,
  rule: FilterRule,
  field: Field,
  today: string,
  tables: Table[] = [],
  textOf?: CellTextResolver
): boolean {
  const value = rawCellValue(field, record)
  const empty = isEmptyForFilter(field, value)

  switch (rule.operator) {
    case 'isEmpty':
      return empty
    case 'isNotEmpty':
      return !empty
  }

  if (field.type === 'checkbox') {
    return rule.operator === 'is' ? value === true : value !== true
  }

  const target = rule.value
  if (!hasFilterValue(rule)) return true

  if (rule.operator === 'isAnyOf' || rule.operator === 'isNoneOf') {
    const wanted: unknown[] = Array.isArray(target) ? target : [target]
    const held: unknown[] = Array.isArray(value) ? value : [value]
    return held.some((id) => wanted.includes(id)) === (rule.operator === 'isAnyOf')
  }

  switch (field.type) {
    case 'select': {
      const match = value === target
      return rule.operator === 'is' ? match : !match
    }
    case 'multiSelect': {
      const has = Array.isArray(value) && value.includes(target)
      return rule.operator === 'contains' ? has : !has
    }
    case 'relation': {
      const ids = Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
      const has = ids.includes(String(target))
      return rule.operator === 'contains' ? has : !has
    }
    case 'number':
    case 'rating':
      return matchNumberValue(value, rule)
    case 'rollup': {
      const kind = rollupResultKind(field)
      if (kind === 'number') return matchNumberValue(value, rule)
      if (kind === 'date') return matchDateValue(field, value, rule, today)
      return matchTextValue(typeof value === 'string' ? value : '', rule)
    }
    case 'formula': {
      if (
        rule.operator === 'gt' ||
        rule.operator === 'lt' ||
        rule.operator === 'gte' ||
        rule.operator === 'lte'
      ) {
        if (typeof value === 'number') return matchNumberValue(value, rule)
        return matchDateValue(field, value, rule, today)
      }
      if (rule.operator === 'within') {
        return matchDateValue(field, value, rule, today)
      }
      if (typeof value === 'number' && !Number.isNaN(Number(target))) {
        if (rule.operator === 'is' || rule.operator === 'isNot') {
          return matchNumberValue(value, rule)
        }
      }
      if (typeof value === 'boolean') {
        const text = value ? 'true' : 'false'
        return matchTextValue(text, rule)
      }
      const text = textOf ? textOf(field, record, tables) : value == null ? '' : String(value)
      return matchTextValue(text, rule)
    }
    case 'date':
    case 'createdTime':
    case 'lastModifiedTime':
      return matchDateValue(field, value, rule, today)
    default: {
      const text =
        textOf && !isTimestampField(field.type)
          ? textOf(field, record, tables)
          : value == null
            ? ''
            : String(value)
      return matchTextValue(text, rule)
    }
  }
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
  const byId = new Map(fields.map((f) => [f.id, f]))
  const active = filters
    .map((rule) => ({ rule, field: byId.get(rule.fieldId) }))
    .filter(
      (entry): entry is { rule: FilterRule; field: Field } =>
        entry.field !== undefined &&
        filterOperatorsFor(entry.field).includes(entry.rule.operator) &&
        (!operatorNeedsValue(entry.field, entry.rule.operator) || hasFilterValue(entry.rule))
    )
  if (active.length === 0) return true
  const test = ({ rule, field }: { rule: FilterRule; field: Field }): boolean =>
    matchesFilterRule(record, rule, field, today, tables, textOf)
  return match === 'any' ? active.some(test) : active.every(test)
}
