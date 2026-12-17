import type { NodeDefinition } from '../node-definition.js'

export const subWorkflowDefinition: NodeDefinition = {
  id: 'sub_workflow',
  name: 'Call Workflow',
  version: '1.0.0',
  description:
    'Starts another workflow. Waiting for it (the default), its value is what that workflow returned; otherwise the run id it started.',
  category: 'Control Flow',
  author: 'awaitstep',
  license: 'Apache-2.0',
  configSchema: {
    workflow: {
      label: 'Workflow',
      fields: {
        // Its value is where the workflow is deployed; the control writes the
        // picked id (`workflowId`) or the typed names (`params.cf`) too.
        target: {
          type: 'callTarget',
          targetKind: 'workflow',
          label: 'Deployed on',
          description:
            'Pick a workflow on AwaitStep, or name one deployed to Cloudflare outside it.',
          default: 'awaitstep',
        },
      },
    },
    input: {
      label: 'Input',
      fields: {
        // A form of the picked workflow's inputs when it declares some; else the code below.
        inputs: {
          type: 'callInputs',
          label: 'Inputs',
          description: 'What the workflow starts with, one value per input.',
          codeField: 'input',
        },
        input: {
          type: 'code',
          label: 'Sent as',
          description: 'What the workflow starts with, written as an object.',
        },
      },
    },
    waiting: {
      label: 'Waiting',
      // A Function starts the workflow and moves on: it never waits.
      workflowOnly: true,
      fields: {
        waitForCompletion: {
          type: 'boolean',
          label: 'Wait for it to finish',
          description: 'Off, this workflow moves on once it starts.',
          default: true,
        },
        timeout: {
          type: 'string',
          label: 'Give up after',
          description: 'Then this step fails.',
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
          description: 'Cloudflare settings for this call. Leave them empty unless you need them.',
          keys: {
            'cf.binding': {
              label: 'cf.binding',
              description: 'Renames the variable the code calls it through. Only to rename.',
              placeholder: 'SCORE_LEAD',
            },
            'cf.retention': {
              label: 'cf.retention',
              description: 'How long Cloudflare keeps its run records.',
              placeholder: '30 days',
            },
          },
        },
      },
    },
  },
  // Waiting (the default), the value is what the child returned; not waiting,
  // it is `{ instanceId }`. One schema can't say both, so no field is declared.
  outputSchema: {},
  providers: ['cloudflare', 'inngest', 'temporal', 'stepfunctions'],
}
