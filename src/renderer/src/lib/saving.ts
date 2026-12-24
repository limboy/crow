import type { QueryClient } from '@tanstack/react-query'
import { mergeProjects } from '@shared/merge'
import type { Project } from '@shared/types'
import { recordOutsideChange } from '@/lib/history'

/**
 * Keeps the open document and its file in step.
 *
 * The query cache holds the project as the window shows it; `synced` is the
 * version last known to be on disk. Edits land in the cache at once and are
 * saved whole after a short debounce. Everything that talks to the disk runs
 * one at a time per document, which is what makes it possible to say, when the
 * file turns out to have been changed by someone else too, exactly what each
 * side did since they last agreed — and merge rather than pick one.
 */
interface DocumentState {
  queryClient: QueryClient
  synced?: Project
  /** The cache has edits the disk doesn't. */
  dirty: boolean
  /** The file was changed by someone else since it was last read. */
  stale: boolean
  timer?: ReturnType<typeof setTimeout>
  running?: Promise<void>
  /** Why the last save failed; cleared by the next one that doesn't. */
  error: string | null
}

const SAVE_DELAY_MS = 300
const RETRY_DELAY_MS = 5000

const documents = new Map<string, DocumentState>()
const listeners = new Set<() => void>()

function stateFor(queryClient: QueryClient, id: string): DocumentState {
  let state = documents.get(id)
  if (!state) {
    state = { queryClient, dirty: false, stale: false, error: null }
    documents.set(id, state)
  }
  return state
}

const projectKey = (id: string): string[] => ['project', id]

function cached(state: DocumentState, id: string): Project | undefined {
  return state.queryClient.getQueryData<Project>(projectKey(id))
}

/** Reads the document for the first time. */
export async function loadProject(queryClient: QueryClient, id: string): Promise<Project> {
  const project = await window.api.getProject(id)
  stateFor(queryClient, id).synced = project
  return project
}

/** Publishes a new version of the project: cached immediately (so the UI is
 *  instant), then persisted with a short debounce so rapid edits like typing
 *  in a cell collapse into one disk write. */
export function commitProject(queryClient: QueryClient, id: string, project: Project): void {
  queryClient.setQueryData(projectKey(id), project)
  const state = stateFor(queryClient, id)
  state.dirty = true
  schedule(state, id, SAVE_DELAY_MS)
}

function schedule(state: DocumentState, id: string, delay: number): void {
  clearTimeout(state.timer)
  state.timer = setTimeout(() => void sync(state, id), delay)
}

/** Brings the window and the file into agreement, saving and re-reading for as
 *  long as there's a reason to. Never rejects: a failed save is left in
 *  `error`, with its edits still marked unsaved, and tried again shortly. */
function sync(state: DocumentState, id: string): Promise<void> {
  clearTimeout(state.timer)
  state.running ??= (async () => {
    try {
      while (state.dirty || state.stale) {
        if (!(await (state.dirty ? save(state, id) : reload(state, id)))) break
      }
    } finally {
      state.running = undefined
    }
  })()
  return state.running
}

async function save(state: DocumentState, id: string): Promise<boolean> {
  const sent = cached(state, id)
  state.dirty = false
  if (!sent) return true
  state.stale = false // saving compares notes with the file anyway
  try {
    const merged = await window.api.saveProject(sent)
    if (documents.get(id) !== state) return false
    if (merged) adopt(state, id, sent, merged)
    state.synced = merged ?? sent
    setError(state, null)
    return true
  } catch (err) {
    if (documents.get(id) !== state) return false
    state.dirty = true
    setError(state, describeError(err))
    schedule(state, id, RETRY_DELAY_MS)
    return false
  }
}

async function reload(state: DocumentState, id: string): Promise<boolean> {
  state.stale = false
  try {
    const fetched = await window.api.getProject(id)
    if (documents.get(id) !== state) return false
    adopt(state, id, state.synced ?? fetched, fetched)
    state.synced = fetched
    return true
  } catch (err) {
    // Mid-replace, or unreadable for now. The window keeps what it has.
    console.warn('[saving] could not re-read the document', err)
    return false
  }
}

/** Takes in what someone else did to the document since `base`, on top of any
 *  edits made here in the meantime. Undo history is told, so that undoing back
 *  past this point doesn't throw the outside change away. */
function adopt(state: DocumentState, id: string, base: Project, theirs: Project): void {
  const current = cached(state, id)
  if (!current) return
  const next = mergeProjects(base, current, theirs)
  if (next === current) return
  state.queryClient.setQueryData(projectKey(id), next)
  recordOutsideChange(id, current, next)
}

/** Sends everything still waiting to be saved, and resolves once it has
 *  landed — with null, or with why it couldn't. The main process asks for this
 *  before a window closes, the app quits, or Save is pressed. */
export async function flushPendingSaves(): Promise<string | null> {
  let failure: string | null = null
  for (const [id, state] of documents) {
    if (!state.dirty && !state.running) continue
    // Once more if an edit slipped in just as the last save finished.
    do await sync(state, id)
    while (state.dirty && state.error === null)
    if (state.dirty) failure = state.error
  }
  return failure
}

/** Releases a document's save/retry state after the window switches to another
 *  document in-place. */
export function releaseDocument(id: string): void {
  const state = documents.get(id)
  if (!state) return
  clearTimeout(state.timer)
  const hadError = state.error !== null
  documents.delete(id)
  if (hadError) {
    for (const listener of listeners) listener()
  }
}

/** The document was changed on disk by someone else, e.g. the CLI. */
export function reloadProjects(queryClient: QueryClient): void {
  if (documents.size === 0) void queryClient.invalidateQueries()
  for (const [id, state] of documents) {
    if (!state.synced) {
      void state.queryClient.invalidateQueries({ queryKey: projectKey(id) })
      continue
    }
    state.stale = true
    void sync(state, id)
  }
}

/** Applies the document's new name (after Save As, or a rename in Finder) to
 *  the cached project — not as an edit: it isn't undoable, and the name is the
 *  file's, not something the project has to be saved for. */
export function renameCachedProject(queryClient: QueryClient, id: string, name: string): void {
  const state = stateFor(queryClient, id)
  const current = cached(state, id)
  if (current) {
    const renamed = { ...current, name }
    queryClient.setQueryData(projectKey(id), renamed)
    recordOutsideChange(id, current, renamed)
  }
  if (state.synced) state.synced = { ...state.synced, name }
}

// --- Telling the user -------------------------------------------------------

function setError(state: DocumentState, error: string | null): void {
  if (state.error === error) return
  state.error = error
  for (const listener of listeners) listener()
}

export function subscribeToSaveErrors(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function saveError(id: string): string | null {
  return documents.get(id)?.error ?? null
}

export function retrySave(id: string): void {
  const state = documents.get(id)
  if (state) void sync(state, id)
}

const REASONS: [RegExp, string][] = [
  [/\bENOSPC\b|\bEDQUOT\b/, 'The disk is full.'],
  [/\bENOENT\b/, 'The document can’t be found. It may have been deleted, or its disk ejected.'],
  [/\bEACCES\b|\bEPERM\b/, 'Crow doesn’t have permission to write to this document.'],
  [/\bEROFS\b/, 'It’s on a disk that can’t be written to.']
]

function describeError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  const known = REASONS.find(([pattern]) => pattern.test(message))
  // Electron wraps what the main process threw in a sentence of its own.
  return known ? known[1] : message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')
}
