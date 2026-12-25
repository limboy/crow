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

const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

function digit(s: string, i: number): number {
  const c = s.charCodeAt(i) - 48
  return c >= 0 && c <= 9 ? c : -1
}

function parse2(s: string, i: number): number {
  const a = digit(s, i)
  const b = digit(s, i + 1)
  return a < 0 || b < 0 ? -1 : a * 10 + b
}

function parse4(s: string, i: number): number {
  const hi = parse2(s, i)
  const lo = parse2(s, i + 2)
  return hi < 0 || lo < 0 ? -1 : hi * 100 + lo
}

function parseSingleDate(value: string): { date: string; time?: string } | undefined {
  const len = value.length
  if (len !== 10 && len !== 16) return undefined
  if (value.charCodeAt(4) !== 45 || value.charCodeAt(7) !== 45) return undefined
  const year = parse4(value, 0)
  const month = parse2(value, 5)
  const day = parse2(value, 8)
  if (year < 0 || month < 1 || month > 12 || day < 1) return undefined
  const maxDay = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month]
  if (day > maxDay) return undefined
  if (len === 10) return { date: value }
  if (value.charCodeAt(10) !== 84 || value.charCodeAt(13) !== 58) return undefined
  const hour = parse2(value, 11)
  const minute = parse2(value, 14)
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return undefined
  return { date: value.slice(0, 10), time: value.slice(11) }
}

export function dateValueParts(value: unknown): DateParts | undefined {
  if (typeof value !== 'string') return undefined
  const len = value.length
  if (len === 10 || len === 16) return parseSingleDate(value)
  const slash = value.indexOf('/')
  if (slash === -1) return undefined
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

const pad2 = (n: number): string => (n < 10 ? `0${n}` : `${n}`)
const pad4 = (n: number): string =>
  n >= 1000 ? `${n}` : n >= 100 ? `0${n}` : n >= 10 ? `00${n}` : `000${n}`

export function timestampParts(value: unknown): { date: string; time: string } | undefined {
  const date =
    typeof value === 'string' || typeof value === 'number' ? new Date(value) : new Date(NaN)
  if (Number.isNaN(date.getTime())) return undefined
  return {
    date: `${pad4(date.getFullYear())}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`,
    time: `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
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
