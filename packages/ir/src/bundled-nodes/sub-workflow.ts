import type { NodeDefinition } from '../node-definition.js'

export const subWorkflowDefinition: NodeDefinition = {
  id: 'sub_workflow',
  name: 'Sub-Workflow',
  version: '1.0.0',
  description:
    'Call another deployed workflow. Waiting for it (the default), the value is what it returned; otherwise its instance id.',
  category: 'Control Flow',
  author: 'awaitstep',
  license: 'Apache-2.0',
  configSchema: {
    workflow: {
      label: 'Workflow',
      fields: {
        workflowId: {
          type: 'string',
          label: 'Workflow',
          required: true,
          description:
            'The target workflow’s AwaitStep id or deployed name. On Cloudflare, its Worker (`awaitstep-<id>`).',
          placeholder: 'onboarding-workflow',
        },
        workflowName: {
          type: 'string',
          label: 'Export name',
          description:
            'Provider export name, where the provider has one (Cloudflare: the exported workflow class).',
          placeholder: 'OnboardingWorkflow',
        },
      },
    },
    input: {
      label: 'Input',
      fields: {
        input: {
          type: 'code',
          label: 'Input',
          description: 'Expression for params passed to the child workflow.',
        },
      },
    },
    waiting: {
      label: 'Waiting',
      fields: {
        waitForCompletion: {
          type: 'boolean',
          label: 'Wait for Completion',
          description: 'Block until the child workflow finishes.',
          default: true,
        },
        timeout: {
          type: 'string',
          label: 'Timeout',
          description: 'Max time to wait for child completion (e.g. "5 minutes").',
          default: '5 minutes',
          placeholder: '5 minutes',
          validation: { format: 'duration' },
          showWhen: { field: 'waitForCompletion', in: [true] },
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
            'Provider-scoped settings, e.g. { "cf": { "binding": "ONBOARDING_WORKFLOW" } }. Other providers read their own key.',
        },
      },
    },
  },
  // Waiting (the default), the value is what the child returned; not waiting,
  // it is `{ instanceId }`. One schema can't say both, so no field is declared.
  outputSchema: {},
  providers: ['cloudflare', 'inngest', 'temporal', 'stepfunctions'],
}
