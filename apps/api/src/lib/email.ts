import {
  renderAccessRequestEmail,
  renderInvitationEmail,
  renderInviteRequestEmail,
  renderMagicLinkEmail,
  renderRunFailedEmail,
} from '@awaitstep/email'
import type {
  AccessRequestEmail,
  AppEmails,
  InvitationEmail,
  InviteRequestEmail,
  MagicLinkMail,
  RenderedEmail,
  RunFailedEmail,
} from '../types.js'
import type { EmailTransport, SendOptions, SendOutcome } from './email-transport.js'

interface EmailServiceOptions {
  transport: EmailTransport
  appName?: string
  appUrl?: string
}

export function createEmailService(options: EmailServiceOptions) {
  const { transport, appName, appUrl } = options

  return {
    /** What carries the mail, for the startup line. */
    description: transport.note ? `${transport.name} (${transport.note})` : transport.name,

    async sendMagicLink(
      data: Pick<MagicLinkMail, 'email' | 'url' | 'device' | 'requestedAt'>,
      options?: SendOptions,
    ) {
      const email = await renderMagicLinkEmail({
        url: data.url,
        to: data.email,
        device: data.device,
        requestedAt: data.requestedAt,
        appName,
        appUrl,
      })
      await transport.send(data.email, email, options)
    },

    async sendInvitation(data: InvitationEmail, options?: SendOptions) {
      const email = await renderInvitationEmail({ ...data, appName, appUrl })
      await transport.send(data.to, email, options)
    },

    async sendInviteRequest(data: InviteRequestEmail, options?: SendOptions) {
      const email = await renderInviteRequestEmail({ ...data, appName, appUrl })
      await transport.send(data.to, email, options)
    },

    async sendAccessRequest(data: AccessRequestEmail, options?: SendOptions) {
      const email = await renderAccessRequestEmail({
        ...data,
        kind: 'edit',
        appName,
        appUrl,
      })
      await transport.send(data.to, email, options)
    },

    async sendRunFailed(data: RunFailedEmail, options?: SendOptions) {
      const email = await renderRunFailedEmail({ ...data, appName, appUrl })
      await transport.send(data.to, email, options)
    },

    /** An email someone else rendered, with this service's name and origin. */
    async sendRendered(
      to: string,
      render: (brand: { appName?: string; appUrl?: string }) => Promise<RenderedEmail>,
    ) {
      await transport.send(to, await render({ appName, appUrl }))
    },

    /** The same mail to each address, which sees no other; all taken in one request, or none. */
    async sendRenderedEach(
      to: readonly string[],
      render: (brand: { appName?: string; appUrl?: string }) => Promise<RenderedEmail>,
      options: { idempotencyKey: string },
    ): Promise<SendOutcome> {
      return transport.sendEach(to, await render({ appName, appUrl }), options)
    },
  }
}

export type EmailService = ReturnType<typeof createEmailService>

/**
 * The app's mail, with the links built on the web app's origin. Without a
 * mail service nothing is sent; with `logLinks` the links are logged
 * instead, as magic links are — a dev or QA self-host with no email
 * service still has a way to hand an invite over. An invite link is the invitation,
 * so a deployment has to ask for that: logs are not a private place.
 */
export function createAppEmails(options: {
  webUrl: string
  service: EmailService | null
  logLinks: boolean
  /** A note logged like any line (redacted). */
  log: (message: string) => void
  /** A line whose link `logLinks` asks to see, logged as is; `log` when absent. */
  logLink?: (message: string) => void
}): AppEmails {
  const logLink = options.logLink ?? options.log
  const base = options.webUrl.replace(/\/$/, '')
  const { service } = options
  /** The log line of an email that wasn't taken, also when that shows after the request was answered. */
  function notSent(what: string, about = ''): Required<SendOptions> {
    return {
      onLate: (error) =>
        options.log(
          `${what} not sent${about}: ${error instanceof Error ? error.message : String(error)}`,
        ),
    }
  }
  return {
    inviteUrl: (id) => `${base}/invite/${encodeURIComponent(id)}`,
    membersUrl: (orgSlug) => `${base}/${encodeURIComponent(orgSlug)}/settings/members`,
    inboxUrl: (orgSlug) => `${base}/${encodeURIComponent(orgSlug)}/inbox`,
    runsUrl: (slugs) =>
      `${base}/${[slugs.org, slugs.project, slugs.workspace].map(encodeURIComponent).join('/')}/runs`,
    workflowUrl: (slugs, workflowId) =>
      `${base}/${[slugs.org, slugs.project, slugs.workspace, 'workflows', workflowId].map(encodeURIComponent).join('/')}`,
    async sendInvitation(data) {
      if (service) {
        // The invite is saved: an email that wasn't taken never fails the request.
        const failed = notSent(`Invite for ${data.to} to ${data.orgName}`)
        return service.sendInvitation(data, failed).catch(failed.onLate)
      }
      if (options.logLinks) logLink(`Invite for ${data.to} to ${data.orgName}: ${data.url}`)
      else {
        options.log(
          `Invite for ${data.to} to ${data.orgName} not sent: no email service (set LOG_EMAIL_LINKS=1 to log links)`,
        )
      }
    },
    async sendInviteRequest(data) {
      if (service) {
        const failed = notSent(
          `Email to ${data.to}`,
          `, about ${data.askerEmail} asking for a new invite to ${data.orgName}`,
        )
        return service.sendInviteRequest(data, failed).catch(failed.onLate)
      }
      if (options.logLinks) {
        logLink(
          `${data.askerEmail} asked ${data.to} for a new invite to ${data.orgName}: ${data.url}`,
        )
      } else {
        options.log(
          `${data.askerEmail} asked ${data.to} for a new invite to ${data.orgName}: not sent, no email service`,
        )
      }
    },
    // Neither carries a secret, so without a mail service the note is logged whole.
    async sendAccessRequest(data) {
      if (service) {
        const about = `, about ${data.askerName} asking for edit access to ${data.workspaceName}`
        return service.sendAccessRequest(data, notSent(`Email to ${data.to}`, about))
      }
      options.log(
        `${data.askerName} asked ${data.to} for edit access to ${data.workspaceName}: ${data.url} (no email service)`,
      )
    },
    async sendRunFailed(data) {
      if (service) {
        const about = `, about ${data.workflowName} failing`
        return service.sendRunFailed(data, notSent(`Email to ${data.to}`, about))
      }
      const what = data.call ? `A call to ${data.workflowName}` : data.workflowName
      options.log(`${what} failed; told ${data.to}: ${data.url} (no email service)`)
    },
    signInUrl: () => `${base}/sign-in`,
    // Without a mail service the caller says what wasn't sent.
    async sendRendered(to, render) {
      if (!options.service) return false
      await options.service.sendRendered(to, render)
      return true
    },
    ...(service && {
      sendRenderedEach: (to, render, sending) => service.sendRenderedEach(to, render, sending),
    }),
  }
}
