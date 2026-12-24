import { format } from 'date-fns'
import type { DateRange } from 'react-day-picker'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Input } from '@/components/ui/input'
import { buildDateValue, dateValueParts } from '@/lib/fields'

export function DateEditor({
  value,
  range = false,
  onChange,
  onDone
}: {
  value: unknown
  /** When true, allows selecting a start and end date range. */
  range?: boolean
  onChange: (value: unknown) => void
  onDone?: () => void
}): React.JSX.Element {
  const parts = dateValueParts(value)
  const startDate = parts ? new Date(`${parts.date}T00:00:00`) : undefined
  const endDate = parts?.endDate ? new Date(`${parts.endDate}T00:00:00`) : undefined

  const setSingleDate = (date: Date): void => {
    const day = format(date, 'yyyy-MM-dd')
    onChange(parts?.time ? `${day}T${parts.time}` : day)
  }

  const setRangeDate = (selected: DateRange | undefined): void => {
    if (!selected?.from) {
      onChange(undefined)
      return
    }
    const startDay = format(selected.from, 'yyyy-MM-dd')
    const endDay = selected.to ? format(selected.to, 'yyyy-MM-dd') : undefined
    onChange(
      buildDateValue({
        date: startDay,
        time: parts?.time,
        endDate: endDay && endDay !== startDay ? endDay : undefined,
        endTime: endDay && endDay !== startDay ? parts?.endTime : undefined
      })
    )
  }

  const setTime = (time: string): void => {
    if (!parts) return
    onChange(
      buildDateValue({
        ...parts,
        time: time || undefined
      })
    )
  }

  const setEndTime = (endTime: string): void => {
    if (!parts || !parts.endDate) return
    onChange(
      buildDateValue({
        ...parts,
        endTime: endTime || undefined
      })
    )
  }

  return (
    <div>
      {range ? (
        <Calendar
          mode="range"
          selected={startDate ? { from: startDate, to: endDate ?? startDate } : undefined}
          defaultMonth={startDate}
          // As in the calendar view.
          weekStartsOn={1}
          onSelect={setRangeDate}
        />
      ) : (
        <Calendar
          mode="single"
          // Picking the day it's already on keeps it; Clear is what empties it.
          required
          selected={startDate}
          defaultMonth={startDate}
          // As in the calendar view.
          weekStartsOn={1}
          onSelect={setSingleDate}
        />
      )}
      <div className="flex flex-col gap-1.5 border-t p-2">
        <div className="flex items-center gap-2">
          <Input
            type="time"
            aria-label={range ? 'Start time' : 'Event time'}
            value={parts?.time ?? ''}
            disabled={!parts}
            onChange={(event) => setTime(event.target.value)}
          />
          {parts?.time && (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => setTime('')}
            >
              All day
            </Button>
          )}
        </div>
        {range && parts?.endDate && (
          <div className="flex items-center gap-2">
            <Input
              type="time"
              aria-label="End time"
              value={parts.endTime ?? ''}
              onChange={(event) => setEndTime(event.target.value)}
            />
            {parts.endTime && (
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                onClick={() => setEndTime('')}
              >
                Clear
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="flex items-center justify-between border-t p-2">
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          onClick={() => onChange(undefined)}
        >
          Clear
        </Button>
        {onDone && (
          <Button size="sm" onClick={onDone}>
            Done
          </Button>
        )}
      </div>
    </div>
  )
}
