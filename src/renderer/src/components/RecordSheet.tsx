import { ArrowLeft, Trash2 } from 'lucide-react'
import type { Table, View } from '@shared/types'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ValueEditor } from '@/components/editors/ValueEditor'
import { confirmDeleteRecords } from '@/lib/confirm'
import { cellValue, displayValue, fieldTypeInfo } from '@/lib/fields'
import { viewCoverImage } from '@/lib/imageAspect'
import * as ops from '@/lib/ops'
import { useProjectTables } from '@/lib/relations'
import type { TableUpdater } from '@/lib/queries'

export function RecordSheet({
  projectId,
  table,
  view,
  recordId,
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
  /** Names the table under the title, for a record that isn't from the one
   *  the view behind is showing. */
  showTable?: boolean
  /** Returns to the record this one was opened from, when there is one. */
  onBack?: () => void
  onClose: () => void
  update: TableUpdater
}): React.JSX.Element {
  const tables = useProjectTables()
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
      <SheetContent className="w-[420px] gap-0 sm:max-w-[420px]">
        <SheetHeader className="gap-0.5 pb-3">
          <div className="flex min-h-8 min-w-0 items-center gap-1.5 pr-8">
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
                  )
                })}
              </div>
            </ScrollArea>
            <Separator />
            <div className="flex items-center justify-between p-4">
              <span className="text-xs text-muted-foreground">
                Created {' '}
                {new Date(record.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="text-destructive hover:text-destructive"
                onClick={() => void deleteRecord(record.id)}
              >
                <Trash2 data-slot="icon" />
                Delete record
              </Button>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
