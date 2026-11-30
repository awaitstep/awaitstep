import * as extensionsModule from 'virtual:awaitstep/extensions'
import { isExtensionId, isOssFeature, type OssFeature } from '@awaitstep/ir'
import type { JsonValue } from './types'

type Fetch = (path: string, init?: RequestInit) => Promise<Response>

/** What `GET /api/instance` says this instance turns on and off. */
export interface InstanceInfo {
  /** Ids of the extensions it plugs in. */
  features: string[]
  /** The open-source features it switches off. */
  disabled: OssFeature[]
  /** Where other systems run a workflow, when not the API's own `/api/run`. */
  runUrl?: string
  /** The node registry chosen while running, over the configured one. */
  registryUrl?: string
  /** Each extension's own facts, by id, as it stated them: untrusted shape, its own to read. */
  ext: Readonly<Record<string, JsonValue>>
}

const NOTHING: InstanceInfo = { features: [], disabled: [], ext: {} }

/** What an extensions package may state instead of the API's answer: the same shape as the response. */
export type StatedInstance = Partial<Omit<InstanceInfo, 'disabled'>> & {
  disabled?: readonly string[]
}

const isHttpUrl = (value: unknown): value is string =>
  typeof value === 'string' && /^https?:\/\//.test(value)

/** The API's answer (or a stated one) as the dashboard reads it: anything malformed is left out. */
export function instanceFrom(body: unknown): InstanceInfo {
  const b = body as {
    features?: unknown
    disabled?: unknown
    runUrl?: unknown
    registryUrl?: unknown
    ext?: unknown
  } | null
  const features = Array.isArray(b?.features) ? b.features.filter(isExtensionId) : []
  const ext = b?.ext && typeof b.ext === 'object' ? (b.ext as Record<string, JsonValue>) : {}
  return {
    features,
    // A name this dashboard doesn't know has nothing here to hide.
    disabled: Array.isArray(b?.disabled) ? b.disabled.filter(isOssFeature) : [],
    ...(isHttpUrl(b?.runUrl) && { runUrl: b.runUrl }),
    ...(isHttpUrl(b?.registryUrl) && { registryUrl: b.registryUrl }),
    // Only the extensions it plugs in say anything.
    ext: Object.fromEntries(features.filter((id) => id in ext).map((id) => [id, ext[id]!])),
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
  if (stated) return instanceFrom(stated)
  try {
    const res = await fetch('/api/instance')
    if (!res.ok) return NOTHING
    return instanceFrom(await res.json())
  } catch {
    return NOTHING
  }
}
