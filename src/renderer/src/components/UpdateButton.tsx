import { useEffect, useState } from 'react'
import { CircleArrowDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type PreviewListener = (version: string | null) => void
const previewListeners = new Set<PreviewListener>()

// Registered once at module load — independent of any component's mount
// lifecycle, so it's there whichever page happens to render the button. If
// nothing's currently subscribed this is just a no-op.
if (import.meta.env.DEV) {
  window.__triggerUpdatePreview = (version) => {
    for (const listener of previewListeners) listener(version)
  }
}

/** Shown once an update has downloaded; opens the window that installs it. */
export function UpdateButton({ className }: { className?: string }): React.JSX.Element | null {
  const [version, setVersion] = useState<string | null>(null)

  useEffect(() => {
    window.api.getUpdateStatus().then(setVersion)
    const unsubscribe = window.api.onUpdateReady(setVersion)

    previewListeners.add(setVersion)
    return () => {
      unsubscribe()
      previewListeners.delete(setVersion)
    }
  }, [])

  if (!version) return null

  const label = `Crow ${version} is ready to install`
  return (
    <Button
      variant="ghost"
      size="icon"
      title={label}
      onClick={() => void window.api.showUpdate()}
      className={cn('size-7 text-blue-500 hover:text-blue-600 dark:hover:text-blue-400', className)}
    >
      <CircleArrowDown className="size-4" />
      <span className="sr-only">{label}</span>
    </Button>
  )
}
