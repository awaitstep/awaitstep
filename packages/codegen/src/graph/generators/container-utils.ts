import {
  WAIT_ARM_FIELDS,
  onlyArmsLeadInto,
  type WorkflowIR,
  type WorkflowNode,
} from '@awaitstep/ir'
import {
  afterJoinsFor,
  buildAdjacencyList,
  childContext,
  computeVarNames,
  getEdgeLabels,
  holdText,
  indentHeld,
  releaseText,
  stepLabel,
  upstreamScopeIn,
  type GenerateMode,
  type GenerationContext,
} from '../internal.js'
import { collectChain, computeInDegree } from './branch.js'
import { boundVarNames } from '../export-plan.js'
import { declaresBinding } from '../../code-text.js'
import { exitStatement } from './break.js'
import { plainContainer } from '../held-code.js'

export interface ContainerContext {
  adj: Map<string, string[]>
  inDegree: Map<string, number>
  nodeMap: Map<string, WorkflowNode>
  edgeLabels: Map<string, Map<string, string | undefined>>
  /** The connections into each node, by target. */
  into: Map<string, WorkflowIR['edges']>
  /** Where each container's ways meet after it, run next in its own block. */
  afterOf: (containerId: string) => string | null
}

export function prepareContainerContext(ir: WorkflowIR): ContainerContext {
  const into = new Map<string, WorkflowIR['edges']>()
  for (const edge of ir.edges) {
    const list = into.get(edge.target)
    if (list) list.push(edge)
    else into.set(edge.target, [edge])
  }
  return {
    adj: buildAdjacencyList(ir),
    inDegree: computeInDegree(ir),
    nodeMap: new Map(ir.nodes.map((n) => [n.id, n])),
    edgeLabels: getEdgeLabels(ir),
    into,
    afterOf: afterJoinsFor(ir),
  }
}

/** Whether a wait other than `containerId` runs `join` from one of its paths by the field alone. */
function runByAnotherWaitField(
  containers: ContainerContext,
  containerId: string,
  join: string,
): boolean {
  for (const node of containers.nodeMap.values()) {
    if (node.id === containerId || node.type !== 'wait_for_event') continue
    for (const field of Object.values(WAIT_ARM_FIELDS)) {
      if (node.data[field] !== join) continue
      const connected = (containers.into.get(join) ?? []).some((edge) => edge.source === node.id)
      if (!connected) return true
    }
  }
  return false
}

/**
 * The node a container's arms fall into when they merge into one: a shared
 * successor of every arm's last node that something else also points at. That
 * merge runs on each path, so each arm keeps its own scope.
 *
 * Only the arms may lead there. A node also reached from outside them (an
 * outer branch's other arm, the container's own `then`) runs on those paths
 * too, so it is no merge of these arms: claimed here, it would be written
 * inside them and skipped on the other paths. It is left to the level above.
 *
 * Only a branch's arms and a wait's paths use this. A loop or a parallel runs
 * its children for reasons of its own, and a try/catch's arms must not carry
 * the code after them (a throw there would be caught by the same try).
 */
export function joinTarget(
  containers: ContainerContext,
  containerId: string,
  armTargets: string[],
): WorkflowNode | null {
  const targets = [...new Set(armTargets.filter((id) => id.length > 0))]
  if (targets.length < 2) return null
  const lastOf = (id: string): string => {
    const chain = collectChain(
      id,
      containers.adj,
      containers.inDegree,
      containers.nodeMap,
      containers.edgeLabels,
      containers.afterOf,
    )
    return chain[chain.length - 1]?.id ?? id
  }
  // An arm reaches the merge by leading straight into it, or by its chain's
  // last node connecting to it.
  const reaches = (target: string, join: string): boolean => {
    if (target === join) return true
    const end = lastOf(target)
    return end !== join && (containers.adj.get(end) ?? []).includes(join)
  }
  const candidates = new Set([
    ...targets,
    ...targets.flatMap((target) => containers.adj.get(lastOf(target)) ?? []),
  ])
  const container = containers.nodeMap.get(containerId)
  const graph = {
    into: (id: string) => containers.into.get(id) ?? [],
    after: (id: string) => containers.adj.get(id) ?? [],
  }
  // Nothing but the arms leads there: written in them, it would be skipped on any other path.
  // That includes another wait whose path runs it by its field alone, with no connection.
  const onlyArmsEnter = (join: string): boolean =>
    container !== undefined &&
    onlyArmsLeadInto(container, targets, join, graph) &&
    !runByAnotherWaitField(containers, containerId, join)
  const shared = [...candidates].filter(
    (id) =>
      (containers.inDegree.get(id) ?? 0) >= 2 &&
      targets.every((target) => reaches(target, id)) &&
      onlyArmsEnter(id),
  )
  // Two nodes every arm reaches: the one an arm leads straight into is the
  // merge (IR validation judges that one); otherwise there is none.
  const chosen = shared.length === 1 ? shared : shared.filter((id) => targets.includes(id))
  return chosen.length === 1 ? (containers.nodeMap.get(chosen[0]!) ?? null) : null
}

/**
 * A generation context for a merge chain that is emitted inside one arm: its
 * inputs are what that arm's path has in scope, computed as if the chain hung
 * off the arm's last node.
 */
export function armContext(
  ir: WorkflowIR,
  ctx: GenerationContext,
  armLastId: string,
  joinId: string,
): GenerationContext {
  const armIr: WorkflowIR = {
    ...ir,
    edges: ir.edges.filter((edge) => edge.target !== joinId || edge.source === armLastId),
  }
  // Only names the emitter actually binds count: a sleep, a branch or an
  // inline step has no variable to pass.
  const names = computeVarNames(ir.nodes)
  // Asked per node: the chain reads a few nodes' scopes, and a list for every node of the graph,
  // made again for every arm, cost arms × nodes × names.
  const scoped = upstreamScopeIn(armIr, boundVarNames(armIr, names), () => false)
  const known = new Map<string, string[]>()
  return {
    ...childContext(ctx),
    upstreamVars: (nodeId: string) => {
      let scope = known.get(nodeId)
      if (!scope) known.set(nodeId, (scope = scoped(nodeId) ?? ctx.upstreamVars(nodeId)))
      return scope
    },
  }
}

/** The code of a chain of nodes, moved in by `spaces`. Takes and returns held code (`holdText`). */
export function heldChain(
  startId: string,
  containers: ContainerContext,
  generateNode: (node: WorkflowNode, ir: WorkflowIR, ctx?: GenerationContext) => string,
  ir: WorkflowIR,
  spaces: number,
  /** The children's context when the container binds something for them (a catch arm's error). */
  override?: GenerationContext,
): string {
  const chain = collectChain(
    startId,
    containers.adj,
    containers.inDegree,
    containers.nodeMap,
    containers.edgeLabels,
    containers.afterOf,
  )
  return chain.map((n) => indentHeld(generateNode(n, ir, override), spaces)).join('\n')
}

/** {@link heldChain} for a caller whose code is plain. */
export function inlineChain(...args: Parameters<typeof heldChain>): string {
  const [startId, containers, generateNode, ...rest] = args
  return releaseText(
    heldChain(
      startId,
      containers,
      (node, ir, ctx) => holdText(generateNode(node, ir, ctx)),
      ...rest,
    ),
  )
}

/**
 * Filters outgoing edges from a node, excluding "then" continuation edges.
 * Returns target node IDs for fork branches.
 */
export function getForkTargets(nodeId: string, ir: WorkflowIR): string[] {
  const allTargets = new Set<string>()
  const thenTargets = new Set<string>()
  for (const e of ir.edges) {
    if (e.source !== nodeId) continue
    if (e.label === 'then') thenTargets.add(e.target)
    else allTargets.add(e.target)
  }
  return [...allTargets].filter((t) => !thenTargets.has(t))
}

/**
 * A step primitive's call: what must never run inside another step. A wait
 * for an event is called through `waitForEventOrTimeout(flow, …)`, and a wait
 * for a called workflow (`awaitWorkflow`) is steps and sleeps of its own.
 */
export const STEP_CALL_RE =
  /flow\.(?:step|sleep|sleepUntil|waitForEvent|awaitWorkflow)\(|waitForEventOrTimeout\(flow, /

/**
 * A parallel: its arms run at once and its value is one `allSettled` entry
 * per arm, in the order the arms were connected. Arms with a step, sleep or
 * wait run as plain code around them, so each is a step of its own and none
 * runs inside another (Cloudflare's rule); the run reports the parallel as
 * one block. Arms of inline code only are plain code too, so a resumed run
 * runs them again rather than losing what they set outside the parallel.
 * Takes and returns held code (`holdText`).
 */
export function generateHeldPromiseContainer(
  node: WorkflowNode,
  ir: WorkflowIR,
  ctx: GenerationContext,
  generateNode: (node: WorkflowNode, ir: WorkflowIR, ctx?: GenerationContext) => string,
  mode: GenerateMode = 'workflow',
): string {
  const containers = prepareContainerContext(ir)
  const targets = getForkTargets(node.id, ir)

  if (targets.length === 0) return '// parallel: no branches'

  // An arm is its own function: a loop round's value is not set from inside
  // it, and an Exit in it cannot `break` the loop. It sets the round's stop
  // flag and ends the arm; the parallel leaves the loop once every arm settled.
  const loopExit = ctx.loopExit
  const armUse = { used: false }
  const chains = targets
    .map((targetId) =>
      collectChain(
        targetId,
        containers.adj,
        containers.inDegree,
        containers.nodeMap,
        containers.edgeLabels,
        containers.afterOf,
      ),
    )
    .filter((chain) => chain.length > 0)
  // The parallel's value is its arms' last values: those are kept when it is read.
  const valueRead = mode === 'script' || (ctx.isOutputConsumed?.(node.id) ?? true)
  const armValues = new Set(valueRead ? chains.map((chain) => chain[chain.length - 1]!.id) : [])
  const childCtx = childContext(ctx)
  const armCtx: GenerationContext = {
    ...childCtx,
    loopRound: undefined,
    isOutputConsumed: (id) => armValues.has(id) || (childCtx.isOutputConsumed?.(id) ?? true),
    loopExit: loopExit && {
      flag: loopExit.flag,
      leave: `{ ${loopExit.flag} = true; return; }`,
      setsFlag: true,
      use: armUse,
    },
  }
  const branches = chains.map((chain) => {
    const code = chain.map((n) => generateNode(n, ir, armCtx)).join('\n')
    // If the last node in the branch bound a variable, surface it as the
    // branch's promise value so callers can destructure it from the
    // allSettled results. Side-effect-only nodes get no return: the branch
    // resolves to undefined.
    const lastNode = chain[chain.length - 1]!
    const lastVar = ctx.varName(lastNode.id)
    const tail = declaresBinding(code, lastVar) ? `\n      return ${lastVar};` : ''
    return { code, fn: `    async () => {\n${indentHeld(code, 6)}${tail}\n    }` }
  })

  const arms = branches.map((branch) => branch.fn).join(',\n')
  const exits = loopExit !== undefined && armUse.used
  if (exits) loopExit.use.used = true
  // After every arm settled: in a loop, the parallel's value becomes the
  // round's (set here, before an Exit can leave the loop: `withRoundValue`
  // skips parallels), then an Exit that fired in an arm leaves the loop.
  const variable = ctx.varName(node.id)
  const roundValue = ctx.loopRound
    ? `\nif (${variable} !== undefined) ${ctx.loopRound} = ${variable};`
    : ''
  const after = `${roundValue}${exits ? `\nif (${loopExit.flag}) ${exitStatement(ctx)}` : ''}`
  const declare = valueRead ? `const ${variable} = ` : ''
  if (mode === 'script') {
    return `const ${variable} = await Promise.allSettled([
${arms}
].map(fn => fn()));${after}`
  }
  // Plain code, reported as one block, never one step around the arms: see the
  // loop's (`generateLoop`). Read or not, every arm runs to its end.
  return `${declare}await flow.block("${stepLabel(node)}", async () => {
  ${valueRead ? 'return ' : ''}await Promise.allSettled([
${arms}
  ].map(fn => fn()));
});${after}`
}

export const generatePromiseContainer = plainContainer(generateHeldPromiseContainer)
