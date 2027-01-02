import { forwardRef } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface ToolbarButtonProps extends React.ComponentProps<typeof Button> {
  icon: React.ComponentType<{ className?: string }>
  /** Its name, which shows as a tooltip. */
  label: string
  /** What it's set to, when that's worth a place in the row: a field's name, or
   *  how many filters there are. */
  value?: string | number
  /** Whether it changes what the view shows. */
  active?: boolean
}

/** One of a view's tools: an icon, and once it's in use, what it's set to. */
export const ToolbarButton = forwardRef<HTMLButtonElement, ToolbarButtonProps>(
  function ToolbarButton({ icon: Icon, label, value, active, className, ...props }, ref) {
    const name = value === undefined ? label : `${label}: ${value}`
    return (
      <Button
        ref={ref}
        variant="ghost"
        size="sm"
        title={name}
        aria-label={name}
        className={cn(
          'min-w-7 px-1.5 text-muted-foreground',
          active && 'bg-foreground/7 text-foreground',
          className
        )}
        {...props}
      >
        <Icon className="size-4" />
        {value !== undefined && (
          <span className="max-w-32 truncate px-0.5 text-xs font-medium tabular-nums">{value}</span>
        )}
      </Button>
    )
  }
)
