import type { ModelRequest } from './types.js'

/** What a request to a service in OpenAI's form says so its start is read from the cache: nothing for one that didn't ask for it. */
export function cacheHints({
  target: { provider, model },
  conversation,
}: Pick<ModelRequest, 'target' | 'conversation'>): Record<string, unknown> {
  return {
    ...(provider.cacheKeyField && conversation && { [provider.cacheKeyField]: conversation }),
    ...(provider.cacheAskedBy?.some((start) => model.startsWith(start)) && {
      cache_control: { type: 'ephemeral' },
    }),
  }
}
