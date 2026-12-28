import { nanoid } from 'nanoid'
import { z } from 'zod'
import type { AssistantModelRow, AssistantModelSecrets, AssistantModelWrite } from '@awaitstep/db'
import {
  ASSISTANT_NAME_MAX,
  type AssistantModel,
  type AssistantProviderOption,
} from '@awaitstep/ir'
import { checkModel } from './model/client.js'
import type { AssistantProvider } from './model/providers.js'
import { ModelError, type ModelClient, type ModelTarget } from './model/types.js'
import { modelTarget, providerName } from './runtime.js'

/** The most models one provider offers here: each is tested with every save. */
const MODELS_MAX = 20

/** A provider as it is typed. Without a key, the stored one stays; without models, it starts with its own. */
export const modelSchema = z.object({
  provider: z.string().min(1).max(64),
  models: z.array(z.string().trim().min(1).max(200)).max(MODELS_MAX).optional(),
  address: z.string().trim().max(500).optional(),
  key: z.string().trim().max(2_000).optional(),
  /** The revision the edit was opened on; null when there was no model. */
  opened: z.string().max(64).nullable(),
})

/** One of an organization's own. Without a name, a new one goes by its provider's, and another keeps its own. */
export const ownModelSchema = modelSchema.extend({
  name: z.string().trim().min(1).max(ASSISTANT_NAME_MAX).optional(),
})

export type ModelInput = z.infer<typeof modelSchema>

export const MODEL_CHANGED = 'The model changed since you opened it. Reload the page and try again.'

export function providerOptions(
  providers: readonly AssistantProvider[],
): AssistantProviderOption[] {
  return providers.map(({ id, name, models, address, keysUrl }) => ({
    id,
    name,
    models: [...models],
    needsAddress: address === null,
    keysUrl: keysUrl ?? null,
  }))
}

export function modelView(
  providers: readonly AssistantProvider[],
  row: AssistantModelRow,
): AssistantModel {
  const provider = providers.find((p) => p.id === row.provider)
  return {
    ...row,
    providerName: provider ? providerName(provider, row.address) : row.provider,
  }
}

function addressProblem(address: string, privateAllowed: boolean): string | null {
  const wanted = `Enter an address that starts with ${privateAllowed ? 'http:// or https://' : 'https://'}.`
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return wanted
  }
  if (url.username || url.password || url.search || url.hash) {
    return 'Enter the address alone, without a query or sign-in details.'
  }
  if (url.protocol === 'https:' || (privateAllowed && url.protocol === 'http:')) return null
  return wanted
}

/** Whether a private address is why it could not be reached, however deep a fetch wraps that. */
function isPrivateRefusal(error: unknown): boolean {
  for (let e = error, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (e.name === 'PrivateAddressError') return true
  }
  return false
}

function problemWords(error: ModelError, target: ModelTarget, name?: string): string {
  const { model } = target
  const provider = name ?? providerName(target.provider, target.address)
  if (isPrivateRefusal(error)) return 'Use a public address.'
  switch (error.problem) {
    case 'key':
      return `${provider} refused the key.`
    case 'credit':
      return `There is no credit left at ${provider}. Add credit there, then try again.`
    case 'model':
      return `${provider} has no model named ${model}.`
    case 'no-tools':
      return `${model} can’t build workflows, because it doesn’t support tool calls. Use another model.`
    case 'busy':
    case 'cut':
      return target.provider.address === null
        ? `${model} isn’t answering at ${provider}. Check the address, or try again in a moment.`
        : `${model} isn’t answering at ${provider}. Try again in a moment.`
    case 'too-long':
    case 'request':
      return `${provider} didn’t accept the test message for ${model}. Use another model.`
  }
}

export interface ModelCheck {
  /** What the connection is called, for what goes wrong; the provider's own name when left out. */
  name?: string
  providers: readonly AssistantProvider[]
  client: ModelClient
  fetch: typeof fetch
  /** Whether the address may be on the server's own network, and plain http. */
  privateAllowed: boolean
  /** The stored model with its key, read only when none was typed. */
  stored(): Promise<AssistantModelSecrets | null>
  setBy: string
}

/** Why a model can't be used, as the words for it; null when it answers. */
async function problemWith(
  target: ModelTarget,
  { client, fetch, name }: Pick<ModelCheck, 'client' | 'fetch' | 'name'>,
): Promise<string | null> {
  try {
    await checkModel(client, target, fetch)
    return null
  } catch (error) {
    if (!(error instanceof ModelError)) throw error
    return problemWords(error, target, name)
  }
}

/**
 * Checks each model with one real request, before anything is stored. Of the
 * models someone typed all must answer; of the ones a provider starts with,
 * those the key can't use are left out.
 * A stored key is only used again where it already went: another provider
 * or address needs its key typed.
 */
export async function checkedModel(
  input: ModelInput,
  { providers, client, fetch, privateAllowed, stored, setBy, name: called }: ModelCheck,
): Promise<{ write: AssistantModelWrite } | { error: string }> {
  const provider = providers.find((p) => p.id === input.provider)
  if (!provider) return { error: 'Pick a model provider.' }
  const typed = input.address || null
  if (!provider.address && !typed) return { error: 'Enter the address of the service.' }
  const address = provider.address ? null : typed!.replace(/\/+$/, '')
  const wrong = address === null ? null : addressProblem(address, privateAllowed)
  if (wrong) return { error: wrong }
  const names = [...new Set(input.models ?? provider.models)]
  if (names.length === 0) return { error: 'Add at least one model.' }

  let key = input.key || null
  let kept = false
  if (key === null && input.opened !== null) {
    const now = await stored()
    if (now?.revision !== input.opened) return { error: MODEL_CHANGED }
    if (now.provider === provider.id && now.address === address) {
      if (!now.readable) return { error: 'The saved key can’t be read any more. Enter it again.' }
      key = now.key
      kept = true
    }
  }
  if (key === null && provider.address) return { error: `Enter an API key from ${provider.name}.` }

  const revision = nanoid()
  const connection = { provider: provider.id, models: names, address, key, revision }
  const problems = await Promise.all(
    names.map((name) =>
      problemWith(modelTarget(providers, connection, name)!, { client, fetch, name: called }),
    ),
  )
  const models = names.filter((_, i) => problems[i] === null)
  const problem = problems.find((words) => words !== null)
  if (problem && (input.models || models.length === 0)) return { error: problem }
  return {
    write: {
      provider: provider.id,
      models,
      address,
      ...(!kept && { key }),
      setBy,
      now: new Date().toISOString(),
      revision,
      opened: input.opened,
    },
  }
}
