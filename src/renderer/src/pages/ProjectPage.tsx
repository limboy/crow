import { useCallback, useEffect, useMemo, useState, type Ref } from 'react'
import { useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  CalendarDays,
  ChartColumn,
  ChevronDown,
  GalleryVertical,
  Plus,
  Redo2,
  SquareKanban,
  Table2,
  TriangleAlert,
  Undo2,
  type LucideIcon
} from 'lucide-react'
import type { Project, Table, View, ViewType } from '@shared/types'
import { Button } from '@/components/ui/button'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { InlineRename } from '@/components/InlineRename'
import { PageHeader } from '@/components/PageHeader'
import { ProjectCommandPalette } from '@/components/ProjectSearchDialogs'
import { RecordDialog } from '@/components/RecordDialog'
import { ViewToolsSlot } from '@/components/toolbar/ViewTools'
import { TableView } from '@/views/TableView'
import { KanbanView } from '@/views/KanbanView'
import { GalleryView } from '@/views/GalleryView'
import { CalendarView } from '@/views/CalendarView'
import { DashboardView } from '@/views/DashboardView'
import { orderedFields, shownTables } from '@/lib/fields'
import * as ops from '@/lib/ops'
import { detectDelimiter, parseDelimited, serializeDelimited } from '@/lib/csv'
import { csvRows, tableFromCsv } from '@/lib/csvTable'
import { applyFilters, applySorts } from '@/lib/derive'
import {
  ProjectTablesContext,
  RecordActionsContext,
  useProjectTables,
  type RecordRef
} from '@/lib/relations'
import {
  useAmendProject,
  useProject,
  useProjectHistory,
  useSaveError,
  useUpdateProject,
  useUpdateTable,
  type ProjectHistory,
  type ProjectUpdater,
  type TableUpdater
} from '@/lib/queries'
import { renameCachedProject, retrySave } from '@/lib/saving'
import { isMac } from '@/lib/format'
import { useMenuCommand, useMenuViews } from '@/lib/menuCommands'
import { showMenu, useMenuButton, type MenuEntry } from '@/lib/nativeMenu'
import { useToday } from '@/lib/today'
import { useRevealActive } from '@/lib/useRevealActive'
import { useVideoPosterBackfill } from '@/lib/videoPoster'
import { cn, isTextEntry } from '@/lib/utils'

export const VIEW_ICONS: Record<ViewType, LucideIcon> = {
  table: Table2,
  kanban: SquareKanban,
  gallery: GalleryVertical,
  calendar: CalendarDays,
  dashboard: ChartColumn
}

/** View types a table can add, in the order the menu offers them. */
const VIEW_TYPE_LABELS: { type: ViewType; label: string }[] = [
  { type: 'table', label: 'Table' },
  { type: 'kanban', label: 'Kanban' },
  { type: 'gallery', label: 'Gallery' },
  { type: 'calendar', label: 'Calendar' },
  { type: 'dashboard', label: 'Dashboard' }
]

/** The same one every time, so that it isn't taken for a change. */
const NO_VIEWS: View[] = []

export interface ViewProps {
  projectId: string
  table: Table
  view: View
  update: TableUpdater
  /** Opens the record to be read, or with `editing`, to be filled in. */
  onOpenRecord: (recordId: string, editing?: boolean) => void
}

export default function ProjectPage(): React.JSX.Element {
  const { id = '' } = useParams()
  return <ProjectPageContent key={id} id={id} />
}

function ProjectPageContent({ id }: { id: string }): React.JSX.Element {
  const queryClient = useQueryClient()
  const { data: project, isLoading } = useProject(id)
  const updateProject = useUpdateProject(id)
  const history = useProjectHistory(id)
  useUndoRedo(history)
  // Videos the CLI added come without a cover; the app is what can decode one.
  const amendProject = useAmendProject(id)
  useVideoPosterBackfill(id, project, amendProject)

  const [activeTableId, setActiveTableId] = useState<string>()
  // Remembered per table, so switching tables and coming back lands on the
  // view you left rather than resetting to the first one.
  const [activeViewIds, setActiveViewIds] = useState<Record<string, string>>({})
  // The record in the panel is the last of these; the ones before it are what
  // it was opened through, by following links, and what Back returns to.
  const [openRecords, setOpenRecords] = useState<RecordRef[]>([])
  // Whether the panel is editing. Records open for reading unless what opened
  // them says otherwise, as adding one does.
  const [recordEditing, setRecordEditing] = useState(false)
  const openRecord = useCallback(
    (ref: RecordRef) => setOpenRecords((prev) => [...prev, ref]),
    []
  )
  const recordActions = useMemo(
    () => ({ openRecord, updateProject }),
    [openRecord, updateProject]
  )
  const [toolsSlot, setToolsSlot] = useState<HTMLElement | null>(null)
  const { commandOpen, setCommandOpen } = useCommandShortcut()
  useMenuCommand('search', () => setCommandOpen(true))

  // The document is named after its file, so Save As renames it.
  useEffect(
    () => window.api.onDocumentRenamed((name) => renameCachedProject(queryClient, id, name)),
    [queryClient, id]
  )

  // A table/view id left over from another project (or one deleted elsewhere)
  // simply falls back to the first, so the page always has something to show.
  // Lookups, rollups and formulas are worked out here, once for every view.
  // What gets edited is still the project underneath.
  const today = useToday()
  const stored = project?.tables
  const tables = useMemo(() => shownTables(stored ?? [], today), [stored, today])
  const activeTable = tables.find((t) => t.id === activeTableId) ?? tables[0]
  const activeView =
    activeTable?.views.find((v) => v.id === activeViewIds[activeTable.id]) ?? activeTable?.views[0]
  const update = useUpdateTable(id, activeTable?.id ?? '')

  const stepTable = (by: 1 | -1) => (): void => {
    const at = tables.findIndex((t) => t.id === activeTable?.id)
    setActiveTableId(tables[(at + by + tables.length) % tables.length]?.id)
  }
  useMenuCommand('nextTable', tables.length > 1 ? stepTable(1) : undefined)
  useMenuCommand('previousTable', tables.length > 1 ? stepTable(-1) : undefined)
  const activeTableRef = activeTable?.id ?? ''
  const openFromView = useCallback(
    (recordId: string, editing = false) => {
      setOpenRecords([{ tableId: activeTableRef, recordId }])
      setRecordEditing(editing)
    },
    [activeTableRef]
  )

  // Records deleted since — here, by undo, or outside — drop out of the trail.
  const trail = openRecords.filter((ref) =>
    tables.find((t) => t.id === ref.tableId)?.records.some((r) => r.id === ref.recordId)
  )
  const shown = trail.at(-1)
  const recordTable = tables.find((t) => t.id === shown?.tableId) ?? activeTable
  const updateRecordTable = useUpdateTable(id, recordTable?.id ?? '')

  const selectView = (viewId: string): void =>
    setActiveViewIds((prev) => (activeTable ? { ...prev, [activeTable.id]: viewId } : prev))
  const selectTableView = (tableId: string, viewId: string): void => {
    setActiveTableId(tableId)
    setActiveViewIds((prev) => ({ ...prev, [tableId]: viewId }))
  }

  useMenuViews(activeTable?.views ?? NO_VIEWS, activeView?.id, selectView)

  if (isLoading) return <div className="h-full" />
  if (!project) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <p className="text-sm text-muted-foreground">This document couldn't be read.</p>
      </div>
    )
  }

  return (
    // Relation cells resolve the records they link to through this — it's the
    // one thing in a view that has to see past its own table.
    <ProjectTablesContext.Provider value={tables}>
      <RecordActionsContext.Provider value={recordActions}>
        <div className="flex h-full flex-col">
          <PageHeader>
            <DocumentTitle name={project.name} />
            <TableTabs
              project={project}
              activeTableId={activeTable?.id}
              onSelect={setActiveTableId}
              update={updateProject}
            />
            <div className="flex-1" />
            <HistoryButtons history={history} />
          </PageHeader>

          <SaveErrorBanner projectId={id} />

          {activeTable && (
            <ViewTabs
              table={activeTable}
              activeViewId={activeView?.id}
              onSelect={selectView}
              update={update}
              toolsRef={setToolsSlot}
            />
          )}

          <div className="min-h-0 flex-1">
            <ViewToolsSlot.Provider value={toolsSlot}>
              <ErrorBoundary key={activeView?.id} message="This view couldn’t be shown.">
                {activeTable && activeView?.type === 'table' && (
                  <TableView
                    projectId={project.id}
                    table={activeTable}
                    view={activeView}
                    update={update}
                    onOpenRecord={openFromView}
                  />
                )}
                {activeTable && activeView?.type === 'kanban' && (
                  <KanbanView
                    table={activeTable}
                    view={activeView}
                    update={update}
                    onOpenRecord={openFromView}
                  />
                )}
                {activeTable && activeView?.type === 'gallery' && (
                  <GalleryView
                    table={activeTable}
                    view={activeView}
                    update={update}
                    onOpenRecord={openFromView}
                  />
                )}
                {activeTable && activeView?.type === 'calendar' && (
                  <CalendarView
                    table={activeTable}
                    view={activeView}
                    update={update}
                    onOpenRecord={openFromView}
                  />
                )}
                {activeTable && activeView?.type === 'dashboard' && (
                  <DashboardView
                    key={activeView.id}
                    table={activeTable}
                    view={activeView}
                    update={update}
                    onOpenRecord={openFromView}
                  />
                )}
              </ErrorBoundary>
            </ViewToolsSlot.Provider>
          </div>

          {recordTable && (
            <RecordDialog
              projectId={project.id}
              table={recordTable}
              view={recordTable === activeTable ? activeView : undefined}
              recordId={shown?.recordId ?? null}
              editing={recordEditing}
              onEditingChange={setRecordEditing}
              showTable={trail.length > 1 || recordTable !== activeTable}
              onBack={trail.length > 1 ? () => setOpenRecords(trail.slice(0, -1)) : undefined}
              onClose={() => {
                setOpenRecords([])
                setRecordEditing(false)
              }}
              update={updateRecordTable}
            />
          )}

          <ProjectCommandPalette
            open={commandOpen}
            onOpenChange={setCommandOpen}
            name={project.name}
            tables={tables}
            activeTableId={activeTable?.id}
            activeViewId={activeView?.id}
            onSelectTable={setActiveTableId}
            onSelectView={selectTableView}
            onOpenRecord={(tableId, recordId) => {
              setOpenRecords([{ tableId, recordId }])
              setRecordEditing(false)
            }}
          />
        </div>
      </RecordActionsContext.Provider>
    </ProjectTablesContext.Provider>
  )
}

/** Shown for as long as edits can't be written to the document. They're kept
 *  and retried in the background, but nobody should find that out on closing. */
function SaveErrorBanner({ projectId }: { projectId: string }): React.JSX.Element | null {
  const error = useSaveError(projectId)
  if (error === null) return null
  return (
    <div
      role="alert"
      className="flex shrink-0 items-center gap-2 border-b border-destructive/30 bg-destructive/10 px-3 py-1.5 text-sm"
    >
      <TriangleAlert className="size-4 shrink-0 text-destructive" />
      <span className="min-w-0 flex-1">
        <span className="font-medium">Your latest changes aren’t saved.</span> {error}
      </span>
      <Button variant="outline" size="sm" className="h-7" onClick={() => retrySave(projectId)}>
        Try Again
      </Button>
    </div>
  )
}

/** Cmd/Ctrl+K opens navigation; each searchable view owns Cmd/Ctrl+F. */
function useCommandShortcut(): {
  commandOpen: boolean
  setCommandOpen: (open: boolean) => void
} {
  const [commandOpen, setCommandOpen] = useState(false)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.isComposing ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== 'k'
      ) {
        return
      }
      event.preventDefault()
      setCommandOpen(true)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  return { commandOpen, setCommandOpen }
}

/** The window's title. As in any document window, ⌘-click or right-click shows
 *  the folders the document is in. */
function DocumentTitle({ name }: { name: string }): React.JSX.Element {
  return (
    <span
      title={name}
      className="no-drag mr-2.5 max-w-64 shrink-0 truncate text-sm font-semibold"
      onClick={(e) => {
        if (e.metaKey) void window.api.showDocumentPathMenu()
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        void window.api.showDocumentPathMenu()
      }}
    >
      {name}
    </span>
  )
}

/** ⌘Z / ⇧⌘Z, plus Ctrl+Y where that's the convention, and the Edit menu. Bound
 *  on the document rather than a container so it works no matter which view is
 *  up. */
function useUndoRedo({ undo, redo }: ProjectHistory): void {
  // Chosen from the menu while typing, they're about the text.
  const unlessTyping = (command: 'undo' | 'redo', run: () => void) => (): void => {
    if (isTextEntry(document.activeElement)) document.execCommand(command)
    else run()
  }
  useMenuCommand('undo', unlessTyping('undo', undo))
  useMenuCommand('redo', unlessTyping('redo', redo))

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      // Mid-composition (Pinyin, Kana, …) the keystroke belongs to the IME.
      if (e.isComposing || !(e.metaKey || e.ctrlKey) || e.altKey) return
      const key = e.key.toLowerCase()
      const isUndo = key === 'z' && !e.shiftKey
      const isRedo = key === 'z' ? e.shiftKey : key === 'y' && !isMac
      if (!isUndo && !isRedo) return
      if (isTextEntry(e.target)) return
      e.preventDefault()
      if (isRedo) redo()
      else undo()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [undo, redo])
}

function HistoryButtons({ history }: { history: ProjectHistory }): React.JSX.Element {
  const undoKeys = isMac ? '⌘Z' : 'Ctrl+Z'
  const redoKeys = isMac ? '⇧⌘Z' : 'Ctrl+Y'
  return (
    <div className="flex shrink-0 items-center">
      <Button
        variant="ghost"
        size="icon"
        className="size-7 text-muted-foreground"
        title={`Undo (${undoKeys})`}
        disabled={!history.canUndo}
        onClick={history.undo}
      >
        <Undo2 />
        <span className="sr-only">Undo</span>
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-7 text-muted-foreground"
        title={`Redo (${redoKeys})`}
        disabled={!history.canRedo}
        onClick={history.redo}
      >
        <Redo2 />
        <span className="sr-only">Redo</span>
      </Button>
    </div>
  )
}

/** One tab in a strip: a table in the title bar, or a view under it. The table
 *  is filled in and the view underlined, so that the two don't read as one. */
function Tab({
  name,
  kind,
  icon: Icon,
  active,
  onSelect,
  onRename,
  menu
}: {
  name: string
  kind: 'table' | 'view'
  icon?: LucideIcon
  active: boolean
  onSelect: () => void
  onRename: (name: string) => void
  /** What its menu offers after Rename, from its arrow or a right-click. */
  menu: MenuEntry[]
}): React.JSX.Element {
  const [renaming, setRenaming] = useState(false)
  const entries: MenuEntry[] = [{ label: 'Rename', run: () => setRenaming(true) }, ...menu]
  const menuButton = useMenuButton(() => entries)

  if (renaming) {
    return (
      <div data-active={active} className="flex h-7 shrink-0 items-center gap-1 px-1">
        {Icon && <Icon className="size-3.5" />}
        <InlineRename
          name={name}
          label={`Name of ${kind} ${name}`}
          onDone={(next) => {
            setRenaming(false)
            if (next !== null) onRename(next)
          }}
        />
      </div>
    )
  }

  return (
    <div
      data-active={active}
      onContextMenu={(e) => {
        e.preventDefault()
        onSelect()
        void showMenu(entries)
      }}
      className={cn(
        'flex shrink-0 items-center text-sm',
        active ? 'font-medium' : 'text-muted-foreground hover:text-foreground',
        kind === 'table' && 'h-7 rounded-md',
        kind === 'table' && (active ? 'bg-foreground/8' : 'hover:bg-foreground/4'),
        kind === 'view' &&
          'relative h-full after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full',
        kind === 'view' && active && 'after:bg-foreground'
      )}
    >
      <button
        className={cn(
          'flex h-7 items-center gap-1.5 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
          kind === 'table' ? 'px-2.5' : 'px-2',
          active && 'pr-1'
        )}
        aria-current={active ? 'true' : undefined}
        onClick={onSelect}
        onDoubleClick={() => setRenaming(true)}
      >
        {Icon && <Icon className="size-3.5" />}
        {name}
      </button>
      {active && (
        <button
          {...menuButton}
          aria-label={`${name} ${kind} menu`}
          className="flex h-7 items-center rounded-r-md pr-2 pl-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:text-foreground"
        >
          <ChevronDown className="size-3" />
        </button>
      )}
    </div>
  )
}

function TableTabs({
  project,
  activeTableId,
  onSelect,
  update
}: {
  project: Project
  activeTableId?: string
  onSelect: (tableId: string) => void
  update: ProjectUpdater
}): React.JSX.Element {
  const stripRef = useRevealActive(activeTableId)

  const addTable = (): void =>
    update((p) => {
      const next = ops.addTable(p)
      onSelect(next.tables[next.tables.length - 1].id)
      return next
    })

  const duplicateTable = (table: Table): void =>
    update((p) => {
      const next = ops.duplicateTable(p, table.id)
      const copy = next.tables[next.tables.findIndex((t) => t.id === table.id) + 1]
      if (copy) onSelect(copy.id)
      return next
    })

  /** Keeps two imports of the same file from producing two identical tabs. */
  const availableTableName = (base: string): string => {
    const taken = new Set(project.tables.map((t) => t.name))
    let name = base
    for (let n = 2; taken.has(name); n++) name = `${base} ${n}`
    return name
  }

  const importCsv = async (): Promise<void> => {
    const file = await window.api.importCsv()
    // Null covers both a cancelled picker and a file the main process already
    // reported on, so there's nothing left to say here.
    if (!file) return
    const grid = parseDelimited(file.text, detectDelimiter(file.text))
    const imported = tableFromCsv(availableTableName(file.name.trim() || 'Imported'), grid)
    if (!imported) return
    update((p) => ops.insertTable(p, imported))
    onSelect(imported.id)
  }

  useMenuCommand('newTable', addTable)
  useMenuCommand('importCsv', () => void importCsv())

  const confirmDeleteTable = async (table: Table): Promise<void> => {
    const confirmed = await window.api.showConfirmDialog({
      title: `Delete “${table.name}”?`,
      message: `Delete “${table.name}”?`,
      detail: `This deletes the table, its fields and views, and all ${table.records.length} of its records. You can undo this until the document is closed.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      destructive: true
    })
    if (!confirmed) return
    const remaining = project.tables.filter((t) => t.id !== table.id)
    if (remaining[0]) onSelect(remaining[0].id)
    update((p) => ops.deleteTable(p, table.id))
  }

  return (
    <div className="flex min-w-0 items-center gap-0.5">
      {/* Padded so that scrolling doesn't cut off a tab's focus outline. */}
      <div
        ref={stripRef}
        className="no-scrollbar fade-edges -m-1 flex min-w-0 scroll-px-1 items-center gap-0.5 overflow-x-auto p-1"
      >
        {project.tables.map((table) => (
          <Tab
            key={table.id}
            name={table.name}
            kind="table"
            active={table.id === activeTableId}
            onSelect={() => onSelect(table.id)}
            onRename={(name) => update((p) => ops.renameTable(p, table.id, name))}
            menu={[
              { label: 'Duplicate', run: () => duplicateTable(table) },
              '-',
              { label: 'Import CSV…', run: () => void importCsv() },
              '-',
              // A project always keeps at least one table.
              project.tables.length > 1 && {
                label: 'Delete…',
                run: () => void confirmDeleteTable(table)
              }
            ]}
          />
        ))}
      </div>

      <Button
        variant="ghost"
        size="icon"
        className="text-muted-foreground"
        title={`New Table (${isMac ? '⇧⌘N' : 'Ctrl+Shift+N'})`}
        onClick={addTable}
      >
        <Plus />
        <span className="sr-only">New Table</span>
      </Button>
    </div>
  )
}

function ViewTabs({
  table,
  activeViewId,
  onSelect,
  update,
  toolsRef
}: {
  table: Table
  activeViewId?: string
  onSelect: (viewId: string) => void
  update: TableUpdater
  /** Where the view being shown puts its tools. */
  toolsRef: Ref<HTMLDivElement>
}): React.JSX.Element {
  const stripRef = useRevealActive(activeViewId)
  // Relation columns export as the labels of the records they link to, which
  // live in a sibling table.
  const tables = useProjectTables()

  // The first view is the table's default/primary view and can't be
  // deleted, mirroring how Airtable/Notion-style tools protect it.
  const defaultViewId = table.views[0]?.id

  /**
   * Exports what the view shows, not the raw table: its filters and sorts
   * applied, its hidden fields left out. Every view type keeps those three
   * settings, so a Kanban or Gallery exports as sensibly as a grid does.
   */
  const exportCsv = async (view: View): Promise<void> => {
    const ordered =
      view.type === 'dashboard'
        ? table.fields
        : orderedFields(table.fields, view.config.fieldOrder)
    const fields = ordered.filter((f) => !view.config.hiddenFieldIds.includes(f.id))
    const records = applySorts(
      applyFilters(
        table.records,
        view.config.filters,
        table.fields,
        view.config.filterMatch,
        undefined,
        tables
      ),
      view.config.sorts,
      table.fields,
      tables
    )
    const name = view.id === defaultViewId ? table.name : `${table.name} - ${view.name}`
    await window.api.exportCsv(name, serializeDelimited(csvRows(fields, records, tables), ','))
  }

  const activeView = table.views.find((view) => view.id === activeViewId)
  useMenuCommand('exportCsv', activeView && (() => void exportCsv(activeView)))

  const confirmDeleteView = async (view: View): Promise<void> => {
    const confirmed = await window.api.showConfirmDialog({
      title: `Delete “${view.name}”?`,
      message: `Delete “${view.name}”?`,
      detail: 'This removes the view and its filters, sorts, and layout. Records aren’t affected.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      destructive: true
    })
    if (confirmed) update((t) => ops.deleteView(t, view.id))
  }

  const addMenu = useMenuButton(() =>
    VIEW_TYPE_LABELS.map(({ type, label }) => ({
      label,
      run: () =>
        update((t) => {
          const next = ops.addView(t, type)
          onSelect(next.views[next.views.length - 1].id)
          return next
        })
    }))
  )

  return (
    <div
      onContextMenu={(e) => e.preventDefault()}
      className="flex h-10 shrink-0 items-center gap-0.5 border-b px-3"
    >
      {/* Padded so that scrolling doesn't cut off a tab's focus outline, and a
          pixel taller than the row, to lay the underline over its border. */}
      <div
        ref={stripRef}
        className="no-scrollbar fade-edges -mx-1 -mb-px flex h-10 min-w-24 shrink-[99999] scroll-px-1 items-center gap-0.5 self-start overflow-x-auto px-1"
      >
        {table.views.map((view) => (
          <Tab
            key={view.id}
            name={view.name}
            kind="view"
            icon={VIEW_ICONS[view.type]}
            active={view.id === activeViewId}
            onSelect={() => onSelect(view.id)}
            onRename={(name) => update((t) => ops.renameView(t, view.id, name))}
            menu={[
              '-',
              { label: 'Export as CSV…', run: () => void exportCsv(view) },
              '-',
              view.id !== defaultViewId && {
                label: 'Delete…',
                run: () => void confirmDeleteView(view)
              }
            ]}
          />
        ))}
      </div>

      <Button
        {...addMenu}
        variant="ghost"
        size="icon"
        className="text-muted-foreground"
        title="New View"
      >
        <Plus />
        <span className="sr-only">New View</span>
      </Button>

      {/* When there isn't room for everything, the tabs give way first, and only
          then do the tools scroll. */}
      <div
        ref={toolsRef}
        className="no-scrollbar fade-edges -mr-1 ml-auto flex h-full min-w-0 scroll-px-1 items-center gap-0.5 overflow-x-auto pr-1 pl-4"
      />
    </div>
  )
}
