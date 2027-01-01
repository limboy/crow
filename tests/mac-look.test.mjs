import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadApp } from './support/app.mjs'

const [{ menuItems }, { accentCss }] = await loadApp(
  '/src/renderer/src/lib/nativeMenu.ts',
  '/src/main/appearance.ts'
)

const run = () => {}
const shape = (entries) =>
  menuItems(entries).items.map((item) => (item.type === 'separator' ? '-' : item.label))

test('a menu has no stray lines around entries that do not apply', () => {
  assert.deepEqual(
    shape(['-', false, { label: 'A', run }, '-', null, '-', { label: 'B', run }, '-', undefined]),
    ['A', '-', 'B']
  )
  assert.deepEqual(shape(['-', false, '-']), [])
})

test('an entry with nothing to do is greyed out, unless it opens a submenu', () => {
  const { items } = menuItems([
    { label: 'Does something', run },
    { label: 'Does nothing' },
    { label: 'Opens', submenu: [{ label: 'Inside', run }] }
  ])
  assert.deepEqual(
    items.map((item) => item.enabled),
    [true, false, true]
  )
})

test('every item, in a submenu too, has an id that leads to its own action', () => {
  const ran = []
  const { items, actions } = menuItems([
    { label: 'A', run: () => ran.push('A') },
    '-',
    { label: 'More', submenu: [{ label: 'B', run: () => ran.push('B') }] },
    { label: 'C', run: () => ran.push('C') }
  ])
  const all = items.flatMap((item) => [item, ...(item.submenu ?? [])])
  assert.equal(new Set(all.map((item) => item.id)).size, all.length)
  for (const label of ['C', 'B', 'A']) actions.get(all.find((i) => i.label === label).id)()
  assert.deepEqual(ran, ['C', 'B', 'A'])
})

test('text on the accent colour is white, but dark on yellow', () => {
  assert.equal(
    accentCss('007affff'),
    '--system-accent:#007aff;--system-accent-foreground:#ffffff;'
  )
  assert.match(accentCss('ffc600ff'), /foreground:#1d1d1f/)
})

test('a colour the system did not give properly leaves the default', () => {
  assert.equal(accentCss(''), '')
  assert.equal(accentCss('red;}'), '')
})
