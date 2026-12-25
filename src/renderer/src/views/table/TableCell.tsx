import { useEffect, useRef, useState } from 'react'
import { Maximize2 } from 'lucide-react'
import type { ChoiceColor, Field, RecordRow } from '@shared/types'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverContent } from '@/components/ui/popover'
import type { AudioPlayback } from '@/components/AudioPlayer'
import { RatingStars } from '@/components/RatingStars'
import { ValueDisplay } from '@/components/ValueDisplay'
import { getFindCellState, type ViewFindController } from '@/components/ViewFind'
import { AttachmentEditor } from '@/components/editors/AttachmentEditor'
import { AudioEditor } from '@/components/editors/AudioEditor'
import { DateEditor } from '@/components/editors/DateEditor'
import { ImageEditor } from '@/components/editors/ImageEditor'
import { RelationEditor } from '@/components/editors/RelationEditor'
import { SelectEditor } from '@/components/editors/SelectEditor'
import { VideoEditor } from '@/components/editors/VideoEditor'
import { calendarDay } from '@/lib/calendarFocus'
import {
  CELL_TINT_CLASSES,
  cellValue,
  isComputedField,
  STICKY_CELL_TINT_CLASSES,
  STICKY_ROW_TINT_CLASSES
} from '@/lib/fields'
import * as ops from '@/lib/ops'
import type { TableUpdater } from '@/lib/queries'
import type { RowHeightInfo } from '@/lib/rowHeight'
import { useAttachmentDrop, useFileDrop } from '@/lib/useFileDrop'
import { cn } from '@/lib/utils'

/** Where the selection goes after a key press, or after an edit is committed. */
export type CellMove = 'up' | 'down' | 'left' | 'right' | 'next' | 'previous'

export function TableCell({
  projectId,
  field,
  record,
  update,
  heightInfo,
  width,
  stickyLeft,
  isLastFrozen,
  rowColor,
  cellColor,
  rowSelected,
  audioPlayback,
  selected,
  editing,
  editSeed,
  find,
  onSelect,
  onEdit,
  onCommit,
  onCancel,
  onOpenRecord
}: {
  projectId: string
  field: Field
  record: RecordRow
  update: TableUpdater
  heightInfo: RowHeightInfo
  width: number
  stickyLeft?: number
  isLastFrozen?: boolean
  rowColor?: ChoiceColor
  cellColor?: ChoiceColor
  rowSelected?: boolean
  audioPlayback?: AudioPlayback
  selected: boolean
  editing: boolean
  editSeed?: string
  find: ViewFindController
  onSelect: () => void
  onEdit: (seed?: string) => void
  onCommit: (move?: CellMove) => void
  onCancel: () => void
  /** Puts a button for opening the record on the cell. Given to one per row. */
  onOpenRecord?: () => void
}): React.JSX.Element {
  const value = cellValue(field, record)
  const findState = getFindCellState(find, record.id, field.id)
  const cellRef = useRef<HTMLTableCellElement>(null)
  const setValue = (next: unknown): void =>
    update((p) => ops.setRecordValue(p, record.id, field.id, next))

  useEffect(() => {
    if (!selected || editing) return
    const control = cellRef.current?.querySelector<HTMLElement>('[data-grid-cell-control]')
    control?.focus({ preventScroll: true })
    cellRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [editing, selected])

  const isFrozen = stickyLeft !== undefined

  return (
    <td
      ref={cellRef}
      style={{
        width,
        minWidth: width,
        maxWidth: width,
        ...(isFrozen ? { left: stickyLeft } : undefined)
      }}
      data-grid-cell
      data-find-active={findState.active ? 'true' : undefined}
      className={cn(
        heightInfo.rowClass,
        'border-b border-r p-0',
        isFrozen ? 'sticky z-[1]' : 'relative',
        isFrozen &&
          (rowSelected
            ? 'bg-[color-mix(in_oklch,var(--accent)_40%,var(--background))]'
            : rowColor
              ? STICKY_ROW_TINT_CLASSES[rowColor]
              : 'bg-background group-hover/row:bg-[color-mix(in_oklch,var(--muted)_40%,var(--background))]'),
        isLastFrozen &&
          'shadow-[2px_0_4px_-2px_rgba(0,0,0,0.14)] dark:shadow-[2px_0_4px_-2px_rgba(0,0,0,0.45)]',
        cellColor &&
          (isFrozen ? STICKY_CELL_TINT_CLASSES : CELL_TINT_CLASSES)[cellColor],
        findState.matched && 'bg-find-match-background',
        findState.active && 'ring-4 ring-inset ring-find-highlight'
      )}
    >
      {/* Out of flow, so no cell's content can push its row past `rowClass`.
          The window is laid out from that height without measuring a row, so
          one that grows puts every offset below it out by the difference —
          which the browser's scroll anchoring then fights, and the rows over
          the seam flicker for as long as you sit there. */}
      <div className="absolute inset-0 overflow-hidden">
        <CellContent
          projectId={projectId}
          recordId={record.id}
          field={field}
          value={value}
          onChange={setValue}
          onCreateChoice={(name) =>
            update((p) => ops.pickNewChoice(p, record.id, field.id, name))
          }
          lineClamp={heightInfo.lineClamp}
          audioPlayback={audioPlayback}
          selected={selected}
          editing={editing}
          editSeed={editSeed}
          onSelect={onSelect}
          onEdit={onEdit}
          onCommit={onCommit}
          onCancel={onCancel}
        />
      </div>
      {onOpenRecord && !editing && (
        <button
          type="button"
          title="Open record"
          aria-label="Open record"
          // Kept out of the tab order so navigation stays cell by cell.
          tabIndex={-1}
          className="absolute top-1 right-1 hidden size-6 items-center justify-center rounded-md border bg-background text-muted-foreground shadow-xs group-hover/row:flex hover:text-foreground"
          onClick={onOpenRecord}
        >
          <Maximize2 className="size-3" />
        </button>
      )}
    </td>
  )
}

function CellContent({
  projectId,
  recordId,
  field,
  value,
  onChange,
  onCreateChoice,
  lineClamp,
  audioPlayback,
  selected,
  editing,
  editSeed,
  onSelect,
  onEdit,
  onCommit,
  onCancel
}: {
  projectId: string
  recordId: string
  field: Field
  value: unknown
  onChange: (value: unknown) => void
  onCreateChoice: (name: string) => void
  lineClamp: number
  audioPlayback?: AudioPlayback
  selected: boolean
  editing: boolean
  editSeed?: string
  onSelect: () => void
  onEdit: (seed?: string) => void
  onCommit: (move?: CellMove) => void
  onCancel: () => void
}): React.JSX.Element {
  const [draft, setDraft] = useState('')
  const wrap = lineClamp > 1
  // Created/modified stamps come from the record, so their cells only display.
  const readOnly = isComputedField(field.type)
  const hasMultipleRelationRecords =
    field.type === 'relation' && Array.isArray(value) && value.length > 1
  const anchorRef = useRef<HTMLDivElement>(null)
  const editFinishedRef = useRef(false)
  const isFileField =
    field.type === 'image' ||
    field.type === 'audio' ||
    field.type === 'video' ||
    field.type === 'attachment'
  const fileDrop = useFileDrop(
    field.type === 'audio' || field.type === 'video' ? field.type : 'image',
    projectId,
    onChange
  )
  const attachmentDrop = useAttachmentDrop(projectId, value, onChange)
  const activeFileDrop = field.type === 'attachment' ? attachmentDrop : fileDrop

  useEffect(() => {
    if (!editing || !['text', 'number', 'url'].includes(field.type)) return
    editFinishedRef.current = false
    setDraft(
      editSeed ??
        (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')
    )
  }, [editSeed, editing, field.type, value])

  if (field.type === 'checkbox') {
    return (
      <div
        className={cn(
          'flex h-full px-2',
          wrap ? 'items-start pt-1.5' : 'items-center',
          selected && 'ring-2 ring-inset ring-ring'
        )}
      >
        <Checkbox
          data-grid-cell-control
          tabIndex={selected ? 0 : -1}
          checked={value === true}
          onClick={onSelect}
          onCheckedChange={(checked) => onChange(checked === true)}
        />
      </div>
    )
  }

  if (field.type === 'rating') {
    return (
      <div
        data-grid-cell-control
        role="button"
        tabIndex={selected ? 0 : -1}
        className={cn('flex h-full items-center px-2', selected && 'ring-2 ring-inset ring-ring')}
        onClick={onSelect}
      >
        <RatingStars value={typeof value === 'number' ? value : 0} onChange={onChange} />
      </div>
    )
  }

  // Popover-based editors: anchored to the cell, opened by clicking it.
  if (
    field.type === 'select' ||
    field.type === 'multiSelect' ||
    field.type === 'date' ||
    field.type === 'image' ||
    field.type === 'audio' ||
    field.type === 'video' ||
    field.type === 'attachment' ||
    field.type === 'relation'
  ) {
    return (
      <Popover open={editing} onOpenChange={(open) => (open ? onEdit() : onCancel())}>
        <div
          ref={anchorRef}
          data-grid-cell-control
          role="button"
          tabIndex={selected ? 0 : -1}
          className={cn(
            'flex h-full w-full cursor-default overflow-hidden px-2 text-left',
            wrap ? 'flex-wrap content-start items-start gap-1 py-1.5' : 'items-center',
            !wrap && hasMultipleRelationRecords && 'py-1.5',
            // Linked records stack one per line, and the 4px this gives back is
            // the difference between a tall row fitting three of them plus the
            // "+N more" button and only fitting two.
            wrap && field.type === 'relation' && 'py-1',
            selected && !editing && 'ring-2 ring-inset ring-ring',
            isFileField && activeFileDrop.isOver && 'bg-accent ring-2 ring-inset ring-primary',
            // A dropped file only reaches the cell once it's stored — and a
            // video not until its cover is captured — so the cell says so
            // meanwhile rather than looking like the drop was ignored.
            isFileField && activeFileDrop.busy && 'animate-pulse bg-accent/60'
          )}
          onClick={onSelect}
          onDoubleClick={() => onEdit()}
          {...(isFileField
            ? {
                onDragOver: activeFileDrop.onDragOver,
                onDragLeave: activeFileDrop.onDragLeave,
                onDrop: activeFileDrop.onDrop
              }
            : undefined)}
        >
          <ValueDisplay
            field={field}
            value={value}
            lineClamp={lineClamp}
            clipped
            audioPlayback={audioPlayback}
          />
        </div>
        <PopoverContent
          className={cn(
            'p-0',
            field.type === 'image' ||
            field.type === 'audio' ||
            field.type === 'video' ||
            field.type === 'attachment'
              ? 'w-72 p-3'
              : field.type === 'date' || field.type === 'relation'
                ? 'w-64'
                : 'w-52'
          )}
          align="start"
          initialFocus={field.type === 'date' ? calendarDay : undefined}
          sideOffset={-4}
          anchor={anchorRef}
        >
          {field.type === 'date' ? (
            <DateEditor
              value={value}
              range={field.dateRange}
              onChange={onChange}
              onDone={() => onCommit()}
            />
          ) : field.type === 'image' ? (
            <ImageEditor projectId={projectId} value={value} onChange={onChange} />
          ) : field.type === 'audio' ? (
            <AudioEditor projectId={projectId} value={value} onChange={onChange} />
          ) : field.type === 'video' ? (
            <VideoEditor projectId={projectId} value={value} onChange={onChange} />
          ) : field.type === 'attachment' ? (
            <AttachmentEditor projectId={projectId} value={value} onChange={onChange} />
          ) : field.type === 'relation' ? (
            <RelationEditor
              field={field}
              value={value}
              recordId={recordId}
              onChange={onChange}
              onDone={() => onCommit()}
            />
          ) : (
            <SelectEditor
              field={field}
              value={value}
              multi={field.type === 'multiSelect'}
              onChange={onChange}
              onCreate={onCreateChoice}
              onDone={() => onCommit()}
            />
          )}
        </PopoverContent>
      </Popover>
    )
  }

  // Inline text-style editing for text / number / url.
  if (editing && !readOnly) {
    const commit = (move?: CellMove): void => {
      if (editFinishedRef.current) return
      editFinishedRef.current = true
      if (field.type === 'number') {
        const parsed = Number(draft)
        onChange(draft.trim() === '' || Number.isNaN(parsed) ? undefined : parsed)
      } else {
        // Emptied, or never filled in: either way there's no value.
        onChange(draft === '' ? undefined : draft)
      }
      onCommit(move)
    }
    const cancel = (): void => {
      editFinishedRef.current = true
      onCancel()
    }
    if (field.type === 'text' && wrap) {
      return (
        <textarea
          autoFocus
          className="h-full w-full resize-none bg-background px-2 py-1.5 outline-none ring-1 ring-inset ring-ring"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => commit()}
          onKeyDown={(e) => {
            // Mid-composition, these keys belong to the input method.
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              commit('down')
            }
            if (e.key === 'Tab') {
              e.preventDefault()
              commit(e.shiftKey ? 'previous' : 'next')
            }
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              cancel()
            }
          }}
        />
      )
    }
    return (
      <input
        autoFocus
        type={field.type === 'number' ? 'number' : 'text'}
        className="h-full w-full bg-background px-2 outline-none ring-2 ring-inset ring-ring"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => commit()}
        onKeyDown={(e) => {
          // Mid-composition, these keys belong to the input method.
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') {
            e.preventDefault()
            commit(e.shiftKey ? 'up' : 'down')
          }
          if (e.key === 'Tab') {
            e.preventDefault()
            commit(e.shiftKey ? 'previous' : 'next')
          }
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            cancel()
          }
        }}
      />
    )
  }

  return (
    <button
      data-grid-cell-control
      tabIndex={selected ? 0 : -1}
      className={cn(
        'flex h-full w-full overflow-hidden px-2 text-left',
        wrap ? 'items-start py-1.5' : 'items-center',
        selected && 'ring-2 ring-inset ring-ring'
      )}
      onClick={onSelect}
      onDoubleClick={readOnly ? undefined : () => onEdit()}
    >
      <ValueDisplay field={field} value={value} lineClamp={lineClamp} />
    </button>
  )
}
