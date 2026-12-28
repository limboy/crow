import { useRef } from 'react'
import type { Field } from '@shared/types'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { FullValue } from '@/components/FullValue'
import { fieldTypeInfo, isEmptyValue } from '@/lib/fields'
import { cn } from '@/lib/utils'

/** Modal preview of a single table cell's full content, opened with Space. */
export function CellPreviewDialog({
  field,
  value,
  onClose
}: {
  field: Field | null
  value: unknown
  onClose: () => void
}): React.JSX.Element {
  const empty = !field || isEmptyValue(field, value)
  const isMedia = field !== null && !empty && (field.type === 'image' || field.type === 'video')
  const info = field ? fieldTypeInfo(field.type) : null
  const popupRef = useRef<HTMLDivElement>(null)

  return (
    <Dialog open={field !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        ref={popupRef}
        initialFocus={popupRef}
        className={cn(
          'flex max-h-[85vh] flex-col gap-4',
          isMedia ? 'sm:max-w-3xl' : 'sm:max-w-xl'
        )}
        onKeyDown={(e) => {
          if (e.key !== ' ' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
          if (
            e.target instanceof Element &&
            e.target.closest('button, a, [role="button"], input, textarea, audio')
          ) {
            return
          }
          e.preventDefault()
          onClose()
        }}
      >
        {field && info && (
          <>
            <DialogHeader className="pr-8">
              <DialogTitle className="flex min-w-0 items-center gap-2 text-sm font-medium text-muted-foreground">
                <info.icon className="size-4 shrink-0" />
                <span className="truncate">{field.name}</span>
              </DialogTitle>
            </DialogHeader>
            {/* Padded so that scrolling doesn't cut off a link's focus ring. */}
            <div className="-m-1 min-h-0 flex-1 overflow-y-auto p-1">
              {empty ? (
                <p className="text-base text-muted-foreground">Empty</p>
              ) : (
                <FullValue field={field} value={value} onOpenLink={onClose} />
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
