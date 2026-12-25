import { useRef } from 'react'
import { Paperclip, Play, Video } from 'lucide-react'
import { isFormulaError } from '@shared/formula'
import type { Field } from '@shared/types'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { AudioPlayer } from '@/components/AudioPlayer'
import { ChoiceBadge } from '@/components/ChoiceBadge'
import { RatingStars } from '@/components/RatingStars'
import { RecordBadge, RecordLink } from '@/components/RecordBadge'
import {
  attachmentsFrom,
  choiceById,
  choicesByIds,
  displayValue,
  fieldTypeInfo,
  formatFileSize,
  isEmptyValue,
  linkedRecords,
  progressRatio,
  recordLabel,
  relationTable,
  videoFrom,
  videoLabel
} from '@/lib/fields'
import { useProjectTables, useRecordActions } from '@/lib/relations'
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
            <div className="min-h-0 flex-1 overflow-y-auto">
              {empty ? (
                <p className="text-sm text-muted-foreground">Empty</p>
              ) : (
                <CellPreviewBody field={field} value={value} onClose={onClose} />
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function CellPreviewBody({
  field,
  value,
  onClose
}: {
  field: Field
  value: unknown
  onClose: () => void
}): React.JSX.Element | null {
  const tables = useProjectTables()
  const actions = useRecordActions()

  switch (field.type) {
    case 'select': {
      const choice = choiceById(field, value)
      return choice ? <ChoiceBadge choice={choice} /> : null
    }
    case 'multiSelect':
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          {choicesByIds(field, value).map((choice) => (
            <ChoiceBadge key={choice.id} choice={choice} />
          ))}
        </div>
      )
    case 'relation': {
      const target = relationTable(field, tables)
      if (!target) return <p className="text-sm text-muted-foreground">Linked table missing</p>
      const records = linkedRecords(field, value, tables)
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          {records.map((record) =>
            actions ? (
              <RecordLink
                key={record.id}
                label={recordLabel(target, record)}
                onOpen={() => {
                  onClose()
                  actions.openRecord({ tableId: target.id, recordId: record.id })
                }}
              />
            ) : (
              <RecordBadge key={record.id} label={recordLabel(target, record)} />
            )
          )}
        </div>
      )
    }
    case 'url':
      return (
        <a
          href={String(value)}
          target="_blank"
          rel="noreferrer"
          className="break-all text-sm text-blue-600 underline-offset-2 select-text hover:underline dark:text-blue-400"
        >
          {String(value)}
        </a>
      )
    case 'image':
      return (
        <img
          src={String(value)}
          alt=""
          className="mx-auto max-h-[70vh] max-w-full rounded-md border object-contain"
        />
      )
    case 'video': {
      const video = videoFrom(value)
      if (!video) return null
      return (
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            title={`Play ${videoLabel(video)}`}
            onClick={() => void window.api.openVideo(video.url)}
            className="relative inline-flex max-w-full cursor-pointer items-center justify-center overflow-hidden rounded-md border bg-muted/60"
          >
            {video.poster ? (
              <>
                <img
                  src={video.poster}
                  alt=""
                  className="max-h-[65vh] max-w-full object-contain"
                />
                <span className="absolute inset-0 flex items-center justify-center">
                  <span className="flex size-12 items-center justify-center rounded-full bg-black/60 text-white shadow-sm">
                    <Play className="size-5 fill-current" />
                  </span>
                </span>
              </>
            ) : (
              <span className="inline-flex items-center gap-2 px-4 py-3 text-sm font-medium">
                <Video className="size-4 shrink-0" />
                <span>{videoLabel(video)}</span>
              </span>
            )}
          </button>
          {video.poster && (
            <span className="text-xs text-muted-foreground">{videoLabel(video)}</span>
          )}
        </div>
      )
    }
    case 'audio':
      return <AudioPlayer src={String(value)} className="w-full" />
    case 'rating':
      return <RatingStars value={value as number} className="gap-1 [&_svg]:size-5" />
    case 'attachment':
      return (
        <ul className="flex flex-col gap-1.5">
          {attachmentsFrom(value).map((file, i) => (
            <li
              key={`${file.url}-${i}`}
              className="flex items-center gap-2 rounded-md border bg-background px-2.5 py-2 text-sm"
            >
              <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
              <button
                type="button"
                onClick={() => void window.api.openAttachment(file.url, file.name)}
                title={file.name}
                className="min-w-0 flex-1 truncate text-left hover:underline"
              >
                {file.name}
              </button>
              {typeof file.size === 'number' && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {formatFileSize(file.size)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )
    case 'number':
    case 'rollup':
    case 'formula': {
      if (field.type === 'formula' && isFormulaError(value)) {
        return (
          <span className="inline-flex items-center rounded bg-destructive/10 px-2 py-1 font-mono text-sm text-destructive select-text">
            {value}
          </span>
        )
      }
      if (field.numberFormat?.style === 'progress' && typeof value === 'number') {
        const ratio = progressRatio(value, field.numberFormat)
        const label = displayValue(field, value, tables)
        return (
          <div className="flex w-full items-center gap-3">
            <div className="h-2.5 min-w-16 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-[width]"
                style={{ width: `${Math.round(ratio * 100)}%` }}
              />
            </div>
            <span className="shrink-0 text-sm tabular-nums text-muted-foreground select-text">
              {label}
            </span>
          </div>
        )
      }
      return (
        <div
          className={cn(
            'whitespace-pre-wrap break-words text-sm leading-relaxed select-text',
            typeof value === 'number' && 'tabular-nums'
          )}
        >
          {displayValue(field, value, tables)}
        </div>
      )
    }
    default:
      return (
        <div className="whitespace-pre-wrap break-words text-sm leading-relaxed select-text">
          {displayValue(field, value, tables)}
        </div>
      )
  }
}
