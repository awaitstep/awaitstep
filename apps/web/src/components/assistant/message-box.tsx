import type { KeyboardEvent, ReactNode, SubmitEvent } from 'react'
import { ArrowUp, Square, type LucideIcon } from 'lucide-react'
import { ASSISTANT_MESSAGE_MAX } from '@awaitstep/ir'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Textarea } from '../ui/textarea'

interface MessageBoxProps {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  /** Set while an answer can be stopped: Stop takes the place of Send. */
  onStop?: () => void
  stopping?: boolean
  /** An answer is on its way: typing goes on, sending waits. */
  busy: boolean
  placeholder: string
  /** For screen readers; "Message" unless the box stands on its own. */
  label?: string
  /** Before the text, in the small box. */
  icon?: LucideIcon
  autoFocus?: boolean
  /** The first screen's: taller, with its button below the text. */
  large?: boolean
  /** What else the message goes with, at the start of the button's row (`large`). */
  choices?: ReactNode
}

/** Where a message is typed. Enter sends it, Shift+Enter starts a new line. */
export function MessageBox({
  value,
  onChange,
  onSend,
  onStop,
  stopping = false,
  busy,
  placeholder,
  label = 'Message',
  icon: Icon,
  autoFocus,
  large = false,
  choices,
}: MessageBoxProps) {
  const ready = !busy && value.trim() !== ''

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (ready) onSend()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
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
      className={cn(
        'flex gap-2 rounded-xl border border-border bg-background focus-within:border-muted-foreground/50',
        large ? 'flex-col p-4' : 'items-end p-2 pl-3.5',
      )}
    >
      {Icon && (
        <Icon className="mb-2 size-4 shrink-0 self-end text-muted-foreground" aria-hidden="true" />
      )}
      <Textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        aria-label={label}
        maxLength={ASSISTANT_MESSAGE_MAX}
        autoFocus={autoFocus}
        rows={1}
        className={cn(
          'field-sizing-content max-h-48 flex-1 rounded-none border-0 p-0 focus-visible:ring-0',
          large ? 'min-h-12 text-base' : 'min-h-0 py-1.5',
        )}
      />
      {choices ? (
        <div className="flex items-center justify-between gap-3">
          <div className="-ml-2 flex min-w-0 items-center gap-1">{choices}</div>
          {button}
        </div>
      ) : (
        button
      )}
    </form>
  )
}
