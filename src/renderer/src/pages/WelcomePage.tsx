import { useEffect, useRef, useState } from 'react'
import { FileText } from 'lucide-react'
import type { ContextMenuItem, RecentDocument } from '@shared/types'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/PageHeader'
import { useWorkspace } from '@/components/WorkspaceContext'
import { isMac } from '@/lib/format'

const hasFiles = (e: React.DragEvent): boolean => Array.from(e.dataTransfer.types).includes('Files')

/** Shown when no document is open: reopen a recent document, or drop a folder
 *  / `.crow` file to add it to the workspace. */
export default function WelcomePage(): React.JSX.Element {
  const { addDroppedPaths, isInWorkspace, switchToDocument } = useWorkspace()
  const [recent, setRecent] = useState<RecentDocument[]>([])
  const [legacyCount, setLegacyCount] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [dropNotice, setDropNotice] = useState<string | null>(null)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(noticeTimer.current), [])

  useEffect(() => {
    const loadRecent = (): void => void window.api.getRecentDocuments().then(setRecent)
    loadRecent()
    void window.api.getLegacyProjectCount().then(setLegacyCount)
    return window.api.onRecentDocumentsChanged(loadRecent)
  }, [])

  const openRecentContextMenu = (path: string) => async (e: React.MouseEvent): Promise<void> => {
    e.preventDefault()
    const inWorkspace = isInWorkspace(path)
    const items: ContextMenuItem[] = [{ id: 'open', label: 'Open' }]
    if (inWorkspace) items.push({ id: 'openNewWindow', label: 'Open in New Window' })
    items.push({ id: 'reveal', label: isMac ? 'Show in Finder' : 'Show in Folder' })
    const action = await window.api.showContextMenu(items)
    if (action === 'open') {
      if (inWorkspace) void switchToDocument(path)
      else void window.api.openDocument(path)
    } else if (action === 'openNewWindow') void window.api.openDocument(path)
    else if (action === 'reveal') void window.api.revealDocument(path)
  }

  const handleExportLegacy = async (): Promise<void> => {
    setExporting(true)
    try {
      if (await window.api.exportLegacyProjects()) setLegacyCount(0)
    } finally {
      setExporting(false)
    }
  }

  const onDragOver = (e: React.DragEvent): void => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
  }

  const onDrop = (e: React.DragEvent): void => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.stopPropagation()

    const paths = window.api.getDroppedFilePaths(Array.from(e.dataTransfer.files))
    if (paths.length === 0) return
    void addDroppedPaths(paths, { openSingleDocument: true }).then((res) => {
      if (res.added.length === 0 && res.ignored > 0) {
        clearTimeout(noticeTimer.current)
        setDropNotice('Only folders and .crow files can be added to the workspace.')
        noticeTimer.current = setTimeout(() => setDropNotice(null), 3200)
      }
    })
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader />

      <main
        onDragOver={onDragOver}
        onDrop={onDrop}
        className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-8 py-10"
      >
        <div className="flex w-full max-w-md flex-col gap-4">
          {dropNotice && (
            <p className="text-center text-xs text-muted-foreground">{dropNotice}</p>
          )}

          {legacyCount > 0 && (
            <div className="flex flex-col gap-2 rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
              <p>
                An earlier version of Crow kept {legacyCount} project{legacyCount === 1 ? '' : 's'} in
                its own data folder. Crow now opens and saves <code>.crow</code> files — export them
                to keep working on them.
              </p>
              <div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={exporting}
                  onClick={() => void handleExportLegacy()}
                >
                  {exporting ? 'Exporting…' : 'Export as .crow Files…'}
                </Button>
              </div>
            </div>
          )}

          {recent.length > 0 ? (
            <section className="flex flex-col gap-1">
              <h2 className="px-2 text-xs font-medium text-muted-foreground">Recent</h2>
              <ul className="flex flex-col">
                {recent.map((doc) => (
                  <li key={doc.path}>
                    <button
                      type="button"
                      title={doc.path}
                      onClick={(e) => {
                        if (!e.metaKey && !e.ctrlKey && isInWorkspace(doc.path)) {
                          void switchToDocument(doc.path)
                        } else {
                          void window.api.openDocument(doc.path)
                        }
                      }}
                      onContextMenu={openRecentContextMenu(doc.path)}
                      className="flex w-full cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                    >
                      <FileText className="size-4 shrink-0 text-muted-foreground" />
                      <span className="max-w-[70%] shrink-0 truncate">{doc.name}</span>
                      <span className="min-w-0 flex-1 truncate pl-4 text-right text-xs text-muted-foreground">
                        {doc.displayPath}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <p className="py-12 text-center text-xs text-muted-foreground">No recent documents</p>
          )}
        </div>
      </main>
    </div>
  )
}
