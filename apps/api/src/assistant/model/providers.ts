/** How a provider is talked to. */
export type ProviderApi = 'anthropic' | 'openai-responses' | 'openai-chat'

export interface AssistantProvider {
  id: string
  name: string
  api: ProviderApi
  /** Null: whoever connects it types one. */
  address: string | null
  /** The models it starts with, the first one used unless another is picked; none to suggest when empty. */
  models: readonly string[]
  /** The page a key is made on. */
  keysUrl?: string
  /** Says what an answer used without being asked, over Chat Completions. */
  countsUnasked?: boolean
  /** Refuses an answer of its own that comes back without the reasoning it was written with. */
  wantsReasoning?: boolean
  /**
   * The field that names a conversation, so its requests reach the server that
   * still holds its start; left out where the provider finds it by itself.
   */
  cacheKeyField?: 'prompt_cache_key' | 'session_id'
  /** Its models, by the start of their name, that only keep a request's start when asked to. */
  cacheAskedBy?: readonly string[]
}

/** A service of the person's own choosing, such as a model on their own server. */
export const OTHER_PROVIDER = 'other'

/**
 * The providers offered, in the order the list shows them. Each model builds a
 * workflow with the Assistant's tools (`src/scripts/check-assistant-models.ts`):
 * run it before adding one, or changing a model here.
 */
export const ASSISTANT_PROVIDERS: readonly AssistantProvider[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    api: 'anthropic',
    address: 'https://api.anthropic.com',
    models: ['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5'],
    keysUrl: 'https://platform.claude.com/settings/keys',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    api: 'openai-responses',
    address: 'https://api.openai.com/v1',
    models: ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-6-luna'],
    keysUrl: 'https://platform.openai.com/api-keys',
    cacheKeyField: 'prompt_cache_key',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    api: 'openai-chat',
    address: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
    keysUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    api: 'openai-chat',
    address: 'https://api.deepseek.com',
    models: ['deepseek-v4-pro', 'deepseek-flash'],
    keysUrl: 'https://platform.deepseek.com/api_keys',
    wantsReasoning: true,
  },
  {
    id: 'mistral',
    name: 'Mistral',
    api: 'openai-chat',
    address: 'https://api.mistral.ai/v1',
    models: ['mistral-large-latest', 'mistral-small-latest'],
    keysUrl: 'https://console.mistral.ai/api-keys',
    countsUnasked: true,
    cacheKeyField: 'prompt_cache_key',
  },
  {
    id: 'groq',
    name: 'Groq',
    api: 'openai-chat',
    address: 'https://api.groq.com/openai/v1',
    models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
    keysUrl: 'https://console.groq.com/keys',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    api: 'openai-chat',
    address: 'https://openrouter.ai/api/v1',
    models: ['anthropic/claude-sonnet-5.6', 'anthropic/claude-opus-5.6', 'openai/gpt-6.2-sol'],
    keysUrl: 'https://openrouter.ai/settings/keys',
    cacheKeyField: 'session_id',
    cacheAskedBy: ['anthropic/', '~anthropic/'],
  },
  {
    id: OTHER_PROVIDER,
    name: 'Other (OpenAI-compatible)',
    api: 'openai-chat',
    address: null,
    models: [],
  },
]
