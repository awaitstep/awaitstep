import type { ArtifactIR, CallTargetSide, CloudflareCallParams } from './types.js'

/** Where a call node names its target: picked on AwaitStep, or typed for Cloudflare. */
export type CallTargetKind = CallTargetSide

export interface CallTarget {
  /** The Call Workflow or Call Function node. */
  nodeId: string
  /** What it names: the target's AwaitStep id, or the Worker typed on the Cloudflare side. */
  target: string
  /** The side the node names it on. */
  kind: CallTargetKind
}

/** The node types that call another workflow or function, and the field holding a picked id. */
export const CALL_ID_FIELDS: Readonly<Record<string, 'workflowId' | 'scriptId'>> = {
  sub_workflow: 'workflowId',
  sub_script: 'scriptId',
}

/** Whether a node calls another workflow or function. */
export function isCallNodeType(type: string): boolean {
  return Object.hasOwn(CALL_ID_FIELDS, type)
}

/**
 * The side a call node names its target on. Unset reads as AwaitStep, the
 * field's default: a node saved before the switch held an id there, and a
 * name typed for something outside AwaitStep matches no workflow, so it is
 * refused rather than guessed.
 */
export function callTargetSide(data: Readonly<Record<string, unknown>>): CallTargetSide {
  return data['target'] === 'cloudflare' ? 'cloudflare' : 'awaitstep'
}

const CLOUDFLARE_KEYS = ['scriptName', 'workflowName', 'className', 'binding', 'retention'] as const

/** A call node's Cloudflare settings (`params.cf`), each a trimmed string when set. */
export function cloudflareCallParams(
  data: Readonly<Record<string, unknown>>,
): CloudflareCallParams {
  const params = data['params']
  const cf =
    params !== null && typeof params === 'object' && !Array.isArray(params)
      ? (params as Record<string, unknown>)['cf']
      : undefined
  if (cf === null || typeof cf !== 'object' || Array.isArray(cf)) return {}
  const read: CloudflareCallParams = {}
  for (const key of CLOUDFLARE_KEYS) {
    const value = (cf as Record<string, unknown>)[key]
    if (typeof value === 'string' && value.trim()) read[key] = value.trim()
  }
  return read
}

/** The id a call node picked on AwaitStep, trimmed; empty when none. */
export function pickedCallTarget(node: {
  type: string
  data: Readonly<Record<string, unknown>>
}): string {
  const field = CALL_ID_FIELDS[node.type]
  const value = field ? node.data[field] : undefined
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * What a call node names: on AwaitStep the picked id, on Cloudflare the typed
 * Worker. Empty when it names nothing yet.
 */
function namedTarget(node: { type: string; data: Readonly<Record<string, unknown>> }): string {
  return callTargetSide(node.data) === 'awaitstep'
    ? pickedCallTarget(node)
    : (cloudflareCallParams(node.data).scriptName ?? '')
}

/** Every workflow or function the artifact's call nodes name; a node naming nothing is left out. */
export function callTargets(ir: Pick<ArtifactIR, 'nodes'>): CallTarget[] {
  const targets: CallTarget[] = []
  for (const node of ir.nodes) {
    if (!isCallNodeType(node.type)) continue
    const target = namedTarget(node)
    if (target) targets.push({ nodeId: node.id, target, kind: callTargetSide(node.data) })
  }
  return targets
}

/** A call node's unfilled target field: where it sits, and what to say. */
export interface CallTargetProblem {
  /** `workflowId` / `scriptId`, or `cf.scriptName`, `cf.workflowName`, `cf.className`. */
  field: string
  message: string
}

/**
 * What a call node still needs to name its target, field by field: the pick
 * on AwaitStep, the typed names on Cloudflare (a Worker for a function; a
 * Worker, workflow name and class for a workflow). The canvas, Code and save
 * say the same.
 */
export function callTargetProblems(node: {
  type: string
  data: Readonly<Record<string, unknown>>
}): CallTargetProblem[] {
  const idField = CALL_ID_FIELDS[node.type]
  if (!idField) return []
  const workflow = node.type === 'sub_workflow'
  if (callTargetSide(node.data) === 'awaitstep') {
    if (pickedCallTarget(node)) return []
    return [
      {
        field: idField,
        message: workflow ? 'Pick a workflow to call.' : 'Pick a function to call.',
      },
    ]
  }
  const cf = cloudflareCallParams(node.data)
  const problems: CallTargetProblem[] = []
  if (!cf.scriptName) problems.push({ field: 'cf.scriptName', message: 'Enter the Worker’s name.' })
  if (workflow && !cf.workflowName) {
    problems.push({ field: 'cf.workflowName', message: 'Enter the workflow’s name.' })
  }
  if (workflow && !cf.className) {
    problems.push({ field: 'cf.className', message: 'Enter the class the Worker exports.' })
  }
  return problems
}

/** Said of a call node that names the workflow or function it is in. */
export function selfCallMessage(target: string): string {
  return `This calls "${target}", which is the one it is in: every run would start another, with nothing to stop it.`
}

/** The calls that name another workflow or function on AwaitStep: the ones a save records. */
export function awaitstepCallTargets(ir: Pick<ArtifactIR, 'nodes'>): CallTarget[] {
  return callTargets(ir).filter((call) => call.kind === 'awaitstep')
}

/**
 * Every name a call node binds its target by: the picked id on AwaitStep; on
 * Cloudflare the typed Worker and, for a workflow, the typed workflow name.
 * What the reach check asks about, so a name typed on the Cloudflare side
 * can't bind past it.
 */
export function calledNames(ir: Pick<ArtifactIR, 'nodes'>): CallTarget[] {
  const names = callTargets(ir)
  for (const node of ir.nodes) {
    if (node.type !== 'sub_workflow' || callTargetSide(node.data) !== 'cloudflare') continue
    const workflowName = cloudflareCallParams(node.data).workflowName
    if (workflowName) names.push({ nodeId: node.id, target: workflowName, kind: 'cloudflare' })
  }
  return names
}

/** Said of a name typed on the Cloudflare side that AwaitStep deployed: one it picks instead. */
export function typedAwaitstepCallMessage(target: string): string {
  return `This names "${target}", which AwaitStep deploys. Pick it On AwaitStep instead.`
}

/** Said of a call the workflow may not make. */
export function unreachableCallMessage(target: string): string {
  return `This calls "${target}", which it cannot reach. A workflow or function can call what is in its own workspace, and what another workspace of its project has shared.`
}

/** Said of a picked id that is no workflow or function of the organization (deleted since). */
export function unknownCallMessage(target: string): string {
  return `This calls "${target}", which isn’t on AwaitStep any more. Pick what to call again.`
}

/** Said when a picked target isn't live on the account a deploy goes to (or a save's caller is live on). */
export function notLiveCallMessage(name: string, account: string): string {
  return `${name} isn’t deployed to ${account}. Deploy it there first.`
}

/** Said when a picked target isn't live on any account yet. */
export function neverLiveCallMessage(name: string): string {
  return `${name} isn’t deployed yet. Deploy it before this one.`
}

/** Said when a picked target is the wrong kind: a Call Workflow naming a function, or the other way round. */
export function wrongKindCallMessage(name: string, nodeType: string): string {
  return nodeType === 'sub_workflow'
    ? `${name} is a function, not a workflow. Call it with Call Function.`
    : `${name} is a workflow, not a function. Call it with Call Workflow.`
}
