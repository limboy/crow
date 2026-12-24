/**
 * crow CLI — lets scripts and AI agents read and write Crow documents.
 *
 * Every command takes the path of a `.crow` document — the same documents the
 * desktop app opens and saves. The app watches an open document, so changes
 * made here show up live in its window. All output is JSON on stdout; errors
 * are JSON on stderr with a non-zero exit code. Run `crow help` for the full
 * command reference.
 *
 * What a document looks like, and what editing one involves, is the app's own
 * code: run from the repository, Node (>= 22.18) reads its TypeScript directly;
 * the copy that ships with the app is bundled into one file by
 * `npm run build:cli`.
 */
import { promises as fs, existsSync } from 'fs'
import { join, extname, basename, dirname, resolve } from 'path'
import { randomUUID } from 'crypto'
import { DATA_FILE, dataVersion, replaceData } from '../src/main/dataFile.ts'
import { buildDateValue, dateValueParts, fieldDateParts } from '../src/shared/dateValues.ts'
import { newRecord, newView } from '../src/shared/defaults.ts'
import {
  filterOperatorsFor,
  hasFilterValue,
  operatorNeedsValue,
  rollupResultKind
} from '../src/shared/filterRecords.ts'
import { renameFormulaFieldRefs, validateFormula } from '../src/shared/formula.ts'
import { migrateProject } from '../src/shared/migrate.ts'
import {
  canLookUp,
  canRollUpField,
  isFormulaField,
  isLinkedField,
  isNumeric,
  withLinkedValues
} from '../src/shared/linkedValues.ts'
import {
  isRelativeRange,
  localToday,
  RELATIVE_RANGES,
  resolveDay,
  resolveRange
} from '../src/shared/relativeDates.ts'
import {
  CHOICE_COLORS,
  DATE_FORMATS,
  FIELD_TYPES,
  NUMBER_FORMAT_STYLES,
  ROLLUP_AGGREGATES
} from '../src/shared/schema.ts'
import { deleteField, deleteTable, patchTable, reconcileTableRelations } from '../src/shared/tables.ts'

const isTimestampField = (type) => type === 'createdTime' || type === 'lastModifiedTime'

/** Field types worked out from the record's own timestamps, formulas, or the
 *  records it links to. They have no stored value, so nothing may write to them. */
const isComputedField = (type) =>
  isTimestampField(type) || isLinkedField(type) || isFormulaField(type)

/** The value a field reads for a record, whether it's stored or derived —
 *  short of lookups and rollups, which take the rest of the project to work
 *  out (see `shownValue`). */
function cellValue(field, record) {
  if (field.type === 'createdTime') return record.createdAt
  if (field.type === 'lastModifiedTime') return record.updatedAt ?? record.createdAt
  return record.values[field.id]
}

const uuid = () => randomUUID()
const now = () => new Date().toISOString()

// ---------------------------------------------------------------------------
// .crow documents
// ---------------------------------------------------------------------------

// A .crow document is a directory (shown as a single file by Finder):
//
//   Name.crow/
//   ├── data.json      the project
//   ├── images/ audio/ video/ attachments/
//
// The CLI reads and writes it in place, exactly as the app does. See
// docs/crow-format.md.

let docDir = null
/** The data.json this command read, so it can tell if it's been replaced. */
let docVersion = null

const imagesDir = () => join(docDir, 'images')
const audioDir = () => join(docDir, 'audio')
const videoDir = () => join(docDir, 'video')
const attachmentsDir = () => join(docDir, 'attachments')

/** Accepts the document directory, or the data.json inside it. */
function documentPath(ref) {
  let path = resolve(ref)
  if (basename(path) === DATA_FILE) path = dirname(path)
  if (extname(path).toLowerCase() !== '.crow') fail(`Expected a .crow document, got "${ref}"`)
  return path
}

async function openDocument(ref) {
  const path = documentPath(ref)
  let stat
  try {
    stat = await fs.stat(path)
  } catch {
    fail(`No document at ${path}`)
  }
  if (stat.isFile()) {
    fail(`${path} is a single-file .crow from an older version of Crow. Open it in the app once to convert it.`)
  }
  const version = await dataVersion(join(path, DATA_FILE))
  let project
  try {
    project = JSON.parse(await fs.readFile(join(path, DATA_FILE), 'utf-8'))
  } catch {
    fail(`${path} has no readable ${DATA_FILE}`)
  }
  if (!project || typeof project.name !== 'string') fail(`${path} isn't a Crow document`)
  docDir = path
  docVersion = version
  return migrateProject(project)
}

/** Someone else — the app, or another command — wrote the document while this
 *  command was working on it. `main` starts the command over on what they
 *  wrote, so neither change is lost. */
class DocumentChanged extends Error {}

/** Writes data.json atomically. An app window with the document open picks
 *  the change up live. */
async function saveProject(project) {
  const written = await replaceData(docDir, project, docVersion)
  if (written === null) throw new DocumentChanged('Something else keeps changing this document')
}

/** Brings the tables a table links to in line after editing it in place.
 *  `before` is a copy of it from before the edit. */
function syncRelations(project, before) {
  project.tables = reconcileTableRelations(project, before, before.id).tables
}

const tableById = (project, id) => project.tables.find((t) => t.id === id)

async function mutateProject(ref, fn) {
  const project = await resolveProject(ref)
  const result = fn(project)
  project.updatedAt = now()
  await saveProject(project)
  return result
}

/** `ref` is the path of a .crow file. */
async function resolveProject(ref) {
  return openDocument(ref)
}

/**
 * Picks the table a command operates on. With no --table, a single-table
 * project resolves unambiguously; a multi-table one refuses rather than
 * guessing, so a script can't silently write into the wrong table.
 */
function resolveTable(project, ref) {
  const tables = project.tables ?? []
  if (tables.length === 0) fail(`Project "${project.name}" has no tables`)
  if (ref === undefined || ref === true) {
    if (tables.length === 1) return tables[0]
    fail(`Project "${project.name}" has ${tables.length} tables; pass --table <name>: ${tables.map((t) => t.name).join(', ')}`)
  }
  const byId = tables.find((t) => t.id === ref)
  if (byId) return byId
  const byName = tables.filter((t) => t.name.toLowerCase() === String(ref).toLowerCase())
  if (byName.length === 1) return byName[0]
  if (byName.length > 1) fail(`Table name "${ref}" is ambiguous in project "${project.name}"`)
  fail(`No table named "${ref}" in project "${project.name}". Tables: ${tables.map((t) => t.name).join(', ')}`)
}

function resolveRecord(table, ref) {
  const exact = table.records.find((r) => r.id === ref)
  if (exact) return exact
  const byPrefix = table.records.filter((r) => r.id.startsWith(ref))
  if (byPrefix.length === 1) return byPrefix[0]
  if (byPrefix.length > 1) fail(`Record id prefix "${ref}" is ambiguous (${byPrefix.length} matches)`)
  fail(`No record with id "${ref}" in table "${table.name}"`)
}

function resolveField(table, name) {
  const matches = table.fields.filter((f) => f.name.toLowerCase() === String(name).toLowerCase())
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) fail(`Field name "${name}" is ambiguous in table "${table.name}"`)
  fail(`No field named "${name}" in table "${table.name}". Fields: ${table.fields.map((f) => f.name).join(', ')}`)
}

/** The table a relation field links to, or undefined if it's been deleted. */
function linkedTable(project, field) {
  return project.tables.find((t) => t.id === field.relation?.tableId)
}

/**
 * Resolves the table a relation field points at. Unlike --table this never
 * guesses: a link has to name its target, even in a single-table project.
 */
function linkTargetFor(project, ref, fieldName) {
  if (ref === undefined || ref === true || ref === '') {
    fail(`Field "${fieldName}" is a relation; name the table it links to with --link-table <name>`)
  }
  return resolveTable(project, ref)
}

/** How a record reads when linked from another table: its first field's
 *  value, matching the label the app shows. Never follows a relation — one
 *  level is enough to name a row, and it can't recurse. That first field may be
 *  a computed one, so both have to come from `computedTablesFor`. */
function recordLabel(table, record) {
  const primary = table.fields[0]
  const raw = primary ? cellValue(primary, record) : undefined
  if (primary === undefined || raw === undefined || raw === null || raw === '') return 'Untitled'
  if (primary.type === 'select') return choiceName(primary, raw) ?? 'Untitled'
  if (primary.type === 'multiSelect') {
    const names = (Array.isArray(raw) ? raw : []).map((id) => choiceName(primary, id)).filter(Boolean)
    return names.length > 0 ? names.join(', ') : 'Untitled'
  }
  if (primary.type === 'relation') return 'Untitled'
  // Both store an object, which has no useful text form.
  if (primary.type === 'video' || primary.type === 'attachment') return 'Untitled'
  if (primary.type === 'checkbox') return raw === true ? 'Checked' : 'Untitled'
  return String(raw)
}

/** Tables with their labels worked out, by project and table id. */
const labelled = new WeakMap()

/** `target` with what its records are called filled in, for finding them by
 *  name. A table's names are taken as they were when the command started,
 *  except in `editing`, the table it's writing to. */
function labelledTable(project, target, editing) {
  const primary = target.fields[0]
  if (!primary || !(isLinkedField(primary.type) || isFormulaField(primary.type))) return target
  const known = labelled.get(project) ?? new Map()
  labelled.set(project, known)
  if (target.id !== editing?.id && known.has(target.id)) return known.get(target.id)
  const computed = computedTablesFor(project).find((t) => t.id === target.id)
  known.set(target.id, computed)
  return computed
}

/** One link target: a record id, a unique id prefix, or the text of the
 *  linked record's first field. */
function linkedRecordId(table, field, ref) {
  const text = String(ref)
  if (table.records.some((r) => r.id === text)) return text
  const byLabel = table.records.filter((r) => recordLabel(table, r).toLowerCase() === text.toLowerCase())
  if (byLabel.length === 1) return byLabel[0].id
  if (byLabel.length > 1) fail(`Field "${field.name}": "${text}" matches ${byLabel.length} records in "${table.name}"; link by record id instead`)
  const byPrefix = table.records.filter((r) => r.id.startsWith(text))
  if (byPrefix.length === 1) return byPrefix[0].id
  if (byPrefix.length > 1) fail(`Field "${field.name}": record id prefix "${text}" is ambiguous in "${table.name}"`)
  fail(`Field "${field.name}": no record in "${table.name}" named "${text}" (and no record id matches)`)
}

// ---------------------------------------------------------------------------
// Value conversion: field-name-keyed human values <-> field-id-keyed stored values
// ---------------------------------------------------------------------------

function choiceName(field, id) {
  return field.options?.choices.find((c) => c.id === id)?.name
}

/** Finds a choice by name, creating it (with the next cycle color) if missing. */
function choiceIdFor(field, name) {
  const choices = (field.options ??= { choices: [] }).choices
  const existing = choices.find((c) => c.name.toLowerCase() === String(name).toLowerCase())
  if (existing) return existing.id
  const choice = { id: uuid(), name: String(name), color: CHOICE_COLORS[choices.length % CHOICE_COLORS.length] }
  choices.push(choice)
  return choice.id
}

async function coerceValue(field, value, project, table) {
  if (isComputedField(field.type)) {
    fail(`Field "${field.name}" is a ${field.type} field; its value is worked out and can't be written to`)
  }
  const projectId = project.id
  if (value === null) return null
  switch (field.type) {
    case 'text':
    case 'url':
      return String(value)
    case 'number': {
      const num = Number(value)
      if (typeof value === 'boolean' || value === '' || Number.isNaN(num)) {
        fail(`Field "${field.name}" expects a number, got ${JSON.stringify(value)}`)
      }
      return num
    }
    case 'rating': {
      const num = Number(value)
      if (typeof value === 'boolean' || value === '' || !Number.isInteger(num) || num < 1 || num > 5) {
        fail(`Field "${field.name}" expects a rating from 1 to 5, got ${JSON.stringify(value)}`)
      }
      return num
    }
    case 'checkbox': {
      if (typeof value === 'boolean') return value
      if (value === 'true' || value === 1 || value === '1') return true
      if (value === 'false' || value === 0 || value === '0') return false
      fail(`Field "${field.name}" expects true or false, got ${JSON.stringify(value)}`)
      break
    }
    case 'date': {
      const str = String(value).trim()
      const existing = dateValueParts(str)
      if (existing) return buildDateValue(existing)
      const local = /^(\d{4}-\d{2}-\d{2})(?:[T\s](\d{1,2}):(\d{2}))?$/.exec(str)
      if (local) {
        const parsedDay = new Date(`${local[1]}T00:00:00`)
        const [year, month, day] = local[1].split('-').map(Number)
        const validDay =
          !Number.isNaN(parsedDay.getTime()) &&
          parsedDay.getFullYear() === year &&
          parsedDay.getMonth() === month - 1 &&
          parsedDay.getDate() === day
        if (validDay) {
          if (!local[2]) return local[1]
          const hour = Number(local[2])
          const minute = Number(local[3])
          if (hour < 24 && minute < 60) {
            return `${local[1]}T${String(hour).padStart(2, '0')}:${local[3]}`
          }
        }
      }
      const date = new Date(str)
      if (Number.isNaN(date.getTime())) {
        fail(`Field "${field.name}" expects a date, local date-time, or range (YYYY-MM-DD[THH:mm][/YYYY-MM-DD[THH:mm]]), got ${JSON.stringify(value)}`)
      }
      const pad = (n) => String(n).padStart(2, '0')
      const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
      const hasTime = /\d:\d|\b(?:am|pm)\b/i.test(str)
      return hasTime ? `${day}T${pad(date.getHours())}:${pad(date.getMinutes())}` : day
    }
    case 'select':
      return choiceIdFor(field, value)
    case 'multiSelect': {
      const names = Array.isArray(value) ? value : [value]
      return names.map((n) => choiceIdFor(field, n))
    }
    case 'relation': {
      const target = linkedTable(project, field)
      if (!target) fail(`Field "${field.name}" links to a table that no longer exists`)
      const refs = Array.isArray(value) ? value : [value]
      const named = labelledTable(project, target, table)
      const ids = refs.map((ref) => linkedRecordId(named, field, ref))
      if (field.relation.multiple === false && ids.length > 1) {
        fail(`Field "${field.name}" links to a single record, got ${ids.length}`)
      }
      return ids
    }
    case 'image': {
      const str = String(value)
      if (str.startsWith('app-image://')) return str
      if (!existsSync(str)) {
        fail(`Field "${field.name}" expects a local image file path or app-image:// URL, got ${JSON.stringify(value)}`)
      }
      await fs.mkdir(imagesDir(projectId), { recursive: true })
      const name = `${uuid()}${extname(str).toLowerCase() || '.png'}`
      await fs.copyFile(str, join(imagesDir(projectId), name))
      return `app-image:///${projectId}/${name}`
    }
    case 'audio': {
      const str = String(value)
      if (str.startsWith('app-audio://')) return str
      if (!existsSync(str)) {
        fail(`Field "${field.name}" expects a local audio file path or app-audio:// URL, got ${JSON.stringify(value)}`)
      }
      await fs.mkdir(audioDir(projectId), { recursive: true })
      const name = `${uuid()}${extname(str).toLowerCase() || '.mp3'}`
      await fs.copyFile(str, join(audioDir(projectId), name))
      return `app-audio:///${projectId}/${name}`
    }
    case 'video': {
      // Already a stored value — read back from another record, say — is kept
      // whole, cover frame and all: capturing one needs a video decoder, so
      // the app is the only thing that can produce it.
      if (value && typeof value === 'object' && typeof value.url === 'string') {
        const kept = { url: value.url }
        if (typeof value.name === 'string') kept.name = value.name
        if (typeof value.poster === 'string') kept.poster = value.poster
        return kept
      }
      const str = String(value)
      if (str.startsWith('app-video://')) return { url: str }
      if (!existsSync(str)) {
        fail(`Field "${field.name}" expects a local video file path, app-video:// URL, or {url,name} object, got ${JSON.stringify(value)}`)
      }
      await fs.mkdir(videoDir(projectId), { recursive: true })
      const name = `${uuid()}${extname(str).toLowerCase() || '.mp4'}`
      await fs.copyFile(str, join(videoDir(projectId), name))
      return { url: `app-video:///${projectId}/${name}`, name: basename(str) }
    }
    case 'attachment': {
      const items = Array.isArray(value) ? value : [value]
      // Every item is resolved before any of them is copied. Failing halfway
      // through would exit with files already written into the store that no
      // record points at, and nothing ever collects those but the app's own
      // sweep — a day later, at best.
      const plan = items.map((item) => {
        // Already a stored reference (e.g. read back from another record) —
        // keep it, and whatever name it already carries.
        if (item && typeof item === 'object' && typeof item.url === 'string') {
          return { keep: { url: item.url, name: item.name ?? basename(item.url), size: item.size } }
        }
        const str = String(item)
        if (str.startsWith('app-attachment://')) return { keep: { url: str, name: basename(str) } }
        if (!existsSync(str)) {
          fail(`Field "${field.name}" expects a local file path, app-attachment:// URL, or {url,name} object, got ${JSON.stringify(item)}`)
        }
        return { source: str }
      })
      const attachments = []
      for (const step of plan) {
        if (step.keep) {
          attachments.push(step.keep)
          continue
        }
        await fs.mkdir(attachmentsDir(projectId), { recursive: true })
        const originalName = basename(step.source)
        const name = `${uuid()}${extname(step.source)}`
        await fs.copyFile(step.source, join(attachmentsDir(projectId), name))
        const stat = await fs.stat(join(attachmentsDir(projectId), name))
        attachments.push({ url: `app-attachment:///${projectId}/${name}`, name: originalName, size: stat.size })
      }
      return attachments
    }
  }
  return value
}

/** Applies field-name-keyed input values onto a record's field-id-keyed store. */
async function applyValues(table, record, input, project) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    fail('Values must be a JSON object keyed by field name, e.g. {"Name": "Buy milk", "Status": "Todo"}')
  }
  for (const [name, value] of Object.entries(input)) {
    const field = resolveField(table, name)
    if (value === null) {
      delete record.values[field.id]
    } else {
      record.values[field.id] = await coerceValue(field, value, project, table)
    }
  }
}

/** A value as one piece of text, which is what a lookup shows of a field. */
function textOf(field, record, tables) {
  const raw = cellValue(field, record)
  if (raw === undefined || raw === null || raw === '') return ''
  const listed = Array.isArray(raw) ? raw : [raw]
  switch (field.type) {
    case 'select':
    case 'multiSelect':
      return listed.map((id) => choiceName(field, id)).filter(Boolean).join(', ')
    case 'relation': {
      const target = tables.find((t) => t.id === field.relation?.tableId)
      return listed
        .map((id) => target?.records.find((r) => r.id === id))
        .filter(Boolean)
        .map((r) => recordLabel(target, r))
        .join(', ')
    }
    case 'checkbox':
      return raw === true ? 'Checked' : ''
    default:
      return String(raw)
  }
}

/** The value a field shows, lookups, rollups and formulas included. */
function computedTablesFor(project) {
  return withLinkedValues(project.tables, textOf)
}

function shownValue(field, record, table, project, computedTables) {
  if (isLinkedField(field.type) || isFormulaField(field.type)) {
    const computed = (computedTables ?? computedTablesFor(project)).find((t) => t.id === table.id)
    const row = computed?.records.find((r) => r.id === record.id)
    return row ? row.values[field.id] : undefined
  }
  return cellValue(field, record)
}

/** Stored record -> agent-friendly shape (values keyed by field name, choices
 *  and linked records by name). */
function humanize(table, record, project, computedTables) {
  const tables = computedTables ?? computedTablesFor(project)
  const values = {}
  for (const field of table.fields) {
    const raw = shownValue(field, record, table, project, tables)
    if (raw === undefined || raw === null) continue
    if (field.type === 'select') {
      const name = choiceName(field, raw)
      if (name !== undefined) values[field.name] = name
    } else if (field.type === 'multiSelect') {
      const names = (Array.isArray(raw) ? raw : []).map((id) => choiceName(field, id)).filter((n) => n !== undefined)
      if (names.length > 0) values[field.name] = names
    } else if (field.type === 'relation') {
      // Links whose record is gone are dropped, the way the app renders them.
      const target = tables.find((t) => t.id === field.relation?.tableId)
      if (!target) continue
      const labels = (Array.isArray(raw) ? raw : [])
        .map((id) => target.records.find((r) => r.id === id))
        .filter((r) => r !== undefined)
        .map((r) => recordLabel(target, r))
      if (labels.length > 0) values[field.name] = labels
    } else {
      values[field.name] = raw
    }
  }
  return { id: record.id, createdAt: record.createdAt, updatedAt: record.updatedAt ?? record.createdAt, values }
}

const isDateLike = (field) =>
  field.type === 'date' ||
  isTimestampField(field.type) ||
  (field.type === 'rollup' && rollupResultKind(field) === 'date')
/** A formula can come to anything, so it's not known to be either of these. */
const isNumberLike = (field) =>
  (isNumeric(field) && !isFormulaField(field.type)) ||
  (field.type === 'rollup' && rollupResultKind(field) === 'number')

const isDay = (value) => /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(value)
const isNumberText = (value) =>
  value !== '' && typeof value !== 'boolean' && !Number.isNaN(Number(value))
const sign = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/** Where a value starts and ends against what a query names: negative, zero or
 *  positive for each. Only a date range has an end of its own. A day takes in
 *  everything that happens on it, so 10:00 today is neither before nor after
 *  "today". Undefined if a formula came to something else altogether. */
function compareTo(field, actual, expected) {
  const day = resolveDay(String(expected), localToday())
  if (isFormulaField(field.type)) {
    if (isDay(day)) return dateValueParts(actual) && compareDates(field, actual, day)
    if (isNumberText(expected)) {
      if (typeof actual !== 'number') return undefined
      const order = actual - Number(expected)
      return { start: order, end: order }
    }
    fail(`Field "${field.name}" is a formula, compared with a number or a date (YYYY-MM-DD[THH:mm], today, tomorrow or yesterday); got ${JSON.stringify(expected)}`)
  }
  if (isDateLike(field)) {
    if (!isDay(day)) {
      fail(`Field "${field.name}" is compared with a date (YYYY-MM-DD[THH:mm]), today, tomorrow or yesterday; got ${JSON.stringify(expected)}`)
    }
    return compareDates(field, actual, day)
  }
  if (isNumberLike(field)) {
    if (!isNumberText(expected)) {
      fail(`Field "${field.name}" is compared with a number, got ${JSON.stringify(expected)}`)
    }
    const order = actual - Number(expected)
    return { start: order, end: order }
  }
  fail(`Field "${field.name}" is a ${field.type} field, which has no order; gt, gte, lt and lte work on numbers and dates`)
}

function compareDates(field, actual, wanted) {
  const parts = fieldDateParts(field, actual)
  if (!parts) return undefined
  const at = (date, time) => (time ? `${date}T${time}` : date)
  const start = at(parts.date, parts.time)
  // A range up to a day goes on until that day is over.
  const end = parts.endDate ? at(parts.endDate, parts.endTime ?? '23:59') : start
  return {
    start: sign(start.slice(0, wanted.length), wanted),
    end: sign(end.slice(0, wanted.length), wanted)
  }
}

const has = (actual, text) =>
  (Array.isArray(actual) ? actual : [String(actual)]).some((item) =>
    String(item).toLowerCase().includes(String(text).toLowerCase())
  )
/** Whether a value has a place in the order, and `test` holds for it. */
const ordered = (field, actual, expected, test) => {
  if (actual === undefined) return false
  const order = compareTo(field, actual, expected)
  return order !== undefined && test(order)
}
const equals = (field, actual, expected) => {
  if (actual === undefined) return expected === null
  if (expected === null) return false
  // A range is on every day it takes in.
  const dated =
    isDateLike(field) ||
    (isFormulaField(field.type) &&
      dateValueParts(actual) !== undefined &&
      isDay(resolveDay(String(expected), localToday())))
  if (dated) return ordered(field, actual, expected, ({ start, end }) => start <= 0 && end >= 0)
  return Array.isArray(actual) ? actual.includes(expected) : actual === expected
}
const list = (operator, expected) =>
  Array.isArray(expected) ? expected : fail(`"${operator}" takes an array, got ${JSON.stringify(expected)}`)

/** What --where can ask of a field besides plain equality. Each gets the value
 *  as list-records shows it; a missing one only satisfies those that say so. */
const WHERE_OPERATORS = {
  is: equals,
  isNot: (field, actual, expected) => !equals(field, actual, expected),
  in: (field, actual, expected) => list('in', expected).some((item) => equals(field, actual, item)),
  notIn: (field, actual, expected) =>
    !list('notIn', expected).some((item) => equals(field, actual, item)),
  contains: (_field, actual, expected) => actual !== undefined && has(actual, expected),
  notContains: (_field, actual, expected) => actual === undefined || !has(actual, expected),
  gt: (field, actual, expected) => ordered(field, actual, expected, ({ start }) => start > 0),
  gte: (field, actual, expected) => ordered(field, actual, expected, ({ end }) => end >= 0),
  lt: (field, actual, expected) => ordered(field, actual, expected, ({ start }) => start < 0),
  lte: (field, actual, expected) => ordered(field, actual, expected, ({ start }) => start <= 0),
  within: (field, actual, expected) => {
    if (!isDateLike(field) && !isFormulaField(field.type)) fail(`"within" works on dates; "${field.name}" is a ${field.type} field`)
    if (!isRelativeRange(expected)) {
      fail(`"within" takes one of ${Object.keys(RELATIVE_RANGES).join(', ')}, got ${JSON.stringify(expected)}`)
    }
    const parts = fieldDateParts(field, actual)
    if (!parts) return false
    const [first, last] = resolveRange(expected, localToday())
    return parts.date <= last && (parts.endDate ?? parts.date) >= first
  },
  empty: (_field, actual, expected) => (actual === undefined) === (expected === true)
}

/** The records of a table a --where picks out. */
function selectRecords(project, table, raw) {
  const where = parseJsonArg(raw, '--where')
  if (typeof where !== 'object' || where === null || Array.isArray(where)) {
    fail('--where must be a JSON object keyed by field name')
  }
  const rules = Object.entries(where).flatMap(([name, expected]) => {
    const field = resolveField(table, name)
    if (typeof expected !== 'object' || expected === null || Array.isArray(expected)) {
      return [
        {
          field,
          test: (actual) => {
            if (expected === null) return actual === undefined
            return Array.isArray(actual) ? actual.includes(expected) : actual === expected
          }
        }
      ]
    }
    return Object.entries(expected).map(([operator, operand]) => {
      if (!Object.hasOwn(WHERE_OPERATORS, operator)) {
        fail(`Unknown operator "${operator}" for "${field.name}". Operators: ${Object.keys(WHERE_OPERATORS).join(', ')}`)
      }
      return { field, test: (actual) => WHERE_OPERATORS[operator](field, actual, operand) }
    })
  })
  const computed = computedTablesFor(project)
  return table.records.filter((record) => {
    const { values } = humanize(table, record, project, computed)
    return rules.every(({ field, test }) => test(values[field.name]))
  })
}

/** Sorts by --sort's comma-separated field names, `-` before one reversing it.
 *  Choices go in the order the field lists them; records without a value go
 *  last either way. */
function sortRecords(project, table, records, raw) {
  const keys = String(raw).split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
    const named = table.fields.some((f) => f.name.toLowerCase() === part.toLowerCase())
    const reverse = !named && part.startsWith('-')
    return { field: resolveField(table, reverse ? part.slice(1) : part), reverse }
  })
  if (keys.length === 0) fail('--sort takes field names, e.g. --sort "Due,-Priority"')
  const computed = computedTablesFor(project)
  const rank = (field, record) => {
    if (field.type === 'select') {
      const at = field.options?.choices.findIndex((c) => c.id === record.values[field.id]) ?? -1
      return at === -1 ? undefined : at
    }
    if (field.type === 'checkbox') return record.values[field.id] === true ? 0 : 1
    const value =
      isNumberLike(field) || isDateLike(field) || isLinkedField(field.type) || isFormulaField(field.type)
        ? shownValue(field, record, table, project, computed)
        : textOf(field, record, computed)
    return value === null || value === '' ? undefined : value
  }
  const ranked = records.map((record) => ({
    record,
    ranks: keys.map(({ field }) => rank(field, record))
  }))
  ranked.sort((a, b) => {
    for (const [i, { reverse }] of keys.entries()) {
      const [x, y] = [a.ranks[i], b.ranks[i]]
      if (x === y) continue
      if (x === undefined) return 1
      if (y === undefined) return -1
      const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))
      if (order !== 0) return reverse ? -order : order
    }
    return 0
  })
  return ranked.map(({ record }) => record)
}

// ---------------------------------------------------------------------------
// Schema helpers
// ---------------------------------------------------------------------------

function parseNumberFormat(raw) {
  if (raw === undefined) return undefined
  const obj = typeof raw === 'string' ? parseJsonArg(raw, '--number-format') : raw
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    fail('--number-format must be a JSON object like {"style":"currency","currency":"$","precision":2}')
  }
  if (!NUMBER_FORMAT_STYLES.includes(obj.style)) {
    fail(`Unknown number format style "${obj.style}". Valid styles: ${NUMBER_FORMAT_STYLES.join(', ')}`)
  }
  const fmt = { style: obj.style }
  if (typeof obj.precision === 'number' && Number.isInteger(obj.precision) && obj.precision >= 0 && obj.precision <= 6) {
    fmt.precision = obj.precision
  }
  if (obj.style === 'currency' && typeof obj.currency === 'string') fmt.currency = obj.currency
  if (typeof obj.thousands === 'boolean') fmt.thousands = obj.thousands
  if (obj.style === 'progress' && typeof obj.progressMax === 'number' && obj.progressMax > 0) {
    fmt.progressMax = obj.progressMax
  }
  return fmt
}

function buildField(
  name,
  type,
  choiceNames = [],
  relation,
  dateFormat,
  linked,
  { formula, numberFormat, dateRange } = {}
) {
  if (!FIELD_TYPES.includes(type)) {
    fail(`Unknown field type "${type}". Valid types: ${FIELD_TYPES.join(', ')}`)
  }
  if (dateFormat !== undefined && !DATE_FORMATS.includes(dateFormat)) {
    fail(`Unknown date format "${dateFormat}". Valid formats: ${DATE_FORMATS.join(', ')}`)
  }
  const field = { id: uuid(), name, type }
  if (isTimestampField(type)) field.dateFormat = dateFormat ?? DATE_FORMATS[0]
  else if (dateFormat !== undefined) field.dateFormat = dateFormat
  if (type === 'date' && dateRange) field.dateRange = true
  if (numberFormat !== undefined) field.numberFormat = numberFormat
  if (type === 'formula') {
    if (typeof formula !== 'string' || !formula.trim()) {
      fail(`Field "${name}" is a formula; pass its expression with --formula <expr>`)
    }
    field.formula = formula.trim()
  }
  if (isLinkedField(type)) field.linked = linked
  if (type === 'select' || type === 'multiSelect') {
    field.options = {
      choices: choiceNames.map((n, i) => ({ id: uuid(), name: n, color: CHOICE_COLORS[i % CHOICE_COLORS.length] }))
    }
  }
  if (type === 'relation') field.relation = { ...relation, inverseFieldId: relation.inverseFieldId ?? uuid() }
  return field
}

function assertFieldNameFree(table, name) {
  if (table.fields.some((f) => f.name.toLowerCase() === name.toLowerCase())) {
    fail(`Table "${table.name}" already has a field named "${name}"`)
  }
}

/** What a lookup or rollup reads, by name; null for a part that's been deleted. */
function linkedSchema(project, table, field) {
  const relation = table.fields.find((f) => f.id === field.linked?.relationFieldId)
  const target = relation && linkedTable(project, relation)
  const aggregate = field.linked?.aggregate ?? 'count'
  return {
    through: relation?.name ?? null,
    ...(field.type === 'rollup' ? { aggregate } : {}),
    ...(field.type === 'lookup' || aggregate !== 'count'
      ? { field: target?.fields.find((f) => f.id === field.linked?.fieldId)?.name ?? null }
      : {})
  }
}

/** Resolves linked filter specs `[{"field":"Status","operator":"is","value":"Done"}]`
 *  against the target table into stored `FilterRule[]`. */
function parseLinkedFilters(project, target, raw) {
  if (raw === undefined) return undefined
  const specs = typeof raw === 'string' ? parseJsonArg(raw, '--filter') : raw
  if (!Array.isArray(specs)) fail('--filter must be a JSON array of {"field","operator","value"} rules')
  return specs.map((spec) => {
    if (!spec || typeof spec !== 'object') fail('Each filter rule must be an object')
    const field = resolveField(target, spec.field)
    const operators = filterOperatorsFor(field)
    let operator = spec.operator ?? ['is', 'contains'].find((op) => operators.includes(op)) ?? operators[0]
    if (!operators.includes(operator)) {
      fail(`"${operator}" doesn't work on "${field.name}", a ${field.type} field. Operators: ${operators.join(', ')}`)
    }
    const rule = { id: uuid(), fieldId: field.id }
    if (field.type === 'checkbox') {
      // Ticked or not is all the operator says; "is false" is another "isNot".
      if (![undefined, true, false].includes(spec.value)) {
        fail(`Field "${field.name}" is filtered by true or false, got ${JSON.stringify(spec.value)}`)
      }
      if (spec.value === false) operator = operator === 'is' ? 'isNot' : 'is'
      return { ...rule, operator }
    }
    if (!operatorNeedsValue(field, operator)) return { ...rule, operator }
    if (!hasFilterValue(spec)) {
      fail(`Filtering "${field.name}" by "${operator}" needs a "value"; for empty ones use the operator isEmpty`)
    }
    return { ...rule, operator, value: linkedFilterValue(project, field, operator, spec.value) }
  })
}

/** What a filter compares with, as it's stored: choices and linked records by
 *  id, everything else as given, once it's known to make sense. */
function linkedFilterValue(project, field, operator, value) {
  const choiceId = (name) => {
    const choice = (field.options?.choices ?? []).find(
      (c) => c.id === name || c.name.toLowerCase() === String(name).toLowerCase()
    )
    if (!choice) fail(`Choice "${name}" not found in "${field.name}"`)
    return choice.id
  }
  if (operator === 'isAnyOf' || operator === 'isNoneOf') {
    return (Array.isArray(value) ? value : [value]).map(choiceId)
  }
  if (Array.isArray(value)) fail(`Filtering "${field.name}" by "${operator}" takes a single value`)
  if (field.type === 'select' || field.type === 'multiSelect') return choiceId(value)
  if (field.type === 'relation') {
    const linked = linkedTable(project, field)
    if (!linked) fail(`Field "${field.name}" links to a table that no longer exists`)
    return linkedRecordId(labelledTable(project, linked), field, value)
  }
  if (operator === 'within') {
    if (!isRelativeRange(value)) {
      fail(`"within" takes one of ${Object.keys(RELATIVE_RANGES).join(', ')}, got ${JSON.stringify(value)}`)
    }
  } else if (isDateLike(field)) {
    if (!isDay(resolveDay(String(value), localToday()))) {
      fail(`Field "${field.name}" is compared with a date (YYYY-MM-DD[THH:mm]), today, tomorrow or yesterday; got ${JSON.stringify(value)}`)
    }
  } else if (isNumberLike(field) && !isNumberText(value)) {
    fail(`Field "${field.name}" is compared with a number, got ${JSON.stringify(value)}`)
  }
  return value
}

/** The `linked` part of a new lookup or rollup, from the names given for it. */
function linkedOptions(project, table, name, type, { through, field: fieldName, aggregate, filter, 'filter-match': filterMatch }) {
  if (typeof through !== 'string') {
    fail(`Field "${name}" is a ${type}; name the relation field it reads through with --through <field>`)
  }
  const relation = resolveField(table, through)
  if (relation.type !== 'relation') fail(`"${relation.name}" isn't a relation field, so "${name}" can't read through it`)
  const target = linkedTable(project, relation)
  if (!target) fail(`"${relation.name}" links to a table that no longer exists`)
  const filters = parseLinkedFilters(project, target, filter)
  const filterPart =
    filters && filters.length > 0
      ? { filters, filterMatch: filterMatch === 'any' ? 'any' : 'all' }
      : {}
  if (type === 'rollup') {
    aggregate ??= 'count'
    if (!ROLLUP_AGGREGATES.includes(aggregate)) {
      fail(`Unknown aggregate "${aggregate}". Valid aggregates: ${ROLLUP_AGGREGATES.join(', ')}`)
    }
    if (aggregate === 'count') return { relationFieldId: relation.id, aggregate, ...filterPart }
  }
  if (typeof fieldName !== 'string') fail(`Field "${name}" needs the field of "${target.name}" it reads: --field <name>`)
  const source = resolveField(target, fieldName)
  if (type === 'rollup' && !canRollUpField(source, aggregate)) {
    const kind = rollupResultKind({ id: '', name: '', type: 'rollup', linked: { relationFieldId: relation.id, aggregate } })
    if (kind === 'number' && aggregate !== 'unique') {
      fail(`A rollup's ${aggregate} needs a number field; "${source.name}" is a ${source.type} field`)
    }
    if (kind === 'date') {
      fail(`A rollup's ${aggregate} needs a date field; "${source.name}" is a ${source.type} field`)
    }
    fail(`A rollup's ${aggregate} can't read "${source.name}", a ${source.type} field`)
  }
  if (type === 'lookup' && !canLookUp(source)) {
    fail(`A lookup can't show "${source.name}", a ${source.type} field`)
  }
  return {
    relationFieldId: relation.id,
    fieldId: source.id,
    ...(type === 'rollup' ? { aggregate } : {}),
    ...filterPart
  }
}

function tableSchema(project, table) {
  return {
    id: table.id,
    name: table.name,
    recordCount: table.records.length,
    fields: table.fields.map((f) => ({
      name: f.name,
      type: f.type,
      ...(f.options ? { choices: f.options.choices.map((c) => c.name) } : {}),
      ...(isTimestampField(f.type)
        ? { dateFormat: f.dateFormat ?? DATE_FORMATS[0] }
        : f.dateFormat
          ? { dateFormat: f.dateFormat }
          : {}),
      ...(f.dateRange ? { dateRange: true } : {}),
      ...(f.numberFormat ? { numberFormat: f.numberFormat } : {}),
      ...(f.formula ? { formula: f.formula } : {}),
      ...(f.type === 'relation'
        ? {
            linkTable: linkedTable(project, f)?.name ?? null,
            inverseField: linkedTable(project, f)?.fields.find(
              (candidate) => candidate.id === f.relation?.inverseFieldId
            )?.name ?? null,
            multiple: f.relation?.multiple !== false
          }
        : {}),
      ...(isLinkedField(f.type) ? linkedSchema(project, table, f) : {})
    })),
    views: table.views.map((v) => ({ name: v.name, type: v.type }))
  }
}

/** Whole project, or just one table when a command was scoped with --table. */
function schemaOf(project, table) {
  return {
    id: project.id,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    tables: (table ? [table] : project.tables).map((t) => tableSchema(project, t))
  }
}

/** A table with the given fields and the one table view the app needs to open it. */
function buildTable(name, fields) {
  return {
    id: uuid(),
    name,
    fields,
    records: [],
    views: [newView('table')]
  }
}

/**
 * Turns a --fields JSON array into field definitions; defaults to one text
 * field. A relation spec names its target with `linkTable` (and may set
 * `multiple`); `self` is the table being created, so it can link to itself.
 */
function fieldsFromFlag(raw, project, self) {
  if (!raw) return [buildField('Name', 'text')]
  const specs = parseJsonArg(raw, '--fields')
  if (!Array.isArray(specs) || specs.length === 0) fail('--fields must be a non-empty JSON array')
  const scope = { ...project, tables: [...project.tables.filter((t) => t.id !== self.id), self] }
  const linkedSpec = specs.find((s) => isLinkedField(s.type))
  if (linkedSpec) {
    fail(`"${linkedSpec.name}" reads through a relation field, so add it with add-field once the table is there`)
  }
  const fields = specs.map((s) =>
    buildField(
      String(s.name),
      s.type,
      s.choices ?? [],
      s.type === 'relation'
        ? {
            tableId:
              typeof s.linkTable === 'string' && s.linkTable.toLowerCase() === 'self'
                ? self.id
                : linkTargetFor(scope, s.linkTable, String(s.name)).id,
            multiple: s.multiple !== false,
            inverseFieldId: uuid()
          }
        : undefined,
      s.dateFormat,
      undefined,
      {
        formula: s.formula,
        numberFormat: s.numberFormat ? parseNumberFormat(s.numberFormat) : undefined,
        dateRange: s.dateRange === true
      }
    )
  )
  const names = fields.map((f) => f.name.toLowerCase())
  if (new Set(names).size !== names.length) fail('--fields contains duplicate field names')
  return fields
}

// ---------------------------------------------------------------------------
// CLI plumbing
// ---------------------------------------------------------------------------

function fail(message) {
  process.stderr.write(JSON.stringify({ error: message }) + '\n')
  process.exit(1)
}

function output(data) {
  process.stdout.write(JSON.stringify(data, null, 2) + '\n')
}

function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg.startsWith('--')) {
      const key = arg.slice(2)
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next
        i++
      } else {
        flags[key] = true
      }
    } else {
      positional.push(arg)
    }
  }
  return { positional, flags }
}

function parseJsonArg(raw, what) {
  try {
    return JSON.parse(raw)
  } catch {
    fail(`${what} must be valid JSON, got: ${raw}`)
  }
}

const HELP = `crow — CLI for the Crow desktop app, built for scripts and AI agents.

Every command works on a .crow document, given by its path — the same
documents the Crow app opens and saves (a .crow is a folder holding data.json
and its media; the data.json path works too). If the document is open in the app, the
change appears there live. All output is JSON. Records are referenced by id
(unique prefixes work).

A document holds one or more tables, each with its own fields, records and
views. Every record/field command takes --table <name>; it can be omitted when
the document has only one table, and is required when it has several.

COMMANDS
  help                                     Show this help
  create-project <file.crow> [--fields JSON] [--table NAME]
                                           Create a new document with one table (refuses to
                                           overwrite an existing one). --fields is a JSON
                                           array like
                                           '[{"name":"Title","type":"text"},
                                             {"name":"Status","type":"select","choices":["Todo","Done"]},
                                             {"name":"Author","type":"relation","linkTable":"People"}]'
                                           A relation spec names its target table with
                                           "linkTable" (the table being created counts) and may
                                           set "multiple": false to allow only one link. A paired
                                           field is created in the linked table automatically.
                                           Default: a single "Name" text field.
                                           --table names the table (default "Table").
  schema <file.crow> [--table NAME]        Show fields, choices, views and record count, for
                                           every table or just one
  list-tables <file.crow>                  List the project's tables
  create-table <file.crow> <name> [--fields JSON]
                                           Add a table (same --fields format as create-project)
  rename-table <file.crow> <table> --to <new-name>
                                           Rename a table
  delete-table <file.crow> <table> --yes   Delete a table and all its records (requires --yes;
                                           a project always keeps at least one table)
  add-field <file.crow> <name> <type> [--choices "A,B,C"] [--table NAME] [--date-format NAME]
            [--date-range] [--number-format JSON] [--formula EXPR]
                                           Add a field. Types: ${FIELD_TYPES.join(', ')}
                                           A relation field takes --link-table <name>, the table
                                           in the same project its records link to (may be its
                                           own table), plus --single to allow only one link. Its
                                           paired field is created automatically.
                                           A lookup or rollup field reads the records linked by
                                           a relation field of the same table, --through <field>.
                                           Optional --filter '[{"field":"Status","operator":"is","value":"Done"}]'
                                           and --filter-match all|any filter linked records first.
                                           Operators are those of a view's filters: contains,
                                           notContains, is, isNot, isAnyOf, isNoneOf, gt, gte,
                                           lt, lte, within, isEmpty, isNotEmpty — whichever the
                                           field's type has. Left out, it's "is", or "contains"
                                           for multi-select and relation fields.
                                           lookup: --field <name> shows that field of theirs.
                                           rollup: --aggregate ${ROLLUP_AGGREGATES.join('|')}
                                           (default count); all but count take --field <name>.
                                           formula: --formula <expr> computes a value per record
                                           using {Field Name} references and functions.
  update-field <file.crow> <name> [--rename NEW] [--add-choices "A,B"] [--rename-choice "OLD=NEW"]
               [--date-format NAME] [--date-range] [--number-format JSON] [--formula EXPR]
               [--table NAME]
                                           Rename a field (auto-updating formula references), or
                                           change its choices, formatting, date range or formula,
                                           keeping its values. Its type can only be changed in
                                           the app.
  delete-field <file.crow> <name> [--table NAME]
                                           Remove a field and all its values
  list-records <file.crow> [--table NAME] [--where JSON] [--sort FIELDS] [--limit N] [--offset N]
                                           List records. --where filters by equality on
                                           field-name-keyed values, e.g. '{"Status":"Todo"}'
                                           (multi-select matches if it contains the value,
                                           null matches empty), or by operator: see QUERIES.
                                           --sort takes field names, "-" before one for
                                           descending: "Due,-Priority". Empty values go last.
  get-record <file.crow> <record-id> [--table NAME]
                                           Show one record
  add-record <file.crow> <values-json> [--table NAME]
                                           Create record(s). Values are keyed by field name;
                                           pass an array of objects to create several at once.
  update-record <file.crow> <record-id> <values-json> [--table NAME]
                                           Merge values into a record (only listed fields change)
  update-records <file.crow> <updates-json> [--table NAME]
                                           Update several records in one write, from an array
                                           like '[{"id":"3f2a","values":{"Status":"Done"}}]'
  update-records <file.crow> --where JSON --set JSON [--table NAME]
                                           Merge the same values into every matching record
  delete-record <file.crow> <record-id> [--table NAME]
                                           Delete a record
  delete-records <file.crow> <record-id>... [--table NAME]
                                           Delete several records in one write
  delete-records <file.crow> --where JSON --yes [--table NAME]
                                           Delete every matching record (requires --yes)

QUERIES (--where)
  Every field named has to match. Instead of a value, a field can be given an object of
  operators, which all have to hold: '{"Due":{"gte":"2026-08-01","lt":"2026-09-01"}}'
  is, isNot                 equal to the value or not; null means empty
  in, notIn                 equal to any in an array, or to none
  contains, notContains     has the text in it, whatever the case
  gt, gte, lt, lte          numbers and dates only, or a formula that comes to one
  within                    dates only: ${Object.keys(RELATIVE_RANGES).slice(0, 6).join(', ')},
                            ${Object.keys(RELATIVE_RANGES).slice(6).join(', ')}
  empty                     true or false
  A date range matches any day it takes in; lt and gt go by the day it starts.
  Dates are compared by day unless given a time, and can be "today", "tomorrow" or
  "yesterday": '{"Due":{"lt":"today"},"Status":{"isNot":"Done"}}' is what's overdue.

VALUE FORMATS (per field type, when writing)
  text, url     string
  number        number (or numeric string)
  rating        integer 1-5
  checkbox      true / false
  date          "YYYY-MM-DD" (all day) or "YYYY-MM-DDTHH:mm" (local time)
  select        choice name as string — unknown names are created automatically
  multiSelect   array of choice names — unknown names are created automatically
  relation      array of linked records, each a record id (unique prefixes work) or the
                text of that record's first field; a single value is accepted for one link.
                Read back as the linked records' names.
  image         path to a local image file (copied into the document),
                or an existing app-image:/// URL
  audio         path to a local audio file (copied into the document),
                or an existing app-audio:/// URL
  video         path to a local video file (copied into the document), or an
                existing app-video:/// URL. Read back as {url,name,poster}. The cover
                frame is captured a quarter of the way in by the app, which owns the
                only decoder — a video added here gets its cover the next time the
                document is open in the app. Pass the {url,name,poster} object
                back to move an existing video between records without losing it.
  createdTime, lastModifiedTime
                read-only — the app keeps them from the record itself, and writing to
                one is an error. Read back as an ISO instant. --date-format picks how
                the app displays it: slash (2026/01/30), slashTime, slashTimeZone,
                dash (2026-01-30), dashTime, dashTimeZone.
  lookup, rollup
                read-only — worked out from the linked records. A lookup reads back as
                text, a rollup as a number.
  attachment    array of local file paths (each copied into the document) —
                a single path is accepted for one file. Also takes a {url,name}
                object exactly as read back, which is how you move an existing
                attachment between records. A bare app-attachment:/// URL works
                too, but the app only stores files under generated ids, so the
                original file name can't be recovered from one: pass the
                {url,name} object to keep the name and size.
  null          clears the field (any type)

EXAMPLES
  crow create-project tasks.crow --fields '[{"name":"Name","type":"text"},{"name":"Status","type":"select","choices":["Todo","Done"]}]'
  crow schema tasks.crow
  crow add-record tasks.crow '{"Name":"Buy milk","Status":"Todo","Due":"2026-08-10"}'
  crow list-records tasks.crow --where '{"Status":"Todo"}' --limit 20
  crow update-record tasks.crow 3f2a '{"Status":"Done"}'
  crow list-records tasks.crow --where '{"Due":{"within":"next7Days"}}' --sort Due
  crow update-records tasks.crow --where '{"Status":"Doing"}' --set '{"Status":"Done"}'
  crow create-table tasks.crow People --fields '[{"name":"Name","type":"text"}]'
  crow add-record tasks.crow '{"Name":"Ada"}' --table People
  crow add-field tasks.crow Owner relation --link-table People --single
  crow add-field tasks.crow "Task count" rollup --table People --through Table
  crow add-field tasks.crow Added createdTime --date-format slashTime
  crow add-record tasks.crow '{"Name":"Ship 1.0","Owner":"Ada"}'
`

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const commands = {
  async 'create-project'({ positional, flags }) {
    if (!positional[0]) fail('Usage: create-project <file.crow> [--fields JSON] [--table NAME]')
    const path = documentPath(positional[0])
    if (existsSync(path)) fail(`${path} already exists`)
    await fs.mkdir(path, { recursive: true })
    docDir = path
    docVersion = null
    const tableName = typeof flags.table === 'string' ? flags.table : 'Table'
    const table = buildTable(tableName, [])
    const project = {
      id: uuid(),
      name: basename(path, extname(path)),
      createdAt: now(),
      updatedAt: now(),
      tables: [table]
    }
    table.fields = fieldsFromFlag(flags.fields, project, table)
    syncRelations(project, { ...table, fields: [] })
    await saveProject(project)
    output(schemaOf(project))
  },

  async schema({ positional, flags }) {
    const project = await resolveProject(positional[0] ?? fail('Usage: schema <file.crow> [--table NAME]'))
    output(schemaOf(project, flags.table === undefined ? undefined : resolveTable(project, flags.table)))
  },

  async 'list-tables'({ positional }) {
    const project = await resolveProject(positional[0] ?? fail('Usage: list-tables <file.crow>'))
    output({
      project: project.name,
      tables: project.tables.map((t) => ({
        id: t.id,
        name: t.name,
        recordCount: t.records.length,
        fieldCount: t.fields.length
      }))
    })
  },

  async 'create-table'({ positional, flags }) {
    const [ref, name] = positional
    if (!ref || !name) fail('Usage: create-table <file.crow> <name> [--fields JSON]')
    const schema = await mutateProject(ref, (project) => {
      if (project.tables.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
        fail(`Project "${project.name}" already has a table named "${name}"`)
      }
      const table = buildTable(name, [])
      table.fields = fieldsFromFlag(flags.fields, project, table)
      project.tables.push(table)
      syncRelations(project, { ...table, fields: [] })
      return schemaOf(project, tableById(project, table.id))
    })
    output(schema)
  },

  async 'rename-table'({ positional, flags }) {
    const [ref, name] = positional
    if (!ref || typeof flags.to !== 'string') fail('Usage: rename-table <file.crow> <table> --to <new-name>')
    const schema = await mutateProject(ref, (project) => {
      const table = resolveTable(project, name ?? flags.table)
      table.name = flags.to
      return schemaOf(project, table)
    })
    output(schema)
  },

  async 'delete-table'({ positional, flags }) {
    const [ref, name] = positional
    if (!ref || !name) fail('Usage: delete-table <file.crow> <table> --yes')
    const deleted = await mutateProject(ref, (project) => {
      const table = resolveTable(project, name)
      // Matches the app: a project always keeps at least one table.
      if (project.tables.length <= 1) fail(`"${table.name}" is the only table in "${project.name}"; delete the document instead.`)
      if (flags.yes !== true) fail(`Refusing to delete table "${table.name}" (${table.records.length} records). Re-run with --yes to confirm.`)
      project.tables = deleteTable(project, table.id).tables
      return { id: table.id, name: table.name, recordCount: table.records.length }
    })
    output({ deleted })
  },

  async 'add-field'({ positional, flags }) {
    const [ref, name, type] = positional
    if (!ref || !name || !type) fail('Usage: add-field <file.crow> <name> <type> [--choices "A,B,C"] [--link-table NAME] [--single] [--date-format NAME] [--date-range] [--number-format JSON] [--formula EXPR]')
    const choices = typeof flags.choices === 'string' ? flags.choices.split(',').map((c) => c.trim()).filter(Boolean) : []
    const schema = await mutateProject(ref, (project) => {
      const table = resolveTable(project, flags.table)
      assertFieldNameFree(table, name)
      const relation =
        type === 'relation'
          ? {
              tableId: linkTargetFor(project, flags['link-table'], name).id,
              multiple: flags.single !== true,
              inverseFieldId: uuid()
            }
          : undefined
      const linked = isLinkedField(type) ? linkedOptions(project, table, name, type, flags) : undefined
      const numberFormat = parseNumberFormat(flags['number-format'])
      if (type === 'formula' && typeof flags.formula === 'string') {
        const check = validateFormula(flags.formula, table.fields)
        if (!check.valid) fail(check.error)
      }
      const field = buildField(name, type, choices, relation, flags['date-format'], linked, {
        formula: flags.formula,
        numberFormat,
        dateRange: flags['date-range'] === true
      })
      const before = { ...table, fields: [...table.fields] }
      table.fields.push(field)
      syncRelations(project, before)
      return schemaOf(project, tableById(project, table.id))
    })
    output(schema)
  },

  async 'update-field'({ positional, flags }) {
    const [ref, name] = positional
    const usage = 'Usage: update-field <file.crow> <name> [--rename NEW] [--add-choices "A,B"] [--rename-choice "OLD=NEW"] [--date-format NAME] [--number-format JSON] [--formula EXPR] [--date-range] [--table NAME]'
    const stringChanges = ['rename', 'add-choices', 'rename-choice', 'date-format', 'number-format', 'formula'].filter((key) => key in flags)
    const hasBoolChange = 'date-range' in flags
    if (!ref || !name || (stringChanges.length === 0 && !hasBoolChange) || stringChanges.some((key) => typeof flags[key] !== 'string')) fail(usage)
    const schema = await mutateProject(ref, (project) => {
      const table = resolveTable(project, flags.table)
      const field = resolveField(table, name)
      if (flags.rename) {
        const oldName = field.name
        const fields = table.fields.map((f) => ({ ...f }))
        const taken = table.fields.find((f) => f.name.toLowerCase() === flags.rename.toLowerCase())
        if (taken && taken !== field) assertFieldNameFree(table, flags.rename)
        field.name = flags.rename
        for (const candidate of table.fields) {
          if (candidate.type === 'formula' && candidate.formula) {
            candidate.formula = renameFormulaFieldRefs(candidate.formula, oldName, field.name, {
              id: field.id,
              fields
            })
          }
        }
      }
      if (flags['add-choices'] || flags['rename-choice']) {
        if (field.type !== 'select' && field.type !== 'multiSelect') {
          fail(`"${field.name}" is a ${field.type} field, which has no choices`)
        }
        // Renamed first, so a name that frees up can be added in the same go.
        if (flags['rename-choice']) {
          const [from, ...rest] = flags['rename-choice'].split('=')
          const to = rest.join('=').trim()
          const named = (text) => field.options?.choices.find((c) => c.name.toLowerCase() === text.toLowerCase())
          const choice = named(from.trim())
          if (!to) fail(usage)
          if (!choice) fail(`"${field.name}" has no choice named "${from.trim()}"`)
          if (named(to) && named(to) !== choice) fail(`"${field.name}" already has a choice named "${to}"`)
          choice.name = to
        }
        for (const choice of (flags['add-choices'] ?? '').split(',').map((c) => c.trim()).filter(Boolean)) {
          choiceIdFor(field, choice)
        }
      }
      if (flags['date-format']) {
        if (!isTimestampField(field.type) && field.type !== 'date' && field.type !== 'formula' && field.type !== 'rollup') {
          fail(`"${field.name}" is a ${field.type} field, which has no date format`)
        }
        if (!DATE_FORMATS.includes(flags['date-format'])) {
          fail(`Unknown date format "${flags['date-format']}". Valid formats: ${DATE_FORMATS.join(', ')}`)
        }
        field.dateFormat = flags['date-format']
      }
      if (flags['number-format']) {
        field.numberFormat = parseNumberFormat(flags['number-format'])
      }
      if (flags.formula) {
        if (field.type !== 'formula') fail(`"${field.name}" is a ${field.type} field, not a formula`)
        const check = validateFormula(flags.formula, table.fields, field.id)
        if (!check.valid) fail(check.error)
        field.formula = flags.formula.trim()
      }
      if ('date-range' in flags) {
        if (field.type !== 'date') fail(`"${field.name}" is a ${field.type} field, not a date`)
        field.dateRange = flags['date-range'] !== 'false'
      }
      return schemaOf(project, table)
    })
    output(schema)
  },

  async 'delete-field'({ positional, flags }) {
    const [ref, name] = positional
    if (!ref || !name) fail('Usage: delete-field <file.crow> <name> [--table NAME]')
    const schema = await mutateProject(ref, (project) => {
      const table = resolveTable(project, flags.table)
      const field = resolveField(table, name)
      project.tables = patchTable(project, table.id, (t) => deleteField(t, field.id)).tables
      return schemaOf(project, tableById(project, table.id))
    })
    output(schema)
  },

  async 'list-records'({ positional, flags }) {
    const project = await resolveProject(positional[0] ?? fail('Usage: list-records <file.crow> [--table NAME] [--where JSON] [--sort FIELDS] [--limit N] [--offset N]'))
    const table = resolveTable(project, flags.table)
    let records = flags.where === undefined ? table.records : selectRecords(project, table, flags.where)
    if (flags.sort !== undefined) records = sortRecords(project, table, records, flags.sort === true ? '' : flags.sort)
    const total = records.length
    const offset = flags.offset ? Number(flags.offset) : 0
    const limit = flags.limit ? Number(flags.limit) : Infinity
    const computed = computedTablesFor(project)
    records = records.slice(offset, offset + limit).map((r) => humanize(table, r, project, computed))
    output({ project: project.name, table: table.name, total, records })
  },

  async 'get-record'({ positional, flags }) {
    const [ref, recordRef] = positional
    if (!ref || !recordRef) fail('Usage: get-record <file.crow> <record-id> [--table NAME]')
    const project = await resolveProject(ref)
    const table = resolveTable(project, flags.table)
    output(humanize(table, resolveRecord(table, recordRef), project))
  },

  async 'add-record'({ positional, flags }) {
    const [ref, valuesRaw] = positional
    if (!ref || !valuesRaw) fail('Usage: add-record <file.crow> <values-json> [--table NAME]')
    const input = parseJsonArg(valuesRaw, 'Values')
    const inputs = Array.isArray(input) ? input : [input]
    const project = await resolveProject(ref)
    const table = resolveTable(project, flags.table)
    const before = structuredClone(table)
    const created = []
    for (const values of inputs) {
      const record = newRecord()
      await applyValues(table, record, values, project)
      table.records.push(record)
      created.push(record.id)
    }
    syncRelations(project, before)
    project.updatedAt = now()
    await saveProject(project)
    const saved = tableById(project, table.id)
    const savedById = new Map(saved.records.map((r) => [r.id, r]))
    output({ table: saved.name, created: created.map((id) => humanize(saved, savedById.get(id), project)) })
  },

  async 'update-record'({ positional, flags }) {
    const [ref, recordRef, valuesRaw] = positional
    if (!ref || !recordRef || !valuesRaw) fail('Usage: update-record <file.crow> <record-id> <values-json> [--table NAME]')
    const input = parseJsonArg(valuesRaw, 'Values')
    const project = await resolveProject(ref)
    const table = resolveTable(project, flags.table)
    const record = resolveRecord(table, recordRef)
    const before = structuredClone(table)
    await applyValues(table, record, input, project)
    // What a lastModifiedTime field reads. Stamped even when the values worked
    // out identical: the app does the same for an edit it can't prove was a
    // no-op, and an agent asking for a write means it.
    record.updatedAt = now()
    syncRelations(project, before)
    project.updatedAt = now()
    await saveProject(project)
    const saved = tableById(project, table.id)
    output(humanize(saved, resolveRecord(saved, record.id), project))
  },

  async 'update-records'({ positional, flags }) {
    const [ref, updatesRaw] = positional
    const byWhere = flags.where !== undefined
    if (!ref || byWhere === (updatesRaw !== undefined) || (byWhere && typeof flags.set !== 'string')) {
      fail(`Usage: update-records <file.crow> '[{"id":"3f2a","values":{...}}]' [--table NAME], or update-records <file.crow> --where JSON --set JSON [--table NAME]`)
    }
    const project = await resolveProject(ref)
    const table = resolveTable(project, flags.table)
    let updates
    if (byWhere) {
      const values = parseJsonArg(flags.set, '--set')
      updates = selectRecords(project, table, flags.where).map((record) => ({ record, values }))
    } else {
      const listed = parseJsonArg(updatesRaw, 'Updates')
      if (!Array.isArray(listed)) fail('Updates must be a JSON array of {"id", "values"} objects')
      updates = listed.map((update) => {
        if (typeof update?.id !== 'string') fail('Every update needs an "id"')
        return { record: resolveRecord(table, update.id), values: update.values }
      })
    }
    if (updates.length === 0) return output({ table: table.name, updated: [] })
    const before = structuredClone(table)
    const at = now()
    for (const { record, values } of updates) {
      await applyValues(table, record, values, project)
      record.updatedAt = at
    }
    syncRelations(project, before)
    project.updatedAt = now()
    await saveProject(project)
    const saved = tableById(project, table.id)
    const ids = [...new Set(updates.map(({ record }) => record.id))]
    output({ table: saved.name, updated: ids.map((id) => humanize(saved, resolveRecord(saved, id), project)) })
  },

  async 'delete-records'({ positional, flags }) {
    const [ref, ...refs] = positional
    const byWhere = flags.where !== undefined
    if (!ref || byWhere === refs.length > 0) {
      fail('Usage: delete-records <file.crow> <record-id>... [--table NAME], or delete-records <file.crow> --where JSON --yes [--table NAME]')
    }
    const project = await resolveProject(ref)
    const table = resolveTable(project, flags.table)
    const records = byWhere
      ? selectRecords(project, table, flags.where)
      : refs.map((id) => resolveRecord(table, id))
    // Ids say exactly which; a query may well match more than was meant.
    if (byWhere && flags.yes !== true) {
      fail(`Refusing to delete the ${records.length} records in "${table.name}" that match. Re-run with --yes to confirm.`)
    }
    const deleted = records.map((r) => humanize(table, r, project))
    if (records.length > 0) {
      const ids = new Set(records.map((r) => r.id))
      project.tables = patchTable(project, table.id, (t) => ({
        ...t,
        records: t.records.filter((r) => !ids.has(r.id))
      })).tables
      project.updatedAt = now()
      await saveProject(project)
    }
    output({ table: table.name, deleted })
  },

  async 'delete-record'({ positional, flags }) {
    const [ref, recordRef] = positional
    if (!ref || !recordRef) fail('Usage: delete-record <file.crow> <record-id> [--table NAME]')
    const project = await resolveProject(ref)
    const table = resolveTable(project, flags.table)
    const record = resolveRecord(table, recordRef)
    const deleted = humanize(table, record, project)
    project.tables = patchTable(project, table.id, (t) => ({
      ...t,
      records: t.records.filter((r) => r.id !== record.id)
    })).tables
    project.updatedAt = now()
    await saveProject(project)
    output({ deleted })
  },

  async help() {
    process.stdout.write(HELP)
  }
}

const MAX_ATTEMPTS = 20

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2))
  const name = positional.shift()
  if (!name || name === 'help' || flags.help === true) {
    process.stdout.write(HELP)
    return
  }
  const command = commands[name]
  if (!command) fail(`Unknown command "${name}". Run \`crow help\` for the command list.`)
  for (let attempt = 1; ; attempt++) {
    try {
      return await command({ positional, flags })
    } catch (err) {
      if (!(err instanceof DocumentChanged) || attempt === MAX_ATTEMPTS) throw err
      await new Promise((done) => setTimeout(done, Math.random() * 20 * attempt))
    }
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)))
