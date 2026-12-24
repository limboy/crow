import { dialog, shell, type BrowserWindow } from 'electron'
import { promises as fs } from 'fs'
import { basename } from 'path'
import { mayRunCode } from './links'

/**
 * Hands a stored file to whatever the OS opens that type with — asking first
 * if that would run it. Documents get shared, and a click on what looks like
 * a file to read shouldn't be able to start a script someone else put there.
 * `name` is what the document calls the file, which needn't be the truth, so
 * the question shows the type it's really going to be opened as.
 */
export async function openStoredFile(
  win: BrowserWindow | null,
  path: string,
  name = basename(path)
): Promise<boolean> {
  const mode = await fs.stat(path).then(
    (stat) => stat.mode,
    () => 0
  )
  if (mayRunCode(path, mode) && !(await confirmRun(win, path, name))) return false
  const error = await shell.openPath(path)
  if (error) {
    console.error('[openStoredFile] failed to open', path, error)
    return false
  }
  return true
}

async function confirmRun(
  win: BrowserWindow | null,
  path: string,
  name: string
): Promise<boolean> {
  const type = /\.[^.]+$/.exec(basename(path))?.[0]
  const options = {
    type: 'warning' as const,
    message: `“${name}” can run code on your computer.`,
    detail: `${type ? `It’s a ${type} file. ` : ''}Only open it if you trust whoever made this document.`,
    buttons: ['Cancel', 'Open Anyway'],
    defaultId: 0,
    cancelId: 0
  }
  const { response } = win
    ? await dialog.showMessageBox(win, options)
    : await dialog.showMessageBox(options)
  return response === 1
}
