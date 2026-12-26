import { Hono, type Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import { NoEncryptionKeyError, type NotificationChannelSecrets } from '@awaitstep/db'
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
  type AlertRuleOptions,
  type AuditEventCode,
  type ChannelFields,
  type ChannelKind,
  type ChannelProblem,
  type ChannelRemoval,
  type ChannelSecrets,
  type ChannelTarget,
} from '@awaitstep/ir'
import { recordAudit } from '../lib/audit.js'
import {
  alertRules,
  alertSteps,
  channelDetails,
  channelMessage,
  channelRow,
  channelSecrets,
  channelTarget,
} from '../lib/channel-records.js'
import { zValidator } from '../lib/validation.js'
import { createBudget } from '../middleware/rate-limit.js'
import type { AppEnv } from '../types.js'

// An organization's notification channels, for its owners and admins in the
// dashboard: no API key is mapped here. A secret is written, never answered,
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
const ruleSchema = z.object({
  /** The alert's when it was opened; null when it had none. */
  version: z.string().max(64).nullable(),
  steps: z
    .array(z.array(z.string().max(64)).min(1).max(MAX_CHANNELS))
    .max(MAX_ALERT_STEPS)
    .refine((steps) => new Set(steps.flat()).size === steps.flat().length, 'Use a channel once'),
})
const alertParam = z.object({ kind: z.string().refine(isAlertKind, 'Not an alert') })

/** What the page reads, under `/org-page`. */
export const notificationPages = new Hono<AppEnv>()

notificationPages.get('/notification-channels', async (c) => {
  const rows = await c.get('db').notificationChannels.list(c.get('organizationId'))
  return c.json({ data: rows.map(channelRow) })
})

/** The kinds that can be added here. */
notificationPages.get('/notification-channels/options', (c) =>
  c.json({ kinds: c.get('alerts').kinds }),
)

notificationPages.get('/notification-channels/:id', async (c) => {
  const row = await c
    .get('db')
    .notificationChannels.details(c.get('organizationId'), c.req.param('id'))
  return row ? c.json(channelDetails(row)) : c.json(NOT_FOUND, 404)
})

notificationPages.get('/notification-channels/:id/messages', async (c) => {
  const rows = await c
    .get('db')
    .alerts.messages(c.get('organizationId'), c.req.param('id'), LAST_MESSAGES)
  return c.json({ data: rows.map(channelMessage) })
})

/** What deleting it changes. */
notificationPages.get('/notification-channels/:id/removal', async (c) => {
  const uses = await c
    .get('db')
    .notificationChannels.uses(c.get('organizationId'), c.req.param('id'))
  const alerts = ALERT_KINDS.filter((kind) => uses.some((use) => use.kind === kind))
  const removal: ChannelRemoval = {
    alerts: alerts.map((kind) => ({
      kind,
      stillGoesTo: uses.flatMap((use) => (use.kind === kind && use.other ? [use.other] : [])),
    })),
  }
  return c.json(removal)
})

notificationPages.get('/notification-rules', async (c) => {
  const rows = await c.get('db').notificationChannels.rules(c.get('organizationId'))
  return c.json({ data: alertRules(rows) })
})

notificationPages.get('/notification-rules/:kind', zValidator('param', alertParam), async (c) => {
  const { kind } = c.req.valid('param')
  const rows = await c.get('db').notificationChannels.ruleOptions(c.get('organizationId'), kind)
  const all = rows.map(({ id, name, kind, enabled, position }) => ({
    position,
    channel: { id, name, kind: kind as ChannelKind, enabled },
  }))
  const options: AlertRuleOptions = {
    kind: kind as AlertKind,
    version: rows[0]?.version ?? null,
    steps: alertSteps(
      all.flatMap(({ position, channel }) => (position === null ? [] : [{ position, channel }])),
    ),
    channels: all.map(({ channel }) => channel),
  }
  return c.json(options)
})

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

/** By name and kind only: an address or a chat is as good as a secret. */
function auditChannel(
  c: Context<AppEnv>,
  event: AuditEventCode,
  channel: { name: string; kind: string },
) {
  const provider = CHANNEL_LABEL[channel.kind as ChannelKind]
  return recordAudit(c, { event, facts: { name: channel.name, provider } })
}

/**
 * Addresses test emails may go to, an hour, from one organization: anyone can
 * be named in a channel, and a test needs no alert to happen.
 */
const TEST_EMAILS_PER_HOUR = 100

/** What the page changes, under `/notification-channels`. */
export function createNotificationChannelRoutes() {
  const routes = new Hono<AppEnv>()
  const testEmails = createBudget({ windowMs: 60 * 60_000, max: TEST_EMAILS_PER_HOUR })

  const mayMail = (c: Context<AppEnv>, setup: Setup) =>
    testEmails.take(c.get('organizationId'), setup.target.addresses?.length ?? 0)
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
    const now = new Date().toISOString()
    const signingSecret = kind === 'webhook' ? newSigningSecret() : undefined
    const plain = channelStored(kind, fields, now)
    const id = `chn_${nanoid()}`
    const created = await encrypting(
      c.get('db').notificationChannels.create({
        ...written(signingSecret ? withNewSecret(plain, signingSecret) : plain),
        id,
        organizationId: c.get('organizationId'),
        kind,
        name,
        createdBy: c.get('userId'),
        now,
        limit: MAX_CHANNELS,
        firstAlerts: failures ? [...FAILURE_ALERTS] : [],
      }),
    )
    if (!created) {
      return c.json(
        { error: `An organization can have ${MAX_CHANNELS} channels. Delete one first.` },
        409,
      )
    }
    await auditChannel(c, 'channel.create', { name, kind })
    return c.json({ id, ...(signingSecret && { signingSecret }) }, 201)
  })

  /** A test before anything is saved. */
  routes.post('/test', zValidator('json', testNewSchema), async (c) => {
    const { kind, fields } = c.req.valid('json')
    const blocked = unusable(c, kind)
    if (blocked) return c.json({ error: blocked }, 409)
    const made = setupOf(c, kind, fields)
    if ('problems' in made) return refused(c, made.problems, 'fields.')
    const organization = c.get('organization')!
    if (!mayMail(c, made.setup)) return c.json(TOO_MANY_TESTS, 429)
    const result = await c.get('alerts').test({ id: 'unsaved', kind, ...made.setup }, organization)
    return c.json({ error: result.ok ? null : result.reason })
  })

  /** A test of a saved channel, with `fields` typed over it when given; those are not saved. */
  routes.post('/:id/test', zValidator('json', testSchema), async (c) => {
    const channels = c.get('db').notificationChannels
    const organizationId = c.get('organizationId')
    const row = await channels.forWriting(organizationId, c.req.param('id'))
    if (!row) return c.json(NOT_FOUND, 404)
    const { fields } = c.req.valid('json')
    const kind = row.kind as ChannelKind
    const saved = savedSetup(row)
    const made = fields
      ? setupOf(c, kind, fields, saved)
      : { setup: saved ?? { target: {}, secrets: {} } }
    if ('problems' in made) return refused(c, made.problems, 'fields.')
    if (!mayMail(c, made.setup)) return c.json(TOO_MANY_TESTS, 429)
    const result = await c
      .get('alerts')
      .test(
        { id: row.id, kind, ...made.setup },
        { name: row.organizationName, slug: row.organizationSlug },
      )
    const error = result.ok ? null : result.reason
    if (!fields) {
      const at = new Date().toISOString()
      await channels.recordTest(organizationId, row.id, { error, at, stored: row.stored })
    }
    return c.json({ error })
  })

  /** Answers nothing, or the signing secret it had to make. */
  routes.patch('/:id', zValidator('json', changeSchema), async (c) => {
    const channels = c.get('db').notificationChannels
    const organizationId = c.get('organizationId')
    const { fields, enabled, revision, ...body } = c.req.valid('json')
    const name = body.name === undefined ? undefined : channelName(body.name)
    const badName = name === undefined ? null : channelNameProblem(name)
    if (badName) return refused(c, [{ field: 'name', message: badName }])
    const row = await channels.forWriting(organizationId, c.req.param('id'))
    if (!row) return c.json(NOT_FOUND, 404)
    const saved = savedSetup(row)
    const made = fields && setupOf(c, row.kind as ChannelKind, fields, saved)
    if (made && 'problems' in made) return refused(c, made.problems, 'fields.')
    // Set up anew over details nobody can read: the old signing secret went with them.
    const signingSecret = made && !saved && row.kind === 'webhook' ? newSigningSecret() : undefined
    const setup = made && (signingSecret ? withNewSecret(made.setup, signingSecret) : made.setup)
    const updated = await encrypting(
      channels.update(organizationId, row.id, {
        name,
        enabled,
        ...((name !== undefined || fields) && { opened: revision }),
        ...(setup && { setup: { ...written(setup), stored: row.stored, clearLast: true } }),
        now: new Date().toISOString(),
      }),
    )
    if (!updated) return c.json(CHANGED, 409)
    await auditChannel(c, 'channel.update', { name: name ?? row.name, kind: row.kind })
    if (!signingSecret) return c.body(null, 204)
    await auditChannel(c, 'channel.new_secret', { name: name ?? row.name, kind: row.kind })
    return c.json({ signingSecret })
  })

  /** A new signing secret in place of the old one, which stops at once. */
  routes.post('/:id/secret', async (c) => {
    const channels = c.get('db').notificationChannels
    const organizationId = c.get('organizationId')
    const row = await channels.forWriting(organizationId, c.req.param('id'))
    if (!row || row.kind !== 'webhook') return c.json(NOT_FOUND, 404)
    const saved = savedSetup(row)
    if (!saved) {
      return c.json({ error: 'The saved details can’t be read. Enter them again.' }, 409)
    }
    const signingSecret = newSigningSecret()
    const updated = await encrypting(
      channels.update(organizationId, row.id, {
        setup: {
          ...written(withNewSecret(saved, signingSecret)),
          stored: row.stored,
          clearLast: false,
        },
        now: new Date().toISOString(),
      }),
    )
    if (!updated) return c.json(CHANGED, 409)
    await auditChannel(c, 'channel.new_secret', row)
    return c.json({ signingSecret })
  })

  routes.delete('/:id', async (c) => {
    const gone = await c
      .get('db')
      .notificationChannels.delete(c.get('organizationId'), c.req.param('id'))
    if (!gone) return c.json(NOT_FOUND, 404)
    await auditChannel(c, 'channel.delete', gone)
    return c.body(null, 204)
  })

  return routes
}

export const notificationRules = new Hono<AppEnv>()

/** Where an alert goes; no steps stops it. */
notificationRules.put(
  '/:kind',
  zValidator('param', alertParam),
  zValidator('json', ruleSchema),
  async (c) => {
    const { kind } = c.req.valid('param')
    const { version: opened, steps } = c.req.valid('json')
    const saved = await c.get('db').notificationChannels.saveRule(c.get('organizationId'), kind, {
      opened,
      version: nanoid(),
      steps,
    })
    if (!saved) return c.json(RULE_CHANGED, 409)
    await recordAudit(c, {
      event: 'alert.update',
      facts: {
        name: ALERT_LABEL[kind as AlertKind],
        ...(steps.length === 0 && { change: 'Stopped' }),
      },
    })
    return c.body(null, 204)
  },
)
