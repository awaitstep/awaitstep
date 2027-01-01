import {
  legacyNodeBundleChecksumInput,
  nodeBundleChecksumInput,
  nodeDefinitionSchema,
} from './node-bundle.js'
import type { NodeBundle } from './node-bundle.js'
import type { NodeDefinition, Provider } from './node-definition.js'

export interface RegistryVersionEntry {
  version: string
  /** Over `node.json` as written, in its own key order: what older releases verify. */
  checksum: string
  /** Over the definition with sorted keys; checked first when the index has it. */
  stableChecksum?: string
  publishedAt: string
  deprecated?: boolean
}

export interface RegistryNodeEntry {
  id: string
  name: string
  description: string
  category: string
  tags: string[]
  icon?: string
  author: string
  license: string
  providers: Provider[]
  latest: string
  versions: RegistryVersionEntry[]
}

export interface RegistryIndex {
  version: number
  generatedAt: string
  nodes: RegistryNodeEntry[]
}

export interface RemoteNodeRegistryConfig {
  /** The configured registry (`REGISTRY_URL`). */
  baseUrl: string
  /** The registry an instance owner chose instead, read on each use; null keeps `baseUrl`. */
  override?: () => Promise<string | null>
  cacheTtlMs?: number
}

export interface RemoteNodeRegistry {
  /** The configured registry, used while no override is set. */
  readonly defaultBaseUrl?: string
  getIndex(): Promise<RegistryIndex>
  getNodeBundle(nodeId: string, version: string): Promise<NodeBundle>
}

/**
 * A node as the registry serves it, after it was verified against the index:
 * `node.json` exactly as fetched and the templates. `nodeChecksum` of the two
 * is `checksum`, so whoever keeps them can check them again later.
 */
export interface RegistryNodeSource {
  raw: unknown
  templates: Partial<Record<Provider, string>>
  checksum: string
}

/** The reader `createRemoteNodeRegistry` builds: the registry, and a node's verified files. */
export interface RemoteNodeReader extends RemoteNodeRegistry {
  getNodeSource(nodeId: string, version: string): Promise<RegistryNodeSource>
}

/**
 * The registry could not hand over a usable node: unreachable, invalid, or
 * not matching its index. `message` is a sentence for the person installing;
 * `detail` (URLs, checksums) is for the log only.
 */
export class RegistryBundleError extends Error {
  readonly detail: string
  constructor(message: string, detail: string) {
    super(message)
    this.name = 'RegistryBundleError'
    this.detail = detail
  }
}

const SEMVER = /^\d+\.\d+\.\d+$/
const NODE_ID = /^[a-z][a-z0-9_-]{0,99}$/

/**
 * The checksum of a node's files: `node.json` as fetched (sorted keys) and its
 * templates. The same value the registry's index carries as `stableChecksum`.
 */
export async function nodeChecksum(
  raw: unknown,
  templates: Partial<Record<Provider, string>>,
): Promise<string> {
  return sha256(nodeBundleChecksumInput(raw, templates))
}

async function sha256(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  return `sha256:${hex}`
}

export function createRemoteNodeRegistry(config: RemoteNodeRegistryConfig): RemoteNodeReader {
  const { baseUrl: defaultBaseUrl, override, cacheTtlMs = 300_000 } = config
  let cachedIndex: RegistryIndex | null = null
  let cachedAt = 0
  let cachedFrom = ''

  /** Where to fetch from now. An owner's registry may not redirect elsewhere: a 3xx is a failure. */
  async function source(): Promise<{ base: string; init: RequestInit }> {
    const chosen = override ? await override() : null
    return chosen
      ? { base: chosen, init: { redirect: 'manual' } }
      : { base: defaultBaseUrl, init: {} }
  }

  async function fetchJson<T>(url: string, init: RequestInit): Promise<T> {
    const res = await fetch(url, init)
    if (!res.ok) {
      throw new Error(`Registry fetch failed: ${res.status} ${res.statusText} (${url})`)
    }
    return res.json() as Promise<T>
  }

  /** A file the registry may not have: null only when it answers 404; any other failure throws. */
  async function fetchText(url: string, init: RequestInit): Promise<string | null> {
    const res = await fetch(url, init)
    if (res.status === 404) return null
    if (!res.ok) {
      throw new Error(`Registry fetch failed: ${res.status} ${res.statusText} (${url})`)
    }
    return res.text()
  }

  /** `work`'s result, with a failure to reach the registry (or a bad answer) said in words. */
  async function fromRegistry<T>(message: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (err) {
      throw new RegistryBundleError(message, err instanceof Error ? err.message : String(err))
    }
  }

  /** The index of the registry at `base`; a different one than the cache came from is read afresh. */
  async function indexFrom(base: string, init: RequestInit): Promise<RegistryIndex> {
    const now = Date.now()
    if (cachedIndex && cachedFrom === base && now - cachedAt < cacheTtlMs) {
      return cachedIndex
    }
    const index = await fromRegistry('Couldn’t reach the node registry. Try again later.', () =>
      fetchJson<RegistryIndex>(`${base}/index.json`, init),
    )
    cachedIndex = index
    cachedFrom = base
    cachedAt = now
    return index
  }

  async function verified(
    nodeId: string,
    version: string,
  ): Promise<RegistryNodeSource & { definition: NodeDefinition }> {
    // The version can come from the index (a node's `latest`): only a plain
    // semver goes into a URL or a message.
    if (!SEMVER.test(version) || !NODE_ID.test(nodeId)) {
      throw new RegistryBundleError(
        'The node registry lists a node it can’t provide.',
        `Unusable node id or version: ${JSON.stringify(nodeId).slice(0, 120)}@${JSON.stringify(version).slice(0, 60)}`,
      )
    }
    const { base, init } = await source()
    const versionBase = `${base}/nodes/${nodeId}/${version}`
    const label = `${nodeId} ${version}`

    const unreachable = `Couldn’t download ${label} from the node registry. Try again later.`
    const rawDefinition = await fromRegistry(unreachable, () =>
      fetchJson<unknown>(`${versionBase}/node.json`, init),
    )
    const parsedDefinition = nodeDefinitionSchema.safeParse(rawDefinition)
    if (!parsedDefinition.success) {
      throw new RegistryBundleError(
        `The node registry’s ${label} isn’t a valid node.`,
        `Invalid node definition for ${nodeId}@${version}`,
      )
    }
    const definition = parsedDefinition.data as NodeDefinition
    // What was asked for is what is kept and named from here on: a file that
    // says it is another node, or another version, is not that node.
    if (definition.id !== nodeId || definition.version !== version) {
      throw new RegistryBundleError(
        `The node registry’s ${label} isn’t a valid node.`,
        `node.json of ${nodeId}@${version} names another node or version`,
      )
    }

    const templates: Partial<Record<Provider, string>> = {}
    await fromRegistry(unreachable, async () => {
      for (const provider of definition.providers) {
        const providerTemplate = await fetchText(`${versionBase}/templates/${provider}.ts`, init)
        if (providerTemplate) {
          templates[provider] = providerTemplate
          continue
        }
        const defaultTemplate = await fetchText(`${versionBase}/template.ts`, init)
        if (defaultTemplate) {
          templates[provider] = defaultTemplate
        }
      }
    })

    if (Object.values(templates).every((v) => v === undefined || v === null)) {
      throw new RegistryBundleError(
        `The node registry has no code for ${label}.`,
        `No templates found for node ${nodeId}@${version}`,
      )
    }

    // The same registry the files came from, even if an owner changes it meanwhile.
    const index = await indexFrom(base, init)
    const nodeEntry = index.nodes.find((n) => n.id === nodeId)
    const versionEntry = nodeEntry?.versions.find((v) => v.version === version)
    if (!versionEntry?.checksum && !versionEntry?.stableChecksum) {
      throw new RegistryBundleError(
        `The node registry can’t vouch for ${label}, so it wasn’t installed.`,
        `Registry index has no checksum for ${nodeId}@${version}`,
      )
    }
    // An index from this release onward carries the sorted-key checksum; an
    // older one only the checksum over node.json in its own key order. Both
    // hash node.json as fetched, never the parsed definition.
    // stableStringify refuses some keys (`constructor`, `prototype`) the schema lets through.
    const invalid = `The node registry’s ${label} isn’t a valid node.`
    const stable = await fromRegistry(invalid, () =>
      sha256(nodeBundleChecksumInput(rawDefinition, templates)),
    )
    const [expected, actual] = versionEntry.stableChecksum
      ? [versionEntry.stableChecksum, stable]
      : [
          versionEntry.checksum,
          await sha256(legacyNodeBundleChecksumInput(rawDefinition, templates)),
        ]
    if (expected !== actual) {
      throw new RegistryBundleError(
        `The node registry’s copy of ${label} doesn’t match its index, so it wasn’t installed. Try again later.`,
        `Checksum mismatch for ${nodeId}@${version}: expected ${expected}, got ${actual}`,
      )
    }

    return { raw: rawDefinition, definition, templates, checksum: stable }
  }

  return {
    defaultBaseUrl,

    async getIndex(): Promise<RegistryIndex> {
      const { base, init } = await source()
      return indexFrom(base, init)
    },

    async getNodeBundle(nodeId: string, version: string): Promise<NodeBundle> {
      const { definition, templates, checksum } = await verified(nodeId, version)
      return { definition, templates, bundledAt: new Date().toISOString(), checksum }
    },

    async getNodeSource(nodeId: string, version: string): Promise<RegistryNodeSource> {
      const { raw, templates, checksum } = await verified(nodeId, version)
      return { raw, templates, checksum }
    },
  }
}
