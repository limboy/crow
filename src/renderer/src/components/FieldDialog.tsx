import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { rollupResultKind } from '@shared/filterRecords'
import {
  evaluateFormula,
  fieldValueForFormula,
  formulaFieldRef,
  isFormulaError,
  resolveFormulaField,
  validateFormula
} from '@shared/formula'
import {
  canLookUp,
  canRollUpField,
  isFormulaField,
  isLinkedField
} from '@shared/linkedValues'
import type {
  DateFormat,
  Field,
  FieldType,
  FilterMatch,
  FilterRule,
  LinkedOptions,
  NumberFormat,
  NumberFormatStyle,
  RecordRow,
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
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { FilterRuleRow } from '@/components/toolbar/FilterPopover'
import {
  cellValue,
  CHOICE_COLOR_ORDER,
  CHOICE_DOT_CLASSES,
  DATE_FORMATS,
  displayValue,
  FIELD_TYPES,
  formatTimestamp,
  isTimestampField,
  nextChoiceColor,
  operatorsFor
} from '@/lib/fields'
import { useProjectTables } from '@/lib/relations'
import { useToday } from '@/lib/today'
import { cn, isSubmitKey } from '@/lib/utils'

const uuid = (): string => crypto.randomUUID()
const DEFAULT_OPTION = '__default__'

const ROLLUP_OPTIONS: { value: RollupAggregate; label: string }[] = [
  { value: 'count', label: 'Number of links' },
  { value: 'sum', label: 'Sum' },
  { value: 'average', label: 'Average' },
  { value: 'min', label: 'Smallest' },
  { value: 'max', label: 'Largest' },
  { value: 'unique', label: 'Count unique' },
  { value: 'join', label: 'Join unique values' },
  { value: 'earliest', label: 'Earliest date' },
  { value: 'latest', label: 'Latest date' }
]

const NUMBER_FORMAT_OPTIONS: { value: string; label: string }[] = [
  { value: DEFAULT_OPTION, label: 'Plain number' },
  { value: 'decimal', label: 'Decimal (1,234.56)' },
  { value: 'currency', label: 'Currency ($1,234.56)' },
  { value: 'percent', label: 'Percent (75%)' },
  { value: 'progress', label: 'Progress bar' }
]

const PRECISION_OPTIONS: { value: string; label: string }[] = [
  { value: DEFAULT_OPTION, label: 'Auto' },
  { value: '0', label: '0 (123)' },
  { value: '1', label: '1 (123.4)' },
  { value: '2', label: '2 (123.45)' },
  { value: '3', label: '3 (123.456)' },
  { value: '4', label: '4 (123.4567)' }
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
  sampleRecord,
  onSubmit
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  field?: Field
  defaultType?: FieldType
  /** The other fields of the table, for the types that read through one. */
  siblings?: Field[]
  /** First record of the table, used for live formula previews. */
  sampleRecord?: RecordRow
  onSubmit: (field: Field) => void
}): React.JSX.Element {
  const [name, setName] = useState('')
  const [type, setType] = useState<FieldType>('text')
  const [choices, setChoices] = useState<SelectChoice[]>([])
  const [newChoice, setNewChoice] = useState('')
  const [relationTableId, setRelationTableId] = useState('')
  const [relationMultiple, setRelationMultiple] = useState(true)
  const [linked, setLinked] = useState<LinkedOptions>({ relationFieldId: '' })
  const [dateFormat, setDateFormat] = useState<DateFormat | typeof DEFAULT_OPTION>(DEFAULT_OPTION)
  const [dateRange, setDateRange] = useState(false)
  const [numberFormat, setNumberFormat] = useState<NumberFormat | undefined>(undefined)
  const [formula, setFormula] = useState('')
  const formulaRef = useRef<HTMLTextAreaElement>(null)
  // Each format is labelled by what it does to a real timestamp, so the list
  // reads as a preview rather than a set of pattern strings. Frozen when the
  // dialog opens so the sample doesn't tick over mid-choice.
  const [sample, setSample] = useState(() => new Date().toISOString())
  // A relation can point at any table in the project, including its own — a
  // task with sub-tasks, say.
  const tables = useProjectTables()
  const today = useToday()
  // Lookups and rollups need a link to read through, so they're only offered
  // once the table has one.
  const links = siblings.filter((f) => f.type === 'relation' && f.id !== field?.id)
  const types = FIELD_TYPES.filter(
    (info) => links.length > 0 || !isLinkedField(info.type) || info.type === field?.type
  )

  useEffect(() => {
    if (open) {
      const initialType = field?.type ?? defaultType ?? 'text'
      setName(field?.name ?? '')
      setType(initialType)
      setChoices(field?.options?.choices ?? [])
      setNewChoice('')
      setRelationTableId(field?.relation?.tableId ?? tables[0]?.id ?? '')
      setRelationMultiple(field?.relation?.multiple ?? true)
      setLinked(field?.linked ?? { relationFieldId: links[0]?.id ?? '' })
      setDateFormat(
        field?.dateFormat ??
          (isTimestampField(initialType) ? DATE_FORMATS[0].value : DEFAULT_OPTION)
      )
      setDateRange(field?.dateRange ?? false)
      setNumberFormat(field?.numberFormat)
      setFormula(field?.formula ?? '')
      setSample(new Date().toISOString())
    }
  }, [open, field])

  const hasChoices = type === 'select' || type === 'multiSelect'
  const isRelation = type === 'relation'
  const isTimestamp = isTimestampField(type)
  const isDate = type === 'date'
  const isLinked = isLinkedField(type)
  const isFormula = isFormulaField(type)

  const through = links.find((f) => f.id === linked.relationFieldId)
  const throughTable = tables.find((t) => t.id === through?.relation?.tableId)
  const aggregate = linked.aggregate ?? 'count'
  const counts = type === 'rollup' && aggregate === 'count'
  const readable = (throughTable?.fields ?? []).filter((candidate) =>
    type === 'lookup' ? canLookUp(candidate) : canRollUpField(candidate, aggregate)
  )
  const source = readable.find((f) => f.id === linked.fieldId)

  const rollupKind =
    type === 'rollup' ? rollupResultKind({ id: '', name: '', type: 'rollup', linked: { ...linked, aggregate } }) : undefined
  const supportsNumberFormat =
    type === 'number' || isFormula || (type === 'rollup' && rollupKind === 'number')
  const supportsDateFormat =
    isTimestamp || isDate || isFormula || (type === 'rollup' && rollupKind === 'date')

  const formulaValidation = useMemo(
    () => (isFormula ? validateFormula(formula, siblings, field?.id) : { valid: true }),
    [isFormula, formula, siblings, field?.id]
  )

  const formulaPreview = useMemo(() => {
    if (!isFormula || !formulaValidation.valid || !sampleRecord) return undefined
    const raw = evaluateFormula(
      formula,
      (refName) => {
        const ref = resolveFormulaField(refName, siblings)
        if (!ref) return '#FIELD!'
        return fieldValueForFormula(ref, sampleRecord, tables, (f, r, all) =>
          displayValue(f, cellValue(f, r), all)
        )
      },
      today
    )
    if (raw === undefined) return 'Empty'
    if (isFormulaError(raw)) return raw
    const previewField: Field = {
      id: field?.id ?? '__preview__',
      name: name || 'Formula',
      type: 'formula',
      formula,
      numberFormat,
      dateFormat: dateFormat === DEFAULT_OPTION ? undefined : dateFormat
    }
    return displayValue(previewField, raw, tables)
  }, [isFormula, formulaValidation.valid, sampleRecord, formula, siblings, tables, today, field?.id, name, numberFormat, dateFormat])

  const canSubmit =
    name.trim() !== '' &&
    (!isRelation || relationTableId !== '') &&
    (!isLinked || (through !== undefined && (counts || source !== undefined))) &&
    (!isFormula || formulaValidation.valid)

  const addChoice = (): void => {
    const trimmed = newChoice.trim()
    if (!trimmed) return
    setChoices((prev) => [...prev, { id: uuid(), name: trimmed, color: nextChoiceColor(prev) }])
    setNewChoice('')
  }

  const insertFieldRef = (fieldName: string): void => {
    const token = formulaFieldRef(fieldName)
    const el = formulaRef.current
    if (!el) {
      setFormula((prev) => `${prev}${token}`)
      return
    }
    const start = el.selectionStart ?? formula.length
    const end = el.selectionEnd ?? formula.length
    const next = formula.slice(0, start) + token + formula.slice(end)
    setFormula(next)
    requestAnimationFrame(() => {
      el.focus()
      const cursor = start + token.length
      el.setSelectionRange(cursor, cursor)
    })
  }

  const handleSubmit = (): void => {
    const trimmed = name.trim()
    if (!canSubmit) return
    const keepsInverse =
      field?.type === 'relation' && field.relation?.tableId === relationTableId
    const resolvedDateFormat = isTimestamp
      ? dateFormat === DEFAULT_OPTION
        ? DATE_FORMATS[0].value
        : dateFormat
      : supportsDateFormat && dateFormat !== DEFAULT_OPTION
        ? dateFormat
        : undefined
    const cleanedFilters = linked.filters && linked.filters.length > 0 ? linked.filters : undefined
    onSubmit({
      id: field?.id ?? uuid(),
      name: trimmed,
      type,
      options: hasChoices ? { choices } : undefined,
      dateFormat: resolvedDateFormat,
      dateRange: isDate && dateRange ? true : undefined,
      numberFormat: supportsNumberFormat ? numberFormat : undefined,
      formula: isFormula ? formula.trim() : undefined,
      linked: isLinked
        ? {
            relationFieldId: linked.relationFieldId,
            fieldId: counts ? undefined : linked.fieldId,
            aggregate: type === 'rollup' ? aggregate : undefined,
            filters: cleanedFilters,
            filterMatch: cleanedFilters ? (linked.filterMatch ?? 'all') : undefined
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

  const otherFields = siblings.filter((f) => f.id !== field?.id)
  const linkedFilters = linked.filters ?? []
  const linkedFilterMatch: FilterMatch = linked.filterMatch ?? 'all'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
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
              onKeyDown={(e) => isSubmitKey(e) && !isFormula && handleSubmit()}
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
              onValueChange={(v) => {
                const nextType = v as FieldType
                setType(nextType)
                if (isTimestampField(nextType) && dateFormat === DEFAULT_OPTION) {
                  setDateFormat(DATE_FORMATS[0].value)
                }
              }}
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

          {isFormula && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="field-formula">Formula</Label>
                <span className="text-[11px] text-muted-foreground">
                  Use {'{Field Name}'}, IF, SUM, DAYS, CONCAT…
                </span>
              </div>
              <Textarea
                ref={formulaRef}
                id="field-formula"
                rows={3}
                className="font-mono text-xs"
                value={formula}
                onChange={(e) => setFormula(e.target.value)}
                placeholder='e.g. IF({Status} = "Done", 100, {Price} * {Qty})'
              />
              {otherFields.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {otherFields.map((candidate) => (
                    <button
                      key={candidate.id}
                      type="button"
                      onClick={() => insertFieldRef(candidate.name)}
                      className="rounded border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      {formulaFieldRef(candidate.name)}
                    </button>
                  ))}
                </div>
              )}
              {formula.trim() !== '' && !formulaValidation.valid && (
                <p className="text-xs text-destructive">{formulaValidation.error}</p>
              )}
              {formulaValidation.valid && formulaPreview !== undefined && (
                <div className="flex items-center gap-2 rounded-md border bg-muted/30 px-2.5 py-1.5 text-xs">
                  <span className="text-muted-foreground">Preview (row 1):</span>
                  <span
                    className={cn(
                      'truncate font-medium',
                      isFormulaError(formulaPreview) && 'font-mono text-destructive'
                    )}
                  >
                    {formulaPreview}
                  </span>
                </div>
              )}
            </div>
          )}

          {isDate && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={dateRange}
                onCheckedChange={(checked) => setDateRange(checked === true)}
              />
              Allow date range (start → end)
            </label>
          )}

          {supportsDateFormat && (
            <div className="flex flex-col gap-1.5">
              <Label>{isFormula ? 'Date format (optional)' : 'Date format'}</Label>
              <Select
                items={{
                  ...(isTimestamp ? {} : { [DEFAULT_OPTION]: 'Locale default' }),
                  ...Object.fromEntries(
                    DATE_FORMATS.map((info) => [info.value, formatTimestamp(sample, info.value)])
                  )
                }}
                value={dateFormat}
                onValueChange={(v) => setDateFormat(v as DateFormat | typeof DEFAULT_OPTION)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {!isTimestamp && <SelectItem value={DEFAULT_OPTION}>Locale default</SelectItem>}
                  {DATE_FORMATS.map((info) => (
                    <SelectItem key={info.value} value={info.value}>
                      {formatTimestamp(sample, info.value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {supportsNumberFormat && (
            <NumberFormatSection
              label={isFormula ? 'Number format (optional)' : 'Format'}
              value={numberFormat}
              onChange={setNumberFormat}
            />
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
                      ? `${throughTable.name} has no compatible fields`
                      : 'Pick a field'
                  }
                  onChange={(fieldId) => setLinked({ ...linked, fieldId })}
                />
              )}
              {throughTable && throughTable.fields.length > 0 && (
                <div className="flex flex-col gap-2 rounded-md border bg-muted/20 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs text-muted-foreground">
                      Filter linked {throughTable.name} (optional)
                    </Label>
                    {linkedFilters.length > 1 && (
                      <ToggleGroup
                        aria-label="Linked filter match mode"
                        variant="segmented"
                        size="xs"
                        spacing={0}
                        value={[linkedFilterMatch]}
                        onValueChange={(value) => {
                          const next = value[0]
                          if (next === 'all' || next === 'any') {
                            setLinked({ ...linked, filterMatch: next })
                          }
                        }}
                      >
                        <ToggleGroupItem value="all">All</ToggleGroupItem>
                        <ToggleGroupItem value="any">Any</ToggleGroupItem>
                      </ToggleGroup>
                    )}
                  </div>
                  {linkedFilters.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      {linkedFilters.map((rule) => (
                        <FilterRuleRow
                          key={rule.id}
                          rule={rule}
                          fields={throughTable.fields}
                          onPatch={(patch: Partial<FilterRule>) =>
                            setLinked({
                              ...linked,
                              filters: linkedFilters.map((r) =>
                                r.id === rule.id ? { ...r, ...patch } : r
                              )
                            })
                          }
                          onRemove={() =>
                            setLinked({
                              ...linked,
                              filters: linkedFilters.filter((r) => r.id !== rule.id)
                            })
                          }
                        />
                      ))}
                    </div>
                  )}
                  <div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="h-6 px-1.5 text-xs text-muted-foreground"
                      onClick={() => {
                        const targetField = throughTable.fields[0]
                        if (!targetField) return
                        setLinked({
                          ...linked,
                          filters: [
                            ...linkedFilters,
                            {
                              id: uuid(),
                              fieldId: targetField.id,
                              operator: operatorsFor(targetField)[0].value,
                              value: undefined
                            }
                          ]
                        })
                      }}
                    >
                      <Plus className="size-3" />
                      Add condition
                    </Button>
                  </div>
                </div>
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
                          <Button
                            variant="outline"
                            size="icon"
                            className="size-8 shrink-0"
                            aria-label={`Color of ${choice.name}`}
                          >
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
                            <span
                              className={cn('size-3.5 rounded-full', CHOICE_DOT_CLASSES[color])}
                            />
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
                      aria-label={`Remove ${choice.name}`}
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
                      if (isSubmitKey(e)) {
                        e.preventDefault()
                        addChoice()
                      }
                    }}
                  />
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-8 shrink-0"
                    aria-label="Add option"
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

function NumberFormatSection({
  label,
  value,
  onChange
}: {
  label: string
  value: NumberFormat | undefined
  onChange: (next: NumberFormat | undefined) => void
}): React.JSX.Element {
  const styleValue = value?.style ?? DEFAULT_OPTION

  const setStyle = (next: string): void => {
    if (next === DEFAULT_OPTION) {
      onChange(undefined)
      return
    }
    const style = next as NumberFormatStyle
    onChange({
      style,
      precision: style === 'currency' ? (value?.precision ?? 2) : value?.precision,
      currency: style === 'currency' ? (value?.currency ?? '$') : undefined,
      thousands: value?.thousands ?? true,
      progressMax: style === 'progress' ? (value?.progressMax ?? 100) : undefined
    })
  }

  return (
    <div className="flex flex-col gap-2">
      <OptionSelect
        label={label}
        options={NUMBER_FORMAT_OPTIONS}
        value={styleValue}
        onChange={setStyle}
      />
      {value && (
        <div className="grid grid-cols-2 gap-2 rounded-md border bg-muted/20 p-2.5">
          {value.style === 'currency' && (
            <div className="flex flex-col gap-1">
              <Label className="text-xs">Symbol</Label>
              <Input
                className="h-8"
                value={value.currency ?? '$'}
                onChange={(e) => onChange({ ...value, currency: e.target.value })}
                placeholder="$"
              />
            </div>
          )}
          {value.style === 'progress' && (
            <div className="flex flex-col gap-1">
              <Label className="text-xs">Max value</Label>
              <Input
                type="number"
                className="h-8"
                value={value.progressMax ?? 100}
                onChange={(e) => {
                  const num = Number(e.target.value)
                  onChange({ ...value, progressMax: Number.isFinite(num) && num > 0 ? num : 100 })
                }}
              />
            </div>
          )}
          <div className="flex flex-col gap-1">
            <Label className="text-xs">Decimals</Label>
            <Select
              items={Object.fromEntries(PRECISION_OPTIONS.map((o) => [o.value, o.label]))}
              value={value.precision === undefined ? DEFAULT_OPTION : String(value.precision)}
              onValueChange={(next) =>
                onChange({
                  ...value,
                  precision: next === DEFAULT_OPTION ? undefined : Number(next)
                })
              }
            >
              <SelectTrigger size="sm" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRECISION_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {(value.style === 'decimal' || value.style === 'currency' || value.style === 'percent') && (
            <label className="col-span-2 flex items-center gap-2 pt-1 text-xs text-muted-foreground">
              <Checkbox
                checked={value.thousands !== false}
                onCheckedChange={(checked) => onChange({ ...value, thousands: checked === true })}
              />
              Use thousands separator
            </label>
          )}
          {value.style === 'percent' && (
            <p className="col-span-2 text-[11px] text-muted-foreground">
              Values like 0.75 display as 75%.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
