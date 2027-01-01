import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { differenceInCalendarDays, parseISO } from 'date-fns'
import { FilePlus2, FileText, FolderPlus, X } from 'lucide-react'
import type { ContextMenuItem, DocumentSummary, RecentDocument } from '@shared/types'
import { DocumentPreview } from '@/components/DocumentPreview'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { useWorkspace } from '@/components/WorkspaceContext'
import { isMac } from '@/lib/format'
import { useToday } from '@/lib/today'
import { cn } from '@/lib/utils'

const hasFiles = (e: React.DragEvent): boolean => Array.from(e.dataTransfer.types).includes('Files')

const shortcut = (key: string): string => (isMac ? `⌘${key}` : `Ctrl+${key}`)

/** What a document looks like, for someone who hasn't got one yet. */
const SAMPLE: ComponentProps<typeof DocumentPreview> = {
  fields: [
    { id: 'title', name: 'Title', type: 'text' },
    {
      id: 'status',
      name: 'Status',
      type: 'select',
      options: {
        choices: [
          { id: 'done', name: 'Finished', color: 'green' },
          { id: 'reading', name: 'Reading', color: 'blue' },
          { id: 'next', name: 'To read', color: 'gray' }
        ]
      }
    },
    { id: 'rating', name: 'Rating', type: 'rating' }
  ],
  rows: [
    ['The Left Hand of Darkness', 'done', 5],
    ['Invisible Cities', 'done', 4],
    ['The Pillow Book', 'reading', undefined],
    ['Middlemarch', 'next', undefined]
  ]
}

const count = (n: number, noun: string): string =>
  `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`

function contentsLabel({ recordCount, tableCount }: DocumentSummary): string {
  const records = count(recordCount, 'record')
  return tableCount > 1 ? `${records} in ${count(tableCount, 'table')}` : records
}

/** When a document was last edited, to the day. */
function editedLabel(updatedAt: string, today: string): string {
  const date = new Date(updatedAt)
  if (Number.isNaN(date.getTime())) return ''
  const now = parseISO(today)
  const days = differenceInCalendarDays(now, date)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  })
}

/** Shown when no document is open: start a document, reopen a recent one, drop
 *  a folder to add it to the workspace, or drop a `.crow` file to open it in a
 *  new window. */
export default function WelcomePage(): React.JSX.Element {
  const { handleDroppedPaths, isInWorkspace, pickFolder, switchToDocument } = useWorkspace()
  // Null until the list has been read, so it isn't taken for an empty one.
  const [recent, setRecent] = useState<RecentDocument[] | null>(null)
  const [summaries, setSummaries] = useState<Record<string, DocumentSummary | null>>({})
  const [dragging, setDragging] = useState(false)
  const [dropNotice, setDropNotice] = useState<string | null>(null)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(noticeTimer.current), [])

  useEffect(() => {
    const loadRecent = (): void => void window.api.getRecentDocuments().then(setRecent)
    loadRecent()
    return window.api.onRecentDocumentsChanged(loadRecent)
  }, [])

  // Each row fills in as its document is read. They may have been edited in
  // another window since, so coming back to this one reads them again.
  useEffect(() => {
    if (!recent) return
    let alive = true
    const loadSummaries = (): void => {
      for (const { path } of recent) {
        void window.api.getDocumentSummary(path).then((summary) => {
          if (alive) setSummaries((prev) => ({ ...prev, [path]: summary }))
        })
      }
    }
    loadSummaries()
    window.addEventListener('focus', loadSummaries)
    return () => {
      alive = false
      window.removeEventListener('focus', loadSummaries)
    }
  }, [recent])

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
    setDragging(true)
  }

  const onDragLeave = (e: React.DragEvent): void => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
  }

  const onDrop = (e: React.DragEvent): void => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.stopPropagation()
    setDragging(false)

    const paths = window.api.getDroppedFilePaths(Array.from(e.dataTransfer.files))
    if (paths.length === 0) return
    void handleDroppedPaths(paths).then((res) => {
      if (res.added.length === 0 && res.opened.length === 0 && res.ignored > 0) {
        clearTimeout(noticeTimer.current)
        setDropNotice('Only folders and Crow documents can be dropped here.')
        noticeTimer.current = setTimeout(() => setDropNotice(null), 3200)
      }
    })
  }

  const openRecent = (path: string) => (e: React.MouseEvent): void => {
    if (!e.metaKey && !e.ctrlKey && isInWorkspace(path)) void switchToDocument(path)
    else void window.api.openDocument(path)
  }

  const actions = (
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => void window.api.newDocument()} title={`New Document (${shortcut('N')})`}>
        <FilePlus2 data-icon="inline-start" />
        New Document…
      </Button>
      <Button
        variant="outline"
        onClick={() => void window.api.openDocument()}
        title={`Open a Document (${shortcut('O')})`}
      >
        <FileText data-icon="inline-start" />
        Open…
      </Button>
      <Button
        variant="outline"
        onClick={() => void pickFolder()}
        title="Keep a folder of documents in the sidebar"
      >
        <FolderPlus data-icon="inline-start" />
        Add Folder…
      </Button>
    </div>
  )

  return (
    <div className="flex h-full flex-col">
      <PageHeader />

      <main
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className="relative min-h-0 flex-1"
      >
        <div className="flex h-full flex-col overflow-y-auto px-8 py-8">
          {recent && recent.length > 0 && (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-8">
              {actions}
              <section className="flex flex-col gap-1.5">
                <h2 className="text-xs font-semibold text-muted-foreground">Recent</h2>
                <ul className="-mx-2 flex flex-col">
                  {recent.map((doc) => (
                    <RecentRow
                      key={doc.path}
                      doc={doc}
                      summary={summaries[doc.path]}
                      // Two documents of the same name are told apart by where they are.
                      showFolder={recent.some((d) => d.name === doc.name && d.path !== doc.path)}
                      onOpen={openRecent(doc.path)}
                      onContextMenu={openRecentContextMenu(doc.path)}
                    />
                  ))}
                </ul>
              </section>
            </div>
          )}

          {recent?.length === 0 && (
            <div className="m-auto flex w-full max-w-md flex-col gap-6">
              <div className="overflow-hidden rounded-lg border bg-card">
                {/* The frame's own edge stands in for the last row's line. */}
                <div className="-mb-px">
                  <DocumentPreview {...SAMPLE} />
                </div>
              </div>
              <div className="flex flex-col gap-2">
                <h1 className="text-xl font-semibold text-balance">
                  Keep track of anything in a document you own
                </h1>
                <p className="text-sm text-pretty text-muted-foreground">
                  A Crow document holds your tables, together with their images, audio and
                  attachments. To see a folder of documents in the sidebar, drop it here.
                </p>
              </div>
              {actions}
            </div>
          )}
        </div>

        {(dragging || dropNotice) && (
          <div
            className={cn(
              'pointer-events-none absolute inset-2 flex items-end justify-center rounded-lg pb-6',
              dragging && 'bg-(--accent-color)/8 ring-2 ring-(--accent-color) ring-inset'
            )}
          >
            <p
              role="status"
              className="panel-material rounded-full px-3.5 py-1.5 text-sm text-popover-foreground"
            >
              {dragging
                ? 'Drop a folder to add it to the sidebar, or a Crow document to open it'
                : dropNotice}
            </p>
          </div>
        )}
      </main>
    </div>
  )
}

function RecentRow({
  doc,
  summary,
  showFolder,
  onOpen,
  onContextMenu
}: {
  doc: RecentDocument
  /** Undefined until it's been read, and null if it couldn't be. */
  summary: DocumentSummary | null | undefined
  showFolder: boolean
  onOpen: (e: React.MouseEvent) => void
  onContextMenu: (e: React.MouseEvent) => void
}): React.JSX.Element {
  const today = useToday()
  const folder = doc.displayPath.replace(/[/\\][^/\\]*$/, '')

  return (
    <li
      onContextMenu={onContextMenu}
      className="group flex items-center rounded-md pr-1.5 hover:bg-foreground/5"
    >
      <button
        type="button"
        title={doc.displayPath}
        onClick={onOpen}
        className="flex min-w-0 flex-1 cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <FileText className="size-4 shrink-0 text-(--sidebar-icon)" />
        <span className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="max-w-full shrink-0 truncate">{doc.name}</span>
          {showFolder && (
            <span className="min-w-0 truncate text-xs text-muted-foreground">{folder}</span>
          )}
        </span>
        {summary && (
          <>
            <span className="shrink-0 pl-4 text-right text-xs text-muted-foreground tabular-nums">
              {contentsLabel(summary)}
            </span>
            <span className="w-24 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
              {editedLabel(summary.updatedAt, today)}
            </span>
          </>
        )}
      </button>
      <button
        type="button"
        title="Remove from Recent"
        aria-label={`Remove ${doc.name} from recent documents`}
        onClick={() => void window.api.removeRecentDocument(doc.path)}
        className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity outline-none group-hover:opacity-100 hover:bg-foreground/10 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <X className="size-3.5" />
      </button>
    </li>
  )
}
