import type { NodeDefinition } from '../node-definition.js'
import { HTTP_BODY_METHODS, HTTP_METHODS } from './http-request.js'

/**
 * Calls another deployed function/script through the provider adapter. The
 * node is provider-neutral: generated code calls `flow.callScript(...)`, and
 * the provider's `PlatformHost` maps it to a service binding, an HTTP call, or
 * whatever its runtime uses. Provider-specific settings live under
 * `params.<provider>`; the Cloudflare adapter reads `params.cf.binding`.
 */
export const subScriptDefinition: NodeDefinition = {
  id: 'sub_script',
  name: 'Call Script',
  version: '1.0.0',
  description:
    'Call another deployed function/script. A reply that isn’t 2xx fails it; put it in a Try/Catch to handle that. Its value is the reply’s body: parsed when JSON, text otherwise.',
  category: 'Control Flow',
  author: 'awaitstep',
  license: 'Apache-2.0',
  configSchema: {
    fn: {
      label: 'Function',
      fields: {
        scriptId: {
          type: 'string',
          label: 'Script',
          required: true,
          description: 'The target script’s AwaitStep id or deployed name.',
          placeholder: 'my-script',
        },
      },
    },
    request: {
      label: 'Request',
      fields: {
        method: {
          type: 'select',
          label: 'Method',
          required: true,
          default: 'POST',
          options: [...HTTP_METHODS],
        },
        url: {
          type: 'string',
          label: 'URL',
          required: true,
          default: 'https://invoke/',
          placeholder: 'https://invoke/',
          description:
            'Placeholder URL — service-binding calls bypass DNS, but the called worker sees this as request.url for routing.',
        },
        headers: {
          type: 'json',
          label: 'Headers',
          flatObject: true,
          description: 'JSON object of request headers.',
        },
        body: {
          type: 'code',
          label: 'Body',
          description:
            'Request body. Only used for POST, PUT, PATCH and DELETE. Stringified as JSON if not a string.',
          showWhen: { field: 'method', in: [...HTTP_BODY_METHODS] },
        },
      },
    },
    advanced: {
      label: 'Advanced',
      fields: {
        params: {
          type: 'json',
          label: 'Provider params',
          flatObject: true,
          description:
            'Provider-scoped settings, e.g. { "cf": { "binding": "MY_SCRIPT" } }. Other providers read their own key.',
        },
      },
    },
  },
  // The value is the called function's reply body itself (parsed when it is
  // JSON, its text otherwise): no field is declared.
  outputSchema: {},
  providers: ['cloudflare', 'inngest', 'temporal', 'stepfunctions'],
}
