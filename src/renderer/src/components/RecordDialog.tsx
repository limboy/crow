import { useRef, useState } from 'react'
import { ArrowLeft, Check, Pencil, Trash2 } from 'lucide-react'
import type { Field, Table, View } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { FullValue } from '@/components/FullValue'
import { ImagePreviewDialog } from '@/components/ImagePreviewDialog'
import { ValueEditor } from '@/components/editors/ValueEditor'
import { confirmDeleteRecords } from '@/lib/confirm'
import { cellValue, displayValue, fieldTypeInfo, isEmptyValue } from '@/lib/fields'
import { viewCoverImage } from '@/lib/imageAspect'
import * as ops from '@/lib/ops'
import { useProjectTables } from '@/lib/relations'
import type { TableUpdater } from '@/lib/queries'
import { cn } from '@/lib/utils'

/** The panel one record opens in: read-only to look it over, or with an editor
 *  for each field. The button by its close button switches between the two. */
export function RecordDialog({
  projectId,
  table,
  view,
  recordId,
  editing,
  onEditingChange,
  showTable = false,
  onBack,
  onClose,
  update
}: {
  projectId: string
  table: Table
  /** The view the record was opened from — its cover/thumbnail image field
   *  and aspect ratio (Gallery, Kanban, Calendar) carry over to the panel,
   *  so the image isn't cropped differently here than out in the view. */
  view?: View
  recordId: string | null
  editing: boolean
  onEditingChange: (editing: boolean) => void
  /** Names the table under the title, for a record that isn't from the one
   *  the view behind is showing. */
  showTable?: boolean
  /** Returns to the record this one was opened from, when there is one. */
  onBack?: () => void
  onClose: () => void
  update: TableUpdater
}): React.JSX.Element {
  const tables = useProjectTables()
  const popupRef = useRef<HTMLDivElement>(null)
  const record = table.records.find((r) => r.id === recordId)
  const coverImage = viewCoverImage(view)
  const titleField = table.fields[0]
  // Image/audio/video/attachment fields display as internal file paths (or a
  // raw object/array), which aren't meaningful as a record title.
  const titleIsPath =
    titleField?.type === 'image' ||
    titleField?.type === 'audio' ||
    titleField?.type === 'video' ||
    titleField?.type === 'attachment'
  const title =
    record && titleField && !titleIsPath
      ? displayValue(titleField, cellValue(titleField, record), tables)
      : ''

  const deleteRecord = async (id: string): Promise<void> => {
    if (!(await confirmDeleteRecords())) return
    update((p) => ops.deleteRecord(p, id))
    if (onBack) onBack()
    else onClose()
  }

  const content = record && (
    <>
      <DialogHeader className="shrink-0 gap-0.5 p-4 pb-3">
        <div className="flex min-h-8 min-w-0 items-center gap-1.5 pr-31">
          {onBack && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="-my-1 -ml-1.5 shrink-0 text-muted-foreground"
              title="Back"
              onClick={onBack}
            >
              <ArrowLeft />
              <span className="sr-only">Back</span>
            </Button>
          )}
          <DialogTitle className="truncate leading-normal">{title || 'Untitled record'}</DialogTitle>
        </div>
        {showTable && (
          <DialogDescription className="truncate text-xs">{table.name}</DialogDescription>
        )}
      </DialogHeader>
      {/* Keyed so that moving to another record starts at its top. As tall as
          the fields are, until the panel has no more room and they scroll. */}
      <ScrollArea
        key={record.id}
        className="flex min-h-0 flex-col *:data-[slot=scroll-area-viewport]:h-auto"
      >
        <div className="flex flex-col gap-4 px-4 pt-2 pb-4">
          {table.fields.map((field) => {
            const info = fieldTypeInfo(field.type)
            return (
              <div key={field.id} className="flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <info.icon className="size-3.5" />
                  {field.name}
                </div>
                {editing ? (
                  // An image or a cover is cropped to fill its width, so it
                  // is kept from taking up the whole panel.
                  <div
                    className={cn(
                      (field.type === 'image' || field.type === 'video') && 'max-w-md'
                    )}
                  >
                    <ValueEditor
                      projectId={projectId}
                      field={field}
                      value={cellValue(field, record)}
                      recordId={record.id}
                      onCreateChoice={(name) =>
                        update((p) => ops.pickNewChoice(p, record.id, field.id, name))
                      }
                      onChange={(value) =>
                        update(
                          (p) => ops.setRecordValue(p, record.id, field.id, value),
                          // Text fields here commit on every keystroke, so
                          // undo works on the edit rather than the letter.
                          { coalesceKey: `value:${record.id}:${field.id}` }
                        )
                      }
                      imageAspectRatio={
                        field.id === coverImage.fieldId ? coverImage.aspectRatio : undefined
                      }
                    />
                  </div>
                ) : (
                  <RecordValue field={field} value={cellValue(field, record)} />
                )}
              </div>
            )
          })}
        </div>
      </ScrollArea>
      <Separator />
      <div className="flex min-h-16 shrink-0 items-center justify-between p-4">
        <span className="text-xs text-muted-foreground">
          Created {' '}
          {new Date(record.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}
        </span>
        {editing && (
          <Button
            variant="outline"
            size="sm"
            className="text-destructive hover:text-destructive"
            onClick={() => void deleteRecord(record.id)}
          >
            <Trash2 data-slot="icon" />
            Delete record
          </Button>
        )}
      </div>
      {/* Last, like the close button it sits beside, so that editing
          still starts in the first field. */}
      <Button
        variant="outline"
        size="sm"
        className="absolute top-4 right-13"
        onClick={() => onEditingChange(!editing)}
      >
        {editing ? <Check data-slot="icon" /> : <Pencil data-slot="icon" />}
        {editing ? 'Done' : 'Edit'}
      </Button>
    </>
  )
  // Closing takes the record away at once. What was there stays while the
  // panel fades, or it would shrink to nothing on the way out.
  const lastContent = useRef(content)
  if (content) lastContent.current = content

  return (
    <Dialog open={record !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        ref={popupRef}
        // Editing starts in the first field. With nothing to fill in, focus
        // would land on the first link instead, and scroll down to reach it.
        initialFocus={editing ? undefined : popupRef}
        // Dimmed without the usual blur: the blur is redrawn from the whole view
        // for as long as the record scrolls over it, and is the suspect in the
        // popup and its backdrop dropping out for a frame while it does.
        overlayProps={{ className: 'bg-black/25 supports-backdrop-filter:backdrop-blur-none' }}
        className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[720px]"
      >
        {content ?? lastContent.current}
      </DialogContent>
    </Dialog>
  )
}

/** One field's value in the panel while it's only being looked at. */
function RecordValue({ field, value }: { field: Field; value: unknown }): React.JSX.Element {
  // Off is as much an answer as on, so it isn't shown as a missing value.
  if (field.type === 'checkbox') {
    return (
      <Checkbox
        checked={value === true}
        readOnly
        tabIndex={-1}
        aria-label={field.name}
        className="pointer-events-none"
      />
    )
  }
  if (isEmptyValue(field, value)) return <span className="text-base text-muted-foreground">—</span>
  if (field.type === 'image') return <RecordImage src={String(value)} />
  return (
    // A block of its own, or the column would stretch a badge to its width.
    <div>
      <FullValue field={field} value={value} mediaClassName="max-h-[50vh]" />
    </div>
  )
}

function RecordImage({ src }: { src: string }): React.JSX.Element {
  const [previewOpen, setPreviewOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        title="Enlarge image"
        className="max-w-full cursor-zoom-in self-start overflow-hidden rounded-md border"
        onClick={() => setPreviewOpen(true)}
      >
        <img src={src} alt="" className="max-h-[50vh] max-w-full object-contain" />
      </button>
      <ImagePreviewDialog src={src} open={previewOpen} onOpenChange={setPreviewOpen} />
    </>
  )
}
