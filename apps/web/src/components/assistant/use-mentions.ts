import {
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type SyntheticEvent,
} from 'react'
import { flushSync } from 'react-dom'
import {
  ASSISTANT_MESSAGE_MAX,
  type AssistantMention,
  type AssistantMentionOption,
} from '@awaitstep/ir'
import { useMentionOptions, type MentionSource } from '../../data/dashboard/assistant-mentions'
import { askAt, mentionText } from '../../lib/assistant/mentions'

/** Where a message has nothing to point to, such as before the first project. */
const NOWHERE: MentionSource = { place: { org: '', project: '', workspace: '' } }

interface MentionsOptions {
  source: MentionSource | null
  value: string
  picked: readonly AssistantMention[]
  onChange: (value: string) => void
  onPick: (mention: AssistantMention) => void
}

/** The list that opens in a message box on an "@" or a "#", and the keys it takes while it is open. */
export function useMentions({ source, value, picked, onChange, onPick }: MentionsOptions) {
  const field = useRef<HTMLTextAreaElement>(null)
  const listId = useId()
  // Null while the box hasn't the keyboard, or something is selected in it.
  const [caret, setCaret] = useState<number | null>(null)
  /** Where Esc closed it: another name opens it again. */
  const [closedAt, setClosedAt] = useState<number | null>(null)
  const [pointed, setPointed] = useState({ search: '', at: 0 })

  const typed = source && caret !== null ? askAt(value, caret, picked) : null
  const ask = typed && typed.start !== closedAt ? typed : null
  const options = useMentionOptions(source ?? NOWHERE, ask)
  const open = ask !== null && options.length > 0
  // Typing on begins at the first row again.
  const searched = ask ? `${ask.start}${ask.search}` : ''
  const at = pointed.search === searched ? Math.min(pointed.at, options.length - 1) : 0

  function handleSelect(event: SyntheticEvent<HTMLTextAreaElement>) {
    const { selectionStart, selectionEnd } = event.currentTarget
    const now = selectionStart === selectionEnd ? selectionStart : null
    setCaret(now)
    if (closedAt !== null && (now === null || now <= closedAt)) setClosedAt(null)
  }

  function handleChange(event: ChangeEvent<HTMLTextAreaElement>) {
    onChange(event.target.value)
    handleSelect(event)
  }

  function handleBlur() {
    setCaret(null)
  }

  function point(index: number) {
    setPointed({ search: searched, at: index })
  }

  function pick({ kind, id, name }: AssistantMentionOption) {
    if (!ask || caret === null) return
    const mention = { kind, id, name }
    const after = value.slice(caret)
    const before = `${value.slice(0, ask.start)}${mentionText(mention)}${/^\s/.test(after) ? '' : ' '}`
    const next = before + after
    if (next.length > ASSISTANT_MESSAGE_MAX) return
    // The caret goes behind the name, which has to be in the box first.
    flushSync(() => {
      onPick(mention)
      onChange(next)
      setCaret(before.length)
    })
    field.current?.focus()
    field.current?.setSelectionRange(before.length, before.length)
  }

  /** True for a key the list took. */
  function takeKey(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (!open || event.nativeEvent.isComposing) return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const step = event.key === 'ArrowDown' ? 1 : options.length - 1
      point((at + step) % options.length)
    } else if (
      (event.key === 'Enter' && !event.shiftKey) ||
      (event.key === 'Tab' && !event.shiftKey)
    ) {
      pick(options[at]!)
    } else if (event.key === 'Escape') {
      setClosedAt(ask.start)
    } else {
      return false
    }
    event.preventDefault()
    return true
  }

  return {
    field,
    listId,
    /** What the list shows; null while it is closed. */
    list: open ? { sign: ask.sign, options, at } : null,
    point,
    pick,
    takeKey,
    handleChange,
    handleSelect,
    handleBlur,
  }
}
