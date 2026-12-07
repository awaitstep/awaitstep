import { describe, it, expect } from 'vitest'
import { workerName, workflowClassName } from '../naming.js'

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
