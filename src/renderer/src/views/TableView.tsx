import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react'
import type { Field, Table, RecordRow, SortRule, View } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import type { AudioPlayback } from '@/components/AudioPlayer'
import { ChoiceBadge } from '@/components/ChoiceBadge'
import { FieldDialog } from '@/components/FieldDialog'
import { NoMatches } from '@/components/NoMatches'
import { SummaryBar } from '@/components/SummaryBar'
import { useViewFind, ViewFindControl } from '@/components/ViewFind'
import { BulkEditPopover } from '@/components/toolbar/BulkEditPopover'
import { ColorPopover } from '@/components/toolbar/ColorPopover'
import { FieldsPopover } from '@/components/toolbar/FieldsPopover'
import { FilterPopover } from '@/components/toolbar/FilterPopover'
import { SortPopover } from '@/components/toolbar/SortPopover'
import { GroupSelect } from '@/components/toolbar/GroupSelect'
import { RowHeightSelect } from '@/components/toolbar/RowHeightSelect'
import { applyFilters, applySorts, groupRecords, recordColors, type RecordGroup } from '@/lib/derive'
import { confirmDeleteRecords } from '@/lib/confirm'
import { changeField } from '@/lib/convert'
import {
  canNameRecords,
  cellValue,
  fieldTypeInfo,
  isComputedField,
  isEmptyValue,
  orderedFields,
  ROW_TINT_CLASSES,
  STICKY_ROW_TINT_CLASSES
} from '@/lib/fields'
import * as ops from '@/lib/ops'
import { useToday } from '@/lib/today'
import { useProjectTables } from '@/lib/relations'
import type { TableUpdater } from '@/lib/queries'
import { rowHeightInfo, type RowHeightInfo } from '@/lib/rowHeight'
import { updateRowSelection } from '@/lib/rowSelection'
import { useGridClipboard } from '@/lib/useGridClipboard'
import { cn } from '@/lib/utils'
import { CellPreviewDialog } from './table/CellPreviewDialog'
import { ColumnHeader } from './table/ColumnHeader'
import { TableCell, type CellMove } from './table/TableCell'

type TableViewType = Extract<View, { type: 'table' }>
type CellAddress = { recordId: string; fieldId: string }
type EditingCell = CellAddress & { seed?: string }
type ColumnDragState = {
  fieldId: string
  fromIndex: number
  insertIndex: number | null
  indicatorX: number | null
  pointerX: number
  ghostWidth: number
  gridTop: number
  gridBottom: number
  gridLeft: number
  gridRight: number
}

const DEFAULT_COLUMN_WIDTH = 176
/** What a record goes by is usually the longest text in its row. */
const DEFAULT_TITLE_WIDTH = 240
const MIN_COLUMN_WIDTH = 100
const MAX_COLUMN_WIDTH = 600
/** Row-number column, in pixels — `w-11`, which the summary bar has to match. */
const GUTTER_WIDTH = 44
/** Column header row, in pixels — `h-8`. It takes up the top of the scroll
 *  container and stays there, so scrolling a row into view has to clear it. */
const HEADER_HEIGHT = 32
/** Group heading row, in pixels — `h-8`, fixed so the row layout below can be
 *  computed rather than measured. The heading of the group being scrolled
 *  through sticks below the column header, which rows have to clear as well. */
const GROUP_HEADER_HEIGHT = 32
/** How much to render above and below the viewport, so a flick of the wheel
 *  lands on rows that are already there. */
const OVERSCAN = 320

/**
 * A row of the grid as laid out: a group heading or a record, at a known
 * offset and height. Knowing the layout up front is what lets the table render
 * only the slice of rows the viewport is actually over.
 */
type VirtualRow = { top: number; height: number } & (
  /** `extent` is the height of the heading and the group's rows on show. */
  | { kind: 'group'; key: string; group: RecordGroup; extent: number }
  /** `heading` is the index of the group heading the row is under, if any. */
  | { kind: 'record'; record: RecordRow; number: number; heading?: number }
)

/** An audio column's clips in display order, and where each record's sits. */
interface AudioPlaylist {
  ids: string[]
  placeById: Map<string, Pick<AudioPlayback, 'order' | 'groupRange'>>
}

interface RowLayout {
  items: VirtualRow[]
  /** Every row's height added up: what the spacer rows have to add back. */
  height: number
  indexByRecordId: Map<string, number>
}

function layOutRows(
  groups: RecordGroup[] | null,
  records: RecordRow[],
  rowHeight: number,
  collapsedGroups: Set<string>
): RowLayout {
  const items: VirtualRow[] = []
  const indexByRecordId = new Map<string, number>()
  let top = 0
  let number = 0
  const pushRecord = (record: RecordRow, heading?: number): void => {
    number += 1
    indexByRecordId.set(record.id, items.length)
    items.push({ kind: 'record', record, number, heading, top, height: rowHeight })
    top += rowHeight
  }

  if (groups) {
    for (const group of groups) {
      const shown = collapsedGroups.has(group.key) ? [] : group.records
      const heading = items.length
      items.push({
        kind: 'group',
        key: group.key,
        group,
        extent: GROUP_HEADER_HEIGHT + shown.length * rowHeight,
        top,
        height: GROUP_HEADER_HEIGHT
      })
      top += GROUP_HEADER_HEIGHT
      for (const record of shown) pushRecord(record, heading)
    }
  } else {
    for (const record of records) pushRecord(record)
  }
  return { items, height: top, indexByRecordId }
}

/** The last row starting at or before `offset`. Binary search: this runs on
 *  every scroll frame, over a list as long as the table has records. */
function rowIndexAt(items: VirtualRow[], offset: number): number {
  let low = 0
  let high = items.length - 1
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (items[mid].top <= offset) low = mid
    else high = mid - 1
  }
  return low
}

export function TableView({
  projectId,
  table,
  view,
  update,
  onOpenRecord
}: {
  projectId: string
  table: Table
  view: TableViewType
  update: TableUpdater
  onOpenRecord: (recordId: string, editing?: boolean) => void
}): React.JSX.Element {
  const config = view.config
  // Sorting and grouping by a relation field compares the labels of the
  // linked records, which live in a sibling table.
  const tables = useProjectTables()
  const today = useToday()
  const [fieldDialog, setFieldDialog] = useState<{
    field?: Field
    insertIndex?: number
    insertViewIndex?: number
  } | null>(null)
  const [selectedCell, setSelectedCell] = useState<CellAddress | null>(null)
  const [editingCell, setEditingCell] = useState<EditingCell | null>(null)
  const [previewCell, setPreviewCell] = useState<CellAddress | null>(null)
  const [liveWidth, setLiveWidth] = useState<{ fieldId: string; width: number } | null>(null)
  const [columnDrag, setColumnDrag] = useState<ColumnDragState | null>(null)
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set())
  /** The last row toggled without Shift; range selection extends from here. */
  const rowSelectionAnchorRef = useRef<string | null>(null)
  const tableRef = useRef<HTMLTableElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const summaryBarRef = useRef<HTMLDivElement>(null)
  const headerRefs = useRef<Map<string, HTMLTableCellElement>>(new Map())
  const dragCleanupRef = useRef<(() => void) | null>(null)

  useEffect(() => () => dragCleanupRef.current?.(), [])

  // Drop selections for records that no longer exist (deleted elsewhere, e.g.
  // via the record detail sheet) so stale ids don't linger in the set.
  useEffect(() => {
    setSelectedRowIds((prev) => {
      if (prev.size === 0) return prev
      const validIds = new Set(table.records.map((r) => r.id))
      let changed = false
      const next = new Set<string>()
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id)
        else changed = true
      })
      return changed ? next : prev
    })
  }, [table.records])

  // Clicking anywhere outside the table clears the selected-cell highlight.
  // Popover editors (select/date/image/audio/relation) render into a portal outside
  // the table DOM, so a click inside one of those doesn't count as "outside".
  useEffect(() => {
    const onPointerDown = (e: MouseEvent): void => {
      const target = e.target
      if (!(target instanceof Node)) return
      if (tableRef.current?.contains(target)) return
      if (
        target instanceof Element &&
        target.closest('[data-slot="popover-content"], [data-slot="dialog-content"], [data-slot="dialog-overlay"]')
      ) {
        return
      }
      setSelectedCell(null)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [])

  // Filtering, sorting and grouping run over every record in the table, so they
  // are tied to the data and the view's configuration — not to selecting a
  // cell, typing, or scrolling, which would otherwise re-sort thousands of
  // records on every keystroke.
  const viewFields = useMemo(
    () => orderedFields(table.fields, config.fieldOrder),
    [table.fields, config.fieldOrder]
  )
  const visibleFields = useMemo(
    () => viewFields.filter((f) => !config.hiddenFieldIds.includes(f.id)),
    [viewFields, config.hiddenFieldIds]
  )
  const groupField = table.fields.find((f) => f.id === config.groupByFieldId)
  const collapsedGroups = useMemo(
    () => new Set(config.collapsedGroups ?? []),
    [config.collapsedGroups]
  )

  const derived = useMemo(
    () =>
      applySorts(
        applyFilters(table.records, config.filters, table.fields, config.filterMatch, today, tables),
        config.sorts,
        table.fields,
        tables
      ),
    [table.records, table.fields, config.filters, config.filterMatch, config.sorts, tables, today]
  )
  const groups: RecordGroup[] | null = useMemo(
    () =>
      groupField
        ? groupRecords(derived, groupField, tables).filter((g) => g.records.length > 0)
        : null,
    [derived, groupField, tables]
  )
  const displayedRecords = useMemo(
    () =>
      groups
        ? groups.flatMap((group) => (collapsedGroups.has(group.key) ? [] : group.records))
        : derived,
    [groups, collapsedGroups, derived]
  )
  const displayedRecordIds = useMemo(
    () => displayedRecords.map((record) => record.id),
    [displayedRecords]
  )
  const displayedRecordIndexById = useMemo(() => {
    const map = new Map<string, number>()
    for (let i = 0; i < displayedRecords.length; i++) map.set(displayedRecords[i].id, i)
    return map
  }, [displayedRecords])
  const visibleFieldIndexById = useMemo(() => {
    const map = new Map<string, number>()
    for (let i = 0; i < visibleFields.length; i++) map.set(visibleFields[i].id, i)
    return map
  }, [visibleFields])
  const find = useViewFind(displayedRecords, visibleFields, tables)
  const matchedFieldsByRecordId = useMemo(() => {
    if (find.matches.length === 0) return null
    const map = new Map<string, Set<string>>()
    for (let i = 0; i < find.matches.length; i++) {
      const m = find.matches[i]
      let set = map.get(m.recordId)
      if (!set) {
        set = new Set<string>()
        map.set(m.recordId, set)
      }
      set.add(m.fieldId)
    }
    return map
  }, [find.matches])

  const heightInfo = rowHeightInfo(config.rowHeight)

  // Only the rows the viewport is over get rendered. Keeping the rendered
  // slice as `[first, last]` rather than raw pixel `scrollTop` avoids
  // re-rendering the grid on scroll frames that don't cross a row boundary.
  const scrollTopRef = useRef(0)
  const viewportHeightRef = useRef(0)
  const rows = useMemo(
    () => layOutRows(groups, derived, heightInfo.px, collapsedGroups),
    [groups, derived, heightInfo.px, collapsedGroups]
  )
  const computeRange = useCallback(
    (items: VirtualRow[], top: number, vh: number): { first: number; last: number } => {
      if (items.length === 0) return { first: 0, last: -1 }
      return {
        first: rowIndexAt(items, top - OVERSCAN),
        last: rowIndexAt(items, top + vh + OVERSCAN)
      }
    },
    []
  )
  const [windowRange, setWindowRange] = useState<{ first: number; last: number }>(() =>
    computeRange(rows.items, 0, 0)
  )

  useLayoutEffect(() => {
    const el = gridRef.current
    if (!el) return
    const syncRange = (): void => {
      viewportHeightRef.current = el.clientHeight
      scrollTopRef.current = el.scrollTop
      const next = computeRange(rows.items, el.scrollTop, el.clientHeight)
      setWindowRange((prev) =>
        prev.first === next.first && prev.last === next.last ? prev : next
      )
    }
    syncRange()
    const observer = new ResizeObserver(syncRange)
    observer.observe(el)
    return () => observer.disconnect()
  }, [rows.items, computeRange])

  const firstRow =
    rows.items.length === 0 ? 0 : Math.min(windowRange.first, rows.items.length - 1)
  const lastRow =
    rows.items.length === 0 ? -1 : Math.min(windowRange.last, rows.items.length - 1)
  const windowedRows = lastRow >= firstRow ? rows.items.slice(firstRow, lastRow + 1) : []
  // A window that opens partway through a group still renders the group's
  // heading, in its real place above, for it to stick from.
  const firstWindowed = windowedRows[0]
  const headingAbove =
    firstWindowed?.kind === 'record' && firstWindowed.heading !== undefined
      ? rows.items[firstWindowed.heading]
      : undefined
  // The row of the clip last played stays mounted wherever the table is
  // scrolled to: the player is in it, and would stop along with its playlist.
  const [playedRecordId, setPlayedRecordId] = useState<string | null>(null)
  const playedIndex = playedRecordId ? rows.indexByRecordId.get(playedRecordId) : undefined
  const playedRow =
    playedIndex !== undefined && (playedIndex < firstRow || playedIndex > lastRow)
      ? rows.items[playedIndex]
      : undefined
  const mountedRows = [...windowedRows]
  if (headingAbove) mountedRows.unshift(headingAbove)
  if (playedRow) {
    const after = mountedRows.findIndex((row) => row.top > playedRow.top)
    mountedRows.splice(after === -1 ? mountedRows.length : after, 0, playedRow)
  }
  // Empty rows stand in for everything left out, so the scrollbar spans the
  // whole table and the rows in view sit at their real offsets.
  const gapAfter = (index: number): number =>
    (mountedRows[index + 1]?.top ?? rows.height) -
    (mountedRows[index].top + mountedRows[index].height)
  const topSpacer = mountedRows[0]?.top ?? 0

  /** Scrolls `recordId`'s row into the viewport if it isn't already there —
   *  and, because the window follows the scroll offset, mounts it. */
  const ensureRecordVisible = useCallback(
    (recordId: string): void => {
      const el = gridRef.current
      const index = rows.indexByRecordId.get(recordId)
      if (!el || index === undefined) return
      const row = rows.items[index]
      // `top` counts from below the column header, so that much is clear of it
      // already; the rest is for a group heading stuck beneath.
      const above = Math.max(0, row.top - GROUP_HEADER_HEIGHT)
      const below = HEADER_HEIGHT + row.top + row.height - el.clientHeight
      const next = el.scrollTop > above ? above : el.scrollTop < below ? below : el.scrollTop
      if (next === el.scrollTop) return
      el.scrollTop = next
      scrollTopRef.current = next
      // Render the window for where we just scrolled to as part of this same
      // update, so whatever wanted the row visible — focus, autoplay — finds
      // it mounted.
      const range = computeRange(rows.items, next, el.clientHeight)
      setWindowRange((prev) =>
        prev.first === range.first && prev.last === range.last ? prev : range
      )
    },
    [rows, computeRange]
  )

  const isRecordInView = useCallback(
    (recordId: string): boolean => {
      const el = gridRef.current
      const index = rows.indexByRecordId.get(recordId)
      if (!el || index === undefined) return false
      const { top, height } = rows.items[index]
      return top + height > el.scrollTop && HEADER_HEIGHT + top < el.scrollTop + el.clientHeight
    },
    [rows]
  )

  // A match can be anywhere in the table, including far outside the window, so
  // its row has to be brought in before the highlight has anything to land on.
  const activeMatch = find.matches[find.currentIndex]
  useEffect(() => {
    if (activeMatch) ensureRecordVisible(activeMatch.recordId)
  }, [activeMatch, ensureRecordVisible])

  // One playlist per audio column, over the cells that actually hold a clip.
  // Positions rather than players, since only the rows in the window exist.
  const audioPlaylists = useMemo(() => {
    const sections = groups
      ? groups.filter((group) => !collapsedGroups.has(group.key)).map((group) => group.records)
      : [derived]
    const byField = new Map<string, AudioPlaylist>()
    for (const field of visibleFields) {
      if (field.type !== 'audio') continue
      const ids: string[] = []
      const placeById: AudioPlaylist['placeById'] = new Map()
      for (const records of sections) {
        const groupRange = { start: ids.length, end: ids.length }
        for (const record of records) {
          if (isEmptyValue(field, record.values[field.id])) continue
          placeById.set(record.id, { order: ids.length, groupRange })
          ids.push(record.id)
        }
        groupRange.end = ids.length
      }
      byField.set(field.id, { ids, placeById })
    }
    return byField
  }, [visibleFields, groups, collapsedGroups, derived])

  const [audioRequest, setAudioRequest] = useState<{
    recordId: string
    fieldId: string
    token: number
  } | null>(null)
  const audioTokenRef = useRef(0)

  const requestAudioPlay = useCallback(
    (fieldId: string, order: number, fromRecordId: string): void => {
      const recordId = audioPlaylists.get(fieldId)?.ids[order]
      if (!recordId) return
      // Follow the playlist down the table, unless the user has scrolled away
      // from it to look at something else.
      if (isRecordInView(fromRecordId)) ensureRecordVisible(recordId)
      setPlayedRecordId(recordId)
      audioTokenRef.current += 1
      setAudioRequest({ recordId, fieldId, token: audioTokenRef.current })
    },
    [audioPlaylists, ensureRecordVisible, isRecordInView]
  )

  // The player picks the request up while this update commits (a child's
  // effects run before its parent's), so clear it straight away: a row that
  // scrolls out of the window and back must not start playing again on the
  // strength of a request that was already served.
  useEffect(() => {
    if (audioRequest) setAudioRequest(null)
  }, [audioRequest])

  // ⌘C copies the checked rows, or the selected cell; ⌘V writes a block from
  // any spreadsheet in, starting at the selected cell.
  useGridClipboard({
    records: displayedRecords,
    fields: visibleFields,
    tables,
    selectedCell,
    selectedRowIds,
    update
  })

  const moveCell = useCallback(
    (cell: CellAddress, move: CellMove): void => {
      const rowIndex = displayedRecordIndexById.get(cell.recordId)
      const columnIndex = visibleFieldIndexById.get(cell.fieldId)
      if (rowIndex === undefined || columnIndex === undefined) return

      let nextRow = rowIndex
      let nextColumn = columnIndex
      if (move === 'next' || move === 'previous') {
        const currentIndex = rowIndex * visibleFields.length + columnIndex
        const nextIndex = currentIndex + (move === 'next' ? 1 : -1)
        if (nextIndex < 0 || nextIndex >= displayedRecords.length * visibleFields.length) return
        nextRow = Math.floor(nextIndex / visibleFields.length)
        nextColumn = nextIndex % visibleFields.length
      } else {
        if (move === 'up') nextRow -= 1
        if (move === 'down') nextRow += 1
        if (move === 'left') nextColumn -= 1
        if (move === 'right') nextColumn += 1
        if (
          nextRow < 0 ||
          nextRow >= displayedRecords.length ||
          nextColumn < 0 ||
          nextColumn >= visibleFields.length
        ) {
          return
        }
      }

      const recordId = displayedRecords[nextRow].id
      ensureRecordVisible(recordId)
      setSelectedCell({ recordId, fieldId: visibleFields[nextColumn].id })
    },
    [displayedRecordIndexById, visibleFieldIndexById, displayedRecords, visibleFields, ensureRecordVisible]
  )

  const handleGridKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    // React hands this keys pressed in a cell's popover and in the column menus
    // too, wherever in the page those are, and the header and checkboxes have
    // uses of their own for Enter and Space. Only keys from a cell are the grid's.
    if (!(event.target instanceof Element) || !event.target.closest('[data-grid-cell]')) return
    if (
      !selectedCell ||
      editingCell ||
      previewCell ||
      event.nativeEvent.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    ) {
      return
    }

    const moves: Partial<Record<string, CellMove>> = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right'
    }
    const arrowMove = moves[event.key]
    if (arrowMove) {
      event.preventDefault()
      moveCell(selectedCell, arrowMove)
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      moveCell(selectedCell, event.shiftKey ? 'previous' : 'next')
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      setSelectedCell(null)
      return
    }

    const fieldIdx = visibleFieldIndexById.get(selectedCell.fieldId)
    const recordIdx = displayedRecordIndexById.get(selectedCell.recordId)
    const field = fieldIdx !== undefined ? visibleFields[fieldIdx] : undefined
    const record = recordIdx !== undefined ? displayedRecords[recordIdx] : undefined
    if (!field || !record) return

    // Enter edits the cell, and once more moves on to the one below. Boxes and
    // stars have keys of their own and nothing to open, so there it just moves.
    const editable =
      !isComputedField(field.type) && field.type !== 'checkbox' && field.type !== 'rating'
    if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault()
      if (editable && !event.shiftKey) setEditingCell({ ...selectedCell })
      else if (event.key === 'Enter') moveCell(selectedCell, event.shiftKey ? 'up' : 'down')
      return
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      if (!isComputedField(field.type)) {
        update((p) => ops.setRecordsValue(p, [record.id], field.id, undefined))
      }
      return
    }

    if (event.key === ' ' && field.type !== 'checkbox') {
      const control = event.target.closest('[data-grid-cell-control]')
      const interactive = event.target.closest('a, button, [role="button"]')
      if (interactive && interactive !== control) return
      event.preventDefault()
      setPreviewCell({ ...selectedCell })
      return
    }

    if (event.key === ' ' && field.type === 'checkbox') {
      event.preventDefault()
      update((project) =>
        ops.setRecordValue(project, record.id, field.id, record.values[field.id] !== true)
      )
      return
    }

    if (field.type === 'rating' && /^[1-5]$/.test(event.key)) {
      event.preventDefault()
      const rating = Number(event.key)
      update((project) =>
        ops.setRecordValue(
          project,
          record.id,
          field.id,
          record.values[field.id] === rating ? undefined : rating
        )
      )
      return
    }

    const isTextField = field.type === 'text' || field.type === 'url'
    const isNumberCharacter = field.type === 'number' && /^[0-9eE+.-]$/.test(event.key)
    if (event.key.length === 1 && (isTextField || isNumberCharacter)) {
      event.preventDefault()
      setEditingCell({ ...selectedCell, seed: event.key })
    }
  }

  // A filter, hidden-field change, or remote deletion can remove the active
  // cell. Do not leave keyboard navigation pointing at an invisible address.
  useEffect(() => {
    if (selectedCell) {
      const recordIsVisible = displayedRecordIndexById.has(selectedCell.recordId)
      const fieldIsVisible = visibleFieldIndexById.has(selectedCell.fieldId)
      if (!recordIsVisible || !fieldIsVisible) {
        setSelectedCell(null)
        setEditingCell(null)
      }
    }
    if (previewCell) {
      const recordIsVisible = displayedRecordIndexById.has(previewCell.recordId)
      const fieldIsVisible = visibleFieldIndexById.has(previewCell.fieldId)
      if (!recordIsVisible || !fieldIsVisible) {
        setPreviewCell(null)
      }
    }
  }, [displayedRecordIndexById, previewCell, selectedCell, visibleFieldIndexById])

  const previewRecordIdx = previewCell
    ? displayedRecordIndexById.get(previewCell.recordId)
    : undefined
  const previewRecord = previewRecordIdx !== undefined ? displayedRecords[previewRecordIdx] : null
  const previewFieldIdx =
    previewCell && previewRecord ? visibleFieldIndexById.get(previewCell.fieldId) : undefined
  const previewField = previewFieldIdx !== undefined ? visibleFields[previewFieldIdx] : null

  // Counted over the rows on screen, which leaves out the ones in collapsed
  // groups as well as the ones a filter hides.
  const selectedVisibleCount = useMemo(() => {
    if (selectedRowIds.size === 0) return 0
    let count = 0
    for (let i = 0; i < displayedRecords.length; i++) {
      if (selectedRowIds.has(displayedRecords[i].id)) count++
    }
    return count
  }, [displayedRecords, selectedRowIds])
  const allVisibleSelected =
    displayedRecords.length > 0 && selectedVisibleCount === displayedRecords.length
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected

  const toggleRowSelected = useCallback(
    (recordId: string, checked: boolean, extend = false): void => {
      // Shift-clicking a row checkbox can also extend the browser's native text
      // selection across the grid. Keep only the table's range selection visible.
      if (extend) window.getSelection()?.removeAllRanges()

      const anchorId = rowSelectionAnchorRef.current
      const canExtend = extend && anchorId !== null && displayedRecordIndexById.has(anchorId)
      setSelectedRowIds((prev) =>
        updateRowSelection(prev, displayedRecordIds, anchorId, recordId, checked, canExtend)
      )
      if (!canExtend) rowSelectionAnchorRef.current = recordId
    },
    [displayedRecordIds, displayedRecordIndexById]
  )

  const toggleSelectAll = (checked: boolean): void => {
    rowSelectionAnchorRef.current = null
    setSelectedRowIds((prev) => {
      const next = new Set(prev)
      displayedRecords.forEach((r) => (checked ? next.add(r.id) : next.delete(r.id)))
      return next
    })
  }

  /** The checked rows on screen. Ones since hidden by a filter or a collapsed
   *  group stay checked, but nothing acts on rows that can't be seen. */
  const visibleSelectedIds = (): string[] =>
    displayedRecords.filter((r) => selectedRowIds.has(r.id)).map((r) => r.id)
  const hiddenSelectedCount = selectedRowIds.size - selectedVisibleCount

  const deleteSelectedRows = async (): Promise<void> => {
    const ids = visibleSelectedIds()
    if (!(await confirmDeleteRecords(ids.length))) return
    update((p) => ops.deleteRecords(p, ids))
    rowSelectionAnchorRef.current = null
  }

  /** Saves the field dialog, checking first if a new type would lose values. */
  const submitField = async (field: Field): Promise<void> => {
    if (!fieldDialog?.field) {
      const insertIndex = fieldDialog?.insertIndex
      const insertViewIndex = fieldDialog?.insertViewIndex
      update((p) => {
        const added = ops.addField(p, field, insertIndex)
        if (!config.fieldOrder || insertViewIndex === undefined) return added
        const nextOrder = orderedFields(p.fields, config.fieldOrder).map((f) => f.id)
        nextOrder.splice(Math.max(0, Math.min(nextOrder.length, insertViewIndex)), 0, field.id)
        return ops.patchView(added, view.id, (v) =>
          v.type === 'table' ? { ...v, config: { ...v.config, fieldOrder: nextOrder } } : v
        )
      })
      return
    }
    const { lost } = changeField(table, field, tables)
    if (lost > 0) {
      const confirmed = await window.api.showConfirmDialog({
        title: `Change “${field.name}”?`,
        message: `Change “${field.name}”?`,
        detail: `${lost} record${lost === 1 ? ' has a value' : 's have values'} here that ${fieldTypeInfo(field.type).label.toLowerCase()} can’t fully hold. What doesn’t fit will be cleared. You can undo this until the document is closed.`,
        confirmLabel: 'Change Field',
        cancelLabel: 'Cancel',
        destructive: true
      })
      if (!confirmed) return
    }
    update((p) => changeField(p, field, tables).table)
  }

  const confirmDeleteField = async (field: Field): Promise<void> => {
    const linked = tables.find((candidate) => candidate.id === field.relation?.tableId)?.name
    const confirmed = await window.api.showConfirmDialog({
      title: `Delete “${field.name}”?`,
      message: `Delete “${field.name}”?`,
      detail:
        field.type === 'relation'
          ? `This also removes its paired field from ${linked ? `“${linked}”` : 'the linked table'}.`
          : 'This removes the field and its values from every record.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      destructive: true
    })
    if (confirmed) update((p) => ops.deleteField(p, field.id))
  }

  const deleteSingleRecord = useCallback(
    async (recordId: string): Promise<void> => {
      if (!(await confirmDeleteRecords())) return
      update((p) => ops.deleteRecord(p, recordId))
    },
    [update]
  )

  const handleRowContextMenu = useCallback(
    async (record: RecordRow, e: React.MouseEvent): Promise<void> => {
      e.preventDefault()
      // Insert above/below splice into the underlying record order, which is
      // meaningless once a sort reorders how rows actually display.
      const isSorted = config.sorts.length > 0
      const action = await window.api.showContextMenu([
        { id: 'view', label: 'View Record' },
        { id: 'edit', label: 'Edit Record' },
        { id: 'sep-1', label: '', type: 'separator' },
        ...(isSorted
          ? []
          : [
              { id: 'insert-above', label: 'Insert Record Above' },
              { id: 'insert-below', label: 'Insert Record Below' }
            ]),
        { id: 'duplicate', label: 'Duplicate Record' },
        { id: 'sep-2', label: '', type: 'separator' },
        { id: 'delete', label: 'Delete Record…', danger: true }
      ])
      switch (action) {
        case 'insert-above':
          update((p) => ops.insertRecordAbove(p, record.id))
          break
        case 'insert-below':
          update((p) => ops.insertRecordBelow(p, record.id))
          break
        case 'duplicate':
          update((p) => ops.duplicateRecord(p, record.id))
          break
        case 'view':
          onOpenRecord(record.id)
          break
        case 'edit':
          onOpenRecord(record.id, true)
          break
        case 'delete':
          void deleteSingleRecord(record.id)
          break
      }
    },
    [config.sorts.length, update, onOpenRecord, deleteSingleRecord]
  )

  const patchConfig = useCallback(
    (patch: Partial<TableViewType['config']>): void => {
      update((p) =>
        ops.patchView(p, view.id, (v) =>
          v.type === 'table' ? { ...v, config: { ...v.config, ...patch } } : v
        )
      )
    },
    [update, view.id]
  )

  /** Sorts by a column first, leaving the view's other sorts to break ties. */
  const sortByField = (fieldId: string, direction: SortRule['direction'] | undefined): void => {
    const others = config.sorts.filter((s) => s.fieldId !== fieldId)
    patchConfig({ sorts: direction ? [{ fieldId, direction }, ...others] : others })
  }

  const titleFieldId = table.fields[0]?.id
  const columnWidth = useCallback(
    (fieldId: string): number =>
      liveWidth?.fieldId === fieldId
        ? liveWidth.width
        : (config.columnWidths?.[fieldId] ??
          (fieldId === titleFieldId ? DEFAULT_TITLE_WIDTH : DEFAULT_COLUMN_WIDTH)),
    [liveWidth, config.columnWidths, titleFieldId]
  )

  const handleSummaryChange = useCallback(
    (fieldId: string, key: NonNullable<TableViewType['config']['summaries']>[string]) =>
      patchConfig({ summaries: { ...config.summaries, [fieldId]: key } }),
    [patchConfig, config.summaries]
  )

  // Drop the local drag override only once the persisted config has actually
  // caught up to it — clearing it eagerly on mouseup can render one frame
  // against the still-stale prop value, flashing back to the old width
  // before the update lands.
  useEffect(() => {
    if (liveWidth && config.columnWidths?.[liveWidth.fieldId] === liveWidth.width) {
      setLiveWidth(null)
    }
  }, [config.columnWidths, liveWidth])

  const startResize = (fieldId: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const startWidth = columnWidth(fieldId)
    const clamp = (w: number): number =>
      Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, w))

    const onMove = (ev: MouseEvent): void => {
      setLiveWidth({ fieldId, width: clamp(startWidth + (ev.clientX - startX)) })
    }
    const onUp = (ev: MouseEvent): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      const width = clamp(startWidth + (ev.clientX - startX))
      setLiveWidth({ fieldId, width })
      patchConfig({ columnWidths: { ...config.columnWidths, [fieldId]: width } })
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const moveFieldTo = (field: Field, target?: Field): (() => void) | undefined =>
    target && (() => update((p) => ops.moveViewField(p, view.id, field.id, target.id)))

  const frozenCount = Math.min(config.frozenColumns ?? 1, visibleFields.length)
  const columnWidths = useMemo(
    () => visibleFields.map((f) => columnWidth(f.id)),
    [visibleFields, columnWidth]
  )
  const stickyLefts = useMemo(() => {
    const lefts: (number | undefined)[] = new Array(visibleFields.length)
    let offset = GUTTER_WIDTH
    for (let i = 0; i < visibleFields.length; i++) {
      if (i < frozenCount) {
        lefts[i] = offset
        offset += columnWidths[i]
      } else {
        lefts[i] = undefined
      }
    }
    return lefts
  }, [visibleFields.length, frozenCount, columnWidths])

  const startColumnDrag = (
    field: Field,
    fromIndex: number,
    event: React.MouseEvent<HTMLButtonElement>,
    onDragActivate: () => void,
    onDragFinish: (didDrag: boolean) => void
  ): void => {
    dragCleanupRef.current?.()
    const gridEl = gridRef.current
    if (!gridEl) return

    const startX = event.clientX
    const startY = event.clientY
    let lastClientX = startX
    let active = false
    let rafId: number | null = null
    let prevCursor = ''
    let prevUserSelect = ''
    const ghostWidth = Math.min(columnWidth(field.id), 240)

    const computeState = (clientX: number): ColumnDragState => {
      const gridRect = gridEl.getBoundingClientRect()
      const lastFrozenEl =
        frozenCount > 0 ? headerRefs.current.get(visibleFields[frozenCount - 1].id) : undefined
      const frozenRight = lastFrozenEl
        ? lastFrozenEl.getBoundingClientRect().right
        : gridRect.left + GUTTER_WIDTH

      let insertIndex = visibleFields.length
      for (let i = 0; i < visibleFields.length; i++) {
        const el = headerRefs.current.get(visibleFields[i].id)
        if (!el) continue
        const rect = el.getBoundingClientRect()
        const isFrozenCol = i < frozenCount
        if (!isFrozenCol && rect.right <= frozenRight) continue
        const visibleLeft = Math.max(rect.left, isFrozenCol ? gridRect.left : frozenRight)
        const visibleRight = Math.min(rect.right, gridRect.right)
        if (visibleRight <= visibleLeft) continue
        const midpoint = (visibleLeft + visibleRight) / 2
        if (clientX < midpoint) {
          insertIndex = i
          break
        }
      }

      const isNoOp = insertIndex === fromIndex || insertIndex === fromIndex + 1
      let indicatorX: number | null = null
      if (!isNoOp) {
        if (insertIndex < visibleFields.length) {
          const targetRect = headerRefs.current
            .get(visibleFields[insertIndex].id)
            ?.getBoundingClientRect()
          const rawX = targetRect?.left ?? gridRect.left
          const minX = frozenCount > 0 && insertIndex >= frozenCount ? frozenRight : gridRect.left
          indicatorX = Math.max(minX, Math.min(gridRect.right, rawX))
        } else {
          const lastRect = headerRefs.current
            .get(visibleFields[visibleFields.length - 1].id)
            ?.getBoundingClientRect()
          const rawX = lastRect?.right ?? gridRect.right
          indicatorX = Math.max(gridRect.left, Math.min(gridRect.right, rawX))
        }
      }

      return {
        fieldId: field.id,
        fromIndex,
        insertIndex: isNoOp ? null : insertIndex,
        indicatorX,
        pointerX: clientX,
        ghostWidth,
        gridTop: gridRect.top,
        gridBottom: gridRect.top + gridEl.clientHeight,
        gridLeft: gridRect.left,
        gridRight: gridRect.right
      }
    }

    const stopAutoScroll = (): void => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      }
    }

    const tickAutoScroll = (): void => {
      if (!active) {
        rafId = null
        return
      }
      const gridRect = gridEl.getBoundingClientRect()
      const lastFrozenEl =
        frozenCount > 0 ? headerRefs.current.get(visibleFields[frozenCount - 1].id) : undefined
      const frozenRight = lastFrozenEl
        ? lastFrozenEl.getBoundingClientRect().right
        : gridRect.left + GUTTER_WIDTH
      const edge = 36
      const maxScroll = Math.max(0, gridEl.scrollWidth - gridEl.clientWidth)
      let delta = 0
      if (lastClientX > frozenRight && lastClientX < frozenRight + edge && gridEl.scrollLeft > 0) {
        delta = -Math.ceil(((frozenRight + edge - lastClientX) / edge) * 14)
      } else if (lastClientX > gridRect.right - edge && gridEl.scrollLeft < maxScroll) {
        delta = Math.ceil((Math.min(lastClientX - (gridRect.right - edge), edge) / edge) * 14)
      }
      if (delta !== 0) {
        const nextScroll = Math.max(0, Math.min(maxScroll, gridEl.scrollLeft + delta))
        if (nextScroll !== gridEl.scrollLeft) {
          gridEl.scrollLeft = nextScroll
          if (summaryBarRef.current) summaryBarRef.current.scrollLeft = nextScroll
          setColumnDrag(computeState(lastClientX))
        }
      }
      rafId = window.requestAnimationFrame(tickAutoScroll)
    }

    const cleanup = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('keydown', onKeyDown, true)
      stopAutoScroll()
      if (active) {
        document.body.style.cursor = prevCursor
        document.body.style.userSelect = prevUserSelect
      }
      dragCleanupRef.current = null
    }

    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key !== 'Escape') return
      if (active) {
        ev.preventDefault()
        ev.stopPropagation()
      }
      const didDrag = active
      cleanup()
      setColumnDrag(null)
      onDragFinish(didDrag)
    }

    const onMove = (ev: MouseEvent): void => {
      lastClientX = ev.clientX
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return
        active = true
        prevCursor = document.body.style.cursor
        prevUserSelect = document.body.style.userSelect
        document.body.style.cursor = 'grabbing'
        document.body.style.userSelect = 'none'
        window.getSelection()?.removeAllRanges()
        onDragActivate()
        rafId = window.requestAnimationFrame(tickAutoScroll)
      }
      setColumnDrag(computeState(ev.clientX))
    }

    const onUp = (ev: MouseEvent): void => {
      const didDrag = active
      const finalState = didDrag ? computeState(ev.clientX) : null
      cleanup()
      setColumnDrag(null)
      onDragFinish(didDrag)
      if (!finalState || finalState.insertIndex === null) return
      const targetIndex =
        finalState.insertIndex > fromIndex ? finalState.insertIndex - 1 : finalState.insertIndex
      const targetField = visibleFields[targetIndex]
      if (!targetField || targetField.id === field.id) return
      update((p) => ops.moveViewField(p, view.id, field.id, targetField.id))
    }

    dragCleanupRef.current = cleanup
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('keydown', onKeyDown, true)
  }

  const toggleGroupCollapsed = (groupKey: string): void => {
    const next = new Set(collapsedGroups)
    if (next.has(groupKey)) next.delete(groupKey)
    else {
      next.add(groupKey)
      // Collapsed from partway down, by its stuck heading: go back to where
      // the heading belongs, or the rows leaving would drop us in a later group.
      const el = gridRef.current
      const heading = rows.items.find((row) => row.kind === 'group' && row.key === groupKey)
      if (el && heading && el.scrollTop > heading.top) el.scrollTop = heading.top
    }
    patchConfig({ collapsedGroups: next.size > 0 ? [...next] : undefined })
  }

  const groupableFields = table.fields.filter(
    (f) =>
      f.type !== 'image' && f.type !== 'audio' && f.type !== 'video' && f.type !== 'attachment'
  )

  const handleCellSelect = useCallback((recordId: string, fieldId: string) => {
    setSelectedCell({ recordId, fieldId })
  }, [])
  const handleCellEdit = useCallback((recordId: string, fieldId: string, seed?: string) => {
    setSelectedCell({ recordId, fieldId })
    setEditingCell({ recordId, fieldId, seed })
  }, [])
  const handleCellCommit = useCallback(
    (recordId: string, fieldId: string, move?: CellMove) => {
      setEditingCell(null)
      if (move) moveCell({ recordId, fieldId }, move)
    },
    [moveCell]
  )
  const handleCellCancel = useCallback(() => setEditingCell(null), [])

  const handleGridScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget
      if (summaryBarRef.current) summaryBarRef.current.scrollLeft = el.scrollLeft
      const nextTop = el.scrollTop
      if (nextTop === scrollTopRef.current) return
      scrollTopRef.current = nextTop
      const next = computeRange(rows.items, nextTop, viewportHeightRef.current)
      setWindowRange((prev) =>
        prev.first === next.first && prev.last === next.last ? prev : next
      )
    },
    [rows.items, computeRange]
  )

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-0.5 border-b px-3">
        <FieldsPopover
          fields={viewFields}
          hiddenFieldIds={config.hiddenFieldIds}
          onChange={(hiddenFieldIds) => patchConfig({ hiddenFieldIds })}
          onReorder={(fieldOrder) => patchConfig({ fieldOrder })}
        />
        <FilterPopover
          fields={table.fields}
          filters={config.filters}
          match={config.filterMatch}
          onMatchChange={(filterMatch) => patchConfig({ filterMatch })}
          onChange={(filters) => patchConfig({ filters })}
        />
        <SortPopover
          fields={table.fields}
          sorts={config.sorts}
          onChange={(sorts) => patchConfig({ sorts })}
        />
        <GroupSelect
          fields={groupableFields}
          value={config.groupByFieldId}
          onChange={(groupByFieldId) =>
            patchConfig({ groupByFieldId, collapsedGroups: undefined })
          }
        >
          {groups && groups.length > 0 && (
            <>
              <DropdownMenuItem
                onClick={() => patchConfig({ collapsedGroups: groups.map((g) => g.key) })}
              >
                Collapse All Groups
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => patchConfig({ collapsedGroups: undefined })}>
                Expand All Groups
              </DropdownMenuItem>
            </>
          )}
        </GroupSelect>
        <ColorPopover
          fields={table.fields}
          rules={config.colorRules}
          onChange={(colorRules) => patchConfig({ colorRules })}
        />
        <RowHeightSelect
          value={config.rowHeight}
          onChange={(rowHeight) => patchConfig({ rowHeight })}
        />
        <div className="ml-auto flex items-center gap-2">
          {selectedVisibleCount > 0 && (
            <>
              <span
                className="text-xs text-muted-foreground"
                title={
                  hiddenSelectedCount > 0
                    ? 'Rows hidden by a filter or a collapsed group stay as they are.'
                    : undefined
                }
              >
                {selectedVisibleCount} selected
                {hiddenSelectedCount > 0 && ` (${hiddenSelectedCount} more hidden)`}
              </span>
              <BulkEditPopover
                projectId={projectId}
                fields={table.fields}
                count={selectedVisibleCount}
                onApply={(fieldId, value, mode) => {
                  const ids = visibleSelectedIds()
                  update((p) => ops.setRecordsValue(p, ids, fieldId, value, mode))
                }}
              />
              <Button
                variant="destructive"
                size="sm"
                onClick={() => void deleteSelectedRows()}
              >
                <Trash2 className="size-3.5" />
                Delete
              </Button>
            </>
          )}
          <ViewFindControl find={find} />
        </div>
      </div>

      <div
        ref={gridRef}
        className="min-h-0 flex-1 overflow-auto"
        // Tabbing to a control scrolls it clear of what's stuck to the top.
        style={{ scrollPaddingTop: HEADER_HEIGHT + (groups ? GROUP_HEADER_HEIGHT : 0) }}
        // The summary bar sits outside this container so it stays pinned to the
        // bottom; keeping its scroll position in step is what lines its cells up
        // with the columns.
        onScroll={handleGridScroll}
        onKeyDown={handleGridKeyDown}
      >
        <table ref={tableRef} className="min-w-full table-fixed border-separate border-spacing-0 text-sm">
          <thead className="sticky top-0 z-10 bg-background">
            <tr>
              <th className="sticky left-0 z-30 h-8 w-11 min-w-11 border-b border-r bg-background">
                {derived.length > 0 && (
                  <div className="flex h-full items-center justify-center">
                    <Checkbox
                      checked={allVisibleSelected}
                      indeterminate={someVisibleSelected}
                      onCheckedChange={(checked) => toggleSelectAll(checked === true)}
                      aria-label="Select all records"
                    />
                  </div>
                )}
              </th>
              {visibleFields.map((field, columnIndex) => (
                <ColumnHeader
                  key={field.id}
                  field={field}
                  width={columnWidth(field.id)}
                  stickyLeft={stickyLefts[columnIndex]}
                  isLastFrozen={frozenCount > 0 && columnIndex === frozenCount - 1}
                  frozen={frozenCount > 0}
                  playback={config.audioPlayback?.[field.id]}
                  grouped={groups !== null}
                  onPlaybackChange={(playback) =>
                    patchConfig({
                      audioPlayback: { ...config.audioPlayback, [field.id]: playback }
                    })
                  }
                  onEdit={() => setFieldDialog({ field })}
                  sort={config.sorts.find((s) => s.fieldId === field.id)?.direction}
                  onSort={(direction) => sortByField(field.id, direction)}
                  onHide={
                    visibleFields.length > 1
                      ? () => patchConfig({ hiddenFieldIds: [...config.hiddenFieldIds, field.id] })
                      : undefined
                  }
                  onInsert={(offset) =>
                    setFieldDialog({
                      insertIndex: table.fields.findIndex((f) => f.id === field.id) + offset,
                      insertViewIndex: viewFields.findIndex((f) => f.id === field.id) + offset
                    })
                  }
                  // Moves the field past its visible neighbour within this view's column order.
                  onMoveLeft={moveFieldTo(field, visibleFields[columnIndex - 1])}
                  onMoveRight={moveFieldTo(field, visibleFields[columnIndex + 1])}
                  isTitle={table.fields[0]?.id === field.id}
                  onUseAsTitle={
                    canNameRecords(field.type)
                      ? () => update((p) => ops.setTitleField(p, field.id))
                      : undefined
                  }
                  onFreezeToHere={() => patchConfig({ frozenColumns: columnIndex + 1 })}
                  onUnfreeze={() => patchConfig({ frozenColumns: 0 })}
                  onDelete={table.fields.length > 1 ? () => void confirmDeleteField(field) : undefined}
                  onResizeStart={startResize(field.id)}
                  headerRef={(el) => {
                    if (el) headerRefs.current.set(field.id, el)
                    else headerRefs.current.delete(field.id)
                  }}
                  isDragging={columnDrag?.fieldId === field.id}
                  onStartDrag={
                    visibleFields.length > 1
                      ? (event, onDragActivate, onDragFinish) =>
                          startColumnDrag(field, columnIndex, event, onDragActivate, onDragFinish)
                      : undefined
                  }
                />
              ))}
              {/* Unconstrained trailing column: absorbs leftover width so the fixed
                  data columns above never get stretched or squeezed to compensate. */}
              <th className="h-8 border-b p-0 text-left">
                <button
                  className="flex h-full w-11 items-center justify-center text-muted-foreground outline-none hover:text-foreground"
                  onClick={() => setFieldDialog({})}
                  title="New Field"
                >
                  <Plus className="size-4" />
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {topSpacer > 0 && <SpacerRow height={topSpacer} colSpan={visibleFields.length + 2} />}
            {mountedRows.map((row, index) => {
              const gap = gapAfter(index)
              return (
                <Fragment key={row.kind === 'group' ? `group:${row.key}` : row.record.id}>
                  {row.kind === 'group' ? (
                    <GroupHeadingRow
                      group={row.group}
                      extent={row.extent}
                      collapsed={collapsedGroups.has(row.key)}
                      onToggle={() => toggleGroupCollapsed(row.key)}
                      colSpan={visibleFields.length + 2}
                    />
                  ) : (
                    <TableRecordRow
                      projectId={projectId}
                      viewId={view.id}
                      record={row.record}
                      number={row.number}
                      isSelected={selectedRowIds.has(row.record.id)}
                      visibleFields={visibleFields}
                      allFields={table.fields}
                      tables={tables}
                      today={today}
                      colorRules={config.colorRules}
                      heightInfo={heightInfo}
                      columnWidths={columnWidths}
                      stickyLefts={stickyLefts}
                      frozenCount={frozenCount}
                      audioPlaylists={audioPlaylists}
                      audioPlaybackConfig={config.audioPlayback}
                      audioRequestFieldId={
                        audioRequest?.recordId === row.record.id ? audioRequest.fieldId : undefined
                      }
                      audioRequestToken={
                        audioRequest?.recordId === row.record.id ? audioRequest.token : undefined
                      }
                      requestAudioPlay={requestAudioPlay}
                      onAudioPlay={setPlayedRecordId}
                      selectedFieldId={
                        selectedCell?.recordId === row.record.id ? selectedCell.fieldId : undefined
                      }
                      editingFieldId={
                        editingCell?.recordId === row.record.id ? editingCell.fieldId : undefined
                      }
                      editingSeed={
                        editingCell?.recordId === row.record.id ? editingCell.seed : undefined
                      }
                      matchedFields={matchedFieldsByRecordId?.get(row.record.id)}
                      activeFindFieldId={
                        activeMatch?.recordId === row.record.id ? activeMatch.fieldId : undefined
                      }
                      update={update}
                      onToggleRowSelected={toggleRowSelected}
                      onContextMenu={handleRowContextMenu}
                      onCellSelect={handleCellSelect}
                      onCellEdit={handleCellEdit}
                      onCellCommit={handleCellCommit}
                      onCellCancel={handleCellCancel}
                      onOpenRecord={onOpenRecord}
                    />
                  )}
                  {gap > 0 && <SpacerRow height={gap} colSpan={visibleFields.length + 2} />}
                </Fragment>
              )
            })}
            {derived.length === 0 && table.records.length > 0 && (
              <tr>
                <td colSpan={visibleFields.length + 2} className="border-b p-0">
                  <NoMatches
                    className="sticky left-0 h-11 w-fit px-3"
                    onClear={() => patchConfig({ filters: [] })}
                  />
                </td>
              </tr>
            )}
            <tr>
              <td colSpan={visibleFields.length + 2} className="p-0">
                <button
                  className="flex h-9 w-full items-center px-3 text-sm text-muted-foreground hover:bg-muted/40 hover:text-foreground"
                  onClick={() => update((p) => ops.addRecord(p))}
                >
                  {/* Stays put when the table is scrolled sideways. */}
                  <span className="sticky left-3 flex items-center gap-1.5">
                    <Plus className="size-3.5" />
                    New Record
                  </span>
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <SummaryBar
        fields={visibleFields}
        records={derived}
        tables={tables}
        summaries={config.summaries}
        columnWidth={columnWidth}
        gutterWidth={GUTTER_WIDTH}
        frozenCount={frozenCount}
        onChange={handleSummaryChange}
        scrollRef={summaryBarRef}
      />

      <CellPreviewDialog
        field={previewField}
        value={previewField && previewRecord ? cellValue(previewField, previewRecord) : undefined}
        onClose={() => setPreviewCell(null)}
      />

      {columnDrag && (() => {
        const draggedField = visibleFields.find((f) => f.id === columnDrag.fieldId)
        if (!draggedField) return null
        const draggedInfo = fieldTypeInfo(draggedField.type)
        const ghostLeft = Math.max(
          columnDrag.gridLeft,
          Math.min(columnDrag.gridRight - columnDrag.ghostWidth, columnDrag.pointerX - columnDrag.ghostWidth / 2)
        )
        return (
          <>
            <div
              aria-hidden
              className="pointer-events-none fixed z-50 flex h-8 items-center gap-1.5 rounded-md border bg-popover px-2 text-sm font-medium text-foreground shadow-md opacity-95"
              style={{
                top: columnDrag.gridTop,
                left: ghostLeft,
                width: columnDrag.ghostWidth
              }}
            >
              <draggedInfo.icon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{draggedField.name}</span>
            </div>
            {columnDrag.indicatorX !== null && (
              <div
                aria-hidden
                className="pointer-events-none fixed z-40 w-0.5 bg-ring"
                style={{
                  top: columnDrag.gridTop,
                  left: columnDrag.indicatorX - 1,
                  height: columnDrag.gridBottom - columnDrag.gridTop
                }}
              />
            )}
          </>
        )
      })()}

      <FieldDialog
        open={fieldDialog !== null}
        onOpenChange={(open) => !open && setFieldDialog(null)}
        field={fieldDialog?.field}
        siblings={table.fields}
        sampleRecord={table.records[0]}
        onSubmit={(field) => void submitField(field)}
      />
    </div>
  )
}

/** Memoized grid row so moving selection, scrolling across a row boundary, or
 *  editing a single record leaves every unaffected row untouched. */
const TableRecordRow = memo(function TableRecordRow({
  projectId,
  viewId,
  record,
  number,
  isSelected,
  visibleFields,
  allFields,
  tables,
  today,
  colorRules,
  heightInfo,
  columnWidths,
  stickyLefts,
  frozenCount,
  audioPlaylists,
  audioPlaybackConfig,
  audioRequestFieldId,
  audioRequestToken,
  requestAudioPlay,
  onAudioPlay,
  selectedFieldId,
  editingFieldId,
  editingSeed,
  matchedFields,
  activeFindFieldId,
  update,
  onToggleRowSelected,
  onContextMenu,
  onCellSelect,
  onCellEdit,
  onCellCommit,
  onCellCancel,
  onOpenRecord
}: {
  projectId: string
  viewId: string
  record: RecordRow
  number: number
  isSelected: boolean
  visibleFields: Field[]
  allFields: Field[]
  tables: Table[]
  today: string
  colorRules: TableViewType['config']['colorRules']
  heightInfo: RowHeightInfo
  columnWidths: number[]
  stickyLefts: (number | undefined)[]
  frozenCount: number
  audioPlaylists: Map<string, AudioPlaylist>
  audioPlaybackConfig: TableViewType['config']['audioPlayback']
  audioRequestFieldId?: string
  audioRequestToken?: number
  requestAudioPlay: (fieldId: string, order: number, fromRecordId: string) => void
  onAudioPlay: (recordId: string) => void
  selectedFieldId?: string
  editingFieldId?: string
  editingSeed?: string
  matchedFields?: Set<string>
  activeFindFieldId?: string
  update: TableUpdater
  onToggleRowSelected: (recordId: string, checked: boolean, extend?: boolean) => void
  onContextMenu: (record: RecordRow, e: React.MouseEvent) => Promise<void>
  onCellSelect: (recordId: string, fieldId: string) => void
  onCellEdit: (recordId: string, fieldId: string, seed?: string) => void
  onCellCommit: (recordId: string, fieldId: string, move?: CellMove) => void
  onCellCancel: () => void
  onOpenRecord: (recordId: string) => void
}): React.JSX.Element {
  const colors = recordColors(record, colorRules, allFields, today, tables)

  return (
    <tr
      className={cn(
        'group/row border-b transition-colors hover:bg-muted/40',
        colors.row && !isSelected && ROW_TINT_CLASSES[colors.row],
        isSelected && 'bg-accent/40'
      )}
      onContextMenu={(e) => void onContextMenu(record, e)}
    >
      <td
        className={cn(
          heightInfo.rowClass,
          'sticky left-0 z-[2] w-11 min-w-11 border-b border-r text-center',
          heightInfo.lineClamp > 1 ? 'align-top pt-1.5' : 'align-middle',
          isSelected
            ? 'bg-[color-mix(in_oklch,var(--accent)_40%,var(--background))]'
            : colors.row
              ? STICKY_ROW_TINT_CLASSES[colors.row]
              : 'bg-background group-hover/row:bg-[color-mix(in_oklch,var(--muted)_40%,var(--background))]'
        )}
      >
        <span
          className={cn(
            'text-xs tabular-nums text-muted-foreground',
            isSelected ? 'invisible' : 'group-hover/row:invisible'
          )}
        >
          {number}
        </span>
        <div
          className={cn(
            'absolute inset-0 justify-center',
            heightInfo.lineClamp > 1 ? 'items-start pt-1.5' : 'items-center',
            isSelected ? 'flex' : 'hidden group-hover/row:flex'
          )}
        >
          <Checkbox
            checked={isSelected}
            onMouseDown={(event) => {
              if (event.shiftKey) event.preventDefault()
            }}
            onCheckedChange={(checked, details) =>
              onToggleRowSelected(
                record.id,
                checked === true,
                (details.event instanceof MouseEvent ||
                  details.event instanceof KeyboardEvent) &&
                  details.event.shiftKey
              )
            }
            aria-label={`Select record ${number}`}
          />
        </div>
      </td>
      {visibleFields.map((field, columnIndex) => {
        let audioPlayback: AudioPlayback | undefined
        if (field.type === 'audio') {
          const playlist = audioPlaylists.get(field.id)
          const place = playlist?.placeById.get(record.id)
          const cfg = audioPlaybackConfig?.[field.id]
          audioPlayback = {
            groupId: `${viewId}:${field.id}`,
            order: place?.order ?? 0,
            total: playlist?.ids.length ?? 0,
            groupRange: place?.groupRange ?? { start: 0, end: 0 },
            autoPlayNext: cfg?.autoPlayNext ?? true,
            repeatMode: cfg?.repeatMode ?? 'off',
            shuffleMode: cfg?.shuffleMode ?? 'off',
            requestPlay: (order) => requestAudioPlay(field.id, order, record.id),
            onPlay: () => onAudioPlay(record.id),
            autoPlayToken: audioRequestFieldId === field.id ? audioRequestToken : undefined
          }
        }
        return (
          <TableCell
            key={field.id}
            projectId={projectId}
            field={field}
            record={record}
            update={update}
            heightInfo={heightInfo}
            width={columnWidths[columnIndex]}
            stickyLeft={stickyLefts[columnIndex]}
            isLastFrozen={frozenCount > 0 && columnIndex === frozenCount - 1}
            rowColor={colors.row}
            cellColor={colors.cells[field.id]}
            rowSelected={isSelected}
            audioPlayback={audioPlayback}
            selected={selectedFieldId === field.id}
            editing={editingFieldId === field.id}
            editSeed={editingFieldId === field.id ? editingSeed : undefined}
            findMatched={matchedFields !== undefined && matchedFields.has(field.id)}
            findActive={activeFindFieldId === field.id}
            onSelect={onCellSelect}
            onEdit={onCellEdit}
            onCommit={onCellCommit}
            onCancel={onCellCancel}
            onOpenRecord={columnIndex === 0 ? onOpenRecord : undefined}
          />
        )
      })}
      <td />
    </tr>
  )
})

/** Takes up the height of the rows left unrendered at its place. */
function SpacerRow({ height, colSpan }: { height: number; colSpan: number }): React.JSX.Element {
  return (
    <tr aria-hidden>
      <td colSpan={colSpan} style={{ height }} className="p-0" />
    </tr>
  )
}

/** Fixed height (`h-8`, matching GROUP_HEADER_HEIGHT): the row layout the
 *  window is computed from has to know how tall this is without measuring it. */
const GroupHeadingRow = memo(function GroupHeadingRow({
  group,
  extent,
  collapsed,
  onToggle,
  colSpan
}: {
  group: RecordGroup
  /** Height of the whole group, which the heading sticks within. */
  extent: number
  collapsed: boolean
  onToggle: () => void
  colSpan: number
}): React.JSX.Element {
  const Icon = collapsed ? ChevronRight : ChevronDown
  return (
    <tr>
      <td colSpan={colSpan} className="relative h-8 p-0">
        {/* Laid over the group's rows: the heading sticks to the top of it,
            and is pushed out by the next one as the group ends. */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-[5]" style={{ height: extent }}>
          {/* Opaque, since rows pass beneath it. */}
          <div
            className="pointer-events-auto sticky h-8 border-b bg-[color-mix(in_oklch,var(--muted)_60%,var(--background))]"
            style={{ top: HEADER_HEIGHT }}
          >
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={!collapsed}
              className="sticky left-0 inline-flex h-full items-center gap-2 px-3 text-left hover:text-foreground"
            >
              <Icon className="size-3.5 shrink-0 text-muted-foreground" />
              {group.choice ? (
                <ChoiceBadge choice={group.choice} />
              ) : (
                <span className="text-xs font-medium">{group.label}</span>
              )}
              <span className="text-xs tabular-nums text-muted-foreground">
                {group.records.length}
              </span>
            </button>
          </div>
        </div>
      </td>
    </tr>
  )
})
