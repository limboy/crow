import type { ReleaseNote } from '@shared/types'

/** What electron-updater gives as `releaseNotes`: one text, or with
 *  `fullChangelog` one per version since the installed one. */
type RawNotes = string | { version: string; note: string | null }[] | null | undefined

/** The release notes to show for an update, newest version first. Versions
 *  with nothing written about them are left out. */
export function releaseNotesOf(info: { version: string; releaseNotes?: RawNotes }): ReleaseNote[] {
  const { version, releaseNotes } = info
  const notes = Array.isArray(releaseNotes)
    ? releaseNotes.map((entry) => ({ version: entry.version, html: entry.note?.trim() ?? '' }))
    : [{ version, html: releaseNotes?.trim() ?? '' }]
  return notes.filter((note) => note.html !== '')
}
