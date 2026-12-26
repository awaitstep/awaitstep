import type { AppEmails } from '../../types.js'
import { createDiscordSender } from './discord.js'
import { createEmailSender } from './email.js'
import { createSlackSender } from './slack.js'
import { createTelegramSender } from './telegram.js'
import type { ChannelSenders } from './types.js'
import { createWebhookSender } from './webhook.js'

export interface ChannelSenderOptions {
  /** What chat services and webhooks are reached with: an entry's own refuses private addresses. */
  fetch?: typeof fetch
  /** Email channels exist where this has an email service. */
  emails?: AppEmails
  /** Replaces a kind's sender; `undefined` takes the kind away. */
  overrides?: ChannelSenders
}

/** A sender per kind of channel. */
export function createChannelSenders(options: ChannelSenderOptions = {}): ChannelSenders {
  // Not the bare global: Workers refuse a fetch called as another object's method.
  const http = { fetch: options.fetch ?? ((input, init) => fetch(input, init)) } satisfies {
    fetch: typeof fetch
  }
  const sendEach = options.emails?.sendRenderedEach
  return {
    slack: createSlackSender(http),
    discord: createDiscordSender(http),
    telegram: createTelegramSender(http),
    ...(sendEach && { email: createEmailSender(sendEach) }),
    webhook: createWebhookSender(http),
    ...options.overrides,
  }
}
