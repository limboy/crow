import { useState } from 'react'
import { PencilLine } from 'lucide-react'
import type { Field } from '@shared/types'
import { ValueEditor } from '@/components/editors/ValueEditor'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { fieldTypeInfo, isComputedField, isEmptyValue } from '@/lib/fields'
import type { BulkMode } from '@/lib/ops'

/** Files belong to one record each, so they're left to be set one at a time. */
export function isBulkEditable(field: Field): boolean {
  return (
    !isComputedField(field.type) &&
    !['image', 'audio', 'video', 'attachment'].includes(field.type)
  )
}

const MODES: { value: BulkMode; label: string }[] = [
  { value: 'add', label: 'Add' },
  { value: 'remove', label: 'Remove' },
  { value: 'replace', label: 'Replace' }
]

/** Sets one field to the same value on every checked row, as a single edit. */
export function BulkEditPopover({
  projectId,
  fields,
  count,
  onApply
}: {
  projectId: string
  fields: Field[]
  count: number
  onApply: (fieldId: string, value: unknown, mode: BulkMode) => void
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const [fieldId, setFieldId] = useState<string>()
  const [value, setValue] = useState<unknown>(undefined)
  const [mode, setMode] = useState<BulkMode>('replace')

  const editable = fields.filter(isBulkEditable)
  // Most often it's a status or the like that's changed on many rows at once.
  const field =
    editable.find((f) => f.id === fieldId) ??
    editable.find((f) => f.type === 'select') ??
    editable[0]
  if (!field) return null

  const holdsSeveral =
    field.type === 'multiSelect' || (field.type === 'relation' && field.relation?.multiple === true)
  const usedMode = holdsSeveral ? mode : 'replace'
  const empty = isEmptyValue(field, value)
  const rows = `${count} record${count === 1 ? '' : 's'}`

  const pickField = (next: string): void => {
    setFieldId(next)
    setValue(undefined)
    setMode('replace')
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setValue(undefined)
      }}
    >
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 px-2 text-[13px] font-normal"
          >
            <PencilLine className="size-3.5" />
            Edit
          </Button>
        }
      />
      <PopoverContent className="flex w-80 flex-col gap-3 p-3" align="end">
        <Select
          items={Object.fromEntries(editable.map((f) => [f.id, f.name]))}
          value={field.id}
          onValueChange={(next) => next && pickField(next)}
        >
          <SelectTrigger size="sm" className="w-full" aria-label="Field to change">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {editable.map((f) => {
              const info = fieldTypeInfo(f.type)
              return (
                <SelectItem key={f.id} value={f.id}>
                  <info.icon className="size-3.5 text-muted-foreground" />
                  {f.name}
                </SelectItem>
              )
            })}
          </SelectContent>
        </Select>
        {holdsSeveral && (
          <ToggleGroup
            aria-label="How to change it"
            variant="segmented"
            size="xs"
            spacing={0}
            value={[mode]}
            onValueChange={(next) => {
              const picked = MODES.find((m) => m.value === next[0])
              if (picked) setMode(picked.value)
            }}
          >
            {MODES.map((m) => (
              <ToggleGroupItem key={m.value} value={m.value}>
                {m.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
        <ValueEditor
          key={field.id}
          projectId={projectId}
          field={field}
          value={value}
          onChange={setValue}
        />
        <Button
          size="sm"
          disabled={usedMode !== 'replace' && empty}
          onClick={() => {
            onApply(field.id, value, usedMode)
            setOpen(false)
          }}
        >
          {/* An unticked box is something to set; anything else left empty
              clears the field, which the button should be plain about. */}
          {usedMode === 'replace' && empty && field.type !== 'checkbox'
            ? `Clear on ${rows}`
            : `Apply to ${rows}`}
        </Button>
      </PopoverContent>
    </Popover>
  )
}
