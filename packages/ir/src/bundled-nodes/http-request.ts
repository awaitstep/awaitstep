import type { NodeDefinition } from '../node-definition.js'
import { MAX_STEP_RETRIES } from '../ceilings.js'
import { DEFAULT_STEP_TIMEOUT_HINT, MAX_STEP_TIMEOUT_TEXT } from '../workflow-rules.js'

export const httpRequestDefinition: NodeDefinition = {
  id: 'http_request',
  name: 'HTTP Request',
  version: '1.0.0',
  description:
    'Make an HTTP API call. A reply that isn’t 2xx, or no reply, fails it; put it in a Try/Catch to handle that (the catch reads inputs.error.status). Its value is the reply’s body: parsed when JSON, text otherwise.',
  category: 'HTTP',
  author: 'awaitstep',
  license: 'Apache-2.0',
  configSchema: {
    method: {
      type: 'select',
      label: 'Method',
      required: true,
      default: 'GET',
      options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'],
    },
    url: {
      type: 'string',
      label: 'URL',
      required: true,
      placeholder: 'https://api.example.com/data',
      validation: { format: 'url' },
    },
    headers: {
      type: 'json',
      label: 'Headers',
      description: 'JSON object of request headers.',
    },
    queryParams: {
      type: 'json',
      label: 'Query Parameters',
      description: 'JSON object of URL query parameters.',
    },
    body: {
      type: 'code',
      label: 'Body',
      description: 'Request body. Only used for POST, PUT, PATCH.',
    },
    retryLimit: {
      type: 'number',
      label: 'Retry Limit',
      default: 2,
      placeholder: '2',
      validation: { min: 0, max: MAX_STEP_RETRIES },
    },
    timeout: {
      type: 'string',
      label: 'Timeout',
      placeholder: DEFAULT_STEP_TIMEOUT_HINT,
      description: `Per-attempt timeout, at most ${MAX_STEP_TIMEOUT_TEXT}.`,
      validation: { format: 'duration' },
    },
  },
  // The value is the reply's body itself (parsed when JSON, text otherwise,
  // null when empty): its shape is the API's, so no field is declared.
  outputSchema: {},
  providers: ['cloudflare', 'inngest', 'temporal', 'stepfunctions'],
}
