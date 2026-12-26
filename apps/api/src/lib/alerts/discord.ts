import type { AlertMessage } from '@awaitstep/ir'
import { limited, postJson, UNREADABLE } from './post.js'
import type { ChannelSender } from './types.js'

const MAX_CONTENT = 2_000
/** No preview of what a message links to. */
const SUPPRESS_EMBEDS = 1 << 2

/** Markdown, mentions and addresses in a name read as they were typed. */
function escape(text: string): string {
  return text.replace(/[\\*_~`|<>[\]()#:@-]/g, '\\$&')
}

export function discordText({ title, text, lines, link }: AlertMessage): string {
  const tail = link ? `\n[${escape(link.label)}](<${link.url}>)` : ''
  const body = [
    `**${escape(title)}**`,
    ...(text ? [escape(text)] : []),
    ...lines.map((line) => `${line.label}: ${escape(line.value)}`),
  ].join('\n')
  const room = MAX_CONTENT - tail.length
  // Cut before the link; a backslash left at the end would escape the line break after it.
  const cut = body.length > room ? `${body.slice(0, room - 1).replace(/\\+$/, '')}…` : body
  return cut + tail
}

/** Discord says how long to wait in its answer, in seconds. */
function waitOf(text: string): number | undefined {
  try {
    const seconds = Number((JSON.parse(text) as { retry_after?: unknown }).retry_after)
    return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined
  } catch {
    return undefined
  }
}

export function createDiscordSender(options: { fetch: typeof fetch }): ChannelSender {
  return {
    async send({ secrets }, { message }) {
      if (!secrets.url) return UNREADABLE
      return postJson({
        fetch: options.fetch,
        url: secrets.url,
        to: 'Discord',
        body: JSON.stringify({
          content: discordText(message),
          allowed_mentions: { parse: [] },
          flags: SUPPRESS_EMBEDS,
        }),
        explain: (status, text) => {
          if (status === 404 || status === 401) {
            return {
              ok: false,
              reason: 'Discord doesn’t know this address. Copy it from Discord again.',
            }
          }
          return status === 429 ? limited('Discord', waitOf(text)) : null
        },
      })
    },
  }
}
