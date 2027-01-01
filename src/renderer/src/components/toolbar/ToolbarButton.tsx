import { forwardRef } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface ToolbarButtonProps extends React.ComponentProps<typeof Button> {
  icon: React.ComponentType<{ className?: string }>
  label: string
  count?: number
  active?: boolean
}

/** Compact toolbar trigger with an optional active count, shared by all views. */
export const ToolbarButton = forwardRef<HTMLButtonElement, ToolbarButtonProps>(
  function ToolbarButton({ icon: Icon, label, count, active, className, ...props }, ref) {
    return (
      <Button
        ref={ref}
        variant="ghost"
        size="sm"
        className={cn('gap-1.5 px-2', active && 'bg-foreground/8', className)}
        {...props}
      >
        <Icon className="size-3.5 text-muted-foreground" />
        {label}
        {count !== undefined && (
          <span className="min-w-4 rounded-full bg-primary px-1 text-center text-[11px] leading-4 font-medium text-primary-foreground tabular-nums">
            {count}
          </span>
        )}
      </Button>
    )
  }
)
