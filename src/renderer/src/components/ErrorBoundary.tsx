import { Component, type ErrorInfo, type ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * Contains a crash while rendering to the part of the window it happened in —
 * a value a view can't make sense of, say — instead of leaving the whole
 * window blank. Edits are safe either way: they're held outside React, and
 * saving goes on. Give it a `key` to start afresh when what it shows changes.
 */
export class ErrorBoundary extends Component<
  { children: ReactNode; message: string },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[ErrorBoundary]', error, info.componentStack)
  }

  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div
        role="alert"
        className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <TriangleAlert className="size-8 text-muted-foreground/50" />
        <div>
          <p className="text-sm font-medium">{this.props.message}</p>
          <p className="mt-1 max-w-md text-sm break-words text-muted-foreground">{error.message}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => this.setState({ error: null })}>
          Try again
        </Button>
      </div>
    )
  }
}
