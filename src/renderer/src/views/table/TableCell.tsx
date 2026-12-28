import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { Maximize2 } from 'lucide-react'
import type { ChoiceColor, Field, RecordRow } from '@shared/types'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverContent } from '@/components/ui/popover'
import type { AudioPlayback } from '@/components/AudioPlayer'
import { RatingStars } from '@/components/RatingStars'
import { ValueDisplay } from '@/components/ValueDisplay'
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

export interface TableCellProps {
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
  findMatched: boolean
  findActive: boolean
  onSelect: (recordId: string, fieldId: string) => void
  onEdit: (recordId: string, fieldId: string, seed?: string) => void
  onCommit: (recordId: string, fieldId: string, move?: CellMove) => void
  onCancel: () => void
  /** Puts a button for opening the record on the cell. Given to one per row. */
  onOpenRecord?: (recordId: string) => void
}

export const TableCell = memo(function TableCell({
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
  findMatched,
  findActive,
  onSelect,
  onEdit,
  onCommit,
  onCancel,
  onOpenRecord
}: TableCellProps): React.JSX.Element {
  const value = cellValue(field, record)
  const cellRef = useRef<HTMLTableCellElement>(null)

  const recordId = record.id
  const fieldId = field.id

  const setValue = useCallback(
    (next: unknown): void => update((p) => ops.setRecordValue(p, recordId, fieldId, next)),
    [update, recordId, fieldId]
  )
  const handleCreateChoice = useCallback(
    (name: string): void => update((p) => ops.pickNewChoice(p, recordId, fieldId, name)),
    [update, recordId, fieldId]
  )
  const handleSelect = useCallback(() => onSelect(recordId, fieldId), [onSelect, recordId, fieldId])
  const handleEdit = useCallback(
    (seed?: string) => onEdit(recordId, fieldId, seed),
    [onEdit, recordId, fieldId]
  )
  const handleCommit = useCallback(
    (move?: CellMove) => onCommit(recordId, fieldId, move),
    [onCommit, recordId, fieldId]
  )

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
      data-find-active={findActive ? 'true' : undefined}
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
        findMatched && 'bg-find-match-background',
        findActive && 'ring-4 ring-inset ring-find-highlight'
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
          recordId={recordId}
          field={field}
          value={value}
          onChange={setValue}
          onCreateChoice={handleCreateChoice}
          lineClamp={heightInfo.lineClamp}
          audioPlayback={audioPlayback}
          selected={selected}
          editing={editing}
          editSeed={editSeed}
          onSelect={handleSelect}
          onEdit={handleEdit}
          onCommit={handleCommit}
          onCancel={onCancel}
        />
      </div>
      {onOpenRecord && !editing && (
        <button
          type="button"
          title="View record"
          aria-label="View record"
          // Kept out of the tab order so navigation stays cell by cell.
          tabIndex={-1}
          className="absolute top-1 right-1 hidden size-6 items-center justify-center rounded-md border bg-background text-muted-foreground shadow-xs group-hover/row:flex hover:text-foreground"
          onClick={() => onOpenRecord(recordId)}
        >
          <Maximize2 className="size-3" />
        </button>
      )}
    </td>
  )
})

interface CellContentProps {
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
}

function isFileFieldType(type: Field['type']): boolean {
  return type === 'image' || type === 'audio' || type === 'video' || type === 'attachment'
}

function isPopoverFieldType(type: Field['type']): boolean {
  return (
    type === 'select' ||
    type === 'multiSelect' ||
    type === 'date' ||
    type === 'image' ||
    type === 'audio' ||
    type === 'video' ||
    type === 'attachment' ||
    type === 'relation'
  )
}

function CellContent(props: CellContentProps): React.JSX.Element {
  const {
    field,
    value,
    onChange,
    lineClamp,
    selected,
    editing,
    editSeed,
    onSelect,
    onEdit,
    onCommit,
    onCancel
  } = props
  const wrap = lineClamp > 1
  const readOnly = isComputedField(field.type)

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
        className={cn(
          'flex h-full px-2',
          wrap ? 'items-start pt-1.5' : 'items-center',
          selected && 'ring-2 ring-inset ring-ring'
        )}
        onClick={onSelect}
      >
        {/* As tall as a line of text, so the stars sit level with the first
            line of the cells beside them. */}
        <RatingStars
          value={typeof value === 'number' ? value : 0}
          onChange={onChange}
          className="h-5"
        />
      </div>
    )
  }

  // Popover-based editors: only mount Base UI <Popover> while actively editing
  // so hundreds of idle visible cells stay lightweight.
  if (isPopoverFieldType(field.type)) {
    return <PopoverCell {...props} />
  }

  // Inline text-style editing for text / number / url.
  if (editing && !readOnly) {
    return (
      <InlineTextEditor
        field={field}
        value={value}
        wrap={wrap}
        editSeed={editSeed}
        onChange={onChange}
        onCommit={onCommit}
        onCancel={onCancel}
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

function PopoverCell({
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
  onSelect,
  onEdit,
  onCommit,
  onCancel
}: CellContentProps): React.JSX.Element {
  const anchorRef = useRef<HTMLDivElement>(null)
  const wrap = lineClamp > 1
  const hasMultipleRelationRecords =
    field.type === 'relation' && Array.isArray(value) && value.length > 1

  const baseClassName = cn(
    'flex h-full w-full cursor-default overflow-hidden px-2 text-left',
    wrap ? 'flex-wrap content-start items-start gap-1 py-1.5' : 'items-center',
    !wrap && hasMultipleRelationRecords && 'py-1.5',
    // Linked records stack one per line, and the 4px this gives back is
    // the difference between a tall row fitting three of them plus the
    // "+N more" button and only fitting two.
    wrap && field.type === 'relation' && 'py-1',
    selected && !editing && 'ring-2 ring-inset ring-ring'
  )

  const display = (
    <ValueDisplay
      field={field}
      value={value}
      lineClamp={lineClamp}
      clipped
      audioPlayback={audioPlayback}
    />
  )

  const surface = isFileFieldType(field.type) ? (
    <FileDropCellSurface
      anchorRef={anchorRef}
      projectId={projectId}
      field={field}
      value={value}
      selected={selected}
      className={baseClassName}
      onChange={onChange}
      onSelect={onSelect}
      onDoubleClick={() => onEdit()}
    >
      {display}
    </FileDropCellSurface>
  ) : (
    <div
      ref={anchorRef}
      data-grid-cell-control
      role="button"
      tabIndex={selected ? 0 : -1}
      className={baseClassName}
      onClick={onSelect}
      onDoubleClick={() => onEdit()}
    >
      {display}
    </div>
  )

  if (!editing) return surface

  return (
    <>
      {surface}
      <Popover open onOpenChange={(open) => !open && onCancel()}>
        <PopoverContent
          className={cn(
            'p-0',
            isFileFieldType(field.type)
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
    </>
  )
}

/** Isolated so only file/media columns pay for drag-and-drop hooks. */
function FileDropCellSurface({
  anchorRef,
  projectId,
  field,
  value,
  selected,
  className,
  onChange,
  onSelect,
  onDoubleClick,
  children
}: {
  anchorRef: React.RefObject<HTMLDivElement | null>
  projectId: string
  field: Field
  value: unknown
  selected: boolean
  className: string
  onChange: (value: unknown) => void
  onSelect: () => void
  onDoubleClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const fileDrop = useFileDrop(
    field.type === 'audio' || field.type === 'video' ? field.type : 'image',
    projectId,
    onChange
  )
  const attachmentDrop = useAttachmentDrop(projectId, value, onChange)
  const active = field.type === 'attachment' ? attachmentDrop : fileDrop

  return (
    <div
      ref={anchorRef}
      data-grid-cell-control
      role="button"
      tabIndex={selected ? 0 : -1}
      className={cn(
        className,
        active.isOver && 'bg-accent ring-2 ring-inset ring-primary',
        // A dropped file only reaches the cell once it's stored — and a
        // video not until its cover is captured — so the cell says so
        // meanwhile rather than looking like the drop was ignored.
        active.busy && 'animate-pulse bg-accent/60'
      )}
      onClick={onSelect}
      onDoubleClick={onDoubleClick}
      onDragOver={active.onDragOver}
      onDragLeave={active.onDragLeave}
      onDrop={active.onDrop}
    >
      {children}
    </div>
  )
}

/** Mounted only while a text/number/url cell is actively being edited. */
function InlineTextEditor({
  field,
  value,
  wrap,
  editSeed,
  onChange,
  onCommit,
  onCancel
}: {
  field: Field
  value: unknown
  wrap: boolean
  editSeed?: string
  onChange: (value: unknown) => void
  onCommit: (move?: CellMove) => void
  onCancel: () => void
}): React.JSX.Element {
  const [draft, setDraft] = useState(
    () =>
      editSeed ??
      (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')
  )
  const finishedRef = useRef(false)

  useEffect(() => {
    finishedRef.current = false
    setDraft(
      editSeed ??
        (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')
    )
  }, [editSeed, field.type, value])

  const commit = (move?: CellMove): void => {
    if (finishedRef.current) return
    finishedRef.current = true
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
    finishedRef.current = true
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
