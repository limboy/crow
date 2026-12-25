import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Whether a key press is Enter meant for the app. While an input method is
 *  composing (Pinyin, Kana, …) Enter picks the text being typed, and has to be
 *  left to it rather than submit half a word. */
export function isSubmitKey(event: React.KeyboardEvent): boolean {
  return event.key === 'Enter' && !event.nativeEvent.isComposing
}

/** Opens a card that has focus with Enter or Space, as a button would. Keys
 *  pressed on something inside it, such as a link, are left alone. */
export function openOnKey(open: () => void): (event: React.KeyboardEvent) => void {
  return (event) => {
    if (event.target !== event.currentTarget) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    open()
  }
}

/** True while focus is somewhere the browser has its own editing behaviour —
 *  a cell being typed into, a rename field — where ⌘Z, ⌘C and ⌘V belong to the
 *  text, not to the grid or the project's edit history. */
export function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true
  return target instanceof HTMLInputElement && !['button', 'checkbox', 'radio'].includes(target.type)
}
