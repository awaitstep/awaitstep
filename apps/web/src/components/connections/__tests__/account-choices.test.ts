import { describe, expect, it } from 'vitest'
import { toAccountChoice, workspaceAccountText } from '../account-choices'

describe('toAccountChoice', () => {
  it.each([
    [{ scope: 'shared', attached: true }, 'Shared by Acme Inc'],
    [{ scope: 'project', attached: true }, 'This project only'],
    [{ scope: 'shared', attached: false }, 'Not added yet'],
  ] as const)('describes %o as “%s”', (option, description) => {
    expect(toAccountChoice({ id: 'a', name: 'Prod', ...option }, 'Acme Inc')).toEqual({
      id: 'a',
      name: 'Prod',
      description,
      attached: option.attached,
    })
  })
})

describe('workspaceAccountText', () => {
  it('names its own account, the project default, or none', () => {
    expect(workspaceAccountText({ source: 'override', connectionName: 'Checkout' })).toBe(
      'Checkout',
    )
    expect(workspaceAccountText({ source: 'default', connectionName: 'Prod' })).toBe(
      'Project default (Prod)',
    )
    expect(workspaceAccountText({ source: 'none', connectionName: null })).toBe('None yet')
  })
})
