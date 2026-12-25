import { migrateProject } from './migrate.ts'
import type { Project, Table } from './types'

/** Checks whether merging `base`, `mine`, and `theirs` touched any relation
 *  fields or record relation values (or table/record membership) that could
 *  leave a bidirectional relation pair out of sync. */
function relationsMayNeedSync(base: Project, mine: Project, merged: Project): boolean {
  if (merged.tables.length !== base.tables.length || merged.tables.length !== mine.tables.length) {
    return true
  }
  const baseById = new Map<string, Table>()
  for (let i = 0; i < base.tables.length; i++) baseById.set(base.tables[i].id, base.tables[i])

  for (let t = 0; t < merged.tables.length; t++) {
    const table = merged.tables[t]
    const relFields = table.fields.filter((f) => f.type === 'relation')
    const baseTable = baseById.get(table.id)
    if (!baseTable) return true
    if (table.fields !== baseTable.fields) {
      if (relFields.length > 0 || baseTable.fields.some((f) => f.type === 'relation')) {
        return true
      }
    }
    if (relFields.length === 0) continue
    if (table.records === baseTable.records) continue
    if (table.records.length !== baseTable.records.length) return true
    for (let i = 0; i < table.records.length; i++) {
      const rec = table.records[i]
      const old = baseTable.records[i]
      if (rec === old) continue
      if (rec.id !== old.id) return true
      for (let f = 0; f < relFields.length; f++) {
        const fid = relFields[f].id
        if (!same(rec.values[fid], old.values[fid])) return true
      }
    }
  }
  return false
}

export function mergeProjects(base: Project, mine: Project, theirs: Project): Project {
  const merged = mergeValue(base, mine, theirs) as Project
  if (merged === mine) return mine
  // Links are stored on both ends, and the sides may have changed one each.
  // Only run full relation normalization when a relation field or link changed.
  return relationsMayNeedSync(base, mine, merged) ? migrateProject(merged) : merged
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

const itemListCache = new WeakMap<unknown[], boolean>()

/** A list whose entries can be told apart by id. Duplicate ids (a malformed
 *  file) disqualify it: merging by id would drop all but one of them. */
function isItemList(value: unknown): value is Item[] {
  if (!Array.isArray(value)) return false
  const cached = itemListCache.get(value)
  if (cached !== undefined) return cached
  const len = value.length
  const ids = new Set<string>()
  for (let i = 0; i < len; i++) {
    const item = value[i]
    if (!isBag(item) || typeof item.id !== 'string') {
      itemListCache.set(value, false)
      return false
    }
    ids.add(item.id)
  }
  const ok = ids.size === len
  itemListCache.set(value, ok)
  return ok
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function mergeValue(base: unknown, mine: unknown, theirs: unknown, key?: string): unknown {
  if (Object.is(mine, theirs) || Object.is(base, theirs)) return mine
  if (key === 'updatedAt' && typeof mine === 'string' && typeof theirs === 'string') {
    if (mine === theirs || base === theirs) return mine
    if (base === mine) return theirs
    return mine > theirs ? mine : theirs
  }
  if (isBag(mine) && isBag(theirs)) {
    return mergeBags(isBag(base) ? base : {}, mine, theirs)
  }
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    if (isItemList(mine) && isItemList(theirs)) {
      return mergeItems(isItemList(base) ? base : [], mine, theirs)
    }
    if (isStringList(mine) && isStringList(theirs)) {
      if (same(mine, theirs) || same(base, theirs)) return mine
      if (same(base, mine)) return theirs
      return mergeStrings(isStringList(base) ? base : [], mine, theirs)
    }
  }
  if (Object.is(base, mine)) return theirs
  if (same(mine, theirs) || same(base, theirs)) return mine
  if (same(base, mine)) return theirs
  return mine
}

function mergeBags(base: Bag, mine: Bag, theirs: Bag): Bag {
  const merged: Bag = {}
  let changed = false
  for (const key in mine) {
    const value = mergeValue(base[key], mine[key], theirs[key], key)
    if (value !== mine[key]) changed = true
    if (value !== undefined) merged[key] = value
  }
  for (const key in theirs) {
    if (key in mine) continue
    const value = mergeValue(base[key], undefined, theirs[key], key)
    if (value !== undefined) {
      changed = true
      merged[key] = value
    }
  }
  return changed ? merged : mine
}

/** Linked records, multi-select choices, hidden fields: what either side
 *  added is added, what either side removed is removed. */
function mergeStrings(base: string[], mine: string[], theirs: string[]): string[] {
  const baseSet = new Set(base)
  const mineSet = new Set(mine)
  const theirsSet = new Set(theirs)
  const kept = mine.filter((item) => theirsSet.has(item) || !baseSet.has(item))
  const added = theirs.filter((item) => !mineSet.has(item) && !baseSet.has(item))
  return [...kept, ...added]
}

function mergeItems(base: Item[], mine: Item[], theirs: Item[]): Item[] {
  // Fast path: same length and aligned ids across base, mine, and theirs
  // (the common case when records are edited without additions, deletions,
  // or reordering). Avoids allocating 5 O(N) Maps/Sets per merge.
  const len = mine.length
  if (len === base.length && len === theirs.length) {
    let aligned = true
    for (let i = 0; i < len; i++) {
      const id = mine[i].id
      if (base[i].id !== id || theirs[i].id !== id) {
        aligned = false
        break
      }
    }
    if (aligned) {
      let merged: Item[] | null = null
      for (let i = 0; i < len; i++) {
        const m = mine[i]
        const next = mergeValue(base[i], m, theirs[i]) as Item
        if (next !== m) {
          if (!merged) merged = mine.slice()
          merged[i] = next
        }
      }
      return merged ?? mine
    }
  }

  const baseById = new Map<string, Item>()
  for (let i = 0; i < base.length; i++) baseById.set(base[i].id, base[i])
  const mineIds = new Set<string>()
  for (let i = 0; i < mine.length; i++) mineIds.add(mine[i].id)
  const theirsById = new Map<string, Item>()
  for (let i = 0; i < theirs.length; i++) theirsById.set(theirs[i].id, theirs[i])
  const untouched = (item: Item): boolean => {
    const prev = baseById.get(item.id)
    return prev !== undefined && same(prev, item)
  }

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
