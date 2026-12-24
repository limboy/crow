import { useState } from 'react'
import { ListFilter, Plus, X } from 'lucide-react'
import { rollupResultKind } from '@shared/filterRecords'
import {
  isRelativeDay,
  isRelativeRange,
  localToday,
  RELATIVE_DAYS,
  RELATIVE_RANGES
} from '@shared/relativeDates'
import type { Field, FilterMatch, FilterOperator, FilterRule } from '@shared/types'
import { ChoiceBadge } from '@/components/ChoiceBadge'
import { SelectEditor } from '@/components/editors/SelectEditor'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { choicesByIds, fieldTypeInfo, operatorsFor, RATING_MAX, recordLabel } from '@/lib/fields'
import { useRelationTable } from '@/lib/relations'
import { ToolbarButton } from './ToolbarButton'

const uuid = (): string => crypto.randomUUID()

export function FilterPopover({
  fields,
  label = 'Filter',
  filters,
  match,
  onMatchChange,
  onChange
}: {
  fields: Field[]
  label?: string
  filters: FilterRule[]
  match: FilterMatch
  onMatchChange: (match: FilterMatch) => void
  onChange: (filters: FilterRule[]) => void
}): React.JSX.Element {
  // The rule just added, whose value is the next thing to be typed.
  const [addedId, setAddedId] = useState<string>()
  const patchRule = (id: string, patch: Partial<FilterRule>): void => {
    onChange(filters.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)))
  }

  const addRule = (): void => {
    const field = fields[0]
    if (!field) return
    const id = uuid()
    setAddedId(id)
    onChange([
      ...filters,
      { id, fieldId: field.id, operator: operatorsFor(field)[0].value, value: undefined }
    ])
  }

  return (
    <Popover>
      <PopoverTrigger
        render={
          <ToolbarButton
            icon={ListFilter}
            label={label}
            count={filters.length > 0 ? filters.length : undefined}
            active={filters.length > 0}
          />
        }
      />
      <PopoverContent className="w-[500px] p-3" align="start">
        {filters.length === 0 ? (
          <p className="mb-2 text-sm text-muted-foreground">No filters applied.</p>
        ) : (
          <div className="mb-2 flex flex-col gap-1.5">
            {filters.map((rule) => (
              <FilterRuleRow
                key={rule.id}
                rule={rule}
                fields={fields}
                autoFocus={rule.id === addedId}
                onPatch={(patch) => patchRule(rule.id, patch)}
                onRemove={() => onChange(filters.filter((r) => r.id !== rule.id))}
              />
            ))}
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <Button variant="secondary" size="sm" onClick={addRule}>
            <Plus data-icon="inline-start" />
            Add filter
          </Button>
          {/* All and any only differ once there are two. */}
          {filters.length > 1 && (
            <ToggleGroup
              aria-label="Filter match mode"
              variant="segmented"
              size="xs"
              spacing={0}
              value={[match]}
              onValueChange={(value) => {
                const next = value[0]
                if (next === 'all' || next === 'any') onMatchChange(next)
              }}
            >
              <ToggleGroupItem value="all">Match all</ToggleGroupItem>
              <ToggleGroupItem value="any">Match any</ToggleGroupItem>
            </ToggleGroup>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function FilterRuleRow({
  rule,
  fields,
  autoFocus,
  onPatch,
  onRemove
}: {
  rule: FilterRule
  fields: Field[]
  /** Puts the cursor in the rule's value, where that's typed. */
  autoFocus?: boolean
  onPatch: (patch: Partial<FilterRule>) => void
  onRemove: () => void
}): React.JSX.Element {
  // Unset when the field was deleted, or became a type the rule can't compare
  // with. The row stays, for a field to be picked again or the rule removed.
  const field = fields.find((f) => f.id === rule.fieldId)
  const operators = field ? operatorsFor(field) : []
  const operator = operators.find((op) => op.value === rule.operator) ?? operators[0]

  const fieldItems = Object.fromEntries(
    fields.map((f) => {
      const info = fieldTypeInfo(f.type)
      return [
        f.id,
        <span key={f.id} className="flex items-center gap-1.5">
          <info.icon className="size-3.5 text-muted-foreground" />
          {f.name}
        </span>
      ]
    })
  )
  const operatorItems = Object.fromEntries(operators.map((op) => [op.value, op.label]))

  return (
    <div className="flex items-start gap-1.5">
      <Select
        items={fieldItems}
        value={field?.id ?? ''}
        onValueChange={(fieldId) => {
          const next = fields.find((f) => f.id === fieldId)
          if (!next) return
          onPatch({ fieldId: next.id, operator: operatorsFor(next)[0].value, value: undefined })
        }}
      >
        <SelectTrigger size="sm" className="w-32 shrink-0">
          <SelectValue placeholder="Field…" />
        </SelectTrigger>
        <SelectContent>
          {fields.map((f) => {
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

      {field ? (
        <>
          <Select
            items={operatorItems}
            value={operator.value}
            onValueChange={(op) => {
              const next = op as FilterOperator
              onPatch({ operator: next, value: valueForOperator(next, rule.value) })
            }}
          >
            <SelectTrigger size="sm" className="w-36 shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {operators.map((op) => (
                <SelectItem key={op.value} value={op.value}>
                  {op.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="min-w-0 flex-1">
            {operator.needsValue && (
              <FilterValueInput
                field={field}
                operator={operator.value}
                value={rule.value}
                autoFocus={autoFocus}
                onChange={(value) => onPatch({ value })}
              />
            )}
          </div>
        </>
      ) : (
        <p className="min-w-0 flex-1 self-center text-xs text-destructive">
          The field this used was deleted or changed.
        </p>
      )}

      <Button
        variant="ghost"
        size="icon"
        className="size-7 shrink-0 text-muted-foreground"
        aria-label="Remove condition"
        onClick={onRemove}
      >
        <X />
      </Button>
    </div>
  )
}

/** Carries a rule's value over to another operator, as far as it makes sense
 *  there: one choice becomes a list of one, but a day isn't a span of days. */
function valueForOperator(operator: FilterOperator, value: unknown): unknown {
  if (operator === 'isAnyOf' || operator === 'isNoneOf') {
    return Array.isArray(value) || value === undefined ? value : [value]
  }
  const single: unknown = Array.isArray(value) ? value[0] : value
  return (operator === 'within') === isRelativeRange(single) ? single : undefined
}

function FilterValueInput({
  field,
  operator,
  value,
  autoFocus,
  onChange
}: {
  field: Field
  operator: FilterOperator
  value: unknown
  autoFocus?: boolean
  onChange: (value: unknown) => void
}): React.JSX.Element | null {
  switch (field.type) {
    case 'select':
    case 'multiSelect': {
      if (operator === 'isAnyOf' || operator === 'isNoneOf') {
        return <ChoicesFilterValue field={field} value={value} onChange={onChange} />
      }
      const choices = field.options?.choices ?? []
      const choiceItems = Object.fromEntries(choices.map((c) => [c.id, c.name]))
      return (
        <Select
          items={choiceItems}
          value={typeof value === 'string' ? value : ''}
          onValueChange={(v) => onChange(v)}
        >
          <SelectTrigger size="sm" className="w-full">
            <SelectValue placeholder="Option…" />
          </SelectTrigger>
          <SelectContent>
            {choices.map((choice) => (
              <SelectItem key={choice.id} value={choice.id}>
                {choice.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )
    }
    case 'relation':
      return <RelationFilterValue field={field} value={value} onChange={onChange} />
    // Created/modified stamps are matched by the local day they fall on, so
    // they take the same day picker a date field does.
    case 'date':
    case 'createdTime':
    case 'lastModifiedTime':
      return operator === 'within' ? (
        <Select
          items={RELATIVE_RANGES}
          value={isRelativeRange(value) ? value : ''}
          onValueChange={(v) => onChange(v)}
        >
          <SelectTrigger size="sm" className="w-full">
            <SelectValue placeholder="Period…" />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(RELATIVE_RANGES).map(([range, label]) => (
              <SelectItem key={range} value={range}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <DayFilterValue value={value} onChange={onChange} />
      )
    case 'number':
      return (
        <Input
          autoFocus={autoFocus}
          type="number"
          className="h-8 text-sm"
          placeholder="Value"
          value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
          onChange={(e) => onChange(e.target.value)}
        />
      )
    case 'rollup': {
      const kind = rollupResultKind(field)
      if (kind === 'date') {
        return operator === 'within' ? (
          <Select
            items={RELATIVE_RANGES}
            value={isRelativeRange(value) ? value : ''}
            onValueChange={(v) => onChange(v)}
          >
            <SelectTrigger size="sm" className="w-full">
              <SelectValue placeholder="Period…" />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(RELATIVE_RANGES).map(([range, label]) => (
                <SelectItem key={range} value={range}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <DayFilterValue value={value} onChange={onChange} />
        )
      }
      if (kind === 'text') {
        return (
          <Input
            className="h-8 text-sm"
            placeholder="Value"
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value)}
          />
        )
      }
      return (
        <Input
          type="number"
          className="h-8 text-sm"
          placeholder="Value"
          value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
          onChange={(e) => onChange(e.target.value)}
        />
      )
    }
    case 'rating':
      return (
        <Input
          type="number"
          min={1}
          max={RATING_MAX}
          className="h-8 text-sm"
          placeholder="Stars"
          value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
          onChange={(e) => onChange(e.target.value)}
        />
      )
    case 'checkbox':
    case 'image':
    case 'audio':
    case 'video':
    case 'attachment':
      return null
    default:
      return (
        <Input
          autoFocus={autoFocus}
          className="h-8 text-sm"
          placeholder="Value"
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
        />
      )
  }
}

const EXACT_DAY = 'exact'

/** A day relative to today, which keeps up as time passes, or a fixed one. */
function DayFilterValue({
  value,
  onChange
}: {
  value: unknown
  onChange: (value: unknown) => void
}): React.JSX.Element {
  const exact = typeof value === 'string' && value !== '' && !isRelativeDay(value)
  return (
    <div className="flex flex-col gap-1">
      <Select
        items={{ ...RELATIVE_DAYS, [EXACT_DAY]: 'Exact date' }}
        value={isRelativeDay(value) ? value : exact ? EXACT_DAY : ''}
        onValueChange={(v) => onChange(v === EXACT_DAY ? localToday() : v)}
      >
        <SelectTrigger size="sm" className="w-full">
          <SelectValue placeholder="Day…" />
        </SelectTrigger>
        <SelectContent>
          {Object.entries(RELATIVE_DAYS).map(([day, label]) => (
            <SelectItem key={day} value={day}>
              {label}
            </SelectItem>
          ))}
          <SelectItem value={EXACT_DAY}>Exact date</SelectItem>
        </SelectContent>
      </Select>
      {exact && (
        <Input
          type="date"
          className="h-8 text-sm"
          value={value}
          // Emptied halfway through typing one; the day chosen last stands.
          onChange={(e) => e.target.value && onChange(e.target.value)}
        />
      )}
    </div>
  )
}

function ChoicesFilterValue({
  field,
  value,
  onChange
}: {
  field: Field
  value: unknown
  onChange: (value: unknown) => void
}): React.JSX.Element {
  const picked = choicesByIds(field, value)
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button variant="outline" size="sm" className="h-auto min-h-8 w-full justify-start py-1 font-normal">
            {picked.length > 0 ? (
              <span className="flex min-w-0 flex-wrap gap-1">
                {picked.map((choice) => (
                  <ChoiceBadge key={choice.id} choice={choice} />
                ))}
              </span>
            ) : (
              <span className="text-muted-foreground">Options…</span>
            )}
          </Button>
        }
      />
      <PopoverContent className="w-52 p-0" align="start">
        <SelectEditor field={field} value={value} multi onChange={onChange} />
      </PopoverContent>
    </Popover>
  )
}

/** Relation rules match on a linked record id, so the value is picked from
 *  the linked table rather than typed. */
function RelationFilterValue({
  field,
  value,
  onChange
}: {
  field: Field
  value: unknown
  onChange: (value: unknown) => void
}): React.JSX.Element {
  const target = useRelationTable(field)
  if (!target) {
    return <Input className="h-8 text-sm" disabled placeholder="Linked table missing" />
  }

  return (
    <Select
      items={Object.fromEntries(target.records.map((r) => [r.id, recordLabel(target, r)]))}
      value={typeof value === 'string' ? value : ''}
      onValueChange={(v) => onChange(v)}
    >
      <SelectTrigger size="sm" className="w-full">
        <SelectValue placeholder="Record…" />
      </SelectTrigger>
      <SelectContent>
        {target.records.map((record) => (
          <SelectItem key={record.id} value={record.id}>
            {recordLabel(target, record)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
