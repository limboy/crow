import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** The end of the row of view tabs, where the view being shown puts its tools. */
export const ViewToolsSlot = createContext<HTMLElement | null>(null)

/** A view's tools. The view renders them, since they work on its state, but they
 *  appear beside its tab. That row is the page's rather than the view's, so the
 *  tabs keep their place and focus from one view to the next. */
export function ViewTools({ children }: { children: ReactNode }): ReactNode {
  const slot = useContext(ViewToolsSlot)
  return slot && createPortal(children, slot)
}
