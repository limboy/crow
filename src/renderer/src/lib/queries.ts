import { useCallback, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Project, Table } from '@shared/types'
import {
  historySnapshot,
  recordChange,
  redoSnapshot,
  subscribeToHistory,
  undoSnapshot
} from '@/lib/history'
import { patchTable, touchModifiedRecords } from '@/lib/ops'
import { commitProject, loadProject, saveError, subscribeToSaveErrors } from '@/lib/saving'

export function useProject(id: string) {
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: ['project', id],
    queryFn: () => loadProject(queryClient, id),
    staleTime: Infinity,
    // Disk updates arrive via `projects:changed` IPC, not window focus/network.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // A missing project fails deterministically — there's nothing a retry
    // would find that the first read didn't.
    retry: false
  })
}

/** Why the document can't be saved at the moment, or null while it can. */
export function useSaveError(id: string): string | null {
  return useSyncExternalStore(subscribeToSaveErrors, () => saveError(id))
}

export interface EditOptions {
  /** Marks this edit as a continuation of the same user action — typing in
   *  one field, dragging one slider — so a run of them undoes as a single
   *  step. See lib/history.ts. */
  coalesceKey?: string
}

export type ProjectUpdater = (
  updater: (project: Project) => Project,
  options?: EditOptions
) => void

/**
 * Applies an update to the cached project and records the pre-edit state so
 * the edit can be undone. Updates that change nothing — ops return the very
 * same project when an edit doesn't apply — are dropped here, so they neither
 * touch the disk nor leave a no-op step in the history.
 */
export function useUpdateProject(id: string): ProjectUpdater {
  const queryClient = useQueryClient()
  return useCallback(
    (updater: (project: Project) => Project, options?: EditOptions) => {
      const current = queryClient.getQueryData<Project>(['project', id])
      if (!current) return
      const updated = updater(current)
      if (updated === current) return
      recordChange(id, current, options?.coalesceKey)
      const now = new Date().toISOString()
      commitProject(queryClient, id, {
        ...touchModifiedRecords(current, updated, now),
        updatedAt: now
      })
    },
    [id, queryClient]
  )
}

/**
 * Applies a change the app makes on its own behalf rather than the user's —
 * filling in something derived, like a video's cover frame. It's saved like
 * any edit but leaves no undo step and no modification time: undoing it would
 * only have it done again, and nobody changed the record.
 */
export function useAmendProject(id: string): (updater: (project: Project) => Project) => void {
  const queryClient = useQueryClient()
  return useCallback(
    (updater: (project: Project) => Project) => {
      const current = queryClient.getQueryData<Project>(['project', id])
      if (!current) return
      const updated = updater(current)
      if (updated !== current) commitProject(queryClient, id, updated)
    },
    [id, queryClient]
  )
}

export interface ProjectHistory {
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
}

/** Undo/redo for the project as a whole — one history per project, shared by
 *  every table and view inside it, since that's the unit that gets saved. */
export function useProjectHistory(id: string): ProjectHistory {
  const queryClient = useQueryClient()
  const snapshot = useSyncExternalStore(subscribeToHistory, () => historySnapshot(id))
  const [pastCount, futureCount] = snapshot.split(':')

  const step = useCallback(
    (take: (id: string, current: Project) => Project | undefined) => {
      const current = queryClient.getQueryData<Project>(['project', id])
      if (!current) return
      const restored = take(id, current)
      if (!restored) return
      // Restored content gets a fresh timestamp because it was just changed.
      commitProject(queryClient, id, { ...restored, updatedAt: new Date().toISOString() })
    },
    [id, queryClient]
  )

  return {
    undo: useCallback(() => step(undoSnapshot), [step]),
    redo: useCallback(() => step(redoSnapshot), [step]),
    canUndo: pastCount !== '0',
    canRedo: futureCount !== '0'
  }
}

export type TableUpdater = (updater: (table: Table) => Table, options?: EditOptions) => void

/**
 * The updater every view and record editor works through: they only ever
 * touch one table, so they don't have to know they live inside a project.
 * Saving is still whole-project, via useUpdateProject.
 */
export function useUpdateTable(projectId: string, tableId: string): TableUpdater {
  const update = useUpdateProject(projectId)
  return useCallback(
    (updater: (table: Table) => Table, options?: EditOptions) =>
      update((p) => patchTable(p, tableId, updater), options),
    [update, tableId]
  )
}
