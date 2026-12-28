import type { AssistantMention } from '@awaitstep/ir'
import { partsOf } from '../../lib/assistant/mentions'

/** A message with what it points to in colour. No room is added around a name: over the box each letter has its place. */
export function MentionText({
  text,
  mentions,
}: {
  text: string
  mentions: readonly Pick<AssistantMention, 'kind' | 'name'>[]
}) {
  return partsOf(text, mentions).map((part, i) =>
    part.mention ? (
      <span key={i} className="rounded-[3px] bg-primary-ink/10 text-primary-ink">
        {part.text}
      </span>
    ) : (
      <span key={i}>{part.text}</span>
    ),
  )
}
