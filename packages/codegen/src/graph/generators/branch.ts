import type { WorkflowIR, WorkflowNode, BranchCondition } from '@awaitstep/ir'
import type { GenerationContext } from '../internal.js'
import { CONTAINER_TYPES, collectChain, computeInDegree, holdText } from '../internal.js'
import { joinTarget, prepareContainerContext } from './container-utils.js'
import { armsCode, pathStarts } from './join-function.js'
import { plainContainer } from '../held-code.js'

export { CONTAINER_TYPES, collectChain, computeInDegree }

/** Takes and returns held code (`holdText`). */
export function generateHeldBranch(
  node: WorkflowNode,
  ir: WorkflowIR,
  ctx: GenerationContext,
  generateNode: (node: WorkflowNode, ir: WorkflowIR, ctx?: GenerationContext) => string,
): string {
  const branches = (node.data.branches ?? []) as BranchCondition[]
  const containers = prepareContainerContext(ir)
  // The node the arms fall into runs on each path: the nodes from it on are written once, as a
  // function each arm calls with what it has in scope, instead of after the if/else.
  const targets = pathStarts(node, containers) ?? []
  const written = armsCode(
    node,
    ir,
    ctx,
    containers,
    generateNode,
    targets,
    ctx.upstreamVars(node.id),
  )

  const lines: string[] = written.definition ? [written.definition] : []
  for (let i = 0; i < branches.length; i++) {
    const branch = branches[i]!
    // A last else with no steps says nothing. An empty `else if` stays: it keeps its case from
    // reaching the paths after it.
    if (branch.condition === '' && i > 0 && i === branches.length - 1 && !written.arms[i]) continue
    if (branch.condition === '') lines.push(`} else {`)
    else if (i === 0) lines.push(`if (${holdText(branch.condition)}) {`)
    else lines.push(`} else if (${holdText(branch.condition)}) {`)
    if (written.arms[i]) lines.push(written.arms[i]!)
  }

  lines.push(`}`)
  return lines.join('\n')
}

export function collectBranchInlineTargets(ir: WorkflowIR): Set<string> {
  const containers = prepareContainerContext(ir)
  const inlineTargets = new Set<string>()

  const inlineLabels = new Set(['body', 'try', 'catch', 'finally'])
  const containerTypes = new Set(['branch', 'parallel', 'try_catch', 'loop'])

  for (const node of ir.nodes) {
    if (!containerTypes.has(node.type) && node.type !== 'wait_for_event') continue

    const targets =
      node.type === 'wait_for_event'
        ? [
            ...new Set([
              ...ir.edges
                .filter(
                  (e) => e.source === node.id && (e.label === 'onEvent' || e.label === 'onTimeout'),
                )
                .map((e) => e.target),
              ...[node.data.onEventNode, node.data.onTimeoutNode].filter(
                (id): id is string => typeof id === 'string' && id.length > 0,
              ),
            ]),
          ]
        : node.type === 'loop' || node.type === 'try_catch'
          ? ir.edges
              .filter((e) => e.source === node.id && inlineLabels.has(e.label ?? ''))
              .map((e) => e.target)
          : ir.edges.filter((e) => e.source === node.id && e.label !== 'then').map((e) => e.target)

    for (const target of targets) {
      const chain = collectChain(
        target,
        containers.adj,
        containers.inDegree,
        containers.nodeMap,
        containers.edgeLabels,
        containers.afterOf,
      )
      for (const chainNode of chain) {
        inlineTargets.add(chainNode.id)
      }
    }

    if (node.type !== 'branch' && node.type !== 'wait_for_event') continue
    if (node.type === 'branch') {
      const join = joinTarget(containers, node.id, targets)
      if (!join) continue
      for (const chainNode of collectChain(
        join.id,
        containers.adj,
        containers.inDegree,
        containers.nodeMap,
        containers.edgeLabels,
        containers.afterOf,
      )) {
        inlineTargets.add(chainNode.id)
      }
      continue
    }
    // A merge of the two arms is written in a function the arms call, so the top level
    // must not emit it again.
    const declared = (field: string): string => {
      const value = node.data[field]
      return typeof value === 'string' ? value : ''
    }
    const onEvent =
      declared('onEventNode') ||
      ir.edges.find((edge) => edge.source === node.id && edge.label === 'onEvent')?.target ||
      ''
    const onTimeout =
      declared('onTimeoutNode') ||
      ir.edges.find((edge) => edge.source === node.id && edge.label === 'onTimeout')?.target ||
      ''
    const join = joinTarget(containers, node.id, [onEvent, onTimeout])
    if (!join) continue
    for (const chainNode of collectChain(
      join.id,
      containers.adj,
      containers.inDegree,
      containers.nodeMap,
      containers.edgeLabels,
      containers.afterOf,
    )) {
      inlineTargets.add(chainNode.id)
    }
  }

  return inlineTargets
}

export const generateBranch = plainContainer(generateHeldBranch)
