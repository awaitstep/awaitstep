import type { AlertMessage } from '@awaitstep/ir'
import { postJson, UNREADABLE } from './post.js'
import type { ChannelSender } from './types.js'

/** What Slack reads as markup: with these escaped, `<!channel>` or a link in a name is plain text. */
function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Slack refuses a section longer than this, and escaping makes a text longer. */
const MAX_SECTION = 3_000
const MAX_TITLE = 1_000

/** Escaped text cut to fit, never inside an `&amp;`. */
function cut(escaped: string, max: number): string {
  return escaped.length > max ? `${escaped.slice(0, max - 1).replace(/&[a-z]*$/, '')}…` : escaped
}

/** Bold ends at a `*` and at a line's end, so a title holds neither. */
const bold = (text: string) => `*${cut(escape(text).replace(/\*/g, '∗'), MAX_TITLE)}*`

export function slackText({ title, text, lines, link }: AlertMessage): string {
  const tail = link ? `\n<${escape(link.url)}|${escape(link.label)}>` : ''
  const body = [
    bold(title),
    ...(text ? [escape(text)] : []),
    ...lines.map((line) => `${line.label}: ${escape(line.value)}`),
  ].join('\n')
  return cut(body, MAX_SECTION - tail.length) + tail
}

export function createSlackSender(options: { fetch: typeof fetch }): ChannelSender {
  return {
    async send({ secrets }, { message }) {
      if (!secrets.url) return UNREADABLE
      return postJson({
        fetch: options.fetch,
        url: secrets.url,
        to: 'Slack',
        body: JSON.stringify({
          // What a phone's notification shows.
          text: escape(message.title),
          // `verbatim`: Slack turns no address or @name in it into a link.
          blocks: [
            { type: 'section', text: { type: 'mrkdwn', text: slackText(message), verbatim: true } },
          ],
          unfurl_links: false,
          unfurl_media: false,
        }),
        explain: (status) => {
          if (status === 404) {
            return {
              ok: false,
              reason: 'Slack doesn’t know this address. Copy it from Slack again.',
            }
          }
          if (status === 410) return { ok: false, reason: 'This Slack channel is archived.' }
          return null
        },
      })
    },
  }
}
