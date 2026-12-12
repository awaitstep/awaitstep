import type { NodeDefinition } from '../node-definition.js'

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
      label: 'Code',
      fields: {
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
      },
    },
  },
  outputSchema: {},
  providers: ['cloudflare', 'inngest', 'temporal', 'stepfunctions'],
}
