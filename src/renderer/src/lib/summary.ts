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

const defaultNumberFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const percentNumberFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
const integerFmt = new Intl.NumberFormat(undefined)

function formatNumber(value: number, field?: Field): string {
  if (!Number.isFinite(value)) return '—'
  if (field?.numberFormat && field.numberFormat.style !== 'progress') {
    return formatNumberValue(value, field.numberFormat)
  }
  return defaultNumberFmt.format(value)
}

function formatPercent(part: number, total: number): string {
  if (total === 0) return '—'
  return `${percentNumberFmt.format((part / total) * 100)}%`
}

/** Every usable number in a column — the basis of both the footer's
 *  arithmetic summaries and a dashboard chart's aggregates. */
export function numberValues(field: Field, records: RecordRow[]): number[] {
  const out: number[] = []
  for (let i = 0; i < records.length; i++) {
    const v = cellValue(field, records[i])
    if (typeof v === 'number' && Number.isFinite(v)) out.push(v)
  }
  return out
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
  const y1 = Number(from.slice(0, 4))
  const m1 = Number(from.slice(5, 7))
  const d1 = Number(from.slice(8, 10))
  const y2 = Number(to.slice(0, 4))
  const m2 = Number(to.slice(5, 7))
  const d2 = Number(to.slice(8, 10))
  const start = Date.UTC(y1, m1 - 1, d1)
  const end = Date.UTC(y2, m2 - 1, d2)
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
      const count = numbers.length
      if (count === 0) return '—'
      switch (key) {
        case 'sum': {
          let sum = 0
          for (let i = 0; i < count; i++) sum += numbers[i]
          return formatNumber(sum, field)
        }
        case 'average': {
          let sum = 0
          for (let i = 0; i < count; i++) sum += numbers[i]
          return formatNumber(sum / count, field)
        }
        case 'median': {
          const sorted = [...numbers].sort((a, b) => a - b)
          const mid = Math.floor(count / 2)
          return formatNumber(
            count % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid],
            field
          )
        }
        case 'min': {
          let min = numbers[0]
          for (let i = 1; i < count; i++) if (numbers[i] < min) min = numbers[i]
          return formatNumber(min, field)
        }
        case 'max': {
          let max = numbers[0]
          for (let i = 1; i < count; i++) if (numbers[i] > max) max = numbers[i]
          return formatNumber(max, field)
        }
        default: {
          let min = numbers[0]
          let max = numbers[0]
          for (let i = 1; i < count; i++) {
            const v = numbers[i]
            if (v < min) min = v
            if (v > max) max = v
          }
          return formatNumber(max - min, field)
        }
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
      return `${integerFmt.format(days)} ${days === 1 ? 'day' : 'days'}`
    }
    default:
      return ''
  }
}
