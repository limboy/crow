import { Check } from 'lucide-react'
import type { Field } from '@shared/types'
import { ChoiceBadge } from '@/components/ChoiceBadge'
import { RatingStars } from '@/components/RatingStars'
import { choiceById, choicesByIds, displayValue } from '@/lib/fields'

function PreviewCell({ field, value }: { field: Field; value: unknown }): React.JSX.Element | null {
  if (field.type === 'select' || field.type === 'multiSelect') {
    const choices =
      field.type === 'select'
        ? [choiceById(field, value)].filter((choice) => choice !== undefined)
        : choicesByIds(field, value)
    return (
      <span className="flex gap-1 overflow-hidden">
        {choices.map((choice) => (
          <ChoiceBadge
            key={choice.id}
            choice={choice}
            className="shrink-0 rounded-sm px-1 py-0 text-[10px]"
          />
        ))}
      </span>
    )
  }
  if (field.type === 'checkbox') return value === true ? <Check className="size-3" /> : null
  if (field.type === 'rating' && typeof value === 'number') {
    return <RatingStars value={value} className="gap-0 align-middle [&_svg]:size-2.5" />
  }
  return <>{displayValue(field, value)}</>
}

/** The top of a table, drawn small. It's a picture of a document rather than
 *  something to read out or use. */
export function DocumentPreview({
  fields,
  rows
}: {
  fields: Field[]
  /** The fields' values, one array per record. */
  rows: unknown[][]
}): React.JSX.Element {
  return (
    <table aria-hidden className="w-full table-fixed border-collapse text-left text-[11px]">
      <thead>
        <tr className="h-6.5 border-b text-muted-foreground">
          {fields.map((field) => (
            <th
              key={field.id}
              // The first column names the record, so it gets the most room.
              className="truncate border-r px-2 font-medium first:not-last:w-[42%] last:border-r-0"
            >
              {field.name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index} className="h-6.5 border-b">
            {fields.map((field, column) => (
              <td key={field.id} className="truncate border-r px-2 last:border-r-0">
                <PreviewCell field={field} value={row[column]} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
