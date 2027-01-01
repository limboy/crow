import { useEffect, useRef } from 'react'
import type { MenuCommand, MenuState } from '@shared/types'

/**
 * Where the menu bar meets the page. Whatever is on screen says which commands
 * it can take with `useMenuCommand`, and the menu bar greys out the rest; the
 * one that said so last gets the command.
 */
const handlers = new Map<MenuCommand, (() => void)[]>()
const state: Omit<MenuState, 'commands'> = { sidebarOpen: false, views: [] }
let selectView: ((viewId: string) => void) | null = null

let scheduled = false
let sent = ''
/** Once for everything that changed in a render, and only if it did. */
function report(): void {
  if (scheduled) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    const next: MenuState = { ...state, commands: [...handlers.keys()].sort() }
    const json = JSON.stringify(next)
    if (json === sent) return
    sent = json
    window.api.setMenuState(next)
  })
}

/** Takes a command from the menu bar for as long as `run` is given. */
export function useMenuCommand(command: MenuCommand, run: (() => void) | undefined): void {
  const latest = useRef(run)
  useEffect(() => {
    latest.current = run
  })
  const enabled = run !== undefined
  useEffect(() => {
    if (!enabled) return
    const handler = (): void => latest.current?.()
    handlers.set(command, [...(handlers.get(command) ?? []), handler])
    report()
    return () => {
      const rest = (handlers.get(command) ?? []).filter((other) => other !== handler)
      if (rest.length > 0) handlers.set(command, rest)
      else handlers.delete(command)
      report()
    }
  }, [command, enabled])
}

export function useMenuSidebar(open: boolean): void {
  useEffect(() => {
    state.sidebarOpen = open
    report()
  }, [open])
}

/** Lists the table's views in the View menu. */
export function useMenuViews(
  views: { id: string; name: string }[],
  activeId: string | undefined,
  onSelect: (viewId: string) => void
): void {
  const latest = useRef(onSelect)
  useEffect(() => {
    latest.current = onSelect
  })
  useEffect(() => {
    state.views = views.map(({ id, name }) => ({ id, name, active: id === activeId }))
    selectView = (id) => latest.current(id)
    report()
  }, [views, activeId])
  useEffect(
    () => () => {
      state.views = []
      selectView = null
      report()
    },
    []
  )
}

/** A dialog has the window to itself: nothing behind it should change. */
const isModal = (): boolean => document.querySelector('[data-slot=dialog-content]') !== null

/** Starts passing on what's chosen in the menu bar. Returns unsubscribe. */
export function listenToMenuBar(): () => void {
  const offCommand = window.api.onMenuCommand((command) => {
    if (command !== 'undo' && command !== 'redo' && isModal()) return
    const handler = handlers.get(command)?.at(-1)
    if (handler) handler()
    // With no document there can still be text being typed.
    else if (command === 'undo' || command === 'redo') document.execCommand(command)
  })
  const offView = window.api.onMenuSelectView((id) => {
    if (!isModal()) selectView?.(id)
  })
  return () => {
    offCommand()
    offView()
  }
}
