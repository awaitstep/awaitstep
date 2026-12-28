/** How a provider is talked to. */
export type ProviderApi = 'anthropic' | 'openai-responses' | 'openai-chat'

export interface AssistantProvider {
  id: string
  name: string
  api: ProviderApi
  /** Null: whoever connects it types one. */
  address: string | null
  /** The model used unless another is typed; null when there is none to suggest. */
  model: string | null
  /** The page a key is made on. */
  keysUrl?: string
}

/** A service of the person's own choosing, such as a model on their own server. */
export const OTHER_PROVIDER = 'other'

/**
 * The providers offered, in the order the list shows them. Each builds a
 * workflow with the Assistant's tools (`src/scripts/check-assistant-models.ts`):
 * run it before adding one, or changing a model here.
 */
export const ASSISTANT_PROVIDERS: readonly AssistantProvider[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    api: 'anthropic',
    address: 'https://api.anthropic.com',
    model: 'claude-sonnet-5-6',
    keysUrl: 'https://platform.claude.com/settings/keys',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    api: 'openai-responses',
    address: 'https://api.openai.com/v1',
    model: 'gpt-6.2-sol',
    keysUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    api: 'openai-chat',
    address: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.8-flash',
    keysUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    api: 'openai-chat',
    address: 'https://api.deepseek.com',
    model: 'deepseek-v4-pro',
    keysUrl: 'https://platform.deepseek.com/api_keys',
  },
  {
    id: 'mistral',
    name: 'Mistral',
    api: 'openai-chat',
    address: 'https://api.mistral.ai/v1',
    model: 'mistral-large-latest',
    keysUrl: 'https://console.mistral.ai/api-keys',
  },
  {
    id: 'groq',
    name: 'Groq',
    api: 'openai-chat',
    address: 'https://api.groq.com/openai/v1',
    model: 'openai/gpt-oss-120b',
    keysUrl: 'https://console.groq.com/keys',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    api: 'openai-chat',
    address: 'https://openrouter.ai/api/v1',
    model: 'anthropic/claude-sonnet-5.6',
    keysUrl: 'https://openrouter.ai/settings/keys',
  },
  {
    id: OTHER_PROVIDER,
    name: 'Other (OpenAI-compatible)',
    api: 'openai-chat',
    address: null,
    model: null,
  },
]
