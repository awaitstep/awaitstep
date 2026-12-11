import type { ArtifactIR } from './types.js'

/** Where a call node names its target: picked on AwaitStep, or typed for Cloudflare. */
export type CallTargetKind = 'awaitstep' | 'cloudflare'

export interface CallTarget {
  /** The Call Workflow or Call Function node. */
  nodeId: string
  /** What it names: the target's AwaitStep id or a name it is deployed as. */
  target: string
  /** The tab the node names it on. */
  kind: CallTargetKind
}

/** The fields a call node may name its target in, first one set wins (`workerName` is the older spelling). */
const TARGET_FIELDS: Readonly<Record<string, readonly string[]>> = {
  sub_workflow: ['workflowId'],
  sub_script: ['scriptId', 'workerName'],
}

/**
 * The tab a call node names its target on. A node saved before the tabs has
 * no field saying so, and is read as AwaitStep: an id, or a name an AwaitStep
 * workflow is deployed as, names that workflow; a name typed for something
 * deployed outside AwaitStep names no workflow of the organization, so it
 * records nothing either way.
 */
function kindOf(node: ArtifactIR['nodes'][number]): CallTargetKind {
  return node.data['target'] === 'cloudflare' ? 'cloudflare' : 'awaitstep'
}

/** Every workflow or function the artifact's call nodes name; a node naming nothing is left out. */
export function callTargets(ir: Pick<ArtifactIR, 'nodes'>): CallTarget[] {
  const targets: CallTarget[] = []
  for (const node of ir.nodes) {
    const fields = TARGET_FIELDS[node.type]
    if (!fields) continue
    const named = fields.map((field) => node.data[field]).find((value) => value != null)
    const target = String(named ?? '').trim()
    if (target) targets.push({ nodeId: node.id, target, kind: kindOf(node) })
  }
  return targets
}

/** Said of a call node that names the workflow or function it is in. */
export function selfCallMessage(target: string): string {
  return `This calls "${target}", which is the one it is in: every run would start another, with nothing to stop it.`
}

/** The calls that name another workflow or function on AwaitStep: the ones a save records. */
export function awaitstepCallTargets(ir: Pick<ArtifactIR, 'nodes'>): CallTarget[] {
  return callTargets(ir).filter((call) => call.kind === 'awaitstep')
}

/** Said of a call the workflow may not make. */
export function unreachableCallMessage(target: string): string {
  return `This calls "${target}", which it cannot reach. A workflow or function can call what is in its own workspace, and what another workspace of its project has shared.`
}
