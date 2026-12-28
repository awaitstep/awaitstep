import { MAGIC_LINK_HTML } from './templates/__generated__/magic-link.js'
import { INVITATION_HTML } from './templates/__generated__/invitation.js'
import { INVITE_REQUEST_HTML } from './templates/__generated__/invite-request.js'
import { ACCESS_REQUEST_HTML } from './templates/__generated__/access-request.js'
import { RUN_FAILED_HTML } from './templates/__generated__/run-failed.js'
import { KEY_EXPIRING_HTML } from './templates/__generated__/key-expiring.js'
import { NEW_SIGN_IN_HTML } from './templates/__generated__/new-sign-in.js'
import { ALERT_HTML } from './templates/__generated__/alert.js'
import { WELCOME_HTML } from './templates/__generated__/welcome.js'
import {
  errorText,
  detailRows,
  formatClock,
  formatDay,
  formatWhen,
  inline,
  link,
  paragraph,
  personLine,
  runStrip,
  short,
  status,
  strong,
  type DetailRow,
} from './fragments.js'

export { formatDay, formatWhen } from './fragments.js'
export { subjectText, type RenderedEmail } from './render.js'
import { fill, rendered, type RenderedEmail } from './render.js'
export { renderWeeklyEmail } from './weekly.js'
export type { AttentionItem, BusyItem } from './weekly-fragments.js'

/** "Sent to a@b.test because …", or nothing when the address isn't known. */
/** How much of a name people chose the footer repeats: enough to recognise it, too little to write a message. */
const FOOTER_NAME = 40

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
    __LEAD_HTML__: props.to
      ? `Signing in as ${strong(props.to)}. The link works once, for 5 minutes.`
      : 'This link works once, for 5 minutes.',
    __ROWS_HTML__: detailRows(rows),
    __FOOTER_NOTE__: '',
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
  /** The role in the organization. */
  role: string
  /** Where the invite leads first, already worded ("Sales in Project 101 (Editor)"); null for an org-wide role. Shown as written when `projectName` is not given. */
  place: string | null
  expiresAt: string
  /** The invited address. */
  to?: string
  /** The first place by its names; `workspaceName` is left out for a role on the whole project. */
  workspaceName?: string
  projectName?: string
  /** The role in that place, "editor"; `role` when left out. */
  placeRole?: string
  appName?: string
  appUrl?: string
}): Promise<RenderedEmail> {
  const appName = props.appName ?? 'AwaitStep'
  const day = formatDay(props.expiresAt)
  const expires = day ? `Expires ${day}.` : 'Expires in 7 days.'
  const role = props.projectName ? (props.placeRole ?? props.role) : props.role
  const rows: DetailRow[] = [{ label: 'Organization', value: props.orgName }]
  if (props.projectName && props.workspaceName) {
    rows.push({ label: 'Workspace', value: props.workspaceName, sub: `in ${props.projectName}` })
  } else if (props.projectName) {
    rows.push({ label: 'Project', value: props.projectName })
  } else if (props.place) {
    // The worded place names its own role, so the org-level one would contradict it.
    rows.push({ label: 'Access', value: props.place })
  }
  if (props.projectName || !props.place) rows.push({ label: 'Your role', value: capitalize(role) })
  if (props.to) rows.push({ label: 'Invited email', value: props.to })
  const joins = props.projectName
    ? `You’ll join ${props.workspaceName ?? props.projectName} as ${withArticle(role)}.`
    : props.place
      ? `You’ll join ${props.place}.`
      : `You’ll join as ${withArticle(role)}.`
  const html = fill(INVITATION_HTML, {
    __INVITE_URL__: props.url,
    __PERSON_HTML__: personLine(
      props.inviterName,
      `${strong(props.inviterName)} invited you to join`,
    ),
    __HEADLINE__: `Join ${props.orgName} on ${appName}`,
    __ROWS_HTML__: detailRows(rows, 'above'),
    __NOTE_LINE__: expires,
    __PREVIEW_LINE__: `${joins} ${expires}`,
    // The address is in the rows above; said once. Names are cut short: the footer is the service's own voice.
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
    __ROWS_HTML__: detailRows(
      [
        { label: 'Email', value: props.askerEmail },
        { label: 'Organization', value: props.orgName },
      ],
      'above',
    ),
    __FOOTER_NOTE__: `Sent because you invited people to ${short(props.orgName, FOOTER_NAME)}.`,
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
  const where = props.workspaceName || (join && props.projectName) || 'this workspace'
  const place = [props.workspaceName, props.projectName].filter(Boolean).join(' in ')
  const rows: DetailRow[] = []
  if (join) {
    rows.push({ label: 'Person', value: props.askerName, sub: props.askerEmail || undefined })
    if (props.workspaceName) {
      rows.push({
        label: 'Workspace',
        value: props.workspaceName,
        sub: props.projectName ? `in ${props.projectName}` : undefined,
      })
    } else if (props.projectName) {
      rows.push({ label: 'Project', value: props.projectName })
    }
    if (props.requestedRole) {
      rows.push({ label: 'Role asked for', value: capitalize(props.requestedRole) })
    }
    if (props.message) rows.push({ label: 'Message', value: `“${props.message}”` })
  } else {
    // Only a Viewer can ask for edit access, so the role they hold is known.
    if (props.askerEmail) rows.push({ label: 'Email', value: props.askerEmail })
    if (props.projectName) rows.push({ label: 'Project', value: props.projectName })
    rows.push({ label: 'Role', value: 'Viewer', sub: '· today' })
  }
  const leadLine = join ? 'Nothing changes until you decide.' : `They can view ${where} today.`
  const html = fill(ACCESS_REQUEST_HTML, {
    __INBOX_URL__: props.url,
    __HEADLINE__: join
      ? `${props.askerName} is asking to join ${where}`
      : `${props.askerName} wants edit access to ${where}`,
    __LEAD_LINE__: leadLine,
    __MESSAGE_HTML__: !join && props.message ? paragraph(`“${props.message}”`) : '',
    __ROWS_HTML__: detailRows(rows, 'above'),
    __PREVIEW_LINE__: join
      ? `${place ? `${place}. ` : ''}Open the request to decide.`
      : `${leadLine} Open the request to decide.`,
    __FOOTER_NOTE__: `Sent because you manage access to ${short(props.workspaceName, FOOTER_NAME) || 'this workspace'}.`,
    __APP_NAME__: props.appName ?? 'AwaitStep',
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(
    html,
    join
      ? `${props.askerName} asked to join ${where}`
      : `${props.askerName} asked for edit access to ${where}`,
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
  /** The recent runs, oldest first: `true` passed, `false` failed. The last eight are drawn. */
  recentResults?: boolean[]
  /** "5 minutes ago". */
  lastFailure?: string | null
  /** The workflow's own page. */
  workflowUrl?: string
  to?: string
  appName?: string
  appUrl?: string
}): Promise<RenderedEmail> {
  const recovered = props.state === 'recovered'
  const counted =
    props.failedRuns !== undefined &&
    props.recentRuns !== undefined &&
    props.failedRuns > 0 &&
    props.recentRuns >= props.failedRuns
  // "Project 101 · Sales" is split only when no name was given apart and it has exactly the two parts: a name may hold the separator.
  const parts = props.placeName.split(' · ')
  const named = props.workspaceName !== undefined || props.projectName !== undefined
  const workspace = named ? props.workspaceName : parts.length === 2 ? parts[1] : undefined
  const project = named ? props.projectName : parts.length === 2 ? parts[0] : undefined
  const count = !counted
    ? ''
    : props.failedRuns === props.recentRuns
      ? `The last ${props.recentRuns === 1 ? 'run' : `${props.recentRuns} runs`} failed.`
      : `${props.failedRuns} of the last ${plural(props.recentRuns!, 'run')} failed.`
  const leadLine = recovered
    ? 'Its runs are passing again.'
    : count ||
      (props.call
        ? 'Open its runs to see what it answered.'
        : 'Open its runs to see what went wrong.')
  const headline = recovered
    ? `${props.workflowName} recovered`
    : props.call
      ? `A call to ${props.workflowName} failed`
      : counted
        ? `${props.workflowName} is failing`
        : `${props.workflowName} failed`
  const error = !recovered && props.errorMessage ? errorText(props.errorMessage) : ''
  const rows: DetailRow[] = [
    { label: props.call ? 'Function' : 'Workflow', value: props.workflowName },
  ]
  if (workspace) {
    rows.push({ label: 'Workspace', value: workspace, sub: project ? `in ${project}` : undefined })
  } else if (project) {
    rows.push({ label: 'Project', value: project })
  } else if (props.placeName) {
    rows.push({ label: 'Where', value: props.placeName })
  }
  if (!recovered && props.stepName) rows.push({ label: 'Failing step', value: props.stepName })
  if (error) rows.push({ label: 'Error', value: error, mono: true })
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
    __STATUS_HTML__: recovered
      ? status('ok', 'Recovered')
      : status('danger', counted && !props.call ? 'Failing' : 'Failed'),
    __HEADLINE__: headline,
    __LEAD_LINE__: leadLine,
    __STRIP_HTML__: recovered ? '' : runStrip(props.recentResults ?? []),
    __ROWS_HTML__: detailRows(rows, 'above'),
    __BUTTON_LABEL__: recovered || props.call ? 'See runs' : 'See failed runs',
    __OPEN_WORKFLOW_HTML__: props.workflowUrl
      ? link(props.workflowUrl, props.call ? 'Open function' : 'Open workflow')
      : '',
    __PREVIEW_LINE__: error || leadLine,
    __FOOTER_NOTE__: `Sent because you created ${short(props.workflowName, FOOTER_NAME)} or manage its workspace.`,
    __APP_NAME__: props.appName ?? 'AwaitStep',
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(html, subject)
}

/** T5 — an access key or token is about to stop working. */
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
  const rows: DetailRow[] = [{ label: 'Key', value: props.keyName }]
  if (props.keyPrefix) rows.push({ label: 'Starts with', value: props.keyPrefix, mono: true })
  if (props.reaches) {
    const [what, ...rest] = props.reaches.split(' · ')
    rows.push({ label: 'Reaches', value: what!, sub: rest.join(', ') || undefined })
  }
  rows.push({ label: 'Last used', value: props.lastUsed || 'Never' })
  const left = plural(Math.max(1, Math.round(props.daysLeft)), 'day')
  const stops = day ? `on ${day}${clock ? `, ${clock}` : ''}` : 'soon'
  const html = fill(KEY_EXPIRING_HTML, {
    __CREATE_URL__: props.url,
    __STATUS_HTML__: status('faint', day ? `Expires ${day}` : `Expires in ${left}`),
    __HEADLINE__: `Your access key expires in ${left}`,
    __LEAD_LINE__: `Requests with this key stop working ${stops}.`,
    __ROWS_HTML__: detailRows(rows, 'above'),
    __REVIEW_HTML__: props.reviewUrl ? link(props.reviewUrl, 'Review key') : '',
    __PREVIEW_LINE__: `Requests that use it stop working ${day ? `on ${day}` : 'soon'}. Create a replacement first.`,
    __FOOTER_NOTE__: '',
    __APP_NAME__: props.appName ?? 'AwaitStep',
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(html, `Access key “${props.keyName}” expires in ${left}`)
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
    __ROWS_HTML__: detailRows(rows, 'above'),
    __PREVIEW_LINE__: `${[props.near ? short(props.near) : short(props.device), when].filter(Boolean).join(', ')}. Not you? Sign that device out.`,
    __FOOTER_NOTE__: '',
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
    __LEAD_HTML__: `${where}Three steps to a running workflow.`,
    __CONNECT_URL__: props.connectUrl,
    __TEMPLATES_URL__: props.templatesUrl,
    __OPEN_URL__: props.openUrl,
    __FOOTER_NOTE__: '',
    __APP_NAME__: appName,
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(html, name ? `Welcome to ${appName}, ${name}` : `Welcome to ${appName}`)
}

/** To an organization's email channel: an alert in the words every channel gets. */
export async function renderAlertEmail(props: {
  title: string
  leadLine: string
  rows: { label: string; value: string }[]
  /** The button; without one it opens the app. */
  link?: { label: string; url: string }
  /** Whose channel sent it. */
  organization: string
  appName?: string
  appUrl?: string
}): Promise<RenderedEmail> {
  const appName = props.appName ?? 'AwaitStep'
  const html = fill(ALERT_HTML, {
    __ALERT_URL__: props.link?.url ?? props.appUrl ?? '',
    __HEADLINE__: props.title,
    __LEAD_LINE__: props.leadLine,
    __ROWS_HTML__: detailRows(
      props.rows.map((row) =>
        row.label === 'Error' ? { ...row, value: errorText(row.value), mono: true } : row,
      ),
      'above',
    ),
    __BUTTON_LABEL__: props.link?.label ?? `Open ${appName}`,
    __PREVIEW_LINE__: props.rows.map((row) => row.value).join(' · ') || props.leadLine,
    __FOOTER_NOTE__: `Sent because ${short(props.organization, FOOTER_NAME)} sends alerts to this address. An owner or admin can change this under Notifications.`,
    __APP_NAME__: appName,
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(html, props.title)
}
