import { useDeferredValue, useMemo, useState } from 'react'
import {
  CalendarDays,
  ChartColumn,
  FileText,
  GalleryVertical,
  SquareKanban,
  Table2,
  type LucideIcon
} from 'lucide-react'
import type { Table, ViewType } from '@shared/types'
import { searchRecords } from '@/lib/recordSearch'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut
} from '@/components/ui/command'

const VIEW_ICONS: Record<ViewType, LucideIcon> = {
  table: Table2,
  kanban: SquareKanban,
  gallery: GalleryVertical,
  calendar: CalendarDays,
  dashboard: ChartColumn
}

/** Few enough to look through; past that, a longer query is quicker. */
const MAX_RECORDS = 30

export function ProjectCommandPalette({
  open,
  onOpenChange,
  name,
  tables,
  activeTableId,
  activeViewId,
  onSelectTable,
  onSelectView,
  onOpenRecord
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The document's. */
  name: string
  tables: Table[]
  activeTableId?: string
  activeViewId?: string
  onSelectTable: (tableId: string) => void
  onSelectView: (tableId: string, viewId: string) => void
  onOpenRecord: (tableId: string, recordId: string) => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  // Looking through every record takes long enough to be felt while typing, so
  // the box keeps up with the keys and the results follow.
  const searched = useDeferredValue(open ? query : '')
  const records = useMemo(
    () => searchRecords(tables, searched, MAX_RECORDS),
    [tables, searched]
  )

  const changeOpen = (next: boolean): void => {
    if (!next) setQuery('')
    onOpenChange(next)
  }
  const select = (action: () => void): void => {
    changeOpen(false)
    action()
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={changeOpen}
      title="Search this document"
      description="Find a table, view or record in this document."
      className="sm:max-w-lg"
    >
      <Command>
        <CommandInput
          autoFocus
          placeholder="Search tables, views and records…"
          value={query}
          onValueChange={setQuery}
        />
        <CommandList>
          {records.length === 0 && <CommandEmpty>Nothing found.</CommandEmpty>}

          <CommandGroup heading={`Tables in ${name}`}>
            {tables.map((table) => (
              <CommandItem
                key={table.id}
                value={`table:${table.id}`}
                keywords={[table.name, name]}
                data-checked={table.id === activeTableId}
                onSelect={() => select(() => onSelectTable(table.id))}
              >
                <Table2 />
                <span className="truncate">{table.name}</span>
                <CommandShortcut>{name}</CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>

          <CommandGroup heading={`Views in ${name}`}>
            {tables.flatMap((table) =>
              table.views.map((view) => {
                const Icon = VIEW_ICONS[view.type]
                return (
                  <CommandItem
                    key={`${table.id}:${view.id}`}
                    value={`view:${table.id}:${view.id}`}
                    keywords={[view.name, table.name, name]}
                    data-checked={table.id === activeTableId && view.id === activeViewId}
                    onSelect={() => select(() => onSelectView(table.id, view.id))}
                  >
                    <Icon />
                    <span className="truncate">{view.name}</span>
                    <CommandShortcut>{table.name}</CommandShortcut>
                  </CommandItem>
                )
              })
            )}
          </CommandGroup>

          {/* Already matched, on more than cmdk could see, so it's told to
              leave these in rather than filter them itself. */}
          {records.length > 0 && (
            <CommandGroup heading="Records" forceMount>
              {records.map((hit) => (
                <CommandItem
                  key={`${hit.tableId}:${hit.recordId}`}
                  forceMount
                  value={`record:${hit.tableId}:${hit.recordId}`}
                  onSelect={() => select(() => onOpenRecord(hit.tableId, hit.recordId))}
                >
                  <FileText />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{hit.label}</span>
                    {hit.context && (
                      <span className="truncate text-xs text-muted-foreground">{hit.context}</span>
                    )}
                  </span>
                  <CommandShortcut className="shrink-0 pl-2">{hit.tableName}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
