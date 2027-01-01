import {
  AlignLeft,
  AudioLines,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  CircleChevronDown,
  Hash,
  Image as ImageIcon,
  Link2,
  Paperclip,
  Sigma,
  SquareCheck,
  SquareArrowOutUpRight,
  SquareFunction,
  Star,
  Tags,
  Video,
  Waypoints,
  type LucideIcon
} from 'lucide-react'
import {
  buildDateValue,
  DATE_VALUE_PATTERN,
  dateValueParts,
  fieldDateParts,
  isTimestampField,
  timestampParts,
  type DateParts
} from '@shared/dateValues'
import { rollupResultKind } from '@shared/filterRecords'
import { isFormulaError } from '@shared/formula'
import { isFormulaField, isLinkedField, withLinkedValues } from '@shared/linkedValues'
import type {
  AttachmentValue,
  ChoiceColor,
  DateFormat,
  Field,
  FieldType,
  FilterOperator,
  NumberFormat,
  RecordRow,
  SelectChoice,
  Table,
  VideoValue
} from '@shared/types'

export {
  buildDateValue,
  DATE_VALUE_PATTERN,
  dateValueParts,
  fieldDateParts,
  isTimestampField,
  timestampParts,
  type DateParts
}

export interface FieldTypeInfo {
  type: FieldType
  label: string
  icon: LucideIcon
}

export const FIELD_TYPES: FieldTypeInfo[] = [
  { type: 'text', label: 'Text', icon: AlignLeft },
  { type: 'number', label: 'Number', icon: Hash },
  { type: 'rating', label: 'Rating', icon: Star },
  { type: 'select', label: 'Single Select', icon: CircleChevronDown },
  { type: 'multiSelect', label: 'Multi Select', icon: Tags },
  { type: 'date', label: 'Date', icon: CalendarDays },
  { type: 'checkbox', label: 'Checkbox', icon: SquareCheck },
  { type: 'url', label: 'URL', icon: Link2 },
  { type: 'image', label: 'Image', icon: ImageIcon },
  { type: 'audio', label: 'Audio', icon: AudioLines },
  { type: 'video', label: 'Video', icon: Video },
  { type: 'attachment', label: 'Attachment', icon: Paperclip },
  { type: 'relation', label: 'Link to Records', icon: Waypoints },
  { type: 'lookup', label: 'Lookup', icon: SquareArrowOutUpRight },
  { type: 'rollup', label: 'Rollup', icon: Sigma },
  { type: 'formula', label: 'Formula', icon: SquareFunction },
  { type: 'createdTime', label: 'Created Time', icon: CalendarPlus },
  { type: 'lastModifiedTime', label: 'Last Modified Time', icon: CalendarClock }
]

/** Fields the app fills in, from the record itself or from the ones it links
 *  to. They have no stored value, so nothing may edit, paste or import into
 *  them. */
export function isComputedField(type: FieldType): boolean {
  return isTimestampField(type) || isLinkedField(type) || isFormulaField(type)
}

/** What sorting up and down comes to for a field, in its own terms. */
export function sortLabels(field: Field): { asc: string; desc: string } {
  const numbers = { asc: '1 → 9', desc: '9 → 1' }
  const dates = { asc: 'Oldest First', desc: 'Newest First' }
  const text = { asc: 'A → Z', desc: 'Z → A' }
  switch (field.type) {
    case 'number':
    case 'rating':
      return numbers
    case 'date':
    case 'createdTime':
    case 'lastModifiedTime':
      return dates
    case 'checkbox':
      return { asc: 'Checked First', desc: 'Unchecked First' }
    // Sorted by where the option stands in the field's own list.
    case 'select':
      return { asc: 'First → Last', desc: 'Last → First' }
    case 'rollup': {
      const kind = rollupResultKind(field)
      return kind === 'number' ? numbers : kind === 'date' ? dates : text
    }
    // What a formula comes to can differ from one record to the next.
    case 'formula':
      return { asc: 'Ascending', desc: 'Descending' }
    default:
      return text
  }
}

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
export const RATING_MAX = 5

export function fieldTypeInfo(type: FieldType): FieldTypeInfo {
  return FIELD_TYPES.find((t) => t.type === type) ?? FIELD_TYPES[0]
}

export const CHOICE_COLOR_ORDER: ChoiceColor[] = [
  'gray',
  'red',
  'orange',
  'amber',
  'green',
  'teal',
  'blue',
  'indigo',
  'purple',
  'pink'
]

/** Badge-style classes for select choices. */
export const CHOICE_BADGE_CLASSES: Record<ChoiceColor, string> = {
  gray: 'bg-neutral-200/70 text-neutral-700 dark:bg-neutral-700/70 dark:text-neutral-300',
  red: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
  orange: 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300',
  amber: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  green: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300',
  teal: 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300',
  blue: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
  indigo: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300',
  purple: 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300',
  pink: 'bg-pink-100 text-pink-800 dark:bg-pink-950 dark:text-pink-300'
}

/** Solid dot classes for compact color swatches. */
export const CHOICE_DOT_CLASSES: Record<ChoiceColor, string> = {
  gray: 'bg-neutral-400',
  red: 'bg-red-500',
  orange: 'bg-orange-500',
  amber: 'bg-amber-500',
  green: 'bg-green-500',
  teal: 'bg-teal-500',
  blue: 'bg-blue-500',
  indigo: 'bg-indigo-500',
  purple: 'bg-purple-500',
  pink: 'bg-pink-500'
}

/** Subtle row background tints for conditional formatting. */
export const ROW_TINT_CLASSES: Record<ChoiceColor, string> = {
  gray: 'bg-neutral-100/80 dark:bg-neutral-800/50',
  red: 'bg-red-50/90 dark:bg-red-950/45',
  orange: 'bg-orange-50/90 dark:bg-orange-950/45',
  amber: 'bg-amber-50/90 dark:bg-amber-950/45',
  green: 'bg-green-50/90 dark:bg-green-950/45',
  teal: 'bg-teal-50/90 dark:bg-teal-950/45',
  blue: 'bg-blue-50/90 dark:bg-blue-950/45',
  indigo: 'bg-indigo-50/90 dark:bg-indigo-950/45',
  purple: 'bg-purple-50/90 dark:bg-purple-950/45',
  pink: 'bg-pink-50/90 dark:bg-pink-950/45'
}

/** Opaque row tints for sticky cells (gutter & frozen columns) so scrolling
 *  cells behind them never bleed through. */
export const STICKY_ROW_TINT_CLASSES: Record<ChoiceColor, string> = {
  gray: 'bg-[color-mix(in_oklch,var(--color-neutral-400)_14%,var(--background))]',
  red: 'bg-[color-mix(in_oklch,var(--color-red-500)_12%,var(--background))]',
  orange: 'bg-[color-mix(in_oklch,var(--color-orange-500)_12%,var(--background))]',
  amber: 'bg-[color-mix(in_oklch,var(--color-amber-500)_13%,var(--background))]',
  green: 'bg-[color-mix(in_oklch,var(--color-green-500)_12%,var(--background))]',
  teal: 'bg-[color-mix(in_oklch,var(--color-teal-500)_12%,var(--background))]',
  blue: 'bg-[color-mix(in_oklch,var(--color-blue-500)_12%,var(--background))]',
  indigo: 'bg-[color-mix(in_oklch,var(--color-indigo-500)_12%,var(--background))]',
  purple: 'bg-[color-mix(in_oklch,var(--color-purple-500)_12%,var(--background))]',
  pink: 'bg-[color-mix(in_oklch,var(--color-pink-500)_12%,var(--background))]'
}

/** Cell highlight tints for cell-targeted conditional formatting. */
export const CELL_TINT_CLASSES: Record<ChoiceColor, string> = {
  gray: 'bg-neutral-200/75 text-neutral-900 dark:bg-neutral-800/80 dark:text-neutral-100',
  red: 'bg-red-100/85 text-red-950 dark:bg-red-950/70 dark:text-red-100',
  orange: 'bg-orange-100/85 text-orange-950 dark:bg-orange-950/70 dark:text-orange-100',
  amber: 'bg-amber-100/85 text-amber-950 dark:bg-amber-950/70 dark:text-amber-100',
  green: 'bg-green-100/85 text-green-950 dark:bg-green-950/70 dark:text-green-100',
  teal: 'bg-teal-100/85 text-teal-950 dark:bg-teal-950/70 dark:text-teal-100',
  blue: 'bg-blue-100/85 text-blue-950 dark:bg-blue-950/70 dark:text-blue-100',
  indigo: 'bg-indigo-100/85 text-indigo-950 dark:bg-indigo-950/70 dark:text-indigo-100',
  purple: 'bg-purple-100/85 text-purple-950 dark:bg-purple-950/70 dark:text-purple-100',
  pink: 'bg-pink-100/85 text-pink-950 dark:bg-pink-950/70 dark:text-pink-100'
}

/** The same highlights made opaque, for frozen cells: the columns scrolling
 *  past underneath would show through the ones above. */
export const STICKY_CELL_TINT_CLASSES: Record<ChoiceColor, string> = {
  gray:
    'bg-[color-mix(in_srgb,var(--color-neutral-200)_75%,var(--background))] text-neutral-900 dark:bg-[color-mix(in_srgb,var(--color-neutral-800)_80%,var(--background))] dark:text-neutral-100',
  red:
    'bg-[color-mix(in_srgb,var(--color-red-100)_85%,var(--background))] text-red-950 dark:bg-[color-mix(in_srgb,var(--color-red-950)_70%,var(--background))] dark:text-red-100',
  orange:
    'bg-[color-mix(in_srgb,var(--color-orange-100)_85%,var(--background))] text-orange-950 dark:bg-[color-mix(in_srgb,var(--color-orange-950)_70%,var(--background))] dark:text-orange-100',
  amber:
    'bg-[color-mix(in_srgb,var(--color-amber-100)_85%,var(--background))] text-amber-950 dark:bg-[color-mix(in_srgb,var(--color-amber-950)_70%,var(--background))] dark:text-amber-100',
  green:
    'bg-[color-mix(in_srgb,var(--color-green-100)_85%,var(--background))] text-green-950 dark:bg-[color-mix(in_srgb,var(--color-green-950)_70%,var(--background))] dark:text-green-100',
  teal:
    'bg-[color-mix(in_srgb,var(--color-teal-100)_85%,var(--background))] text-teal-950 dark:bg-[color-mix(in_srgb,var(--color-teal-950)_70%,var(--background))] dark:text-teal-100',
  blue:
    'bg-[color-mix(in_srgb,var(--color-blue-100)_85%,var(--background))] text-blue-950 dark:bg-[color-mix(in_srgb,var(--color-blue-950)_70%,var(--background))] dark:text-blue-100',
  indigo:
    'bg-[color-mix(in_srgb,var(--color-indigo-100)_85%,var(--background))] text-indigo-950 dark:bg-[color-mix(in_srgb,var(--color-indigo-950)_70%,var(--background))] dark:text-indigo-100',
  purple:
    'bg-[color-mix(in_srgb,var(--color-purple-100)_85%,var(--background))] text-purple-950 dark:bg-[color-mix(in_srgb,var(--color-purple-950)_70%,var(--background))] dark:text-purple-100',
  pink:
    'bg-[color-mix(in_srgb,var(--color-pink-100)_85%,var(--background))] text-pink-950 dark:bg-[color-mix(in_srgb,var(--color-pink-950)_70%,var(--background))] dark:text-pink-100'
}

/** Card accent styles (left border + soft tint) for Kanban, Gallery & Calendar. */
export const CARD_ACCENT_CLASSES: Record<ChoiceColor, string> = {
  gray: 'border-l-[3px] border-l-neutral-400 bg-neutral-50/70 dark:bg-neutral-900/50',
  red: 'border-l-[3px] border-l-red-500 bg-red-50/60 dark:bg-red-950/35',
  orange: 'border-l-[3px] border-l-orange-500 bg-orange-50/60 dark:bg-orange-950/35',
  amber: 'border-l-[3px] border-l-amber-500 bg-amber-50/60 dark:bg-amber-950/35',
  green: 'border-l-[3px] border-l-green-500 bg-green-50/60 dark:bg-green-950/35',
  teal: 'border-l-[3px] border-l-teal-500 bg-teal-50/60 dark:bg-teal-950/35',
  blue: 'border-l-[3px] border-l-blue-500 bg-blue-50/60 dark:bg-blue-950/35',
  indigo: 'border-l-[3px] border-l-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/35',
  purple: 'border-l-[3px] border-l-purple-500 bg-purple-50/60 dark:bg-purple-950/35',
  pink: 'border-l-[3px] border-l-pink-500 bg-pink-50/60 dark:bg-pink-950/35'
}

export function nextChoiceColor(existing: SelectChoice[]): ChoiceColor {
  return CHOICE_COLOR_ORDER[existing.length % CHOICE_COLOR_ORDER.length]
}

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

export interface OperatorInfo {
  value: FilterOperator
  label: string
  needsValue: boolean
}

export function operatorsFor(field: Field): OperatorInfo[] {
  const isEmptyOps: OperatorInfo[] = [
    { value: 'isEmpty', label: 'is empty', needsValue: false },
    { value: 'isNotEmpty', label: 'is not empty', needsValue: false }
  ]
  switch (field.type) {
    case 'text':
    case 'url':
    case 'lookup':
      return [
        { value: 'contains', label: 'contains', needsValue: true },
        { value: 'notContains', label: 'does not contain', needsValue: true },
        { value: 'is', label: 'is', needsValue: true },
        { value: 'isNot', label: 'is not', needsValue: true },
        ...isEmptyOps
      ]
    case 'number':
    case 'rating':
      return [
        { value: 'is', label: '=', needsValue: true },
        { value: 'isNot', label: '≠', needsValue: true },
        { value: 'gt', label: '>', needsValue: true },
        { value: 'gte', label: '≥', needsValue: true },
        { value: 'lt', label: '<', needsValue: true },
        { value: 'lte', label: '≤', needsValue: true },
        ...isEmptyOps
      ]
    case 'rollup': {
      const kind = rollupResultKind(field)
      if (kind === 'text') {
        return [
          { value: 'contains', label: 'contains', needsValue: true },
          { value: 'notContains', label: 'does not contain', needsValue: true },
          { value: 'is', label: 'is', needsValue: true },
          { value: 'isNot', label: 'is not', needsValue: true },
          ...isEmptyOps
        ]
      }
      if (kind === 'date') {
        return [
          { value: 'is', label: 'is', needsValue: true },
          { value: 'within', label: 'is within', needsValue: true },
          { value: 'lt', label: 'is before', needsValue: true },
          { value: 'gt', label: 'is after', needsValue: true },
          { value: 'lte', label: 'is on or before', needsValue: true },
          { value: 'gte', label: 'is on or after', needsValue: true },
          ...isEmptyOps
        ]
      }
      return [
        { value: 'is', label: '=', needsValue: true },
        { value: 'isNot', label: '≠', needsValue: true },
        { value: 'gt', label: '>', needsValue: true },
        { value: 'gte', label: '≥', needsValue: true },
        { value: 'lt', label: '<', needsValue: true },
        { value: 'lte', label: '≤', needsValue: true },
        ...isEmptyOps
      ]
    }
    case 'formula':
      return [
        { value: 'contains', label: 'contains', needsValue: true },
        { value: 'notContains', label: 'does not contain', needsValue: true },
        { value: 'is', label: 'is / =', needsValue: true },
        { value: 'isNot', label: 'is not / ≠', needsValue: true },
        { value: 'gt', label: '>', needsValue: true },
        { value: 'gte', label: '≥', needsValue: true },
        { value: 'lt', label: '<', needsValue: true },
        { value: 'lte', label: '≤', needsValue: true },
        ...isEmptyOps
      ]
    case 'select':
      return [
        { value: 'is', label: 'is', needsValue: true },
        { value: 'isNot', label: 'is not', needsValue: true },
        { value: 'isAnyOf', label: 'is any of', needsValue: true },
        { value: 'isNoneOf', label: 'is none of', needsValue: true },
        ...isEmptyOps
      ]
    case 'multiSelect':
      return [
        { value: 'contains', label: 'has', needsValue: true },
        { value: 'notContains', label: 'does not have', needsValue: true },
        { value: 'isAnyOf', label: 'has any of', needsValue: true },
        { value: 'isNoneOf', label: 'has none of', needsValue: true },
        ...isEmptyOps
      ]
    case 'date':
    case 'createdTime':
    case 'lastModifiedTime':
      return [
        { value: 'is', label: 'is', needsValue: true },
        { value: 'within', label: 'is within', needsValue: true },
        { value: 'lt', label: 'is before', needsValue: true },
        { value: 'gt', label: 'is after', needsValue: true },
        { value: 'lte', label: 'is on or before', needsValue: true },
        { value: 'gte', label: 'is on or after', needsValue: true },
        ...isEmptyOps
      ]
    case 'checkbox':
      return [
        { value: 'is', label: 'is checked', needsValue: false },
        { value: 'isNot', label: 'is unchecked', needsValue: false }
      ]
    case 'relation':
      return [
        { value: 'contains', label: 'links to', needsValue: true },
        { value: 'notContains', label: 'does not link to', needsValue: true },
        ...isEmptyOps
      ]
    case 'image':
    case 'audio':
    case 'video':
    case 'attachment':
      return isEmptyOps
  }
}
