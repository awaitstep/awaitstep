import type { AlertMessage } from '@awaitstep/ir'
import { postJson, UNREADABLE } from './post.js'
import type { ChannelSender } from './types.js'

/** What Slack reads as markup: with these escaped, `<!channel>` or a link in a name is plain text. */
function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Bold ends at a `*` and at a line's end, so a title holds neither. */
const bold = (text: string) => `*${escape(text).replace(/\*/g, '∗')}*`

export function slackText({ title, text, lines, link }: AlertMessage): string {
  return [
    bold(title),
    ...(text ? [escape(text)] : []),
    ...lines.map((line) => `${line.label}: ${escape(line.value)}`),
    ...(link ? [`<${escape(link.url)}|${escape(link.label)}>`] : []),
  ].join('\n')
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
