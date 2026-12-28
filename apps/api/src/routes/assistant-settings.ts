import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { z } from 'zod'
import { NoEncryptionKeyError } from '@awaitstep/db'
import { isOrgAdmin, type AssistantSettings } from '@awaitstep/ir'
import {
  MODEL_CHANGED,
  checkedModel,
  modelSchema,
  modelView,
  providerOptions,
} from '../assistant/model-settings.js'
import type { AssistantRuntime } from '../assistant/runtime.js'
import { recordAudit } from '../lib/audit.js'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'

/** What a save says on a server that has nothing to encrypt the key with. */
export const NO_KEY_TO_SAVE_WITH =
  'This instance has no encryption key, so it can’t save the API key.'

const managers: MiddlewareHandler<AppEnv> = async (c, next) => {
  const role = c.get('orgRole')
  if (role && isOrgAdmin(role)) return next()
  return c.json({ error: 'Only organization owners and admins can change this' }, 403)
}

/** An organization's model for the Assistant, and its switch: its owners' and admins'. */
export function createAssistantSettingsRoutes(runtime: AssistantRuntime) {
  const { providers, client, store } = runtime
  const settings = new Hono<AppEnv>()
  settings.use('*', managers)

  const nameOf = (c: Context<AppEnv>) => c.get('organization')?.name ?? ''

  settings.get('/', async (c) => {
    const [{ off, model }, instanceModel] = await Promise.all([
      store.assistantSettings.get(c.get('organizationId')),
      c.get('policy').assistantModel(),
    ])
    const body: AssistantSettings = {
      off,
      model: modelView(providers, model),
      instanceModel: instanceModel !== null,
    }
    return c.json(body)
  })

  settings.get('/providers', (c) => c.json({ data: providerOptions(providers) }))

  settings.put('/model', zValidator('json', modelSchema), async (c) => {
    const organizationId = c.get('organizationId')
    const checked = await checkedModel(c.req.valid('json'), {
      providers,
      client,
      fetch: c.get('publicFetch') ?? ((input, init) => fetch(input, init)),
      privateAllowed: false,
      stored: async () => (await store.assistantSettings.forUse(organizationId)).model,
      setBy: c.get('userId'),
    })
    if ('error' in checked) return c.json({ error: checked.error }, 422)
    const { write } = checked
    try {
      if (!(await store.assistantSettings.saveModel(organizationId, write))) {
        return c.json({ error: MODEL_CHANGED }, 409)
      }
    } catch (error) {
      if (!(error instanceof NoEncryptionKeyError)) throw error
      return c.json({ error: NO_KEY_TO_SAVE_WITH }, 409)
    }
    const provider = providers.find((p) => p.id === write.provider)!.name
    const change = `${provider}, ${write.model}${write.key ? ', new key' : ''}`
    await recordAudit(c, { event: 'assistant.model', facts: { name: nameOf(c), change } })
    return c.body(null, 204)
  })

  settings.delete(
    '/model',
    zValidator('json', z.object({ opened: z.string().min(1).max(64) })),
    async (c) => {
      const { opened } = c.req.valid('json')
      if (!(await store.assistantSettings.removeModel(c.get('organizationId'), opened))) {
        return c.json({ error: MODEL_CHANGED }, 409)
      }
      await recordAudit(c, {
        event: 'assistant.model',
        facts: { name: nameOf(c), change: 'Removed' },
      })
      return c.body(null, 204)
    },
  )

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
