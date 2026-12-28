import { nanoid } from 'nanoid'
import { z } from 'zod'
import type { AssistantModelRow, AssistantModelSecrets, AssistantModelWrite } from '@awaitstep/db'
import type { AssistantModel, AssistantProviderOption } from '@awaitstep/ir'
import { checkModel } from './model/client.js'
import type { AssistantProvider } from './model/providers.js'
import { ModelError, type ModelClient } from './model/types.js'
import { modelTarget } from './runtime.js'

/** A model as it is typed. Without a key, the stored one stays. */
export const modelSchema = z.object({
  provider: z.string().min(1).max(64),
  model: z.string().trim().max(200).optional(),
  address: z.string().trim().max(500).optional(),
  key: z.string().trim().max(2_000).optional(),
  /** The revision the edit was opened on; null when there was no model. */
  opened: z.string().max(64).nullable(),
})

export type ModelInput = z.infer<typeof modelSchema>

export const MODEL_CHANGED = 'The model changed since you opened it. Reload the page and try again.'

export function providerOptions(
  providers: readonly AssistantProvider[],
): AssistantProviderOption[] {
  return providers.map(({ id, name, model, address, keysUrl }) => ({
    id,
    name,
    model,
    needsAddress: address === null,
    keysUrl: keysUrl ?? null,
  }))
}

export function modelView(
  providers: readonly AssistantProvider[],
  row: AssistantModelRow | null,
): AssistantModel | null {
  if (!row) return null
  const providerName = providers.find((p) => p.id === row.provider)?.name ?? row.provider
  return { ...row, providerName }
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

function problemWords(error: ModelError, provider: string, model: string): string {
  if (isPrivateRefusal(error)) return 'Use a public address.'
  switch (error.problem) {
    case 'key':
      return `${provider} refused the key.`
    case 'credit':
      return `There is no credit left at ${provider}. Add credit there, then try again.`
    case 'model':
      return `${provider} has no model named ${model}.`
    case 'no-tools':
      return 'This model can’t build workflows. It doesn’t support tools. Pick another one.'
    case 'busy':
    case 'cut':
      return `${provider} isn’t answering. Check the details, or try again in a moment.`
    case 'too-long':
    case 'request':
      return `${provider} didn’t accept the test message. Try another model.`
  }
}

export interface ModelCheck {
  providers: readonly AssistantProvider[]
  client: ModelClient
  fetch: typeof fetch
  /** Whether the address may be on the server's own network, and plain http. */
  privateAllowed: boolean
  /** The stored model with its key, read only when none was typed. */
  stored(): Promise<AssistantModelSecrets | null>
  setBy: string
}

/**
 * Checks a typed model with one real request, before anything is stored.
 * A stored key is only used again where it already went: another provider
 * or address needs its key typed.
 */
export async function checkedModel(
  input: ModelInput,
  { providers, client, fetch, privateAllowed, stored, setBy }: ModelCheck,
): Promise<{ write: AssistantModelWrite } | { error: string }> {
  const provider = providers.find((p) => p.id === input.provider)
  if (!provider) return { error: 'Pick a model provider.' }
  const typed = input.address || null
  if (!provider.address && !typed) return { error: 'Enter the address of the service.' }
  const address = provider.address ? null : typed!.replace(/\/+$/, '')
  const wrong = address === null ? null : addressProblem(address, privateAllowed)
  if (wrong) return { error: wrong }
  const model = input.model || provider.model
  if (!model) return { error: 'Enter the model’s name.' }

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
  const target = modelTarget(providers, { provider: provider.id, model, address, key, revision })!
  try {
    await checkModel(client, target, fetch)
  } catch (error) {
    if (!(error instanceof ModelError)) throw error
    return { error: problemWords(error, provider.name, model) }
  }
  return {
    write: {
      provider: provider.id,
      model,
      address,
      ...(!kept && { key }),
      setBy,
      now: new Date().toISOString(),
      revision,
      opened: input.opened,
    },
  }
}
