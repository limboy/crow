/** `initialFocus` for a popover around the date picker: the day it's on, or
 *  today, rather than the button for the month before. That's the one day the
 *  picker keeps in the tab order. Falls back to the default without one. */
export function calendarDay(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    '[data-slot="popover-content"] [data-slot="calendar"] button[data-day][tabindex="0"]'
  )
}
