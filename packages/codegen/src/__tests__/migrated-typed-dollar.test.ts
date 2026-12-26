import { describe, expect, it } from 'vitest'
import { loadArtifact } from '@awaitstep/ir'
import { expressionDiagnostics, generatePortableWorkflow } from '../index.js'

/** A document saved while a typed `${…}` ran as code, loaded now. */
function loaded(headers: Record<string, string>) {
  const node = (id: string, type: string, data: object) => ({
    id,
    type,
    name: id,
    version: '1.0.0',
    provider: 'cloudflare',
    position: { x: 0, y: 0 },
    data,
  })
  const step = 'export default async function sign() {\n  return { id: "1" }\n}\n'
  const result = loadArtifact({
    irVersion: 3,
    metadata: { name: 'Webhook', version: 1, createdAt: '', updatedAt: '' },
    entryNodeId: 'sign',
    nodes: [
      node('sign', 'step', { code: step }),
      node('each', 'loop', { loopType: 'forEach', collection: '[{ id: 1 }]' }),
      node('deliver', 'http_request', { method: 'GET', url: 'https://x/${sign.id}', headers }),
    ],
    edges: [
      { id: 'a', source: 'sign', target: 'each' },
      { id: 'b', source: 'each', target: 'deliver', label: 'body' },
    ],
  })
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.value
}

describe('a workflow saved while ${…} ran as code', () => {
  it('sends the same request, a step’s, a secret’s and a loop’s values included', () => {
    const ir = loaded({ Authorization: 'Bearer ${env.KEY}', 'x-item': '${item.id}-${_loop_i}' })
    expect(expressionDiagnostics(ir)).toEqual([])
    const { files, ...rest } = generatePortableWorkflow(ir as never)
    const code = JSON.stringify([rest, files])
    expect(code).toContain('https://x/${sign.id}')
    expect(code).toContain('Bearer ${env.KEY}')
    expect(code).toContain('${item.id}-${_loop_i}')
  })

  it('is refused before a deploy when a field held code', () => {
    const ir = loaded({ Authorization: 'Basic ${btoa(env.KEY)}' })
    expect(expressionDiagnostics(ir)).toMatchObject([
      { nodeId: 'deliver', message: expect.stringContaining('is code') },
    ])
  })
})
