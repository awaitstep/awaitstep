import {
  changesAddress,
  channelProblems,
  type ChannelDetails,
  type ChannelFields,
  type ChannelKind,
  type ChannelProblem,
  type ChannelTarget,
} from '@awaitstep/ir'

// A channel's form while it is typed in, and what it sends. A secret that is
// `null` is the one saved, which this page never sees.

export interface HeaderDraft {
  /** The row's own, so typing in one never moves the focus to another. */
  key: number
  name: string
  value: string | null
  savedAt?: string
  /** Left out while its value is empty: a preset's token, which an open server does not need. */
  optional?: boolean
  placeholder?: string
}

export interface ChannelDraft {
  name: string
  url: string | null
  botToken: string | null
  chatId: string
  topicId: string
  addresses: string[]
  /** An address typed and not yet a chip. */
  addressText: string
  headers: HeaderDraft[]
}

export const NEW_CHANNEL: ChannelDraft = {
  name: '',
  url: '',
  botToken: '',
  chatId: '',
  topicId: '',
  addresses: [],
  addressText: '',
  headers: [],
}

/** Of a channel whose secrets can't be read, only what can be shown is there: the rest is typed again. */
export function savedDraft({ name, target, unreadable }: ChannelDetails): ChannelDraft {
  const secret = unreadable ? '' : null
  return {
    ...NEW_CHANNEL,
    name,
    url: secret,
    botToken: secret,
    chatId: target.chatId ?? '',
    topicId: target.topicId ?? '',
    addresses: target.addresses ?? [],
    headers: (target.headers ?? []).map(({ name, savedAt }, key) => ({
      key,
      name,
      value: secret,
      ...(!unreadable && { savedAt }),
    })),
  }
}

/** Whether a new address is typed, so no saved header value may go to it. */
export function addressChanged(draft: ChannelDraft, saved?: ChannelTarget): boolean {
  return changesAddress(saved, draft.url ?? undefined)
}

function addressesOf({ addresses, addressText }: ChannelDraft): string[] {
  const typed = addressText.trim()
  return typed && !addresses.includes(typed) ? [...addresses, typed] : addresses
}

/** The rows that count: not one still empty. */
export function sentHeaders({ headers }: ChannelDraft): HeaderDraft[] {
  return headers.filter((h) => h.value !== '' || (h.name.trim() !== '' && !h.optional))
}

/** What the form sends for its kind; a secret left as saved is left out. */
export function draftFields(kind: ChannelKind, draft: ChannelDraft): ChannelFields {
  const url = draft.url === null ? {} : { url: draft.url.trim() }
  switch (kind) {
    case 'slack':
    case 'discord':
      return url
    case 'telegram':
      return {
        ...(draft.botToken !== null && { botToken: draft.botToken.trim() }),
        chatId: draft.chatId.trim(),
        topicId: draft.topicId.trim(),
      }
    case 'email':
      return { addresses: addressesOf(draft) }
    case 'webhook':
      return {
        ...url,
        headers: sentHeaders(draft).map(({ name, value }) => ({
          name: name.trim(),
          ...(value !== null && { value }),
        })),
      }
  }
}

/** The fields to send with an edit; undefined when only the name, or nothing, changed. Unreadable ones always go. */
export function changedFields(kind: ChannelKind, draft: ChannelDraft, saved: ChannelDetails) {
  const fields = draftFields(kind, draft)
  if (saved.unreadable) return fields
  const before = draftFields(kind, savedDraft(saved))
  return JSON.stringify(fields) === JSON.stringify(before) ? undefined : fields
}

/** Everything wrong with the form, by field; the server checks again. */
export function draftProblems(
  kind: ChannelKind,
  draft: ChannelDraft,
  saved?: ChannelTarget,
): ChannelProblem[] {
  // Whether plain http will do is the server's to say: it knows which hosts it allows.
  return channelProblems(
    { kind, name: draft.name, ...draftFields(kind, draft) },
    { httpHosts: 'any', saved },
  )
}

/** The rules of a webhook's address that only fill in headers. */
export type WebhookPreset = 'any' | 'ntfy' | 'gotify'

export const PRESETS: Record<
  WebhookPreset,
  { label: string; placeholder: string; headers: Omit<HeaderDraft, 'key'>[] }
> = {
  any: { label: 'Any address', placeholder: 'https://', headers: [] },
  ntfy: {
    label: 'ntfy',
    placeholder: 'https://ntfy.example.com/your-topic',
    headers: [
      { name: 'Authorization', value: '', optional: true, placeholder: 'Value, if it needs one' },
      // ntfy fills these from our message, so it shows words and not JSON.
      { name: 'X-Template', value: 'yes' },
      { name: 'X-Title', value: '{{.title}}' },
      { name: 'X-Message', value: '{{.message}}' },
    ],
  },
  gotify: {
    label: 'Gotify',
    placeholder: 'https://gotify.example.com/message',
    headers: [{ name: 'X-Gotify-Key', value: '', placeholder: 'Your app’s token' }],
  },
}

let lastKey = 1_000

export function newHeader(header: Partial<HeaderDraft> = {}): HeaderDraft {
  return { name: '', value: '', ...header, key: ++lastKey }
}

/** The headers a preset brings, with those typed by hand kept after them. */
export function presetHeaders(preset: WebhookPreset, current: HeaderDraft[]): HeaderDraft[] {
  const names = new Set(
    Object.values(PRESETS).flatMap((p) => p.headers.map((h) => h.name.toLowerCase())),
  )
  const own = current.filter((h) => h.name.trim() && !names.has(h.name.trim().toLowerCase()))
  return [...PRESETS[preset].headers.map((h) => newHeader(h)), ...own]
}
