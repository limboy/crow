import { dateValueParts } from './dateValues.ts'
import { rollupResultKind } from './filterRecords.ts'
import { isFormulaError } from './formula.ts'
import { withLinkedValues } from './linkedValues.ts'
import type {
  AttachmentValue,
  DateFormat,
  Field,
  FieldType,
  NumberFormat,
  RecordRow,
  SelectChoice,
  Table,
  VideoValue
} from './types'

/**
 * Reading what's in a cell, and putting it into words. Shared by the app's
 * views and the main process, which previews documents it has no window for.
 */

/** Orders a table's fields according to a view's optional per-view `fieldOrder`,
 *  appending any fields not mentioned in `fieldOrder` in their table order. */
export function orderedFields(fields: Field[], fieldOrder?: string[]): Field[] {
  if (!fieldOrder || fieldOrder.length === 0) return fields
  const byId = new Map(fields.map((f) => [f.id, f]))
  const seen = new Set<string>()
  const result: Field[] = []
  for (const id of fieldOrder) {
    const field = byId.get(id)
    if (field && !seen.has(id)) {
      seen.add(id)
      result.push(field)
    }
  }
  for (const field of fields) {
    if (!seen.has(field.id)) result.push(field)
  }
  return result
}

const shownTextOf = (field: Field, record: RecordRow, all: Table[]): string =>
  displayValue(field, cellValue(field, record), all)

/** The project's tables as views show them, with what lookup, rollup and
 *  formula fields work out to in place. Only for reading: edits go to the
 *  project itself. */
export function shownTables(tables: Table[], today?: string): Table[] {
  return withLinkedValues(tables, shownTextOf, today)
}

/** The value a field reads for a record. Every type but the computed ones
 *  stores it in `values`. Timestamps come from the record, and `shownTables`
 *  has already put lookups and rollups where a stored value would be. */
export function cellValue(field: Field, record: RecordRow): unknown {
  switch (field.type) {
    case 'createdTime':
      return record.createdAt
    case 'lastModifiedTime':
      // Records written before the app tracked modification read as untouched
      // since they were created, which is the truthful answer for them.
      return record.updatedAt ?? record.createdAt
    default:
      return record.values[field.id]
  }
}

/** Fixed 5-star scale for `rating` fields. */
const choiceMaps = new WeakMap<SelectChoice[], Map<string, SelectChoice>>()

function choiceMapOf(field: Field): Map<string, SelectChoice> | undefined {
  const choices = field.options?.choices
  if (!choices || choices.length === 0) return undefined
  let map = choiceMaps.get(choices)
  if (!map || map.size !== choices.length) {
    map = new Map<string, SelectChoice>()
    for (let i = 0; i < choices.length; i++) map.set(choices[i].id, choices[i])
    choiceMaps.set(choices, map)
  }
  return map
}

export function choiceById(field: Field, id: unknown): SelectChoice | undefined {
  if (typeof id !== 'string') return undefined
  return choiceMapOf(field)?.get(id)
}

export function choicesByIds(field: Field, ids: unknown): SelectChoice[] {
  if (!Array.isArray(ids) || ids.length === 0) return []
  const map = choiceMapOf(field)
  if (!map) return []
  const out: SelectChoice[] = []
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]
    if (typeof id === 'string') {
      const choice = map.get(id)
      if (choice !== undefined) out.push(choice)
    }
  }
  return out
}

const tableByIdMaps = new WeakMap<Table[], Map<string, Table>>()

function tableByIdMap(tables: Table[]): Map<string, Table> {
  let map = tableByIdMaps.get(tables)
  if (!map || map.size !== tables.length) {
    map = new Map<string, Table>()
    for (let i = 0; i < tables.length; i++) map.set(tables[i].id, tables[i])
    tableByIdMaps.set(tables, map)
  }
  return map
}

const recordByIdMaps = new WeakMap<RecordRow[], Map<string, RecordRow>>()

/** O(1) record lookup index, cached weakly per records array reference. */
export function recordIndexOf(records: RecordRow[]): Map<string, RecordRow> {
  let map = recordByIdMaps.get(records)
  if (!map || map.size !== records.length) {
    map = new Map<string, RecordRow>()
    for (let i = 0; i < records.length; i++) map.set(records[i].id, records[i])
    recordByIdMaps.set(records, map)
  }
  return map
}

/** The table a relation field links into, if it's still around. */
export function relationTable(field: Field, tables: Table[]): Table | undefined {
  if (field.type !== 'relation' || !field.relation || tables.length === 0) return undefined
  return tableByIdMap(tables).get(field.relation.tableId)
}

/** A relation cell always stores an array of record ids — one entry at most
 *  when the field isn't `multiple` — so toggling that setting never
 *  invalidates what's already stored. */
export function linkedRecordIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((id): id is string => typeof id === 'string')
}

/** Linked records in link order. Ids whose record is gone (deleted in the
 *  other table) simply drop out, the way an unknown choice id does. */
export function linkedRecords(field: Field, value: unknown, tables: Table[]): RecordRow[] {
  if (!Array.isArray(value) || value.length === 0) return []
  const target = relationTable(field, tables)
  if (!target) return []
  const index = recordIndexOf(target.records)
  const out: RecordRow[] = []
  for (let i = 0; i < value.length; i++) {
    const id = value[i]
    if (typeof id === 'string') {
      const rec = index.get(id)
      if (rec !== undefined) out.push(rec)
    }
  }
  return out
}

/** Whether a field's text can stand for the whole record. Image/audio fields
 *  display as internal file paths (e.g. app-image:///...), video/attachment as
 *  a raw object or array, and a relation's links aren't followed. */
export function canNameRecords(type: FieldType): boolean {
  return !['image', 'audio', 'video', 'attachment', 'relation'].includes(type)
}

/** How a record reads when linked from another table: its first field's text.
 *  That field can itself be a relation, which is why this doesn't resolve
 *  links — one level is enough to name a row, and it can't recurse. */
export function recordLabel(table: Table, record: RecordRow): string {
  const primary = table.fields[0]
  // A relation is let through for want of anything better, though all it can
  // say here is "Untitled".
  const showable = primary && (primary.type === 'relation' || canNameRecords(primary.type))
  const text = showable ? displayValue(primary, cellValue(primary, record)) : ''
  return text || 'Untitled'
}

/** A `video` cell's value, or undefined when the cell holds anything that
 *  isn't shaped like one. */
export function videoFrom(value: unknown): VideoValue | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const video = value as VideoValue
  return typeof video.url === 'string' && video.url !== '' ? video : undefined
}

/** What a video cell shows for itself when there's no poster to show. */
export function videoLabel(video: VideoValue): string {
  return video.name ?? 'Video'
}

/** Whether a view can feature this field as a card cover: an image, or a
 *  video by way of the frame captured from it. */
export function isCoverField(field: Field): boolean {
  return field.type === 'image' || field.type === 'video'
}

/** The image url a field contributes when a view features it as a cover or
 *  thumbnail. An `image` cell is the url itself; a `video` cell is the frame
 *  captured from it, which is why a video field can be picked as a cover at
 *  all. Anything else — or a video with no poster yet — has none. */
export function coverImageUrl(field: Field, value: unknown): string | undefined {
  if (field.type === 'video') return videoFrom(value)?.poster
  if (field.type !== 'image') return undefined
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** An `attachment` cell's well-formed files, filtering out anything that
 *  doesn't have the shape a real attachment value would. */
export function attachmentsFrom(value: unknown): AttachmentValue[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (v): v is AttachmentValue =>
      typeof v === 'object' &&
      v !== null &&
      typeof (v as AttachmentValue).url === 'string' &&
      typeof (v as AttachmentValue).name === 'string'
  )
}

/** Human-readable file size, e.g. `1.4 MB`. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`
}

export function isEmptyValue(field: Field, value: unknown): boolean {
  if (value === null || value === undefined) return true
  switch (field.type) {
    case 'checkbox':
      return value !== true
    case 'multiSelect':
    case 'relation':
    case 'attachment':
      return !Array.isArray(value) || value.length === 0
    case 'select':
      return choiceById(field, value) === undefined
    case 'video':
      return videoFrom(value) === undefined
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

/** Clamped 0–1 progress ratio for a `progress` number format. */
export function progressRatio(value: number, format?: NumberFormat): number {
  const max = format?.progressMax && format.progressMax > 0 ? format.progressMax : 100
  return Math.max(0, Math.min(1, value / max))
}

const numberFormatCache = new Map<string, Intl.NumberFormat>()

function cachedNumberFormat(
  useGrouping: boolean,
  minimumFractionDigits: number,
  maximumFractionDigits: number
): Intl.NumberFormat {
  const key = `${useGrouping ? 1 : 0}:${minimumFractionDigits}:${maximumFractionDigits}`
  let fmt = numberFormatCache.get(key)
  if (!fmt) {
    fmt = new Intl.NumberFormat(undefined, {
      useGrouping,
      minimumFractionDigits,
      maximumFractionDigits
    })
    numberFormatCache.set(key, fmt)
  }
  return fmt
}

/** Formats a finite number according to a field's `numberFormat`. */
export function formatNumberValue(value: number, format?: NumberFormat): string {
  if (!Number.isFinite(value)) return ''
  if (!format) return String(value)
  const useGrouping = format.thousands !== false
  const hasPrecision = typeof format.precision === 'number' && format.precision >= 0
  const precision = hasPrecision ? Math.min(6, Math.trunc(format.precision!)) : undefined

  switch (format.style) {
    case 'currency': {
      const symbol = format.currency ?? '$'
      const digits = precision ?? 2
      const absText = cachedNumberFormat(useGrouping, digits, digits).format(Math.abs(value))
      return value < 0 ? `-${symbol}${absText}` : `${symbol}${absText}`
    }
    case 'percent': {
      const pct = value * 100
      const text = cachedNumberFormat(useGrouping, precision ?? 0, precision ?? 2).format(pct)
      return `${text}%`
    }
    case 'progress': {
      const pct = progressRatio(value, format) * 100
      const digits = precision ?? 0
      const text = cachedNumberFormat(false, digits, digits).format(pct)
      return `${text}%`
    }
    case 'decimal':
    default:
      return cachedNumberFormat(useGrouping, precision ?? 0, precision ?? 6).format(value)
  }
}

export interface DateFormatInfo {
  value: DateFormat
  /** date-fns pattern for the date, and the time when the format shows one. */
  pattern: string
  /** Whether the format shows a wall-clock time as well as the date. Callers
   *  that render the time on its own — a calendar's event chip — read this to
   *  know whether the field is meant to show one at all. */
  hasTime: boolean
  /** Whether to append the computer's current UTC offset, e.g. ` (GMT+8)`. */
  zoned: boolean
}

/** Timestamp formats a `createdTime`/`lastModifiedTime` field can render in.
 *  The first is the default for a field that hasn't picked one. */
export const DATE_FORMATS: DateFormatInfo[] = [
  { value: 'slash', pattern: 'yyyy/MM/dd', hasTime: false, zoned: false },
  { value: 'slashTime', pattern: 'yyyy/MM/dd HH:mm', hasTime: true, zoned: false },
  { value: 'slashTimeZone', pattern: 'yyyy/MM/dd HH:mm', hasTime: true, zoned: true },
  { value: 'dash', pattern: 'yyyy-MM-dd', hasTime: false, zoned: false },
  { value: 'dashTime', pattern: 'yyyy-MM-dd HH:mm', hasTime: true, zoned: false },
  { value: 'dashTimeZone', pattern: 'yyyy-MM-dd HH:mm', hasTime: true, zoned: true }
]

export function dateFormatInfo(format: DateFormat | undefined): DateFormatInfo {
  return DATE_FORMATS.find((f) => f.value === format) ?? DATE_FORMATS[0]
}

/** The computer's offset from UTC at `date`, as `GMT+8` / `GMT-5:30`. Read at
 *  the instant being shown so a timestamp from the other side of a DST switch
 *  is labelled with the offset it is actually being rendered in. */
function gmtOffset(date: Date): string {
  const minutes = -date.getTimezoneOffset()
  const hours = Math.floor(Math.abs(minutes) / 60)
  const rest = Math.abs(minutes) % 60
  return `GMT${minutes < 0 ? '-' : '+'}${hours}${rest === 0 ? '' : `:${String(rest).padStart(2, '0')}`}`
}

const pad2 = (n: number): string => (n < 10 ? `0${n}` : `${n}`)
const pad4 = (n: number): string =>
  n >= 1000 ? `${n}` : n >= 100 ? `0${n}` : n >= 10 ? `00${n}` : `000${n}`

const localDateFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric'
})
const localDateTimeFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit'
})

const formattedDayCache = new Map<string, string>()

/** Renders a full ISO instant — a record's created/modified stamp — in local
 *  time. Unlike a `date` cell these are absolute moments, so they move with
 *  the computer's time zone rather than staying put. */
export function formatTimestamp(value: unknown, format?: DateFormat): string {
  const date = typeof value === 'string' || typeof value === 'number' ? new Date(value) : new Date(NaN)
  if (Number.isNaN(date.getTime())) return ''
  const info = dateFormatInfo(format)
  const sep = info.value.startsWith('dash') ? '-' : '/'
  const base = `${pad4(date.getFullYear())}${sep}${pad2(date.getMonth() + 1)}${sep}${pad2(date.getDate())}`
  const text = info.hasTime ? `${base} ${pad2(date.getHours())}:${pad2(date.getMinutes())}` : base
  return info.zoned ? `${text} (${gmtOffset(date)})` : text
}

/** Formats a single local date/time part using an explicit `dateFormat` when
 *  chosen, or the locale short date fallback when unset. */
export function formatLocalDate(
  day: string,
  time?: string,
  dateFormat?: DateFormat
): string {
  if (dateFormat) {
    const info = dateFormatInfo(dateFormat)
    const sep = info.value.startsWith('dash') ? '-' : '/'
    const base = sep === '-' ? day : `${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8, 10)}`
    if (!time) return base
    const text = `${base} ${time}`
    if (!info.zoned) return text
    const date = new Date(`${day}T${time}:00`)
    if (Number.isNaN(date.getTime())) return `${day} ${time}`
    return `${text} (${gmtOffset(date)})`
  }
  if (!time) {
    const cached = formattedDayCache.get(day)
    if (cached !== undefined) return cached
    const date = new Date(`${day}T00:00:00`)
    if (Number.isNaN(date.getTime())) return day
    const formatted = localDateFormat.format(date)
    if (formattedDayCache.size > 4096) formattedDayCache.clear()
    formattedDayCache.set(day, formatted)
    return formatted
  }
  const date = new Date(`${day}T${time}:00`)
  if (Number.isNaN(date.getTime())) return `${day} ${time}`
  return localDateTimeFormat.format(date)
}

/** Plain-text rendering of a value, used for search, sorting and fallbacks.
 *  `tables` only matters for relation fields, whose text lives in another
 *  table; callers without a project in reach can leave it off and get ''. */
export function displayValue(field: Field, value: unknown, tables: Table[] = []): string {
  if (isEmptyValue(field, value)) return ''
  switch (field.type) {
    case 'select':
      return choiceById(field, value)?.name ?? ''
    case 'multiSelect':
      return choicesByIds(field, value)
        .map((c) => c.name)
        .join(', ')
    case 'relation': {
      const target = relationTable(field, tables)
      if (!target) return ''
      return linkedRecords(field, value, tables)
        .map((record) => recordLabel(target, record))
        .join(', ')
    }
    case 'checkbox':
      return value === true ? 'Checked' : ''
    case 'number':
      return formatNumberValue(value as number, field.numberFormat)
    case 'rating':
      return String(value)
    // An average rarely comes out even; date/text rollups format accordingly.
    case 'rollup': {
      const kind = rollupResultKind(field)
      if (kind === 'number') {
        return field.numberFormat
          ? formatNumberValue(value as number, field.numberFormat)
          : String(Number((value as number).toFixed(2)))
      }
      if (kind === 'date') {
        const parts = dateValueParts(value)
        return parts ? formatLocalDate(parts.date, parts.time, field.dateFormat) : String(value)
      }
      return String(value)
    }
    case 'formula': {
      if (isFormulaError(value)) return value
      if (typeof value === 'number') {
        return field.numberFormat ? formatNumberValue(value, field.numberFormat) : String(value)
      }
      if (typeof value === 'boolean') return value ? 'true' : 'false'
      if (typeof value === 'string' && field.dateFormat) {
        const parts = dateValueParts(value)
        if (parts) {
          const start = formatLocalDate(parts.date, parts.time, field.dateFormat)
          return parts.endDate
            ? `${start} → ${formatLocalDate(parts.endDate, parts.endTime, field.dateFormat)}`
            : start
        }
      }
      return String(value)
    }
    case 'attachment':
      return attachmentsFrom(value)
        .map((a) => a.name)
        .join(', ')
    case 'video': {
      const video = videoFrom(value)
      return video ? (video.name ?? video.url) : ''
    }
    case 'createdTime':
    case 'lastModifiedTime':
      return formatTimestamp(value, field.dateFormat)
    case 'date': {
      const parts = dateValueParts(value)
      if (!parts) return String(value)
      const start = formatLocalDate(parts.date, parts.time, field.dateFormat)
      if (!parts.endDate) return start
      const end = formatLocalDate(parts.endDate, parts.endTime, field.dateFormat)
      return `${start} → ${end}`
    }
    default:
      return String(value)
  }
}
