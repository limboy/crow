import { useEffect, useRef, useState } from 'react'
import { FileText, X } from 'lucide-react'
import type { ContextMenuItem, RecentDocument } from '@shared/types'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { useWorkspace } from '@/components/WorkspaceContext'
import { isMac } from '@/lib/format'

const hasFiles = (e: React.DragEvent): boolean => Array.from(e.dataTransfer.types).includes('Files')

/** Shown when no document is open: reopen a recent document, drop a folder to
 *  add it to the workspace, or drop a `.crow` file to open it in a new window. */
export default function WelcomePage(): React.JSX.Element {
  const { handleDroppedPaths, isInWorkspace, switchToDocument } = useWorkspace()
  const [recent, setRecent] = useState<RecentDocument[]>([])
  const [dropNotice, setDropNotice] = useState<string | null>(null)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(noticeTimer.current), [])

  useEffect(() => {
    const loadRecent = (): void => void window.api.getRecentDocuments().then(setRecent)
    loadRecent()
    return window.api.onRecentDocumentsChanged(loadRecent)
  }, [])

  const openRecentContextMenu = (path: string) => async (e: React.MouseEvent): Promise<void> => {
    e.preventDefault()
    const inWorkspace = isInWorkspace(path)
    const items: ContextMenuItem[] = [{ id: 'open', label: 'Open' }]
    if (inWorkspace) items.push({ id: 'openNewWindow', label: 'Open in New Window' })
    items.push({ id: 'reveal', label: isMac ? 'Show in Finder' : 'Show in Folder' })
    items.push({ id: 'sep', label: '', type: 'separator' })
    items.push({ id: 'remove', label: 'Remove from Recent' })
    const action = await window.api.showContextMenu(items)
    if (action === 'open') {
      if (inWorkspace) void switchToDocument(path)
      else void window.api.openDocument(path)
    } else if (action === 'openNewWindow') void window.api.openDocument(path)
    else if (action === 'reveal') void window.api.revealDocument(path)
    else if (action === 'remove') void window.api.removeRecentDocument(path)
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
    void handleDroppedPaths(paths).then((res) => {
      if (res.added.length === 0 && res.opened.length === 0 && res.ignored > 0) {
        clearTimeout(noticeTimer.current)
        setDropNotice('Only folders can be added to the workspace.')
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

          {recent.length > 0 ? (
            <section className="flex flex-col gap-1">
              <div className="flex items-center justify-between pl-2">
                <h2 className="text-xs font-medium text-muted-foreground">Recent</h2>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label="Clear recent documents"
                  className="text-muted-foreground"
                  onClick={() => void window.api.clearRecentDocuments()}
                >
                  Clear
                </Button>
              </div>
              <ul className="flex flex-col">
                {recent.map((doc) => (
                  <li
                    key={doc.path}
                    onContextMenu={openRecentContextMenu(doc.path)}
                    className="group flex items-center rounded-md pr-1.5 hover:bg-accent"
                  >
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
                      className="flex min-w-0 flex-1 cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm"
                    >
                      <FileText className="size-4 shrink-0 text-muted-foreground" />
                      <span className="max-w-[70%] shrink-0 truncate">{doc.name}</span>
                      <span className="min-w-0 flex-1 truncate pl-4 text-right text-xs text-muted-foreground">
                        {doc.displayPath}
                      </span>
                    </button>
                    <button
                      type="button"
                      title="Remove from Recent"
                      aria-label={`Remove ${doc.name} from recent documents`}
                      onClick={() => void window.api.removeRecentDocument(doc.path)}
                      className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-foreground/10 hover:text-foreground focus-visible:opacity-100"
                    >
                      <X className="size-3.5" />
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
