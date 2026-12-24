import { migrateProject } from './migrate.ts'
import type { Project } from './types'

/**
 * Three-way merge of a project that was changed in two places at once: in the
 * app's window, and in the document itself (by the CLI, a script, or a sync
 * service). `base` is the version both sides started from.
 *
 * Tables, fields, records and views are matched by id, so edits to different
 * records — or to different cells of one record — both survive. Where the two
 * sides disagree about the very same cell, `mine` wins: it's what the person
 * at the window is looking at. Something one side deleted stays deleted unless
 * the other side changed it, since a dropped edit is worse than an extra row.
 *
 * Returns `mine` itself when there was nothing to bring in, so callers can
 * tell by identity whether the merge changed anything.
 */
export function mergeProjects(base: Project, mine: Project, theirs: Project): Project {
  const merged = mergeValue(base, mine, theirs) as Project
  // Links are stored on both ends, and the sides may have changed one each.
  return merged === mine ? mine : migrateProject(merged)
}

/**
 * Carries a change someone else made — the step from `before` to `after` —
 * back into an older or newer version of the same project, so that undoing to
 * it takes back what was done here without also taking back what they did.
 *
 * The outside change wins wherever the two overlap: undo is for one's own
 * edits. Likewise anything it deleted stays deleted, even where the snapshot
 * has a different version of it. Returns `after` itself when the snapshot has
 * nothing left to restore.
 */
export function rebaseProject(snapshot: Project, before: Project, after: Project): Project {
  return mergeProjects(before, after, withoutDeleted(snapshot, before, after))
}

/** The snapshot less whatever went missing between `before` and `after`. */
function withoutDeleted(snapshot: Project, before: Project, after: Project): Project {
  const tables = survivors(snapshot.tables, before.tables, after.tables).map((table) => {
    const old = before.tables.find((t) => t.id === table.id)
    const now = after.tables.find((t) => t.id === table.id)
    if (!old || !now) return table
    return {
      ...table,
      fields: survivors(table.fields, old.fields, now.fields),
      records: survivors(table.records, old.records, now.records),
      views: survivors(table.views, old.views, now.views)
    }
  })
  return { ...snapshot, tables }
}

function survivors<T extends Item>(items: T[], before: T[], after: T[]): T[] {
  const kept = new Set(after.map((item) => item.id))
  const deleted = new Set(before.map((item) => item.id).filter((id) => !kept.has(id)))
  return deleted.size === 0 ? items : items.filter((item) => !deleted.has(item.id))
}

type Item = { id: string }
type Bag = Record<string, unknown>

function isBag(value: unknown): value is Bag {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Deep equality as JSON sees it: a key set to undefined is a missing key. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => same(item, b[i]))
  }
  if (!isBag(a) || !isBag(b)) return false
  for (const key in a) if (!same(a[key], b[key])) return false
  for (const key in b) if (b[key] !== undefined && a[key] === undefined) return false
  return true
}

/** A list whose entries can be told apart by id. Duplicate ids (a malformed
 *  file) disqualify it: merging by id would drop all but one of them. */
function isItemList(value: unknown): value is Item[] {
  if (!Array.isArray(value)) return false
  const ids = new Set<string>()
  for (const item of value) {
    if (!isBag(item) || typeof item.id !== 'string') return false
    ids.add(item.id)
  }
  return ids.size === value.length
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function mergeValue(base: unknown, mine: unknown, theirs: unknown, key?: string): unknown {
  if (same(mine, theirs) || same(base, theirs)) return mine
  if (same(base, mine)) return theirs
  if (key === 'updatedAt' && typeof mine === 'string' && typeof theirs === 'string') {
    return mine > theirs ? mine : theirs
  }
  if (isItemList(mine) && isItemList(theirs)) {
    return mergeItems(isItemList(base) ? base : [], mine, theirs)
  }
  if (isStringList(mine) && isStringList(theirs)) {
    return mergeStrings(isStringList(base) ? base : [], mine, theirs)
  }
  if (isBag(mine) && isBag(theirs)) return mergeBags(isBag(base) ? base : {}, mine, theirs)
  return mine
}

function mergeBags(base: Bag, mine: Bag, theirs: Bag): Bag {
  const merged: Bag = {}
  let changed = false
  for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const value = mergeValue(base[key], mine[key], theirs[key], key)
    if (value !== mine[key]) changed = true
    if (value !== undefined) merged[key] = value
  }
  return changed ? merged : mine
}

/** Linked records, multi-select choices, hidden fields: what either side
 *  added is added, what either side removed is removed. */
function mergeStrings(base: string[], mine: string[], theirs: string[]): string[] {
  const kept = mine.filter((item) => theirs.includes(item) || !base.includes(item))
  const added = theirs.filter((item) => !mine.includes(item) && !base.includes(item))
  return [...kept, ...added]
}

function mergeItems(base: Item[], mine: Item[], theirs: Item[]): Item[] {
  const baseById = new Map(base.map((item) => [item.id, item]))
  const mineIds = new Set(mine.map((item) => item.id))
  const theirsById = new Map(theirs.map((item) => [item.id, item]))
  const untouched = (item: Item): boolean =>
    baseById.has(item.id) && same(baseById.get(item.id), item)

  const kept = new Map<string, Item>()
  for (const item of mine) {
    const other = theirsById.get(item.id)
    if (other) kept.set(item.id, mergeValue(baseById.get(item.id), item, other) as Item)
    else if (!untouched(item)) kept.set(item.id, item)
  }
  for (const item of theirs) {
    if (!mineIds.has(item.id) && !untouched(item)) kept.set(item.id, item)
  }

  // One side's order leads — mine if I reordered, theirs otherwise — and what
  // only the other side has goes in after whatever it followed there.
  const baseOrder = base.filter((item) => mineIds.has(item.id))
  const mineOrder = mine.filter((item) => baseById.has(item.id))
  const reordered = mineOrder.some((item, i) => item.id !== baseOrder[i].id)
  const [lead, follow] = reordered ? [mine, theirs] : [theirs, mine]

  const leadIds = new Set(lead.map((item) => item.id))
  const after = new Map<string | null, Item[]>()
  let anchor: string | null = null
  for (const { id } of follow) {
    const item = kept.get(id)
    if (!item) continue
    if (leadIds.has(id)) anchor = id
    else {
      const waiting = after.get(anchor)
      if (waiting) waiting.push(item)
      else after.set(anchor, [item])
    }
  }
  const merged = [...(after.get(null) ?? [])]
  for (const { id } of lead) {
    const item = kept.get(id)
    if (!item) continue
    merged.push(item)
    for (const follower of after.get(id) ?? []) merged.push(follower)
  }

  const unchanged = merged.length === mine.length && merged.every((item, i) => item === mine[i])
  return unchanged ? mine : merged
}
