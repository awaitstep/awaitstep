// Has each provider build a workflow with the Assistant, and says which did.
// A provider stays in `assistant/model/providers.ts` only while it passes.
//
//   ANTHROPIC_API_KEY=… OPENAI_API_KEY=… DEEPSEEK_API_KEY=… pnpm --filter @awaitstep/api check:assistant-models
//
// Those without a key are skipped; `-- gemini groq` checks only the ones named,
// `-- groq=model-id` with another model. The app runs in this process on a
// database in memory: nothing is deployed, and each check costs one short chat.

import { bundledNodeDefinitions, type AssistantChat } from '@awaitstep/ir'
import { ASSISTANT_PROVIDERS, type AssistantProvider } from '../assistant/model/providers.js'
import { buildNodeRegistry } from '../lib/node-registry.js'
import { createTokenCrypto } from '../lib/token-crypto.js'
import { createSqliteApp, seedAcme } from '../__tests__/sqlite-app.js'

const MESSAGE =
  'Build a workflow called "Payment reminder": wait 3 days, then POST to https://example.com/remind with the invoiceId it was started with. Just build it, don’t ask me anything.'
const NEXT = 'What does it do? Answer in one sentence.'
const PLACE = 'org=acme&project=project-101&workspace=sales'

interface Outcome {
  passed: boolean
  detail: string
}

async function check(provider: AssistantProvider, model: string, key: string): Promise<Outcome> {
  const h = createSqliteApp({
    tokenCrypto: await createTokenCrypto('ab'.repeat(32)),
    nodeRegistry: buildNodeRegistry({ definitions: [...bundledNodeDefinitions], templates: {} }),
    publicFetch: fetch,
  })
  await seedAcme(h)
  await h.adapter.assistantSettings.addModel('org-acme', 'check', {
    name: 'Check',
    provider: provider.id,
    models: [model],
    address: null,
    key,
    setBy: 'u-ama',
    now: new Date().toISOString(),
    revision: 'check',
    opened: null,
  })

  const sent = await h.app.request(
    `/api/assistant/messages?${PLACE}`,
    h.as('u-ama', h.json({ text: MESSAGE })),
  )
  const stream = await sent.text()
  const chatId = /"chatId":"([^"]+)"/.exec(stream)?.[1]
  if (!sent.ok || !chatId) return { passed: false, detail: `not taken (${sent.status})` }

  const lastTurn = async () => {
    const read = await h.app.request(`/api/assistant/chats/${chatId}?org=acme`, h.as('u-ama'))
    return ((await read.json()) as AssistantChat).turns.at(-1)!
  }
  const turn = await lastTurn()
  if (turn.state !== 'done') return { passed: false, detail: turn.reason ?? turn.state }
  const built = turn.changes[0]
  if (!built) return { passed: false, detail: 'answered without building anything' }

  const version = await h.adapter.getLatestVersion(built.workflowId)
  const nodes = version ? (JSON.parse(version.ir) as { nodes: { type: string }[] }).nodes : []
  const types = nodes.map((node) => node.type)
  const checked = await h.app.request(
    `/api/workflows/${built.workflowId}/source/check?${PLACE}`,
    h.as('u-ama', h.json({})),
  )
  const { ok } = (await checked.json()) as { ok?: boolean }
  // An older chat goes on without what the provider signed or reasoned.
  await h.db.update(h.schema.assistantRounds).set({ native: null })
  const more = await h.app.request(
    `/api/assistant/messages?${PLACE}`,
    h.as('u-ama', h.json({ text: NEXT, chatId })),
  )
  await more.text()
  const next = await lastTurn()
  if (!more.ok || next.id === turn.id || next.state !== 'done') {
    const why = next.reason ?? next.state
    return { passed: false, detail: `built, but the next message failed (${more.status}, ${why})` }
  }
  const waits = types.some((type) => type.startsWith('sleep'))
  return {
    passed: ok === true && waits && types.length >= 2,
    detail: `${types.join(' → ')}${ok ? '' : ', but its code does not check out'}`,
  }
}

/** Provider ids to check, each with a model of its own where one was named. */
const asked = new Map<string, string | undefined>(
  process.argv
    .slice(2)
    .filter((arg) => arg !== '--')
    .map((arg) => {
      const [id = '', model] = arg.split(/=(.*)/s)
      return [id, model]
    }),
)

const offered = ASSISTANT_PROVIDERS.filter(({ id }) => asked.size === 0 || asked.has(id))
const toCheck = offered.flatMap((provider): { provider: AssistantProvider; model?: string }[] => {
  const named = asked.get(provider.id)
  const models = named ? [named] : provider.models
  return models.length > 0 ? models.map((model) => ({ provider, model })) : [{ provider }]
})
const lines = await Promise.all(
  toCheck.map(async ({ provider, model }): Promise<{ line: string; failed: boolean }> => {
    if (!provider.address || !model) {
      return { line: `skipped  ${provider.name}: no address of its own`, failed: false }
    }
    const name = `${provider.id.toUpperCase()}_API_KEY`
    const key = process.env[name]
    if (!key) return { line: `skipped  ${provider.name}: set ${name}`, failed: false }
    const { passed, detail } = await check(provider, model, key).catch((error: unknown) => ({
      passed: false,
      detail: String(error),
    }))
    return {
      line: `${passed ? 'passed ' : 'FAILED '}  ${provider.name} (${model}): ${detail}`,
      failed: !passed,
    }
  }),
)
process.stdout.write(`\n${lines.map(({ line }) => line).join('\n')}\n`)
process.exitCode = lines.some(({ failed }) => failed) ? 1 : 0
