import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { useLocation, useMatch, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import type {
  SwitchDocumentResult,
  WorkspaceAddResult,
  WorkspaceDropResult,
  WorkspaceNode,
  WorkspaceRenameResult,
  WorkspaceState,
  WorkspaceTrashResult
} from '@shared/types'
import { clearHistory } from '@/lib/history'
import { useMenuCommand, useMenuSidebar } from '@/lib/menuCommands'
import { releaseDocument } from '@/lib/saving'

const SIDEBAR_OPEN_KEY = 'crow.sidebar.open'

function readSidebarOpen(): boolean {
  try {
    const raw = localStorage.getItem(SIDEBAR_OPEN_KEY)
    return raw === null ? true : raw === 'true'
  } catch {
    return true
  }
}

function containsDocumentPath(nodes: WorkspaceNode[], targetPath: string): boolean {
  for (const node of nodes) {
    if (node.kind === 'document') {
      if (node.path === targetPath) return true
    } else if (containsDocumentPath(node.children, targetPath)) {
      return true
    }
  }
  return false
}

export interface WorkspaceContextValue {
  standalone: boolean
  sidebarOpen: boolean
  setSidebarOpen: (open: boolean) => void
  toggleSidebar: () => void
  workspace: WorkspaceState
  isInWorkspace: (path: string) => boolean
  activeDocumentPath: string | null
  switchingPath: string | null
  switchToDocument: (path: string) => Promise<SwitchDocumentResult>
  createDocumentInFolder: (folderPath: string) => Promise<SwitchDocumentResult>
  handleDroppedPaths: (paths: string[]) => Promise<WorkspaceDropResult>
  pickFolder: () => Promise<WorkspaceAddResult>
  pickDocument: () => Promise<WorkspaceAddResult>
  removeItem: (path: string) => Promise<void>
  renameItem: (path: string, newName: string) => Promise<WorkspaceRenameResult>
  trashDocument: (path: string) => Promise<WorkspaceTrashResult>
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)

export function WorkspaceProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const location = useLocation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const projectMatch = useMatch('/project/:id')
  const activeDocumentId = projectMatch?.params.id ?? null
  // The document this window holds right now. Several switches can be waiting
  // at once, and each has to let go of whichever document the one before it
  // left behind — not the one that was open when it was asked for.
  const currentDocumentId = useRef(activeDocumentId)
  // Queries of closed documents waiting to be removed from TanStack Query's
  // cache once React has unmounted their ProjectPage observer. Removing a
  // query while its useProject(id) observer is still mounted causes TanStack
  // Query to immediately refetch `projects:get` for the already-closed id.
  const pendingRemovalsRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    currentDocumentId.current = activeDocumentId
    if (pendingRemovalsRef.current.size === 0) return
    for (const id of [...pendingRemovalsRef.current]) {
      if (id === activeDocumentId) continue
      pendingRemovalsRef.current.delete(id)
      queryClient.removeQueries({ queryKey: ['project', id] })
    }
  }, [activeDocumentId, queryClient])

  const [standalone, setStandalone] = useState<boolean>(
    () => new URLSearchParams(location.search).get('standalone') === '1'
  )
  const [sidebarOpen, setSidebarOpenState] = useState<boolean>(() =>
    new URLSearchParams(location.search).get('standalone') === '1' ? false : readSidebarOpen()
  )
  const [workspace, setWorkspace] = useState<WorkspaceState>({ items: [] })
  const [activeDocumentPath, setActiveDocumentPath] = useState<string | null>(null)
  const [switchingPath, setSwitchingPath] = useState<string | null>(null)

  const setSidebarOpen = useCallback((open: boolean) => {
    if (open) setStandalone(false)
    setSidebarOpenState(open)
    try {
      localStorage.setItem(SIDEBAR_OPEN_KEY, String(open))
    } catch {
      // storage unavailable
    }
  }, [])

  const toggleSidebar = useCallback(() => {
    setStandalone(false)
    setSidebarOpenState((prev) => {
      const next = !prev
      try {
        localStorage.setItem(SIDEBAR_OPEN_KEY, String(next))
      } catch {
        // storage unavailable
      }
      return next
    })
  }, [])

  // Load workspace and stay in sync with filesystem/multi-window changes.
  useEffect(() => {
    if (standalone) return
    let alive = true
    const load = (): void => {
      void window.api.getWorkspace().then((state) => {
        if (alive) setWorkspace(state)
      })
    }
    load()
    const unsubscribe = window.api.onWorkspaceChanged(load)
    return () => {
      alive = false
      unsubscribe()
    }
  }, [standalone])

  useMenuCommand('toggleSidebar', toggleSidebar)
  useMenuSidebar(sidebarOpen)

  // Track the current window's open document path so the active item highlights.
  useEffect(() => {
    if (standalone || !activeDocumentId) {
      setActiveDocumentPath(null)
      return
    }
    let alive = true
    void window.api.getDocumentPath(activeDocumentId).then((path) => {
      if (alive) setActiveDocumentPath(path)
    })
    const unsubscribe = window.api.onDocumentPathChanged((path) => {
      if (alive) setActiveDocumentPath(path)
    })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [standalone, activeDocumentId])

  const completeSwitch = useCallback(
    (result: SwitchDocumentResult): SwitchDocumentResult => {
      if (result.status === 'switched') {
        const previousId = currentDocumentId.current
        currentDocumentId.current = result.id
        if (pendingRemovalsRef.current.delete(result.id)) {
          void queryClient.invalidateQueries({ queryKey: ['project', result.id] })
        }
        if (previousId && previousId !== result.id) {
          releaseDocument(previousId)
          clearHistory(previousId)
          pendingRemovalsRef.current.add(previousId)
        }
        setActiveDocumentPath(result.path)
        navigate(`/project/${result.id}`, { replace: true })
      }
      return result
    },
    [navigate, queryClient]
  )

  const switchToDocument = useCallback(
    async (path: string): Promise<SwitchDocumentResult> => {
      // Let any active inline cell editor commit on blur before flushing. A
      // clicked sidebar row took the focus from it already, and keeps it so the
      // arrow keys carry on from there.
      if (
        document.activeElement instanceof HTMLElement &&
        !document.activeElement.matches('[data-sidebar-item]')
      ) {
        document.activeElement.blur()
        await Promise.resolve()
      }
      setSwitchingPath(path)
      try {
        const result = await window.api.switchDocument(path)
        return completeSwitch(result)
      } finally {
        setSwitchingPath((current) => (current === path ? null : current))
      }
    },
    [completeSwitch]
  )

  const createDocumentInFolder = useCallback(
    async (folderPath: string): Promise<SwitchDocumentResult> => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur()
        await Promise.resolve()
      }
      const result = await window.api.newDocumentInFolder(folderPath)
      return completeSwitch(result)
    },
    [completeSwitch]
  )

  const handleDroppedPaths = useCallback(
    async (paths: string[]): Promise<WorkspaceDropResult> => {
      const result = await window.api.dropWorkspacePaths(paths)
      if (result.state) setWorkspace(result.state)
      if (result.added.length > 0) setSidebarOpen(true)
      return result
    },
    [setSidebarOpen]
  )

  const pickFolder = useCallback(async (): Promise<WorkspaceAddResult> => {
    const result = await window.api.pickWorkspaceFolder()
    setWorkspace(result.state)
    if (result.added.length > 0) setSidebarOpen(true)
    return result
  }, [setSidebarOpen])

  const pickDocument = useCallback(async (): Promise<WorkspaceAddResult> => {
    const result = await window.api.pickWorkspaceDocument()
    setWorkspace(result.state)
    if (result.added.length > 0) setSidebarOpen(true)
    return result
  }, [setSidebarOpen])

  const removeItem = useCallback(async (path: string): Promise<void> => {
    const state = await window.api.removeWorkspaceItem(path)
    setWorkspace(state)
  }, [])

  const renameItem = useCallback(
    async (path: string, newName: string): Promise<WorkspaceRenameResult> => {
      const result = await window.api.renameWorkspaceItem(path, newName)
      if (result.ok) setWorkspace(result.state)
      return result
    },
    []
  )

  const trashDocument = useCallback(
    async (path: string): Promise<WorkspaceTrashResult> => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur()
        await Promise.resolve()
      }
      const result = await window.api.trashWorkspaceDocument(path)
      if (result.ok) {
        setWorkspace(result.state)
        if (result.closedCurrentId) {
          if (currentDocumentId.current === result.closedCurrentId) {
            currentDocumentId.current = null
          }
          releaseDocument(result.closedCurrentId)
          clearHistory(result.closedCurrentId)
          pendingRemovalsRef.current.add(result.closedCurrentId)
          setActiveDocumentPath(null)
          navigate('/', { replace: true })
        }
      }
      return result
    },
    [navigate]
  )

  const isInWorkspace = useCallback(
    (path: string) => containsDocumentPath(workspace.items, path),
    [workspace.items]
  )

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      standalone,
      sidebarOpen,
      setSidebarOpen,
      toggleSidebar,
      workspace,
      isInWorkspace,
      activeDocumentPath,
      switchingPath,
      switchToDocument,
      createDocumentInFolder,
      handleDroppedPaths,
      pickFolder,
      pickDocument,
      removeItem,
      renameItem,
      trashDocument
    }),
    [
      standalone,
      sidebarOpen,
      setSidebarOpen,
      toggleSidebar,
      workspace,
      isInWorkspace,
      activeDocumentPath,
      switchingPath,
      switchToDocument,
      createDocumentInFolder,
      handleDroppedPaths,
      pickFolder,
      pickDocument,
      removeItem,
      renameItem,
      trashDocument
    ]
  )

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext)
  if (!ctx) throw new Error('useWorkspace must be used within WorkspaceProvider')
  return ctx
}
