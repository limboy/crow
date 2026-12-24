import type {
  ChoiceColor,
  DateFormat,
  FieldType,
  NumberFormatStyle,
  RollupAggregate
} from './types'

/** The values of a string union, in the order written. Spelled out as a record
 *  so that leaving one out — or a new one being added — is a type error. */
const members = <T extends string>(all: Record<T, true>): T[] => Object.keys(all) as T[]

export const FIELD_TYPES = members<FieldType>({
  text: true,
  number: true,
  select: true,
  multiSelect: true,
  date: true,
  checkbox: true,
  url: true,
  image: true,
  audio: true,
  video: true,
  relation: true,
  rating: true,
  attachment: true,
  createdTime: true,
  lastModifiedTime: true,
  lookup: true,
  rollup: true,
  formula: true
})

/** What a rollup can make of the records it reads. */
export const ROLLUP_AGGREGATES = members<RollupAggregate>({
  count: true,
  sum: true,
  average: true,
  min: true,
  max: true,
  unique: true,
  join: true,
  earliest: true,
  latest: true
})

/** Display styles for number / numeric rollup / numeric formula fields. */
export const NUMBER_FORMAT_STYLES = members<NumberFormatStyle>({
  decimal: true,
  currency: true,
  percent: true,
  progress: true
})

/** How a createdTime/lastModifiedTime field can render its timestamp. */
export const DATE_FORMATS = members<DateFormat>({
  slash: true,
  slashTime: true,
  slashTimeZone: true,
  dash: true,
  dashTime: true,
  dashTimeZone: true
})

/** New choices take these in turn. */
export const CHOICE_COLORS = members<ChoiceColor>({
  gray: true,
  red: true,
  orange: true,
  amber: true,
  green: true,
  teal: true,
  blue: true,
  indigo: true,
  purple: true,
  pink: true
})
