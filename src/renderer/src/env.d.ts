/// <reference types="vite/client" />
import type { Api, UpdateApi } from '@shared/types'

declare global {
  interface Window {
    api: Api
    /** Only in the update window, which has no `api`. */
    updateApi: UpdateApi
    /** Dev-only: force the update icon to show, to preview its styling. `null` clears it. */
    __triggerUpdatePreview?: (version: string | null) => void
  }
}

export {}
