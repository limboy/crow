import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import type { Field, RecordRow, Table } from '@shared/types'
import { Button } from '@/components/ui/button'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText
} from '@/components/ui/input-group'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cellValue, displayValue } from '@/lib/fields'
import { isMac } from '@/lib/format'
import { useMenuCommand } from '@/lib/menuCommands'
import { cn } from '@/lib/utils'

interface FindCellMatch {
  key: string
  recordId: string
  fieldId: string
}

export interface ViewFindController {
  open: boolean
  query: string
  matches: FindCellMatch[]
  currentIndex: number
  matchIndexByKey: ReadonlyMap<string, number>
  openFind: () => void
  closeFind: () => void
  setQuery: (query: string) => void
  previous: () => void
  next: () => void
}

export function findCellKey(recordId: string, fieldId: string): string {
  return `${recordId}\u0000${fieldId}`
}

/** One match per visible cell, in the same record/field order as the view. */
function matchingCells(
  records: RecordRow[],
  fields: Field[],
  query: string,
  tables: Table[]
): FindCellMatch[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []

  const matches: FindCellMatch[] = []
  const fieldLen = fields.length
  for (let r = 0; r < records.length; r++) {
    const record = records[r]
    for (let f = 0; f < fieldLen; f++) {
      const field = fields[f]
      const raw = cellValue(field, record)
      if (raw === null || raw === undefined) continue
      const text =
        field.type === 'text' || field.type === 'url'
          ? typeof raw === 'string'
            ? raw
            : ''
          : displayValue(field, raw, tables)
      if (text !== '' && text.toLowerCase().includes(needle)) {
        matches.push({
          key: findCellKey(record.id, field.id),
          recordId: record.id,
          fieldId: field.id
        })
      }
    }
  }
  return matches
}

export function useViewFind(
  records: RecordRow[],
  fields: Field[],
  tables: Table[]
): ViewFindController {
  const [open, setOpen] = useState(false)
  const [query, setQueryValue] = useState('')
  const [cursor, setCursor] = useState(0)
  // Keep typing responsive on large tables while matches compute in the background.
  const deferredQuery = useDeferredValue(query)
  const matches = useMemo(
    () => matchingCells(records, fields, deferredQuery, tables),
    [records, fields, deferredQuery, tables]
  )
  const currentIndex = matches.length === 0 ? -1 : Math.min(cursor, matches.length - 1)
  const matchIndexByKey = useMemo(
    () => new Map(matches.map((match, index) => [match.key, index])),
    [matches]
  )

  const focusInput = useCallback((): void => {
    requestAnimationFrame(() => {
      const input = document.querySelector<HTMLInputElement>('[data-view-find-input="true"]')
      input?.focus()
      input?.select()
    })
  }, [])

  const openFind = useCallback((): void => {
    setOpen(true)
    focusInput()
  }, [focusInput])

  const closeFind = useCallback((): void => {
    setOpen(false)
    setQueryValue('')
    setCursor(0)
  }, [])

  const setQuery = useCallback((next: string): void => {
    setQueryValue(next)
    setCursor(0)
  }, [])

  const previous = useCallback((): void => {
    if (matches.length === 0) return
    setCursor((index) => (index <= 0 ? matches.length - 1 : index - 1))
  }, [matches.length])

  const next = useCallback((): void => {
    if (matches.length === 0) return
    setCursor((index) => (index + 1) % matches.length)
  }, [matches.length])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.isComposing ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== 'f'
      ) {
        return
      }
      event.preventDefault()
      openFind()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [openFind])

  useMenuCommand('find', openFind)
  useMenuCommand('findNext', matches.length > 0 ? next : undefined)
  useMenuCommand('findPrevious', matches.length > 0 ? previous : undefined)

  useEffect(() => {
    if (currentIndex < 0) return
    const frame = requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>('[data-find-active="true"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [currentIndex, matches])

  return useMemo(
    () => ({
      open,
      query,
      matches,
      currentIndex,
      matchIndexByKey,
      openFind,
      closeFind,
      setQuery,
      previous,
      next
    }),
    [open, query, matches, currentIndex, matchIndexByKey, openFind, closeFind, setQuery, previous, next]
  )
}

export function getFindCellState(
  find: ViewFindController,
  recordId: string,
  fieldId: string
): { matched: boolean; active: boolean } {
  const index = find.matchIndexByKey.get(findCellKey(recordId, fieldId))
  return { matched: index !== undefined, active: index === find.currentIndex }
}

/** The same for a card, which shows several fields of one record. */
export function getFindCardState(
  find: ViewFindController,
  recordId: string,
  fields: Field[]
): { matched: boolean; active: boolean } {
  if (find.matches.length === 0) return { matched: false, active: false }
  const states = fields.map((field) => getFindCellState(find, recordId, field.id))
  return {
    matched: states.some((state) => state.matched),
    active: states.some((state) => state.active)
  }
}

export function ViewFindControl({
  find,
  className
}: {
  find: ViewFindController
  className?: string
}): React.JSX.Element {
  const keys = isMac ? '⌘F' : 'Ctrl+F'
  const hasMatches = find.matches.length > 0
  const count = hasMatches
    ? `${find.currentIndex + 1} of ${find.matches.length}`
    : find.query.trim()
      ? 'Not found'
      : ''

  return (
    <Popover
      open={find.open}
      onOpenChange={(open) => {
        if (open) find.openFind()
        else find.closeFind()
      }}
    >
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn(
              'shrink-0 text-muted-foreground focus-visible:border-transparent focus-visible:ring-0',
              className
            )}
            title={`Find in View (${keys})`}
            aria-label="Find in view"
          >
            <Search />
          </Button>
        }
      />
      <PopoverContent align="end" side="bottom" sideOffset={8} className="w-80 rounded-[10px] p-1.5">
        <InputGroup className="w-full has-[[data-slot=input-group-control]:focus-visible]:border-input has-[[data-slot=input-group-control]:focus-visible]:ring-0">
          <InputGroupInput
            autoFocus
            data-view-find-input="true"
            aria-label="Find in view"
            placeholder="Find in view"
            value={find.query}
            onChange={(event) => find.setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Escape') {
                event.preventDefault()
                find.closeFind()
              } else if (event.key === 'Enter') {
                event.preventDefault()
                if (event.shiftKey) find.previous()
                else find.next()
              }
            }}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupText className="min-w-12 justify-end tabular-nums">{count}</InputGroupText>
            <InputGroupButton
              size="icon-xs"
              aria-label="Previous match"
              disabled={!hasMatches}
              onClick={find.previous}
            >
              <ChevronUp />
            </InputGroupButton>
            <InputGroupButton
              size="icon-xs"
              aria-label="Next match"
              disabled={!hasMatches}
              onClick={find.next}
            >
              <ChevronDown />
            </InputGroupButton>
            <InputGroupButton size="icon-xs" aria-label="Close find" onClick={find.closeFind}>
              <X />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </PopoverContent>
    </Popover>
  )
}
