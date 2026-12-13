import type { ItemDeploymentRow } from '@awaitstep/ir'
import { describe, expect, it } from 'vitest'
import { deploymentState, rollBackFor } from '../deployment-rollback'

function row(changes: Partial<ItemDeploymentRow> = {}): ItemDeploymentRow {
  return {
    id: 'd1',
    status: 'success',
    versionId: 'v1',
    version: 1,
    connectionId: 'acc',
    account: 'Main',
    createdAt: '2026-12-01T00:00:00.000Z',
    createdByName: null,
    live: false,
    offered: true,
    locked: false,
    accountLocked: false,
    ...changes,
  }
}

const href = (versionId: string, connectionId?: string) => `/deploy/${versionId}/${connectionId}`

describe('rollBackFor', () => {
  it('sends a replaced version back to its own account', () => {
    expect(rollBackFor(row(), href)).toMatchObject({
      href: '/deploy/v1/acc',
      kind: 'rollback',
      blockedReason: undefined,
    })
  })

  it('redeploys a taken-down one', () => {
    expect(rollBackFor(row({ status: 'taken_down' }), href)?.kind).toBe('redeploy')
  })

  it.each([
    ['live', { live: true }],
    ['failed', { status: 'failed' }],
    ['still deploying', { status: 'deploying' }],
    ['on an account Deploy no longer offers', { offered: false }],
    ['on a deleted account', { connectionId: null }],
    ['of a deleted version', { versionId: null }],
  ])('offers nothing for one %s', (_, changes) => {
    expect(rollBackFor(row(changes), href)).toBeNull()
  })

  it('offers nothing to someone who can’t deploy', () => {
    expect(rollBackFor(row(), undefined)).toBeNull()
  })

  it.each([
    ['its version', { locked: true }],
    ['what its account runs', { accountLocked: true }],
  ])('says why it can’t go out when %s is locked', (_, changes) => {
    expect(rollBackFor(row(changes), href)?.blockedReason).toBeTruthy()
  })
})

describe('deploymentState', () => {
  it.each([
    [{ live: true, status: 'success' }, 'live'],
    [{ live: false, status: 'success' }, 'replaced'],
    [{ live: false, status: 'uploading' }, 'deploying'],
    [{ live: false, status: 'cancelling' }, 'cancelling'],
  ] as const)('names %o', (d, state) => {
    expect(deploymentState(d)).toBe(state)
  })
})
