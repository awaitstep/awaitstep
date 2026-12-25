import type { NodeDefinition } from '../node-definition.js'

/** The methods an HTTP request or a function call takes, written in capitals. */
export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const

/** Methods an HTTP request body is sent with. A GET or HEAD body is not offered. */
export const HTTP_BODY_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'] as const

/**
 * Whether an HTTP Request runs as a step: retries, a timeout and, in a
 * workflow, its response recorded so a resumed run doesn't send it again. In a
 * workflow it is on unless the node says `durable: false`. A function never
 * resumes, so there a step would only add retries and their waits to its
 * answer: it is off unless the node says `durable: true`.
 */
export function isDurableHttpRequest(
  node: { data: Record<string, unknown> },
  kind: 'workflow' | 'script' = 'workflow',
): boolean {
  return kind === 'script' ? node.data.durable === true : node.data.durable !== false
}

export const httpRequestDefinition: NodeDefinition = {
  id: 'http_request',
  name: 'HTTP Request',
  version: '1.0.0',
  description:
    'Make an HTTP API call. A reply that isn’t 2xx, or no reply, fails it; put it in a Try / Catch to handle that (the catch reads inputs.error.status). Its value is the reply’s body: parsed when JSON, text otherwise.',
  category: 'HTTP',
  author: 'awaitstep',
  license: 'Apache-2.0',
  configSchema: {
    request: {
      label: 'Request',
      fields: {
        method: {
          type: 'select',
          label: 'Method',
          required: true,
          default: 'GET',
          options: [...HTTP_METHODS],
        },
        url: {
          type: 'string',
          label: 'URL',
          required: true,
          placeholder: 'https://api.example.com/data',
          validation: { format: 'url' },
        },
      },
    },
    headers: {
      label: 'Headers',
      fields: {
        headers: {
          type: 'json',
          label: 'Headers',
          flatObject: true,
          description: 'JSON object of request headers.',
        },
      },
    },
    query: {
      label: 'Query',
      fields: {
        queryParams: {
          type: 'json',
          label: 'Query Parameters',
          flatObject: true,
          description: 'JSON object of URL query parameters.',
        },
      },
    },
    body: {
      label: 'Body',
      fields: {
        body: {
          type: 'code',
          label: 'Body',
          description: 'Request body. Only used for POST, PUT, PATCH and DELETE.',
          showWhen: { field: 'method', in: [...HTTP_BODY_METHODS] },
        },
      },
    },
  },
  // The value is the reply's body itself (parsed when JSON, text otherwise,
  // null when empty): its shape is the API's, so no field is declared.
  outputSchema: {},
  providers: ['cloudflare', 'inngest', 'temporal', 'stepfunctions'],
}
