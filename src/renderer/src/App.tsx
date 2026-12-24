import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Route, Routes } from 'react-router-dom'
import { flushPendingSaves, reloadProjects } from '@/lib/saving'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import WelcomePage from './pages/WelcomePage'
import ProjectPage from './pages/ProjectPage'

/** Each window is either the welcome screen or one open `.crow` document —
 *  the main process picks which by the route it loads. */
export default function App(): React.JSX.Element {
  const queryClient = useQueryClient()

  // Catch up when the document changes on disk (e.g. via the CLI).
  useEffect(() => window.api.onProjectsChanged(() => reloadProjects(queryClient)), [queryClient])

  // Before the window closes (or the app quits, or Save is pressed), every
  // edit this window is still holding back has to reach the document.
  useEffect(() => window.api.onFlushRequest(flushPendingSaves), [])

  return (
    <div className="h-full min-h-0 bg-background">
      <ErrorBoundary message="Something went wrong in this window.">
        <Routes>
          <Route path="/" element={<WelcomePage />} />
          <Route path="/project/:id" element={<ProjectPage />} />
        </Routes>
      </ErrorBoundary>
    </div>
  )
}
