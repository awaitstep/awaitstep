import { KEY_HEADER, SIGNATURE_HEADER, TIMESTAMP_HEADER } from '@awaitstep/sdk'
import { postJson, UNREADABLE } from './post.js'
import type { ChannelSender, OutgoingAlert } from './types.js'

/** Raised when a field changes its meaning or goes; a new one leaves it as it is. */
export const WEBHOOK_VERSION = 1

/** The message in words, and every value on its own, so no receiver has to read our sentences. */
export function webhookBody({ id, event, facts, message, at }: OutgoingAlert): string {
  const { organization, project, workspace, workflow, step, error, runId } = facts
  return JSON.stringify({
    version: WEBHOOK_VERSION,
    id,
    event,
    sentAt: at.toISOString(),
    title: message.title,
    message: [message.text, ...message.lines.map((line) => `${line.label}: ${line.value}`)]
      .filter(Boolean)
      .join('\n'),
    url: facts.url,
    organization,
    project,
    workspace,
    ...(event === 'call.failed' ? { function: workflow } : { workflow }),
    step,
    error,
    runId,
    apiKey: facts.key,
    account: facts.account,
    expiresAt: facts.expiresAt,
    actor: facts.actor,
    actorType: facts.actorType,
    changes: facts.changes,
    changeCount: facts.changeCount,
  })
}

/**
 * The headers a receiver checks a message by, named and signed as a deploy's
 * reports are: an HMAC-SHA256 of the time, the channel, what this is and the
 * body, so none of them can be changed or used for something else.
 */
export async function webhookSignature(
  channelId: string,
  secret: string,
  body: string,
  at: Date,
): Promise<Record<string, string>> {
  const bytes = (text: string) => new TextEncoder().encode(text)
  const key = await crypto.subtle.importKey(
    'raw',
    bytes(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const time = String(at.getTime())
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    bytes(`v1:${time}:${channelId}:notification:${body}`),
  )
  const hex = [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return { [SIGNATURE_HEADER]: hex, [TIMESTAMP_HEADER]: time, [KEY_HEADER]: channelId }
}

export function createWebhookSender(options: { fetch: typeof fetch }): ChannelSender {
  return {
    async send(channel, alert) {
      const { url, headers, signingSecret } = channel.secrets
      if (!url) return UNREADABLE
      const body = webhookBody(alert)
      return postJson({
        fetch: options.fetch,
        url,
        headers: {
          ...headers,
          'x-awaitstep-id': alert.id,
          // A test before the channel is saved has no secret yet.
          ...(signingSecret && (await webhookSignature(channel.id, signingSecret, body, alert.at))),
        },
        body,
        to: channel.target.host || 'The address',
      })
    },
  }
}
