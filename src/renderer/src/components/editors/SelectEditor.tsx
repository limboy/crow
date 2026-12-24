import { useState } from 'react'
import { Plus } from 'lucide-react'
import type { Field } from '@shared/types'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator
} from '@/components/ui/command'
import { CHOICE_DOT_CLASSES } from '@/lib/fields'
import { cn } from '@/lib/utils'

/**
 * Popover body for picking select / multiSelect values. Single select stores a
 * choice id (or undefined), multi select stores an array of choice ids.
 */
export function SelectEditor({
  field,
  value,
  multi,
  onChange,
  onCreate,
  onDone
}: {
  field: Field
  value: unknown
  multi: boolean
  onChange: (value: unknown) => void
  /** Adds a choice by this name and picks it; without it, only the field
   *  dialog can add one. */
  onCreate?: (name: string) => void
  onDone?: () => void
}): React.JSX.Element {
  const [search, setSearch] = useState('')
  const choices = field.options?.choices ?? []
  const newName = search.trim()
  const canCreate =
    onCreate !== undefined &&
    newName !== '' &&
    !choices.some((choice) => choice.name.toLowerCase() === newName.toLowerCase())
  const selectedIds = multi
    ? Array.isArray(value)
      ? (value as string[])
      : []
    : typeof value === 'string'
      ? [value]
      : []

  const toggle = (choiceId: string): void => {
    if (multi) {
      const next = selectedIds.includes(choiceId)
        ? selectedIds.filter((id) => id !== choiceId)
        : [...selectedIds, choiceId]
      onChange(next)
    } else {
      onChange(selectedIds.includes(choiceId) ? undefined : choiceId)
      onDone?.()
    }
  }

  return (
    // cmdk always keeps some item "selected" internally, and falls back to
    // auto-highlighting the first item unless the initial value already
    // matches something — which made an arbitrary (often unselected) option
    // look highlighted on open. Point it at a value no item can match, so
    // nothing is highlighted until the user actually hovers or presses an
    // arrow key, matching the other option menus in the app (where the
    // checkmark alone marks the current value).
    <Command defaultValue="__no_initial_highlight__">
      <CommandInput
        placeholder={onCreate ? 'Find or add an option…' : 'Search options…'}
        value={search}
        onValueChange={setSearch}
      />
      <CommandList>
        {!canCreate && <CommandEmpty>No options found.</CommandEmpty>}
        <CommandGroup>
          {choices.map((choice) => (
            <CommandItem
              key={choice.id}
              value={choice.name}
              data-checked={selectedIds.includes(choice.id)}
              onSelect={() => toggle(choice.id)}
            >
              <span className={cn('size-2.5 shrink-0 rounded-full', CHOICE_DOT_CLASSES[choice.color])} />
              <span className="truncate">{choice.name}</span>
            </CommandItem>
          ))}
        </CommandGroup>
        {canCreate && (
          <CommandGroup forceMount>
            <CommandItem
              forceMount
              value="__create__"
              onSelect={() => {
                onCreate(newName)
                setSearch('')
                if (!multi) onDone?.()
              }}
            >
              <Plus className="text-muted-foreground" />
              <span className="truncate">Create “{newName}”</span>
            </CommandItem>
          </CommandGroup>
        )}
        {!multi && selectedIds.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup>
              <CommandItem
                value="__clear__"
                className="text-muted-foreground"
                onSelect={() => {
                  onChange(undefined)
                  onDone?.()
                }}
              >
                Clear selection
              </CommandItem>
            </CommandGroup>
          </>
        )}
      </CommandList>
    </Command>
  )
}
