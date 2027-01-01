import { useState } from 'react'
import { CalendarIcon, ChevronsUpDown } from 'lucide-react'
import type { Field, ImageAspectRatio } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { calendarDay } from '@/lib/calendarFocus'
import { choiceById, choicesByIds, displayValue, linkedRecords, recordLabel } from '@/lib/fields'
import { useProjectTables, useRecordActions, useRelationTable } from '@/lib/relations'
import { ValueDisplay } from '@/components/ValueDisplay'
import { ChoiceBadge } from '@/components/ChoiceBadge'
import { RatingStars } from '@/components/RatingStars'
import { RecordBadge, RecordLink } from '@/components/RecordBadge'
import { AttachmentEditor } from './AttachmentEditor'
import { AudioEditor } from './AudioEditor'
import { DateEditor } from './DateEditor'
import { ImageEditor } from './ImageEditor'
import { RelationEditor } from './RelationEditor'
import { SelectEditor } from './SelectEditor'
import { VideoEditor } from './VideoEditor'

/** Full-size editor for one field value, used in the record panel. */
export function ValueEditor({
  projectId,
  field,
  value,
  recordId,
  onChange,
  onCreateChoice,
  imageAspectRatio
}: {
  projectId: string
  field: Field
  value: unknown
  /** The record being edited; left out when the value isn't one record's. */
  recordId?: string
  onChange: (value: unknown) => void
  /** Adds an option to a select field and picks it. */
  onCreateChoice?: (name: string) => void
  /** Aspect ratio to crop this field's preview to, when it's the image field
   *  a view features as a cover/thumbnail. */
  imageAspectRatio?: ImageAspectRatio
}): React.JSX.Element {
  switch (field.type) {
    case 'text':
      return (
        <Textarea
          rows={1}
          className="min-h-7 resize-none"
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Empty"
        />
      )
    case 'url':
      return (
        <Input
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder="https://"
        />
      )
    case 'number':
      return (
        <Input
          type="number"
          value={typeof value === 'number' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
          placeholder="Empty"
        />
      )
    case 'checkbox':
      return (
        <div className="flex h-7 items-center">
          <Checkbox checked={value === true} onCheckedChange={(checked) => onChange(checked === true)} />
        </div>
      )
    case 'date':
      return <DateValueEditor field={field} value={value} onChange={onChange} />
    case 'select':
    case 'multiSelect':
      return (
        <SelectValueEditor
          field={field}
          value={value}
          onChange={onChange}
          onCreate={onCreateChoice}
        />
      )
    case 'relation':
      return (
        <RelationValueEditor
          field={field}
          value={value}
          recordId={recordId}
          onChange={onChange}
        />
      )
    case 'image':
      return (
        <ImageEditor
          projectId={projectId}
          value={value}
          onChange={onChange}
          aspectRatio={imageAspectRatio}
        />
      )
    case 'audio':
      return <AudioEditor projectId={projectId} value={value} onChange={onChange} />
    case 'video':
      return (
        <VideoEditor
          projectId={projectId}
          value={value}
          onChange={onChange}
          aspectRatio={imageAspectRatio}
        />
      )
    case 'attachment':
      return <AttachmentEditor projectId={projectId} value={value} onChange={onChange} />
    case 'rating':
      return (
        <div className="flex h-7 items-center">
          <RatingStars
            value={typeof value === 'number' ? value : 0}
            onChange={onChange}
            className="gap-1 [&_svg]:size-5"
          />
        </div>
      )
    // Not the user's to change: shown as read-only display with no control.
    case 'createdTime':
    case 'lastModifiedTime':
    case 'lookup':
    case 'rollup':
    case 'formula':
      return (
        <div className="flex min-h-7 items-center text-sm text-muted-foreground">
          {displayValue(field, value) ? (
            <ValueDisplay field={field} value={value} lineClamp={4} />
          ) : (
            '—'
          )}
        </div>
      )
  }
}

function DateValueEditor({
  field,
  value,
  onChange
}: {
  field: Field
  value: unknown
  onChange: (value: unknown) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const text = displayValue(field, value)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button variant="outline" className="w-full justify-start font-normal">
            <CalendarIcon data-slot="icon" className="text-muted-foreground" />
            {text || (
              <span className="text-muted-foreground">
                {field.dateRange ? 'Pick a date range' : 'Pick a date'}
              </span>
            )}
          </Button>
        }
      />
      <PopoverContent className="w-auto p-0" align="start" initialFocus={calendarDay}>
        <DateEditor
          value={value}
          range={field.dateRange}
          onChange={onChange}
          onDone={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}

function RelationValueEditor({
  field,
  value,
  recordId,
  onChange
}: {
  field: Field
  value: unknown
  recordId?: string
  onChange: (value: unknown) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const tables = useProjectTables()
  const actions = useRecordActions()
  const target = useRelationTable(field)
  const records = linkedRecords(field, value, tables)
  // Linked records open when clicked, which leaves changing the links to a
  // button beside them. With none there's nothing to open, and the whole box
  // is that button — as it is where there's no one record to be linked from.
  const opens = target !== undefined && actions !== null && recordId !== undefined

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {opens && records.length > 0 ? (
        <div className="flex min-h-7 w-full items-start gap-1 rounded-md border border-input bg-control py-1 pr-1 pl-2 dark:bg-black/15">
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
            {records.map((record) => (
              <RecordLink
                key={record.id}
                label={recordLabel(target, record)}
                onOpen={() => actions.openRecord({ tableId: target.id, recordId: record.id })}
              />
            ))}
          </span>
          <PopoverTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                className="size-6 shrink-0 text-muted-foreground"
                title="Change links"
                aria-label={`Change ${field.name}`}
              >
                <ChevronsUpDown className="size-4" />
              </Button>
            }
          />
        </div>
      ) : (
        <PopoverTrigger
          render={
            <Button variant="outline" className="min-h-7 w-full justify-between font-normal">
              <span className="flex min-w-0 flex-wrap items-center gap-1">
                {target === undefined ? (
                  <span className="text-muted-foreground">Linked table missing</span>
                ) : records.length > 0 ? (
                  records.map((record) => (
                    <RecordBadge key={record.id} label={recordLabel(target, record)} />
                  ))
                ) : (
                  <span className="text-muted-foreground">
                    {field.relation?.multiple ? 'Link records' : 'Link a record'}
                  </span>
                )}
              </span>
              <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
            </Button>
          }
        />
      )}
      <PopoverContent className="w-64 p-0" align="end">
        <RelationEditor
          field={field}
          value={value}
          recordId={recordId}
          onChange={onChange}
          onDone={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}

function SelectValueEditor({
  field,
  value,
  onChange,
  onCreate
}: {
  field: Field
  value: unknown
  onChange: (value: unknown) => void
  onCreate?: (name: string) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const multi = field.type === 'multiSelect'
  const selected = multi ? choicesByIds(field, value) : []
  const single = multi ? undefined : choiceById(field, value)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button variant="outline" className="min-h-7 w-full justify-between font-normal">
            <span className="flex min-w-0 flex-wrap items-center gap-1">
              {multi ? (
                selected.length > 0 ? (
                  selected.map((choice) => <ChoiceBadge key={choice.id} choice={choice} />)
                ) : (
                  <span className="text-muted-foreground">Select options</span>
                )
              ) : single ? (
                <ChoiceBadge choice={single} />
              ) : (
                <span className="text-muted-foreground">Select an option</span>
              )}
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
          </Button>
        }
      />
      <PopoverContent className="w-64 p-0" align="start">
        <SelectEditor
          field={field}
          value={value}
          multi={multi}
          onChange={onChange}
          onCreate={onCreate}
          onDone={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}
