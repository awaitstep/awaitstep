import { describe, expect, it } from 'vitest'
import { ApiError } from '../../api-client'
import { missingNode, missingNodeMessage } from '../missing-node'

const NODES = [
  { id: 'entry', type: 'step', name: 'Entry' },
  { id: 'say_hello', type: 'custom:DlCLYH8m7inqK9ZYDUjRM', name: 'Say Hello' },
  { id: 'slack', type: 'slack_send', name: 'Send Slack' },
  { id: 'sheets', type: 'google_sheets', name: 'Append Row' },
]

function sourceError(diagnostics: { source: string; message: string; nodeId?: string }[]) {
  return new ApiError('Bundle validation failed: Codegen not yet implemented', 422, {
    diagnostics,
  })
}

describe('missingNode', () => {
  it('names the custom node a library finding points at', () => {
    const error = sourceError([
      { source: 'library', message: 'Unknown custom node', nodeId: 'say_hello' },
      { source: 'provider', message: 'Codegen not yet implemented' },
    ])
    expect(missingNode(error, NODES)).toEqual({
      nodeId: 'say_hello',
      name: 'Say Hello',
      reason: 'Unknown custom node',
      kind: 'library',
      count: 1,
    })
  })

  it('keeps the API’s reason, which says whether the node is unreachable, unpublished or broken', () => {
    const unpublished = 'Custom node "Say Hello" has no published version yet; publish it to use it'
    const error = sourceError([{ source: 'library', message: unpublished, nodeId: 'say_hello' }])
    const node = missingNode(error, NODES)!
    expect(missingNodeMessage(node)).toBe(`Code can’t open because of “Say Hello”: ${unpublished}`)
  })

  it('ignores a library finding about a node that is not a custom node', () => {
    const error = sourceError([{ source: 'library', message: 'Unknown module', nodeId: 'entry' }])
    expect(missingNode(error, NODES)).toBeNull()
  })

  it('ignores findings from elsewhere, a node not in the graph, and other errors', () => {
    expect(
      missingNode(sourceError([{ source: 'provider', message: 'x', nodeId: 'say_hello' }]), NODES),
    ).toBeNull()
    expect(
      missingNode(sourceError([{ source: 'library', message: 'x', nodeId: 'gone' }]), NODES),
    ).toBeNull()
    expect(missingNode(new Error('network'), NODES)).toBeNull()
    expect(missingNode(sourceError([]), undefined)).toBeNull()
  })
  it('names a marketplace node that isn’t installed, for the marketplace to install', () => {
    const error = sourceError([
      {
        source: 'node',
        message: 'Node “Send Slack” uses “slack_send”, which isn’t installed',
        nodeId: 'slack',
      },
    ])
    const node = missingNode(error, NODES)!
    expect(node).toMatchObject({ nodeId: 'slack', kind: 'registry', count: 1 })
    expect(missingNodeMessage(node)).toBe(
      'Code can’t open: Node “Send Slack” uses “slack_send”, which isn’t installed',
    )
  })

  it('counts every node that isn’t installed and says so once', () => {
    const error = sourceError([
      { source: 'node', message: 'a', nodeId: 'slack' },
      { source: 'node', message: 'b', nodeId: 'sheets' },
    ])
    const node = missingNode(error, NODES)!
    expect(node).toMatchObject({ nodeId: 'slack', kind: 'registry', count: 2 })
    expect(missingNodeMessage(node)).toBe(
      'Code can’t open: 2 nodes aren’t installed in this organization.',
    )
  })
})
