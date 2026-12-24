import { isTimestampField } from './dateValues.ts'
import { rollupResultKind } from './filterRecords.ts'
import type { ChartAggregate, ChartSpec, ChartType, Field } from './types'

/**
 * What a dashboard chart may be made of: which measures and fields each type
 * takes, which settings go together, and what a chart is called. Shared by the
 * app's editor and the CLI, so neither can save a chart the other would refuse.
 */

export interface ChartAggregateInfo {
  key: ChartAggregate
  label: string
  /** Prefixed to the value field's name in a chart's subtitle. */
  short: string
}

const AGGREGATE_INFO: ChartAggregateInfo[] = [
  { key: 'count', label: 'Count of records', short: 'Records' },
  { key: 'sum', label: 'Sum', short: 'Sum of' },
  { key: 'average', label: 'Average', short: 'Average' },
  { key: 'median', label: 'Median', short: 'Median' },
  { key: 'min', label: 'Min', short: 'Min' },
  { key: 'max', label: 'Max', short: 'Max' }
]

function chartAggregateInfo(key: ChartAggregate): ChartAggregateInfo {
  return AGGREGATE_INFO.find((info) => info.key === key) ?? AGGREGATE_INFO[0]
}

/** Measures that add up across slices. A donut's ring stands for a whole, and
 *  averages, medians and extremes don't make one between them. */
export const ADDITIVE_AGGREGATES: ChartAggregate[] = ['count', 'sum']

/** The measures a chart type can show truthfully. */
export function aggregatesFor(type: ChartType): ChartAggregateInfo[] {
  return type === 'donut'
    ? AGGREGATE_INFO.filter((info) => ADDITIVE_AGGREGATES.includes(info.key))
    : AGGREGATE_INFO
}

/** The chart with a measure its type can show: an averaging donut becomes a
 *  summing one, which keeps the field it reads. */
export function withValidAggregate(spec: ChartSpec): ChartSpec {
  return aggregatesFor(spec.type).some((info) => info.key === spec.aggregate)
    ? spec
    : { ...spec, aggregate: 'sum' }
}

/** Buckets a chart plots before it starts folding or trimming. */
export const DEFAULT_CHART_LIMIT = 8

/** Slices past this stop being readable as shares of a circle. */
export const MAX_DONUT_SLICES = 6

/** Fields whose values make sense as categories. Media fields don't: a bucket
 *  per file url says nothing. */
export function canGroupBy(field: Field): boolean {
  switch (field.type) {
    case 'image':
    case 'audio':
    case 'video':
    case 'attachment':
      return false
    default:
      return true
  }
}

/** Fields an aggregate other than `count` can read. */
export function canAggregate(field: Field): boolean {
  if (field.type === 'number' || field.type === 'rating' || field.type === 'formula') return true
  return field.type === 'rollup' && rollupResultKind(field) === 'number'
}

/** Whether a grouping field buckets onto a timeline rather than into
 *  categories — which decides the date-grain control, gap filling, and
 *  whether the tail folds into "Other" or is trimmed to the recent end. */
export function isDateGroupField(field: Field | undefined): boolean {
  if (!field) return false
  if (field.type === 'date' || isTimestampField(field.type)) return true
  return field.type === 'rollup' && rollupResultKind(field) === 'date'
}

/** What a chart still needs before it can draw anything, as a sentence for the
 *  card's prompt; undefined once it's ready. */
export function chartIssue(spec: ChartSpec, fields: Field[]): string | undefined {
  const groupField = fields.find((f) => f.id === spec.groupByFieldId)
  if (spec.type !== 'metric' && !groupField) return 'Pick a field to group by'
  if (withValidAggregate(spec) !== spec) {
    return 'A donut can only show a count or a sum \u2014 edit the chart, or try a bar chart.'
  }
  if (spec.aggregate === 'count') return undefined
  const valueField = fields.find((f) => f.id === spec.valueFieldId)
  if (!valueField || !canAggregate(valueField)) {
    return `Pick a number field to ${chartAggregateInfo(spec.aggregate).label.toLowerCase()}`
  }
  return undefined
}

/** The chart's subtitle: what its numbers measure. */
export function chartMeasureLabel(spec: ChartSpec, fields: Field[]): string {
  const info = chartAggregateInfo(spec.aggregate)
  if (spec.aggregate === 'count') return 'Records'
  const valueField = fields.find((f) => f.id === spec.valueFieldId)
  return valueField ? `${info.short} ${valueField.name}` : info.label
}

/** The chart with the settings that don't apply to it dropped, so what's on disk
 *  matches what the chart draws: a metric groups nothing, and a timeline is
 *  already in order and already pages. */
export function tidyChart(spec: ChartSpec, fields: Field[]): ChartSpec {
  const fieldOf = (id: string | undefined): Field | undefined => fields.find((f) => f.id === id)
  const grouped = spec.type !== 'metric'
  const chronological = isDateGroupField(fieldOf(spec.groupByFieldId))
  const paged = grouped && !chronological && isDateGroupField(fieldOf(spec.pageByFieldId))
  return {
    ...spec,
    name: spec.name.trim(),
    groupByFieldId: grouped ? spec.groupByFieldId : undefined,
    pageByFieldId: paged ? spec.pageByFieldId : undefined,
    valueFieldId: spec.aggregate === 'count' ? undefined : spec.valueFieldId,
    dateGrain: grouped && (chronological || paged) ? (spec.dateGrain ?? 'month') : undefined,
    sort: grouped && !chronological ? spec.sort : undefined,
    limit: grouped ? (spec.limit ?? DEFAULT_CHART_LIMIT) : undefined
  }
}

/** A chart's own name, falling back to what it measures so an unnamed tile
 *  still says what it is. */
export function chartTitle(spec: ChartSpec, fields: Field[]): string {
  const trimmed = spec.name.trim()
  if (trimmed) return trimmed
  const groupField = fields.find((f) => f.id === spec.groupByFieldId)
  const measure = chartMeasureLabel(spec, fields)
  return groupField ? `${measure} by ${groupField.name}` : measure
}
