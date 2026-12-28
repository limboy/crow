import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadApp, project } from './support/app.mjs'

const [{ advancePlaylist }, { migrateProject }] = await loadApp(
  '/src/renderer/src/components/AudioPlayer.tsx',
  '/src/shared/migrate.ts'
)

// Six clips in groups of 2, 3 and 1.
const ranges = [
  { start: 0, end: 2 },
  { start: 2, end: 5 },
  { start: 5, end: 6 }
]

/** The positions played after `order`, as each clip ends in turn. */
function playOn(groupId, order, steps, config) {
  const played = []
  for (let i = 0; i < steps; i += 1) {
    let next
    const audio = {
      currentTime: 1,
      play: async () => {
        next = order
      }
    }
    advancePlaylist(audio, {
      groupId,
      order,
      total: 6,
      groupRange: ranges.find((r) => order >= r.start && order < r.end),
      autoPlayNext: true,
      repeatMode: 'off',
      shuffleMode: 'off',
      requestPlay: (position) => {
        next = position
      },
      ...config
    })
    if (next === undefined) break
    played.push(next)
    order = next
  }
  return played
}

test('repeating a group stays within the group being played', () => {
  assert.deepEqual(playOn('a', 3, 5, { repeatMode: 'group' }), [4, 2, 3, 4, 2])
  assert.deepEqual(playOn('b', 5, 2, { repeatMode: 'group' }), [5, 5])
})

test('playing a group once stops at its last clip', () => {
  assert.deepEqual(playOn('h', 2, 5, { repeatMode: 'groupOnce' }), [3, 4])
  assert.deepEqual(playOn('i', 5, 5, { repeatMode: 'groupOnce' }), [])
  const played = playOn('j', 3, 5, { repeatMode: 'groupOnce', shuffleMode: 'on' })
  assert.deepEqual([...played].sort(), [2, 4])
})

test('the other modes play on across groups', () => {
  assert.deepEqual(playOn('c', 3, 5, {}), [4, 5])
  assert.deepEqual(playOn('d', 3, 5, { repeatMode: 'all' }), [4, 5, 0, 1, 2])
})

test('a shuffled group plays each of its clips before repeating', () => {
  const played = playOn('e', 3, 2, { repeatMode: 'group', shuffleMode: 'on' })
  assert.deepEqual([...played].sort(), [2, 4])
  const more = playOn('f', 3, 30, { repeatMode: 'group', shuffleMode: 'on' })
  assert.equal(more.length, 30)
  assert.ok(more.every((order) => order >= 2 && order < 5))
})

test('leaving group repeat mid-pass shuffles the whole column again', () => {
  playOn('g', 3, 1, { repeatMode: 'group', shuffleMode: 'on' })
  const played = playOn('g', 3, 10, { shuffleMode: 'on' })
  assert.deepEqual([...played].sort(), [0, 1, 2, 4, 5])
})

test('the group modes are kept when a document is opened', () => {
  for (const repeatMode of ['groupOnce', 'group']) {
    const source = project('p')
    const playback = { autoPlayNext: true, repeatMode, shuffleMode: 'off' }
    source.tables[0].views[0].config.audioPlayback = { clip: playback }
    const { config } = migrateProject(source).tables[0].views[0]
    assert.deepEqual(config.audioPlayback, { clip: playback })
  }
})
