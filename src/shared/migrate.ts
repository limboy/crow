import type {
  CalendarViewConfig,
  ChartAggregate,
  ChartSpec,
  ChartType,
  ChoiceColor,
  ColorRule,
  DashboardViewConfig,
  LegacyProject,
  Project,
  Table,
  TableViewConfig,
  View
} from './types'
import { CHART_AGGREGATES, CHART_TYPES, CHOICE_COLORS } from './schema.ts'

/** Calendar views used to offer the record's own creation timestamp as a
 *  built-in date source, under this id. That source is gone — a `createdTime`
 *  field is the way to put records on a calendar by when they were made — so
 *  views still pointing at it fall back to picking a real date field. */
const LEGACY_CREATED_AT_DATE_SOURCE = '__createdAt__'

/**
 * Reads a project written by any version of the app. Projects saved before
 * multi-table support keep `fields`/`records`/`views` at the top level; those
 * become the project's single table, named after the project so the tab bar
 * reads sensibly. Anything already carrying `tables` is returned as-is.
 *
 * Kept deliberately tolerant: a hand-written or half-broken file is normalised
 * into something openable rather than rejected, matching the app's habit of
 * skipping bad data instead of failing the whole load.
 */
export function migrateProject(
  raw: Project | LegacyProject,
  options?: { inPlace?: boolean }
): Project {
  const inPlace = options?.inPlace === true
  const legacy = raw as Partial<LegacyProject> & Partial<Project>
  if (Array.isArray(legacy.tables)) {
    return normalizeRelationPairs({
      ...(raw as Project),
      tables: legacy.tables.map((t) => normalizeTable(t, inPlace))
    })
  }

  const table: Table = normalizeTable(
    {
      id: crypto.randomUUID(),
      name: legacy.name?.trim() || 'Table',
      fields: legacy.fields,
      records: legacy.records,
      views: legacy.views
    },
    inPlace
  )
  const { fields: _f, records: _r, views: _v, ...rest } = legacy
  return normalizeRelationPairs({ ...(rest as Project), tables: [table] })
}

function normalizeTable(table: Partial<Table>, inPlace: boolean): Table {
  const fields = Array.isArray(table.fields)
    ? inPlace
      ? table.fields
      : table.fields.map((field) => ({
          ...field,
          relation: field.relation ? { ...field.relation } : undefined
        }))
    : []
  const records = Array.isArray(table.records)
    ? inPlace
      ? table.records
      : table.records.map((record) => ({ ...record, values: { ...record.values } }))
    : []
  return {
    id: table.id ?? crypto.randomUUID(),
    name: table.name ?? 'Table',
    fields,
    records,
    views: Array.isArray(table.views) ? table.views.map(normalizeView) : []
  }
}

function writeRelation(record: Table['records'][number], fieldId: string, ids: string[]): void {
  if (ids.length === 0) delete record.values[fieldId]
  else record.values[fieldId] = ids
}

function inverseName(table: Table, preferred: string): string {
  const names = new Set(table.fields.map((field) => field.name.toLowerCase()))
  if (!names.has(preferred.toLowerCase())) return preferred
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${preferred} ${suffix}`
    if (!names.has(candidate.toLowerCase())) return candidate
  }
}

/**
 * Older relation fields only stored their forward table id. Give each one a
 * concrete reverse field and backfill it from the links already on disk.
 * Existing paired data is merged from both sides so migration never discards
 * a link merely because one half was saved by an older client.
 */
function normalizeRelationPairs(project: Project): Project {
  const tableById = new Map<string, Table>()
  for (let i = 0; i < project.tables.length; i++) {
    tableById.set(project.tables[i].id, project.tables[i])
  }

  for (const table of project.tables) {
    for (const field of [...table.fields]) {
      if (field.type !== 'relation' || !field.relation) continue
      const target = tableById.get(field.relation.tableId)
      if (!target) {
        field.relation.inverseFieldId ||= crypto.randomUUID()
        continue
      }

      let inverseId = field.relation.inverseFieldId || crypto.randomUUID()
      field.relation.inverseFieldId = inverseId
      let inverse = target.fields.find((candidate) => candidate.id === inverseId)
      const usable =
        inverse?.type === 'relation' &&
        inverse.relation?.tableId === table.id &&
        (!inverse.relation.inverseFieldId || inverse.relation.inverseFieldId === field.id) &&
        !(target.id === table.id && inverse.id === field.id)
      if (inverse && !usable) {
        inverseId = crypto.randomUUID()
        field.relation.inverseFieldId = inverseId
        inverse = undefined
      }

      if (!inverse) {
        target.fields.push({
          id: inverseId,
          name: inverseName(target, table.name),
          type: 'relation',
          relation: { tableId: table.id, multiple: true, inverseFieldId: field.id }
        })
      } else if (inverse.type === 'relation' && inverse.relation) {
        inverse.relation.tableId = table.id
        inverse.relation.inverseFieldId = field.id
      }
    }
  }

  const processed = new Set<string>()
  for (const source of project.tables) {
    for (const field of source.fields) {
      if (field.type !== 'relation' || !field.relation) continue
      const target = tableById.get(field.relation.tableId)
      const inverse = target?.fields.find(
        (candidate) =>
          candidate.id === field.relation!.inverseFieldId &&
          candidate.type === 'relation' &&
          candidate.relation?.tableId === source.id
      )
      if (!target || inverse?.type !== 'relation' || !inverse.relation) continue
      const key = [source.id, field.id, target.id, inverse.id].sort().join(':')
      if (processed.has(key)) continue
      processed.add(key)

      const sourceIds = new Set<string>()
      const edges = new Map<string, string[]>()
      for (let i = 0; i < source.records.length; i++) {
        const id = source.records[i].id
        sourceIds.add(id)
        edges.set(id, [])
      }
      const targetIds = new Set<string>()
      for (let i = 0; i < target.records.length; i++) {
        targetIds.add(target.records[i].id)
      }

      const forwardMultiple = field.relation.multiple
      const fid = field.id
      for (let i = 0; i < source.records.length; i++) {
        const record = source.records[i]
        const raw = record.values[fid]
        if (!Array.isArray(raw) || raw.length === 0) continue
        const out = edges.get(record.id)!
        for (let j = 0; j < raw.length; j++) {
          const tid = raw[j]
          if (typeof tid !== 'string' || !targetIds.has(tid)) continue
          if (out.length > 0 && out.includes(tid)) continue
          out.push(tid)
          if (!forwardMultiple) break
        }
      }

      const invId = inverse.id
      for (let i = 0; i < target.records.length; i++) {
        const record = target.records[i]
        const raw = record.values[invId]
        if (!Array.isArray(raw) || raw.length === 0) continue
        for (let j = 0; j < raw.length; j++) {
          const sourceId = raw[j]
          if (typeof sourceId !== 'string' || !sourceIds.has(sourceId)) continue
          const ids = edges.get(sourceId)!
          if (!ids.includes(record.id) && (forwardMultiple || ids.length === 0)) {
            ids.push(record.id)
          }
        }
      }

      if (!inverse.relation.multiple) {
        const claimed = new Set<string>()
        for (let i = 0; i < source.records.length; i++) {
          const id = source.records[i].id
          const targets = edges.get(id)
          if (!targets || targets.length === 0) continue
          let kept: string[] | null = null
          for (let j = 0; j < targets.length; j++) {
            const targetId = targets[j]
            if (claimed.has(targetId)) {
              if (kept === null) kept = targets.slice(0, j)
            } else {
              claimed.add(targetId)
              if (kept !== null) kept.push(targetId)
            }
          }
          if (kept !== null) edges.set(id, kept)
        }
      }

      const reverse = new Map<string, string[]>()
      for (let i = 0; i < target.records.length; i++) reverse.set(target.records[i].id, [])
      for (let i = 0; i < source.records.length; i++) {
        const record = source.records[i]
        const list = edges.get(record.id)!
        writeRelation(record, fid, list)
        for (let j = 0; j < list.length; j++) {
          reverse.get(list[j])?.push(record.id)
        }
      }
      for (let i = 0; i < target.records.length; i++) {
        const record = target.records[i]
        writeRelation(record, invId, reverse.get(record.id)!)
      }
    }
  }
  return project
}

function normalizeAudioPlayback(value: unknown): TableViewConfig['audioPlayback'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const normalized: NonNullable<TableViewConfig['audioPlayback']> = {}
  for (const [fieldId, raw] of Object.entries(value)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const entry = raw as Record<string, unknown>
    const repeatMode =
      entry.repeatMode === 'one' ||
      entry.repeatMode === 'groupOnce' ||
      entry.repeatMode === 'group' ||
      entry.repeatMode === 'all'
        ? entry.repeatMode
        : entry.loop === true
          ? 'one'
          : 'off'
    const shuffleMode =
      entry.shuffleMode === 'on' || entry.shuffle === true ? 'on' : 'off'
    normalized[fieldId] = {
      autoPlayNext: entry.autoPlayNext !== false,
      repeatMode,
      shuffleMode
    }
  }
  return Object.keys(normalized).length > 0 ? normalized : undefined
}

/** A dashboard's charts, with anything malformed dropped rather than left to
 *  throw at render time — a chart is small enough that losing one broken tile
 *  beats refusing to open the view. Everything optional is left alone; the
 *  renderer already treats an unset field as "not configured yet". */
function normalizeCharts(value: unknown): ChartSpec[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
    const chart = raw as Partial<ChartSpec>
    if (!CHART_TYPES.includes(chart.type as ChartType)) return []
    return [
      {
        ...chart,
        id: typeof chart.id === 'string' && chart.id !== '' ? chart.id : crypto.randomUUID(),
        name: typeof chart.name === 'string' ? chart.name : '',
        type: chart.type as ChartType,
        filters: Array.isArray(chart.filters) ? chart.filters : [],
        filterMatch: chart.filterMatch === 'any' ? 'any' : 'all',
        aggregate: CHART_AGGREGATES.includes(chart.aggregate as ChartAggregate)
          ? (chart.aggregate as ChartAggregate)
          : 'count'
      }
    ]
  })
}

/** Normalizes conditional coloring rules, dropping malformed entries cleanly. */
function normalizeColorRules(value: unknown): ColorRule[] | undefined {
  if (!Array.isArray(value)) return undefined
  const rules = value.flatMap((raw): ColorRule[] => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
    const rule = raw as Partial<ColorRule>
    const color = CHOICE_COLORS.includes(rule.color as ChoiceColor)
      ? (rule.color as ChoiceColor)
      : 'amber'
    const target = rule.target === 'cell' ? 'cell' : 'row'
    return [
      {
        id: typeof rule.id === 'string' && rule.id !== '' ? rule.id : crypto.randomUUID(),
        color,
        target,
        ...(target === 'cell' && typeof rule.fieldId === 'string'
          ? { fieldId: rule.fieldId }
          : {}),
        filters: Array.isArray(rule.filters) ? rule.filters : [],
        filterMatch: rule.filterMatch === 'any' ? 'any' : 'all'
      }
    ]
  })
  return rules.length > 0 ? rules : undefined
}

function normalizeStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const list = value.filter((item): item is string => typeof item === 'string')
  return list.length > 0 ? list : undefined
}

/** View rules evolved after plenty of projects had already been written to
 *  disk, so fill in the filter defaults the rest of the app expects. */
function normalizeView(view: View): View {
  const config = (view.config ?? {}) as Partial<TableViewConfig>
  const colorRules = view.type === 'dashboard' ? undefined : normalizeColorRules(config.colorRules)
  const fieldOrder = view.type === 'dashboard' ? undefined : normalizeStringArray(config.fieldOrder)
  const frozenColumns =
    view.type === 'table' &&
    typeof config.frozenColumns === 'number' &&
    Number.isInteger(config.frozenColumns) &&
    config.frozenColumns >= 0
      ? config.frozenColumns
      : undefined
  const collapsedGroups =
    view.type === 'table' ? normalizeStringArray(config.collapsedGroups) : undefined
  return {
    ...view,
    config: {
      ...config,
      hiddenFieldIds: Array.isArray(config.hiddenFieldIds) ? config.hiddenFieldIds : [],
      filters: Array.isArray(config.filters) ? config.filters : [],
      filterMatch: config.filterMatch === 'any' ? 'any' : 'all',
      sorts: Array.isArray(config.sorts) ? config.sorts : [],
      ...(view.type !== 'dashboard'
        ? {
            ...(fieldOrder ? { fieldOrder } : { fieldOrder: undefined }),
            ...(colorRules ? { colorRules } : { colorRules: undefined })
          }
        : {}),
      ...(view.type === 'table'
        ? {
            audioPlayback: normalizeAudioPlayback(config.audioPlayback),
            ...(frozenColumns !== undefined ? { frozenColumns } : {}),
            ...(collapsedGroups ? { collapsedGroups } : { collapsedGroups: undefined })
          }
        : {}),
      ...(view.type === 'dashboard'
        ? { charts: normalizeCharts((config as Partial<DashboardViewConfig>).charts) }
        : {}),
      ...(view.type === 'calendar' &&
      (config as Partial<CalendarViewConfig>).dateFieldId === LEGACY_CREATED_AT_DATE_SOURCE
        ? { dateFieldId: undefined }
        : {})
    }
  } as View
}
