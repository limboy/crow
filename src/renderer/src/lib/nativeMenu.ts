import { useCallback, useRef, useState } from 'react'
import type { ContextMenuItem } from '@shared/types'

export interface MenuAction {
  label: string
  /** Left out, the item is greyed out, unless it has a submenu. */
  run?: () => void
  /** Set, either way, on an item that can have a tick beside it. */
  checked?: boolean
  submenu?: MenuEntry[]
}

/** An item, a line between items, or nothing, for one that doesn't apply. */
export type MenuEntry = MenuAction | '-' | false | null | undefined

/** What the system needs to show the menu, and what each of its ids does.
 *  Lines at either end, and all but one in a row, are dropped. */
export function menuItems(entries: MenuEntry[]): {
  items: ContextMenuItem[]
  actions: Map<string, () => void>
} {
  const actions = new Map<string, () => void>()
  let count = 0
  const build = (list: MenuEntry[]): ContextMenuItem[] => {
    const items: ContextMenuItem[] = []
    let line = false
    for (const entry of list) {
      if (!entry) continue
      if (entry === '-') {
        line = items.length > 0
        continue
      }
      const id = String(count++)
      if (line) items.push({ id: `line-${id}`, label: '', type: 'separator' })
      line = false
      if (entry.run) actions.set(id, entry.run)
      items.push({
        id,
        label: entry.label,
        enabled: entry.run !== undefined || entry.submenu !== undefined,
        checked: entry.checked,
        submenu: entry.submenu && build(entry.submenu)
      })
    }
    return items
  }
  return { items: build(entries), actions }
}

/** Shows a system menu at the pointer, or hanging from `anchor`, and does what
 *  was picked from it. Resolves once it's gone. */
export async function showMenu(entries: MenuEntry[], anchor?: Element): Promise<void> {
  const { items, actions } = menuItems(entries)
  if (items.length === 0) return
  const rect = anchor?.getBoundingClientRect()
  const picked = await window.api.showContextMenu(
    items,
    rect && { x: rect.left, y: rect.bottom + 4 }
  )
  if (picked !== null) actions.get(picked)?.()
}

interface MenuButtonProps {
  'aria-haspopup': 'menu'
  'aria-expanded': boolean
  onMouseDown: (e: React.MouseEvent<HTMLElement>) => void
  onClick: (e: React.MouseEvent<HTMLElement>) => void
}

/** Props for a button that opens a system menu. Like any menu on a Mac it opens
 *  as the button goes down, so that it can be pressed, dragged through and let
 *  go of over an item in one move. */
export function useMenuButton(entries: () => MenuEntry[]): MenuButtonProps {
  const [open, setOpen] = useState(false)
  const openRef = useRef(false)

  const show = useCallback(
    async (anchor: Element): Promise<void> => {
      if (openRef.current) return
      openRef.current = true
      setOpen(true)
      try {
        await showMenu(entries(), anchor)
      } finally {
        openRef.current = false
        setOpen(false)
      }
    },
    [entries]
  )

  return {
    'aria-haspopup': 'menu',
    'aria-expanded': open,
    onMouseDown: (e) => {
      if (e.button === 0 && !e.ctrlKey) void show(e.currentTarget)
    },
    // From the keyboard; a click of the mouse was dealt with as it went down.
    onClick: (e) => {
      if (e.detail === 0) void show(e.currentTarget)
    }
  }
}
