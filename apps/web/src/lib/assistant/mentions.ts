import {
  ASSISTANT_MENTIONS_MAX,
  type AssistantMention,
  type AssistantMentionOption,
} from '@awaitstep/ir'

/** The most rows a list shows; typing more finds the rest. */
const ROWS_MAX = 50

export type MentionSign = '@' | '#'
type Named = Pick<AssistantMention, 'kind' | 'name'>

/** What stands in the message for something picked. */
export function mentionText({ kind, name }: Named): string {
  return `${kind === 'node' || kind === 'trigger' ? '#' : '@'}${name}`
}

export interface TextPart<T> {
  text: string
  /** What it points to; absent for plain words. */
  mention?: T
}

const inWord = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}_]/u.test(char)

/** A message with the names still as they were picked apart from the rest: one edited by hand is plain words again. */
export function partsOf<T extends Named>(text: string, picked: readonly T[]): TextPart<T>[] {
  if (picked.length === 0) return text ? [{ text }] : []
  // "Load order again" before "Load order".
  const names = picked
    .map((mention) => ({ mention, name: mentionText(mention) }))
    .sort((a, b) => b.name.length - a.name.length)
  const parts: TextPart<T>[] = []
  let plain = 0
  let at = 0
  while (at < text.length) {
    const found =
      (text[at] === '@' || text[at] === '#') && !inWord(text[at - 1])
        ? names.find(({ name }) => text.startsWith(name, at) && !inWord(text[at + name.length]))
        : undefined
    if (!found) {
      at++
      continue
    }
    if (at > plain) parts.push({ text: text.slice(plain, at) })
    parts.push({ text: found.name, mention: found.mention })
    at += found.name.length
    plain = at
  }
  if (plain < text.length) parts.push({ text: text.slice(plain) })
  return parts
}

/** What a message points to, each once. */
export function mentionsIn(text: string, picked: readonly AssistantMention[]): AssistantMention[] {
  const said = new Set(partsOf(text, picked).flatMap((part) => (part.mention ? [part.text] : [])))
  return picked.filter((mention) => said.has(mentionText(mention))).slice(0, ASSISTANT_MENTIONS_MAX)
}

/** A name being typed: its sign, what follows it, and where the sign stands. */
export interface MentionAsk {
  sign: MentionSign
  search: string
  start: number
}

/** The name being typed at the caret; null where there is none, or it was picked already. */
export function askAt(
  text: string,
  caret: number,
  picked: readonly AssistantMention[],
): MentionAsk | null {
  const typed = /(?:^|[\s([{"'“‘])([@#])([^@#\n]{0,60})$/u.exec(text.slice(0, caret))
  if (!typed) return null
  const search = typed[2]!
  // A space after the sign is no name.
  if (/^\s/.test(search)) return null
  const start = caret - search.length - 1
  let at = 0
  for (const part of partsOf(text, picked)) {
    if (at === start && part.mention) return null
    at += part.text.length
  }
  return { sign: typed[1] as MentionSign, search, start }
}

/** Those with what was typed in their name; the names that begin with it first, else in the order given. */
export function searchOptions(
  options: readonly AssistantMentionOption[],
  search: string,
): AssistantMentionOption[] {
  const wanted = search.trim().toLowerCase()
  if (!wanted) return options.slice(0, ROWS_MAX)
  const found = options
    .map((option) => ({ option, at: option.name.toLowerCase().indexOf(wanted) }))
    .filter(({ at }) => at >= 0)
  return [...found.filter(({ at }) => at === 0), ...found.filter(({ at }) => at > 0)]
    .map(({ option }) => option)
    .slice(0, ROWS_MAX)
}

/** The nodes of an open graph to point to: those with code of their own first. */
export function nodeOptions(
  nodes: readonly { id: string; name: string; type: string }[],
  hasTrigger: boolean,
): AssistantMentionOption[] {
  const named = nodes
    .filter(({ name }) => name.trim() !== '')
    .map(({ id, name, type }) => ({ kind: 'node' as const, id, name, type }))
  return [
    ...named.filter(({ type }) => type === 'step'),
    ...(hasTrigger
      ? [{ kind: 'trigger' as const, id: 'trigger', name: 'Trigger', type: 'trigger' }]
      : []),
    ...named.filter(({ type }) => type !== 'step'),
  ]
}
