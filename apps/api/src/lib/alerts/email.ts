import { renderAlertEmail } from '@awaitstep/email'
import { INSTANCE_ALERT } from '@awaitstep/ir'
import type { AppEmails } from '../../types.js'
import { SEND_TIMEOUT_MS, UNREADABLE } from './post.js'
import type { ChannelSender, OutgoingAlert, SendResult } from './types.js'

/** A failure or a change says nothing beyond its lines, so the mail says what the button is for. */
function leadOf({ event, facts, message }: OutgoingAlert): string {
  if (message.text) return message.text
  if (event === INSTANCE_ALERT) return 'If you didn’t expect this, check the instance owners.'
  if (facts.changes) return 'Open the audit log to see the details.'
  const call = event === 'call.failed'
  const what = facts.list ? 'its runs' : call ? 'the call' : 'the run'
  return `Open ${what} to see ${call ? 'what it answered' : 'what went wrong'}.`
}

export function createEmailSender(
  sendEach: NonNullable<AppEmails['sendRenderedEach']>,
): ChannelSender {
  return {
    async send({ id, target }, alert) {
      const { message, facts } = alert
      if (!target.addresses?.length) return UNREADABLE
      let timer: ReturnType<typeof setTimeout> | undefined
      const slow = new Promise<SendResult>((resolve) => {
        const late: SendResult = {
          ok: false,
          reason: `The email service didn’t answer within ${SEND_TIMEOUT_MS / 1000} seconds.`,
          retry: true,
        }
        timer = setTimeout(() => resolve(late), SEND_TIMEOUT_MS)
      })
      const sent = sendEach(
        target.addresses,
        (brand) =>
          renderAlertEmail({
            ...brand,
            title: message.title,
            leadLine: leadOf(alert),
            rows: message.lines,
            link: message.link,
            organization:
              facts.organization ??
              (alert.event === INSTANCE_ALERT ? 'your instance' : 'your organization'),
          }),
        // The same at every try, so one that was taken but not answered is not sent twice.
        { idempotencyKey: `${alert.id}:${id}` },
      ).then((result): SendResult => {
        if (result === 'sent') return { ok: true }
        return result === 'refused'
          ? { ok: false, reason: 'The email service refused this message.' }
          : { ok: false, reason: 'The email service isn’t answering.', retry: true }
      })
      try {
        return await Promise.race([sent, slow])
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
