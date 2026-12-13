import { beforeEach, describe, expect, it } from 'vitest'
import type { ResourceDeclaration } from '@awaitstep/ir'
import { useWorkflowStore } from '../workflow-store'
import { buildIRFromState } from '../../lib/build-ir'

const kv: ResourceDeclaration = { name: 'KV_USERS', kind: 'kv', provider: 'cloudflare' }
const bucket: ResourceDeclaration = {
  name: 'FILES',
  kind: 'r2',
  provider: 'cloudflare',
  resourceName: 'files',
}

beforeEach(() => {
  useWorkflowStore.setState({
    runtimeResources: [kv, bucket],
    runtimeProvider: 'cloudflare',
    isDirty: false,
  } as never)
})

describe('removeRuntimeResource', () => {
  it('removes the binding from what is saved and marks the workflow unsaved', () => {
    useWorkflowStore.getState().removeRuntimeResource('KV_USERS', 'kv')
    const state = useWorkflowStore.getState()
    expect(state.runtimeResources).toEqual([bucket])
    expect(state.isDirty).toBe(true)
    expect(buildIRFromState(state).runtime?.resources).toEqual([bucket])
  })

  it('drops the provider with the last binding, and keeps it while any are left', () => {
    const { removeRuntimeResource } = useWorkflowStore.getState()
    removeRuntimeResource('KV_USERS', 'kv')
    expect(useWorkflowStore.getState().runtimeProvider).toBe('cloudflare')
    removeRuntimeResource('FILES', 'r2')
    const state = useWorkflowStore.getState()
    expect(state.runtimeProvider).toBeNull()
    expect(buildIRFromState(state).runtime?.provider).toBeUndefined()
  })

  it('leaves the workflow as it was when nothing matches', () => {
    useWorkflowStore.getState().removeRuntimeResource('KV_USERS', 'd1')
    const state = useWorkflowStore.getState()
    expect(state.runtimeResources).toEqual([kv, bucket])
    expect(state.isDirty).toBe(false)
  })
})
