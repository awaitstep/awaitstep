import type { NodeDefinition } from '../node-definition.js'
import { MAX_STEP_RETRIES } from '../ceilings.js'
import { DEFAULT_STEP_TIMEOUT_HINT, MAX_STEP_TIMEOUT_TEXT } from '../workflow-rules.js'

export const stepDefinition: NodeDefinition = {
  id: 'step',
  name: 'Step',
  version: '1.0.0',
  description: 'Run custom code inside a durable step.',
  category: 'Control Flow',
  author: 'awaitstep',
  license: 'Apache-2.0',
  configSchema: {
    code: {
      type: 'code',
      label: 'Step Code',
      required: true,
      description:
        'TypeScript code to execute. ctx.attempt is the current retry (1-indexed). Return value must be serializable.',
    },
    inline: {
      type: 'boolean',
      label: 'Inline (no step)',
      default: false,
      description:
        'Emit this code raw in the surrounding body — no step boundary, no wrapping. You own the scope: declare your own variables, add your own try/catch or IIFE if needed. No retries, no timeout, and in a workflow no durability.',
    },
    retryLimit: {
      type: 'number',
      label: 'Retry Limit',
      default: 2,
      placeholder: '2',
      validation: { min: 0, max: MAX_STEP_RETRIES },
    },
    retryDelay: {
      type: 'string',
      label: 'Retry Delay',
      default: '5 seconds',
      placeholder: '5 seconds',
      validation: { format: 'duration' },
    },
    backoff: {
      type: 'select',
      label: 'Backoff',
      default: 'exponential',
      options: ['exponential', 'linear', 'constant'],
    },
    timeout: {
      type: 'string',
      label: 'Timeout',
      placeholder: DEFAULT_STEP_TIMEOUT_HINT,
      description: `Per-attempt timeout, at most ${MAX_STEP_TIMEOUT_TEXT}.`,
      validation: { format: 'duration' },
    },
    export: {
      type: 'boolean',
      label: 'Return this value',
      default: false,
      description: 'Put this step’s value in the function’s response (functions only).',
    },
    exportAs: {
      type: 'string',
      label: 'Response key',
      placeholder: 'Defaults to the step’s variable name',
      description: 'Letters, digits and _ only; cannot start with a digit.',
      validation: { pattern: '^[A-Za-z_$][A-Za-z0-9_$]*$' },
    },
  },
  outputSchema: {},
  providers: ['cloudflare', 'inngest', 'temporal', 'stepfunctions'],
}
