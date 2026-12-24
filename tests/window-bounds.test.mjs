import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadApp, tempFolder } from './support/app.mjs'

const [{ fitBounds, readSavedWindow, writeSavedWindow }] = await loadApp(
  '/src/main/windowBounds.ts'
)

const dir = tempFolder()
const laptop = { x: 0, y: 38, width: 1512, height: 900 }
const monitor = { x: 1512, y: 0, width: 2560, height: 1400 }

test('a window comes back where it was, on whichever screen that is', () => {
  const onMonitor = { x: 1800, y: 200, width: 1600, height: 1000 }
  assert.deepEqual(fitBounds(onMonitor, [laptop, monitor]), onMonitor)
})

test('a window from a screen that is gone keeps its size but not its place', () => {
  const onMonitor = { x: 1800, y: 200, width: 1600, height: 1000 }
  assert.deepEqual(fitBounds(onMonitor, [laptop]), { width: 1512, height: 900 })
})

test('a window whose title bar is out of reach is not put back there', () => {
  const size = { width: 1000, height: 700 }
  assert.deepEqual(fitBounds({ x: 1450, y: 100, ...size }, [laptop]), size)
  assert.deepEqual(fitBounds({ x: 100, y: -200, ...size }, [laptop]), size)
  assert.deepEqual(fitBounds({ x: 100, y: 930, ...size }, [laptop]), size)
})

test('saved bounds survive a round trip, and a damaged file is ignored', () => {
  const path = join(dir, 'window.json')
  const saved = { x: 10, y: 40, width: 1200, height: 800, maximized: true }
  assert.equal(readSavedWindow(path), null)
  writeSavedWindow(path, saved)
  assert.deepEqual(readSavedWindow(path), saved)
  writeFileSync(path, '{"x":10,"y":"40"}')
  assert.equal(readSavedWindow(path), null)
  writeFileSync(path, 'not json')
  assert.equal(readSavedWindow(path), null)
})
