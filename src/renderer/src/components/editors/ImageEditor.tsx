import { useState } from 'react'
import { Download, FolderOpen, X } from 'lucide-react'
import type { ImageAspectRatio } from '@shared/types'
import { ImagePreviewDialog } from '@/components/ImagePreviewDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { imageAspectRatioInfo } from '@/lib/imageAspect'
import { useFileDrop } from '@/lib/useFileDrop'
import { cn, isSubmitKey } from '@/lib/utils'

export function ImageEditor({
  projectId,
  value,
  onChange,
  aspectRatio
}: {
  projectId: string
  value: unknown
  onChange: (value: unknown) => void
  /** Crops the preview to the ratio a view features this field's images at
   *  (e.g. Gallery's cover image), so the detail panel matches what the
   *  record looks like out in that view. Left free-form when unset. */
  aspectRatio?: ImageAspectRatio
}): React.JSX.Element {
  const current = typeof value === 'string' && value ? value : undefined
  const [urlDraft, setUrlDraft] = useState('')
  const [previewOpen, setPreviewOpen] = useState(false)
  const fileDrop = useFileDrop('image', projectId, onChange)

  const applyUrl = (): void => {
    const url = urlDraft.trim()
    if (url) {
      onChange(url)
      setUrlDraft('')
    }
  }

  const pickFile = async (): Promise<void> => {
    const url = await window.api.pickImage(projectId)
    if (url) onChange(url)
  }

  return (
    <div
      className={cn(
        'flex flex-col gap-2 rounded-md',
        fileDrop.isOver && 'bg-accent/60 ring-2 ring-primary'
      )}
      onDragOver={fileDrop.onDragOver}
      onDragLeave={fileDrop.onDragLeave}
      onDrop={fileDrop.onDrop}
    >
      {current && (
        <div className="relative">
          <button
            type="button"
            className={cn(
              'block w-full cursor-zoom-in overflow-hidden rounded-md border',
              aspectRatio && imageAspectRatioInfo(aspectRatio).className
            )}
            onClick={() => setPreviewOpen(true)}
          >
            <img
              src={current}
              alt=""
              className={cn('w-full object-cover', aspectRatio ? 'h-full' : 'max-h-40')}
            />
          </button>
          <Button
            variant="secondary"
            size="icon"
            className="absolute left-1.5 top-1.5 size-6 shadow-sm"
            title="Save a copy…"
            onPointerDown={(event) => {
              event.preventDefault()
              event.stopPropagation()
            }}
            onClick={(event) => {
              event.stopPropagation()
              void window.api.saveImageAs(current)
            }}
          >
            <Download />
          </Button>
          <Button
            variant="secondary"
            size="icon"
            className="absolute right-1.5 top-1.5 size-6 shadow-sm"
            title="Remove"
            onClick={() => onChange(undefined)}
          >
            <X />
          </Button>
        </div>
      )}
      <Button variant="outline" size="sm" onClick={() => void pickFile()}>
        <FolderOpen data-slot="icon" />
        Choose file… or drop it here
      </Button>
      <div className="flex gap-1.5">
        <Input
          className="h-8 text-sm"
          placeholder="Or paste an image URL"
          value={urlDraft}
          onChange={(e) => setUrlDraft(e.target.value)}
          onKeyDown={(e) => isSubmitKey(e) && applyUrl()}
        />
        {urlDraft.trim() && (
          <Button size="sm" variant="secondary" onClick={applyUrl}>
            Set
          </Button>
        )}
      </div>
      {current && (
        <ImagePreviewDialog src={current} open={previewOpen} onOpenChange={setPreviewOpen} />
      )}
    </div>
  )
}
