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
import { isFormulaField, isLinkedField } from '@shared/linkedValues'
import type {
  ChoiceColor,
  Field,
  FieldType,
  FilterOperator,
  SelectChoice,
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

export * from '@shared/cellValues'

export interface FieldTypeInfo {
  type: FieldType
  label: string
  icon: LucideIcon
}

export const FIELD_TYPES: FieldTypeInfo[] = [
  { type: 'text', label: 'Text', icon: AlignLeft },
  { type: 'number', label: 'Number', icon: Hash },
  { type: 'rating', label: 'Rating', icon: Star },
  { type: 'select', label: 'Single select', icon: CircleChevronDown },
  { type: 'multiSelect', label: 'Multi select', icon: Tags },
  { type: 'date', label: 'Date', icon: CalendarDays },
  { type: 'checkbox', label: 'Checkbox', icon: SquareCheck },
  { type: 'url', label: 'URL', icon: Link2 },
  { type: 'image', label: 'Image', icon: ImageIcon },
  { type: 'audio', label: 'Audio', icon: AudioLines },
  { type: 'video', label: 'Video', icon: Video },
  { type: 'attachment', label: 'Attachment', icon: Paperclip },
  { type: 'relation', label: 'Link to records', icon: Waypoints },
  { type: 'lookup', label: 'Lookup', icon: SquareArrowOutUpRight },
  { type: 'rollup', label: 'Rollup', icon: Sigma },
  { type: 'formula', label: 'Formula', icon: SquareFunction },
  { type: 'createdTime', label: 'Created time', icon: CalendarPlus },
  { type: 'lastModifiedTime', label: 'Last modified time', icon: CalendarClock }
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
  const dates = { asc: 'Oldest first', desc: 'Newest first' }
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
      return { asc: 'Checked first', desc: 'Unchecked first' }
    // Sorted by where the option stands in the field's own list.
    case 'select':
      return { asc: 'First → last', desc: 'Last → first' }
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
  gray: 'bg-neutral-200/70 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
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
