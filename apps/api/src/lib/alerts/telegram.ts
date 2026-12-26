import type { AlertMessage } from '@awaitstep/ir'
import { limited, postJson, UNREADABLE } from './post.js'
import type { ChannelSender } from './types.js'

const MAX_TEXT = 4_096

interface Entity {
  type: 'bold' | 'text_link'
  offset: number
  length: number
  url?: string
}

/**
 * Plain text, with what is bold and what is a link said beside it: nothing in
 * a name is ever read as markup. Offsets count UTF-16 units, as a string does.
 */
export function telegramText({ title, text, lines, link }: AlertMessage): {
  text: string
  entities: Entity[]
} {
  const tail = link ? `\n${link.label}` : ''
  const body = [
    title,
    ...(text ? [text] : []),
    ...lines.map((line) => `${line.label}: ${line.value}`),
  ].join('\n')
  const cut = body.slice(0, MAX_TEXT - tail.length)
  return {
    text: cut + tail,
    entities: [
      { type: 'bold', offset: 0, length: Math.min(title.length, cut.length) },
      ...(link
        ? [
            {
              type: 'text_link' as const,
              offset: cut.length + 1,
              length: link.label.length,
              url: link.url,
            },
          ]
        : []),
    ],
  }
}

function answer(text: string): { wait?: number; description: string } {
  try {
    const read = JSON.parse(text) as {
      description?: unknown
      parameters?: { retry_after?: unknown }
    }
    const seconds = Number(read.parameters?.retry_after)
    return {
      description: String(read.description ?? ''),
      ...(Number.isFinite(seconds) && { wait: seconds * 1000 }),
    }
  } catch {
    return { description: '' }
  }
}

export function createTelegramSender(options: { fetch: typeof fetch }): ChannelSender {
  return {
    async send({ target, secrets }, { message }) {
      if (!secrets.botToken || !target.chatId) return UNREADABLE
      return postJson({
        fetch: options.fetch,
        // The token is part of the address, so the address goes nowhere else.
        url: `https://api.telegram.org/bot${secrets.botToken}/sendMessage`,
        to: 'Telegram',
        body: JSON.stringify({
          chat_id: target.chatId,
          ...(target.topicId && { message_thread_id: Number(target.topicId) }),
          ...telegramText(message),
          link_preview_options: { is_disabled: true },
        }),
        explain: (status, text) => {
          if (status === 401 || status === 404) {
            return { ok: false, reason: 'Telegram doesn’t accept this bot token.' }
          }
          if (status === 403) return { ok: false, reason: 'The bot can’t write in this chat.' }
          const { wait, description } = answer(text)
          if (status === 429) return limited('Telegram', wait)
          if (status !== 400) return null
          // Read to choose our own sentence; what Telegram wrote is not repeated.
          if (/chat not found/i.test(description)) {
            return { ok: false, reason: 'Telegram can’t find this chat. Add the bot to it first.' }
          }
          return /thread not found/i.test(description)
            ? { ok: false, reason: 'Telegram can’t find this topic.' }
            : null
        },
      })
    },
  }
}
