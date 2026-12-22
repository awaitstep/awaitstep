import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDownToLine, Eraser, Search } from 'lucide-react'
import {
  countStderr,
  filterLogLines,
  formatLogTime,
  type LogStreamFilter,
} from '../../lib/ide/session-log'
import { logTokens, lineHead, type LogTokenKind } from '../../lib/ide/log-tokens'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { useTestSessionStore, type SessionLogLine } from '../../stores/test-session-store'
import { PANE_HEADER } from './session-bars'

const NEAR_BOTTOM_PX = 40

interface OutputPanelProps {
  sessionId: string | null
  lines: SessionLogLine[]
  clearedBefore: number
  /** Last in the header: the narrow dock's button to the Instance pane. */
  headerAction?: ReactNode
}

/**
 * Worker output, oldest first, with a time on every line. Follows the tail
 * until it is scrolled up, so the next line does not move what is being read;
 * scrolling back down, or pressing Latest, follows it again.
 *
 * The "at bottom" test is taken from the scroll event rather than measured
 * after a render: by then the new rows are already in the DOM, which makes
 * any batch of more than a line or two look like the reader had scrolled away.
 */
export function OutputPanel({ sessionId, lines, clearedBefore, headerAction }: OutputPanelProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [follow, setFollow] = useState(true)
  const [stream, setStream] = useState<LogStreamFilter>('all')
  const [text, setText] = useState('')

  const shown = filterLogLines(lines, { clearedBefore, stream: 'all', text: '' })
  const stderrCount = countStderr(shown)
  const visible = filterLogLines(shown, { clearedBefore: 0, stream, text })

  function handleScroll() {
    const container = containerRef.current
    if (!container) return
    setFollow(
      container.scrollHeight - container.scrollTop - container.clientHeight < NEAR_BOTTOM_PX,
    )
  }

  // The log's own scroll position, never scrollIntoView: that scrolls every
  // ancestor too, and the dock's header and payload editor would slide out of
  // view while someone types.
  function scrollToEnd() {
    const container = containerRef.current
    if (container) container.scrollTop = container.scrollHeight
  }

  function handleFollow() {
    setFollow(true)
    scrollToEnd()
  }

  function handleClear() {
    if (sessionId) useTestSessionStore.getState().clearView(sessionId)
  }

  function handleText(event: React.ChangeEvent<HTMLInputElement>) {
    setText(event.target.value)
  }

  function handleStderr() {
    setStream((shown) => (shown === 'stderr' ? 'all' : 'stderr'))
  }

  // The newest line's id rather than the count: once the buffer is full the
  // count stops changing while lines keep arriving.
  const newestId = visible.at(-1)?.id
  useLayoutEffect(() => {
    if (follow) scrollToEnd()
  }, [newestId, follow])

  const empty =
    shown.length === 0
      ? 'Output appears here while a test session runs.'
      : visible.length === 0
        ? 'No lines match.'
        : null

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={PANE_HEADER}>
        <span className="mr-1 shrink-0 text-2xs font-medium text-foreground">Output</span>
        <label className="relative min-w-24 flex-1">
          <Search
            aria-hidden="true"
            className="absolute left-2 top-2 h-3 w-3 text-muted-foreground"
          />
          <Input
            type="text"
            value={text}
            onChange={handleText}
            placeholder="Filter output"
            aria-label="Filter output"
            spellCheck={false}
            className="h-7 border-transparent bg-muted/40 py-0 pl-7 pr-2 text-2xs"
          />
        </label>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={handleStderr}
          aria-pressed={stream === 'stderr'}
          title="Only what was written to stderr"
          className={cn(
            'h-7 shrink-0 px-2 text-2xs',
            stream === 'stderr' ? 'bg-muted text-foreground' : 'text-muted-foreground',
          )}
        >
          stderr
          <span className={cn('tabular-nums', stderrCount > 0 && 'text-status-error')}>
            {stderrCount}
          </span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={handleClear}
          disabled={shown.length === 0}
          title="Clears this view. The session keeps logging."
          className="h-7 shrink-0 px-2 text-2xs text-muted-foreground"
        >
          <Eraser className="h-3 w-3" />
          Clear
        </Button>
        {headerAction}
      </div>
      <div className="relative min-h-0 flex-1">
        <div
          ref={containerRef}
          onScroll={handleScroll}
          role="log"
          aria-label="Test session output"
          className="h-full overflow-auto bg-editor p-3 font-mono text-xs"
        >
          {empty ? (
            <p className="font-sans text-2xs text-muted-foreground">{empty}</p>
          ) : (
            visible.map((line) => <LogRow key={line.id} line={line} />)
          )}
        </div>
        {!follow && !empty && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleFollow}
            title="Go to the newest line and keep following"
            className="absolute bottom-3 right-4 h-7 gap-1.5 bg-card px-2.5 text-2xs shadow-lg"
          >
            <ArrowDownToLine className="h-3 w-3" />
            Latest
          </Button>
        )}
      </div>
    </div>
  )
}

const TOKEN_CLASS: Record<LogTokenKind, string | undefined> = {
  plain: undefined,
  key: 'text-status-info',
  string: 'text-status-success',
  number: 'text-status-warning',
  keyword: 'text-primary-ink',
  punctuation: 'text-muted-foreground',
}

/** Memoised: a session's lines never change, and every new line re-renders the list. */
const LogRow = memo(function LogRow({ line }: { line: SessionLogLine }) {
  const failed = line.stream === 'stderr'
  const head = lineHead(line.text)
  const body = head ? head.rest : line.text
  return (
    <div className={cn('flex gap-2', failed ? 'text-status-error' : 'text-foreground')}>
      <time className="shrink-0 tabular-nums text-muted-foreground">
        {formatLogTime(line.timestamp)}
      </time>
      <span className="min-w-0 whitespace-pre-wrap break-words">
        {head && (
          <span
            className={cn(
              'font-semibold',
              !failed && head.tone === 'success' && 'text-status-success',
            )}
          >
            {head.label}
          </span>
        )}
        {/* An error stays one colour: red is what it says. */}
        {failed
          ? body
          : logTokens(body).map((token, index) => (
              <span key={index} className={TOKEN_CLASS[token.kind]}>
                {token.text}
              </span>
            ))}
      </span>
    </div>
  )
})
