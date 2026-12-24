import { useEffect, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { canLookUp, isLinkedField, isNumeric } from '@shared/linkedValues'
import type {
  DateFormat,
  Field,
  FieldType,
  LinkedOptions,
  RollupAggregate,
  SelectChoice
} from '@shared/types'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  CHOICE_COLOR_ORDER,
  CHOICE_DOT_CLASSES,
  DATE_FORMATS,
  FIELD_TYPES,
  formatTimestamp,
  isTimestampField,
  nextChoiceColor
} from '@/lib/fields'
import { useProjectTables } from '@/lib/relations'
import { cn } from '@/lib/utils'

const uuid = (): string => crypto.randomUUID()

const ROLLUP_OPTIONS: { value: RollupAggregate; label: string }[] = [
  { value: 'count', label: 'Number of links' },
  { value: 'sum', label: 'Sum' },
  { value: 'average', label: 'Average' },
  { value: 'min', label: 'Smallest' },
  { value: 'max', label: 'Largest' }
]

function OptionSelect({
  label,
  options,
  value,
  placeholder,
  onChange
}: {
  label: string
  options: { value: string; label: string }[]
  value: string
  placeholder?: string
  onChange: (value: string) => void
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      <Select
        items={Object.fromEntries(options.map((o) => [o.value, o.label]))}
        value={value}
        onValueChange={(next) => next && onChange(next)}
      >
        <SelectTrigger className="w-full" aria-label={label}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/**
 * Create or edit a field. Pass `field` to edit; omit it to create.
 * Calls onSubmit with the complete field definition.
 */
export function FieldDialog({
  open,
  onOpenChange,
  field,
  defaultType,
  siblings = [],
  onSubmit
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  field?: Field
  defaultType?: FieldType
  /** The other fields of the table, for the types that read through one. */
  siblings?: Field[]
  onSubmit: (field: Field) => void
}): React.JSX.Element {
  const [name, setName] = useState('')
  const [type, setType] = useState<FieldType>('text')
  const [choices, setChoices] = useState<SelectChoice[]>([])
  const [newChoice, setNewChoice] = useState('')
  const [relationTableId, setRelationTableId] = useState('')
  const [relationMultiple, setRelationMultiple] = useState(true)
  const [linked, setLinked] = useState<LinkedOptions>({ relationFieldId: '' })
  const [dateFormat, setDateFormat] = useState<DateFormat>(DATE_FORMATS[0].value)
  // Each format is labelled by what it does to a real timestamp, so the list
  // reads as a preview rather than a set of pattern strings. Frozen when the
  // dialog opens so the sample doesn't tick over mid-choice.
  const [sample, setSample] = useState(() => new Date().toISOString())
  // A relation can point at any table in the project, including its own — a
  // task with sub-tasks, say.
  const tables = useProjectTables()
  // Lookups and rollups need a link to read through, so they're only offered
  // once the table has one.
  const links = siblings.filter((f) => f.type === 'relation' && f.id !== field?.id)
  const types = FIELD_TYPES.filter(
    (info) => links.length > 0 || !isLinkedField(info.type) || info.type === field?.type
  )

  useEffect(() => {
    if (open) {
      setName(field?.name ?? '')
      setType(field?.type ?? defaultType ?? 'text')
      setChoices(field?.options?.choices ?? [])
      setNewChoice('')
      setRelationTableId(field?.relation?.tableId ?? tables[0]?.id ?? '')
      setRelationMultiple(field?.relation?.multiple ?? true)
      setLinked(field?.linked ?? { relationFieldId: links[0]?.id ?? '' })
      setDateFormat(field?.dateFormat ?? DATE_FORMATS[0].value)
      setSample(new Date().toISOString())
    }
  }, [open, field])

  const hasChoices = type === 'select' || type === 'multiSelect'
  const isRelation = type === 'relation'
  const isTimestamp = isTimestampField(type)
  const isLinked = isLinkedField(type)
  // The linked table is the one thing a relation can't do without; everything
  // else about a field has a sensible default.
  const through = links.find((f) => f.id === linked.relationFieldId)
  const throughTable = tables.find((t) => t.id === through?.relation?.tableId)
  const aggregate = linked.aggregate ?? 'count'
  const counts = type === 'rollup' && aggregate === 'count'
  const readable = (throughTable?.fields ?? []).filter(type === 'lookup' ? canLookUp : isNumeric)
  const source = readable.find((f) => f.id === linked.fieldId)
  const canSubmit =
    name.trim() !== '' &&
    (!isRelation || relationTableId !== '') &&
    (!isLinked || (through !== undefined && (counts || source !== undefined)))

  const addChoice = (): void => {
    const trimmed = newChoice.trim()
    if (!trimmed) return
    setChoices((prev) => [...prev, { id: uuid(), name: trimmed, color: nextChoiceColor(prev) }])
    setNewChoice('')
  }

  const handleSubmit = (): void => {
    const trimmed = name.trim()
    if (!canSubmit) return
    const keepsInverse =
      field?.type === 'relation' && field.relation?.tableId === relationTableId
    onSubmit({
      id: field?.id ?? uuid(),
      name: trimmed,
      type,
      options: hasChoices ? { choices } : undefined,
      dateFormat: isTimestamp ? dateFormat : undefined,
      linked: isLinked
        ? {
            relationFieldId: linked.relationFieldId,
            fieldId: counts ? undefined : linked.fieldId,
            aggregate: type === 'rollup' ? aggregate : undefined
          }
        : undefined,
      relation: isRelation
        ? {
            tableId: relationTableId,
            multiple: relationMultiple,
            inverseFieldId: keepsInverse ? field.relation!.inverseFieldId : uuid()
          }
        : undefined
    })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{field ? 'Edit field' : 'New field'}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="field-name">Name</Label>
            <Input
              id="field-name"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
              placeholder="Field name"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>Type</Label>
            <Select
              items={Object.fromEntries(
                types.map((info) => [
                  info.type,
                  <span key={info.type} className="flex items-center gap-1.5">
                    <info.icon className="size-4 text-muted-foreground" />
                    {info.label}
                  </span>
                ])
              )}
              value={type}
              onValueChange={(v) => setType(v as FieldType)}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {types.map((info) => (
                  <SelectItem key={info.type} value={info.type}>
                    <span className="flex items-center gap-1.5">
                      <info.icon className="size-4 text-muted-foreground" />
                      {info.label}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {isTimestamp && (
            <div className="flex flex-col gap-1.5">
              <Label>Date format</Label>
              <Select
                items={Object.fromEntries(
                  DATE_FORMATS.map((info) => [info.value, formatTimestamp(sample, info.value)])
                )}
                value={dateFormat}
                onValueChange={(v) => setDateFormat(v as DateFormat)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DATE_FORMATS.map((info) => (
                    <SelectItem key={info.value} value={info.value}>
                      {formatTimestamp(sample, info.value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {isRelation && (
            <div className="flex flex-col gap-1.5">
              <Label>Linked table</Label>
              <Select
                items={Object.fromEntries(tables.map((t) => [t.id, t.name]))}
                value={relationTableId}
                onValueChange={(v) => setRelationTableId(v as string)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Pick a table" />
                </SelectTrigger>
                <SelectContent>
                  {tables.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <label className="mt-1 flex items-center gap-2 text-sm">
                <Checkbox
                  checked={relationMultiple}
                  onCheckedChange={(checked) => setRelationMultiple(checked === true)}
                />
                Allow linking multiple records
              </label>
            </div>
          )}

          {isLinked && (
            <>
              <OptionSelect
                label="Through the link"
                options={links.map((f) => ({ value: f.id, label: f.name }))}
                value={linked.relationFieldId}
                placeholder="Pick a link field"
                onChange={(relationFieldId) =>
                  setLinked({ relationFieldId, aggregate: linked.aggregate })
                }
              />
              {type === 'rollup' && (
                <OptionSelect
                  label="Show"
                  options={ROLLUP_OPTIONS}
                  value={aggregate}
                  onChange={(value) =>
                    setLinked({ ...linked, aggregate: value as RollupAggregate })
                  }
                />
              )}
              {!counts && (
                <OptionSelect
                  label={throughTable ? `Field in ${throughTable.name}` : 'Field'}
                  options={readable.map((f) => ({ value: f.id, label: f.name }))}
                  value={source?.id ?? ''}
                  placeholder={
                    throughTable && readable.length === 0
                      ? `${throughTable.name} has no number fields`
                      : 'Pick a field'
                  }
                  onChange={(fieldId) => setLinked({ ...linked, fieldId })}
                />
              )}
            </>
          )}

          {hasChoices && (
            <div className="flex flex-col gap-1.5">
              <Label>Options</Label>
              <div className="flex flex-col gap-1">
                {choices.map((choice) => (
                  <div key={choice.id} className="flex items-center gap-1.5">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button variant="outline" size="icon" className="size-8 shrink-0">
                            <span
                              className={cn(
                                'size-3 rounded-full',
                                CHOICE_DOT_CLASSES[choice.color]
                              )}
                            />
                          </Button>
                        }
                      />
                      <DropdownMenuContent align="start" className="grid grid-cols-5 gap-1 p-1.5">
                        {CHOICE_COLOR_ORDER.map((color) => (
                          <DropdownMenuItem
                            key={color}
                            className="size-7 justify-center p-0"
                            onClick={() =>
                              setChoices((prev) =>
                                prev.map((c) => (c.id === choice.id ? { ...c, color } : c))
                              )
                            }
                          >
                            <span className={cn('size-3.5 rounded-full', CHOICE_DOT_CLASSES[color])} />
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <Input
                      className="h-8"
                      value={choice.name}
                      onChange={(e) =>
                        setChoices((prev) =>
                          prev.map((c) => (c.id === choice.id ? { ...c, name: e.target.value } : c))
                        )
                      }
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 shrink-0 text-muted-foreground"
                      onClick={() => setChoices((prev) => prev.filter((c) => c.id !== choice.id))}
                    >
                      <X />
                    </Button>
                  </div>
                ))}
                <div className="flex items-center gap-1.5">
                  <Input
                    className="h-8"
                    placeholder="Add an option…"
                    value={newChoice}
                    onChange={(e) => setNewChoice(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addChoice()
                      }
                    }}
                  />
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-8 shrink-0"
                    onClick={addChoice}
                    disabled={!newChoice.trim()}
                  >
                    <Plus />
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={!canSubmit}>
            {field ? 'Save' : 'Create field'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
