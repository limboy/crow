import { Paintbrush, Plus, Trash2 } from 'lucide-react'
import type { ChoiceColor, ColorRule, Field, FilterRule } from '@shared/types'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { CHOICE_COLOR_ORDER, CHOICE_DOT_CLASSES, operatorsFor } from '@/lib/fields'
import { cn } from '@/lib/utils'
import { FilterRuleRow } from './FilterPopover'
import { ToolbarButton } from './ToolbarButton'

const uuid = (): string => crypto.randomUUID()
const ROW_SCOPE = '__row__'

/**
 * Toolbar popover for conditional formatting rules. Each rule pairs a color,
 * a target (entire row/card or a single column cell in table views), and one
 * or more filter conditions evaluated against every record.
 */
export function ColorPopover({
  fields,
  rules,
  onChange,
  allowCellTarget = true
}: {
  fields: Field[]
  rules: ColorRule[] | undefined
  onChange: (rules: ColorRule[] | undefined) => void
  /** Table view allows highlighting either the entire row or a single column;
   *  card-based views (Kanban, Gallery, Calendar) highlight the whole card. */
  allowCellTarget?: boolean
}): React.JSX.Element {
  const list = rules ?? []

  const commit = (next: ColorRule[]): void => {
    onChange(next.length > 0 ? next : undefined)
  }

  const addRule = (): void => {
    const field = fields[0]
    if (!field) return
    const usedColors = list.map((r) => r.color)
    const palette: ChoiceColor[] = ['red', 'amber', 'green', 'blue', 'purple', 'orange', 'teal', 'pink', 'indigo', 'gray']
    const color = palette.find((c) => !usedColors.includes(c)) ?? palette[list.length % palette.length]
    const rule: ColorRule = {
      id: uuid(),
      color,
      target: 'row',
      filters: [
        {
          id: uuid(),
          fieldId: field.id,
          operator: operatorsFor(field)[0].value,
          value: undefined
        }
      ],
      filterMatch: 'all'
    }
    commit([...list, rule])
  }

  const patchRule = (id: string, patch: Partial<ColorRule>): void => {
    commit(list.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  const removeRule = (id: string): void => {
    commit(list.filter((r) => r.id !== id))
  }

  const scopeItems: Record<string, string> = {
    [ROW_SCOPE]: allowCellTarget ? 'Entire Row' : 'Card',
    ...(allowCellTarget
      ? Object.fromEntries(fields.map((f) => [f.id, `Cell: ${f.name}`]))
      : {})
  }

  return (
    <Popover>
      <PopoverTrigger
        render={
          <ToolbarButton
            icon={Paintbrush}
            label="Color"
            count={list.length > 0 ? list.length : undefined}
            active={list.length > 0}
          />
        }
      />
      <PopoverContent className="w-[540px] max-h-[70vh] gap-2.5 overflow-y-auto p-3" align="start">
        {list.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Highlight {allowCellTarget ? 'rows or cells' : 'cards'} when records match conditions.
          </p>
        ) : (
          <div className="mb-3 flex flex-col gap-2.5">
            {list.map((rule) => {
              const scopeValue =
                allowCellTarget && rule.target === 'cell' && rule.fieldId ? rule.fieldId : ROW_SCOPE
              return (
                <div
                  key={rule.id}
                  className="flex flex-col gap-2 rounded-md border bg-muted/20 p-2.5"
                >
                  <div className="flex items-center gap-2">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="outline"
                            size="icon"
                            className="size-7 shrink-0"
                            aria-label="Pick highlight color"
                          >
                            <span
                              className={cn(
                                'size-3 rounded-full',
                                CHOICE_DOT_CLASSES[rule.color]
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
                            onClick={() => patchRule(rule.id, { color })}
                          >
                            <span
                              className={cn('size-3.5 rounded-full', CHOICE_DOT_CLASSES[color])}
                            />
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>

                    {allowCellTarget ? (
                      <Select
                        items={scopeItems}
                        value={scopeValue}
                        onValueChange={(next) => {
                          if (!next || next === ROW_SCOPE) {
                            patchRule(rule.id, { target: 'row', fieldId: undefined })
                          } else {
                            patchRule(rule.id, { target: 'cell', fieldId: next })
                          }
                        }}
                      >
                        <SelectTrigger size="sm" className="w-44 shrink-0">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={ROW_SCOPE}>Entire Row</SelectItem>
                          {fields.map((f) => (
                            <SelectItem key={f.id} value={f.id}>
                              Cell: {f.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <span className="text-xs font-medium text-muted-foreground">
                        Highlight card when
                      </span>
                    )}

                    {rule.filters.length > 1 && (
                      <ToggleGroup
                        aria-label="Rule match mode"
                        variant="segmented"
                        size="xs"
                        spacing={0}
                        value={[rule.filterMatch]}
                        onValueChange={(value) => {
                          const next = value[0]
                          if (next === 'all' || next === 'any') {
                            patchRule(rule.id, { filterMatch: next })
                          }
                        }}
                      >
                        <ToggleGroupItem value="all">All</ToggleGroupItem>
                        <ToggleGroupItem value="any">Any</ToggleGroupItem>
                      </ToggleGroup>
                    )}

                    <Button
                      variant="ghost"
                      size="icon"
                      className="ml-auto size-7 shrink-0 text-muted-foreground hover:text-destructive"
                      aria-label="Remove color rule"
                      onClick={() => removeRule(rule.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    {rule.filters.map((filter) => (
                      <FilterRuleRow
                        key={filter.id}
                        rule={filter}
                        fields={fields}
                        onPatch={(patch: Partial<FilterRule>) =>
                          patchRule(rule.id, {
                            filters: rule.filters.map((f) =>
                              f.id === filter.id ? { ...f, ...patch } : f
                            )
                          })
                        }
                        onRemove={() =>
                          patchRule(rule.id, {
                            filters: rule.filters.filter((f) => f.id !== filter.id)
                          })
                        }
                      />
                    ))}
                  </div>

                  <div>
                    <Button
                      variant="ghost"
                      size="xs"
                      className="h-6 px-1.5 text-xs text-muted-foreground"
                      onClick={() => {
                        const field = fields[0]
                        if (!field) return
                        patchRule(rule.id, {
                          filters: [
                            ...rule.filters,
                            {
                              id: uuid(),
                              fieldId: field.id,
                              operator: operatorsFor(field)[0].value,
                              value: undefined
                            }
                          ]
                        })
                      }}
                    >
                      <Plus className="size-3" />
                      Add Condition
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <Button variant="secondary" size="sm" onClick={addRule}>
            <Plus data-icon="inline-start" />
            Add Color Rule
          </Button>
          {list.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="text-xs text-muted-foreground"
              onClick={() => onChange(undefined)}
            >
              Clear All
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
