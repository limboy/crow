import { memo } from 'react'
import Markdown, { type Components, type Options } from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'

const plugins: Options['remarkPlugins'] = [
  // One tilde is left alone: "~5 to ~10" is an estimate, not struck out.
  [remarkGfm, { singleTilde: false }],
  // Most text isn't written as Markdown, and its line breaks are meant.
  remarkBreaks
]

const components: Components = {
  // A new window is what the main process turns into the user's browser. A
  // link that only means something next to the text's source has nowhere to go.
  a: ({ href, title, children }) =>
    /^(https?|mailto):/i.test(href ?? '') ? (
      <a href={href} title={title} target="_blank" rel="noreferrer">
        {children}
      </a>
    ) : (
      <>{children}</>
    ),
  // Scrolls by itself when it's wider than the panel.
  table: ({ children }) => (
    <div className="overflow-x-auto">
      <table>{children}</table>
    </div>
  )
}

/** A text value read as Markdown. HTML in it is shown as it was typed, never
 *  rendered: a document can come from anyone. */
export const MarkdownText = memo(function MarkdownText({
  text
}: {
  text: string
}): React.JSX.Element {
  return (
    <div className="markdown break-words text-base leading-relaxed select-text">
      <Markdown remarkPlugins={plugins} components={components}>
        {text}
      </Markdown>
    </div>
  )
})
