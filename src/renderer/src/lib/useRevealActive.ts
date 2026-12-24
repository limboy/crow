import { useEffect, useRef } from 'react'

/** For a strip of tabs too long for its place: keeps the one marked
 *  `data-active` scrolled into view as `activeId` changes. */
export function useRevealActive(activeId: string | undefined): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current
      ?.querySelector('[data-active="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeId])
  return ref
}
