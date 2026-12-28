import type { NodeDefinition } from '../node-definition.js'

export const breakDefinition: NodeDefinition = {
  id: 'break',
  name: 'Exit',
  version: '1.0.0',
  description:
    'Exit a loop (break) or stop workflow execution (return), optionally based on a condition.',
  category: 'Control Flow',
  author: 'awaitstep',
  license: 'Apache-2.0',
  configSchema: {
    exit: {
      label: 'Exit',
      fields: {
        condition: {
          type: 'expression',
          label: 'Condition',
          description:
            'Optional JS expression: ends the loop only when it is truthy. Leave empty to always end it.',
          placeholder: 'poll_result.status === "complete"',
        },
      },
    },
  },
  outputSchema: {},
  providers: ['cloudflare', 'inngest', 'temporal', 'stepfunctions'],
}
