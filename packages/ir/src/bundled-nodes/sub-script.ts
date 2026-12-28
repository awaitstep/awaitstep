import type { NodeDefinition } from '../node-definition.js'
import { HTTP_BODY_METHODS, HTTP_METHODS } from './http-request.js'

/**
 * Calls another deployed function through the provider adapter. The node is
 * provider-neutral: generated code calls `flow.callScript(...)`, and the
 * provider's `PlatformHost` maps it to a service binding, an HTTP call, or
 * whatever its runtime uses. Provider-specific settings live under
 * `params.<provider>`; the Cloudflare adapter reads `params.cf`.
 */
export const subScriptDefinition: NodeDefinition = {
  id: 'sub_script',
  name: 'Call Function',
  version: '1.0.0',
  description:
    'Sends a request to another function. A reply that isn’t 2xx fails it; put it in a Try / Catch to handle that. Its value is the reply’s body: parsed when JSON, text otherwise.',
  category: 'Control Flow',
  author: 'awaitstep',
  license: 'Apache-2.0',
  configSchema: {
    fn: {
      label: 'Function',
      fields: {
        // Its value is where the function is deployed; the control writes the
        // picked id (`scriptId`) or the typed Worker (`params.cf.scriptName`) too.
        target: {
          type: 'callTarget',
          targetKind: 'script',
          label: 'Deployed on',
          description: 'Pick a function on AwaitStep, or name a Worker deployed outside it.',
          default: 'awaitstep',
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
          label: 'Path',
          required: true,
          default: '/',
          placeholder: '/',
          description:
            'The path the function sees on the request. A function with a Trigger node answers at "/" only; another path needs its own handlers/fetch.ts to answer it.',
        },
        headers: {
          type: 'json',
          label: 'Headers',
          flatObject: true,
          description: 'Sent with the request.',
        },
        // A form of the picked function's inputs when it declares some; else the body below.
        inputs: {
          type: 'callInputs',
          label: 'Inputs',
          description: 'Sent as the JSON body, one value per input.',
          codeField: 'body',
          showWhen: { field: 'method', in: [...HTTP_BODY_METHODS] },
        },
        body: {
          type: 'code',
          label: 'Body',
          description: 'Sent as JSON unless it is text.',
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
          description: 'Cloudflare settings for this call. Leave them empty unless you need them.',
          keys: {
            'cf.binding': {
              label: 'cf.binding',
              description: 'Renames the variable the code calls it through. Only to rename.',
              placeholder: 'CRM_SYNC',
            },
          },
        },
      },
    },
  },
  // The value is the called function's reply body itself (parsed when it is
  // JSON, its text otherwise): no field is declared.
  outputSchema: {},
  providers: ['cloudflare', 'inngest', 'temporal', 'stepfunctions'],
}
