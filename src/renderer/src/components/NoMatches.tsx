import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Says why a view that has records is showing none, and offers the way out. */
export function NoMatches({
  onClear,
  className
}: {
  onClear: () => void
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('flex items-center gap-2 text-[13px] text-muted-foreground', className)}>
      No records match the filters.
      <Button variant="outline" size="xs" onClick={onClear}>
        Clear filters
      </Button>
    </div>
  )
}
