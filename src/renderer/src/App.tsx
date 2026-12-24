import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Route, Routes } from 'react-router-dom'
import { flushPendingSaves, reloadProjects } from '@/lib/saving'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { useWorkspace, WorkspaceProvider } from '@/components/WorkspaceContext'
import { WorkspaceSidebar } from '@/components/WorkspaceSidebar'
import WelcomePage from './pages/WelcomePage'
import ProjectPage from './pages/ProjectPage'

const hasFiles = (e: React.DragEvent): boolean => Array.from(e.dataTransfer.types).includes('Files')

function AppShell(): React.JSX.Element {
  const { addDroppedPaths, standalone } = useWorkspace()

  // Fallback drop handler so dropping a folder or `.crow` file anywhere on the
  // window (even with the sidebar collapsed) adds it to the workspace. Media
  // cells, the sidebar, and the welcome page stop propagation for their own
  // drops; unrelated files (e.g. a missed image drop) are silently ignored.
  const onDrop = (e: React.DragEvent): void => {
    if (standalone || !hasFiles(e)) return
    e.preventDefault()
    const paths = window.api.getDroppedFilePaths(Array.from(e.dataTransfer.files))
    if (paths.length === 0) return
    void addDroppedPaths(paths)
  }

  return (
    <div onDrop={onDrop} className="flex h-full min-h-0 bg-background">
      <WorkspaceSidebar />
      <div className="h-full min-h-0 min-w-0 flex-1">
        <ErrorBoundary message="Something went wrong in this window.">
          <Routes>
            <Route path="/" element={<WelcomePage />} />
            <Route path="/project/:id" element={<ProjectPage />} />
          </Routes>
        </ErrorBoundary>
      </div>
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

  return (
    <WorkspaceProvider>
      <AppShell />
    </WorkspaceProvider>
  )
}
