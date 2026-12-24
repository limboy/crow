import { rebaseProject, same } from '@shared/merge'
import type { Project } from '@shared/types'

/**
 * Undo/redo history, kept per project as whole-document snapshots.
 *
 * Every edit already goes through useUpdateProject, which replaces the cached
 * Project with a new one built by the pure transforms in ops.ts — so the
 * cheapest correct history is just the chain of those documents. Snapshots
 * share structure with each other (ops only copy the parts they change), so
 * keeping a stack of them costs far less than the JSON size suggests.
 *
 * History lives in module state rather than the query cache: it's per-session
 * scratch, never persisted, and shouldn't be part of what gets saved to disk.
 *
 * Changes that come from outside the window (the CLI, a sync service) aren't
 * steps in it. They're noted alongside, and a snapshot from before one is
 * brought up to date with it when it's restored — see recordOutsideChange.
 */

/** Snapshots kept per project. Older ones are dropped from the bottom. */
const LIMIT = 100

/** Consecutive edits sharing a coalesce key merge into one undo step if
 *  they land within this window — one per keystroke would otherwise make
 *  undo walk back through a typed word letter by letter. */
const COALESCE_MS = 700

interface Entry {
  project: Project
  /** Identifies what was being edited, for coalescing. See COALESCE_MS. */
  key?: string
  at: number
  /** How many outside changes the snapshot already reflects, as a position in
   *  the stack's running count of them. */
  seen: number
}

/** The project just before and just after something outside changed it. */
interface OutsideChange {
  before: Project
  after: Project
}

interface Stack {
  past: Entry[]
  future: Entry[]
  outside: OutsideChange[]
  /** Outside changes already dropped from the front of `outside`, because
   *  every snapshot left reflects them. */
  dropped: number
}

const stacks = new Map<string, Stack>()
const listeners = new Set<() => void>()

function stackFor(id: string): Stack {
  let stack = stacks.get(id)
  if (!stack) {
    stack = { past: [], future: [], outside: [], dropped: 0 }
    stacks.set(id, stack)
  }
  return stack
}

function notify(): void {
  for (const listener of listeners) listener()
}

/**
 * Records the state a project was in *before* an edit, so undo can go back to
 * it. Doing anything new drops the redo stack, as in every other editor.
 */
export function recordChange(id: string, previous: Project, coalesceKey?: string): void {
  const stack = stackFor(id)
  const top = stack.past[stack.past.length - 1]
  const now = Date.now()
  const merges =
    coalesceKey !== undefined &&
    top !== undefined &&
    top.key === coalesceKey &&
    now - top.at < COALESCE_MS

  if (merges) {
    // The existing entry already holds the pre-edit state of this run of
    // edits; only its freshness needs extending.
    top.at = now
  } else {
    stack.past.push({ project: previous, key: coalesceKey, at: now, seen: seenAll(stack) })
    if (stack.past.length > LIMIT) stack.past.shift()
  }
  if (stack.future.length > 0) stack.future = []
  notify()
}

/** Moves `current` onto the redo stack and returns the state to restore, or
 *  undefined when there's nothing left to undo. */
export function undoSnapshot(id: string, current: Project): Project | undefined {
  const stack = stackFor(id)
  return restore(stack, stack.past, stack.future, current)
}

/** The mirror of undoSnapshot: `current` goes back onto the undo stack. */
export function redoSnapshot(id: string, current: Project): Project | undefined {
  const stack = stackFor(id)
  return restore(stack, stack.future, stack.past, current)
}

function restore(
  stack: Stack,
  from: Entry[],
  to: Entry[],
  current: Project
): Project | undefined {
  let restored: Project | undefined
  while (restored === undefined) {
    const entry = from.pop()
    if (!entry) break
    const project = broughtUpToDate(stack, entry)
    // An outside change can leave a step with nothing to take back — it
    // deleted the record that was edited, say. Pressing undo should do
    // something visible, so carry on to the next one.
    if (project !== entry.project && same(project, current)) continue
    to.push({ project: current, at: Date.now(), seen: seenAll(stack) })
    restored = project
  }
  dropSeenByAll(stack)
  notify()
  return restored
}

const seenAll = (stack: Stack): number => stack.dropped + stack.outside.length

function broughtUpToDate(stack: Stack, entry: Entry): Project {
  return stack.outside
    .slice(entry.seen - stack.dropped)
    .reduce((project, { before, after }) => rebaseProject(project, before, after), entry.project)
}

/** Forgets outside changes no snapshot needs any more. */
function dropSeenByAll(stack: Stack): void {
  const oldest = Math.min(seenAll(stack), ...[...stack.past, ...stack.future].map((e) => e.seen))
  stack.outside.splice(0, oldest - stack.dropped)
  stack.dropped = oldest
}

/**
 * Notes that the project went from `before` to `after` without the user doing
 * it — an outside write picked up from the file. Undo steps from before it are
 * kept; the change is worked into them if and when they're restored, which is
 * what stops undo from throwing it away. Doing that late rather than here
 * keeps a script making hundreds of writes from costing a merge per step each.
 */
export function recordOutsideChange(id: string, before: Project, after: Project): void {
  const stack = stacks.get(id)
  if (!stack || stack.past.length + stack.future.length === 0) return
  const last = stack.outside[stack.outside.length - 1]
  // Nothing happened here in between, so the two amount to one change.
  if (last?.after === before) last.after = after
  else stack.outside.push({ before, after })
  dropSeenByAll(stack)
}

/** Drops a document's undo/redo history after the window switches away from it. */
export function clearHistory(id: string): void {
  if (!stacks.delete(id)) return
  notify()
}

export function subscribeToHistory(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** A primitive summary of a project's stacks, so useSyncExternalStore can
 *  compare it by value instead of re-rendering on every notify. */
export function historySnapshot(id: string): string {
  const stack = stacks.get(id)
  return stack ? `${stack.past.length}:${stack.future.length}` : '0:0'
}
