import type { Hono, MiddlewareHandler } from 'hono'
import { z } from 'zod'
import { NoEncryptionKeyError } from '@awaitstep/db'
import type {
  InstanceAssistant,
  InstanceNotifications,
  InstanceStore,
} from '@awaitstep/db/self-host'
import { OWNERS_ONLY } from '@awaitstep/ir/self-host'
import {
  MODEL_CHANGED,
  checkedModel,
  modelSchema,
  modelView,
  providerOptions,
} from '../assistant/model-settings.js'
import { modelClient } from '../assistant/model/client.js'
import { ASSISTANT_PROVIDERS } from '../assistant/model/providers.js'
import { providerName, type AssistantOptions } from '../assistant/runtime.js'
import { zValidator } from '../lib/validation.js'
import { requireConfirmed } from '../middleware/confirm.js'
import { createRateLimiter } from '../middleware/rate-limit.js'
import { NO_KEY_TO_SAVE_WITH } from '../routes/assistant-settings.js'
import type { AppEnv } from '../types.js'
import { recordInstanceAudit } from './audit.js'

/** The parts of the Assistant the instance's own model is checked with. */
export type InstanceAssistantOptions = Pick<
  AssistantOptions,
  'providers' | 'client' | 'instanceFetch'
>

/** The Assistant tab of Instance settings: the model for organizations without their own. */
export function mountInstanceAssistant(
  router: Hono<AppEnv>,
  store: InstanceStore,
  assistant: InstanceAssistant,
  alerts: InstanceNotifications['alerts'],
  options: InstanceAssistantOptions = {},
): void {
  const providers = options.providers ?? ASSISTANT_PROVIDERS
  const ownersOnly: MiddlewareHandler<AppEnv> = async (c, next) =>
    (await store.isOwnerId(c.get('userId'))) ? next() : c.json({ error: OWNERS_ONLY }, 403)
  router.use('/assistant/*', ownersOnly)
  router.on(
    ['PUT', 'DELETE'],
    ['/assistant/model', '/assistant/model/off'],
    requireConfirmed,
    createRateLimiter({ windowMs: 60_000, max: 10, keyGenerator: (c) => c.get('userId') }),
  )

  const record = (userId: string, ip: string | undefined, change = 'Model for the Assistant') =>
    recordInstanceAudit(
      store,
      {
        userId,
        event: 'instance.update',
        facts: { name: '', change },
        ip,
      },
      alerts,
    )

  router.get('/assistant/model', async (c) => {
    const model = await assistant.get(c.get('userId'))
    return c.json({ model: model && { ...modelView(providers, model), off: model.off } })
  })
  router.get('/assistant/providers', (c) => c.json({ data: providerOptions(providers) }))

  router.put('/assistant/model', zValidator('json', modelSchema), async (c) => {
    const userId = c.get('userId')
    const checked = await checkedModel(c.req.valid('json'), {
      providers,
      client: options.client ?? modelClient,
      // The owner's own server: a model beside it is one of the reasons to set this.
      fetch: options.instanceFetch ?? ((input, init) => fetch(input, init)),
      privateAllowed: true,
      stored: () => assistant.forEdit(userId),
      setBy: userId,
    })
    if ('error' in checked) return c.json({ error: checked.error }, 422)
    try {
      if (!(await assistant.save(userId, checked.write))) {
        return c.json({ error: MODEL_CHANGED }, 409)
      }
    } catch (error) {
      if (!(error instanceof NoEncryptionKeyError)) throw error
      return c.json({ error: NO_KEY_TO_SAVE_WITH }, 409)
    }
    await record(userId, c.get('clientIp'))
    return c.body(null, 204)
  })

  router.put(
    '/assistant/model/off',
    zValidator('json', z.object({ off: z.boolean() })),
    async (c) => {
      const userId = c.get('userId')
      const { off } = c.req.valid('json')
      const model = await assistant.setOff(userId, off)
      if (!model) return c.json({ error: 'Not found' }, 404)
      const provider = providers.find((p) => p.id === model.provider)
      const name = provider ? providerName(provider, model.address) : model.provider
      await record(userId, c.get('clientIp'), `${name}, turned ${off ? 'off' : 'on'}`)
      return c.body(null, 204)
    },
  )

  router.delete(
    '/assistant/model',
    zValidator('json', z.object({ opened: z.string().min(1).max(64) })),
    async (c) => {
      const userId = c.get('userId')
      if (!(await assistant.remove(userId, c.req.valid('json').opened))) {
        return c.json({ error: MODEL_CHANGED }, 409)
      }
      await record(userId, c.get('clientIp'))
      return c.body(null, 204)
    },
  )
}
