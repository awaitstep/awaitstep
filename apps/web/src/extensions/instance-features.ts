import * as extensionsModule from 'virtual:awaitstep/extensions'
import { isExtensionId, isOssFeature } from '@awaitstep/ir'
import type { AccountProviders } from '@awaitstep/ir'
import type { InstanceInfo, JsonValue, StatedInstance } from './types'

export type { InstanceInfo, StatedInstance }

type Fetch = (path: string, init?: RequestInit) => Promise<Response>

const NOTHING: InstanceInfo = { features: [], disabled: [], ext: {} }

const isHttpUrl = (value: unknown): value is string =>
  typeof value === 'string' && /^https?:\/\//.test(value)

/** No way in is known: the sign-in page says none is set up rather than guess. */
export const NO_SIGN_IN_METHODS: AccountProviders = {
  github: false,
  google: false,
  emailLink: false,
}

function signInMethodsFrom(value: unknown): AccountProviders | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  return {
    github: v['github'] === true,
    google: v['google'] === true,
    emailLink: v['emailLink'] === true,
  }
}

/** The API's answer (or a stated one) as the dashboard reads it: anything malformed is left out. */
export function instanceFrom(body: unknown): InstanceInfo {
  const b = body as {
    features?: unknown
    disabled?: unknown
    runUrl?: unknown
    registryUrl?: unknown
    ext?: unknown
    signInMethods?: unknown
  } | null
  const features = Array.isArray(b?.features) ? b.features.filter(isExtensionId) : []
  const ext = b?.ext && typeof b.ext === 'object' ? (b.ext as Record<string, JsonValue>) : {}
  const signInMethods = signInMethodsFrom(b?.signInMethods)
  return {
    features,
    // A name this dashboard doesn't know has nothing here to hide.
    disabled: Array.isArray(b?.disabled) ? b.disabled.filter(isOssFeature) : [],
    ...(isHttpUrl(b?.runUrl) && { runUrl: b.runUrl }),
    ...(isHttpUrl(b?.registryUrl) && { registryUrl: b.registryUrl }),
    // Only the extensions it plugs in say anything.
    ext: Object.fromEntries(features.filter((id) => id in ext).map((id) => [id, ext[id]!])),
    ...(signInMethods && { signInMethods }),
  }
}

/**
 * What the instance turns on and off. An extensions package that states it
 * (`instanceInfo`) is taken at its word and nothing is asked. Otherwise
 * `GET /api/instance`: anything but a well-formed answer — an error, a
 * network failure, an older API without the endpoint — means no extensions
 * and nothing switched off: the dashboard still loads, with its own features
 * only. The API still refuses what it switches off.
 */
export async function readInstance(
  fetch: Fetch,
  stated: StatedInstance | undefined = extensionsModule.instanceInfo,
): Promise<InstanceInfo> {
  return stated ? instanceFrom(stated) : askInstance(fetch)
}

/** `GET /api/instance`, whatever the package states; nothing when it fails. */
async function askInstance(fetch: Fetch): Promise<InstanceInfo> {
  try {
    const res = await fetch('/api/instance')
    if (!res.ok) return NOTHING
    return instanceFrom(await res.json())
  } catch {
    return NOTHING
  }
}

/**
 * The instance as the sign-in page reads it, with the ways in it offers.
 * Those are the API's to say (its auth setup registers them), so when a
 * package states its instance without them the API is asked once more; an
 * API that can't say offers none, and the page says so instead of guessing.
 */
export async function readSignInInstance(
  fetch: Fetch,
  stated: StatedInstance | undefined = extensionsModule.instanceInfo,
): Promise<InstanceInfo & { signInMethods: AccountProviders }> {
  const instance = await readInstance(fetch, stated)
  if (instance.signInMethods) return { ...instance, signInMethods: instance.signInMethods }
  const asked = stated ? (await askInstance(fetch)).signInMethods : undefined
  return { ...instance, signInMethods: asked ?? NO_SIGN_IN_METHODS }
}
