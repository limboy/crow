import { ArrowUpRight } from 'lucide-react'
import { cn } from '@/lib/utils'

/** A linked record, as shown inside a relation cell. Deliberately neutral —
 *  unlike a select choice, a record has no colour of its own. */
export function RecordBadge({
  label,
  onOpen,
  className
}: {
  label: string
  /** Offers to open the record. In a cell or on a card, a click on the badge
   *  already selects or opens what it sits on, so this gets a button of its
   *  own, shown on hover. */
  onOpen?: () => void
  className?: string
}): React.JSX.Element {
  return (
    <span
      className={cn(
        'group/badge relative inline-flex max-w-full items-center rounded-md border bg-muted/60 px-1.5 py-0.5 text-xs',
        className
      )}
    >
      <span className="truncate">{label}</span>
      {onOpen && (
        <span
          role="button"
          // Reachable from the keyboard through the record's own panel; a tab
          // stop per link would make a grid of them impossible to tab through.
          tabIndex={-1}
          aria-label={`Open ${label}`}
          title={`Open ${label}`}
          className="absolute inset-y-0 right-0 hidden cursor-pointer items-center rounded-r-md bg-muted px-1 text-muted-foreground group-hover/badge:flex hover:text-foreground"
          onClick={(e) => {
            e.stopPropagation()
            onOpen()
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <ArrowUpRight className="size-3" />
        </span>
      )}
    </span>
  )
}

/** The same record where there's room for the whole badge to be the button. */
export function RecordLink({
  label,
  onOpen
}: {
  label: string
  onOpen: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      title={`Open ${label}`}
      className="inline-flex max-w-full items-center rounded-md border bg-muted/60 px-1.5 py-0.5 text-xs outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      onClick={(e) => {
        e.stopPropagation()
        onOpen()
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <span className="truncate">{label}</span>
    </button>
  )
}
