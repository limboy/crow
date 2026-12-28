import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'

/** An image from the record panel, enlarged over the window. */
export function ImagePreviewDialog({
  src,
  open,
  onOpenChange
}: {
  src: string
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        // A dialog opened from another has no backdrop unless asked, and the
        // image would lie on the record with nothing to tell them apart.
        overlayProps={{ forceRender: true, className: 'bg-black/60' }}
        className="flex w-max max-w-[calc(100%-2rem)] items-center justify-center border-none bg-transparent p-0 shadow-none ring-0 sm:max-w-[calc(100%-4rem)]"
      >
        <DialogTitle className="sr-only">Image preview</DialogTitle>
        <img
          src={src}
          alt=""
          className="max-h-[85vh] max-w-full cursor-zoom-out rounded-md object-contain"
          onClick={() => onOpenChange(false)}
        />
        <DialogClose
          render={
            <Button
              variant="secondary"
              size="icon-sm"
              className="absolute top-2 right-2 rounded-full bg-black/60 text-white shadow-md hover:bg-black/80 hover:text-white"
            />
          }
        >
          <X />
          <span className="sr-only">Close</span>
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}
