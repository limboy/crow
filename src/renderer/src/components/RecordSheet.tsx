import { useRef, useState } from 'react'
import { ArrowLeft, Check, Maximize2, Minimize2, Pencil, Trash2 } from 'lucide-react'
import type { Field, Table, View } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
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

const WIDE_KEY = 'crow.record.wide'

function readWide(): boolean {
  try {
    return localStorage.getItem(WIDE_KEY) === 'true'
  } catch {
    return false
  }
}

/** The panel one record opens in: read-only to look it over, or with an editor
 *  for each field. The button by its close button switches between the two. */
export function RecordSheet({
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
  // Kept for every record opened from here on, like the sidebar's width.
  const [wide, setWide] = useState(readWide)
  const toggleWide = (): void => {
    setWide(!wide)
    try {
      localStorage.setItem(WIDE_KEY, String(!wide))
    } catch {
      // storage unavailable
    }
  }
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

  return (
    <Sheet open={record !== undefined} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        ref={popupRef}
        // Editing starts in the first field. With nothing to fill in, focus
        // would land on the first link instead, and scroll down to reach it.
        initialFocus={editing ? undefined : popupRef}
        // Named by side, as the sheet's own widths are, or those would win.
        className={cn(
          'gap-0 outline-none data-[side=right]:sm:max-w-none',
          wide ? 'data-[side=right]:w-[min(880px,85vw)]' : 'data-[side=right]:w-96'
        )}
      >
        <SheetHeader className="gap-0.5 pb-3">
          <div className="flex min-h-8 min-w-0 items-center gap-1.5 pr-38">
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
            <SheetTitle className="truncate">{title || 'Untitled record'}</SheetTitle>
          </div>
          {showTable && (
            <SheetDescription className="truncate text-xs">{table.name}</SheetDescription>
          )}
        </SheetHeader>
        {record && (
          <>
            {/* Keyed so that moving to another record starts at its top. */}
            <ScrollArea key={record.id} className="min-h-0 flex-1">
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
                        // keeps to about what the panel has when it isn't wide.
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
                        <RecordValue field={field} value={cellValue(field, record)} wide={wide} />
                      )}
                    </div>
                  )
                })}
              </div>
            </ScrollArea>
            <Separator />
            <div className="flex min-h-16 items-center justify-between p-4">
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
              className="absolute top-4 right-21"
              onClick={() => onEditingChange(!editing)}
            >
              {editing ? <Check data-slot="icon" /> : <Pencil data-slot="icon" />}
              {editing ? 'Done' : 'Edit'}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              className="absolute top-4 right-12"
              title={wide ? 'Narrow panel' : 'Widen panel'}
              aria-label={wide ? 'Narrow panel' : 'Widen panel'}
              onClick={toggleWide}
            >
              {wide ? <Minimize2 /> : <Maximize2 />}
            </Button>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

/** One field's value in the panel while it's only being looked at. */
function RecordValue({
  field,
  value,
  wide
}: {
  field: Field
  value: unknown
  wide: boolean
}): React.JSX.Element {
  const mediaClassName = wide ? 'max-h-[60vh]' : 'max-h-80'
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
  if (field.type === 'image') return <RecordImage src={String(value)} className={mediaClassName} />
  return (
    // A block of its own, or the column would stretch a badge to its width.
    <div>
      <FullValue field={field} value={value} mediaClassName={mediaClassName} />
    </div>
  )
}

function RecordImage({
  src,
  className
}: {
  src: string
  className: string
}): React.JSX.Element {
  const [previewOpen, setPreviewOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        title="Enlarge image"
        className="max-w-full cursor-zoom-in self-start overflow-hidden rounded-md border"
        onClick={() => setPreviewOpen(true)}
      >
        <img src={src} alt="" className={cn('max-w-full object-contain', className)} />
      </button>
      <ImagePreviewDialog src={src} open={previewOpen} onOpenChange={setPreviewOpen} />
    </>
  )
}
