import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { modelView } from '../assistant/model-settings.js'
import { providerName, type AssistantRuntime } from '../assistant/runtime.js'
import { recordAudit } from '../lib/audit.js'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'

/** Turns a connected provider on or off; answers false when it is not there. */
export async function switchProvider(
  c: Context<AppEnv>,
  { providers, store }: AssistantRuntime,
  id: string,
  off: boolean,
): Promise<boolean> {
  const organizationId = c.get('organizationId')
  const model = await store.assistantSettings.setModelOff(organizationId, id, off)
  if (!model) return false
  const provider = providers.find((p) => p.id === model.provider)
  const name = provider ? providerName(provider, model.address) : model.provider
  // A key's request carries no organization name.
  const organization =
    c.get('organization') ??
    (await c.get('db').getOrganizationIfMember(c.get('userId'), { id: organizationId }))
  await recordAudit(c, {
    event: 'assistant.model',
    facts: {
      name: organization?.name ?? '',
      change: `${name}, turned ${off ? 'off' : 'on'}`,
    },
  })
  return true
}

/**
 * The Assistant's providers for an access key: which there are, and their
 * switch. Connecting, changing and removing one handles its key, and stays
 * a person's.
 */
export function createAssistantProviderRoutes(runtime: AssistantRuntime) {
  const routes = new Hono<AppEnv>()

  routes.get('/', async (c) => {
    const { models } = await runtime.store.assistantSettings.get(c.get('organizationId'))
    return c.json({
      data: models.map((model) => {
        const { providerName: name } = modelView(runtime.providers, model)
        return { id: model.id, name, models: model.models, off: model.off }
      }),
    })
  })

  routes.patch('/:id', zValidator('json', z.object({ off: z.boolean() })), async (c) => {
    const id = c.req.param('id')
    const { off } = c.req.valid('json')
    const found = await switchProvider(c, runtime, id, off)
    return found ? c.json({ id, off }) : c.json({ error: 'Not found' }, 404)
  })

  return routes
}
