import type { NodeDefinition } from '../node-definition.js'
import { DEFAULT_MAX_LOOP_ITERATIONS, MAX_LOOP_COUNT, MAX_LOOP_ITERATIONS } from '../ceilings.js'

export const loopDefinition: NodeDefinition = {
  id: 'loop',
  name: 'Loop',
  version: '1.0.0',
  description:
    'Repeat steps using forEach, while, or a fixed count. Its value is the last one a body step returned.',
  category: 'Control Flow',
  author: 'awaitstep',
  license: 'Apache-2.0',
  configSchema: {
    loop: {
      label: 'Loop',
      fields: {
        loopType: {
          type: 'select',
          label: 'Loop Type',
          required: true,
          default: 'forEach',
          options: ['forEach', 'while', 'times'],
        },
        collection: {
          type: 'expression',
          label: 'Collection',
          description: 'Expression resolving to an array (forEach only).',
          placeholder: '{{get_customers.customers}}',
          showWhen: { field: 'loopType', in: ['forEach'] },
        },
        itemVar: {
          type: 'string',
          label: 'Item Variable',
          description: 'Variable name for the current item (forEach only).',
          default: 'item',
          placeholder: 'item',
          showWhen: { field: 'loopType', in: ['forEach'] },
        },
        indexVar: {
          type: 'string',
          label: 'Index Variable',
          description: 'Variable name for the current index (forEach only).',
          default: 'i',
          placeholder: 'i',
          showWhen: { field: 'loopType', in: ['forEach'] },
        },
        condition: {
          type: 'expression',
          label: 'Condition',
          description: 'JS expression — loop continues while truthy (while only).',
          placeholder: 'status !== "done"',
          showWhen: { field: 'loopType', in: ['while'] },
        },
        maxIterations: {
          type: 'number',
          label: 'Most Iterations',
          description: 'The loop fails after this many iterations (while only).',
          default: DEFAULT_MAX_LOOP_ITERATIONS,
          validation: { min: 1, max: MAX_LOOP_ITERATIONS },
          showWhen: { field: 'loopType', in: ['while'] },
        },
        count: {
          type: 'number',
          label: 'Count',
          description: 'Number of iterations (times only).',
          default: 5,
          validation: { min: 1, max: MAX_LOOP_COUNT },
          showWhen: { field: 'loopType', in: ['times'] },
        },
      },
    },
    paths: { label: 'Paths', fields: {} },
  },
  // The value is the last one a body step returned, whatever its shape: the
  // loop collects nothing, so no field is declared.
  outputSchema: {},
  providers: ['cloudflare', 'inngest', 'temporal', 'stepfunctions'],
}
