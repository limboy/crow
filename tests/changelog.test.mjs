import assert from 'node:assert/strict'
import { test } from 'node:test'
import { notesFor, releaseNotes } from '../scripts/changelog.mjs'

const changelog = `# Changelog

## Unreleased

- New

## 1.1.0 - 2026-01-02

- Second

### Fixed

- A bug

## 1.0.0 - 2026-01-01

- First
`

test('finds the notes of one version, up to the next', () => {
  assert.equal(notesFor(changelog, '1.1.0'), '- Second\n\n### Fixed\n\n- A bug')
  assert.equal(notesFor(changelog, '1.0.0'), '- First')
  assert.throws(() => notesFor(changelog, '1.0'), /nothing under "## 1.0"/)
})

test('releasing moves the unreleased notes under the version', () => {
  const next = releaseNotes(changelog, '1.2.0', '2026-01-03')
  assert.equal(notesFor(next, '1.2.0'), '- New')
  assert.equal(notesFor(next, '1.1.0'), notesFor(changelog, '1.1.0'))
  assert.throws(() => releaseNotes(next, '1.3.0', '2026-01-04'), /nothing under "## Unreleased"/)
  assert.throws(() => releaseNotes(changelog, '1.1.0', '2026-01-04'), /already has a section/)
})
