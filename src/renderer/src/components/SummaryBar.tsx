import { memo, useMemo } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Field, RecordRow, SummaryKey, Table } from '@shared/types'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { summaryOption, summaryOptions, summaryValue } from '@/lib/summary'
import { cn } from '@/lib/utils'

/** Short enough for the row-number column: 950, 12K. */
const COUNT_FORMAT = new Intl.NumberFormat('en-US', { notation: 'compact' })

/**
 * The bar under the table: one footer cell per visible column, each showing a
 * statistic over the records the view currently displays and opening a menu to
 * pick which one.
 *
 * It lives outside the table's scroll container so it stays pinned to the
 * bottom however few rows there are; `scrollRef` is the element the table view
 * keeps horizontally in step with the grid.
 */
export const SummaryBar = memo(function SummaryBar({
  fields,
  records,
  tables,
  summaries,
  columnWidth,
  gutterWidth,
  frozenCount = 0,
  onChange,
  scrollRef
}: {
  fields: Field[]
  records: RecordRow[]
  tables: Table[]
  summaries: Record<string, SummaryKey> | undefined
  columnWidth: (fieldId: string) => number
  /** Width of the table's row-number column, which the bar has to line up with. */
  gutterWidth: number
  /** Number of leading columns pinned horizontally to match the table. */
  frozenCount?: number
  onChange: (fieldId: string, key: SummaryKey) => void
  scrollRef: React.RefObject<HTMLDivElement | null>
}): React.JSX.Element {
  const stickyLefts: (number | undefined)[] = []
  let offset = gutterWidth
  for (let i = 0; i < fields.length; i++) {
    if (i < frozenCount) {
      stickyLefts.push(offset)
      offset += columnWidth(fields[i].id)
    } else {
      stickyLefts.push(undefined)
    }
  }

  return (
    <div
      ref={scrollRef}
      className="shrink-0 overflow-hidden border-t bg-muted/40 text-[13px]"
    >
      {/* As wide as its cells: a sticky cell can't leave the box it's in, so in
          one only as wide as the window the frozen cells would scroll away. */}
      <div className="flex w-max min-w-full">
        <div
          style={{ width: gutterWidth, minWidth: gutterWidth }}
          title={`${records.length.toLocaleString()} ${records.length === 1 ? 'record' : 'records'}`}
          className="sticky left-0 z-[2] flex h-8 shrink-0 items-center justify-center border-r bg-[color-mix(in_oklch,var(--muted)_40%,var(--background))] text-xs tabular-nums text-muted-foreground"
        >
          {COUNT_FORMAT.format(records.length)}
        </div>
        {fields.map((field, index) => (
          <SummaryCell
            key={field.id}
            field={field}
            records={records}
            tables={tables}
            value={summaries?.[field.id]}
            width={columnWidth(field.id)}
            stickyLeft={stickyLefts[index]}
            isLastFrozen={frozenCount > 0 && index === frozenCount - 1}
            onChange={(key) => onChange(field.id, key)}
          />
        ))}
        {/* Mirrors the grid's trailing add-field column so both scroll the same width. */}
        <div className="h-8 min-w-11 flex-1" />
      </div>
    </div>
  )
})

const SummaryCell = memo(function SummaryCell({
  field,
  records,
  tables,
  value,
  width,
  stickyLeft,
  isLastFrozen,
  onChange
}: {
  field: Field
  records: RecordRow[]
  tables: Table[]
  value: SummaryKey | undefined
  width: number
  stickyLeft?: number
  isLastFrozen?: boolean
  onChange: (key: SummaryKey) => void
}): React.JSX.Element {
  const active = summaryOption(field, value)
  // Walks every record the view shows, so it is kept off the path of renders
  // that only moved the selection or opened a menu.
  const text = useMemo(
    () => summaryValue(field, value, records, tables),
    [field, value, records, tables]
  )

  return (
    <div
      style={{
        width,
        minWidth: width,
        ...(stickyLeft !== undefined ? { left: stickyLeft } : undefined)
      }}
      className={cn(
        'h-8 shrink-0 border-r',
        stickyLeft !== undefined &&
          'sticky z-[1] bg-[color-mix(in_oklch,var(--muted)_40%,var(--background))]',
        isLastFrozen &&
          'shadow-[2px_0_4px_-2px_rgba(0,0,0,0.14)] dark:shadow-[2px_0_4px_-2px_rgba(0,0,0,0.45)]'
      )}
    >
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              className="group flex h-full w-full items-center justify-end gap-1.5 px-2 outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              title={active ? `${active.label}: ${text}` : 'Summary'}
            >
              {active ? (
                <>
                  <ChevronDown className="mr-auto size-3 shrink-0 rotate-180 opacity-0 transition-opacity group-hover:opacity-50" />
                  <span className="truncate text-xs text-muted-foreground">{active.short}</span>
                  <span className="truncate tabular-nums">{text}</span>
                </>
              ) : (
                <span className="flex items-center gap-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                  <ChevronDown className="size-3 shrink-0 rotate-180" />
                  Summary
                </span>
              )}
            </button>
          }
        />
        <DropdownMenuContent align="end" side="top" className="w-auto min-w-40">
          <DropdownMenuRadioGroup
            value={value ?? 'none'}
            onValueChange={(next) => onChange(next as SummaryKey)}
          >
            {summaryOptions(field).map((option) => (
              <DropdownMenuRadioItem
                key={option.key}
                value={option.key}
                closeOnClick
                className={cn('mt-0.5 first:mt-0', option.key === 'none' && 'text-muted-foreground')}
              >
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
})
