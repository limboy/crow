import { Paperclip, Play, Video } from 'lucide-react'
import { isFormulaError } from '@shared/formula'
import type { Field } from '@shared/types'
import {
  attachmentsFrom,
  choiceById,
  choicesByIds,
  displayValue,
  formatFileSize,
  linkedRecords,
  progressRatio,
  recordLabel,
  relationTable,
  videoFrom,
  videoLabel
} from '@/lib/fields'
import { useProjectTables, useRecordActions } from '@/lib/relations'
import { cn } from '@/lib/utils'
import { AudioPlayer } from './AudioPlayer'
import { ChoiceBadge } from './ChoiceBadge'
import { MarkdownText } from './MarkdownText'
import { RatingStars } from './RatingStars'
import { RecordBadge, RecordLink } from './RecordBadge'

/** A value shown whole and read-only: nothing clamped or cropped, text that can
 *  be selected, links and files that open. Empty values are the caller's. */
export function FullValue({
  field,
  value,
  onOpenLink,
  mediaClassName
}: {
  field: Field
  value: unknown
  /** Called before a linked record opens, for what it opens from to close. */
  onOpenLink?: () => void
  /** Limits how tall an image or a video's cover gets. */
  mediaClassName?: string
}): React.JSX.Element | null {
  const tables = useProjectTables()
  const actions = useRecordActions()

  switch (field.type) {
    case 'text':
      return <MarkdownText text={displayValue(field, value, tables)} />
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
      if (!target) return <p className="text-base text-muted-foreground">Linked table missing</p>
      const records = linkedRecords(field, value, tables)
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          {records.map((record) =>
            actions ? (
              <RecordLink
                key={record.id}
                label={recordLabel(target, record)}
                onOpen={() => {
                  onOpenLink?.()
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
          className="break-all text-base text-blue-600 underline-offset-2 select-text hover:underline dark:text-blue-400"
        >
          {String(value)}
        </a>
      )
    case 'image':
      return (
        <img
          src={String(value)}
          alt=""
          className={cn(
            'mx-auto max-h-[70vh] max-w-full rounded-md border object-contain',
            mediaClassName
          )}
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
                  className={cn('max-h-[65vh] max-w-full object-contain', mediaClassName)}
                />
                <span className="absolute inset-0 flex items-center justify-center">
                  <span className="flex size-12 items-center justify-center rounded-full bg-black/60 text-white shadow-sm">
                    <Play className="size-5 fill-current" />
                  </span>
                </span>
              </>
            ) : (
              <span className="inline-flex items-center gap-2 px-4 py-3 text-base font-medium">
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
              className="flex items-center gap-2 rounded-md border bg-background px-2.5 py-2 text-base"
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
          <span className="inline-flex items-center rounded bg-destructive/10 px-2 py-1 font-mono text-base text-destructive select-text">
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
            <span className="shrink-0 text-base tabular-nums text-muted-foreground select-text">
              {label}
            </span>
          </div>
        )
      }
      return (
        <div
          className={cn(
            'whitespace-pre-wrap break-words text-base leading-relaxed select-text',
            typeof value === 'number' && 'tabular-nums'
          )}
        >
          {displayValue(field, value, tables)}
        </div>
      )
    }
    default:
      return (
        <div className="whitespace-pre-wrap break-words text-base leading-relaxed select-text">
          {displayValue(field, value, tables)}
        </div>
      )
  }
}
