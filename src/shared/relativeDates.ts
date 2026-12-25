/**
 * Days and spans of days named by how they stand to today, so that a filter —
 * or a CLI query — saved now still means the same thing next month. Days are
 * `yyyy-MM-dd` strings throughout, which compare in date order as they are.
 */

export type RelativeDay = 'today' | 'tomorrow' | 'yesterday'

export type RelativeRange =
  | 'thisWeek'
  | 'nextWeek'
  | 'lastWeek'
  | 'thisMonth'
  | 'nextMonth'
  | 'lastMonth'
  | 'thisYear'
  | 'next7Days'
  | 'next30Days'
  | 'last7Days'
  | 'last30Days'

export const RELATIVE_DAYS: Record<RelativeDay, string> = {
  today: 'Today',
  tomorrow: 'Tomorrow',
  yesterday: 'Yesterday'
}

export const RELATIVE_RANGES: Record<RelativeRange, string> = {
  thisWeek: 'This week',
  nextWeek: 'Next week',
  lastWeek: 'Last week',
  thisMonth: 'This month',
  nextMonth: 'Next month',
  lastMonth: 'Last month',
  thisYear: 'This year',
  next7Days: 'Next 7 days',
  next30Days: 'Next 30 days',
  last7Days: 'Last 7 days',
  last30Days: 'Last 30 days'
}

const pad = (n: number): string => String(n).padStart(2, '0')

export function dayOf(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The day it is where the computer is. */
export const localToday = (): string => dayOf(new Date())

/** `offset` days on from `day`. Counted at noon, so that the hour a clock
 *  change adds or takes can't tip it into the day next door. */
function shift(day: string, offset: number): string {
  const [year, month, date] = day.split('-').map(Number)
  return dayOf(new Date(year, month - 1, date + offset, 12))
}

const isKey = <T extends string>(all: Record<T, string>, value: unknown): value is T =>
  typeof value === 'string' && Object.hasOwn(all, value)

export const isRelativeDay = (value: unknown): value is RelativeDay =>
  isKey(RELATIVE_DAYS, value)
export const isRelativeRange = (value: unknown): value is RelativeRange =>
  isKey(RELATIVE_RANGES, value)

const dayCache = new Map<string, string>()
const rangeCache = new Map<string, [string, string]>()

/** The day a filter value names; one already written as a date is itself. */
export function resolveDay(value: string, today: string): string {
  if (!isRelativeDay(value)) return value
  const key = `${today}\0${value}`
  let hit = dayCache.get(key)
  if (hit !== undefined) return hit
  if (dayCache.size > 256) dayCache.clear()
  hit = shift(today, { yesterday: -1, today: 0, tomorrow: 1 }[value])
  dayCache.set(key, hit)
  return hit
}

/** First and last day of a span, both included. The rolling ones count today
 *  as their first or last day. Weeks start on Monday, as the calendar's do. */
export function resolveRange(range: RelativeRange, today: string): [string, string] {
  const key = `${today}\0${range}`
  const hit = rangeCache.get(key)
  if (hit !== undefined) return hit
  if (rangeCache.size > 256) rangeCache.clear()
  const [year, month, date] = today.split('-').map(Number)
  const week = (offset: number): [string, string] => {
    const sinceMonday = (new Date(year, month - 1, date, 12).getDay() + 6) % 7
    const start = shift(today, offset * 7 - sinceMonday)
    return [start, shift(start, 6)]
  }
  const monthAt = (offset: number): [string, string] => [
    dayOf(new Date(year, month - 1 + offset, 1, 12)),
    dayOf(new Date(year, month + offset, 0, 12))
  ]
  let result: [string, string]
  switch (range) {
    case 'thisWeek':
      result = week(0)
      break
    case 'nextWeek':
      result = week(1)
      break
    case 'lastWeek':
      result = week(-1)
      break
    case 'thisMonth':
      result = monthAt(0)
      break
    case 'nextMonth':
      result = monthAt(1)
      break
    case 'lastMonth':
      result = monthAt(-1)
      break
    case 'thisYear':
      result = [`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`]
      break
    case 'next7Days':
      result = [today, shift(today, 6)]
      break
    case 'next30Days':
      result = [today, shift(today, 29)]
      break
    case 'last7Days':
      result = [shift(today, -6), today]
      break
    case 'last30Days':
      result = [shift(today, -29), today]
      break
  }
  rangeCache.set(key, result)
  return result
}
