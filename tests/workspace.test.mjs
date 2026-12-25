import assert from 'node:assert/strict'
import { existsSync, promises as fs } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadApp, project, tempFolder } from './support/app.mjs'

const [workspaceStore, storage] = await loadApp(
  '/src/main/workspaceStore.ts',
  '/src/main/storage.ts'
)

const root = tempFolder()
let caseCount = 0

function makeCaseDir() {
  const dir = join(root, `case-${++caseCount}`)
  return dir
}

async function createCrowPackage(path, id = `p-${++caseCount}`) {
  await fs.mkdir(path, { recursive: true })
  await storage.writeProjectAt(path, project(id, 'row1'))
  return path
}

function waitFor(predicate, timeoutMs = 2500) {
  const deadline = Date.now() + timeoutMs
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) return resolve()
      if (Date.now() > deadline) return reject(new Error('Timed out waiting for condition'))
      setTimeout(tick, 30)
    }
    tick()
  })
}

test('classifies folders, .crow packages, legacy .crow files, and data.json; rejects plain files', async () => {
  const dir = makeCaseDir()
  const folder = join(dir, 'notes')
  const crowPkg = await createCrowPackage(join(dir, 'Tasks.crow'))
  const legacyCrow = join(dir, 'Legacy.crow')
  const plainFile = join(dir, 'readme.txt')
  await fs.mkdir(folder, { recursive: true })
  await fs.writeFile(legacyCrow, '{}')
  await fs.writeFile(plainFile, 'hello')

  assert.deepEqual(await workspaceStore.classifyWorkspacePath(folder), {
    path: folder,
    kind: 'folder'
  })
  assert.deepEqual(await workspaceStore.classifyWorkspacePath(crowPkg), {
    path: crowPkg,
    kind: 'document'
  })
  assert.deepEqual(await workspaceStore.classifyWorkspacePath(join(crowPkg, 'data.json')), {
    path: crowPkg,
    kind: 'document'
  })
  assert.deepEqual(await workspaceStore.classifyWorkspacePath(legacyCrow), {
    path: legacyCrow,
    kind: 'document'
  })
  assert.equal(await workspaceStore.classifyWorkspacePath(plainFile), null)
  assert.equal(await workspaceStore.classifyWorkspacePath(join(dir, 'does-not-exist')), null)
})

test('partitions dropped paths into folders and deduplicated .crow documents', async () => {
  const dir = makeCaseDir()
  const folder = join(dir, 'notes')
  const crowPkg = await createCrowPackage(join(dir, 'Tasks.crow'))
  const legacyCrow = join(dir, 'Legacy.crow')
  const plainFile = join(dir, 'readme.txt')
  await fs.mkdir(folder, { recursive: true })
  await fs.writeFile(legacyCrow, '{}')
  await fs.writeFile(plainFile, 'hello')

  const result = await workspaceStore.partitionDroppedPaths([
    folder,
    crowPkg,
    join(crowPkg, 'data.json'),
    legacyCrow,
    legacyCrow,
    plainFile,
    join(dir, 'missing')
  ])

  assert.deepEqual(result, {
    folders: [folder],
    documents: [crowPkg, legacyCrow],
    ignored: 2
  })
})

test('scans folders recursively, prunes empty subfolders, skips hidden/node_modules, and stops at .crow packages', async () => {
  const dir = makeCaseDir()
  const workDir = join(dir, 'Work')
  await fs.mkdir(join(workDir, 'EmptySub', 'DeepEmpty'), { recursive: true })
  await fs.mkdir(join(workDir, '.hidden'), { recursive: true })
  await fs.mkdir(join(workDir, 'node_modules', 'pkg'), { recursive: true })

  // Nested `.crow` inside subfolders and inside ignored dirs
  await createCrowPackage(join(workDir, 'B.crow'))
  await createCrowPackage(join(workDir, 'A.crow'))
  await createCrowPackage(join(workDir, 'Projects', '2026', 'Roadmap.crow'))
  await createCrowPackage(join(workDir, '.hidden', 'Secret.crow'))
  await createCrowPackage(join(workDir, 'node_modules', 'pkg', 'Ignored.crow'))
  // Put a nested `.crow` inside a `.crow` package to verify we never recurse into packages.
  await createCrowPackage(join(workDir, 'A.crow', 'attachments', 'Nested.crow'))

  const emptyPinned = join(dir, 'EmptyPinned')
  await fs.mkdir(emptyPinned, { recursive: true })

  const store = new workspaceStore.WorkspaceStore({
    filePath: join(dir, 'workspace.json'),
    homeDir: dir
  })
  after(() => store.dispose())

  const res = await store.addPaths([workDir, emptyPinned, join(dir, 'missing.txt')])
  assert.equal(res.added.length, 2)
  assert.equal(res.ignored, 1)

  const [workNode, emptyNode] = res.state.items
  assert.equal(workNode.kind, 'folder')
  assert.equal(workNode.name, 'Work')
  assert.equal(workNode.displayPath, '~/Work')

  // Folders before documents; EmptySub, .hidden, node_modules pruned
  assert.deepEqual(
    workNode.children.map((c) => `${c.kind}:${c.name}`),
    ['folder:Projects', 'document:A', 'document:B']
  )
  const projectsFolder = workNode.children[0]
  assert.equal(projectsFolder.kind, 'folder')
  assert.deepEqual(
    projectsFolder.children.map((c) => `${c.kind}:${c.name}`),
    ['folder:2026']
  )
  assert.deepEqual(
    projectsFolder.children[0].children.map((c) => `${c.kind}:${c.name}`),
    ['document:Roadmap']
  )

  // Empty top-level pinned folder is kept so the user can see it and add docs to it.
  assert.equal(emptyNode.kind, 'folder')
  assert.equal(emptyNode.name, 'EmptyPinned')
  assert.deepEqual(emptyNode.children, [])
})

test('symlink cycles inside a workspace folder terminate cleanly', async () => {
  const dir = makeCaseDir()
  const workDir = join(dir, 'Loop')
  const sub = join(workDir, 'sub')
  await fs.mkdir(sub, { recursive: true })
  await createCrowPackage(join(sub, 'Doc.crow'))
  await fs.symlink(workDir, join(sub, 'back-to-root'))

  const store = new workspaceStore.WorkspaceStore({
    filePath: join(dir, 'workspace.json')
  })
  after(() => store.dispose())

  const { state } = await store.addPaths([workDir])
  assert.equal(state.items.length, 1)
  assert.equal(state.items[0].children.length, 1)
  assert.equal(state.items[0].children[0].name, 'sub')
  assert.deepEqual(
    state.items[0].children[0].children.map((c) => c.name),
    ['Doc']
  )
})

test('persists entries, deduplicates, marks missing items, and removes without deleting files', async () => {
  const dir = makeCaseDir()
  const configPath = join(dir, 'workspace.json')
  const docA = await createCrowPackage(join(dir, 'Alpha.crow'))
  const docB = await createCrowPackage(join(dir, 'Beta.crow'))

  const store1 = new workspaceStore.WorkspaceStore({ filePath: configPath })
  await store1.addPaths([docA, docB, docA])
  assert.deepEqual(
    store1.readEntries().map((e) => e.path),
    [docA, docB]
  )
  store1.dispose()

  // Delete Beta.crow on disk, then reload in a fresh store instance.
  await fs.rm(docB, { recursive: true })
  const store2 = new workspaceStore.WorkspaceStore({ filePath: configPath })
  after(() => store2.dispose())

  const state = await store2.getState()
  assert.deepEqual(
    state.items.map((i) => ({ name: i.name, missing: Boolean(i.missing) })),
    [
      { name: 'Alpha', missing: false },
      { name: 'Beta', missing: true }
    ]
  )

  const afterRemove = await store2.remove(docA)
  assert.deepEqual(
    afterRemove.items.map((i) => i.name),
    ['Beta']
  )
  // Removing from workspace must never delete the document on disk.
  assert.equal(existsSync(docA), true)
})

test('path containment checks do not match sibling prefix collisions', async () => {
  const dir = makeCaseDir()
  const folder = join(dir, 'proj')
  const sibling = join(dir, 'proj-2')
  await fs.mkdir(folder, { recursive: true })
  await fs.mkdir(sibling, { recursive: true })

  const store = new workspaceStore.WorkspaceStore({ filePath: join(dir, 'workspace.json') })
  after(() => store.dispose())
  await store.addPaths([folder])

  assert.equal(store.isPathInWorkspace(folder), true)
  assert.equal(store.isPathInWorkspace(join(folder, 'A.crow')), true)
  assert.equal(store.isPathInWorkspace(sibling), false)
  assert.equal(store.isPathInWorkspace(join(sibling, 'B.crow')), false)
  assert.equal(store.isFolderInWorkspace(join(folder, 'sub')), true)
  assert.equal(store.isFolderInWorkspace(sibling), false)
})

test('filters watcher events inside .crow packages and hidden temp files', () => {
  assert.equal(workspaceStore.isInsideCrowSubpath('Notes.crow/data.json'), true)
  assert.equal(workspaceStore.isInsideCrowSubpath('sub/Notes.crow/images/a.png'), true)
  assert.equal(workspaceStore.isInsideCrowSubpath('.Untitled.crow.123.tmp'), true)
  assert.equal(workspaceStore.isInsideCrowSubpath('sub/.DS_Store'), true)
  assert.equal(workspaceStore.isInsideCrowSubpath('Notes.crow'), false)
  assert.equal(workspaceStore.isInsideCrowSubpath('sub/Notes.crow'), false)
  assert.equal(workspaceStore.isInsideCrowSubpath('sub/NewFolder'), false)
})

test('live watcher detects new .crow files in subfolders and ignores internal data.json writes', async () => {
  const dir = makeCaseDir()
  const workDir = join(dir, 'Live')
  const existing = await createCrowPackage(join(workDir, 'Existing.crow'))
  let changes = 0

  const store = new workspaceStore.WorkspaceStore({
    filePath: join(dir, 'workspace.json'),
    onChange: () => {
      changes += 1
    }
  })
  after(() => store.dispose())

  await store.addPaths([workDir])
  // Wait out any initial settle from addPaths
  await new Promise((r) => setTimeout(r, 250))
  changes = 0

  // Writing data.json inside Existing.crow should not trigger workspace rescans.
  await storage.writeProjectAt(existing, project('existing-edit', 'row1', 'row2'))
  await new Promise((r) => setTimeout(r, 350))
  assert.equal(changes, 0)

  // Adding a brand new `.crow` inside a newly created subfolder should trigger onChange.
  await createCrowPackage(join(workDir, 'Fresh', 'NewDoc.crow'))
  await waitFor(() => changes > 0)

  const state = await store.getState()
  assert.deepEqual(
    state.items[0].children.map((c) => `${c.kind}:${c.name}`),
    ['folder:Fresh', 'document:Existing']
  )
  assert.deepEqual(
    state.items[0].children[0].children.map((c) => c.name),
    ['NewDoc']
  )
})

test('follows a top-level pinned .crow document renamed within its folder', async () => {
  const dir = makeCaseDir()
  const orig = await createCrowPackage(join(dir, 'Before.crow'))
  const renamed = join(dir, 'After.crow')
  let changes = 0

  const store = new workspaceStore.WorkspaceStore({
    filePath: join(dir, 'workspace.json'),
    onChange: () => {
      changes += 1
    }
  })
  after(() => store.dispose())

  await store.addPaths([orig])
  await new Promise((r) => setTimeout(r, 250))
  changes = 0

  await fs.rename(orig, renamed)
  await waitFor(() => changes > 0)

  const state = await store.getState()
  assert.equal(state.items.length, 1)
  assert.equal(state.items[0].path, renamed)
  assert.equal(state.items[0].name, 'After')
  assert.equal(state.items[0].missing, undefined)
})

test('renames top-level and nested documents and folders, updates entries, and notifies listeners', async () => {
  const dir = makeCaseDir()
  const folder = join(dir, 'Notes')
  const nestedFolder = join(folder, 'Sub')
  const nestedDoc = await createCrowPackage(join(nestedFolder, 'Inner.crow'))
  const topDoc = await createCrowPackage(join(dir, 'Top.crow'))
  const renamedEvents = []
  let changes = 0

  const store = new workspaceStore.WorkspaceStore({
    filePath: join(dir, 'workspace.json'),
    onRenamed: (from, to) => renamedEvents.push([from, to]),
    onChange: () => {
      changes += 1
    }
  })
  after(() => store.dispose())

  await store.addPaths([folder, topDoc, nestedDoc])

  // Rename top-level doc with explicit `.crow` suffix (should not double-append).
  const docRes = await store.rename(topDoc, 'RenamedTop.crow')
  assert.equal(docRes.ok, true)
  const renamedTop = join(dir, 'RenamedTop.crow')
  assert.equal(docRes.path, renamedTop)
  assert.equal(existsSync(topDoc), false)
  assert.equal(existsSync(renamedTop), true)
  assert.deepEqual(
    store.readEntries().map((e) => e.path),
    [folder, renamedTop, nestedDoc]
  )

  // No-op rename succeeds without touching disk or emitting rename events.
  const eventCountBeforeNoop = renamedEvents.length
  const noopRes = await store.rename(renamedTop, 'RenamedTop')
  assert.equal(noopRes.ok, true)
  assert.equal(noopRes.path, renamedTop)
  assert.equal(renamedEvents.length, eventCountBeforeNoop)

  // Case-only rename works.
  const caseRes = await store.rename(renamedTop, 'renamedtop')
  assert.equal(caseRes.ok, true)
  const lowerTop = join(dir, 'renamedtop.crow')
  assert.equal(caseRes.path, lowerTop)
  assert.equal((await fs.readdir(dir)).includes('renamedtop.crow'), true)

  // Rename nested document inside pinned folder.
  const nestedDocRes = await store.rename(nestedDoc, 'InnerRenamed')
  assert.equal(nestedDocRes.ok, true)
  const renamedInner = join(nestedFolder, 'InnerRenamed.crow')
  assert.equal(nestedDocRes.path, renamedInner)
  assert.equal(existsSync(renamedInner), true)

  // Rename nested folder.
  const nestedFolderRes = await store.rename(nestedFolder, 'SubRenamed')
  assert.equal(nestedFolderRes.ok, true)
  const renamedSub = join(folder, 'SubRenamed')
  assert.equal(nestedFolderRes.path, renamedSub)
  assert.equal(existsSync(join(renamedSub, 'InnerRenamed.crow')), true)
  // Pinned descendant entry follows renamed ancestor folder.
  assert.equal(store.readEntries()[2].path, join(renamedSub, 'InnerRenamed.crow'))

  // Rename top-level pinned folder.
  const folderRes = await store.rename(folder, 'NotesRenamed')
  assert.equal(folderRes.ok, true)
  const renamedFolder = join(dir, 'NotesRenamed')
  assert.equal(folderRes.path, renamedFolder)
  assert.deepEqual(
    store.readEntries().map((e) => e.path),
    [renamedFolder, lowerTop, join(renamedFolder, 'SubRenamed', 'InnerRenamed.crow')]
  )
  assert.ok(changes >= 5)
  assert.deepEqual(renamedEvents, [
    [topDoc, renamedTop],
    [renamedTop, lowerTop],
    [nestedDoc, renamedInner],
    [nestedFolder, renamedSub],
    [folder, renamedFolder]
  ])
})

test('rejects invalid rename targets, collisions, and paths outside the workspace', async () => {
  const dir = makeCaseDir()
  const docA = await createCrowPackage(join(dir, 'Alpha.crow'))
  const docB = await createCrowPackage(join(dir, 'Beta.crow'))
  const folder = join(dir, 'Folder')
  const outside = await createCrowPackage(join(dir, 'Outside.crow'))
  await fs.mkdir(folder, { recursive: true })

  const store = new workspaceStore.WorkspaceStore({ filePath: join(dir, 'workspace.json') })
  after(() => store.dispose())
  await store.addPaths([docA, docB, folder])

  for (const bad of ['', '   ', '.crow', '.hidden', 'a/b', 'a\\b']) {
    const res = await store.rename(docA, bad)
    assert.equal(res.ok, false, `expected failure for name ${JSON.stringify(bad)}`)
  }
  assert.equal((await store.rename(folder, 'Bad.crow')).ok, false)
  assert.equal((await store.rename(docA, 'Beta')).ok, false)
  assert.equal((await store.rename(outside, 'Nope')).ok, false)
  assert.equal((await store.rename(join(dir, 'Missing.crow'), 'Nope')).ok, false)
})
