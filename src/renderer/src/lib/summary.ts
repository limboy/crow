import { rollupResultKind } from '@shared/filterRecords'
import type { Field, RecordRow, SummaryKey, Table } from '@shared/types'
import {
  cellValue,
  displayValue,
  fieldDateParts,
  formatLocalDate,
  formatNumberValue,
  isEmptyValue
} from './fields'

export interface SummaryOption {
  key: SummaryKey
  /** Shown in the picker menu. */
  label: string
  /** Shown next to the value in the bottom bar, where space is tight. */
  short: string
}

/** Counting summaries, which mean the same thing for every field type. */
const BASIC_SUMMARIES: SummaryOption[] = [
  { key: 'none', label: 'None', short: '' },
  { key: 'empty', label: 'Empty', short: 'Empty' },
  { key: 'filled', label: 'Filled', short: 'Filled' },
  { key: 'unique', label: 'Unique', short: 'Unique' },
  { key: 'percentEmpty', label: 'Percent Empty', short: 'Empty' },
  { key: 'percentFilled', label: 'Percent Filled', short: 'Filled' },
  { key: 'percentUnique', label: 'Percent Unique', short: 'Unique' }
]

const NUMBER_SUMMARIES: SummaryOption[] = [
  { key: 'sum', label: 'Sum', short: 'Sum' },
  { key: 'average', label: 'Average', short: 'Avg' },
  { key: 'median', label: 'Median', short: 'Median' },
  { key: 'min', label: 'Min', short: 'Min' },
  { key: 'max', label: 'Max', short: 'Max' },
  { key: 'range', label: 'Range', short: 'Range' }
]

const DATE_SUMMARIES: SummaryOption[] = [
  { key: 'earliest', label: 'Earliest Date', short: 'Earliest' },
  { key: 'latest', label: 'Latest Date', short: 'Latest' },
  { key: 'dateRange', label: 'Date Range', short: 'Range' }
]

/** Summaries a column can show: the counting ones every field has, plus the
 *  arithmetic/chronological ones that only make sense for its type. */
export function summaryOptions(field: Field): SummaryOption[] {
  switch (field.type) {
    case 'number':
    case 'rating':
    case 'formula':
      return [...BASIC_SUMMARIES, ...NUMBER_SUMMARIES]
    case 'rollup': {
      const kind = rollupResultKind(field)
      if (kind === 'number') return [...BASIC_SUMMARIES, ...NUMBER_SUMMARIES]
      if (kind === 'date') return [...BASIC_SUMMARIES, ...DATE_SUMMARIES]
      return BASIC_SUMMARIES
    }
    case 'date':
    case 'createdTime':
    case 'lastModifiedTime':
      return [...BASIC_SUMMARIES, ...DATE_SUMMARIES]
    default:
      return BASIC_SUMMARIES
  }
}

export function summaryOption(field: Field, key: SummaryKey | undefined): SummaryOption | undefined {
  if (!key || key === 'none') return undefined
  return summaryOptions(field).find((o) => o.key === key)
}

function formatNumber(value: number, field?: Field): string {
  if (!Number.isFinite(value)) return '—'
  if (field?.numberFormat && field.numberFormat.style !== 'progress') {
    return formatNumberValue(value, field.numberFormat)
  }
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 })
}

function formatPercent(part: number, total: number): string {
  if (total === 0) return '—'
  return `${((part / total) * 100).toLocaleString(undefined, { maximumFractionDigits: 1 })}%`
}

/** Every usable number in a column — the basis of both the footer's
 *  arithmetic summaries and a dashboard chart's aggregates. */
export function numberValues(field: Field, records: RecordRow[]): number[] {
  return records
    .map((r) => cellValue(field, r))
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
}

/** Extracts sorted start/end boundary day strings across date cells, including
 *  both endpoints of date ranges. */
function dateBounds(field: Field, records: RecordRow[]): { earliest: string; latest: string } | undefined {
  let earliest: string | undefined
  let latest: string | undefined
  for (const r of records) {
    const val = cellValue(field, r)
    if (isEmptyValue(field, val)) continue
    const parts = fieldDateParts(field, val)
    if (!parts) continue
    const start = parts.time ? `${parts.date}T${parts.time}` : parts.date
    const end = parts.endDate
      ? parts.endTime
        ? `${parts.endDate}T${parts.endTime}`
        : parts.endDate
      : start
    if (earliest === undefined || start < earliest) earliest = start
    if (latest === undefined || end > latest) latest = end
  }
  return earliest && latest ? { earliest, latest } : undefined
}

/** Whole days apart between two local `YYYY-MM-DD...` strings. */
function daysBetween(from: string, to: string): number | undefined {
  const start = new Date(`${from.slice(0, 10)}T00:00:00`).getTime()
  const end = new Date(`${to.slice(0, 10)}T00:00:00`).getTime()
  if (Number.isNaN(start) || Number.isNaN(end)) return undefined
  return Math.round((end - start) / 86_400_000)
}

/**
 * The summary's value as display text, computed over whatever records the view
 * is currently showing. Returns '' when there's nothing to show (no summary
 * picked); '—' when the summary applies but the column has no usable values.
 *
 * `tables` only matters for relation columns, whose text lives in another table.
 */
export function summaryValue(
  field: Field,
  key: SummaryKey | undefined,
  records: RecordRow[],
  tables: Table[] = []
): string {
  if (!key || key === 'none') return ''
  const total = records.length

  switch (key) {
    case 'empty':
    case 'filled':
    case 'percentEmpty':
    case 'percentFilled': {
      const empty = records.reduce(
        (count, r) => (isEmptyValue(field, cellValue(field, r)) ? count + 1 : count),
        0
      )
      if (key === 'empty') return String(empty)
      if (key === 'filled') return String(total - empty)
      if (key === 'percentEmpty') return formatPercent(empty, total)
      return formatPercent(total - empty, total)
    }
    case 'unique':
    case 'percentUnique': {
      const seen = new Set<string>()
      records.forEach((r) => {
        const value = cellValue(field, r)
        if (!isEmptyValue(field, value)) seen.add(displayValue(field, value, tables))
      })
      return key === 'unique' ? String(seen.size) : formatPercent(seen.size, total)
    }
    case 'sum':
    case 'average':
    case 'median':
    case 'min':
    case 'max':
    case 'range': {
      const numbers = numberValues(field, records)
      if (numbers.length === 0) return '—'
      switch (key) {
        case 'sum':
          return formatNumber(numbers.reduce((a, b) => a + b, 0), field)
        case 'average':
          return formatNumber(numbers.reduce((a, b) => a + b, 0) / numbers.length, field)
        case 'median': {
          const sorted = [...numbers].sort((a, b) => a - b)
          const mid = Math.floor(sorted.length / 2)
          return formatNumber(
            sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid],
            field
          )
        }
        case 'min':
          return formatNumber(Math.min(...numbers), field)
        case 'max':
          return formatNumber(Math.max(...numbers), field)
        default:
          return formatNumber(Math.max(...numbers) - Math.min(...numbers), field)
      }
    }
    case 'earliest':
    case 'latest':
    case 'dateRange': {
      const bounds = dateBounds(field, records)
      if (!bounds) return '—'
      if (key === 'earliest') {
        const [d, t] = bounds.earliest.split('T')
        return formatLocalDate(d, t, field.dateFormat)
      }
      if (key === 'latest') {
        const [d, t] = bounds.latest.split('T')
        return formatLocalDate(d, t, field.dateFormat)
      }
      const days = daysBetween(bounds.earliest, bounds.latest)
      if (days === undefined) return '—'
      return `${days.toLocaleString()} ${days === 1 ? 'day' : 'days'}`
    }
    default:
      return ''
  }
}
