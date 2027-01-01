import { useRef } from 'react'
import { cn, isSubmitKey } from '@/lib/utils'

/** A name being edited where it stands, as in Finder: Return or clicking away
 *  keeps what was typed, and Escape doesn't. */
export function InlineRename({
  name,
  label,
  onDone,
  className
}: {
  name: string
  /** What's being renamed, for a screen reader. */
  label: string
  /** The new name, or null if it's to stay as it was. */
  onDone: (name: string | null) => void
  className?: string
}): React.JSX.Element {
  // Closing the field takes the focus from it, which mustn't count as another
  // answer.
  const done = useRef(false)
  const finish = (value: string | null): void => {
    if (done.current) return
    done.current = true
    const next = value?.trim()
    onDone(next && next !== name ? next : null)
  }

  return (
    <input
      autoFocus
      aria-label={label}
      defaultValue={name}
      spellCheck={false}
      onFocus={(e) => e.target.select()}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (isSubmitKey(e)) finish(e.currentTarget.value)
        else if (e.key === 'Escape') finish(null)
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className={cn(
        'no-drag h-5 min-w-8 rounded-[4px] bg-control px-1 text-sm text-foreground outline-none select-text field-sizing-content ring-2 ring-ring dark:bg-background',
        className
      )}
    />
  )
}
