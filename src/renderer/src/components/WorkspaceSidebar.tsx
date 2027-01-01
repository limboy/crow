import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  ChevronRight,
  FileText,
  Folder,
  Plus
} from 'lucide-react'
import type { WorkspaceDocumentItem, WorkspaceNode } from '@shared/types'
import { UpdateButton } from '@/components/UpdateButton'
import { Button } from '@/components/ui/button'
import { InlineRename } from '@/components/InlineRename'
import { useWorkspace } from '@/components/WorkspaceContext'
import { isMac } from '@/lib/format'
import { showMenu, useMenuButton } from '@/lib/nativeMenu'
import { cn } from '@/lib/utils'

const WIDTH_KEY = 'crow.sidebar.width'
const COLLAPSED_KEY = 'crow.sidebar.collapsed'
const DEFAULT_WIDTH = 240
const MIN_WIDTH = 180
const MAX_WIDTH = 420
/** Dragged narrower than this, it closes. */
const CLOSE_WIDTH = 90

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
    setSidebarOpen,
    workspace,
    activeDocumentPath,
    switchingPath,
    switchToDocument,
    createDocumentInFolder,
    handleDroppedPaths,
    pickFolder,
    removeItem,
    renameItem,
    trashDocument
  } = useWorkspace()

  const [width, setWidth] = useState<number>(readWidth)
  const [resizing, setResizing] = useState(false)
  const [collapsed, setCollapsed] = useState<Set<string>>(readCollapsed)
  const [dropNotice, setDropNotice] = useState<string | null>(null)
  const [renamingPath, setRenamingPath] = useState<string | null>(null)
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

  const finishRename = async (node: WorkspaceNode, name: string | null): Promise<void> => {
    setRenamingPath(null)
    if (name === null) return
    const result = await renameItem(node.path, name)
    if (!result.ok) {
      await window.api.showConfirmDialog({
        alert: true,
        destructive: true,
        title: 'Rename Failed',
        message: `Couldn’t rename “${node.name}”.`,
        detail: result.error
      })
    } else if (node.kind === 'folder' && result.path !== node.path) {
      migrateCollapsedPath(node.path, result.path)
    }
  }

  /** The arrow keys go through the list as they do in Finder's. */
  const onListKeyDown = (e: React.KeyboardEvent<HTMLElement>): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-sidebar-item]')]
    const at = items.indexOf(e.target as HTMLElement)
    if (at === -1) return
    const item = items[at]
    const depthOf = (el: HTMLElement): number => Number(el.dataset.depth)
    const expanded = item.getAttribute('aria-expanded')
    let next: HTMLElement | undefined
    if (e.key === 'ArrowDown') next = items[at + 1]
    else if (e.key === 'ArrowUp') next = items[at - 1]
    else if (e.key === 'ArrowRight') {
      if (expanded === 'false') item.click()
      else if (expanded === 'true' && items[at + 1] && depthOf(items[at + 1]) > depthOf(item)) {
        next = items[at + 1]
      }
    } else if (e.key === 'ArrowLeft') {
      if (expanded === 'true') item.click()
      else next = items.slice(0, at).reverse().find((el) => depthOf(el) < depthOf(item))
    } else return
    e.preventDefault()
    next?.focus()
  }

  const addMenu = useMenuButton(() => [
    { label: 'New Document…', run: () => void window.api.newDocument() },
    { label: 'Open…', run: () => void window.api.openDocument() },
    '-',
    {
      label: 'Add Folder to Sidebar…',
      run: () =>
        void pickFolder().then((res) => {
          expandPaths(res.added.map((a) => a.path))
        })
    }
  ])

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
      const wanted = startWidth + moveEvent.clientX - startX
      setSidebarOpen(wanted >= CLOSE_WIDTH)
      setWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, wanted)))
    }
    const onUp = (upEvent: MouseEvent): void => {
      const wanted = startWidth + upEvent.clientX - startX
      // Dragged shut, it opens again at the width it had.
      const finalWidth =
        wanted < CLOSE_WIDTH ? startWidth : Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, wanted))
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
        className="relative flex h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
      >
      <header
        className={cn(
          'titlebar-drag flex h-12 shrink-0 items-center gap-1 px-2.5'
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
          <Button
            {...addMenu}
            variant="ghost"
            size="icon"
            title="Add"
            className="text-muted-foreground"
          >
            <Plus className="size-4" />
            <span className="sr-only">Add to workspace</span>
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2.5 pb-2.5">
        {workspace.items.length === 0 ? (
          <div className="flex flex-1 items-center justify-center px-4 text-center">
            <p className="text-xs text-pretty text-muted-foreground">
              Drop a folder of documents here to keep it at hand
            </p>
          </div>
        ) : (
          <div className="flex flex-col">
            {isMac && (
              <div className="px-2 pt-0.5 pb-1 text-[11px] font-semibold text-muted-foreground">
                Crows
              </div>
            )}
            <ul className="flex flex-col" onKeyDown={onListKeyDown}>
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
                  renamingPath={renamingPath}
                  onRename={(item) => setRenamingPath(item.path)}
                  onRenameDone={(item, name) => void finishRename(item, name)}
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
        onMouseDown={startResize}
        onDoubleClick={resetWidth}
        className="no-drag absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize"
      />
      </aside>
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
  renamingPath,
  onRename,
  onRenameDone,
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
  renamingPath: string | null
  onRename: (node: WorkspaceNode) => void
  /** With the new name, or null if it's to stay as it was. */
  onRenameDone: (node: WorkspaceNode, name: string | null) => void
  onTrashDocument: (node: WorkspaceDocumentItem) => void
  onRemoveTopLevel: (path: string) => void
}): React.JSX.Element {
  const indent = 6 + depth * 14
  const renaming = renamingPath === node.path
  const revealLabel = isMac ? 'Show in Finder' : 'Show in Folder'

  if (node.kind === 'folder') {
    const isExpanded = !collapsed.has(node.path) && !node.missing

    const onContextMenu = (e: React.MouseEvent): void => {
      e.preventDefault()
      void showMenu([
        !node.missing && { label: 'New Document…', run: () => onNewDocumentInFolder(node.path) },
        '-',
        !node.missing && { label: 'Rename', run: () => onRename(node) },
        !node.missing && {
          label: revealLabel,
          run: () => void window.api.revealWorkspaceItem(node.path)
        },
        '-',
        isTopLevel && { label: 'Remove from Sidebar', run: () => onRemoveTopLevel(node.path) }
      ])
    }

    return (
      <li>
        <div
          style={{ paddingLeft: indent }}
          title={node.missing ? `${node.displayPath} (missing)` : node.displayPath}
          onContextMenu={onContextMenu}
          className={cn(
            'group flex h-7 items-center gap-1 rounded-md pr-1 text-sm',
            node.missing && 'opacity-55'
          )}
        >
          <button
            type="button"
            data-sidebar-item
            data-depth={depth}
            aria-disabled={node.missing}
            aria-expanded={node.missing ? undefined : isExpanded}
            onClick={() => {
              if (!node.missing) onToggleFolder(node.path)
            }}
            className={cn(
              'flex h-full min-w-0 items-center gap-1.5 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
              !renaming && 'flex-1'
            )}
          >
            {node.missing ? (
              <AlertCircle className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight
                className={cn(
                  'size-3 shrink-0 stroke-[2.5] text-muted-foreground transition-transform duration-150',
                  isExpanded && 'rotate-90'
                )}
              />
            )}
            <Folder className="size-4 shrink-0 text-(--sidebar-icon)" />
            {!renaming && <span className="min-w-0 flex-1 truncate">{node.name}</span>}
          </button>
          {renaming && (
            <InlineRename
              name={node.name}
              label={`Name of folder ${node.name}`}
              className="min-w-0 flex-1"
              onDone={(name) => onRenameDone(node, name)}
            />
          )}

          {!node.missing && !renaming && (
            <button
              type="button"
              title={`New Document in “${node.name}”`}
              onClick={(e) => {
                e.stopPropagation()
                onNewDocumentInFolder(node.path)
              }}
              className="flex size-5 shrink-0 items-center justify-center rounded opacity-0 outline-none hover:bg-sidebar-accent group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <Plus className="size-3.5 text-muted-foreground" />
            </button>
          )}
        </div>

        {isExpanded && (
          <ul className="flex flex-col">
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
                  renamingPath={renamingPath}
                  onRename={onRename}
                  onRenameDone={onRenameDone}
                  onTrashDocument={onTrashDocument}
                  onRemoveTopLevel={onRemoveTopLevel}
                />
              ))
            ) : (
              <li
                style={{ paddingLeft: indent + 18 }}
                className="flex h-7 items-center text-xs text-muted-foreground"
              >
                No documents
              </li>
            )}
          </ul>
        )}
      </li>
    )
  }

  const isActive = node.path === activeDocumentPath
  const isSwitching = node.path === switchingPath

  const onContextMenu = (e: React.MouseEvent): void => {
    e.preventDefault()
    void showMenu([
      !node.missing &&
        !isActive && { label: 'Open', run: () => onSelectDocument(node.path, false) },
      !node.missing &&
        !isActive && { label: 'Open in New Window', run: () => onSelectDocument(node.path, true) },
      '-',
      !node.missing && { label: 'Rename', run: () => onRename(node) },
      !node.missing && {
        label: revealLabel,
        run: () => void window.api.revealWorkspaceItem(node.path)
      },
      '-',
      isTopLevel && { label: 'Remove from Sidebar', run: () => onRemoveTopLevel(node.path) },
      !node.missing && { label: 'Move to Trash', run: () => onTrashDocument(node) }
    ])
  }

  const icon = node.missing ? (
    <AlertCircle className="size-4 shrink-0 text-muted-foreground" />
  ) : (
    <FileText className="size-4 shrink-0 text-(--sidebar-icon)" />
  )
  // Its icon lines up with those of the folders beside it.
  const paddingLeft = indent + 18

  if (renaming) {
    return (
      <li style={{ paddingLeft }} className="flex h-7 items-center gap-1 pr-1">
        {icon}
        <InlineRename
          name={node.name}
          label={`Name of document ${node.name}`}
          className="min-w-0 flex-1"
          onDone={(name) => onRenameDone(node, name)}
        />
      </li>
    )
  }

  return (
    <li>
      <button
        type="button"
        data-sidebar-item
        data-depth={depth}
        aria-disabled={node.missing}
        aria-current={isActive ? 'true' : undefined}
        style={{ paddingLeft }}
        title={node.missing ? `${node.displayPath} (missing)` : node.displayPath}
        onClick={(e) => {
          if (node.missing) return
          onSelectDocument(node.path, e.metaKey || e.ctrlKey)
        }}
        onContextMenu={onContextMenu}
        className={cn(
          'flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
          isActive && 'bg-sidebar-accent',
          node.missing && 'opacity-55',
          isSwitching && 'opacity-70'
        )}
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">{node.name}</span>
      </button>
    </li>
  )
}
