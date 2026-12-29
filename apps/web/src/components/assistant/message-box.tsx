import {
  useEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type SubmitEvent,
  type UIEvent,
} from 'react'
import { ArrowUp, Square } from 'lucide-react'
import { ASSISTANT_MESSAGE_MAX, type AssistantMention } from '@awaitstep/ir'
import type { MentionSource } from '../../data/dashboard/assistant-mentions'
import { mentionsIn } from '../../lib/assistant/mentions'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Textarea } from '../ui/textarea'
import { MentionList, optionId } from './mention-list'
import { MentionText } from './mention-text'
import { useMentions } from './use-mentions'

/** The same for the box and for the coloured text under it, or the letters part. */
const TEXT_CLASS = 'min-h-12 max-h-48 p-0 text-sm [overflow-wrap:anywhere]'

interface MessageBoxProps {
  value: string
  onChange: (value: string) => void
  /** What was picked for its "@" and "#" names. */
  picked: readonly AssistantMention[]
  onPick: (mention: AssistantMention) => void
  /** What it can point to; null where there is nothing yet. */
  mentions: MentionSource | null
  /** Above the text: what it is about. */
  about?: ReactNode
  /** The box takes the keyboard each time this changes to another number but 0. */
  focusOn?: number
  onSend: () => void
  /** Set while an answer can be stopped: Stop takes the place of Send. */
  onStop?: () => void
  stopping?: boolean
  /** An answer is on its way: typing goes on, sending waits. */
  busy: boolean
  placeholder: string
  autoFocus?: boolean
  /** What else the message goes with, at the start of the button's row. */
  choices?: ReactNode
  /** Before the button, at the end of its row. */
  aside?: ReactNode
}

/** Where a message is typed. Enter sends it, Shift+Enter starts a new line. */
export function MessageBox({
  value,
  onChange,
  picked,
  onPick,
  mentions,
  about,
  focusOn = 0,
  onSend,
  onStop,
  stopping = false,
  busy,
  placeholder,
  autoFocus,
  choices,
  aside,
}: MessageBoxProps) {
  const ready = !busy && value.trim() !== ''
  const { field, listId, list, ...mentioning } = useMentions({
    source: mentions,
    value,
    picked,
    onChange,
    onPick,
  })
  const underneath = useRef<HTMLDivElement>(null)
  const coloured = mentionsIn(value, picked).length > 0

  useEffect(() => {
    if (focusOn) field.current?.focus()
  }, [focusOn, field])

  // The coloured text moves with what is typed over it.
  function handleScroll(event: UIEvent<HTMLTextAreaElement>) {
    if (underneath.current) underneath.current.scrollTop = event.currentTarget.scrollTop
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (ready) onSend()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (mentioning.takeKey(event)) return
    // Enter also ends a word being composed (Japanese, Chinese): that is not a send.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    if (ready) onSend()
  }

  const button = onStop ? (
    <Button
      type="button"
      size="icon"
      onClick={onStop}
      loading={stopping}
      aria-label="Stop"
      title="Stop"
      className="size-8 shrink-0 self-end rounded-full bg-foreground text-background hover:bg-foreground/90 [&_svg]:size-3"
    >
      {!stopping && <Square fill="currentColor" aria-hidden="true" />}
    </Button>
  ) : (
    <Button
      type="submit"
      size="icon"
      variant={ready ? 'default' : 'secondary'}
      disabled={!ready}
      aria-label="Send"
      title="Send"
      className="size-8 shrink-0 self-end rounded-full"
    >
      <ArrowUp aria-hidden="true" />
    </Button>
  )

  return (
    <form
      onSubmit={handleSubmit}
      className="relative flex flex-col gap-2 rounded-xl border border-border bg-background p-3 focus-within:border-muted-foreground/50"
    >
      {list && (
        <MentionList {...list} id={listId} onPoint={mentioning.point} onPick={mentioning.pick} />
      )}
      {about}
      <div className="relative">
        {coloured && (
          <div
            ref={underneath}
            aria-hidden="true"
            className={cn(
              TEXT_CLASS,
              'pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap text-foreground',
            )}
          >
            <MentionText text={value} mentions={picked} />
            {/* A new line at the end takes room only once something follows it. */}
            {'\u200b'}
          </div>
        )}
        <Textarea
          ref={field}
          value={value}
          onChange={mentioning.handleChange}
          onKeyDown={handleKeyDown}
          onSelect={mentioning.handleSelect}
          onBlur={mentioning.handleBlur}
          onScroll={handleScroll}
          placeholder={placeholder}
          aria-label="Message"
          aria-autocomplete={mentions ? 'list' : undefined}
          aria-controls={list ? listId : undefined}
          aria-activedescendant={list ? optionId(listId, list.at) : undefined}
          maxLength={ASSISTANT_MESSAGE_MAX}
          autoFocus={autoFocus}
          rows={1}
          className={cn(
            TEXT_CLASS,
            'relative field-sizing-content rounded-none border-0 [scrollbar-width:none] focus-visible:ring-0',
            coloured && 'text-transparent caret-foreground selection:bg-primary-ink/30',
          )}
        />
      </div>
      {choices || aside ? (
        <div className="flex items-center gap-3">
          <div className="-ml-2 flex min-w-0 flex-1 items-center gap-1">{choices}</div>
          <div className="flex shrink-0 items-center gap-1">
            {aside}
            {button}
          </div>
        </div>
      ) : (
        button
      )}
    </form>
  )
}
