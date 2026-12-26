import { Resend } from 'resend'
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

interface EmailServiceOptions {
  apiKey: string
  fromAddress?: string
  appName?: string
  appUrl?: string
}

export function createEmailService(options: EmailServiceOptions) {
  const resend = new Resend(options.apiKey)
  const from = options.fromAddress ?? 'AwaitStep <noreply@awaitstep.dev>'
  const appName = options.appName
  const appUrl = options.appUrl

  return {
    async sendMagicLink(data: Pick<MagicLinkMail, 'email' | 'url' | 'device' | 'requestedAt'>) {
      const { html, text, subject } = await renderMagicLinkEmail({
        url: data.url,
        to: data.email,
        device: data.device,
        requestedAt: data.requestedAt,
        appName,
        appUrl,
      })
      await resend.emails.send({
        from,
        to: data.email,
        subject,
        html,
        text,
      })
    },

    async sendInvitation(data: InvitationEmail) {
      const { html, text, subject } = await renderInvitationEmail({ ...data, appName, appUrl })
      await resend.emails.send({
        from,
        to: data.to,
        subject,
        html,
        text,
      })
    },

    async sendInviteRequest(data: InviteRequestEmail) {
      const { html, text, subject } = await renderInviteRequestEmail({ ...data, appName, appUrl })
      await resend.emails.send({
        from,
        to: data.to,
        subject,
        html,
        text,
      })
    },

    async sendAccessRequest(data: AccessRequestEmail) {
      const { html, text, subject } = await renderAccessRequestEmail({
        ...data,
        kind: 'edit',
        appName,
        appUrl,
      })
      await resend.emails.send({
        from,
        to: data.to,
        subject,
        html,
        text,
      })
    },

    async sendRunFailed(data: RunFailedEmail) {
      const { html, text, subject } = await renderRunFailedEmail({ ...data, appName, appUrl })
      await resend.emails.send({
        from,
        to: data.to,
        subject,
        html,
        text,
      })
    },

    /** An email someone else rendered, with this service's name and origin. */
    async sendRendered(
      to: string,
      render: (brand: { appName?: string; appUrl?: string }) => Promise<RenderedEmail>,
    ) {
      const { html, text, subject } = await render({ appName, appUrl })
      await resend.emails.send({ from, to, subject, html, text })
    },

    /** The same mail to each address, which sees no other; all taken in one request, or none. */
    async sendRenderedEach(
      to: readonly string[],
      render: (brand: { appName?: string; appUrl?: string }) => Promise<RenderedEmail>,
      options: { idempotencyKey: string },
    ): Promise<'sent' | 'refused' | 'unavailable'> {
      const { html, text, subject } = await render({ appName, appUrl })
      // Resend answers an error, it does not throw one.
      const { error } = await resend.batch.send(
        to.map((address) => ({ from, to: address, subject, html, text })),
        { idempotencyKey: options.idempotencyKey },
      )
      if (!error) return 'sent'
      const status = error.statusCode
      return status === null || status === 429 || status >= 500 ? 'unavailable' : 'refused'
    },
  }
}

export type EmailService = ReturnType<typeof createEmailService>

/**
 * The app's mail, with the links built on the web app's origin. Without a
 * mail service nothing is sent; with `logLinks` the links are logged
 * instead, as magic links are — a dev or QA self-host with no Resend key
 * still has a way to hand an invite over. An invite link is the invitation,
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
  return {
    inviteUrl: (id) => `${base}/invite/${encodeURIComponent(id)}`,
    membersUrl: (orgSlug) => `${base}/${encodeURIComponent(orgSlug)}/settings/members`,
    inboxUrl: (orgSlug) => `${base}/${encodeURIComponent(orgSlug)}/inbox`,
    runsUrl: (slugs) =>
      `${base}/${[slugs.org, slugs.project, slugs.workspace].map(encodeURIComponent).join('/')}/runs`,
    workflowUrl: (slugs, workflowId) =>
      `${base}/${[slugs.org, slugs.project, slugs.workspace, 'workflows', workflowId].map(encodeURIComponent).join('/')}`,
    async sendInvitation(data) {
      if (options.service) return options.service.sendInvitation(data)
      if (options.logLinks) logLink(`Invitation for ${data.to} to ${data.orgName}: ${data.url}`)
      else {
        options.log(
          `Invitation for ${data.to} to ${data.orgName} not sent: no email service (set LOG_EMAIL_LINKS=1 to log links)`,
        )
      }
    },
    async sendInviteRequest(data) {
      if (options.service) return options.service.sendInviteRequest(data)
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
      if (options.service) return options.service.sendAccessRequest(data)
      options.log(
        `${data.askerName} asked ${data.to} for edit access to ${data.workspaceName}: ${data.url} (no email service)`,
      )
    },
    async sendRunFailed(data) {
      if (options.service) return options.service.sendRunFailed(data)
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
