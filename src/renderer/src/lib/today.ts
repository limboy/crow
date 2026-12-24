import { useSyncExternalStore } from 'react'
import { localToday } from '@shared/relativeDates'

const CHECK_EVERY_MS = 30_000

/** A timer aimed at midnight would be late by however long the computer slept,
 *  so the date is simply looked at now and then, and whenever the window comes
 *  back to the front. */
function subscribe(listener: () => void): () => void {
  const timer = setInterval(listener, CHECK_EVERY_MS)
  window.addEventListener('focus', listener)
  document.addEventListener('visibilitychange', listener)
  return () => {
    clearInterval(timer)
    window.removeEventListener('focus', listener)
    document.removeEventListener('visibilitychange', listener)
  }
}

/** The current day, for whatever has to change when it does. Components only
 *  render again once it's a different one. */
export function useToday(): string {
  return useSyncExternalStore(subscribe, localToday)
}
