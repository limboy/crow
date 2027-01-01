import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown } from 'lucide-react'
import type {
  AudioPlaybackConfig,
  Field,
  SortRule
} from '@shared/types'
import { fieldTypeInfo, sortLabels } from '@/lib/fields'
import { showMenu, type MenuEntry } from '@/lib/nativeMenu'
import { cn } from '@/lib/utils'

/** A column's heading: the field's name, its menu, and the resize handle. */
export function ColumnHeader({
  field,
  width,
  stickyLeft,
  isLastFrozen,
  frozen,
  playback,
  grouped,
  onPlaybackChange,
  onEdit,
  sort,
  onSort,
  onHide,
  onInsert,
  onMoveLeft,
  onMoveRight,
  isTitle,
  onUseAsTitle,
  onFreezeToHere,
  onUnfreeze,
  onDelete,
  onResizeStart,
  headerRef,
  isDragging = false,
  onStartDrag
}: {
  field: Field
  width: number
  /** When set, pins this header column horizontally at `left: stickyLeft`. */
  stickyLeft?: number
  /** Marks the right edge of the frozen pane with a subtle divider shadow. */
  isLastFrozen?: boolean
  frozen?: boolean
  playback?: AudioPlaybackConfig
  /** Whether the view is grouped, so an audio column can stay in a group. */
  grouped: boolean
  onPlaybackChange: (playback: AudioPlaybackConfig) => void
  onEdit: () => void
  /** Which way the view is sorted by this field, if it is. */
  sort?: SortRule['direction']
  /** Sorts by this field ahead of any others; undefined stops sorting by it. */
  onSort: (direction: SortRule['direction'] | undefined) => void
  /** Unset for the only field on show. */
  onHide?: () => void
  /** Adds a field beside this one: 0 puts it to the left, 1 to the right. */
  onInsert: (offset: 0 | 1) => void
  /** Unset at the edge of the table, where there's nowhere to move to. */
  onMoveLeft?: () => void
  onMoveRight?: () => void
  /** Whether records go by this field where they're shown by name. */
  isTitle?: boolean
  /** Unset for a field that can't name a record. */
  onUseAsTitle?: () => void
  onFreezeToHere?: () => void
  onUnfreeze?: () => void
  /** Unset for a table's only field, which has to stay. */
  onDelete?: () => void
  onResizeStart: (event: React.MouseEvent) => void
  /** Registers this `<th>` element for drag-to-reorder hit testing. */
  headerRef?: (element: HTMLTableCellElement | null) => void
  /** Dims the column header while it is being dragged. */
  isDragging?: boolean
  /** Starts tracking a pointer drag from the header button; click still opens the menu. */
  onStartDrag?: (
    event: React.MouseEvent<HTMLButtonElement>,
    onDragActivate: () => void,
    onDragFinish: (didDrag: boolean) => void
  ) => void
}): React.JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false)
  const didDragRef = useRef(false)
  const resetTimerRef = useRef<number | null>(null)
  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current)
    }
  }, [])
  const info = fieldTypeInfo(field.type)
  const labels = sortLabels(field)
  const SortIcon = sort === 'asc' ? ArrowUp : ArrowDown

  const entries: MenuEntry[] = [
    { label: 'Edit Field…', run: onEdit },
    (isTitle || onUseAsTitle) && {
      label: 'Use as Title',
      checked: isTitle === true,
      run: isTitle ? undefined : onUseAsTitle
    },
    '-',
    ...(field.type === 'audio' ? playbackEntries(playback, grouped, onPlaybackChange) : []),
    '-',
    ...(['asc', 'desc'] as const).map((direction) => ({
      label: `Sort ${labels[direction]}`,
      checked: sort === direction,
      run: () => onSort(sort === direction ? undefined : direction)
    })),
    '-',
    { label: 'Insert Field Before…', run: () => onInsert(0) },
    { label: 'Insert Field After…', run: () => onInsert(1) },
    '-',
    (onMoveLeft || onMoveRight) && { label: 'Move Left', run: onMoveLeft },
    (onMoveLeft || onMoveRight) && { label: 'Move Right', run: onMoveRight },
    '-',
    onFreezeToHere && {
      label: 'Freeze Up to Here',
      checked: isLastFrozen === true,
      run: onFreezeToHere
    },
    frozen && onUnfreeze && { label: 'Unfreeze Columns', run: onUnfreeze },
    '-',
    onHide && { label: 'Hide Field', run: onHide },
    onDelete && { label: 'Delete Field…', run: onDelete }
  ]
  const openMenu = async (anchor?: Element): Promise<void> => {
    setMenuOpen(true)
    await showMenu(entries, anchor)
    setMenuOpen(false)
  }

  return (
    <th
      ref={headerRef}
      aria-sort={sort && (sort === 'asc' ? 'ascending' : 'descending')}
      style={{
        width,
        minWidth: width,
        maxWidth: width,
        ...(stickyLeft !== undefined ? { left: stickyLeft } : undefined)
      }}
      className={cn(
        'h-8 border-b border-r p-0 text-left font-normal',
        stickyLeft !== undefined ? 'sticky z-20 bg-background' : 'relative',
        isLastFrozen && 'shadow-[2px_0_4px_-2px_rgba(0,0,0,0.14)] dark:shadow-[2px_0_4px_-2px_rgba(0,0,0,0.45)]',
        isDragging && 'opacity-45'
      )}
    >
      <button
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onContextMenu={(event) => {
          event.preventDefault()
          void openMenu()
        }}
        onMouseDown={(event) => {
          if (!onStartDrag || event.button !== 0 || event.ctrlKey) return
          // The menu waits for the click, so dragging the header never opens it.
          if (resetTimerRef.current !== null) {
            window.clearTimeout(resetTimerRef.current)
            resetTimerRef.current = null
          }
          didDragRef.current = false
          onStartDrag(
            event,
            () => {
              didDragRef.current = true
            },
            (didDrag) => {
              if (!didDrag) return
              // Clear on the next task in case mouseup occurred outside this button
              // and no trailing click event fires to consume the flag.
              resetTimerRef.current = window.setTimeout(() => {
                didDragRef.current = false
                resetTimerRef.current = null
              }, 0)
            }
          )
        }}
        onClick={(event) => {
          if (didDragRef.current) {
            if (resetTimerRef.current !== null) {
              window.clearTimeout(resetTimerRef.current)
              resetTimerRef.current = null
            }
            didDragRef.current = false
            return
          }
          void openMenu(event.currentTarget)
        }}
        className="group/header flex h-full w-full items-center gap-1.5 px-2 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-expanded:bg-accent aria-expanded:text-foreground"
      >
        <info.icon className="size-3.5 shrink-0" />
        <span className="truncate">{field.name}</span>
        {sort && <SortIcon className="size-3 shrink-0 text-foreground" />}
        <ChevronDown className="ml-auto size-3 shrink-0 opacity-0 group-hover/header:opacity-60 group-focus-visible/header:opacity-60 group-aria-expanded/header:opacity-60" />
      </button>
      <div
        role="separator"
        aria-orientation="vertical"
        onMouseDown={onResizeStart}
        className="group absolute inset-y-0 right-0 w-2 -mr-1 cursor-col-resize touch-none select-none"
      >
        <div className="mx-auto h-full w-0.5 bg-transparent group-active:bg-ring" />
      </div>
    </th>
  )
}

/** What an audio column does when a clip ends. The config stores this as two
 *  settings, but offering them separately let them contradict each other. */
const CLIP_END = {
  stop: { autoPlayNext: false, repeatMode: 'off' },
  one: { autoPlayNext: false, repeatMode: 'one' },
  next: { autoPlayNext: true, repeatMode: 'off' },
  groupOnce: { autoPlayNext: true, repeatMode: 'groupOnce' },
  group: { autoPlayNext: true, repeatMode: 'group' },
  all: { autoPlayNext: true, repeatMode: 'all' }
} as const

/** How an audio column plays through its clips. */
function playbackEntries(
  playback: AudioPlaybackConfig = { ...CLIP_END.next, shuffleMode: 'off' },
  grouped: boolean,
  onChange: (playback: AudioPlaybackConfig) => void
): MenuEntry[] {
  const { autoPlayNext, repeatMode, shuffleMode } = playback
  // Read in the player's order of precedence, so older files that saved a
  // contradicting pair show what they actually do. While the view isn't
  // grouped, the whole table is the one group, and the modes that stay in a
  // group are shown as their whole-table counterparts.
  let clipEnd: keyof typeof CLIP_END
  if (repeatMode === 'one') clipEnd = 'one'
  else if (!autoPlayNext) clipEnd = 'stop'
  else if (repeatMode === 'groupOnce') clipEnd = grouped ? 'groupOnce' : 'next'
  else if (repeatMode === 'group') clipEnd = grouped ? 'group' : 'all'
  else clipEnd = repeatMode === 'all' ? 'all' : 'next'

  const option = (key: keyof typeof CLIP_END, label: string): MenuEntry => ({
    label,
    checked: clipEnd === key,
    run: () => onChange({ ...playback, ...CLIP_END[key] })
  })
  return [
    {
      label: 'When a Clip Ends',
      submenu: [
        option('stop', 'Stop'),
        option('one', 'Repeat Clip'),
        grouped && option('groupOnce', 'Play Next, Stop at End of Group'),
        option('next', grouped ? 'Play Next, Stop at End of Table' : 'Play Next'),
        grouped && option('group', 'Play Next, Repeat Group'),
        option('all', 'Play Next, Repeat All')
      ]
    },
    clipEnd !== 'stop' &&
      clipEnd !== 'one' && {
        label: 'Shuffle',
        checked: shuffleMode === 'on',
        run: () => onChange({ ...playback, shuffleMode: shuffleMode === 'on' ? 'off' : 'on' })
      }
  ]
}
