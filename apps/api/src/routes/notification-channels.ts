import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import {
  NoEncryptionKeyError,
  type AlertRuleSave,
  type AlertStore,
  type NotificationChannelSecrets,
  type NotificationChannelStore,
} from '@awaitstep/db'
import {
  ALERT_KINDS,
  ALERT_LABEL,
  CHANNEL_KINDS,
  CHANNEL_LABEL,
  FAILURE_ALERTS,
  MAX_ALERT_STEPS,
  MAX_CHANNELS,
  channelFieldProblems,
  channelNameProblem,
  channelProblems,
  channelStored,
  isAlertKind,
  stripUnsafeText,
  type AlertKind,
  type ChannelFields,
  type ChannelKind,
  type ChannelProblem,
  type ChannelRemoval,
  type ChannelSecrets,
  type ChannelTarget,
} from '@awaitstep/ir'
import { recordAudit } from '../lib/audit.js'
import {
  alertRuleOptions,
  alertRules,
  channelDetails,
  channelMessage,
  channelRow,
  channelSecrets,
  channelTarget,
} from '../lib/channel-records.js'
import { zValidator } from '../lib/validation.js'
import { requireConfirmed } from '../middleware/confirm.js'
import { createBudget } from '../middleware/rate-limit.js'
import type { AppEnv } from '../types.js'

// Notification channels, in the dashboard: an organization's, for its owners
// and admins, or another set for whoever mounts these with a home of its own.
// No access key is mapped here. A secret is written, never answered,
// but for a webhook's signing secret in the one answer that makes it.

const LAST_MESSAGES = 10

const NOT_FOUND = { error: 'Not found' }
const CHANGED = {
  error: 'This channel changed since you opened it. Reload the page and try again.',
}

const RULE_CHANGED = {
  error: 'This alert or its channels changed since you opened it. Reload the page and try again.',
}

/** A write that encrypts, on a server with nothing to encrypt with: refused in words. */
async function encrypting<T>(write: Promise<T>): Promise<T> {
  try {
    return await write
  } catch (error) {
    if (!(error instanceof NoEncryptionKeyError)) throw error
    const message = 'This instance has no encryption key, so it can’t save channels.'
    throw new HTTPException(409, { message })
  }
}

// Shapes and sizes only: what the values must be is `channelFieldProblems`.
const text = z.string().max(4_000)
const fieldsSchema = z.object({
  url: text.optional(),
  botToken: text.optional(),
  chatId: text.optional(),
  topicId: text.optional(),
  addresses: z.array(text).max(100).optional(),
  headers: z
    .array(z.object({ name: text, value: text.optional() }))
    .max(100)
    .optional(),
})
const kindSchema = z.enum(CHANNEL_KINDS as [ChannelKind, ...ChannelKind[]])
const newSchema = z.object({
  kind: kindSchema,
  name: text,
  fields: fieldsSchema,
  /** Failed runs and calls go to it, when it is the organization's first channel. */
  failures: z.boolean().default(false),
})
const changeSchema = z
  .object({
    name: text.optional(),
    enabled: z.boolean().optional(),
    fields: fieldsSchema.optional(),
    /** The channel's when it was opened. A switch is thrown whatever else changed. */
    revision: z.number().int().optional(),
  })
  .refine(
    ({ name, enabled, fields }) => [name, enabled, fields].some((value) => value !== undefined),
    'Nothing to change',
  )
  .refine(
    ({ name, fields, revision }) =>
      revision !== undefined || (name === undefined && fields === undefined),
    { path: ['revision'], message: 'Say which revision this changes' },
  )
const testNewSchema = z.object({ kind: kindSchema, fields: fieldsSchema })
const testSchema = z.object({ fields: fieldsSchema.optional() })
const ruleSchema = z
  .object({
    /** The alert's when it was opened; null when it had none. */
    version: z.string().max(64).nullable(),
    steps: z
      .array(z.array(z.string().max(64)).min(1).max(MAX_CHANNELS))
      .max(MAX_ALERT_STEPS)
      .refine((steps) => new Set(steps.flat()).size === steps.flat().length, 'Use a channel once'),
    /** Send nothing, not what the instance would by default either. */
    off: z.boolean().default(false),
  })
  .refine(({ steps, off }) => !off || steps.length === 0, 'Send nothing, or say where to')
const alertParam = z.object({
  kind: z.custom<AlertKind>((kind) => isAlertKind(String(kind)), 'Not an alert'),
})

/** Whose channels a set of these routes serves; who may use them is checked before. */
export interface ChannelHome {
  channels(c: Context<AppEnv>): NotificationChannelStore
  alerts(c: Context<AppEnv>): AlertStore
  /** What `channels` and `alerts` know them by. */
  owner(c: Context<AppEnv>): string
  /** The alerts channels can be chosen for. */
  kinds: readonly AlertKind[]
  /** Whether its email channels take its own members alone. */
  membersOnly(c: Context<AppEnv>): boolean
  /** Who a test message says can send alerts. */
  sender(c: Context<AppEnv>): { name: string; slug?: string }
  /** The alerts that go somewhere without a choice of its own. */
  defaults(c: Context<AppEnv>): Promise<readonly string[]>
  /** Whether there may be any, without looking. */
  sharedDefaults(c: Context<AppEnv>): boolean
  recordChannel(
    c: Context<AppEnv>,
    event: 'channel.create' | 'channel.update' | 'channel.new_secret' | 'channel.delete',
    channel: { name: string; kind: string },
  ): Promise<void>
  recordRule(c: Context<AppEnv>, kind: AlertKind, rule: AlertRuleChoice): Promise<void>
}

type AlertRuleChoice = Pick<AlertRuleSave, 'steps' | 'off'>

/** An organization's own: the one the request is in. */
const organizationHome: ChannelHome = {
  channels: (c) => c.get('db').notificationChannels,
  alerts: (c) => c.get('db').alerts,
  owner: (c) => c.get('organizationId'),
  kinds: ALERT_KINDS,
  membersOnly: (c) => c.get('alerts').membersOnly ?? false,
  sender: (c) => c.get('organization')!,
  async defaults(c) {
    const { stores } = c.get('alerts')
    const shared = (stores?.(c.get('db')) ?? []).map((store) => store.defaults?.() ?? [])
    return (await Promise.all(shared)).flat()
  },
  sharedDefaults: (c) => c.get('alerts').shared ?? false,
  /** By name and kind only: an address or a chat is as good as a secret. */
  recordChannel(c, event, channel) {
    const provider = CHANNEL_LABEL[channel.kind as ChannelKind]
    return recordAudit(c, { event, facts: { name: channel.name, provider } })
  },
  async recordRule(c, kind, { steps, off }) {
    const change =
      steps.length > 0 ? undefined : off ? 'Sends nothing' : 'Uses the instance default'
    await recordAudit(c, {
      event: 'alert.update',
      facts: { name: ALERT_LABEL[kind], ...(change && { change }) },
    })
  },
}

/** What the page reads, under `/org-page` for an organization's. */
export function createNotificationPages(home: ChannelHome = organizationHome) {
  const pages = new Hono<AppEnv>()

  pages.get('/notification-channels', async (c) => {
    const rows = await home.channels(c).list(home.owner(c))
    return c.json({ data: rows.map(channelRow), sharedDefaults: home.sharedDefaults(c) })
  })

  /** The kinds that can be added here. */
  pages.get('/notification-channels/options', (c) =>
    c.json({ kinds: c.get('alerts').kinds, membersOnly: home.membersOnly(c) }),
  )

  pages.get('/notification-channels/:id', async (c) => {
    const row = await home.channels(c).details(home.owner(c), c.req.param('id'))
    return row
      ? c.json({ ...channelDetails(row), membersOnly: home.membersOnly(c) })
      : c.json(NOT_FOUND, 404)
  })

  pages.get('/notification-channels/:id/messages', async (c) => {
    const rows = await home.alerts(c).messages(home.owner(c), c.req.param('id'), LAST_MESSAGES)
    return c.json({ data: rows.map(channelMessage) })
  })

  /** What deleting it changes. */
  pages.get('/notification-channels/:id/removal', async (c) => {
    const [uses, defaults] = await Promise.all([
      home.channels(c).uses(home.owner(c), c.req.param('id')),
      home.defaults(c),
    ])
    const alerts = home.kinds.filter((kind) => uses.some((use) => use.kind === kind))
    const removal: ChannelRemoval = {
      alerts: alerts.map((kind) => ({
        kind,
        stillGoesTo: uses.flatMap((use) =>
          use.kind === kind && use.other && use.otherEnabled ? [use.other] : [],
        ),
        // One switched off is still its own choice.
        ...(defaults.includes(kind) &&
          !uses.some((use) => use.kind === kind && use.other) && { toDefault: true }),
      })),
    }
    return c.json(removal)
  })

  pages.get('/notification-rules', async (c) => {
    const [rows, defaults] = await Promise.all([
      home.channels(c).rules(home.owner(c)),
      home.defaults(c),
    ])
    return c.json({ data: alertRules(home.kinds, rows, defaults) })
  })

  pages.get('/notification-rules/:kind', zValidator('param', alertParam), async (c) => {
    const { kind } = c.req.valid('param')
    if (!home.kinds.includes(kind)) return c.json(NOT_FOUND, 404)
    const [setup, defaults] = await Promise.all([
      home.channels(c).ruleOptions(home.owner(c), kind),
      home.defaults(c),
    ])
    return c.json(alertRuleOptions(kind, setup, defaults.includes(kind)))
  })

  return pages
}

function refused(c: Context<AppEnv>, problems: ChannelProblem[], prefix = '') {
  const details = problems.map(({ field, message }) => ({
    path: field === 'name' ? field : `${prefix}${field}`,
    message,
  }))
  return c.json({ error: 'Validation failed', details }, 422)
}

/** Why a kind can't be used here, or null. */
function unusable(c: Context<AppEnv>, kind: ChannelKind): string | null {
  if (c.get('alerts').kinds.includes(kind)) return null
  return kind === 'email'
    ? 'Email needs an email service. Ask an instance owner.'
    : `${CHANNEL_LABEL[kind]} can’t be used on this instance.`
}

interface Setup {
  target: ChannelTarget
  secrets: ChannelSecrets
}

/** What a channel holds, for an edit to go over; nothing when it can't be read. */
function savedSetup(row: NotificationChannelSecrets): Setup | undefined {
  const secrets = row.kind === 'email' ? {} : channelSecrets(row.secrets)
  return secrets ? { target: channelTarget(row.target), secrets } : undefined
}

/** `fields` over what is saved, or everything wrong with them. */
function setupOf(
  c: Context<AppEnv>,
  kind: ChannelKind,
  fields: ChannelFields,
  saved?: Setup,
): { setup: Setup } | { problems: ChannelProblem[] } {
  const httpHosts = c.get('alerts').allowsHttp
  const problems = channelFieldProblems(kind, fields, { httpHosts, saved: saved?.target })
  if (problems.length > 0) return { problems }
  return { setup: channelStored(kind, fields, new Date().toISOString(), saved) }
}

const written = ({ target, secrets }: Setup) => ({
  target: JSON.stringify(target),
  secrets: JSON.stringify(secrets),
})

const channelName = (name: string) => stripUnsafeText(name).trim()

/** 256 bits, shown once. */
const newSigningSecret = () => `whsec_${nanoid(43)}`

const withNewSecret = ({ target, secrets }: Setup, signingSecret: string): Setup => ({
  target: { ...target, secretSavedAt: new Date().toISOString() },
  secrets: { ...secrets, signingSecret },
})

/**
 * Addresses test emails may go to, an hour, from one organization: anyone can
 * be named in a channel, and a test needs no alert to happen.
 */
const TEST_EMAILS_PER_HOUR = 100

/** What the page changes, under `/notification-channels`. */
export function createNotificationChannelRoutes(home: ChannelHome = organizationHome) {
  const routes = new Hono<AppEnv>()
  const testEmails = createBudget({ windowMs: 60 * 60_000, max: TEST_EMAILS_PER_HOUR })

  const mayMail = (c: Context<AppEnv>, setup: Setup) =>
    testEmails.take(home.owner(c), setup.target.addresses?.length ?? 0)
  /**
   * What is wrong with the addresses an email goes to, or null. For the form: who left
   * since is judged again as an alert is sent.
   */
  async function outsider(
    c: Context<AppEnv>,
    { addresses }: Pick<ChannelTarget, 'addresses'>,
  ): Promise<ChannelProblem | null> {
    if (!addresses?.length || !home.membersOnly(c)) return null
    const [first] = await home.channels(c).outsiders(home.owner(c), addresses)
    if (first === undefined) return null
    const message = `${first.slice(0, 80)} isn’t a member of this organization.`
    return { field: 'addresses', message }
  }
  const TOO_MANY_TESTS = { error: 'That’s a lot of test emails. Try again in an hour.' }

  routes.post('/', zValidator('json', newSchema), async (c) => {
    const { kind, fields, failures, ...body } = c.req.valid('json')
    const blocked = unusable(c, kind)
    if (blocked) return c.json({ error: blocked }, 409)
    const name = channelName(body.name)
    const problems = channelProblems(
      { kind, name, ...fields },
      { httpHosts: c.get('alerts').allowsHttp },
    )
    if (problems.length > 0) return refused(c, problems, 'fields.')
    const stranger = await outsider(c, fields)
    if (stranger) return refused(c, [stranger], 'fields.')
    const now = new Date().toISOString()
    const signingSecret = kind === 'webhook' ? newSigningSecret() : undefined
    const plain = channelStored(kind, fields, now)
    const id = `chn_${nanoid()}`
    const created = await encrypting(
      home.channels(c).create({
        ...written(signingSecret ? withNewSecret(plain, signingSecret) : plain),
        id,
        organizationId: home.owner(c),
        kind,
        name,
        createdBy: c.get('userId'),
        now,
        limit: MAX_CHANNELS,
        firstAlerts: failures ? [...FAILURE_ALERTS] : [],
      }),
    )
    if (!created) {
      return c.json({ error: `You can have ${MAX_CHANNELS} channels. Delete one first.` }, 409)
    }
    await home.recordChannel(c, 'channel.create', { name, kind })
    return c.json({ id, ...(signingSecret && { signingSecret }) }, 201)
  })

  /** A test before anything is saved. */
  routes.post('/test', zValidator('json', testNewSchema), async (c) => {
    const { kind, fields } = c.req.valid('json')
    const blocked = unusable(c, kind)
    if (blocked) return c.json({ error: blocked }, 409)
    const made = setupOf(c, kind, fields)
    if ('problems' in made) return refused(c, made.problems, 'fields.')
    const stranger = await outsider(c, made.setup.target)
    if (stranger) return refused(c, [stranger], 'fields.')
    if (!mayMail(c, made.setup)) return c.json(TOO_MANY_TESTS, 429)
    const result = await c
      .get('alerts')
      .test({ id: 'unsaved', kind, ...made.setup }, home.sender(c))
    return c.json({ error: result.ok ? null : result.reason })
  })

  /** A test of a saved channel, with `fields` typed over it when given; those are not saved. */
  routes.post('/:id/test', zValidator('json', testSchema), async (c) => {
    const channels = home.channels(c)
    const owner = home.owner(c)
    const row = await channels.forWriting(owner, c.req.param('id'))
    if (!row) return c.json(NOT_FOUND, 404)
    const { fields } = c.req.valid('json')
    const kind = row.kind as ChannelKind
    const saved = savedSetup(row)
    const made = fields
      ? setupOf(c, kind, fields, saved)
      : { setup: saved ?? { target: {}, secrets: {} } }
    if ('problems' in made) return refused(c, made.problems, 'fields.')
    const stranger = await outsider(c, made.setup.target)
    if (stranger) return refused(c, [stranger], 'fields.')
    if (!mayMail(c, made.setup)) return c.json(TOO_MANY_TESTS, 429)
    const result = await c.get('alerts').test({ id: row.id, kind, ...made.setup }, home.sender(c))
    const error = result.ok ? null : result.reason
    if (!fields) {
      const at = new Date().toISOString()
      await channels.recordTest(owner, row.id, { error, at, stored: row.stored })
    }
    return c.json({ error })
  })

  /** Answers nothing, or the signing secret it had to make. */
  routes.patch('/:id', zValidator('json', changeSchema), async (c) => {
    const channels = home.channels(c)
    const owner = home.owner(c)
    const { fields, enabled, revision, ...body } = c.req.valid('json')
    const name = body.name === undefined ? undefined : channelName(body.name)
    const badName = name === undefined ? null : channelNameProblem(name)
    if (badName) return refused(c, [{ field: 'name', message: badName }])
    const row = await channels.forWriting(owner, c.req.param('id'))
    if (!row) return c.json(NOT_FOUND, 404)
    const saved = savedSetup(row)
    const made = fields && setupOf(c, row.kind as ChannelKind, fields, saved)
    if (made && 'problems' in made) return refused(c, made.problems, 'fields.')
    const stranger = made && (await outsider(c, made.setup.target))
    if (stranger) return refused(c, [stranger], 'fields.')
    // Set up anew over details nobody can read: the old signing secret went with them.
    const signingSecret = made && !saved && row.kind === 'webhook' ? newSigningSecret() : undefined
    const setup = made && (signingSecret ? withNewSecret(made.setup, signingSecret) : made.setup)
    const updated = await encrypting(
      channels.update(owner, row.id, {
        name,
        enabled,
        ...((name !== undefined || fields) && { opened: revision }),
        ...(setup && { setup: { ...written(setup), stored: row.stored, clearLast: true } }),
        now: new Date().toISOString(),
      }),
    )
    if (!updated) return c.json(CHANGED, 409)
    await home.recordChannel(c, 'channel.update', { name: name ?? row.name, kind: row.kind })
    if (!signingSecret) return c.body(null, 204)
    await home.recordChannel(c, 'channel.new_secret', { name: name ?? row.name, kind: row.kind })
    return c.json({ signingSecret })
  })

  /** A new signing secret in place of the old one, which stops at once. */
  routes.post('/:id/secret', async (c) => {
    const channels = home.channels(c)
    const owner = home.owner(c)
    const row = await channels.forWriting(owner, c.req.param('id'))
    if (!row || row.kind !== 'webhook') return c.json(NOT_FOUND, 404)
    const saved = savedSetup(row)
    if (!saved) {
      return c.json({ error: 'The saved details can’t be read. Enter them again.' }, 409)
    }
    const signingSecret = newSigningSecret()
    const updated = await encrypting(
      channels.update(owner, row.id, {
        setup: {
          ...written(withNewSecret(saved, signingSecret)),
          stored: row.stored,
          clearLast: false,
        },
        now: new Date().toISOString(),
      }),
    )
    if (!updated) return c.json(CHANGED, 409)
    await home.recordChannel(c, 'channel.new_secret', row)
    return c.json({ signingSecret })
  })

  routes.delete('/:id', async (c) => {
    const gone = await home.channels(c).delete(home.owner(c), c.req.param('id'))
    if (!gone) return c.json(NOT_FOUND, 404)
    await home.recordChannel(c, 'channel.delete', gone)
    return c.body(null, 204)
  })

  return routes
}

/** Where each alert goes, under `/notification-rules`. */
export function createNotificationRuleRoutes(home: ChannelHome = organizationHome) {
  const routes = new Hono<AppEnv>()

  /** No steps leaves an alert to the instance's default, or stops it when `off`. */
  routes.put(
    '/:kind',
    zValidator('param', alertParam),
    zValidator('json', ruleSchema),
    async (c) => {
      const { kind } = c.req.valid('param')
      if (!home.kinds.includes(kind)) return c.json(NOT_FOUND, 404)
      const { version: opened, ...choice } = c.req.valid('json')
      const saved = await home
        .channels(c)
        .saveRule(home.owner(c), kind, { opened, version: nanoid(), ...choice })
      if (!saved) return c.json(RULE_CHANGED, 409)
      await home.recordRule(c, kind, choice)
      return c.body(null, 204)
    },
  )

  return routes
}

/** What asks the person to confirm it is them, wherever these are mounted. */
export const CONFIRMED_CHANNEL_WRITES = [
  ['POST', '/notification-channels'],
  ['PATCH', '/notification-channels/:id'],
  ['DELETE', '/notification-channels/:id'],
  ['POST', '/notification-channels/:id/secret'],
  ['PUT', '/notification-rules/:kind'],
] as const

/** Each calls an address someone typed, so their limit is a stricter one. */
export const CHANNEL_TESTS = ['/notification-channels/test', '/notification-channels/:id/test']

/** What is saved, sent with something typed: confirmed as a change is, though nothing is kept. */
export const confirmTypedTest: MiddlewareHandler<AppEnv> = async (c, next) => {
  const body = (await c.req.json().catch(() => null)) as { fields?: unknown } | null
  return body?.fields ? requireConfirmed(c, next) : next()
}
