import { useCallback, useEffect, useState } from 'react'

const STEP = 60
/** How far below the visible part of the list the next cards get rendered. */
const MARGIN = '1200px'

/**
 * Renders a long list of cards a stretch at a time: the first ones straight
 * away, and more as scrolling gets near the end of them. Cards are as tall as
 * their contents, so unlike the table's rows they can't be laid out without
 * being rendered — but nobody looks at the thousandth one without scrolling
 * past the ones before it.
 *
 * Put an element with `sentinelRef` after the rendered cards, directly inside
 * whatever scrolls or anywhere below it. `mustShow` is the index of a card
 * that has to be there regardless, e.g. the one find has jumped to; -1 for none.
 */
export function useGradualList(
  total: number,
  mustShow = -1
): { count: number; sentinelRef: (element: HTMLElement | null) => void } {
  const [limit, setLimit] = useState(STEP)
  const [sentinel, setSentinel] = useState<HTMLElement | null>(null)
  // Included right in this render, so that scrolling to it finds it there.
  const count = Math.min(total, Math.max(limit, mustShow + 1))

  // And kept from then on: letting go of it when find closes would pull the
  // list out from under the scroll position.
  useEffect(() => {
    if (mustShow >= limit) setLimit(mustShow + STEP)
  }, [mustShow, limit])

  // Observed anew after each stretch: an observer only reports changes, and a
  // sentinel that's still near the edge after more cards went in hasn't
  // changed as far as it's concerned.
  useEffect(() => {
    if (!sentinel || limit >= total) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setLimit(limit + STEP)
      },
      { root: scrollerOf(sentinel), rootMargin: MARGIN }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [sentinel, limit, total])

  return { count, sentinelRef: useCallback((element) => setSentinel(element), []) }
}

/** The margin only extends the box of the observer's own root, so that has to
 *  be the element that scrolls. */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent
  }
  return null
}
