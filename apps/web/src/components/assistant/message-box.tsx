import type { KeyboardEvent, ReactNode, SubmitEvent } from 'react'
import { ArrowUp, Square } from 'lucide-react'
import { ASSISTANT_MESSAGE_MAX } from '@awaitstep/ir'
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
  autoFocus?: boolean
  /** What else the message goes with, at the start of the button's row. */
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
  autoFocus,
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
      className="flex flex-col gap-2 rounded-xl border border-border bg-background p-3 focus-within:border-muted-foreground/50"
    >
      <Textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        aria-label="Message"
        maxLength={ASSISTANT_MESSAGE_MAX}
        autoFocus={autoFocus}
        rows={1}
        className="field-sizing-content max-h-48 min-h-12 flex-1 rounded-none border-0 p-0 focus-visible:ring-0"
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
