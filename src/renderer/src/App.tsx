import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { PanelLeft } from 'lucide-react'
import { Route, Routes } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { isMac } from '@/lib/format'
import { listenToMenuBar } from '@/lib/menuCommands'
import { flushPendingSaves, reloadProjects } from '@/lib/saving'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { useWorkspace, WorkspaceProvider } from '@/components/WorkspaceContext'
import { WorkspaceSidebar } from '@/components/WorkspaceSidebar'
import WelcomePage from './pages/WelcomePage'
import ProjectPage from './pages/ProjectPage'

const hasFiles = (e: React.DragEvent): boolean => Array.from(e.dataTransfer.types).includes('Files')

function AppShell(): React.JSX.Element {
  const { handleDroppedPaths, standalone, sidebarOpen, switchingPath, toggleSidebar } =
    useWorkspace()
  const toggleShortcut = isMac ? '⌃⌘S' : 'Ctrl+\\'

  const onDragOver = (e: React.DragEvent): void => {
    if (standalone || !hasFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }

  // Fallback drop handler so dropping a folder anywhere on the window (even
  // with the sidebar collapsed) adds it to the workspace, while dropping a
  // `.crow` file opens it in a new window. Media cells, the sidebar, and the
  // welcome page stop propagation for their own drops; unrelated files (e.g.
  // a missed image drop) are silently ignored.
  const onDrop = (e: React.DragEvent): void => {
    if (standalone || !hasFiles(e)) return
    e.preventDefault()
    const paths = window.api.getDroppedFilePaths(Array.from(e.dataTransfer.files))
    if (paths.length === 0) return
    void handleDroppedPaths(paths)
  }

  return (
    <div
      onDragOver={onDragOver}
      onDrop={onDrop}
      className="relative flex h-full min-h-0"
    >
      <WorkspaceSidebar />
      {/* Out of reach while the window switches documents: anything typed into
          the old one now would have nowhere to go once the new one arrives. */}
      <div className="h-full min-h-0 min-w-0 flex-1 bg-background" inert={switchingPath !== null}>
        <ErrorBoundary message="Something went wrong in this window.">
          <Routes>
            <Route path="/" element={<WelcomePage />} />
            <Route path="/project/:id" element={<ProjectPage />} />
          </Routes>
        </ErrorBoundary>
      </div>
      {!standalone && (
        <Button
          variant="ghost"
          size="icon"
          className="no-drag absolute top-2.5 left-[calc(var(--titlebar-inset)+6px)] z-10 text-muted-foreground transition-[left] duration-200"
          title={`${sidebarOpen ? 'Hide' : 'Show'} Sidebar (${toggleShortcut})`}
          onClick={toggleSidebar}
        >
          <PanelLeft className="size-4" />
          <span className="sr-only">{sidebarOpen ? 'Hide Sidebar' : 'Show Sidebar'}</span>
        </Button>
      )}
    </div>
  )
}

/** Each window pairs the collapsible workspace sidebar with either the welcome
 *  screen or one open `.crow` document. Clicking a document in the sidebar
 *  switches the window in-place. */
export default function App(): React.JSX.Element {
  const queryClient = useQueryClient()

  // Catch up when the document changes on disk (e.g. via the CLI).
  useEffect(() => window.api.onProjectsChanged(() => reloadProjects(queryClient)), [queryClient])

  // Before the window closes (or the app quits, or Save is pressed), every
  // edit this window is still holding back has to reach the document.
  useEffect(() => window.api.onFlushRequest(flushPendingSaves), [])

  useEffect(listenToMenuBar, [])

  return (
    <WorkspaceProvider>
      <AppShell />
    </WorkspaceProvider>
  )
}
