import type { NodeDefinition } from '../node-definition.js'

export const waitForEventDefinition: NodeDefinition = {
  id: 'wait_for_event',
  name: 'Wait for Event',
  version: '1.0.0',
  description: 'Pause execution until an external event is received.',
  category: 'Scheduling',
  author: 'awaitstep',
  license: 'Apache-2.0',
  configSchema: {
    event: {
      label: 'Event',
      fields: {
        eventType: {
          type: 'string',
          label: 'Event Type',
          required: true,
          placeholder: 'user-approval',
          description: 'Max 100 chars, a-z 0-9 - _ only.',
          validation: { maxLength: 100, pattern: '^[a-zA-Z0-9_-]+$' },
        },
        timeout: {
          type: 'string',
          label: 'Timeout',
          required: true,
          default: '365 days',
          placeholder: '365 days',
          description: 'Max 365 days. Workflow throws on timeout expiry.',
          validation: { format: 'duration' },
        },
      },
    },
    paths: { label: 'Paths', fields: {} },
  },
  outputSchema: {
    payload: { type: 'object', description: 'The event payload sent via sendEvent()' },
  },
  providers: ['cloudflare', 'inngest', 'temporal', 'stepfunctions'],
}
