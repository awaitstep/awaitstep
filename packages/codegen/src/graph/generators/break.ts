import type { WorkflowNode } from '@awaitstep/ir'
import type { GenerationContext } from '../../context.js'

/**
 * An Exit node: leaves the enclosing loop the way its context says (`break`
 * in the loop's body, setting the round's stop flag and ending the arm inside
 * a parallel's arm), or ends the surrounding body with `return` outside a loop.
 */
export function generateBreak(
  node: WorkflowNode,
  ctx?: Pick<GenerationContext, 'loopExit'>,
): string {
  const condition = node.data.condition as string | undefined
  const loopExit = ctx?.loopExit
  if (loopExit?.setsFlag) loopExit.use.used = true
  const leave = loopExit?.leave ?? 'return;'
  if (condition && condition.trim()) {
    return `if (${condition.trim()}) ${leave}`
  }
  return leave
}
