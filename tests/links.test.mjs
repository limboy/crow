import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadApp } from './support/app.mjs'

const [{ isSafeLink, mayRunCode }] = await loadApp('/src/main/links.ts')

test('only web and mail links leave the app', () => {
  for (const url of ['https://example.com/a?b', 'http://localhost:3000', 'mailto:a@example.com']) {
    assert.equal(isSafeLink(url), true, url)
  }
  for (const url of [
    'file:///System/Applications/Calculator.app',
    'FILE:///etc/hosts',
    'smb://server/share',
    'javascript:alert(1)',
    'x-apple.systempreferences:',
    'not a url',
    ''
  ]) {
    assert.equal(isSafeLink(url), false, url)
  }
})

test('files that would run are told apart from files that would show', () => {
  for (const path of ['/d/a.command', '/d/a.SH', '/d/a.pkg', '/d/a.tar.exe', '/d/a.fileloc']) {
    assert.equal(mayRunCode(path, 0o644), true, path)
  }
  // Copies from some disks have every permission set, so it only counts when
  // there's no extension to go by.
  for (const path of ['/d/a.pdf', '/d/a.png', '/d/a.docx', '/d/a.txt']) {
    assert.equal(mayRunCode(path, 0o777), false, path)
  }
  assert.equal(mayRunCode('/d/tool', 0o755), true)
  assert.equal(mayRunCode('/d/README', 0o644), false)
})
