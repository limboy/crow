import { readFileSync, writeFileSync } from 'fs'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface SavedWindow extends Rect {
  maximized: boolean
}

/** How much of a window's top edge has to be on a screen for it to be
 *  somewhere it can be seen, and dragged from. */
const MIN_VISIBLE = 120

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** What the last closed window left behind, or null if that's nothing usable. */
export function readSavedWindow(filePath: string): SavedWindow | null {
  try {
    const saved = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<SavedWindow> | null
    if (
      !saved ||
      !isNumber(saved.x) ||
      !isNumber(saved.y) ||
      !isNumber(saved.width) ||
      !isNumber(saved.height)
    ) {
      return null
    }
    const { x, y, width, height } = saved
    return { x, y, width, height, maximized: saved.maximized === true }
  } catch {
    return null
  }
}

export function writeSavedWindow(filePath: string, saved: SavedWindow): void {
  try {
    writeFileSync(filePath, JSON.stringify(saved), 'utf-8')
  } catch (err) {
    console.error('[window] failed to save the window bounds', err)
  }
}

/** The saved bounds as they can be used on the screens there are now: no bigger
 *  than the one they're on, and without a position if that screen is gone. */
export function fitBounds(saved: Rect, workAreas: Rect[]): Partial<Rect> {
  const home = workAreas.find((area) => {
    const overlap =
      Math.min(saved.x + saved.width, area.x + area.width) - Math.max(saved.x, area.x)
    return overlap >= MIN_VISIBLE && saved.y >= area.y && saved.y < area.y + area.height - MIN_VISIBLE
  })
  const area = home ?? workAreas[0]
  const width = area ? Math.min(saved.width, area.width) : saved.width
  const height = area ? Math.min(saved.height, area.height) : saved.height
  return home ? { x: saved.x, y: saved.y, width, height } : { width, height }
}
