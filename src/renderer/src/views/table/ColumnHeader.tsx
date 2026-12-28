import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, ChevronDown } from 'lucide-react'
import type {
  AudioPlaybackConfig,
  Field,
  SortRule
} from '@shared/types'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { fieldTypeInfo, sortLabels } from '@/lib/fields'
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
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          onMouseDown={(event) => {
            if (!onStartDrag || event.button !== 0) return
            // Base UI opens DropdownMenu on mousedown by default; defer opening
            // until click so dragging the header never pops the menu open.
            event.preventBaseUIHandler?.()
            if (resetTimerRef.current !== null) {
              window.clearTimeout(resetTimerRef.current)
              resetTimerRef.current = null
            }
            didDragRef.current = false
            onStartDrag(
              event,
              () => {
                didDragRef.current = true
                setMenuOpen(false)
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
              event.preventDefault()
              event.stopPropagation()
              event.preventBaseUIHandler?.()
              return
            }
            if (onStartDrag && event.detail > 0) {
              event.preventBaseUIHandler?.()
              setMenuOpen((prev) => !prev)
            }
          }}
          render={
            <button className="flex h-full w-full items-center gap-1.5 px-2 text-[13px] font-medium text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground">
              <info.icon className="size-3.5 shrink-0" />
              <span className="truncate">{field.name}</span>
              {sort && <SortIcon className="size-3 shrink-0 text-foreground" />}
              <ChevronDown className="ml-auto size-3 shrink-0 opacity-50" />
            </button>
          }
        />
        <DropdownMenuContent align="start" className="w-auto min-w-40">
          <DropdownMenuItem onClick={onEdit}>Edit field</DropdownMenuItem>
          {(isTitle || onUseAsTitle) && (
            <DropdownMenuItem disabled={isTitle} onClick={onUseAsTitle}>
              {isTitle ? 'Used as title' : 'Use as title'}
            </DropdownMenuItem>
          )}
          {field.type === 'audio' && (
            <PlaybackItems playback={playback} grouped={grouped} onChange={onPlaybackChange} />
          )}
          <DropdownMenuSeparator />
          {(['asc', 'desc'] as const).map((direction) => (
            <DropdownMenuItem
              key={direction}
              onClick={() => onSort(sort === direction ? undefined : direction)}
            >
              Sort {labels[direction]}
              {sort === direction && <Check className="ml-auto" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => onInsert(0)}>Insert left</DropdownMenuItem>
          <DropdownMenuItem onClick={() => onInsert(1)}>Insert right</DropdownMenuItem>
          {(onMoveLeft || onMoveRight) && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!onMoveLeft} onClick={onMoveLeft}>
                Move left
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!onMoveRight} onClick={onMoveRight}>
                Move right
              </DropdownMenuItem>
            </>
          )}
          {(onFreezeToHere || (frozen && onUnfreeze)) && (
            <>
              <DropdownMenuSeparator />
              {onFreezeToHere && (
                <DropdownMenuItem onClick={onFreezeToHere}>
                  {isLastFrozen ? 'Frozen here' : 'Freeze up to here'}
                </DropdownMenuItem>
              )}
              {frozen && onUnfreeze && (
                <DropdownMenuItem onClick={onUnfreeze}>
                  Unfreeze columns
                </DropdownMenuItem>
              )}
            </>
          )}
          {(onHide || onDelete) && <DropdownMenuSeparator />}
          {onHide && <DropdownMenuItem onClick={onHide}>Hide field</DropdownMenuItem>}
          {onDelete && (
            <>
              <DropdownMenuItem variant="destructive" onClick={onDelete}>
                Delete field
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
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
function PlaybackItems({
  playback = { ...CLIP_END.next, shuffleMode: 'off' },
  grouped,
  onChange
}: {
  playback?: AudioPlaybackConfig
  grouped: boolean
  onChange: (playback: AudioPlaybackConfig) => void
}): React.JSX.Element {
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
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>When a clip ends</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <DropdownMenuRadioGroup
            value={clipEnd}
            onValueChange={(next) =>
              onChange({ ...playback, ...CLIP_END[next as keyof typeof CLIP_END] })
            }
          >
            <DropdownMenuRadioItem value="stop">Stop</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="one">Repeat clip</DropdownMenuRadioItem>
            {grouped && (
              <DropdownMenuRadioItem value="groupOnce">
                Play next, stop at end of group
              </DropdownMenuRadioItem>
            )}
            <DropdownMenuRadioItem value="next">
              {grouped ? 'Play next, stop at end of table' : 'Play next'}
            </DropdownMenuRadioItem>
            {grouped && (
              <DropdownMenuRadioItem value="group">Play next, repeat group</DropdownMenuRadioItem>
            )}
            <DropdownMenuRadioItem value="all">Play next, repeat all</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {clipEnd !== 'stop' && clipEnd !== 'one' && (
        <DropdownMenuCheckboxItem
          checked={shuffleMode === 'on'}
          onCheckedChange={(checked) =>
            onChange({ ...playback, shuffleMode: checked === true ? 'on' : 'off' })
          }
        >
          Shuffle
        </DropdownMenuCheckboxItem>
      )}
    </>
  )
}
