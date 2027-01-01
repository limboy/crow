export type FieldType =
  | 'text'
  | 'number'
  | 'select'
  | 'multiSelect'
  | 'date'
  | 'checkbox'
  | 'url'
  | 'image'
  | 'audio'
  | 'video'
  | 'relation'
  | 'rating'
  | 'attachment'
  | 'createdTime'
  | 'lastModifiedTime'
  | 'lookup'
  | 'rollup'
  | 'formula'

export type NumberFormatStyle = 'decimal' | 'currency' | 'percent' | 'progress'

export interface NumberFormat {
  style: NumberFormatStyle
  /** Fixed decimal places (0–6); unset uses natural precision. */
  precision?: number
  /** Currency symbol for `currency` style, e.g. `$`, `¥`, `€`, `£`. Defaults to `$`. */
  currency?: string
  /** Show thousands separators (default true). */
  thousands?: boolean
  /** Upper bound for `progress` style (default 100). */
  progressMax?: number
}

/** How a `createdTime`/`lastModifiedTime` field renders its timestamp. The
 *  zoned forms append the computer's current UTC offset, e.g. `(GMT+8)`. */
export type DateFormat =
  | 'slash'
  | 'slashTime'
  | 'slashTimeZone'
  | 'dash'
  | 'dashTime'
  | 'dashTimeZone'

export type ChoiceColor =
  | 'gray'
  | 'red'
  | 'orange'
  | 'amber'
  | 'green'
  | 'teal'
  | 'blue'
  | 'indigo'
  | 'purple'
  | 'pink'

export interface SelectChoice {
  id: string
  name: string
  color: ChoiceColor
}

/** Where a `relation` field's linked record ids come from. */
export interface RelationOptions {
  /** Table in the same project the links point into; a table may point at
   *  itself (a task with sub-tasks, say). */
  tableId: string
  /** Whether a cell may hold more than one link. */
  multiple: boolean
  /** The relation field in `tableId` that stores the same links in reverse. */
  inverseFieldId: string
}

/** What a `rollup` field makes of the linked records: counts, arithmetic on a
 *  number/rating/formula field, distinct count, joined text, or earliest/latest date. */
export type RollupAggregate =
  | 'count'
  | 'sum'
  | 'average'
  | 'min'
  | 'max'
  | 'unique'
  | 'join'
  | 'earliest'
  | 'latest'

/** What a `lookup` or `rollup` field reads, and through which link. */
export interface LinkedOptions {
  /** A `relation` field of the same table. */
  relationFieldId: string
  /** A field of the table that links to. Unused by a rollup that counts. */
  fieldId?: string
  /** Only on a `rollup`; unset counts. */
  aggregate?: RollupAggregate
  /** Optional filter rules applied to the linked table's records before lookup/rollup. */
  filters?: FilterRule[]
  filterMatch?: FilterMatch
}

export interface Field {
  id: string
  name: string
  type: FieldType
  options?: {
    choices: SelectChoice[]
  }
  /** Only on `relation` fields: which table this one links to. */
  relation?: RelationOptions
  /** Only on `lookup` and `rollup` fields. See shared/linkedValues.ts. */
  linked?: LinkedOptions
  /** How a `date`, `createdTime`, `lastModifiedTime`, or date-producing `formula`
   *  field renders its date/timestamp. */
  dateFormat?: DateFormat
  /** Only on `date` fields: when true, cells may store a start/end date range. */
  dateRange?: boolean
  /** How a `number`, numeric `rollup`, or numeric `formula` field displays values. */
  numberFormat?: NumberFormat
  /** Only on `formula` fields: the expression evaluated per record. */
  formula?: string
}

/** Ceiling on one attachment imported by drag-and-drop. That path carries the
 *  file's bytes through renderer memory, the IPC structured clone and a Buffer
 *  in the main process — roughly three copies at once — so it needs a limit.
 *  The file picker copies on disk instead and isn't bound by it. */
export const MAX_ATTACHMENT_BYTES = 256 * 1024 * 1024

/** One file attached to an `attachment` cell — a cell holds an array of these.
 *  `url` is always an `app-attachment:///<projectId>/<file>` url: unlike
 *  `image`/`audio`, an attachment is only ever a file the app has copied into
 *  its own store, since it is handed to the OS to open rather than rendered.
 *  The on-disk file is stored under a generated name, so `name` keeps the
 *  original file name for display. */
export interface AttachmentValue {
  url: string
  name: string
  /** Bytes, when known — absent only for a url written by hand into a
   *  project file rather than imported through the app or CLI. */
  size?: number
}

/** One video attached to a `video` cell. `url` is an
 *  `app-video:///<projectId>/<file>` url, or any external `http(s)` url —
 *  like `image`/`audio`, and unlike `attachment`, a video may live elsewhere.
 *  The app never plays it inline: clicking hands the url to the OS, so what a
 *  cell shows is `poster`, a still grabbed a quarter of the way in and stored
 *  as an ordinary image asset. Both `name` (the original file name) and
 *  `poster` are absent until something produces them — a url typed by hand or
 *  a video added by the CLI has neither, though the app captures a stored
 *  video's cover as soon as it has the document open. */
export interface VideoValue {
  url: string
  name?: string
  /** `app-image:///<projectId>/<file>` url of the captured frame. */
  poster?: string
}

export interface RecordRow {
  id: string
  createdAt: string
  /** When the record's contents last changed. Absent on records written before
   *  the app tracked it, which read as unmodified since creation. */
  updatedAt?: string
  values: Record<string, unknown>
}

export type ViewType = 'table' | 'kanban' | 'gallery' | 'calendar' | 'dashboard'

export type FilterOperator =
  | 'contains'
  | 'notContains'
  | 'is'
  | 'isNot'
  | 'isEmpty'
  | 'isNotEmpty'
  | 'gt'
  | 'lt'
  | 'gte'
  | 'lte'
  /** Date fields: the day falls in a span named relative to today. */
  | 'within'
  /** Select fields: `value` is an array of choice ids. */
  | 'isAnyOf'
  | 'isNoneOf'

export interface FilterRule {
  id: string
  fieldId: string
  operator: FilterOperator
  /** What to compare with. A date may be given relative to today rather than
   *  outright — see shared/relativeDates.ts. */
  value?: unknown
}

export type FilterMatch = 'all' | 'any'

export interface SortRule {
  fieldId: string
  direction: 'asc' | 'desc'
}

export type RowHeight = 'short' | 'medium' | 'tall' | 'extraTall'
/** `group` and `groupOnce` stay within the playing clip's group, or the whole
 *  column when the view isn't grouped; `groupOnce` stops at the end of it. */
export type AudioRepeatMode = 'off' | 'one' | 'groupOnce' | 'group' | 'all'
export type AudioShuffleMode = 'off' | 'on'
export interface AudioPlaybackConfig {
  autoPlayNext: boolean
  repeatMode: AudioRepeatMode
  shuffleMode: AudioShuffleMode
}

/** A column footer statistic. Every field type offers the counting ones;
 *  `sum`…`range` are number-only and `earliest`…`dateRange` date-only
 *  (see `summaryOptions`). */
export type SummaryKey =
  | 'none'
  | 'empty'
  | 'filled'
  | 'unique'
  | 'percentEmpty'
  | 'percentFilled'
  | 'percentUnique'
  | 'sum'
  | 'average'
  | 'median'
  | 'min'
  | 'max'
  | 'range'
  | 'earliest'
  | 'latest'
  | 'dateRange'

/** Record selection and ordering, which every view type applies the same way
 *  before laying its records out. */
export interface ViewRules {
  filters: FilterRule[]
  filterMatch: FilterMatch
  sorts: SortRule[]
}

export type ColorRuleTarget = 'row' | 'cell'

/** Conditional highlighting rule evaluated per record using standard filter rules. */
export interface ColorRule {
  id: string
  color: ChoiceColor
  target: ColorRuleTarget
  /** Column to highlight when `target === 'cell'`. */
  fieldId?: string
  filters: FilterRule[]
  filterMatch: FilterMatch
}

export interface TableViewConfig extends ViewRules {
  hiddenFieldIds: string[]
  /** Per-view column order (field ids); unset or missing fields fall back to `table.fields`. */
  fieldOrder?: string[]
  /** Number of leading visible data columns pinned horizontally; unset defaults to 1. */
  frozenColumns?: number
  groupByFieldId?: string
  /** Group keys currently collapsed in grouped table view. */
  collapsedGroups?: string[]
  rowHeight?: RowHeight
  /** Column width in pixels per field id; unset falls back to the default width. */
  columnWidths?: Record<string, number>
  /** Summary shown in the bottom bar per field id; unset (or `none`) shows nothing. */
  summaries?: Record<string, SummaryKey>
  /** Playlist behavior per audio field; unset auto-plays in order without repeating. */
  audioPlayback?: Record<string, AudioPlaybackConfig>
  /** Conditional row/cell coloring rules evaluated in order. */
  colorRules?: ColorRule[]
}

/** Aspect ratio (width:height) for a card's featured image, in Kanban,
 *  Gallery and Calendar views. */
export type ImageAspectRatio = '3:5' | '1:1' | '5:3'

export interface KanbanViewConfig extends ViewRules {
  groupByFieldId?: string
  hiddenFieldIds: string[]
  fieldOrder?: string[]
  imageFieldId?: string
  imageAspectRatio?: ImageAspectRatio
  colorRules?: ColorRule[]
}

export interface GalleryViewConfig extends ViewRules {
  coverFieldId?: string
  hiddenFieldIds: string[]
  fieldOrder?: string[]
  imageAspectRatio?: ImageAspectRatio
  colorRules?: ColorRule[]
}

export interface CalendarViewConfig extends ViewRules {
  dateFieldId?: string
  hiddenFieldIds: string[]
  fieldOrder?: string[]
  mode?: 'month' | 'week' | 'day'
  /** Use the hourly agenda in Week mode; false uses the compact per-day list. */
  showHours?: boolean
  imageFieldId?: string
  imageAspectRatio?: ImageAspectRatio
  colorRules?: ColorRule[]
}

/** What a chart plots: how a bucket of records becomes one number. `count`
 *  reads no field at all; the rest read a `number`/`rating` field. */
export type ChartAggregate = 'count' | 'sum' | 'average' | 'median' | 'min' | 'max'

/** `metric` is a single headline number over every record and takes no
 *  grouping field; the other four bucket records by one field and plot the
 *  aggregate per bucket. */
export type ChartType = 'metric' | 'bar' | 'column' | 'line' | 'donut'

/** Calendar period used to group dates or page categorical charts. */
export type ChartDateGrain = 'day' | 'week' | 'month' | 'year'

/** Bucket order along the axis. `category` is the grouping field's own order —
 *  choice order for a select field, chronological for a date. */
export type ChartSort = 'category' | 'valueDesc' | 'valueAsc'

/** How wide a chart sits in the dashboard grid; unset is `half`. */
export type ChartSize = 'half' | 'full'

/** One chart on a dashboard. Everything but `id`/`type`/`aggregate` is
 *  optional, so a half-configured chart renders a prompt rather than breaking
 *  the view. */
export interface ChartSpec {
  id: string
  name: string
  type: ChartType
  /** Field whose values bucket the records into categories. A `metric` has
   *  none — it aggregates every record the view shows into one number. */
  groupByFieldId?: string
  /** Optional date/timestamp field that limits a categorical chart to one
   *  calendar period at a time. This lets a chart stay grouped by category
   *  while its previous/next controls move through days, weeks, or months. */
  pageByFieldId?: string
  /** Calendar period used by a date grouping or `pageByFieldId`; unset uses
   *  months. */
  dateGrain?: ChartDateGrain
  aggregate: ChartAggregate
  /** The `number`/`rating` field the aggregate reads. Ignored by `count`. */
  valueFieldId?: string
  /** Unset picks per chart type: chronological groupings keep their own
   *  order, everything else sorts by value, largest first. */
  sort?: ChartSort
  /** Most buckets to plot; unset shows 8. A categorical grouping folds its
   *  tail into one "Other" bucket, a chronological grouping pages through
   *  windows of this size. */
  limit?: number
  size?: ChartSize
  /** Applied after the dashboard filters; unset includes all dashboard records. */
  filters?: FilterRule[]
  filterMatch?: FilterMatch
}

export interface DashboardViewConfig extends ViewRules {
  /** Carried by every view config, and unused here — a dashboard shows
   *  aggregates rather than fields. Kept so the shared machinery (CSV export,
   *  field deletion) can treat every view the same way. */
  hiddenFieldIds: string[]
  charts: ChartSpec[]
}

export type View =
  | { id: string; name: string; type: 'table'; config: TableViewConfig }
  | { id: string; name: string; type: 'kanban'; config: KanbanViewConfig }
  | { id: string; name: string; type: 'gallery'; config: GalleryViewConfig }
  | { id: string; name: string; type: 'calendar'; config: CalendarViewConfig }
  | { id: string; name: string; type: 'dashboard'; config: DashboardViewConfig }

/** One table inside a project: its own schema, rows, and saved views.
 *  Tables are independent — a field id only means something within its own
 *  table, and nothing is shared across them but the project's media folder. */
export interface Table {
  id: string
  name: string
  fields: Field[]
  records: RecordRow[]
  views: View[]
}

export interface Project {
  id: string
  name: string
  icon?: string
  createdAt: string
  updatedAt: string
  tables: Table[]
}

/** Shape of a project saved before multi-table support, still readable from
 *  disk and from `.crow` files (see `migrateProject`). */
export interface LegacyProject {
  id: string
  name: string
  icon?: string
  createdAt: string
  updatedAt: string
  fields: Field[]
  records: RecordRow[]
  views: View[]
}

/** Where an asset sits inside an old single-file `.crow` archive, and which folder it
 *  is restored to. The archive mirrors the project's own layout. */
export type ProjectAssetKind = 'image' | 'audio' | 'video' | 'attachment'

/** One image/audio file carried inside a version ≤2 export, base64-encoded.
 *  Archives store the bytes as their own entries instead. */
export interface ProjectBundleAsset {
  kind: ProjectAssetKind
  /** Bare file name as stored in the project's `images/`/`audio/` folder. */
  name: string
  data: string
}

/** `project.json` inside an old single-file `.crow` archive: the schema, records and views, but
 *  none of the bytes. Images, audio and attachments are separate entries in the
 *  archive, stored as themselves. */
export interface ProjectManifest {
  format: 'crow-project'
  version: number
  exportedAt: string
  project: Project
}

/** A version ≤2 export: one JSON document with every asset base64'd into it.
 *  Still read on import, never written — see `docs/crow-format.md`. */
export interface LegacyProjectBundle extends ProjectManifest {
  assets: ProjectBundleAsset[]
}

/** A document from the recent list, as the welcome screen shows it. */
export interface RecentDocument {
  path: string
  /** File name without the `.crow` extension. */
  name: string
  /** `path` with the home directory shortened to `~`, for display. */
  displayPath: string
}

/** What's inside a document, in brief, for the welcome screen's recent list. */
export interface DocumentSummary {
  updatedAt: string
  tableCount: number
  /** Records across all its tables. */
  recordCount: number
}

export interface WorkspaceDocumentItem {
  kind: 'document'
  /** Absolute path to the `.crow` document. */
  path: string
  /** File name without the `.crow` extension. */
  name: string
  /** `path` with the home directory shortened to `~`, for display. */
  displayPath: string
  /** True when a pinned document is currently missing on disk. */
  missing?: boolean
}

export interface WorkspaceFolderItem {
  kind: 'folder'
  /** Absolute path to the directory. */
  path: string
  /** Folder name. */
  name: string
  /** `path` with the home directory shortened to `~`, for display. */
  displayPath: string
  /** True when a pinned folder is currently missing on disk. */
  missing?: boolean
  /** Child subfolders (containing `.crow` documents) and `.crow` documents. */
  children: WorkspaceNode[]
}

export type WorkspaceNode = WorkspaceFolderItem | WorkspaceDocumentItem

export interface WorkspaceState {
  /** Top-level pinned folders and `.crow` documents in workspace order. */
  items: WorkspaceNode[]
}

export interface WorkspaceAddResult {
  state: WorkspaceState
  /** Paths newly added (or already pinned) that are valid workspace items. */
  added: Array<{ path: string; kind: 'folder' | 'document' }>
  /** Number of dropped paths that were neither a folder nor a `.crow` document. */
  ignored: number
}

export interface WorkspaceDropResult {
  /** Updated workspace state when at least one folder was processed. */
  state?: WorkspaceState
  /** Folder paths newly added (or already pinned) to the workspace. */
  added: Array<{ path: string; kind: 'folder' | 'document' }>
  /** `.crow` document paths opened in a new window. */
  opened: string[]
  /** Number of dropped paths that were neither a folder nor a `.crow` document. */
  ignored: number
}

export type WorkspaceRenameResult =
  | { ok: true; state: WorkspaceState; path: string }
  | { ok: false; error: string }

export type WorkspaceTrashResult =
  | { ok: true; state: WorkspaceState; closedCurrentId?: string }
  | { ok: false; error: string }

export type SwitchDocumentResult =
  | { status: 'switched'; id: string; path: string }
  | { status: 'already-open'; id: string; path: string }
  | { status: 'focused-other' }
  | { status: 'cancelled' }
  | { status: 'error' }

export interface ContextMenuItem {
  id: string
  label: string
  type?: 'separator'
  danger?: boolean
  /** Greyed out when false. */
  enabled?: boolean
  /** Set, either way, on an item that can have a tick beside it. */
  checked?: boolean
  submenu?: ContextMenuItem[]
}

/** What the menu bar can ask of the window in front. */
export type MenuCommand =
  | 'undo'
  | 'redo'
  | 'find'
  | 'findNext'
  | 'findPrevious'
  | 'search'
  | 'newTable'
  | 'importCsv'
  | 'exportCsv'
  | 'nextTable'
  | 'previousTable'
  | 'toggleSidebar'

/** What the menu bar needs to know of a window to show what it can do. */
export interface MenuState {
  /** The commands that would do something now; the rest are greyed out. */
  commands: MenuCommand[]
  sidebarOpen: boolean
  /** The views of the table on show, for the View menu to list. */
  views: { id: string; name: string; active: boolean }[]
}

export interface ConfirmDialogOptions {
  title: string
  message: string
  detail?: string
  confirmLabel?: string
  cancelLabel?: string
  /** Styles the dialog as a warning and puts Cancel first/default, matching native destructive-confirm prompts. */
  destructive?: boolean
  /** Shows a single dismiss button rather than a confirm/cancel pair, for
   *  something the user can only acknowledge. Always resolves false. */
  alert?: boolean
}

/** A CSV file read in from disk, ready to be parsed by the renderer. */
export interface CsvFile {
  /** File name without its extension, used to name the table it becomes. */
  name: string
  text: string
}

export interface Api {
  /** Shows a native OS menu at the cursor, or with its top left corner at `at` in
   *  the page; resolves with the clicked item's id, or null if dismissed. */
  showContextMenu: (
    items: ContextMenuItem[],
    at?: { x: number; y: number }
  ) => Promise<string | null>
  /** Tells the menu bar what this window can do. */
  setMenuState: (state: MenuState) => void
  /** Fires when something is chosen in the menu bar for this window to do;
   *  returns unsubscribe. */
  onMenuCommand: (callback: (command: MenuCommand) => void) => () => void
  /** Fires with the id of the view chosen in the View menu; returns unsubscribe. */
  onMenuSelectView: (callback: (viewId: string) => void) => () => void
  /** Shows a native OS confirm dialog; resolves true if the user picked the confirm button. */
  showConfirmDialog: (options: ConfirmDialogOptions) => Promise<boolean>
  /** Asks where to create a new `.crow` file, then opens it in its own window. */
  newDocument: () => Promise<void>
  /** Opens `path` — or, without one, the `.crow` files the user picks — each
   *  in its own window. */
  openDocument: (path?: string) => Promise<void>
  /** Switches the current window in-place to `path`, settling the current
   *  document first. If `path` is open in another window, focuses it instead. */
  switchDocument: (path: string) => Promise<SwitchDocumentResult>
  /** Current on-disk path of an open document id, or null if not open. */
  getDocumentPath: (id: string) => Promise<string | null>
  /** Shows the folders this window's document is in, as a menu at the cursor. */
  showDocumentPathMenu: () => Promise<void>
  getRecentDocuments: () => Promise<RecentDocument[]>
  /** What's inside a recent document; null if it can't be read, or isn't recent. */
  getDocumentSummary: (path: string) => Promise<DocumentSummary | null>
  /** Takes one document off the recent list; the file itself is left alone. */
  removeRecentDocument: (path: string) => Promise<void>
  /** Registers a callback for when the recent list changes — a document was
   *  opened or taken off it, or one was renamed or deleted on disk. Returns an unsubscribe. */
  onRecentDocumentsChanged: (callback: () => void) => () => void
  /** Shows a recent document in Finder. */
  revealDocument: (path: string) => Promise<void>
  /** Workspace: pinned folders and `.crow` documents, scanned recursively. */
  getWorkspace: () => Promise<WorkspaceState>
  /** Handles dropped paths: adds folders to the workspace and opens `.crow` documents in new windows. */
  dropWorkspacePaths: (paths: string[]) => Promise<WorkspaceDropResult>
  /** Prompts to pick one or more folders and adds them to the workspace. */
  pickWorkspaceFolder: () => Promise<WorkspaceAddResult>
  /** Prompts to pick one or more `.crow` documents and adds them to the workspace. */
  pickWorkspaceDocument: () => Promise<WorkspaceAddResult>
  /** Removes a top-level pinned item from the workspace (never deletes files). */
  removeWorkspaceItem: (path: string) => Promise<WorkspaceState>
  /** Renames a workspace folder or `.crow` document on disk. */
  renameWorkspaceItem: (path: string, newName: string) => Promise<WorkspaceRenameResult>
  /** Moves a workspace `.crow` document to Trash and updates open windows/state. */
  trashWorkspaceDocument: (path: string) => Promise<WorkspaceTrashResult>
  /** Shows a workspace item in Finder / Explorer. */
  revealWorkspaceItem: (path: string) => Promise<void>
  /** Creates a new `.crow` document inside a workspace folder and switches to it. */
  newDocumentInFolder: (folderPath: string) => Promise<SwitchDocumentResult>
  /** Fires whenever workspace items or watched folder contents change. */
  onWorkspaceChanged: (callback: () => void) => () => void
  /** Resolves OS filesystem paths from the current drop event (captured in
   *  preload before crossing contextBridge). */
  getDroppedFilePaths: (files?: File[]) => string[]
  /** Reads the open document's project (named after its `.crow` file). */
  getProject: (id: string) => Promise<Project>
  /** Saves the project straight into its `.crow` document. If the document was
   *  changed outside the app since, those changes are merged in, and the merged
   *  project — now what's on disk — comes back; null otherwise. */
  saveProject: (project: Project) => Promise<Project | null>
  /** Registers the handler the main process calls before a window closes (or
   *  the app quits, or Save is pressed) — it must push any save still being
   *  debounced, and resolve with null, or with why it couldn't. Returns
   *  unsubscribe. */
  onFlushRequest: (callback: () => Promise<string | null>) => () => void
  /** Fires with the document's new name after Save As, or after it's renamed
   *  outside the app; returns unsubscribe. */
  onDocumentRenamed: (callback: (name: string) => void) => () => void
  /** Fires with the document's new path after Save As or a rename/move on disk. */
  onDocumentPathChanged: (callback: (path: string) => void) => () => void
  /** How many projects an older version of Crow left in its data folder. */
  getLegacyProjectCount: () => Promise<number>
  /** Copies those projects out as `.crow` documents into a folder the user picks;
   *  true once they're all exported. */
  exportLegacyProjects: () => Promise<boolean>
  /** Writes already-serialized CSV text to a file the user picks; resolves
   *  with the saved path, or null if cancelled. */
  exportCsv: (suggestedName: string, content: string) => Promise<string | null>
  /** Reads a CSV/TSV file the user picks as raw text — the renderer parses it,
   *  since the clipboard needs the same parser; null if cancelled. */
  importCsv: () => Promise<CsvFile | null>
  /** Images, audio, video and attachments are stored alongside the project
   *  that owns them, so every picker/import call needs to know which project
   *  it's for. */
  pickImage: (projectId: string) => Promise<string | null>
  pickAudio: (projectId: string) => Promise<string | null>
  /** Video comes back as a whole cell value rather than a url: the app stores
   *  the file under a generated name, so this is the only point the original
   *  one is still known. The cover frame is captured afterwards, in the
   *  renderer, where a decoder lives. */
  pickVideo: (projectId: string) => Promise<VideoValue | null>
  /** Copies or downloads the current media file to a path the user picks. */
  saveImageAs: (url: string) => Promise<boolean>
  saveAudioAs: (url: string) => Promise<boolean>
  saveVideoAs: (url: string) => Promise<boolean>
  /** Lets the user pick one or more arbitrary files; null if cancelled. */
  pickAttachments: (projectId: string) => Promise<AttachmentValue[] | null>
  /** Writes dropped file bytes (e.g. from a drag-and-drop) into local storage. */
  importImageData: (projectId: string, name: string, data: ArrayBuffer) => Promise<string | null>
  importAudioData: (projectId: string, name: string, data: ArrayBuffer) => Promise<string | null>
  importVideoData: (projectId: string, name: string, data: ArrayBuffer) => Promise<string | null>
  importAttachmentData: (
    projectId: string,
    name: string,
    data: ArrayBuffer
  ) => Promise<AttachmentValue | null>
  /** Opens a stored attachment with the OS default app. The renderer must not
   *  link to `app-attachment:` urls directly — a top-level navigation to one
   *  would run the preload against that file's contents. Asks first
   *  if opening it would run it. False if the url doesn't name a stored file,
   *  the user backed out, or the OS refused to open it. */
  openAttachment: (url: string, name?: string) => Promise<boolean>
  /** Plays a video in whatever the OS opens that type with — the app never
   *  renders one inline, for the same reason attachments aren't linked to.
   *  External `http(s)` urls are handed to the browser instead. */
  openVideo: (url: string) => Promise<boolean>
  /** Copies a stored attachment out to a path the user picks; false if cancelled. */
  saveAttachmentAs: (url: string, name: string) => Promise<boolean>
  /** Fires when the open `.crow` file is changed outside the app; returns unsubscribe. */
  onProjectsChanged: (callback: () => void) => () => void
  /** Version of an already-downloaded update ready to install, if any. */
  getUpdateStatus: () => Promise<string | null>
  /** Opens the update window, which shows what's new and installs it. */
  showUpdate: () => Promise<void>
  /** Fires with the version once an update has finished downloading in the
   *  background, and with null once it's no longer on offer (it was skipped,
   *  say); returns unsubscribe. */
  onUpdateReady: (callback: (version: string | null) => void) => () => void
}

/** What's new in one version, as the HTML GitHub renders a release's text to. */
export interface ReleaseNote {
  version: string
  html: string
}

/** A newer version, with the notes of every one since the installed version. */
interface AvailableUpdate {
  version: string
  notes: ReleaseNote[]
}

export type UpdateState =
  | { phase: 'idle' }
  | { phase: 'checking' }
  /** Checked, and there's nothing newer. */
  | { phase: 'latest' }
  | ({ phase: 'downloading'; percent: number } & AvailableUpdate)
  | ({ phase: 'ready' } & AvailableUpdate)
  | ({ phase: 'installing' } & AvailableUpdate)
  | { phase: 'error'; message: string }

/** `window.updateApi`, which only the update window has. */
export interface UpdateApi {
  get: () => Promise<{ state: UpdateState; installed: string }>
  onState: (callback: (state: UpdateState) => void) => () => void
  /** Saves open documents, installs the downloaded version and relaunches. */
  install: () => Promise<void>
  /** Closes the window and stops offering this version. */
  skip: () => Promise<void>
  retry: () => Promise<void>
  close: () => Promise<void>
}
