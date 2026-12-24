import type { Field, FieldType } from './types'

/**
 * Shared date & date-range parsing without external dependencies, so the app
 * renderer, shared filter/formula engines, and the Node CLI all interpret date
 * cells identically.
 *
 * A single date is `"YYYY-MM-DD"` or `"YYYY-MM-DDTHH:mm"`.
 * A date range is an ISO-8601 interval `"<start>/<end>"` where each side uses
 * the same single-date form. Keeping the start first preserves chronological
 * string sorting and keeps CLI / CSV representations human-readable.
 */

export const SINGLE_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/
export const DATE_VALUE_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?(?:\/\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?)?$/

export interface DateParts {
  date: string
  time?: string
  endDate?: string
  endTime?: string
}

export function isTimestampField(type: FieldType): boolean {
  return type === 'createdTime' || type === 'lastModifiedTime'
}

function parseSingleDate(value: string): { date: string; time?: string } | undefined {
  if (!SINGLE_DATE_PATTERN.test(value)) return undefined
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  const date = new Date(year, month - 1, day)
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return undefined
  }
  if (value.length === 10) return { date: value }
  const time = value.slice(11)
  const [hour, minute] = time.split(':').map(Number)
  if (hour > 23 || minute > 59) return undefined
  return { date: value.slice(0, 10), time }
}

export function dateValueParts(value: unknown): DateParts | undefined {
  if (typeof value !== 'string' || !DATE_VALUE_PATTERN.test(value)) return undefined
  const slash = value.indexOf('/')
  if (slash === -1) return parseSingleDate(value)
  const start = parseSingleDate(value.slice(0, slash))
  const end = parseSingleDate(value.slice(slash + 1))
  if (!start || !end) return undefined
  // Normalize inverted ranges so start is never after end.
  const startKey = start.time ? `${start.date}T${start.time}` : start.date
  const endKey = end.time ? `${end.date}T${end.time}` : end.date
  if (endKey < startKey) {
    return { date: end.date, time: end.time, endDate: start.date, endTime: start.time }
  }
  return { date: start.date, time: start.time, endDate: end.date, endTime: end.time }
}

const pad = (n: number): string => String(n).padStart(2, '0')

export function timestampParts(value: unknown): { date: string; time: string } | undefined {
  const date =
    typeof value === 'string' || typeof value === 'number' ? new Date(value) : new Date(NaN)
  if (Number.isNaN(date.getTime())) return undefined
  return {
    date: `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`
  }
}

export function fieldDateParts(field: Field, value: unknown): DateParts | undefined {
  if (isTimestampField(field.type)) return timestampParts(value)
  return dateValueParts(value)
}

/** Builds a canonical stored date or date-range string from its parts. */
export function buildDateValue(parts: DateParts): string {
  const start = parts.time ? `${parts.date}T${parts.time}` : parts.date
  if (!parts.endDate) return start
  const end = parts.endTime ? `${parts.endDate}T${parts.endTime}` : parts.endDate
  if (end === start) return start
  return end < start ? `${end}/${start}` : `${start}/${end}`
}
