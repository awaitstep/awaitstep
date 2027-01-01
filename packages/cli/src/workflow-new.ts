import { IR_VERSION, toLocalFiles, type ArtifactIR, type LocalFiles } from '@awaitstep/ir'

/** The files a workflow started locally begins with: one step, ready to edit. */

const FIRST_STEP = `export default async function first_step() {
  return { ok: true }
}
`

/** `now` is the time the files say they were made at. */
export function newWorkflowFiles(
  name: string,
  kind: 'workflow' | 'script',
  now: string,
): LocalFiles {
  const ir: ArtifactIR = {
    ...(kind === 'script' && { kind }),
    irVersion: IR_VERSION,
    nameStyle: 'lowercase',
    metadata: { name, version: 1, createdAt: now, updatedAt: now },
    nodes: [
      {
        id: 'first_step',
        type: 'step',
        name: 'First step',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { code: FIRST_STEP },
      },
    ],
    edges: [],
    entryNodeId: 'first_step',
  } as ArtifactIR
  return toLocalFiles(ir)
}
