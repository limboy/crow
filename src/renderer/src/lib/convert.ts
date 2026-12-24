import { sameFilterKind } from '@shared/filterRecords'
import { renameFormulaFieldRefs } from '@shared/formula'
import type {
  ChartSpec,
  ColorRule,
  Field,
  FilterRule,
  SelectChoice,
  Table,
  View
} from '@shared/types'
import { cellToText, isCheckboxText, parseCellText } from './cellText'
import {
  cellValue,
  isComputedField,
  isEmptyValue,
  isTimestampField,
  linkedRecordIds,
  timestampParts
} from './fields'

export interface FieldChange {
  table: Table
  /** Cells that had something in them the field's new type can't hold, in
   *  whole or in part. */
  lost: number
}

/**
 * Replaces a field's definition, carrying its values over to the new type.
 *
 * The route is the text a cell copies out as and a paste reads back in, so a
 * column converts exactly as if it had been pasted into a new one. What that
 * can't carry is counted, for the caller to check with the user first.
 */
export function changeField(table: Table, next: Field, tables: Table[]): FieldChange {
  const old = table.fields.find((field) => field.id === next.id)
  if (!old) return { table, lost: 0 }
  const withField = (field: Field): Field[] =>
    table.fields.map((candidate) => {
      if (candidate.id === field.id) return field
      if (candidate.type === 'formula' && candidate.formula && old.name !== field.name) {
        const updated = renameFormulaFieldRefs(candidate.formula, old.name, field.name, {
          id: field.id,
          fields: table.fields
        })
        return updated === candidate.formula ? candidate : { ...candidate, formula: updated }
      }
      return candidate
    })

  if (old.type === next.type && old.relation?.tableId === next.relation?.tableId) {
    // Limiting a relation to one link keeps the first; syncing the pair of
    // fields is what drops the rest.
    const narrowed = old.relation?.multiple === true && next.relation?.multiple === false
    return {
      table: { ...table, fields: withField(next) },
      lost: narrowed
        ? table.records.filter((r) => linkedRecordIds(r.values[next.id]).length > 1).length
        : 0
    }
  }

  let lost = 0
  let choices: SelectChoice[] = next.options?.choices ?? []
  // `table` is what's stored, and a lookup or rollup isn't: what it shows is
  // only to be had from the table as shown.
  const shown = new Map(
    tables.find((t) => t.id === table.id)?.records.map((record) => [record.id, record])
  )
  const records = table.records.map((record) => {
    const value = cellValue(old, shown.get(record.id) ?? record)
    const { [next.id]: _old, ...values } = record.values
    // Read from the record itself, whatever the cell used to hold.
    if (isComputedField(next.type)) {
      if (!isEmptyValue(old, value) && !isComputedField(old.type)) lost++
      return next.id in record.values ? { ...record, values } : record
    }
    // An unticked box is a value once it's text: `false`.
    const blank = old.type === 'checkbox' ? value === undefined : isEmptyValue(old, value)
    if (blank) return next.id in record.values ? { ...record, values } : record

    const converted = convertValue(old, next, value, choices, tables)
    if (converted.partial) lost++
    if (converted.newChoices?.length) choices = [...choices, ...converted.newChoices]
    return converted.value === undefined
      ? { ...record, values }
      : { ...record, values: { ...values, [next.id]: converted.value } }
  })

  const field: Field = next.options ? { ...next, options: { ...next.options, choices } } : next
  return {
    table: {
      ...table,
      fields: withField(field),
      records,
      views: sameFilterKind(old.type, next.type)
        ? table.views
        : table.views.map((view) => withoutFilters(view, next.id))
    },
    lost
  }
}

function convertValue(
  old: Field,
  next: Field,
  value: unknown,
  choices: SelectChoice[],
  tables: Table[]
): { value: unknown; partial: boolean; newChoices?: SelectChoice[] } {
  // The two kinds of select share their choices, so ids carry straight over —
  // going through text would split a choice with a comma in its name.
  const known = (id: unknown): boolean => choices.some((choice) => choice.id === id)
  if (old.type === 'select' && next.type === 'multiSelect') {
    return known(value) ? { value: [value], partial: false } : { value: undefined, partial: true }
  }
  if (old.type === 'multiSelect' && next.type === 'select') {
    const ids = Array.isArray(value) ? value : []
    return { value: ids.find(known), partial: ids.length > 1 || !ids.some(known) }
  }

  const stamp = isTimestampField(old.type) ? timestampParts(value) : undefined
  const text = stamp ? `${stamp.date}T${stamp.time}` : cellToText(old, value, tables)
  if (next.type === 'checkbox') {
    const readable = isCheckboxText(text)
    const checked = readable && parseCellText(next, text, { choices, tables })?.value === true
    return { value: checked ? true : undefined, partial: !readable }
  }
  const parsed = parseCellText(next, text, { choices, tables })
  const result = parsed?.value
  // Files become their names as text, which leaves the files behind; links
  // may only be found for some of the names.
  const partial =
    result === undefined ||
    old.type === 'attachment' ||
    (old.type === 'relation' &&
      next.type === 'relation' &&
      linkedRecordIds(result).length < linkedRecordIds(value).length)
  return { value: result, partial, newChoices: parsed?.newChoices }
}

/** A filter left comparing against the old type's values — a choice id, say —
 *  would match nothing and empty the view. */
function withoutFilters(view: View, fieldId: string): View {
  const keep = (rule: FilterRule): boolean => rule.fieldId !== fieldId
  const charts: { charts?: ChartSpec[] } =
    view.type === 'dashboard'
      ? {
          charts: view.config.charts.map((chart) => ({
            ...chart,
            filters: chart.filters?.filter(keep)
          }))
        }
      : {}
  const colorRules: { colorRules?: ColorRule[] } =
    view.type !== 'dashboard' && view.config.colorRules
      ? {
          colorRules: view.config.colorRules.map((rule) => ({
            ...rule,
            filters: rule.filters.filter(keep)
          }))
        }
      : {}
  return {
    ...view,
    config: { ...view.config, filters: view.config.filters.filter(keep), ...charts, ...colorRules }
  } as View
}
