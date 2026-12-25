import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Plus
} from 'lucide-react'
import type { ContextMenuItem, WorkspaceDocumentItem, WorkspaceNode } from '@shared/types'
import { UpdateButton } from '@/components/UpdateButton'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { useWorkspace } from '@/components/WorkspaceContext'
import { isMac } from '@/lib/format'
import { cn } from '@/lib/utils'

const WIDTH_KEY = 'crow.sidebar.width'
const COLLAPSED_KEY = 'crow.sidebar.collapsed'
const DEFAULT_WIDTH = 240
const MIN_WIDTH = 180
const MAX_WIDTH = 420

const hasFiles = (e: React.DragEvent): boolean => Array.from(e.dataTransfer.types).includes('Files')

function readWidth(): number {
  try {
    // Nothing stored reads as 0, not as a width to clamp.
    const n = Number(localStorage.getItem(WIDTH_KEY))
    return Number.isFinite(n) && n > 0 ? Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, n)) : DEFAULT_WIDTH
  } catch {
    return DEFAULT_WIDTH
  }
}

function readCollapsed(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]')
    return new Set(Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : [])
  } catch {
    return new Set()
  }
}

function saveCollapsed(set: Set<string>): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...set]))
  } catch {
    // storage unavailable
  }
}

export function WorkspaceSidebar(): React.JSX.Element | null {
  const {
    standalone,
    sidebarOpen,
    workspace,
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
  } = useWorkspace()

  const [width, setWidth] = useState<number>(readWidth)
  const [resizing, setResizing] = useState(false)
  const [collapsed, setCollapsed] = useState<Set<string>>(readCollapsed)
  const [dropNotice, setDropNotice] = useState<string | null>(null)
  const [renameTarget, setRenameTarget] = useState<{
    path: string
    name: string
    kind: 'folder' | 'document'
  } | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)
  const [renameSubmitting, setRenameSubmitting] = useState(false)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(noticeTimer.current), [])

  const showNotice = (msg: string): void => {
    clearTimeout(noticeTimer.current)
    setDropNotice(msg)
    noticeTimer.current = setTimeout(() => setDropNotice(null), 3200)
  }

  const toggleFolder = (path: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      saveCollapsed(next)
      return next
    })
  }

  const expandPaths = (paths: string[]): void => {
    setCollapsed((prev) => {
      let changed = false
      const next = new Set(prev)
      for (const path of paths) {
        if (next.delete(path)) changed = true
      }
      if (changed) saveCollapsed(next)
      return changed ? next : prev
    })
  }

  const migrateCollapsedPath = (oldPath: string, newPath: string): void => {
    setCollapsed((prev) => {
      let changed = false
      const next = new Set<string>()
      for (const p of prev) {
        if (p === oldPath) {
          next.add(newPath)
          changed = true
        } else if (p.startsWith(oldPath + '/') || p.startsWith(oldPath + '\\')) {
          next.add(newPath + p.slice(oldPath.length))
          changed = true
        } else {
          next.add(p)
        }
      }
      if (changed) saveCollapsed(next)
      return changed ? next : prev
    })
  }

  const startRename = (node: WorkspaceNode): void => {
    setRenameTarget({ path: node.path, name: node.name, kind: node.kind })
    setRenameValue(node.name)
    setRenameError(null)
    setRenameSubmitting(false)
  }

  const handleTrashDocument = async (node: WorkspaceDocumentItem): Promise<void> => {
    const confirmed = await window.api.showConfirmDialog({
      title: `Move “${node.name}” to Trash?`,
      message: `Move “${node.name}” to Trash?`,
      detail: 'You can restore it from the Trash.',
      confirmLabel: 'Move to Trash',
      cancelLabel: 'Cancel',
      destructive: true
    })
    if (!confirmed) return
    const result = await trashDocument(node.path)
    if (!result.ok) {
      await window.api.showConfirmDialog({
        alert: true,
        destructive: true,
        title: 'Move to Trash Failed',
        message: `Couldn’t move “${node.name}” to Trash.`,
        detail: result.error
      })
    }
  }

  const closeRename = (): void => {
    setRenameTarget(null)
    setRenameError(null)
    setRenameSubmitting(false)
  }

  const commitRename = async (): Promise<void> => {
    if (!renameTarget || renameSubmitting) return
    const nextName = renameValue.trim()
    if (!nextName) return
    setRenameSubmitting(true)
    setRenameError(null)
    try {
      const result = await renameItem(renameTarget.path, nextName)
      if (!result.ok) {
        setRenameError(result.error)
        return
      }
      if (renameTarget.kind === 'folder' && result.path !== renameTarget.path) {
        migrateCollapsedPath(renameTarget.path, result.path)
      }
      closeRename()
    } finally {
      setRenameSubmitting(false)
    }
  }

  const onDragOver = (e: React.DragEvent): void => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
  }

  const onDrop = (e: React.DragEvent): void => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.stopPropagation()

    const paths = window.api.getDroppedFilePaths(Array.from(e.dataTransfer.files))
    if (paths.length === 0) {
      showNotice('Could not read the dropped item path.')
      return
    }
    void handleDroppedPaths(paths).then((res) => {
      const folderPaths = res.added.filter((a) => a.kind === 'folder').map((a) => a.path)
      if (folderPaths.length > 0) expandPaths(folderPaths)
      if (res.added.length === 0 && res.opened.length === 0 && res.ignored > 0) {
        showNotice('Only folders can be added.')
      }
    })
  }

  const startResize = (e: React.MouseEvent): void => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = width
    setResizing(true)

    const onMove = (moveEvent: MouseEvent): void => {
      const next = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth + moveEvent.clientX - startX))
      setWidth(next)
    }
    const onUp = (upEvent: MouseEvent): void => {
      const finalWidth = Math.min(
        MAX_WIDTH,
        Math.max(MIN_WIDTH, startWidth + upEvent.clientX - startX)
      )
      setWidth(finalWidth)
      setResizing(false)
      try {
        localStorage.setItem(WIDTH_KEY, String(finalWidth))
      } catch {
        // storage unavailable
      }
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const resetWidth = (): void => {
    setWidth(DEFAULT_WIDTH)
    try {
      localStorage.removeItem(WIDTH_KEY)
    } catch {
      // storage unavailable
    }
  }

  if (standalone) return null

  return (
    <div
      style={{ width: sidebarOpen ? width : 0 }}
      aria-hidden={!sidebarOpen}
      inert={!sidebarOpen}
      className={cn(
        'flex h-full shrink-0 justify-end overflow-hidden',
        !resizing && 'transition-[width] duration-200 ease-out',
        !sidebarOpen && 'pointer-events-none'
      )}
    >
      <aside
        style={{ width }}
        onDragOver={onDragOver}
        onDrop={onDrop}
        className="relative flex h-full shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground select-none"
      >
      <header
        className={cn(
          'titlebar-drag flex h-12 shrink-0 items-center gap-1 border-b border-sidebar-border px-2',
          isMac && 'pl-20'
        )}
      >
        {!isMac && (
          <span
            className={cn(
              'truncate pl-9 text-xs font-semibold tracking-tight text-muted-foreground transition-opacity duration-100',
              !sidebarOpen && 'opacity-0'
            )}
          >
            Crows
          </span>
        )}
        <div
          className={cn(
            'ml-auto flex shrink-0 items-center gap-0.5 transition-opacity duration-100',
            !sidebarOpen && 'opacity-0'
          )}
        >
          {sidebarOpen && <UpdateButton />}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 text-muted-foreground"
                >
                  <Plus className="size-4" />
                  <span className="sr-only">Add to workspace</span>
                </Button>
              }
            />
            <DropdownMenuContent align="start" className="min-w-44">
              <DropdownMenuItem
                onClick={() =>
                  void pickFolder().then((res) => {
                    expandPaths(res.added.map((a) => a.path))
                  })
                }
              >
                <FolderPlus />
                Add Folder…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void pickDocument()}>
                <FilePlus />
                Add Document…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => void window.api.newDocument()}>
                <Plus />
                New Document…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-2">
        {workspace.items.length === 0 ? (
          <div className="flex flex-1 items-center justify-center px-4 text-center">
            <p className="text-xs text-muted-foreground">No items</p>
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {isMac && (
              <div className="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground/80 uppercase">
                Crows
              </div>
            )}
            <ul className="flex flex-col gap-0.5">
              {workspace.items.map((node) => (
                <WorkspaceTreeNode
                  key={`root:${node.path}`}
                  node={node}
                  nodeKey={`root:${node.path}`}
                  depth={0}
                  isTopLevel
                  collapsed={collapsed}
                  activeDocumentPath={activeDocumentPath}
                  switchingPath={switchingPath}
                  onToggleFolder={toggleFolder}
                  onSelectDocument={(path, newWindow) => {
                    if (newWindow) void window.api.openDocument(path)
                    else void switchToDocument(path)
                  }}
                  onNewDocumentInFolder={(folderPath) => {
                    expandPaths([folderPath])
                    void createDocumentInFolder(folderPath)
                  }}
                  onRename={startRename}
                  onTrashDocument={(doc) => void handleTrashDocument(doc)}
                  onRemoveTopLevel={(path) => void removeItem(path)}
                />
              ))}
            </ul>
          </div>
        )}
      </div>

      {dropNotice && (
        <div className="shrink-0 border-t border-sidebar-border px-3 py-2 text-xs text-muted-foreground">
          {dropNotice}
        </div>
      )}

      {/* Resize handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        title="Drag to resize, double-click to reset"
        onMouseDown={startResize}
        onDoubleClick={resetWidth}
        className={cn(
          'absolute top-0 right-0 bottom-0 w-1 cursor-col-resize transition-colors',
          resizing && 'bg-ring'
        )}
      />
      </aside>

      <Dialog open={renameTarget !== null} onOpenChange={(open) => !open && closeRename()}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {renameTarget?.kind === 'folder' ? 'Rename folder' : 'Rename document'}
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Input
              autoFocus
              value={renameValue}
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                setRenameValue(e.target.value)
                if (renameError) setRenameError(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) void commitRename()
              }}
            />
            {renameError && <p className="text-xs text-destructive">{renameError}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeRename} disabled={renameSubmitting}>
              Cancel
            </Button>
            <Button
              disabled={!renameValue.trim() || renameSubmitting}
              onClick={() => void commitRename()}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function WorkspaceTreeNode({
  node,
  nodeKey,
  depth,
  isTopLevel,
  collapsed,
  activeDocumentPath,
  switchingPath,
  onToggleFolder,
  onSelectDocument,
  onNewDocumentInFolder,
  onRename,
  onTrashDocument,
  onRemoveTopLevel
}: {
  node: WorkspaceNode
  nodeKey: string
  depth: number
  isTopLevel: boolean
  collapsed: Set<string>
  activeDocumentPath: string | null
  switchingPath: string | null
  onToggleFolder: (path: string) => void
  onSelectDocument: (path: string, newWindow: boolean) => void
  onNewDocumentInFolder: (folderPath: string) => void
  onRename: (node: WorkspaceNode) => void
  onTrashDocument: (node: WorkspaceDocumentItem) => void
  onRemoveTopLevel: (path: string) => void
}): React.JSX.Element {
  const indent = 6 + depth * 14
  const revealLabel = isMac ? 'Show in Finder' : 'Show in Folder'

  if (node.kind === 'folder') {
    const isExpanded = !collapsed.has(node.path) && !node.missing

    const onContextMenu = async (e: React.MouseEvent): Promise<void> => {
      e.preventDefault()
      const items: ContextMenuItem[] = []
      if (!node.missing) {
        items.push({ id: 'new', label: 'New Document…' })
        items.push({ id: 'rename', label: 'Rename' })
        items.push({ id: 'reveal', label: revealLabel })
      }
      if (isTopLevel) {
        if (items.length > 0) items.push({ id: 'sep', label: '', type: 'separator' })
        items.push({ id: 'remove', label: 'Remove from Sidebar' })
      }
      if (items.length === 0) return
      const action = await window.api.showContextMenu(items)
      if (action === 'new') onNewDocumentInFolder(node.path)
      else if (action === 'rename') onRename(node)
      else if (action === 'reveal') void window.api.revealWorkspaceItem(node.path)
      else if (action === 'remove') onRemoveTopLevel(node.path)
    }

    return (
      <li>
        <div
          style={{ paddingLeft: indent }}
          title={node.missing ? `${node.displayPath} (missing)` : node.displayPath}
          onContextMenu={(e) => void onContextMenu(e)}
          className={cn(
            'group flex h-7 items-center gap-1 rounded-md pr-1 text-[13px] transition-colors hover:bg-sidebar-accent/70',
            node.missing && 'opacity-55'
          )}
        >
          <button
            type="button"
            aria-disabled={node.missing}
            onClick={() => {
              if (!node.missing) onToggleFolder(node.path)
            }}
            className="flex min-w-0 flex-1 cursor-default items-center gap-1.5 py-1 text-left"
          >
            {node.missing ? (
              <AlertCircle className="size-3.5 shrink-0 text-muted-foreground" />
            ) : isExpanded ? (
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            {isExpanded ? (
              <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <Folder className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0 flex-1 truncate font-medium">{node.name}</span>
          </button>

          {!node.missing && (
            <button
              type="button"
              title={`New document in ${node.name}`}
              onClick={(e) => {
                e.stopPropagation()
                onNewDocumentInFolder(node.path)
              }}
              className="flex size-5 shrink-0 items-center justify-center rounded opacity-0 transition-opacity hover:bg-sidebar-accent group-hover:opacity-100 focus-visible:opacity-100"
            >
              <Plus className="size-3.5 text-muted-foreground" />
            </button>
          )}
        </div>

        {isExpanded && (
          <ul className="mt-0.5 flex flex-col gap-0.5">
            {node.children.length > 0 ? (
              node.children.map((child) => (
                <WorkspaceTreeNode
                  key={`${nodeKey}/${child.path}`}
                  node={child}
                  nodeKey={`${nodeKey}/${child.path}`}
                  depth={depth + 1}
                  isTopLevel={false}
                  collapsed={collapsed}
                  activeDocumentPath={activeDocumentPath}
                  switchingPath={switchingPath}
                  onToggleFolder={onToggleFolder}
                  onSelectDocument={onSelectDocument}
                  onNewDocumentInFolder={onNewDocumentInFolder}
                  onRename={onRename}
                  onTrashDocument={onTrashDocument}
                  onRemoveTopLevel={onRemoveTopLevel}
                />
              ))
            ) : (
              <li
                style={{ paddingLeft: indent + 24 }}
                className="py-1 text-xs text-muted-foreground/70"
              >
                No .crow files
              </li>
            )}
          </ul>
        )}
      </li>
    )
  }

  const isActive = node.path === activeDocumentPath
  const isSwitching = node.path === switchingPath

  const onContextMenu = async (e: React.MouseEvent): Promise<void> => {
    e.preventDefault()
    const items: ContextMenuItem[] = []
    if (!node.missing) {
      if (!isActive) {
        items.push({ id: 'open', label: 'Open' })
        items.push({ id: 'openNewWindow', label: 'Open in New Window' })
      }
      items.push({ id: 'rename', label: 'Rename' })
      items.push({ id: 'reveal', label: revealLabel })
    }
    if (isTopLevel) {
      if (items.length > 0) items.push({ id: 'sep', label: '', type: 'separator' })
      items.push({ id: 'remove', label: 'Remove from Sidebar' })
    }
    if (!node.missing) {
      if (items.length > 0 && !isTopLevel) {
        items.push({ id: 'sep-trash', label: '', type: 'separator' })
      }
      items.push({ id: 'trash', label: 'Move to Trash', danger: true })
    }
    if (items.length === 0) return
    const action = await window.api.showContextMenu(items)
    if (action === 'open') onSelectDocument(node.path, false)
    else if (action === 'openNewWindow') onSelectDocument(node.path, true)
    else if (action === 'rename') onRename(node)
    else if (action === 'reveal') void window.api.revealWorkspaceItem(node.path)
    else if (action === 'remove') onRemoveTopLevel(node.path)
    else if (action === 'trash') onTrashDocument(node)
  }

  return (
    <li>
      <button
        type="button"
        aria-disabled={node.missing}
        style={{ paddingLeft: indent + (depth === 0 ? 4 : 18) }}
        title={node.missing ? `${node.displayPath} (missing)` : node.displayPath}
        onClick={(e) => {
          if (node.missing) return
          onSelectDocument(node.path, e.metaKey || e.ctrlKey)
        }}
        onContextMenu={(e) => void onContextMenu(e)}
        className={cn(
          'flex h-7 w-full cursor-default items-center gap-1.5 rounded-md pr-2 text-left text-[13px] transition-colors',
          isActive
            ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
            : 'hover:bg-sidebar-accent/70',
          node.missing && 'opacity-55',
          isSwitching && 'opacity-70'
        )}
      >
        {node.missing ? (
          <AlertCircle className="size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <FileText
            className={cn(
              'size-3.5 shrink-0',
              isActive ? 'text-sidebar-accent-foreground' : 'text-muted-foreground'
            )}
          />
        )}
        <span className="min-w-0 flex-1 truncate">{node.name}</span>
      </button>
    </li>
  )
}
