import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadApp } from './support/app.mjs'

const [{ FullValue }] = await loadApp('/src/renderer/src/components/FullValue.tsx')

const html = (value, type = 'text') =>
  renderToStaticMarkup(
    createElement(FullValue, { field: { id: 'note', name: 'Note', type }, value })
  )

test('a text field is shown as Markdown', () => {
  assert.match(html('# Plan'), /<h1>Plan<\/h1>/)
  assert.match(html('**bold** and ~~gone~~'), /<strong>bold<\/strong> and <del>gone<\/del>/)
  assert.match(html('- [x] done'), /<input[^>]*type="checkbox"[^>]*checked/)
  assert.match(html('| a |\n| - |\n| b |'), /<table>.*<td>b<\/td>/s)
})

test('plain text keeps its line breaks and single tildes', () => {
  assert.match(html('one\ntwo'), /one<br\/>\s*two/)
  assert.match(html('~5 to ~10'), /~5 to ~10/)
})

test('HTML in a text field is not rendered, and only safe links are links', () => {
  assert.doesNotMatch(html('<img src=x onerror=alert(1)>'), /<img/)
  assert.match(html('[a](https://example.com)'), /<a href="https:\/\/example\.com" target="_blank"/)
  for (const href of ['javascript:alert(1)', 'file:///etc/passwd', 'notes.md']) {
    assert.doesNotMatch(html(`[a](${href})`), /<a/)
  }
})
