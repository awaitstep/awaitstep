import { anthropicClient } from './anthropic.js'
import { openaiChatClient } from './openai-chat.js'
import { openaiResponsesClient } from './openai-responses.js'
import type { ProviderApi } from './providers.js'
import { ModelError, type ModelClient, type ModelTarget } from './types.js'

const CLIENTS: Record<ProviderApi, ModelClient> = {
  anthropic: anthropicClient,
  'openai-responses': openaiResponsesClient,
  'openai-chat': openaiChatClient,
}

/** The model client of the provider a request goes to. */
export const modelClient: ModelClient = (request, fetch) =>
  CLIENTS[request.target.provider.api](request, fetch)

/** How long the check on saving may take. */
const CHECK_MS = 60_000

const READY = 'report_ready'

/**
 * Asks the model for one tool call, as a check before it is saved: the key,
 * the address and the model's name work, and it can use tools. Throws why not.
 */
export async function checkModel(
  client: ModelClient,
  target: ModelTarget,
  fetch: typeof globalThis.fetch,
): Promise<void> {
  const signal = AbortSignal.timeout(CHECK_MS)
  let answer
  try {
    answer = await client(
      {
        target,
        system: 'You check that tools work. Answer only by calling the tool.',
        tools: [
          {
            name: READY,
            description: 'Reports that you are ready.',
            input: {
              type: 'object',
              properties: { ready: { type: 'boolean' } },
              required: ['ready'],
              additionalProperties: false,
            },
          },
        ],
        messages: [{ role: 'user', text: `Call ${READY} with ready set to true.` }],
        signal,
        onText: () => {},
      },
      fetch,
    )
  } catch (error) {
    if (signal.aborted) throw new ModelError('busy', `no answer within ${CHECK_MS} ms`)
    throw error
  }
  if (!answer.parts.some((part) => part.type === 'call' && part.name === READY)) {
    throw new ModelError('no-tools', 'it answered without calling the tool')
  }
}
