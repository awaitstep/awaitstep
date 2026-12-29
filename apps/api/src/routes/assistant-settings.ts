import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import { NoEncryptionKeyError, type AssistantOwnModelWrite } from '@awaitstep/db'
import {
  ASSISTANT_USAGE_DAYS,
  freeAssistantName,
  isOrgAdmin,
  type AssistantModelUsage,
  type AssistantSettings,
  type AssistantUsage,
  type AssistantWorkflowUsage,
} from '@awaitstep/ir'
import {
  MODEL_CHANGED,
  checkedModel,
  modelView,
  ownModelSchema,
  providerOptions,
  type ModelInput,
} from '../assistant/model-settings.js'
import { providerName, type AssistantRuntime } from '../assistant/runtime.js'
import { recordAudit } from '../lib/audit.js'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'
import { switchProvider } from './assistant-providers.js'

/** What a save says on a server that has nothing to encrypt the key with. */
export const NO_KEY_TO_SAVE_WITH =
  'This instance has no encryption key, so it can’t save the API key.'

const NAME_TAKEN = 'Another provider already has this name.'

/** The most rows of what was used; the ones that used the most. */
const USAGE_SHOWN = 100

const usageSchema = z.object({
  days: z.coerce.number().refine((days) => ASSISTANT_USAGE_DAYS.some((each) => each === days)),
})

/** The first of the last `days` days, today included. */
function firstDay(days: number): string {
  return new Date(Date.now() - (days - 1) * 24 * 60 * 60_000).toISOString().slice(0, 10)
}

function page<Row>(rows: Row[]): AssistantUsage<Row> {
  return { data: rows.slice(0, USAGE_SHOWN), more: rows.length > USAGE_SHOWN }
}

const managers: MiddlewareHandler<AppEnv> = async (c, next) => {
  const role = c.get('orgRole')
  if (role && isOrgAdmin(role)) return next()
  return c.json({ error: 'Only organization owners and admins can change this' }, 403)
}

/** An organization's models for the Assistant, and its switch: its owners' and admins'. */
export function createAssistantSettingsRoutes(runtime: AssistantRuntime) {
  const { providers, client, store } = runtime
  const settings = new Hono<AppEnv>()
  settings.use('*', managers)

  const nameOf = (c: Context<AppEnv>) => c.get('organization')?.name ?? ''

  /** What one goes by when nobody typed a name. */
  async function nameFor(c: Context<AppEnv>, input: ModelInput, id?: string): Promise<string> {
    const { models } = await store.assistantSettings.get(c.get('organizationId'))
    const kept = models.find((model) => model.id === id)
    if (kept) return kept.name
    const provider = providers.find((p) => p.id === input.provider)
    return freeAssistantName(
      provider ? providerName(provider, input.address ?? null) : input.provider,
      models.map(({ name }) => name),
    )
  }

  settings.get('/', async (c) => {
    const [{ off, models }, instanceModel] = await Promise.all([
      store.assistantSettings.get(c.get('organizationId')),
      c.get('policy').assistantModel(),
    ])
    const body: AssistantSettings = {
      off,
      models: models.map((model) => ({
        id: model.id,
        name: model.name,
        off: model.off,
        ...modelView(providers, model),
      })),
      instanceModel: instanceModel !== null,
    }
    return c.json(body)
  })

  settings.get('/usage/models', zValidator('query', usageSchema), async (c) => {
    const { days } = c.req.valid('query')
    const rows = await store.assistantUsage.byModel(
      c.get('organizationId'),
      firstDay(days),
      USAGE_SHOWN + 1,
    )
    const body: AssistantUsage<AssistantModelUsage> = page(rows)
    return c.json(body)
  })

  settings.get('/usage/workflows', zValidator('query', usageSchema), async (c) => {
    const { days } = c.req.valid('query')
    const rows = await store.assistantUsage.byWorkflow(
      c.get('organizationId'),
      firstDay(days),
      USAGE_SHOWN + 1,
    )
    const body: AssistantUsage<AssistantWorkflowUsage> = page(rows)
    return c.json(body)
  })

  settings.get('/providers', (c) => c.json({ data: providerOptions(providers) }))

  /** Tests what was typed, then writes it as `save` says; answers the refusal, or null once saved. */
  async function tested(
    c: Context<AppEnv>,
    { name: typed, ...input }: ModelInput & { name?: string },
    save: (write: AssistantOwnModelWrite) => Promise<string | null>,
    id?: string,
  ): Promise<Response | null> {
    const name = typed ?? (await nameFor(c, input, id))
    const checked = await checkedModel(input, {
      name,
      providers,
      client,
      fetch: c.get('publicFetch') ?? ((request, init) => fetch(request, init)),
      privateAllowed: false,
      stored: async () =>
        id ? store.assistantSettings.forEdit(c.get('organizationId'), id) : null,
      setBy: c.get('userId'),
    })
    if ('error' in checked) return c.json({ error: checked.error }, 422)
    const { write } = checked
    try {
      const refused = await save({ ...write, name })
      if (refused) return c.json({ error: refused }, 409)
    } catch (error) {
      if (!(error instanceof NoEncryptionKeyError)) throw error
      return c.json({ error: NO_KEY_TO_SAVE_WITH }, 409)
    }
    const change = `${name}, ${write.models.join(', ')}${write.key ? ', new key' : ''}`
    await recordAudit(c, { event: 'assistant.model', facts: { name: nameOf(c), change } })
    return null
  }

  settings.post('/models', zValidator('json', ownModelSchema), async (c) => {
    const id = nanoid()
    const refused = await tested(c, { ...c.req.valid('json'), opened: null }, async (write) => {
      const added = await store.assistantSettings.addModel(c.get('organizationId'), id, write)
      return added ? null : NAME_TAKEN
    })
    return refused ?? c.json({ id }, 201)
  })

  settings.put('/models/:id', zValidator('json', ownModelSchema), async (c) => {
    const id = c.req.param('id')
    const refused = await tested(
      c,
      c.req.valid('json'),
      async (write) => {
        const saved = await store.assistantSettings.editModel(c.get('organizationId'), id, write)
        return saved === 'saved' ? null : saved === 'named' ? NAME_TAKEN : MODEL_CHANGED
      },
      id,
    )
    return refused ?? c.body(null, 204)
  })

  settings.delete(
    '/models/:id',
    zValidator('json', z.object({ opened: z.string().min(1).max(64) })),
    async (c) => {
      const { opened } = c.req.valid('json')
      const name = await store.assistantSettings.removeModel(
        c.get('organizationId'),
        c.req.param('id'),
        opened,
      )
      if (name === null) return c.json({ error: MODEL_CHANGED }, 409)
      await recordAudit(c, {
        event: 'assistant.model',
        facts: { name: nameOf(c), change: `${name}, removed` },
      })
      return c.body(null, 204)
    },
  )

  settings.put('/models/:id/off', zValidator('json', z.object({ off: z.boolean() })), async (c) => {
    const { off } = c.req.valid('json')
    const found = await switchProvider(c, runtime, c.req.param('id'), off)
    return found ? c.body(null, 204) : c.json({ error: 'Not found' }, 404)
  })

  settings.put('/off', zValidator('json', z.object({ off: z.boolean() })), async (c) => {
    const { off } = c.req.valid('json')
    await store.assistantSettings.setOff(c.get('organizationId'), off)
    await recordAudit(c, {
      event: off ? 'assistant.off' : 'assistant.on',
      facts: { name: nameOf(c) },
    })
    return c.body(null, 204)
  })

  return settings
}
