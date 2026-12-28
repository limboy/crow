import { memo, useMemo, useState } from 'react'
import { Image as ImageIcon, Plus } from 'lucide-react'
import type { ChoiceColor, Field, ImageAspectRatio, Table, RecordRow, View } from '@shared/types'
import { Button } from '@/components/ui/button'
import { FieldDialog } from '@/components/FieldDialog'
import { NoMatches } from '@/components/NoMatches'
import { ValueDisplay } from '@/components/ValueDisplay'
import { getFindCardState, useViewFind, ViewFindControl } from '@/components/ViewFind'
import { ColorPopover } from '@/components/toolbar/ColorPopover'
import { FieldsPopover } from '@/components/toolbar/FieldsPopover'
import { FilterPopover } from '@/components/toolbar/FilterPopover'
import { ImageFieldSelect } from '@/components/toolbar/ImageFieldSelect'
import { SortPopover } from '@/components/toolbar/SortPopover'
import { applyFilters, applySorts, recordColors } from '@/lib/derive'
import {
  CARD_ACCENT_CLASSES,
  cellValue,
  coverImageUrl,
  displayValue,
  fieldTypeInfo,
  isCoverField,
  isEmptyValue,
  orderedFields
} from '@/lib/fields'
import { imageAspectRatioInfo } from '@/lib/imageAspect'
import { useProjectTables } from '@/lib/relations'
import * as ops from '@/lib/ops'
import { useToday } from '@/lib/today'
import type { TableUpdater } from '@/lib/queries'
import { useGradualList } from '@/lib/useGradualList'
import { cn, openOnKey } from '@/lib/utils'

type GalleryViewType = Extract<View, { type: 'gallery' }>

export function GalleryView({
  table,
  view,
  update,
  onOpenRecord
}: {
  table: Table
  view: GalleryViewType
  update: TableUpdater
  onOpenRecord: (recordId: string, editing?: boolean) => void
}): React.JSX.Element {
  const config = view.config
  // Sorting by a relation field compares the labels of the linked records,
  // which live in a sibling table.
  const tables = useProjectTables()
  const today = useToday()
  const imageFields = table.fields.filter(isCoverField)
  const coverField = imageFields.find((f) => f.id === config.coverFieldId)
  const [addFieldOpen, setAddFieldOpen] = useState(false)

  const patchConfig = (patch: Partial<GalleryViewType['config']>): void => {
    update((p) =>
      ops.patchView(p, view.id, (v) =>
        v.type === 'gallery' ? { ...v, config: { ...v.config, ...patch } } : v
      )
    )
  }

  // Opened right away: a blank card says nothing, and with filters on it might
  // not even be in view.
  const addRecord = (): void =>
    update((p) => {
      const next = ops.addRecord(p)
      onOpenRecord(next.records[next.records.length - 1].id, true)
      return next
    })

  // Tied to the data and the view's configuration, as in TableView, so that
  // opening a record or typing in find doesn't filter and sort all over again
  // — and so the cards get the same props, and don't render again either.
  const coverFieldId = coverField?.id
  const viewFields = useMemo(
    () => orderedFields(table.fields, config.fieldOrder),
    [table.fields, config.fieldOrder]
  )
  const cardFields = useMemo(
    () =>
      viewFields.filter((f) => !config.hiddenFieldIds.includes(f.id) && f.id !== coverFieldId),
    [viewFields, config.hiddenFieldIds, coverFieldId]
  )
  const derived = useMemo(
    () =>
      applySorts(
        applyFilters(table.records, config.filters, table.fields, config.filterMatch, today, tables),
        config.sorts,
        table.fields,
        tables
      ),
    [table.records, table.fields, config.filters, config.filterMatch, config.sorts, tables, today]
  )
  const cardColors = useMemo(() => {
    const map = new Map<string, ChoiceColor>()
    if (!config.colorRules?.length) return map
    for (const r of derived) {
      const c = recordColors(r, config.colorRules, table.fields, today, tables).row
      if (c) map.set(r.id, c)
    }
    return map
  }, [derived, config.colorRules, table.fields, today, tables])
  const find = useViewFind(derived, cardFields, tables)
  const activeRecordId = find.matches[find.currentIndex]?.recordId
  const activeIndex = useMemo(
    () => (activeRecordId ? derived.findIndex((record) => record.id === activeRecordId) : -1),
    [derived, activeRecordId]
  )
  const { count, sentinelRef } = useGradualList(derived.length, activeIndex)

  // If the title field is the same field used as the cover image, showing its
  // raw value (e.g. an app-image:// URL) as text would be redundant with the
  // image itself, so treat it as if there's no title to show.
  const titleField = table.fields[0]?.id === coverFieldId ? undefined : table.fields[0]

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b px-3">
        {imageFields.length > 0 ? (
          <ImageFieldSelect
            fields={imageFields}
            value={config.coverFieldId}
            aspectRatio={config.imageAspectRatio}
            onFieldChange={(coverFieldId) => patchConfig({ coverFieldId })}
            onAspectRatioChange={(imageAspectRatio) => patchConfig({ imageAspectRatio })}
            label="Cover"
            noneLabel="No cover image"
          />
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1.5 px-2 text-[13px] font-normal text-muted-foreground"
            onClick={() => setAddFieldOpen(true)}
          >
            <ImageIcon className="size-3.5" />
            Add an image field for covers
          </Button>
        )}
        <FieldsPopover
          fields={viewFields}
          hiddenFieldIds={config.hiddenFieldIds}
          onChange={(hiddenFieldIds) => patchConfig({ hiddenFieldIds })}
          onReorder={(fieldOrder) => patchConfig({ fieldOrder })}
          lockedFieldId={table.fields[0]?.id}
        />
        <FilterPopover
          fields={table.fields}
          filters={config.filters}
          match={config.filterMatch}
          onMatchChange={(filterMatch) => patchConfig({ filterMatch })}
          onChange={(filters) => patchConfig({ filters })}
        />
        <SortPopover
          fields={table.fields}
          sorts={config.sorts}
          onChange={(sorts) => patchConfig({ sorts })}
        />
        <ColorPopover
          fields={table.fields}
          rules={config.colorRules}
          allowCellTarget={false}
          onChange={(colorRules) => patchConfig({ colorRules })}
        />
        <ViewFindControl find={find} className="ml-auto" />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {derived.length === 0 && table.records.length > 0 && (
          <NoMatches className="mb-4" onClear={() => patchConfig({ filters: [] })} />
        )}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-4">
          {derived.slice(0, count).map((record) => {
            const found = getFindCardState(find, record.id, cardFields)
            return (
              <GalleryCard
                key={record.id}
                record={record}
                coverField={coverField}
                aspectRatio={config.imageAspectRatio}
                cardFields={cardFields}
                titleField={titleField}
                title={
                  titleField ? displayValue(titleField, cellValue(titleField, record), tables) : ''
                }
                accentColor={cardColors.get(record.id)}
                matched={found.matched}
                active={found.active}
                onOpen={onOpenRecord}
              />
            )
          })}
          {count < derived.length && <div ref={sentinelRef} className="col-span-full h-px" />}
          <button
            className={cn(
              'flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed text-sm text-muted-foreground transition-colors hover:border-muted-foreground hover:text-foreground',
              // Left to stretch to the cards beside it, so it ends where they
              // do however tall their covers make them. With no cards to take
              // its height from it needs a tile-sized minimum of its own.
              derived.length === 0 && 'min-h-40'
            )}
            onClick={addRecord}
          >
            <Plus className="size-4" />
            New record
          </button>
        </div>
      </div>

      <FieldDialog
        open={addFieldOpen}
        onOpenChange={setAddFieldOpen}
        defaultType="image"
        onSubmit={(field) =>
          update((p) => {
            const next = ops.addField(p, field)
            return field.type === 'image'
              ? ops.patchView(next, view.id, (v) =>
                  v.type === 'gallery'
                    ? { ...v, config: { ...v.config, coverFieldId: field.id } }
                    : v
                )
              : next
          })
        }
      />
    </div>
  )
}

const GalleryCard = memo(function GalleryCard({
  record,
  coverField,
  aspectRatio,
  cardFields,
  titleField,
  title,
  accentColor,
  matched,
  active,
  onOpen
}: {
  record: RecordRow
  coverField?: Field
  aspectRatio?: ImageAspectRatio
  cardFields: Field[]
  titleField?: Field
  title: string
  accentColor?: ChoiceColor
  /** Whether find matches something on the card, and whether it's on it now. */
  matched: boolean
  active: boolean
  onOpen: (recordId: string) => void
}): React.JSX.Element {
  // A video field covers a card with the still captured from it, so what's
  // drawn here is an image url either way — or nothing, for a video whose
  // cover hasn't been captured.
  const coverUrl = coverField ? coverImageUrl(coverField, record.values[coverField.id]) : undefined
  const CoverPlaceholderIcon = coverField ? fieldTypeInfo(coverField.type).icon : ImageIcon
  const detailFields = cardFields.filter(
    (f) => f.id !== titleField?.id && !isEmptyValue(f, cellValue(f, record))
  )
  const hasContent = titleField !== undefined || detailFields.length > 0

  return (
    <div
      role="button"
      tabIndex={0}
      data-find-active={active ? 'true' : undefined}
      className={cn(
        'scroll-m-2 overflow-hidden rounded-lg border bg-card shadow-xs outline-none transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring',
        accentColor && CARD_ACCENT_CLASSES[accentColor],
        // Cards otherwise stretch to their grid row, which is as tall as the
        // New record tile. A card that is nothing but its cover has no body to
        // absorb that, so it would end in a strip of blank card — let it stop
        // at the cover instead.
        coverField && !hasContent && 'self-start',
        matched && 'ring-4 ring-find-match',
        active && 'ring-find-highlight'
      )}
      onClick={() => onOpen(record.id)}
      onKeyDown={openOnKey(() => onOpen(record.id))}
    >
      {coverField && (
        <div
          className={cn(
            'flex items-center justify-center border-b bg-muted/60',
            imageAspectRatioInfo(aspectRatio).className
          )}
        >
          {coverUrl ? (
            <img src={coverUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <CoverPlaceholderIcon className="size-6 text-muted-foreground/40" />
          )}
        </div>
      )}
      {hasContent && (
        <div className="p-3">
          <div className={cn('truncate text-sm font-medium', !title && 'text-muted-foreground')}>
            {title || 'Untitled'}
          </div>
          {detailFields.length > 0 && (
            <div className="mt-2 flex flex-col gap-1.5">
              {detailFields.map((field) => (
                <div key={field.id} className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70">
                    {field.name}
                  </span>
                  <div className="flex text-xs">
                    <ValueDisplay field={field} value={cellValue(field, record)} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
})
