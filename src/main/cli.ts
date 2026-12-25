import { app, dialog } from 'electron'
import { constants as fsConstants, promises as fs } from 'fs'
import { homedir, userInfo } from 'os'
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'path'
import { execFile, spawn } from 'child_process'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

const CLI_NAME = 'crow'
// Fallback when no user-writable directory on PATH is available.
const FALLBACK_CLI_TARGET = `/usr/local/bin/${CLI_NAME}`
const PATH_MARKER = '__CROW_PATH__'
const SHELL_PATH_TIMEOUT_MS = 5000
const MAX_SHELL_OUTPUT_CHARS = 1_000_000
const SUPPORTED_POSIX_SHELLS = new Set(['sh', 'bash', 'zsh', 'ksh', 'dash'])

/** Path to the bundled cli/crow.mjs, copied in as an extraResource (see electron-builder.yml). */
function bundledCliScript(): string {
  return join(process.resourcesPath, 'cli', 'crow.mjs')
}

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function asQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function uninstallCommand(target: string): string {
  return /[\s'"\\]/.test(target) ? `rm ${shQuote(target)}` : `rm ${target}`
}

/**
 * The wrapper installed at `target`. It runs the bundled script through Crow's
 * own Electron binary in ELECTRON_RUN_AS_NODE mode, so the CLI works even on
 * machines with no separate Node.js install.
 */
function wrapperScript(target: string): string {
  return `#!/bin/sh
# Installed by Crow.app — do not edit by hand, "Install 'crow' Command in
# PATH" regenerates this file. Uninstall with: ${uninstallCommand(target)}
exec env ELECTRON_RUN_AS_NODE=1 "${process.execPath}" "${bundledCliScript()}" "$@"
`
}

/** Preferred CLI install directories, favoring user-writable locations first. */
export function candidateCliDirs(homeDir = homedir()): string[] {
  return [join(homeDir, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
}

/** Parses a PATH string into deduplicated, normalized absolute directories. */
export function parsePathEntries(rawPath: string | undefined, homeDir = homedir()): string[] {
  if (!rawPath) return []
  const seen = new Set<string>()
  const entries: string[] = []
  for (const raw of rawPath.split(delimiter)) {
    if (!raw) continue
    const expanded = raw === '~' ? homeDir : raw.startsWith('~/') ? join(homeDir, raw.slice(2)) : raw
    if (!isAbsolute(expanded)) continue
    const normalized = resolve(expanded)
    if (seen.has(normalized)) continue
    seen.add(normalized)
    entries.push(normalized)
  }
  return entries
}

function extractMarkedPath(output: string): string | null {
  const start = output.indexOf(PATH_MARKER)
  if (start === -1) return null
  const valueStart = start + PATH_MARKER.length
  const end = output.indexOf(PATH_MARKER, valueStart)
  if (end === -1) return null
  return output.slice(valueStart, end)
}

function shellPathInvocation(): { shell: string; args: string[] } {
  let detected = ''
  try {
    detected = userInfo().shell ?? ''
  } catch {
    detected = ''
  }
  const preferred = detected || process.env.SHELL || '/bin/zsh'
  const name = basename(preferred)
  if (name === 'fish') {
    return {
      shell: preferred,
      args: ['-ilc', `printf '${PATH_MARKER}%s${PATH_MARKER}' (string join : $PATH)`]
    }
  }
  if (SUPPORTED_POSIX_SHELLS.has(name)) {
    return {
      shell: preferred,
      args: ['-ilc', `printf '${PATH_MARKER}%s${PATH_MARKER}' "$PATH"`]
    }
  }
  return {
    shell: '/bin/zsh',
    args: ['-ilc', `printf '${PATH_MARKER}%s${PATH_MARKER}' "$PATH"`]
  }
}

/**
 * Resolves the user's shell PATH. GUI apps launched from Finder/Dock only
 * inherit a minimal PATH (/usr/bin:/bin:/usr/sbin:/sbin), which misses dirs
 * like ~/.local/bin and /opt/homebrew/bin.
 */
async function resolveUserPath(): Promise<string[]> {
  const { shell, args } = shellPathInvocation()
  const raw = await new Promise<string>((resolvePromise) => {
    let settled = false
    let output = ''
    const child = spawn(shell, args, { stdio: ['ignore', 'pipe', 'ignore'] })
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill('SIGTERM')
      resolvePromise('')
    }, SHELL_PATH_TIMEOUT_MS)

    const finish = (value: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolvePromise(value)
    }

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (output.length >= MAX_SHELL_OUTPUT_CHARS) return
      output += chunk
      const marked = extractMarkedPath(output)
      if (marked !== null) {
        child.kill('SIGTERM')
        finish(marked)
      }
    })
    child.on('error', () => finish(''))
    child.on('close', () => finish(extractMarkedPath(output) ?? ''))
  })

  const shellEntries = parsePathEntries(raw)
  return shellEntries.length > 0 ? shellEntries : parsePathEntries(process.env.PATH)
}

async function safeRealpath(path: string): Promise<string | null> {
  try {
    return await fs.realpath(path)
  } catch {
    return null
  }
}

/** Returns true if `dir` exists and is writable, or if its nearest existing ancestor is. */
export async function isDirWritable(dir: string): Promise<boolean> {
  let current = resolve(dir)
  while (true) {
    try {
      const stat = await fs.stat(current)
      if (!stat.isDirectory()) return false
      await fs.access(current, fsConstants.W_OK | fsConstants.X_OK)
      return true
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT') {
        const parent = dirname(current)
        if (parent === current) return false
        current = parent
        continue
      }
      return false
    }
  }
}

async function writeWrapperDirect(target: string, script: string): Promise<void> {
  const dir = dirname(target)
  await fs.mkdir(dir, { recursive: true })
  const tmp = join(dir, `.${CLI_NAME}.${process.pid}.${Date.now()}.tmp`)
  try {
    await fs.writeFile(tmp, script, { mode: 0o755 })
    await fs.chmod(tmp, 0o755)
    await fs.rename(tmp, target)
  } finally {
    await fs.rm(tmp, { force: true })
  }
}

/** Writes the wrapper via a one-time admin prompt, for when no PATH directory is user-writable. */
async function writeWrapperElevated(target: string, script: string): Promise<void> {
  const tmp = join(app.getPath('temp'), 'crow-cli-wrapper')
  await fs.writeFile(tmp, script, { mode: 0o755 })
  try {
    const shellCmd = `mkdir -p ${shQuote(dirname(target))} && cp ${shQuote(tmp)} ${shQuote(target)} && chmod 755 ${shQuote(target)}`
    const appleScript = `do shell script ${asQuote(shellCmd)} with administrator privileges`
    await execFileAsync('osascript', ['-e', appleScript])
  } finally {
    await fs.rm(tmp, { force: true })
  }
}

async function isDirInPath(dir: string, pathEntries: string[], realCache: Map<string, string | null>): Promise<boolean> {
  const normalized = resolve(dir)
  if (pathEntries.includes(normalized)) return true
  const getReal = async (p: string): Promise<string | null> => {
    if (!realCache.has(p)) realCache.set(p, await safeRealpath(p))
    return realCache.get(p) ?? null
  }
  const dirReal = await getReal(normalized)
  if (!dirReal) return false
  for (const entry of pathEntries) {
    if ((await getReal(entry)) === dirReal) return true
  }
  return false
}

export interface InstallWrapperOptions {
  candidates?: string[]
  fallbackTarget?: string
  isWritable?: (dir: string) => Promise<boolean>
  writeDirect?: (target: string, script: string) => Promise<void>
  writeElevated?: (target: string, script: string) => Promise<void>
}

/**
 * Installs the CLI wrapper to the first preferred user-writable directory on
 * `pathEntries`, falling back to an elevated write to /usr/local/bin/crow.
 */
export async function installWrapper(
  pathEntries: string[],
  makeScript: (target: string) => string,
  options: InstallWrapperOptions = {}
): Promise<string> {
  const candidates = options.candidates ?? candidateCliDirs()
  const fallbackTarget = options.fallbackTarget ?? FALLBACK_CLI_TARGET
  const canWrite = options.isWritable ?? isDirWritable
  const writeDirect = options.writeDirect ?? writeWrapperDirect
  const writeElevated = options.writeElevated ?? writeWrapperElevated
  const realCache = new Map<string, string | null>()

  for (const dir of candidates) {
    if (!(await isDirInPath(dir, pathEntries, realCache))) continue
    if (!(await canWrite(dir))) continue
    const target = join(dir, CLI_NAME)
    try {
      await writeDirect(target, makeScript(target))
      return target
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') continue
      throw err
    }
  }

  await writeElevated(fallbackTarget, makeScript(fallbackTarget))
  return fallbackTarget
}

/** Returns an executable `crow` path appearing earlier on `pathEntries` than `target`, if any. */
export async function findShadowingCli(pathEntries: string[], target: string): Promise<string | null> {
  const targetDir = resolve(dirname(target))
  const targetReal = await safeRealpath(targetDir)
  for (const dir of pathEntries) {
    if (dir === targetDir) return null
    if (targetReal && (await safeRealpath(dir)) === targetReal) return null
    const candidate = join(dir, CLI_NAME)
    try {
      const stat = await fs.stat(candidate)
      if (!stat.isFile()) continue
      await fs.access(candidate, fsConstants.X_OK)
      return candidate
    } catch {
      continue
    }
  }
  return null
}

/** Installs a `crow` command on PATH that runs the bundled CLI. Shows the result in a dialog. */
export async function installCli(): Promise<void> {
  if (process.platform !== 'darwin') {
    dialog.showErrorBox(
      'Not supported yet',
      "Installing the crow CLI command in PATH is currently only supported on macOS."
    )
    return
  }
  if (!app.isPackaged) {
    dialog.showErrorBox('Not available in development', 'Build and run the packaged app to install the crow CLI command.')
    return
  }

  const pathEntries = await resolveUserPath()
  let target: string
  try {
    target = await installWrapper(pathEntries, wrapperScript)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    // osascript's own message when the user cancels the admin prompt.
    if (message.includes('User canceled')) return
    dialog.showErrorBox('Failed to install crow CLI', message)
    return
  }

  const shadow = await findShadowingCli(pathEntries, target)
  const detail = shadow
    ? `Open a new terminal and run \`crow help\` to get started.\n\nNote: Another 'crow' exists earlier on your PATH at ${shadow}.`
    : 'Open a new terminal and run `crow help` to get started.'

  await dialog.showMessageBox({
    type: 'info',
    message: `Installed 'crow' to ${target}`,
    detail
  })
}
