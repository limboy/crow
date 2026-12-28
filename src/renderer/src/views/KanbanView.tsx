import { memo, useMemo, useState } from 'react'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent
} from '@dnd-kit/core'
import { CircleChevronDown, Image as ImageIcon, Plus, SquareKanban } from 'lucide-react'
import type { ChoiceColor, Field, ImageAspectRatio, Table, RecordRow, View } from '@shared/types'
import { Button } from '@/components/ui/button'
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area'
import { ChoiceBadge } from '@/components/ChoiceBadge'
import { NoMatches } from '@/components/NoMatches'
import { ValueDisplay } from '@/components/ValueDisplay'
import { FieldDialog } from '@/components/FieldDialog'
import { ColorPopover } from '@/components/toolbar/ColorPopover'
import { FieldsPopover } from '@/components/toolbar/FieldsPopover'
import {
  getFindCardState,
  useViewFind,
  ViewFindControl,
  type ViewFindController
} from '@/components/ViewFind'
import { FilterPopover } from '@/components/toolbar/FilterPopover'
import { GroupSelect } from '@/components/toolbar/GroupSelect'
import { ImageFieldSelect } from '@/components/toolbar/ImageFieldSelect'
import { SortPopover } from '@/components/toolbar/SortPopover'
import {
  applyFilters,
  applySorts,
  groupRecords,
  recordColors,
  UNCATEGORIZED,
  type RecordGroup
} from '@/lib/derive'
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
import * as ops from '@/lib/ops'
import { useToday } from '@/lib/today'
import { useProjectTables } from '@/lib/relations'
import type { TableUpdater } from '@/lib/queries'
import { useGradualList } from '@/lib/useGradualList'
import { cn, openOnKey } from '@/lib/utils'

type KanbanViewType = Extract<View, { type: 'kanban' }>

export function KanbanView({
  table,
  view,
  update,
  onOpenRecord
}: {
  table: Table
  view: KanbanViewType
  update: TableUpdater
  onOpenRecord: (recordId: string, editing?: boolean) => void
}): React.JSX.Element {
  const config = view.config
  // Sorting by a relation field compares the labels of the linked records,
  // which live in a sibling table.
  const tables = useProjectTables()
  const today = useToday()
  const selectFields = table.fields.filter((f) => f.type === 'select')
  const groupField = selectFields.find((f) => f.id === config.groupByFieldId)
  const imageFields = table.fields.filter(isCoverField)
  const imageField = imageFields.find((f) => f.id === config.imageFieldId)
  const [activeRecordId, setActiveRecordId] = useState<string | null>(null)
  const [addFieldOpen, setAddFieldOpen] = useState(false)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } })
  )

  const patchConfig = (patch: Partial<KanbanViewType['config']>): void => {
    update((p) =>
      ops.patchView(p, view.id, (v) =>
        v.type === 'kanban' ? { ...v, config: { ...v.config, ...patch } } : v
      )
    )
  }

  // Tied to the data and the view's configuration, as in TableView, so that
  // picking up a card or typing in find doesn't filter and sort all over again
  // — and so the cards get the same props, and don't render again either.
  const imageFieldId = imageField?.id
  const groupFieldId = groupField?.id
  const viewFields = useMemo(
    () => orderedFields(table.fields, config.fieldOrder),
    [table.fields, config.fieldOrder]
  )
  const cardFields = useMemo(
    () =>
      viewFields.filter(
        (f) =>
          !config.hiddenFieldIds.includes(f.id) && f.id !== groupFieldId && f.id !== imageFieldId
      ),
    [viewFields, config.hiddenFieldIds, groupFieldId, imageFieldId]
  )
  /** What a card shows as text: its title, which is always the first field,
   *  and the fields listed under it. */
  const findFields = useMemo(
    () => table.fields.filter((f, index) => index === 0 || cardFields.includes(f)),
    [table.fields, cardFields]
  )

  // Sorting before grouping is what orders the cards inside each column,
  // since groupRecords keeps the order it's handed.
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
  const groups = useMemo(
    () => (groupField ? groupRecords(derived, groupField) : []),
    [derived, groupField]
  )
  const displayedRecords = useMemo(() => groups.flatMap((group) => group.records), [groups])
  const find = useViewFind(displayedRecords, findFields, tables)

  const handleDragStart = (event: DragStartEvent): void => {
    setActiveRecordId(String(event.active.id))
  }

  const handleDragEnd = (event: DragEndEvent): void => {
    setActiveRecordId(null)
    if (!groupField || !event.over) return
    const columnKey = String(event.over.id)
    const recordId = String(event.active.id)
    const value = columnKey === UNCATEGORIZED ? undefined : columnKey
    update((p) => ops.setRecordValue(p, recordId, groupField.id, value))
  }

  if (!groupField) {
    return (
      <div className="flex h-full flex-col">
        <Toolbar
          table={table}
          config={config}
          selectFields={selectFields}
          imageFields={imageFields}
          patchConfig={patchConfig}
          find={find}
        />
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <SquareKanban className="size-8 text-muted-foreground/50" />
          <div>
            <p className="text-sm font-medium">Choose a field to group by</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Kanban stacks records into columns using a single-select field.
            </p>
          </div>
          {selectFields.length > 0 ? (
            <GroupSelect
              fields={selectFields}
              value={undefined}
              onChange={(fieldId) => patchConfig({ groupByFieldId: fieldId })}
              label="Group"
              noneLabel="No grouping"
            />
          ) : (
            <Button variant="outline" size="sm" onClick={() => setAddFieldOpen(true)}>
              <CircleChevronDown data-slot="icon" />
              Add a single-select field
            </Button>
          )}
        </div>
        <FieldDialog
          open={addFieldOpen}
          onOpenChange={setAddFieldOpen}
          defaultType="select"
          onSubmit={(field) =>
            update((p) => {
              const next = ops.addField(p, field)
              return field.type === 'select'
                ? ops.patchView(next, view.id, (v) =>
                    v.type === 'kanban'
                      ? { ...v, config: { ...v.config, groupByFieldId: field.id } }
                      : v
                  )
                : next
            })
          }
        />
      </div>
    )
  }

  const activeRecord = derived.find((r) => r.id === activeRecordId)

  return (
    <div className="flex h-full flex-col">
      <Toolbar
        table={table}
        viewFields={viewFields}
        config={config}
        selectFields={selectFields}
        imageFields={imageFields}
        patchConfig={patchConfig}
        find={find}
      />
      {derived.length === 0 && table.records.length > 0 && (
        <NoMatches
          className="shrink-0 px-4 pt-3"
          onClear={() => patchConfig({ filters: [] })}
        />
      )}
      <DndContext
        sensors={sensors}
        accessibility={{ screenReaderInstructions: { draggable: 'Press Enter to open the record.' } }}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex h-full items-start gap-3 p-3">
            {groups.map((group) => (
              <KanbanColumn
                key={group.key}
                group={group}
                cardFields={cardFields}
                titleField={table.fields[0]}
                imageField={imageField}
                aspectRatio={config.imageAspectRatio}
                cardColors={cardColors}
                find={find}
                findFields={findFields}
                onOpenRecord={onOpenRecord}
                onAddCard={() =>
                  // Opened right away, as a blank card says nothing.
                  update((p) => {
                    const next = ops.addRecord(
                      p,
                      group.key === UNCATEGORIZED ? {} : { [groupField.id]: group.key }
                    )
                    onOpenRecord(next.records[next.records.length - 1].id, true)
                    return next
                  })
                }
              />
            ))}
          </div>
          <ScrollBar orientation="horizontal" />
        </ScrollArea>
        <DragOverlay dropAnimation={null}>
          {activeRecord && (
            <KanbanCard
              record={activeRecord}
              cardFields={cardFields}
              titleField={table.fields[0]}
              title={cardTitle(table.fields[0], activeRecord, tables)}
              imageField={imageField}
              aspectRatio={config.imageAspectRatio}
              accentColor={cardColors.get(activeRecord.id)}
              className="rotate-2 shadow-lg"
            />
          )}
        </DragOverlay>
      </DndContext>
    </div>
  )
}

function Toolbar({
  table,
  viewFields,
  config,
  selectFields,
  imageFields,
  patchConfig,
  find
}: {
  table: Table
  viewFields?: Field[]
  config: KanbanViewType['config']
  selectFields: Field[]
  imageFields: Field[]
  patchConfig: (patch: Partial<KanbanViewType['config']>) => void
  find: ViewFindController
}): React.JSX.Element {
  return (
    <>
      <div className="flex h-10 shrink-0 items-center gap-1 border-b px-3">
        <GroupSelect
          fields={selectFields}
          value={config.groupByFieldId}
          onChange={(groupByFieldId) => patchConfig({ groupByFieldId })}
          label="Group"
          noneLabel="No grouping"
        />
        {imageFields.length > 0 && (
          <ImageFieldSelect
            fields={imageFields}
            value={config.imageFieldId}
            aspectRatio={config.imageAspectRatio}
            onFieldChange={(imageFieldId) => patchConfig({ imageFieldId })}
            onAspectRatioChange={(imageAspectRatio) => patchConfig({ imageAspectRatio })}
          />
        )}
        <FieldsPopover
          fields={viewFields ?? table.fields}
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
    </>
  )
}

function KanbanColumn({
  group,
  cardFields,
  titleField,
  imageField,
  aspectRatio,
  cardColors,
  find,
  findFields,
  onOpenRecord,
  onAddCard
}: {
  group: RecordGroup
  cardFields: Field[]
  titleField?: Field
  imageField?: Field
  aspectRatio?: ImageAspectRatio
  cardColors: Map<string, ChoiceColor>
  find: ViewFindController
  findFields: Field[]
  onOpenRecord: (recordId: string) => void
  onAddCard: () => void
}): React.JSX.Element {
  const { setNodeRef, isOver } = useDroppable({ id: group.key })
  const tables = useProjectTables()
  const activeRecordId = find.matches[find.currentIndex]?.recordId
  const activeIndex = useMemo(
    () => (activeRecordId ? group.records.findIndex((record) => record.id === activeRecordId) : -1),
    [group.records, activeRecordId]
  )
  const { count, sentinelRef } = useGradualList(group.records.length, activeIndex)

  return (
    <div
      ref={setNodeRef}
      className={cn(
        'flex max-h-full w-72 shrink-0 flex-col rounded-lg border bg-muted/40 transition-colors',
        isOver && 'border-ring bg-accent'
      )}
    >
      <div className="flex items-center gap-2 px-3 pt-2.5 pb-1.5">
        {group.choice ? (
          <ChoiceBadge choice={group.choice} />
        ) : (
          <span className="text-xs font-medium text-muted-foreground">{group.label}</span>
        )}
        <span className="text-xs tabular-nums text-muted-foreground">{group.records.length}</span>
      </div>
      {/* The padding is room for a card's focus and find rings, which are drawn
          outside it and would be cut off where the list scrolls. */}
      <div className="flex min-h-8 flex-col gap-2 overflow-y-auto px-2 py-1">
        {group.records.slice(0, count).map((record) => {
          const found = getFindCardState(find, record.id, findFields)
          return (
            <DraggableCard
              key={record.id}
              record={record}
              cardFields={cardFields}
              titleField={titleField}
              title={cardTitle(titleField, record, tables)}
              imageField={imageField}
              aspectRatio={aspectRatio}
              accentColor={cardColors.get(record.id)}
              matched={found.matched}
              active={found.active}
              onOpen={onOpenRecord}
            />
          )
        })}
        {count < group.records.length && <div ref={sentinelRef} className="h-px shrink-0" />}
      </div>
      <button
        className="mx-2 mb-2 flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        onClick={onAddCard}
      >
        <Plus className="size-3.5" />
        New
      </button>
    </div>
  )
}

interface KanbanCardProps {
  record: RecordRow
  cardFields: Field[]
  titleField?: Field
  title: string
  imageField?: Field
  aspectRatio?: ImageAspectRatio
  accentColor?: ChoiceColor
  /** Whether find matches something on the card, and whether it's on it now. */
  matched?: boolean
  active?: boolean
  onOpen?: (recordId: string) => void
  className?: string
}

function cardTitle(field: Field | undefined, record: RecordRow, tables: Table[]): string {
  return field ? displayValue(field, cellValue(field, record), tables) : ''
}

/** Renders again whenever a drag starts, ends or crosses a column, which is
 *  why the card inside is memoized. */
function DraggableCard(props: KanbanCardProps): React.JSX.Element {
  const { onOpen } = props
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: props.record.id,
    attributes: { roleDescription: 'card' }
  })

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onKeyDown={onOpen && openOnKey(() => onOpen(props.record.id))}
      className={cn(
        'scroll-m-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring',
        isDragging && 'opacity-40'
      )}
    >
      <KanbanCard {...props} />
    </div>
  )
}

const KanbanCard = memo(function KanbanCard({
  record,
  cardFields,
  titleField,
  title,
  imageField,
  aspectRatio,
  accentColor,
  matched = false,
  active = false,
  onOpen,
  className
}: KanbanCardProps): React.JSX.Element {
  const detailFields = cardFields.filter(
    (f) => f.id !== titleField?.id && !isEmptyValue(f, cellValue(f, record))
  )
  // A video field features the still captured from it, so this is an image
  // url either way — or nothing, for a video with no cover captured yet.
  const imageUrl = imageField ? coverImageUrl(imageField, record.values[imageField.id]) : undefined
  const ImagePlaceholderIcon = imageField ? fieldTypeInfo(imageField.type).icon : ImageIcon

  return (
    <div
      data-find-active={active ? 'true' : undefined}
      className={cn(
        'scroll-m-2 overflow-hidden rounded-md border bg-card shadow-xs transition-shadow hover:shadow-sm',
        accentColor && CARD_ACCENT_CLASSES[accentColor],
        matched && 'ring-4 ring-find-match',
        active && 'ring-find-highlight',
        className
      )}
      onClick={onOpen && (() => onOpen(record.id))}
    >
      {imageField && (
        <div
          className={cn(
            'flex items-center justify-center border-b bg-muted/60',
            imageAspectRatioInfo(aspectRatio).className
          )}
        >
          {imageUrl ? (
            <img src={imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <ImagePlaceholderIcon className="size-5 text-muted-foreground/40" />
          )}
        </div>
      )}
      <div className="p-2.5">
        <div className={cn('text-[13px] font-medium', !title && 'text-muted-foreground')}>
          {title || 'Untitled'}
        </div>
        {detailFields.length > 0 && (
          <div className="mt-1.5 flex flex-col gap-1.5">
            {detailFields.map((field) => (
              // Unlabelled to keep cards short, so what a bare number is comes on hover.
              <div
                key={field.id}
                title={field.name}
                className="flex min-w-0 text-xs text-muted-foreground"
              >
                <ValueDisplay field={field} value={cellValue(field, record)} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
})
