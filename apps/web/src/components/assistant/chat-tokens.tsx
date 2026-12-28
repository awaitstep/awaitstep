import type { AssistantChatTokens } from '@awaitstep/ir'
import { exactTokens, shortTokens } from '../../lib/assistant/tokens'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'

/** What the chat has used so far, beside its send button. */
export function ChatTokens({ tokens: { input, cached, output } }: { tokens: AssistantChatTokens }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          title="Tokens used in this chat"
          className="shrink-0 px-2 font-normal text-muted-foreground"
        >
          {shortTokens(input + output)} tokens
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        aria-label="Tokens in this chat"
        className="w-[220px] gap-2.5 px-4 py-3.5 text-xs"
      >
        <p className="font-medium text-foreground">Tokens in this chat</p>
        <dl className="flex flex-col gap-2">
          <TokenLine label="Input" count={input} />
          {cached !== null && <TokenLine label="Cached input" count={cached} indented />}
          <TokenLine label="Output" count={output} />
        </dl>
      </PopoverContent>
    </Popover>
  )
}

interface TokenLineProps {
  label: string
  count: number
  /** Part of the line above it. */
  indented?: boolean
}

function TokenLine({ label, count, indented = false }: TokenLineProps) {
  return (
    <div className={cn('flex justify-between gap-6', indented && 'pl-3')}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums text-foreground">{exactTokens(count)}</dd>
    </div>
  )
}
