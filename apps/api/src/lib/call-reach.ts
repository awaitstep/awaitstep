import {
  awaitstepCallTargets,
  calledNames,
  typedAwaitstepCallMessage,
  type CallTarget,
  neverLiveCallMessage,
  notLiveCallMessage,
  selfCallMessage,
  unknownCallMessage,
  unreachableCallMessage,
  wrongKindCallMessage,
  type ArtifactIR,
} from '@awaitstep/ir'
import type { ResolvedCallTargets } from '@awaitstep/codegen'
import type { DatabaseAdapter } from '@awaitstep/db'
import { callInputWarnings, missingInputsMessage, missingLiveInputs } from './call-inputs.js'
import {
  deploymentNamesOf,
  instanceOperatedProviders,
  isInstanceOperated,
  strictCallTargets,
} from './provider-registry.js'

/** A call node naming what its workflow may not call. */
export interface UnreachableCall {
  nodeId: string
  nodeName: string
  message: string
}

/** Where a deploy goes: its connection's provider, and the connection. */
export interface CallDeployTarget {
  provider: string
  connectionId?: string
}

/** A Worker name AwaitStep deploys as: unknown, it is one deleted or not this instance's. */
const OURS = /^awaitstep-/i

/**
 * Whether a call naming nothing this instance knows is refused. Only where
 * the instance asks for it, and then not on an account the project alone
 * uses (its own, or an organization account no other project may use): a
 * deploy there may name a Worker deployed some other way. One other projects
 * deploy to too could hold theirs. With no deploy (a save, a test session, a
 * local run), it goes by whether the project has such an account.
 */
async function refusesUnknown(
  db: Pick<DatabaseAdapter, 'hasAccountOutsideProviders'>,
  workflowId: string,
  target: CallDeployTarget | undefined,
): Promise<boolean> {
  if (!strictCallTargets()) return false
  if (target && isInstanceOperated(target.provider)) return true
  return !(await db.hasAccountOutsideProviders(
    workflowId,
    instanceOperatedProviders(),
    target?.connectionId,
  ))
}

/**
 * The call nodes of `ir` that name something out of the workflow's reach (its
 * own workspace, or shared to its project), those that name the workflow
 * itself, those picking a target of the other kind, those typing on the
 * Cloudflare side a name AwaitStep deployed, and where calls are strict those
 * naming nothing the instance knows. Every name a node binds by is asked: the
 * picked id, or the typed Worker and workflow names. Asked only when it calls
 * something, in one statement; a second only for an unknown name on a strict
 * instance. One message per node. A save warns with these; a deploy, a test
 * session and a local run refuse on them.
 */
export async function unreachableCalls(
  db: Pick<DatabaseAdapter, 'listUnreachableCallTargets' | 'hasAccountOutsideProviders'>,
  workflowId: string,
  organizationId: string,
  ir: Pick<ArtifactIR, 'nodes'>,
  target?: CallDeployTarget,
): Promise<UnreachableCall[]> {
  const calls = calledNames(ir)
  if (calls.length === 0) return []
  const found = await db.listUnreachableCallTargets(
    workflowId,
    organizationId,
    calls.map((call) => call.target),
  )
  // What it will be deployed as names it too, before a first deploy has written that name down: until
  // then the database knows no such name.
  const own = deploymentNamesOf(workflowId)
  const ownName = (name: string) => own.has(name.toLowerCase())
  const itself = new Set([...found.self, ...found.unknown.filter(ownName)])
  const unknown = new Set(found.unknown.filter((name) => !ownName(name)))
  const unreachable = new Set(found.unreachable)
  const kinds = new Map(found.ids.map((row) => [row.id, row]))
  const types = new Map(ir.nodes.map((node) => [node.id, node.type]))

  // Unknown names refused outright: a picked id the organization no longer has (deleted since), and on a
  // strict instance one named as ours (gone, or another instance's).
  const gone = (call: CallTarget) =>
    unknown.has(call.target) &&
    (call.kind === 'awaitstep' || (strictCallTargets() && OURS.test(call.target)))
  const rest = calls.filter((call) => unknown.has(call.target) && !gone(call))
  const strict = rest.length > 0 && (await refusesUnknown(db, workflowId, target))

  const messages = new Map<string, string>()
  for (const call of calls) {
    if (messages.has(call.nodeId)) continue
    const message = callMessage(call)
    if (message) messages.set(call.nodeId, message)
  }
  function callMessage(call: CallTarget): string | null {
    const name = call.target
    if (itself.has(name)) return selfCallMessage(name)
    if (unreachable.has(name)) return unreachableCallMessage(name)
    if (gone(call)) {
      return call.kind === 'awaitstep' ? unknownCallMessage(name) : unreachableCallMessage(name)
    }
    if (unknown.has(name)) return strict ? unreachableCallMessage(name) : null
    // Known and within reach.
    if (call.kind === 'cloudflare') return typedAwaitstepCallMessage(name)
    const row = kinds.get(name)
    const type = types.get(call.nodeId) ?? ''
    const wants = type === 'sub_workflow' ? 'workflow' : 'script'
    return row && row.kind !== wants ? wrongKindCallMessage(row.name, type) : null
  }

  if (messages.size === 0) return []
  const names = new Map(ir.nodes.map((node) => [node.id, node.name]))
  return [...messages].map(([nodeId, message]) => ({
    nodeId,
    nodeName: names.get(nodeId) ?? '',
    message,
  }))
}

/** Each call node of `ir` whose picked target isn't live everywhere the workflow is: what a save warns about. */
export async function notLiveCalls(
  db: Pick<DatabaseAdapter, 'listCallTargetsNotLive'>,
  workflowId: string,
  organizationId: string,
  ir: Pick<ArtifactIR, 'nodes'>,
): Promise<UnreachableCall[]> {
  const calls = awaitstepCallTargets(ir)
  if (calls.length === 0) return []
  const rows = await db.listCallTargetsNotLive(
    workflowId,
    organizationId,
    calls.map((call) => call.target),
  )
  if (rows.length === 0) return []
  const byId = new Map(rows.map((row) => [row.id, row]))
  const names = new Map(ir.nodes.map((node) => [node.id, node.name]))
  return calls.flatMap((call) => {
    const row = byId.get(call.target)
    if (!row) return []
    const nodeName = names.get(call.nodeId) ?? ''
    if (!row.liveAnywhere) {
      return [{ nodeId: call.nodeId, nodeName, message: neverLiveCallMessage(row.name) }]
    }
    return row.missingOn.map((account) => ({
      nodeId: call.nodeId,
      nodeName,
      message: notLiveCallMessage(row.name, account),
    }))
  })
}

/**
 * What a save says of the workflow's calls: those out of its reach, then
 * picked targets not deployed where it is, then inputs a call set as a form
 * leaves out or gets wrong. Three statements, made together.
 */
export async function callWarnings(
  db: Pick<
    DatabaseAdapter,
    | 'listUnreachableCallTargets'
    | 'hasAccountOutsideProviders'
    | 'listCallTargetsNotLive'
    | 'listCallTargetInputs'
  >,
  workflowId: string,
  organizationId: string,
  ir: Pick<ArtifactIR, 'nodes'>,
): Promise<UnreachableCall[]> {
  const [unreachable, notLive, inputs] = await Promise.all([
    unreachableCalls(db, workflowId, organizationId, ir),
    notLiveCalls(db, workflowId, organizationId, ir),
    callInputWarnings(db, workflowId, organizationId, ir),
  ])
  // A target out of reach is said once, as that.
  const refused = new Set(unreachable.map((call) => call.nodeId))
  const kept = (call: UnreachableCall) => !refused.has(call.nodeId)
  return [...unreachable, ...notLive.filter(kept), ...inputs.filter(kept)]
}

/** What a deploy binds its picked call targets to, or why it can't. */
export type DeployCalls = { resolved: ResolvedCallTargets } | { problems: UnreachableCall[] }

/**
 * Each picked call target of `ir` as its newest successful deploy on the
 * deploy's account left it: what it was deployed as and, for a workflow, the
 * class it exports. A target that isn't live there, is the wrong kind, or
 * whose live version requires an input a call set as a form leaves out, is a
 * problem the deploy is refused with. One statement, and none when nothing is picked.
 */
export async function resolveDeployCalls(
  db: Pick<DatabaseAdapter, 'resolveCallTargets'>,
  workflowId: string,
  organizationId: string,
  account: { id: string; name: string },
  ir: Pick<ArtifactIR, 'nodes'>,
): Promise<DeployCalls> {
  const calls = awaitstepCallTargets(ir)
  if (calls.length === 0) return { resolved: {} }
  const rows = await db.resolveCallTargets(
    workflowId,
    organizationId,
    account.id,
    calls.map((call) => call.target),
  )
  const byId = new Map(rows.map((row) => [row.id, row]))
  const nodes = new Map(ir.nodes.map((node) => [node.id, node]))
  const resolved: Record<string, ResolvedCallTargets[string]> = {}
  const problems: UnreachableCall[] = []
  for (const call of calls) {
    const node = nodes.get(call.nodeId)
    const nodeName = node?.name ?? ''
    const row = byId.get(call.target)
    const problem = (message: string) => problems.push({ nodeId: call.nodeId, nodeName, message })
    if (!row) {
      problem(unknownCallMessage(call.target))
      continue
    }
    const wantsWorkflow = node?.type === 'sub_workflow'
    if (wantsWorkflow !== (row.kind === 'workflow')) {
      problem(wrongKindCallMessage(row.name, node?.type ?? ''))
      continue
    }
    if (!row.serviceName) {
      problem(notLiveCallMessage(row.name, account.name))
      continue
    }
    // A call set as a form must send what the version live there requires.
    const missing = node ? missingLiveInputs(node, row) : []
    if (missing.length > 0) {
      problem(missingInputsMessage(`${row.name} on ${account.name}`, missing))
      continue
    }
    // Whether the provider can bind it as it was deployed (a Cloudflare workflow needs its class) is the
    // provider's to say, at deploy.
    resolved[call.target] = {
      name: row.name,
      serviceName: row.serviceName,
      ...(row.deployedName && { deployedName: row.deployedName }),
      ...(row.entryClass && { entryClass: row.entryClass }),
    }
  }
  return problems.length > 0 ? { problems } : { resolved }
}
