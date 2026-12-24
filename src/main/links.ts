import { extname } from 'path'

const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

/** Whether a link found in a document may be handed to the OS. A document can
 *  come from anyone, and other schemes reach further than a browser does:
 *  `file:` launches apps, and custom ones drive whatever registered them. */
export function isSafeLink(url: string): boolean {
  try {
    return LINK_PROTOCOLS.has(new URL(url).protocol)
  } catch {
    return false
  }
}

/** Types that opening runs, installs, or follows somewhere else — as opposed
 *  to showing them. */
const RUNNABLE = new Set(
  (
    // macOS
    'app command tool terminal scpt scptd applescript workflow action pkg mpkg dmg ' +
    'mobileconfig prefpane osax jnlp inetloc fileloc webloc ' +
    // Windows
    'exe com scr msi msix appx bat cmd ps1 vbs vbe js jse wsf wsh hta cpl reg lnk url ' +
    'application gadget msc iso ' +
    // Linux and everywhere
    'desktop appimage deb rpm run sh bash zsh csh ksh fish py pyw rb pl php jar'
  ).split(' ')
)

/** `mode` is the file's permissions: with no extension to go by, being
 *  executable is what makes the OS run a file. */
export function mayRunCode(path: string, mode: number): boolean {
  const type = extname(path).slice(1).toLowerCase()
  return RUNNABLE.has(type) || (type === '' && (mode & 0o111) !== 0)
}
