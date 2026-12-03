import { describe, expect, it } from 'vitest'
import { parseStepManifest } from '../lib/step-manifest.js'

const MANIFEST = {
  irHash: 'x',
  steps: [{ nodeId: 'a', stepName: 'A (a)', kind: 'do', varName: 'A' }],
}

describe('parseStepManifest', () => {
  it('reads the manifest a deployment snapshot pinned', () => {
    expect(parseStepManifest(JSON.stringify({ stepManifest: MANIFEST }))).toEqual(MANIFEST)
  })

  it.each([
    ['no snapshot', null],
    ['a snapshot from before manifests', '{"bindings":[]}'],
    ['a manifest without steps', '{"stepManifest":{"irHash":"x"}}'],
    ['text that is not JSON', '{not json'],
  ])('reads %s as no manifest', (_, snapshot) => {
    expect(parseStepManifest(snapshot)).toBeUndefined()
  })
})
