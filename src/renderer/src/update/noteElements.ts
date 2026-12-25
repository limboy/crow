import { createElement, Fragment, type ReactNode } from 'react'

/** As much of a DOM node as is read here. */
export interface NoteNode {
  nodeType: number
  nodeName: string
  textContent: string | null
  childNodes: ArrayLike<NoteNode>
  getAttribute?: (name: string) => string | null
}

const ELEMENT = 1
const TEXT = 3

/** What release notes may be made of. Everything about an element but its tag,
 *  and a link's address, is dropped. */
const ALLOWED = new Set(
  'p h1 h2 h3 h4 h5 h6 ul ol li strong b em i del code pre blockquote br hr'.split(' ')
)
const VOID = new Set(['br', 'hr'])

/** Elements whose content isn't text to read. Any other that isn't allowed is
 *  replaced by what's in it. */
const DROPPED = new Set(
  'script style template noscript iframe object embed svg math form select textarea title'.split(' ')
)

function webLink(href: string | null | undefined): string | null {
  try {
    const url = new URL(href ?? '')
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

/**
 * Release notes as React elements. They're HTML from the network, so rather
 * than being cleaned up and set as HTML, they're built anew from the few
 * elements above: nothing that isn't named there can get through.
 */
export function noteElements(nodes: ArrayLike<NoteNode>): ReactNode[] {
  return Array.from(nodes, (node, key) => {
    if (node.nodeType === TEXT) return node.textContent
    if (node.nodeType !== ELEMENT) return null
    const tag = node.nodeName.toLowerCase()
    if (DROPPED.has(tag)) return null
    if (VOID.has(tag)) return createElement(tag, { key })
    const children = noteElements(node.childNodes)
    if (ALLOWED.has(tag)) return createElement(tag, { key }, ...children)
    const href = tag === 'a' ? webLink(node.getAttribute?.('href')) : null
    // A new window is what the main process turns into the user's browser.
    if (href) return createElement('a', { key, href, target: '_blank', rel: 'noreferrer' }, ...children)
    return createElement(Fragment, { key }, ...children)
  })
}
