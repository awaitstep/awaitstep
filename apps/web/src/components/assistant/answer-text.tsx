import { useMemo } from 'react'
import { answerBlocks, type AnswerSpan } from '../../lib/assistant/answer-blocks'

function Spans({ spans }: { spans: AnswerSpan[] }) {
  return spans.map((span, i) => {
    if (span.mark === 'code') {
      return (
        <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
          {span.text}
        </code>
      )
    }
    if (span.mark === 'bold') {
      return (
        <strong key={i} className="font-semibold">
          {span.text}
        </strong>
      )
    }
    return span.text
  })
}

/** What the Assistant wrote. */
export function AnswerText({ text }: { text: string }) {
  const blocks = useMemo(() => answerBlocks(text), [text])
  return (
    <div className="flex flex-col gap-3 text-sm leading-relaxed [overflow-wrap:anywhere]">
      {blocks.map((block, i) => {
        if (block.type === 'code') {
          return (
            <pre
              key={i}
              className="overflow-x-auto rounded-md border border-border bg-editor p-3 font-mono text-xs"
            >
              {block.text}
            </pre>
          )
        }
        if (block.type === 'list') {
          const List = block.ordered ? 'ol' : 'ul'
          return (
            <List
              key={i}
              className={`flex flex-col gap-1 pl-5 ${block.ordered ? 'list-decimal' : 'list-disc'}`}
            >
              {block.items.map((spans, n) => (
                <li key={n}>
                  <Spans spans={spans} />
                </li>
              ))}
            </List>
          )
        }
        return (
          <p key={i} className="whitespace-pre-wrap">
            <Spans spans={block.spans} />
          </p>
        )
      })}
    </div>
  )
}
