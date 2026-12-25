/**
 * Reads and updates CHANGELOG.md for a release.
 *
 *   node scripts/changelog.mjs check            fails if Unreleased is empty
 *   node scripts/changelog.mjs release <version>  turns Unreleased into <version>
 *   node scripts/changelog.mjs notes <version>  prints the notes of <version>
 *
 * The first two run as part of `npm version` (see package.json), the last in
 * .github/workflows/release.yml, whose release text is what the app's update
 * window shows.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const UNRELEASED = 'Unreleased'

/** Where a version's section is: the heading, and what's between it and the
 *  next one. Null if there's no such section. */
function findSection(text, name) {
  const headings = [...text.matchAll(/^## +(\S+).*$/gm)]
  const at = headings.findIndex((heading) => heading[1] === name)
  if (at < 0) return null
  const start = headings[at].index
  const bodyStart = start + headings[at][0].length
  return { start, bodyStart, body: text.slice(bodyStart, headings[at + 1]?.index).trim() }
}

/** The notes of a version. Throws if there are none. */
export function notesFor(text, name) {
  const body = findSection(text, name)?.body
  if (!body) throw new Error(`CHANGELOG.md has nothing under "## ${name}".`)
  return body
}

/** The changelog with its unreleased notes made those of `version`, under a
 *  new, empty Unreleased. */
export function releaseNotes(text, version, date) {
  notesFor(text, UNRELEASED)
  if (findSection(text, version)) throw new Error(`CHANGELOG.md already has a section for ${version}.`)
  const { start, bodyStart } = findSection(text, UNRELEASED)
  return `${text.slice(0, start)}## ${UNRELEASED}\n\n## ${version} - ${date}${text.slice(bodyStart)}`
}

function main([command, version]) {
  const path = join(import.meta.dirname, '../CHANGELOG.md')
  const text = readFileSync(path, 'utf-8')
  if (command === 'check') notesFor(text, UNRELEASED)
  else if (command === 'notes' && version) console.log(notesFor(text, version))
  else if (command === 'release' && version) {
    const now = new Date()
    const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map((part) => String(part).padStart(2, '0'))
      .join('-')
    writeFileSync(path, releaseNotes(text, version, date))
  } else throw new Error('Usage: changelog.mjs check | release <version> | notes <version>')
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  try {
    main(process.argv.slice(2))
  } catch (err) {
    console.error(err.message)
    process.exit(1)
  }
}
