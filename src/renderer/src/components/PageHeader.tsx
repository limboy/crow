import type { ReactNode } from 'react'
import { UpdateButton } from '@/components/UpdateButton'
import { useWorkspace } from '@/components/WorkspaceContext'
import { isMac } from '@/lib/format'
import { cn } from '@/lib/utils'

/**
 * Shared top bar for the routed pages. It doubles as the window's title bar,
 * so on macOS it leaves room for the traffic lights (and the stationary
 * sidebar toggle when the sidebar is collapsed), and it ends with the app-wide
 * controls. That's the update icon, when a version is ready and the sidebar,
 * where it otherwise goes, isn't showing.
 */
export function PageHeader({
  children,
  className
}: {
  children?: ReactNode
  className?: string
}): React.JSX.Element {
  const { standalone, sidebarOpen } = useWorkspace()

  return (
    <header
      onContextMenu={(e) => e.preventDefault()}
      className={cn(
        'titlebar-drag flex h-12 shrink-0 items-center gap-1 border-b pr-2.5 pl-2 select-none transition-[padding] duration-200 ease-out',
        standalone ? isMac && 'pl-20' : !sidebarOpen && (isMac ? 'pl-29.5' : 'pl-10'),
        className
      )}
    >
      {children}
      {(standalone || !sidebarOpen) && <UpdateButton className="ml-auto" />}
    </header>
  )
}
