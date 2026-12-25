import { rollupResultKind, sameFilterKind } from './filterRecords.ts'
import type { ColorRule, Field, Project, RecordRow, Table, View } from './types'

/**
 * Edits to a table that reach past it — into the table it's linked to, or into
 * every record and view that mentions a field. Shared by the app and the CLI,
 * so that a document reads the same whichever of them last changed it.
 */

function replaceTable(project: Project, table: Table): Project {
  return {
    ...project,
    tables: project.tables.map((candidate) => (candidate.id === table.id ? table : candidate))
  }
}

function relationIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((id): id is string => typeof id === 'string')
}

function sameIds(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index])
}

function setRelationIds(record: RecordRow, fieldId: string, ids: string[]): RecordRow {
  const previous = relationIds(record.values[fieldId])
  if (sameIds(previous, ids) && (ids.length > 0 || !(fieldId in record.values))) return record
  if (ids.length === 0) {
    const { [fieldId]: _removed, ...values } = record.values
    return { ...record, values }
  }
  return { ...record, values: { ...record.values, [fieldId]: ids } }
}

function uniqueFieldName(table: Table, preferred: string): string {
  const taken = new Set(table.fields.map((field) => field.name.toLowerCase()))
  if (!taken.has(preferred.toLowerCase())) return preferred
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${preferred} ${suffix}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
}

function relationFieldChanged(before: Table, after: Table, fieldId: string): boolean {
  const previous = before.fields.find((field) => field.id === fieldId)
  const next = after.fields.find((field) => field.id === fieldId)
  if (previous?.type !== 'relation' || next?.type !== 'relation') return previous !== next
  if (
    previous.relation?.tableId !== next.relation?.tableId ||
    previous.relation?.multiple !== next.relation?.multiple ||
    previous.relation?.inverseFieldId !== next.relation?.inverseFieldId
  ) {
    return true
  }
  if (before.records === after.records) return false
  const len = after.records.length
  if (before.records.length !== len) return true
  let previousRecords: Map<string, RecordRow> | null = null
  for (let i = 0; i < len; i++) {
    const record = after.records[i]
    const samePos = before.records[i]
    if (samePos === record) continue
    let old: RecordRow | undefined
    if (samePos.id === record.id) {
      old = samePos
    } else {
      if (!previousRecords) {
        previousRecords = new Map<string, RecordRow>()
        for (let j = 0; j < len; j++) previousRecords.set(before.records[j].id, before.records[j])
      }
      old = previousRecords.get(record.id)
    }
    if (!old) return true
    const oldVal = old.values[fieldId]
    const nextVal = record.values[fieldId]
    if (oldVal === nextVal) continue
    if (!sameIds(relationIds(oldVal), relationIds(nextVal))) return true
  }
  return false
}

/** Makes one side authoritative, then derives the paired field from it. */
function syncRelationPair(
  project: Project,
  sourceTableId: string,
  sourceFieldId: string,
  beforeSource?: Table
): Project {
  let source = project.tables.find((table) => table.id === sourceTableId)
  let sourceField = source?.fields.find((field) => field.id === sourceFieldId)
  if (!source || sourceField?.type !== 'relation' || !sourceField.relation) return project

  let target = project.tables.find((table) => table.id === sourceField!.relation!.tableId)
  let inverse = target?.fields.find(
    (field) => field.id === sourceField!.relation!.inverseFieldId && field.type === 'relation'
  )
  if (!target || inverse?.type !== 'relation' || !inverse.relation) return project

  const validTargetIds = new Set(target.records.map((record) => record.id))
  const oldLinks = new Map(
    (beforeSource?.records ?? []).map((record) => [record.id, relationIds(record.values[sourceFieldId])])
  )
  const links = new Map<string, string[]>()
  source.records.forEach((record) => {
    const unique = [...new Set(relationIds(record.values[sourceFieldId]))].filter((id) =>
      validTargetIds.has(id)
    )
    links.set(record.id, sourceField!.relation!.multiple ? unique : unique.slice(0, 1))
  })

  // If the reverse side is single-link, a newly made link wins and the old
  // source is disconnected. That keeps both stored fields truthful instead
  // of silently showing two sources on one side and one on the other.
  if (!inverse.relation.multiple) {
    const candidatesByTarget = new Map<string, string[]>()
    for (let i = 0; i < source.records.length; i++) {
      const recordId = source.records[i].id
      const targets = links.get(recordId)
      if (!targets) continue
      for (let j = 0; j < targets.length; j++) {
        const targetId = targets[j]
        const list = candidatesByTarget.get(targetId)
        if (list) list.push(recordId)
        else candidatesByTarget.set(targetId, [recordId])
      }
    }
    for (const [targetId, candidates] of candidatesByTarget) {
      if (candidates.length <= 1) continue
      let winner = candidates[0]
      for (let i = 0; i < candidates.length; i++) {
        const recordId = candidates[i]
        const prev = oldLinks.get(recordId)
        if (!prev || !prev.includes(targetId)) winner = recordId
      }
      for (let i = 0; i < candidates.length; i++) {
        const recordId = candidates[i]
        if (recordId === winner) continue
        links.set(
          recordId,
          (links.get(recordId) ?? []).filter((id) => id !== targetId)
        )
      }
    }
  }

  source = {
    ...source,
    records: source.records.map((record) =>
      setRelationIds(record, sourceFieldId, links.get(record.id) ?? [])
    )
  }
  project = replaceTable(project, source)

  // Self-relations may have changed the same table above, so resolve the
  // target again before writing the inverse field.
  target = project.tables.find((table) => table.id === target!.id)!
  const reverse = new Map(target.records.map((record) => [record.id, [] as string[]]))
  source.records.forEach((record) => {
    for (const targetId of links.get(record.id) ?? []) {
      reverse.get(targetId)?.push(record.id)
    }
  })
  target = {
    ...target,
    records: target.records.map((record) =>
      setRelationIds(record, inverse!.id, reverse.get(record.id) ?? [])
    )
  }
  return replaceTable(project, target)
}

/**
 * Puts the relations of a table that was just edited back in order: every
 * relation field has its paired field in the linked table, the links on both
 * ends agree, and pairs whose other half is gone go too. `before` is the table
 * as it was, which is how it can tell which end of a link was changed.
 */
export function reconcileTableRelations(project: Project, before: Table, tableId: string): Project {
  const initial = project.tables.find((table) => table.id === tableId)
  if (!initial) return project
  let current: Table = initial

  // Removing either half removes the paired field as well. Changing a
  // relation's target creates a fresh pair and retires the old one.
  for (const oldField of before.fields) {
    if (oldField.type !== 'relation' || !oldField.relation?.inverseFieldId) continue
    const nextField = current.fields.find((field) => field.id === oldField.id)
    const keepsPair =
      nextField?.type === 'relation' &&
      nextField.relation?.tableId === oldField.relation.tableId &&
      nextField.relation?.inverseFieldId === oldField.relation.inverseFieldId
    if (keepsPair) continue
    const target = project.tables.find((table) => table.id === oldField.relation!.tableId)
    if (target?.fields.some((field) => field.id === oldField.relation!.inverseFieldId)) {
      project = replaceTable(project, deleteField(target, oldField.relation.inverseFieldId))
    }
  }

  const refreshed = project.tables.find((table) => table.id === tableId)
  if (!refreshed) return project
  current = refreshed

  // Every relation owns a real field in the linked table. Broken or legacy
  // metadata gets a fresh inverse rather than hijacking an unrelated field.
  for (const snapshot of [...current.fields]) {
    if (snapshot.type !== 'relation' || !snapshot.relation) continue
    let field: Field = current.fields.find((candidate) => candidate.id === snapshot.id)!
    if (field.type !== 'relation' || !field.relation) continue
    let target: Table | undefined = project.tables.find(
      (table) => table.id === field.relation!.tableId
    )
    if (!target) continue

    let inverseId = field.relation.inverseFieldId
    if (!inverseId) {
      inverseId = crypto.randomUUID()
      current = {
        ...current,
        fields: current.fields.map((candidate) =>
          candidate.id === field.id
            ? { ...candidate, relation: { ...candidate.relation!, inverseFieldId: inverseId } }
            : candidate
        )
      }
      project = replaceTable(project, current)
      target = project.tables.find((table) => table.id === field.relation!.tableId)!
      field = current.fields.find((candidate) => candidate.id === field.id)!
    }
    let inverse: Field | undefined = target.fields.find((candidate) => candidate.id === inverseId)
    const usableInverse =
      inverse?.type === 'relation' &&
      inverse.relation?.tableId === current.id &&
      (!inverse.relation.inverseFieldId || inverse.relation.inverseFieldId === field.id) &&
      !(target.id === current.id && inverse.id === field.id)
    if (inverse && !usableInverse) {
      inverseId = crypto.randomUUID()
      current = {
        ...current,
        fields: current.fields.map((candidate) =>
          candidate.id === field.id
            ? { ...candidate, relation: { ...candidate.relation!, inverseFieldId: inverseId } }
            : candidate
        )
      }
      project = replaceTable(project, current)
      target = project.tables.find((table) => table.id === field.relation!.tableId)!
      inverse = undefined
      field = current.fields.find((candidate) => candidate.id === field.id)!
    }

    if (!inverse) {
      inverse = {
        id: inverseId,
        name: uniqueFieldName(target, current.name),
        type: 'relation',
        relation: { tableId: current.id, multiple: true, inverseFieldId: field.id }
      }
      target = { ...target, fields: [...target.fields, inverse] }
      project = replaceTable(project, target)
      if (target.id === current.id) current = target
    } else if (
      inverse.type === 'relation' &&
      inverse.relation &&
      (inverse.relation.tableId !== current.id || inverse.relation.inverseFieldId !== field.id)
    ) {
      const patched = {
        ...inverse,
        relation: { ...inverse.relation, tableId: current.id, inverseFieldId: field.id }
      }
      target = {
        ...target,
        fields: target.fields.map((candidate) => (candidate.id === inverse!.id ? patched : candidate))
      }
      project = replaceTable(project, target)
      if (target.id === current.id) current = target
    }
  }

  current = project.tables.find((table) => table.id === tableId)!
  const processed = new Set<string>()
  for (const field of current.fields) {
    if (field.type !== 'relation' || !field.relation) continue
    const target = project.tables.find((table) => table.id === field.relation!.tableId)
    const inverse = target?.fields.find(
      (candidate) => candidate.id === field.relation!.inverseFieldId && candidate.type === 'relation'
    )
    if (!target || inverse?.type !== 'relation') continue
    const pairKey = [current.id, field.id, target.id, inverse.id].sort().join(':')
    if (processed.has(pairKey)) continue
    processed.add(pairKey)

    const fieldChanged = relationFieldChanged(before, current, field.id)
    let authorityField = field
    if (target.id === current.id) {
      const inverseChanged = relationFieldChanged(before, current, inverse.id)
      if (!fieldChanged && !inverseChanged) continue
      if (inverseChanged && !fieldChanged) authorityField = inverse
    } else if (!fieldChanged) {
      continue
    }
    project = syncRelationPair(project, current.id, authorityField.id, before)
    current = project.tables.find((table) => table.id === tableId)!
  }
  return project
}

/** Returns the project unchanged when `fn` leaves the table as it was — the
 *  transforms below hand back their input when an edit doesn't apply, and
 *  callers (see useUpdateProject) use identity to tell a real edit apart from
 *  a no-op. */
export function patchTable(project: Project, tableId: string, fn: (table: Table) => Table): Project {
  const before = project.tables.find((table) => table.id === tableId)
  if (!before) return project
  const next = fn(before)
  if (next === before) return project
  return detachLinkedFilters(
    reconcileTableRelations(replaceTable(project, next), before, tableId),
    before
  )
}

/**
 * Lookups and rollups can filter the records they read by any field of that
 * table. When such a field becomes another type, what the condition compares
 * with no longer means anything, so it's cut loose from the field. It then
 * reads like one whose field was deleted: the lookup or rollup shows nothing,
 * and its settings ask for the condition to be set again.
 */
function detachLinkedFilters(project: Project, before: Table): Project {
  const after = project.tables.find((table) => table.id === before.id)
  if (!after || after.fields === before.fields) return project
  const changed = new Set<string>()
  for (const old of before.fields) {
    const next = after.fields.find((field) => field.id === old.id)
    if (!next || next === old) continue
    const same =
      next.type === old.type
        ? next.relation?.tableId === old.relation?.tableId &&
          (old.type !== 'rollup' || rollupResultKind(next) === rollupResultKind(old))
        : sameFilterKind(old.type, next.type)
    if (!same) changed.add(old.id)
  }
  if (changed.size === 0) return project

  const readsTable = (table: Table, field: Field): boolean =>
    table.fields.find((f) => f.id === field.linked?.relationFieldId)?.relation?.tableId === before.id
  const affected = (table: Table, field: Field): boolean =>
    (field.linked?.filters ?? []).some((rule) => changed.has(rule.fieldId)) &&
    readsTable(table, field)
  const tables = project.tables.map((table) =>
    table.fields.some((field) => affected(table, field))
      ? {
          ...table,
          fields: table.fields.map((field) =>
            affected(table, field)
              ? {
                  ...field,
                  linked: {
                    ...field.linked!,
                    filters: field.linked!.filters!.map((rule) =>
                      changed.has(rule.fieldId) ? { ...rule, fieldId: '', value: undefined } : rule
                    )
                  }
                }
              : field
          )
        }
      : table
  )
  return { ...project, tables }
}

/** A project always keeps at least one table, mirroring how views work.
 *  Relation fields elsewhere that pointed at the deleted table go with it —
 *  a link into a table that's gone has nothing left to show. */
export function deleteTable(project: Project, tableId: string): Project {
  if (project.tables.length <= 1) return project
  const tables = project.tables
    .filter((t) => t.id !== tableId)
    .map((table) =>
      table.fields
        .filter((f) => f.relation?.tableId === tableId)
        .reduce((acc, field) => deleteField(acc, field.id), table)
    )
  return { ...project, tables }
}

function withoutKey<T>(
  values: Record<string, T> | undefined,
  key: string
): Record<string, T> | undefined {
  if (!values || !(key in values)) return values
  const { [key]: _removed, ...rest } = values
  return rest
}

function cleanColorRules(
  rules: ColorRule[] | undefined,
  fieldId: string
): ColorRule[] | undefined {
  if (!rules) return undefined
  const next = rules
    .filter((rule) => !(rule.target === 'cell' && rule.fieldId === fieldId))
    .map((rule) => ({
      ...rule,
      filters: rule.filters.filter((f) => f.fieldId !== fieldId)
    }))
  return next.length > 0 ? next : undefined
}

/** Removes the field plus every reference to it in records and view configs. */
export function deleteField(table: Table, fieldId: string): Table {
  const stripValues = (r: RecordRow): RecordRow => {
    if (!(fieldId in r.values)) return r
    const { [fieldId]: _removed, ...rest } = r.values
    return { ...r, values: rest }
  }
  const views = table.views.map((view): View => {
    const shared = {
      hiddenFieldIds: view.config.hiddenFieldIds.filter((id) => id !== fieldId),
      filters: view.config.filters.filter((f) => f.fieldId !== fieldId),
      sorts: view.config.sorts.filter((s) => s.fieldId !== fieldId)
    }
    switch (view.type) {
      case 'table':
        return {
          ...view,
          config: {
            ...view.config,
            ...shared,
            fieldOrder: view.config.fieldOrder?.filter((id) => id !== fieldId),
            groupByFieldId:
              view.config.groupByFieldId === fieldId ? undefined : view.config.groupByFieldId,
            collapsedGroups:
              view.config.groupByFieldId === fieldId ? undefined : view.config.collapsedGroups,
            columnWidths: withoutKey(view.config.columnWidths, fieldId),
            summaries: withoutKey(view.config.summaries, fieldId),
            audioPlayback: withoutKey(view.config.audioPlayback, fieldId),
            colorRules: cleanColorRules(view.config.colorRules, fieldId)
          }
        }
      case 'kanban':
        return {
          ...view,
          config: {
            ...view.config,
            ...shared,
            fieldOrder: view.config.fieldOrder?.filter((id) => id !== fieldId),
            groupByFieldId:
              view.config.groupByFieldId === fieldId ? undefined : view.config.groupByFieldId,
            colorRules: cleanColorRules(view.config.colorRules, fieldId)
          }
        }
      case 'gallery':
        return {
          ...view,
          config: {
            ...view.config,
            ...shared,
            fieldOrder: view.config.fieldOrder?.filter((id) => id !== fieldId),
            coverFieldId: view.config.coverFieldId === fieldId ? undefined : view.config.coverFieldId,
            colorRules: cleanColorRules(view.config.colorRules, fieldId)
          }
        }
      case 'calendar':
        return {
          ...view,
          config: {
            ...view.config,
            ...shared,
            fieldOrder: view.config.fieldOrder?.filter((id) => id !== fieldId),
            dateFieldId: view.config.dateFieldId === fieldId ? undefined : view.config.dateFieldId,
            colorRules: cleanColorRules(view.config.colorRules, fieldId)
          }
        }
      // A chart that was reading the deleted field keeps its place and falls
      // back to its "pick a field" prompt, rather than vanishing with it.
      case 'dashboard':
        return {
          ...view,
          config: {
            ...view.config,
            ...shared,
            charts: view.config.charts.map((chart) => ({
              ...chart,
              filters: chart.filters?.filter((rule) => rule.fieldId !== fieldId),
              groupByFieldId: chart.groupByFieldId === fieldId ? undefined : chart.groupByFieldId,
              pageByFieldId: chart.pageByFieldId === fieldId ? undefined : chart.pageByFieldId,
              valueFieldId: chart.valueFieldId === fieldId ? undefined : chart.valueFieldId
            }))
          }
        }
    }
  })
  return {
    ...table,
    fields: table.fields.filter((f) => f.id !== fieldId),
    records: table.records.map(stripValues),
    views
  }
}
