import { MAGIC_LINK_HTML } from './templates/__generated__/magic-link.js'
import { INVITATION_HTML } from './templates/__generated__/invitation.js'
import { INVITE_REQUEST_HTML } from './templates/__generated__/invite-request.js'
import { ACCESS_REQUEST_HTML } from './templates/__generated__/access-request.js'
import { RUN_FAILED_HTML } from './templates/__generated__/run-failed.js'
import { KEY_EXPIRING_HTML } from './templates/__generated__/key-expiring.js'
import { NEW_SIGN_IN_HTML } from './templates/__generated__/new-sign-in.js'
import { WELCOME_HTML } from './templates/__generated__/welcome.js'
import { OWNER_INVITE_HTML } from './templates/__generated__/owner-invite.js'
import {
  UNSAFE_TEXT,
  detailRows,
  escapeHtml,
  formatClock,
  formatDay,
  formatWhen,
  inline,
  link,
  paragraph,
  safeHref,
  short,
  strong,
  type DetailRow,
} from './fragments.js'

export { formatDay, formatWhen } from './fragments.js'

/** Where links point when the caller names no web origin. */
const DEFAULT_APP_URL = 'https://awaitstep.dev'

/** Longest a typed value may run in a subject line. */
const SUBJECT_TEXT_MAX = 200

/**
 * Text someone typed, fit for a subject line: no controls or direction
 * overrides (a CR/LF or RLO from a name never reaches a header), capped.
 */
export function subjectText(text: string): string {
  return text.replace(UNSAFE_TEXT, '').slice(0, SUBJECT_TEXT_MAX)
}

/**
 * The template with each `__TOKEN__` replaced by its value, cleaned of
 * controls and direction overrides and HTML-escaped, in
 * one pass: a value is never read again, so a name holding `__APP_URL__`
 * stays as typed, and a replacement given as a function is taken literally
 * (a string one would read `$&`, `` $` `` and `$'` in a name as patterns).
 * A token ending `_HTML__` takes markup the renderer built from escaped
 * parts (`detailRows`, `esc`) and is placed as it is.
 */
function fill(template: string, values: Record<string, string>): string {
  const all: Record<string, string> = { __YEAR__: String(new Date().getFullYear()), ...values }
  // Without a web origin the logo and settings links fall back to the public site rather than a relative path.
  if ('__APP_URL__' in all)
    all['__APP_URL__'] = all['__APP_URL__']!.replace(/\/+$/, '') || DEFAULT_APP_URL
  return template.replace(/__[A-Z_]+__/g, (token) => {
    if (!Object.prototype.hasOwnProperty.call(all, token)) return token
    const value = all[token]!
    if (token.endsWith('_HTML__')) return value
    return escapeHtml(token.endsWith('_URL__') ? safeHref(value) : inline(value))
  })
}

function htmlToPlainText(html: string): string {
  return html
    .replace(/<(style|title)[\s\S]*?<\/\1>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<div[^>]*display:\s*none[^>]*>[\s\S]*?<\/div><\/div>/gi, '')
    .replace(
      /<a\s[^>]*href="([^"#][^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
      (_m, href: string, label: string) =>
        label.replace(/<[^>]+>/g, '') === href ? label : `${label} (${href})`,
    )
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' ')
    .replace(/<\/(a|span)>(?=<)/gi, '</$1> ')
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(?:39|x27);/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** What every render returns: the two bodies and the subject the board shows. */
export interface RenderedEmail {
  html: string
  text: string
  subject: string
}

function rendered(rawHtml: string, subject: string): RenderedEmail {
  // A paragraph left empty by an optional line (a note with nothing to say) takes no space.
  const html = rawHtml.replace(/<p\b[^>]*><\/p>/g, '')
  return { html, text: htmlToPlainText(html), subject: subjectText(subject) }
}

/** "Sent to a@b.test.", or nothing when the address isn't known. */
function sentTo(to: string | undefined): string {
  return to ? `Sent to ${to}.` : ''
}

function capitalize(s: string): string {
  return s ? s[0]!.toUpperCase() + s.slice(1) : s
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** "an admin", "an editor", "a viewer". */
function withArticle(role: string): string {
  const word = role.toLowerCase()
  return `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`
}

/** T1 — the sign-in link. */
export async function renderMagicLinkEmail(props: {
  url: string
  /** The address signing in, shown in the lead and the footer. */
  to?: string
  /** "Chrome on macOS". */
  device?: string
  /** "Amsterdam, NL"; the mail adds "(approximate)". */
  near?: string
  requestedAt?: string
  /** IANA zone the time is written in; UTC when left out. */
  timeZone?: string
  appName?: string
  appUrl?: string
}): Promise<RenderedEmail> {
  const appName = props.appName ?? 'AwaitStep'
  const when = props.requestedAt ? formatWhen(props.requestedAt, props.timeZone) : null
  const rows: DetailRow[] = []
  if (props.device) rows.push({ label: 'Requested from', value: short(props.device) })
  if (props.near) rows.push({ label: 'Near', value: `${short(props.near)} (approximate)` })
  if (when) rows.push({ label: 'When', value: when })
  const html = fill(MAGIC_LINK_HTML, {
    __MAGIC_LINK_URL__: props.url,
    __LEAD_HTML__: `${props.to ? `Sign in as ${strong(props.to)}. ` : ''}This link works once and expires in 5 minutes.`,
    __ROWS_HTML__: detailRows(rows),
    __FOOTER_NOTE__: sentTo(props.to),
    __APP_NAME__: appName,
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(html, `Sign in to ${appName}`)
}

/** T2 — an admin invited this address to an organization. */
export async function renderInvitationEmail(props: {
  url: string
  orgName: string
  inviterName: string
  role: string
  /** Where the invite leads first, already worded ("Sales in Project 101 (Editor)"); null for an org-wide role. */
  place: string | null
  expiresAt: string
  /** The invited address. */
  to?: string
  /** With `projectName`, worded from the two names and `role`; otherwise `place` is used. */
  workspaceName?: string
  projectName?: string
  appName?: string
  appUrl?: string
}): Promise<RenderedEmail> {
  const appName = props.appName ?? 'AwaitStep'
  const day = formatDay(props.expiresAt)
  const expires = day ? `Expires ${day}.` : 'Expires in 7 days.'
  // `place` already names the role it grants ("Sales in Project 101 (Editor)"), so the org-level role would contradict it.
  const leadLine = props.place
    ? `You’ll join ${props.place}.`
    : props.workspaceName && props.projectName
      ? `You’ll join ${props.workspaceName} in ${props.projectName} as ${withArticle(props.role)}.`
      : `You’ll join as ${withArticle(props.role)}.`
  const html = fill(INVITATION_HTML, {
    __INVITE_URL__: props.url,
    __HEADLINE__: `${props.inviterName} invited you to ${props.orgName}`,
    __LEAD_LINE__: leadLine,
    __NOTE_LINE__: `${expires}${props.to ? ` Sign in as ${props.to} to accept.` : ''}`,
    __PREVIEW_LINE__: `${leadLine} ${expires}`,
    __FOOTER_NOTE__: '',
    __APP_NAME__: appName,
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(html, `${props.inviterName} invited you to ${props.orgName} on ${appName}`)
}

/** To an inviter: someone whose invite expired asked for a new one. */
export async function renderInviteRequestEmail(props: {
  url: string
  orgName: string
  askerEmail: string
  to?: string
  appName?: string
  appUrl?: string
}): Promise<RenderedEmail> {
  const html = fill(INVITE_REQUEST_HTML, {
    __MEMBERS_URL__: props.url,
    __ORG_NAME__: props.orgName,
    __ASKER_EMAIL__: props.askerEmail,
    __FOOTER_NOTE__: sentTo(props.to),
    __APP_NAME__: props.appName ?? 'AwaitStep',
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(html, `${props.askerEmail} asked for a new invite to ${props.orgName}`)
}

/** T3 — someone asked a workspace manager for access. */
export async function renderAccessRequestEmail(props: {
  /** Where the request waits, the Inbox. */
  url: string
  askerName: string
  workspaceName: string
  projectName: string
  /** `join` for someone who can't open the workspace, `edit` for a Viewer asking to edit. */
  kind?: 'join' | 'edit'
  askerEmail?: string
  /** The role asked for, "Viewer". */
  requestedRole?: string
  message?: string | null
  to?: string
  appName?: string
  appUrl?: string
}): Promise<RenderedEmail> {
  const join = (props.kind ?? 'join') === 'join'
  const rows: DetailRow[] = []
  if (props.askerEmail) rows.push({ label: 'Email', value: props.askerEmail })
  if (props.projectName) rows.push({ label: 'Project', value: props.projectName })
  if (props.requestedRole) rows.push({ label: 'Role', value: capitalize(props.requestedRole) })
  const headline = join
    ? `${props.askerName} wants to join ${props.workspaceName}`
    : `${props.askerName} wants edit access to ${props.workspaceName}`
  const leadLine = join
    ? `They can’t open ${props.workspaceName} yet.`
    : `They can view ${props.workspaceName} today.`
  const html = fill(ACCESS_REQUEST_HTML, {
    __INBOX_URL__: props.url,
    __HEADLINE__: headline,
    __LEAD_LINE__: leadLine,
    __MESSAGE_HTML__: props.message ? paragraph(`“${props.message}”`) : '',
    __ROWS_HTML__: detailRows(rows),
    __PREVIEW_LINE__: `${leadLine} Open your Inbox to decide.`,
    __FOOTER_NOTE__: sentTo(props.to),
    __APP_NAME__: props.appName ?? 'AwaitStep',
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(
    html,
    join
      ? `${props.askerName} asked to join ${props.workspaceName}`
      : `${props.askerName} asked for edit access to ${props.workspaceName}`,
  )
}

/** T4 — a workflow run failed, or its runs pass again. */
export async function renderRunFailedEmail(props: {
  url: string
  workflowName: string
  /** The step it failed at, when known. */
  stepName: string | null
  /** "Project 101 · Sales"; used as written when the names below are not given. */
  placeName: string
  projectName?: string
  workspaceName?: string
  /** `recovered` for the one mail sent when runs pass again. */
  state?: 'failing' | 'recovered'
  /** A call to a function failed, not a workflow run. */
  call?: boolean
  /** How many of the recent runs failed, "3" of "4". */
  failedRuns?: number
  recentRuns?: number
  errorMessage?: string | null
  /** "5 minutes ago". */
  lastFailure?: string | null
  /** The workflow's own page. */
  workflowUrl?: string
  to?: string
  appName?: string
  appUrl?: string
}): Promise<RenderedEmail> {
  const recovered = props.state === 'recovered'
  const counted = props.failedRuns !== undefined && props.recentRuns !== undefined
  const place = props.workspaceName
    ? props.projectName
      ? `${props.workspaceName}, ${props.projectName}`
      : props.workspaceName
    : props.placeName.split(' · ').join(', ')
  const count = !counted
    ? ''
    : props.failedRuns === props.recentRuns
      ? `The last ${props.recentRuns === 1 ? 'run' : `${props.recentRuns} runs`} failed. `
      : `${props.failedRuns} of the last ${plural(props.recentRuns!, 'run')} failed. `
  const leadLine = recovered ? `Runs in ${place} are passing again.` : `${count}In ${place}.`
  const headline = recovered
    ? `${props.workflowName} recovered`
    : props.call
      ? `A call to ${props.workflowName} failed`
      : props.stepName
        ? `${props.workflowName} failed at ${props.stepName}`
        : `${props.workflowName} failed`
  const rows: DetailRow[] = []
  if (!recovered && props.errorMessage) {
    rows.push({ label: 'Error', value: props.errorMessage, mono: true })
  }
  if (!recovered && props.lastFailure)
    rows.push({ label: 'Last failure', value: props.lastFailure })
  const subject = recovered
    ? `${props.workflowName} recovered`
    : props.call
      ? `A call to ${props.workflowName} failed`
      : counted
        ? `${props.workflowName} failed ${plural(props.failedRuns!, 'time')} in the last hour`
        : `${props.workflowName} failed`
  const html = fill(RUN_FAILED_HTML, {
    __RUNS_URL__: props.url,
    __HEADLINE__: headline,
    __LEAD_LINE__: leadLine,
    __ROWS_HTML__: detailRows(rows),
    __OPEN_WORKFLOW_HTML__: props.workflowUrl
      ? link(props.workflowUrl, props.call ? 'Open function' : 'Open workflow')
      : '',
    __NOTE_LINE__: recovered ? '' : 'At most one email an hour for this workflow.',
    __PREVIEW_LINE__: props.errorMessage && !recovered ? props.errorMessage : leadLine,
    __FOOTER_NOTE__: sentTo(props.to),
    __APP_NAME__: props.appName ?? 'AwaitStep',
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(html, subject)
}

/** T5 — an API key or token is about to stop working. */
export async function renderKeyExpiringEmail(props: {
  /** Where a replacement is created. */
  url: string
  keyName: string
  /** How many days remain: 7, 3 or 1. */
  daysLeft: number
  expiresAt: string
  /** "as_live_8f3k…". */
  keyPrefix?: string
  /** "Project 101 · read only". */
  reaches?: string
  /** "2 hours ago"; leave out when it was never used. */
  lastUsed?: string | null
  /** The key's own page. */
  reviewUrl?: string
  to?: string
  appName?: string
  appUrl?: string
}): Promise<RenderedEmail> {
  const day = formatDay(props.expiresAt)
  const clock = formatClock(props.expiresAt)
  const rows: DetailRow[] = []
  if (props.keyPrefix) rows.push({ label: 'Starts with', value: props.keyPrefix, mono: true })
  if (props.reaches) {
    const [what, ...rest] = props.reaches.split(' · ')
    rows.push({ label: 'Reaches', value: what!, sub: rest.join(', ') || undefined })
  }
  rows.push({ label: 'Last used', value: props.lastUsed || 'Never' })
  const left = plural(Math.max(1, Math.round(props.daysLeft)), 'day')
  const stops = day ? `on ${day}${clock ? ` at ${clock}` : ''}` : 'soon'
  const html = fill(KEY_EXPIRING_HTML, {
    __CREATE_URL__: props.url,
    __HEADLINE__: `Your API key expires in ${left}`,
    __LEAD_LINE__: `“${props.keyName}” stops working ${stops}. Create a new key and swap it in before then.`,
    __ROWS_HTML__: detailRows(rows),
    __REVIEW_HTML__: props.reviewUrl ? link(props.reviewUrl, 'Review key') : '',
    __PREVIEW_LINE__: `“${props.keyName}” stops working ${stops}.`,
    __FOOTER_NOTE__: sentTo(props.to),
    __APP_NAME__: props.appName ?? 'AwaitStep',
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(html, `API key “${props.keyName}” expires in ${left}`)
}

/** T6 — a sign-in from a device the account hasn't used before. */
export async function renderNewSignInEmail(props: {
  /** The account's sessions page. */
  url: string
  /** "Chrome on Windows 11". */
  device: string
  signedInAt: string
  /** "Rotterdam, NL"; the mail adds "(approximate)". */
  near?: string
  /** "GitHub", "Email link". */
  method?: string
  timeZone?: string
  to?: string
  appName?: string
  appUrl?: string
}): Promise<RenderedEmail> {
  const appName = props.appName ?? 'AwaitStep'
  const when = formatWhen(props.signedInAt, props.timeZone)
  const rows: DetailRow[] = [{ label: 'Device', value: short(props.device) }]
  if (props.near) rows.push({ label: 'Near', value: `${short(props.near)} (approximate)` })
  if (when) rows.push({ label: 'When', value: when })
  if (props.method) rows.push({ label: 'Signed in with', value: short(props.method) })
  const html = fill(NEW_SIGN_IN_HTML, {
    __SESSIONS_URL__: props.url,
    __ROWS_HTML__: detailRows(rows),
    __PREVIEW_LINE__: `${short(props.device)}${when ? `, ${when}` : ''}. Not you? Sign that device out.`,
    __FOOTER_NOTE__: sentTo(props.to),
    __APP_NAME__: appName,
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(html, `New sign-in to ${appName} from ${short(props.device)}`)
}

/** T7 — the first sign-in to a new account. */
export async function renderWelcomeEmail(props: {
  /** First name, as they gave it. */
  name: string
  /** The organization they landed in. */
  orgName?: string
  connectUrl: string
  templatesUrl: string
  /** Where "Open AwaitStep" leads. */
  openUrl: string
  to?: string
  appName?: string
  appUrl?: string
}): Promise<RenderedEmail> {
  const appName = props.appName ?? 'AwaitStep'
  const name = inline(props.name).trim()
  const where = props.orgName ? `You’re in ${strong(props.orgName)}. ` : ''
  const html = fill(WELCOME_HTML, {
    __HEADLINE__: name ? `Welcome, ${name}` : 'Welcome',
    __LEAD_HTML__: `${where}Three steps to your first workflow:`,
    __CONNECT_URL__: props.connectUrl,
    __TEMPLATES_URL__: props.templatesUrl,
    __OPEN_URL__: props.openUrl,
    __FOOTER_NOTE__: sentTo(props.to),
    __APP_NAME__: appName,
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(html, name ? `Welcome to ${appName}, ${name}` : `Welcome to ${appName}`)
}

/** An instance owner invited this address to own the install too: signing in with it makes them one. */
export async function renderOwnerInviteEmail(props: {
  /** The sign-in page. */
  url: string
  inviterName: string
  /** The invited address; the person must sign in with it. */
  to: string
  expiresAt: string
  appName?: string
  appUrl?: string
}): Promise<RenderedEmail> {
  const appName = props.appName ?? 'AwaitStep'
  const day = formatDay(props.expiresAt)
  const expires = day ? `Expires ${day}.` : 'Expires in 7 days.'
  const leadLine = `Sign in as ${props.to} to become an instance owner.`
  const html = fill(OWNER_INVITE_HTML, {
    __SIGN_IN_URL__: props.url,
    __HEADLINE__: `${props.inviterName} invited you to own ${appName}`,
    __LEAD_LINE__: leadLine,
    __NOTE_LINE__: `${expires} Not expecting this? Ignore this email.`,
    __PREVIEW_LINE__: `${leadLine} ${expires}`,
    __FOOTER_NOTE__: '',
    __APP_NAME__: appName,
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(html, `${props.inviterName} invited you to own ${appName}`)
}
