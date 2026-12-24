import type { ReactNode } from 'react'
import { PanelLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { UpdateButton } from '@/components/UpdateButton'
import { useWorkspace } from '@/components/WorkspaceContext'
import { isMac } from '@/lib/format'
import { cn } from '@/lib/utils'

/**
 * Shared top bar for the routed pages. It doubles as the window's title bar,
 * so on macOS it leaves room for the traffic lights when the sidebar is closed,
 * and it ends with the app-wide controls: the update button (when one is ready).
 */
export function PageHeader({
  children,
  className
}: {
  children?: ReactNode
  className?: string
}): React.JSX.Element {
  const { standalone, sidebarOpen, toggleSidebar } = useWorkspace()
  const toggleShortcut = isMac ? '⌘\\' : 'Ctrl+\\'

  return (
    <header
      className={cn(
        'titlebar-drag flex h-12 shrink-0 items-center gap-1 border-b px-2',
        isMac && !sidebarOpen && 'pl-20',
        className
      )}
    >
      {!standalone && !sidebarOpen && (
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 text-muted-foreground"
          title={`Show Sidebar (${toggleShortcut})`}
          onClick={toggleSidebar}
        >
          <PanelLeft className="size-4" />
          <span className="sr-only">Show Sidebar</span>
        </Button>
      )}
      {children}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <UpdateButton />
      </div>
    </header>
  )
}
