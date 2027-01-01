import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy
} from '@dnd-kit/sortable'
import { Eye, EyeOff, GripVertical } from 'lucide-react'
import type { Field } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { fieldTypeInfo } from '@/lib/fields'
import { cn } from '@/lib/utils'
import { ToolbarButton } from './ToolbarButton'

export function FieldsPopover({
  fields,
  hiddenFieldIds,
  onChange,
  onReorder,
  lockedFieldId
}: {
  fields: Field[]
  hiddenFieldIds: string[]
  onChange: (hiddenFieldIds: string[]) => void
  /** Optional per-view column reorder handler. When provided, fields can be
   *  dragged to reorder them for this view only. */
  onReorder?: (fieldOrder: string[]) => void
  /** Field that is always shown (e.g. a card's title field) and can't be hidden. */
  lockedFieldId?: string
}): React.JSX.Element {
  const hiddenCount = hiddenFieldIds.filter((id) => fields.some((f) => f.id === id)).length
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))

  const toggle = (fieldId: string, visible: boolean): void => {
    if (fieldId === lockedFieldId) return
    onChange(
      visible ? hiddenFieldIds.filter((id) => id !== fieldId) : [...hiddenFieldIds, fieldId]
    )
  }

  const handleDragEnd = (event: DragEndEvent): void => {
    if (!onReorder || !event.over || event.active.id === event.over.id) return
    const ids = fields.map((f) => f.id)
    const oldIndex = ids.indexOf(String(event.active.id))
    const newIndex = ids.indexOf(String(event.over.id))
    if (oldIndex === -1 || newIndex === -1) return
    onReorder(arrayMove(ids, oldIndex, newIndex))
  }

  return (
    <Popover>
      <PopoverTrigger
        render={
          <ToolbarButton
            icon={hiddenCount > 0 ? EyeOff : Eye}
            label="Fields"
            count={hiddenCount > 0 ? hiddenCount : undefined}
            active={hiddenCount > 0}
          />
        }
      />
      <PopoverContent className="w-64 p-1.5" align="start">
        {onReorder ? (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={fields.map((f) => f.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="flex flex-col">
                {fields.map((field) => (
                  <SortableFieldRow
                    key={field.id}
                    field={field}
                    locked={field.id === lockedFieldId}
                    visible={field.id === lockedFieldId || !hiddenFieldIds.includes(field.id)}
                    onToggle={(visible) => toggle(field.id, visible)}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        ) : (
          <div className="flex flex-col">
            {fields.map((field) => {
              const info = fieldTypeInfo(field.type)
              const locked = field.id === lockedFieldId
              const visible = locked || !hiddenFieldIds.includes(field.id)
              return (
                <label
                  key={field.id}
                  className={cn(
                    'flex items-center gap-2 rounded-[6px] px-2 py-1 text-sm',
                    locked ? 'text-muted-foreground' : 'hover:bg-accent'
                  )}
                >
                  <Checkbox
                    checked={visible}
                    disabled={locked}
                    onCheckedChange={(checked) => toggle(field.id, checked === true)}
                    className={cn(
                      locked &&
                        'disabled:opacity-100 data-checked:border-muted-foreground/40 data-checked:bg-muted-foreground/40 data-checked:text-background'
                    )}
                  />
                  <info.icon className="size-3.5 text-muted-foreground" />
                  <span className="truncate">{field.name}</span>
                </label>
              )
            })}
          </div>
        )}
        {fields.length > 1 && (
          <div className="mt-1 flex gap-1 border-t pt-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 flex-1 text-xs text-muted-foreground"
              onClick={() => onChange([])}
            >
              Show All
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 flex-1 text-xs text-muted-foreground"
              onClick={() =>
                onChange(fields.filter((f) => f.id !== lockedFieldId).map((f) => f.id))
              }
            >
              Hide All
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

function SortableFieldRow({
  field,
  locked,
  visible,
  onToggle
}: {
  field: Field
  locked: boolean
  visible: boolean
  onToggle: (visible: boolean) => void
}): React.JSX.Element {
  const info = fieldTypeInfo(field.type)
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: field.id
  })
  const style: React.CSSProperties = {
    transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
    transition
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        'flex items-center gap-1.5 rounded-sm px-1.5 py-1.5 text-sm',
        locked ? 'text-muted-foreground' : 'hover:bg-accent',
        isDragging && 'z-10 bg-accent shadow-sm'
      )}
    >
      <button
        type="button"
        aria-label={`Reorder ${field.name}`}
        className="flex size-5 shrink-0 cursor-grab items-center justify-center text-muted-foreground/60 hover:text-muted-foreground active:cursor-grabbing"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-3.5" />
      </button>
      <label className="flex min-w-0 flex-1 items-center gap-2">
        <Checkbox
          checked={visible}
          disabled={locked}
          onCheckedChange={(checked) => onToggle(checked === true)}
          className={cn(
            locked &&
              'disabled:opacity-100 data-checked:border-muted-foreground/40 data-checked:bg-muted-foreground/40 data-checked:text-background'
          )}
        />
        <info.icon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">{field.name}</span>
      </label>
    </div>
  )
}
