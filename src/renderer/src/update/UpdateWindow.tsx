import { useEffect, useMemo, useState } from 'react'
import type { ReleaseNote, UpdateState } from '@shared/types'
import appIcon from '@/assets/app-icon.png'
import { Button } from '@/components/ui/button'
import { noteElements } from './noteElements'

type Available = Extract<UpdateState, { version: string }>

const close = (): void => void window.updateApi.close()

/** The whole of the update window; see src/main/updateWindow.ts. */
export function UpdateWindow(): React.JSX.Element | null {
  const [state, setState] = useState<UpdateState | null>(null)
  const [installed, setInstalled] = useState('')

  useEffect(() => {
    let heard = false
    const unsubscribe = window.updateApi.onState((next) => {
      heard = true
      setState(next)
    })
    void window.updateApi.get().then((now) => {
      setInstalled(now.installed)
      if (!heard) setState(now.state)
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  if (!state) return null

  return (
    <div className="flex h-full gap-4 bg-window p-5 text-sm">
      <img src={appIcon} alt="" draggable={false} className="size-14 shrink-0 rounded-[22%]" />
      {'version' in state ? (
        <AvailableUpdate state={state} installed={installed} />
      ) : (
        <Status state={state} installed={installed} />
      )}
    </div>
  )
}

/** Checking, up to date, or failed: a line or two and a button. */
function Status({
  state,
  installed
}: {
  state: Exclude<UpdateState, Available>
  installed: string
}): React.JSX.Element {
  const busy = state.phase === 'checking'
  const failed = state.phase === 'error'
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <h1 className="font-semibold">
        {busy ? 'Checking for updates…' : failed ? 'Couldn’t update Crow' : 'You’re up to date'}
      </h1>
      {busy ? (
        <ProgressBar label="Checking for updates" />
      ) : (
        <p className="min-h-0 overflow-y-auto text-xs break-words text-muted-foreground select-text">
          {failed ? state.message : `Crow ${installed} is the latest version.`}
        </p>
      )}
      <div className="mt-auto flex justify-end gap-2 pt-2">
        {failed && (
          <Button size="sm" variant="outline" onClick={() => void window.updateApi.retry()}>
            Try Again
          </Button>
        )}
        <Button size="sm" variant={busy ? 'outline' : 'default'} autoFocus onClick={close}>
          {busy ? 'Cancel' : 'OK'}
        </Button>
      </div>
    </div>
  )
}

function AvailableUpdate({
  state,
  installed
}: {
  state: Available
  installed: string
}): React.JSX.Element {
  const { phase, version, notes } = state
  const ready = phase === 'ready'
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h1 className="font-semibold">
          {phase === 'downloading'
            ? 'A new version of Crow is available'
            : `Crow ${version} is ready to install`}
        </h1>
        <p className="text-xs text-muted-foreground">
          {phase === 'downloading'
            ? `Crow ${version} is downloading. You have ${installed}.`
            : `You have ${installed}. Crow will save your documents and reopen.`}
        </p>
      </div>

      <ReleaseNotes notes={notes} />

      {phase === 'downloading' && (
        <ProgressBar label="Downloading the update" percent={state.percent} />
      )}

      <div className="flex shrink-0 items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          disabled={!ready}
          className="-ml-2.5"
          onClick={() => void window.updateApi.skip()}
        >
          Skip This Version
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={phase === 'installing'}
          className="ml-auto"
          onClick={close}
        >
          Later
        </Button>
        <Button size="sm" disabled={!ready} onClick={() => void window.updateApi.install()}>
          {phase === 'installing' ? 'Installing…' : 'Install and Relaunch'}
        </Button>
      </div>
    </div>
  )
}

function ReleaseNotes({ notes }: { notes: ReleaseNote[] }): React.JSX.Element {
  // Parsed into a document that's never shown: nothing in it loads or runs.
  const parsed = useMemo(
    () =>
      notes.map(({ version, html }) => ({
        version,
        content: noteElements(new DOMParser().parseFromString(html, 'text/html').body.childNodes)
      })),
    [notes]
  )
  return (
    <div
      tabIndex={0}
      aria-label="Release notes"
      className="min-h-0 flex-1 overflow-y-auto rounded-md border border-input bg-control px-4 py-3 outline-none select-text focus-visible:border-ring dark:bg-black/15"
    >
      {parsed.length === 0 && (
        <p className="text-xs text-muted-foreground">No release notes for this version.</p>
      )}
      {parsed.map(({ version, content }) => (
        <section key={version} className="not-first:mt-5">
          <h2 className="mb-1.5 text-sm font-semibold">{version}</h2>
          <div className="release-notes text-sm leading-relaxed">{content}</div>
        </section>
      ))}
    </div>
  )
}

/** Without a percentage, it only says that something is going on. */
function ProgressBar({ label, percent }: { label: string; percent?: number }): React.JSX.Element {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent === undefined ? undefined : Math.round(percent)}
      className="mt-1 h-1.5 shrink-0 overflow-hidden rounded-full bg-foreground/10"
    >
      <div
        className={
          percent === undefined
            ? 'h-full w-full animate-pulse rounded-full bg-primary/60'
            : 'h-full rounded-full bg-primary transition-[width] duration-300'
        }
        style={percent === undefined ? undefined : { width: `${percent}%` }}
      />
    </div>
  )
}
