import { useMemo, useState } from 'react'
import { ChartColumn, Ellipsis, Plus, Table2 } from 'lucide-react'
import type { ChartSpec, Table, View } from '@shared/types'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChartDialog } from '@/components/ChartDialog'
import { ChartFigure } from '@/components/charts/ChartFigure'
import { FilterPopover } from '@/components/toolbar/FilterPopover'
import { ViewTools } from '@/components/toolbar/ViewTools'
import { applyFilters } from '@/lib/derive'
import { chartMeasureLabel, chartTitle, chartTypeInfo } from '@/lib/charts'
import * as ops from '@/lib/ops'
import { useToday } from '@/lib/today'
import type { TableUpdater } from '@/lib/queries'
import { useProjectTables } from '@/lib/relations'
import { showMenu, useMenuButton, type MenuEntry } from '@/lib/nativeMenu'
import { cn } from '@/lib/utils'

type DashboardViewType = Extract<View, { type: 'dashboard' }>

/**
 * One row of the dashboard grid, in pixels: a metric tile's own height. A chart
 * spans two rows, so a chart card stands exactly as tall as two tiles and the
 * gap between them — which is what lets a pair of tiles sit beside a chart and
 * end level with it. A row still grows when a card needs more, and takes the
 * cards beside it along.
 */
const TILE_HEIGHT = 152

/**
 * Charts composed from the table's own records. Every chart on the view reads
 * the view's filtered slice, then applies its own optional filters.
 *
 * A dashboard doesn't sort or hide fields: it shows aggregates, not rows, and
 * each chart decides its own bucket order.
 */
export function DashboardView({
  table,
  view,
  update,
  onOpenRecord
}: {
  table: Table
  view: DashboardViewType
  update: TableUpdater
  onOpenRecord: (recordId: string) => void
}): React.JSX.Element {
  const config = view.config
  // Only read to bucket by a relation field, whose labels live in a sibling
  // table.
  const tables = useProjectTables()
  const today = useToday()
  const [editing, setEditing] = useState<ChartSpec | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)

  // Every chart's own aggregation memo keys off this array, so it has to be
  // the same array between renders that didn't change the filters.
  const records = useMemo(
    () => applyFilters(table.records, config.filters, table.fields, config.filterMatch, today, tables),
    [table.records, table.fields, config.filters, config.filterMatch, today, tables]
  )

  const patchConfig = (patch: Partial<DashboardViewType['config']>): void => {
    update((t) =>
      ops.patchView(t, view.id, (v) =>
        v.type === 'dashboard' ? { ...v, config: { ...v.config, ...patch } } : v
      )
    )
  }

  const openNewChart = (): void => {
    setEditing(null)
    setDialogOpen(true)
  }

  const openChart = (chart: ChartSpec): void => {
    setEditing(chart)
    setDialogOpen(true)
  }

  return (
    <div className="flex h-full flex-col">
      {/* One filter row above everything it scopes, rather than a control per
          card — every chart re-renders against the same records. */}
      <ViewTools>
        <span className="mr-2 shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
          {records.length.toLocaleString()} {records.length === 1 ? 'record' : 'records'}
          {records.length !== table.records.length &&
            ` of ${table.records.length.toLocaleString()}`}
        </span>
        <FilterPopover
          fields={table.fields}
          filters={config.filters}
          match={config.filterMatch}
          onMatchChange={(filterMatch) => patchConfig({ filterMatch })}
          onChange={(filters) => patchConfig({ filters })}
        />
        <Button
          variant="ghost"
          size="sm"
          className="px-2"
          onClick={openNewChart}
        >
          <Plus className="size-3.5 text-muted-foreground" />
          Add Chart
        </Button>
      </ViewTools>

      {config.charts.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <ChartColumn className="size-8 text-muted-foreground/50" />
          <div>
            <p className="text-sm font-medium">Nothing charted yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Compose a dashboard from counts, sums and averages of this table.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={openNewChart}>
            <Plus data-slot="icon" />
            Add Chart
          </Button>
        </div>
      ) : (
        <TooltipProvider delay={100}>
          <div className="@container min-h-0 flex-1 overflow-y-auto p-4">
            <div
              className="grid grid-cols-1 gap-4 @min-[656px]:grid-cols-2"
              style={{ gridAutoRows: `minmax(${TILE_HEIGHT}px, auto)` }}
            >
              {config.charts.map((chart, index) => (
                <ChartCard
                  key={chart.id}
                  chart={chart}
                  table={table}
                  records={records}
                  tables={tables}
                  isFirst={index === 0}
                  isLast={index === config.charts.length - 1}
                  onOpenRecord={onOpenRecord}
                  onEdit={() => openChart(chart)}
                  onDuplicate={() => update((t) => ops.duplicateChart(t, view.id, chart.id))}
                  onMove={(offset) => update((t) => ops.moveChart(t, view.id, chart.id, offset))}
                  onDelete={() => update((t) => ops.deleteChart(t, view.id, chart.id))}
                />
              ))}
            </div>
          </div>
        </TooltipProvider>
      )}

      <ChartDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        chart={editing ?? undefined}
        fields={table.fields}
        onSubmit={(chart) =>
          update((t) =>
            editing ? ops.updateChart(t, view.id, chart) : ops.addChart(t, view.id, chart)
          )
        }
      />
    </div>
  )
}

function ChartCard({
  chart,
  table,
  records,
  tables,
  isFirst,
  isLast,
  onEdit,
  onOpenRecord,
  onDuplicate,
  onMove,
  onDelete
}: {
  chart: ChartSpec
  table: Table
  records: Table['records']
  tables: Table[]
  isFirst: boolean
  isLast: boolean
  onEdit: () => void
  onOpenRecord: (recordId: string) => void
  onDuplicate: () => void
  onMove: (offset: number) => void
  onDelete: () => void
}): React.JSX.Element {
  // Per-card and deliberately not saved: the table twin is a way to read the
  // chart you're looking at, not a second kind of tile.
  const [showTable, setShowTable] = useState(false)
  const Icon = chartTypeInfo(chart.type).icon
  const title = chartTitle(chart, table.fields)
  const measure = chartMeasureLabel(chart, table.fields)

  const entries: MenuEntry[] = [
    { label: 'Edit Chart…', run: onEdit },
    { label: 'Duplicate', run: onDuplicate },
    '-',
    { label: 'Move Earlier', run: isFirst ? undefined : () => onMove(-1) },
    { label: 'Move Later', run: isLast ? undefined : () => onMove(1) },
    '-',
    { label: 'Delete', run: onDelete }
  ]
  const menuButton = useMenuButton(() => entries)

  return (
    <div
      onContextMenu={(e) => {
        e.preventDefault()
        void showMenu(entries)
      }}
      className={cn(
        'flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4',
        chart.type === 'metric' ? 'row-span-1' : 'row-span-2',
        chart.size === 'full' && 'col-span-full'
      )}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Icon className="size-3.5 shrink-0 text-muted-foreground" />
            <h3 className="truncate text-sm font-semibold" title={title}>
              {title}
            </h3>
          </div>
          {/* A chart left untitled is titled after its measure already. */}
          {chart.type !== 'metric' && chart.name.trim() !== '' && (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{measure}</p>
          )}
        </div>
        {chart.type !== 'metric' && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="shrink-0 text-muted-foreground"
            title={showTable ? 'Show Chart' : 'Show Values as a Table'}
            onClick={() => setShowTable((current) => !current)}
          >
            {showTable ? <Icon /> : <Table2 />}
            <span className="sr-only">{showTable ? 'Show Chart' : 'Show Values as a Table'}</span>
          </Button>
        )}
        <Button
          {...menuButton}
          variant="ghost"
          size="icon-xs"
          className="shrink-0 text-muted-foreground"
          title="Chart Options"
        >
          <Ellipsis />
          <span className="sr-only">Chart Options</span>
        </Button>
      </div>

      <ChartFigure
        spec={chart}
        table={table}
        onOpenRecord={onOpenRecord}
        records={records}
        tables={tables}
        showTable={showTable}
      />
    </div>
  )
}
