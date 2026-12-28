import { useEffect, useRef, type MouseEvent } from 'react'
import type { AssistantMentionOption, NodeRegistry } from '@awaitstep/ir'
import { useNodeRegistry } from '../../contexts/node-registry-context'
import type { MentionSign } from '../../lib/assistant/mentions'
import { cn } from '../../lib/utils'

const KINDS = { workflow: 'Workflow', function: 'Function', module: 'Module' } as const

/** What the row says it is; nothing for the trigger, whose name says it. */
function kindWord({ kind, type }: AssistantMentionOption, registry: NodeRegistry): string {
  if (kind === 'trigger') return ''
  if (kind !== 'node') return KINDS[kind]
  return registry.get(type ?? '')?.name ?? ''
}

export const optionId = (listId: string, index: number) => `${listId}-${index}`

interface MentionListProps {
  id: string
  sign: MentionSign
  options: readonly AssistantMentionOption[]
  /** The row Enter picks. */
  at: number
  onPoint: (index: number) => void
  onPick: (option: AssistantMentionOption) => void
}

/** What a name being typed can be, over the message box, which keeps the keyboard. */
export function MentionList({ id, sign, options, at, onPoint, onPick }: MentionListProps) {
  const { registry } = useNodeRegistry()
  const list = useRef<HTMLUListElement>(null)

  // The arrows go past what is in view.
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: 'nearest' })
  }, [at])

  return (
    <ul
      ref={list}
      id={id}
      role="listbox"
      aria-label={sign === '#' ? 'Nodes' : 'Workflows, functions and modules'}
      className="absolute inset-x-0 bottom-full z-10 mb-2 max-h-[270px] overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-xl"
    >
      {options.map((option, index) => (
        <MentionRow
          key={`${option.kind}:${option.id}`}
          id={optionId(id, index)}
          option={option}
          word={kindWord(option, registry)}
          selected={index === at}
          onPoint={() => onPoint(index)}
          onPick={onPick}
        />
      ))}
    </ul>
  )
}

function MentionRow({
  id,
  option,
  word,
  selected,
  onPoint,
  onPick,
}: {
  id: string
  option: AssistantMentionOption
  word: string
  selected: boolean
  onPoint: () => void
  onPick: (option: AssistantMentionOption) => void
}) {
  // A press must not take the keyboard from the message.
  function handleMouseDown(event: MouseEvent) {
    event.preventDefault()
  }

  function handleClick() {
    onPick(option)
  }

  return (
    <li
      id={id}
      role="option"
      aria-selected={selected}
      onMouseDown={handleMouseDown}
      onMouseMove={selected ? undefined : onPoint}
      onClick={handleClick}
      className={cn(
        'flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm text-foreground',
        selected && 'bg-muted',
      )}
    >
      <span className="min-w-0 flex-1 truncate">{option.name}</span>
      {word && <span className="shrink-0 text-xs text-muted-foreground">{word}</span>}
    </li>
  )
}
