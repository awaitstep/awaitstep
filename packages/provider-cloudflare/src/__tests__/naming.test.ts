import { describe, it, expect } from 'vitest'
import {
  workerName,
  workflowClassName,
  cloudflareWorkflowName,
  sanitizedWorkflowName,
  awaitstepWorkerName,
} from '../naming.js'

describe('workerName', () => {
  it.each([
    ['My Workflow!', 'awaitstep-my-workflow'],
    ['a--b--c', 'awaitstep-a-b-c'],
    ['-test-', 'awaitstep-test'],
  ])('maps %j to the prefixed, sanitised worker name', (input, expected) => {
    expect(workerName(input)).toBe(expected)
  })

  it.each(['', '!!!'])('throws when %j has no alphanumeric character', (input) => {
    expect(() => workerName(input)).toThrow('at least one alphanumeric')
  })
})

describe('cloudflareWorkflowName', () => {
  it('is the same id-based name as the Worker', () => {
    expect(cloudflareWorkflowName('my-workflow')).toBe(workerName('my-workflow'))
    expect(cloudflareWorkflowName('my-workflow')).toBe('awaitstep-my-workflow')
  })

  it('is left unchanged by sanitizedWorkflowName', () => {
    const name = cloudflareWorkflowName('my-workflow')
    expect(sanitizedWorkflowName(name)).toBe(name)
  })
})

describe('awaitstepWorkerName', () => {
  it.each([
    ['awaitstep-abc123', 'awaitstep-abc123'],
    ['AwaitStep-AbC_123', 'awaitstep-abc-123'],
    ['  awaitstep-abc123 ', 'awaitstep-abc123'],
    ['awaitstep-', null],
    ['awaitstep----', null],
    ['vendor-svc', null],
    ['abc123', null],
    ['', null],
  ])('reads %j as %j', (input, expected) => {
    expect(awaitstepWorkerName(input)).toBe(expected)
  })
})

describe('workflowClassName', () => {
  it.each([
    ['my-workflow', 'MyWorkflow'],
    ['my cool workflow!', 'MyCoolWorkflow'],
    ['1-step', 'Workflow1Step'],
  ])('converts %j to the PascalCase class name', (input, expected) => {
    expect(workflowClassName(input)).toBe(expected)
  })

  it.each(['', '---'])('throws when %j has no alphanumeric character', (input) => {
    expect(() => workflowClassName(input)).toThrow('at least one alphanumeric')
  })
})
