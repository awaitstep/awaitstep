import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import {
  CATCH_BINDINGS,
  CATCH_ERROR_VAR,
  childContext,
  type GenerationContext,
} from '../internal.js'
import { prepareContainerContext, heldChain } from './container-utils.js'
import { plainContainer } from '../held-code.js'

/** Takes and returns held code (`holdText`). */
export function generateHeldTryCatch(
  node: WorkflowNode,
  ir: WorkflowIR,
  ctx: GenerationContext,
  generateNode: (node: WorkflowNode, ir: WorkflowIR, ctx?: GenerationContext) => string,
): string {
  const containers = prepareContainerContext(ir)
  const targets = containers.adj.get(node.id) ?? []
  const nodeLabels = containers.edgeLabels.get(node.id) ?? new Map()

  const findTarget = (label: string) => targets.find((t) => nodeLabels.get(t) === label)

  const lines: string[] = []

  // try block
  lines.push('try {')
  const tryTarget = findTarget('try')
  if (tryTarget) lines.push(heldChain(tryTarget, containers, generateNode, ir, 2))

  // catch block: a step in it reads the caught error as `inputs.error`.
  lines.push(`} catch (${CATCH_ERROR_VAR}) {`)
  const catchTarget = findTarget('catch')
  if (catchTarget) {
    const catchCtx = childContext(ctx, CATCH_BINDINGS)
    lines.push(heldChain(catchTarget, containers, generateNode, ir, 2, catchCtx))
  }

  // optional finally block
  const finallyTarget = findTarget('finally')
  if (finallyTarget) {
    lines.push('} finally {')
    lines.push(heldChain(finallyTarget, containers, generateNode, ir, 2))
  }

  lines.push('}')
  return lines.join('\n')
}

export const generateTryCatch = plainContainer(generateHeldTryCatch)
